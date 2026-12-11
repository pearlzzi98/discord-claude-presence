// claude-presence 데몬 래퍼 — Discord 카드의 두 줄을 세션 제목과 현재 동작으로 바꾼다.
//
// 패키지 데몬은 hook이 보낸 details를 카드에 쓰지 않고 프리셋 문구("Assessing trade-offs" 등)를 고른다.
// 이 래퍼는 데몬을 그대로 실행하되, 데몬이 Discord로 활동을 보내는 마지막 지점
// (@xhayper/discord-rpc 의 ClientUser.setActivity)에서 문구만 바꿔 끼운다. 패키지 파일은 수정하지 않는다.
//
//   node presence-daemon.js [데몬 경로]      ← presence-hook.js 의 ensureDaemon 이 이렇게 띄운다
//
// 경과 시간: 데몬 시작 시각부터 하나의 시계로 흐른다 (세션이 바뀌거나 답변이 끝나도 0으로 돌아가지 않음)
// 세션 1개 : 첫째 줄 = 세션 제목, 둘째 줄 = 현재 동작
// 세션 2개+: 두 줄에 모든 세션 이름을 나눠 나열 (같은 이름은 ×N, 128자를 넘치면 "외 N개")
// 작업 중인 세션이 없으면: 대기 카드 (Claude Code / 대기 중)
// ⚠️ 교체에 실패하면 데몬의 원래 문구가 그대로 나간다 — 카드 자체는 절대 막지 않는다.
//
// 원격 중계: 데몬은 127.0.0.1 에서만 받는다. config.relayHost(이 PC의 Tailscale 주소)가 있으면
// 그 주소의 relayPort 에서 다른 컴퓨터(devbox 등)의 hook 요청을 받아 데몬으로 넘긴다.
// LAN 이 아니라 Tailscale 주소에만 묶고, 세션 API 경로만 통과시킨다.

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createRequire } = require('module');
const { pathToFileURL } = require('url');

const CONFIG = path.join(os.homedir(), '.claude-presence', 'config.json');
const SEP = ' · '; // presence-hook.js 가 details 를 "<동작> · <세션 제목>" 으로 보낸다
const MAX_FIELD = 128; // Discord 필드 길이 제한 (2~128자)
const MIN_FIELD = 2;
// 카드의 경과 시간 기준. 데몬은 세션 시작 시각을 쓰는데, 답변이 끝날 때마다 세션을 뺐다가
// 다시 등록하므로 매번 0으로 돌아간다. 어느 세션에서 일하든 하나의 시계가 계속 흐르도록 데몬 시작 시각에 고정한다.
const CLOCK_START = new Date();

function loadConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch { return {}; }
}

function clip(text, fallback) {
  const value = (text || '').trim();
  if (value.length < MIN_FIELD) return fallback;
  return value.length > MAX_FIELD ? value.slice(0, MAX_FIELD - 1) + '…' : value;
}

// sessionId → 마지막으로 받은 세션 제목. hook 이 제목을 못 읽은 이벤트에서도 제목이 깜빡이지 않게 한다.
const titles = new Map();

function describe(session) {
  const details = session.details || '';
  const at = details.indexOf(SEP);
  if (at !== -1) titles.set(session.sessionId, details.slice(at + SEP.length));
  return {
    session,
    activity: at === -1 ? details : details.slice(0, at),
    title: titles.get(session.sessionId) || session.projectName,
  };
}

// sessionId → 처음 본 시각. 세션은 답변이 끝날 때마다 빠졌다가 다시 등록돼 startedAt 이 바뀌므로,
// 카드의 이름 순서는 이 값으로 정한다 — 줄 순서가 계속 뒤바뀌지 않게. 하루 지난 기록은 지운다.
const firstSeen = new Map();
const FIRST_SEEN_TTL = 24 * 60 * 60 * 1000;

// 이름들을 " · " 로 이어 한 줄(128자)에 넣는다. 넘치면 남은 수를 "외 N개" 로.
function joinNames(names) {
  let line = '';
  for (let i = 0; i < names.length; i++) {
    const next = line ? line + SEP + names[i] : names[i];
    const rest = names.length - i - 1;
    const suffix = rest > 0 ? ` 외 ${rest}개` : '';
    if (line && (next + suffix).length > MAX_FIELD) return `${line} 외 ${names.length - i}개`;
    line = next;
  }
  return line;
}

// 같은 이름은 하나로 묶는다: ["devbox", "devbox"] → ["devbox ×2"]
function groupNames(titles) {
  const counts = new Map();
  for (const t of titles) counts.set(t, (counts.get(t) || 0) + 1);
  return [...counts].map(([t, n]) => (n > 1 ? `${t} ×${n}` : t));
}

// 데몬의 세션 목록 → 카드에 덮어쓸 필드. 세션이 없으면 null.
//   세션 1개 : 첫째 줄 = 세션 제목, 둘째 줄 = 현재 동작
//   세션 2개+: 두 줄에 모든 세션 이름을 나눠 나열 (처음 본 순서, 같은 이름은 ×N, 넘치면 "외 N개")
function buildCard(sessions, now = Date.now()) {
  const live = new Set(sessions.map((s) => s.sessionId));
  for (const id of titles.keys()) if (!live.has(id)) titles.delete(id);
  for (const [id, t] of firstSeen) if (!live.has(id) && now - t > FIRST_SEEN_TTL) firstSeen.delete(id);
  for (const s of sessions) if (!firstSeen.has(s.sessionId)) firstSeen.set(s.sessionId, now);
  if (sessions.length === 0) return null;

  const described = sessions.map(describe);
  const latest = [...described].sort((a, b) => b.session.lastActivityAt - a.session.lastActivityAt)[0];
  if (described.length === 1) {
    return { details: clip(latest.title, 'Claude Code'), state: clip(latest.activity, 'Working') };
  }

  const ordered = described.sort((a, b) => firstSeen.get(a.session.sessionId) - firstSeen.get(b.session.sessionId)
    || a.session.sessionId.localeCompare(b.session.sessionId));
  const names = groupNames(ordered.map((d) => (d.title || '').trim() || 'Claude Code'));
  const half = Math.ceil(names.length / 2);
  const card = {
    details: clip(joinNames(names.slice(0, half)), 'Claude Code'),
    state: clip(joinNames(names.slice(half)), 'Claude Code'),
  };
  // 작은 아이콘 툴팁: 지금 움직이는 세션과 그 동작
  const tooltip = clip(`${latest.activity}${SEP}${latest.title}`);
  if (tooltip) card.smallImageText = tooltip;
  return card;
}

function getSessions(port) {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${port}/sessions`, { timeout: 1000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (err) { reject(err); } });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
  });
}

// 카드 숨기기: 이 파일이 있으면 카드를 지운 채로 둔다 (presence-tray.ps1 의 "카드 숨기기"가 만들고 지운다).
const PAUSE_FILE = path.join(os.homedir(), '.claude-presence', 'paused');
const isPaused = () => fs.existsSync(PAUSE_FILE);

// 대기 카드: 작업 중인 세션이 없을 때 카드를 지우는 대신 보낸다 — 답변이 끝날 때마다 카드가 깜빡이지 않게.
// 특정 세션 제목을 남기지 않아, 끝난 세션이 계속 보이는 문제는 생기지 않는다.
const IDLE_CARD = {
  details: 'Claude Code', state: '대기 중',
  largeImageKey: 'claude-code', largeImageText: 'Claude Code', // 데몬의 LARGE_IMAGE_KEY/TEXT 와 같은 값
  smallImageKey: 'idle', smallImageText: 'Idle',
};

// 마지막으로 활동을 보낸 Discord 연결 — 숨기기를 풀거나 다시 연결됐을 때 여기로 다시 보낸다.
let lastClient = null;
let lastActivity = null;

// 데몬이 고른 활동 → 실제로 보낼 활동. 세션이 있으면 세션 카드, 없으면 대기 카드.
async function composeCard(activity, port) {
  const sessions = await getSessions(port);
  const card = buildCard(sessions);
  return { ...activity, ...(card || IDLE_CARD), startTimestamp: CLOCK_START };
}

// 숨기기 파일이 생기거나 지워지면 바로 카드를 지우거나 다시 보낸다 (다음 hook 을 기다리지 않게).
function watchPause() {
  fs.watchFile(PAUSE_FILE, { interval: 1000 }, async () => {
    if (!lastClient) return;
    try {
      if (isPaused()) {
        await lastClient.clearActivity();
        console.log('Card hidden');
      } else {
        await lastClient.setActivity(lastActivity || {});
        console.log('Card shown');
      }
    } catch (err) {
      console.error('Card hide/show failed:', err.message);
    }
  }).unref();
}

// 데몬과 같은 위치에서 라이브러리를 불러와(같은 모듈 인스턴스) 전송 직전에 문구를 교체한다.
function overrideCardText(daemonPath, port) {
  const { Client, ClientUser } = createRequire(daemonPath)('@xhayper/discord-rpc');
  const send = ClientUser.prototype.setActivity;
  const clear = ClientUser.prototype.clearActivity;

  ClientUser.prototype.setActivity = async function (activity, pid) {
    lastClient = this;
    lastActivity = activity;
    if (isPaused()) return clear.call(this, pid);
    try {
      activity = await composeCard(activity, port);
      if (process.env.PRESENCE_DEBUG) console.log(`Card: ${activity.details} | ${activity.state} | since ${CLOCK_START.toLocaleTimeString()}`);
    } catch { /* 세션 목록을 못 읽으면 데몬이 고른 문구 그대로 보낸다 */ }
    return send.call(this, activity, pid);
  };

  // 데몬은 세션이 모두 빠지면 카드를 지운다 — 숨기기 중이 아니면 대기 카드로 바꿔 보낸다.
  ClientUser.prototype.clearActivity = async function (pid) {
    if (isPaused()) return clear.call(this, pid);
    return this.setActivity(lastActivity || {}, pid);
  };

  // Discord 에 (다시) 연결되면 바로 지금 카드를 보낸다. 데몬은 세션이 바뀔 때만 보내므로,
  // 이게 없으면 데몬 시작 직후나 Discord 재시작 뒤 다음 hook 까지 카드가 비어 있다.
  const emit = Client.prototype.emit;
  Client.prototype.emit = function (event, ...args) {
    const result = emit.call(this, event, ...args);
    if (event === 'ready' && this.user) {
      setTimeout(() => this.user.setActivity(lastActivity || {}).catch(() => {}), 500);
    }
    return result;
  };

  watchPause();
}

// 원격 hook 이 쓸 수 있는 요청만 통과시킨다 — 데몬의 세션 API 와 health.
const RELAY_ROUTE = /^\/sessions\/[A-Za-z0-9._-]{1,128}\/(start|activity|end)$/;
const RELAY_MAX_BODY = 16 * 1024;
const RELAY_RETRY_MS = 30 * 1000;

// Tailscale(100.64.0.0/10) 또는 이 PC 자신에서 온 요청만 받는다.
function isAllowedPeer(address) {
  const ip = (address || '').replace(/^::ffff:/, '');
  if (ip === '127.0.0.1' || ip === '::1') return true;
  const m = /^100\.(\d+)\.\d+\.\d+$/.exec(ip);
  return Boolean(m) && Number(m[1]) >= 64 && Number(m[1]) <= 127;
}

function createRelay(daemonPort) {
  return http.createServer((req, res) => {
    const reply = (status, body, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };
    const url = (req.url || '').split('?')[0];
    const allowed = (req.method === 'GET' && url === '/health') || (req.method === 'POST' && RELAY_ROUTE.test(url));
    if (!isAllowedPeer(req.socket.remoteAddress)) return reply(403, { error: 'Forbidden' });
    if (!allowed) return reply(404, { error: 'Not found' });

    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      if (res.writableEnded) return; // 이미 413 으로 답했다 — 나머지는 버린다
      size += chunk.length;
      if (size > RELAY_MAX_BODY) return reply(413, { error: 'Body too large' }, { Connection: 'close' });
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (res.writableEnded) return;
      const body = Buffer.concat(chunks);
      const forward = http.request(
        { host: '127.0.0.1', port: daemonPort, path: url, method: req.method, timeout: 1500,
          headers: { 'Content-Type': 'application/json', 'Content-Length': body.length } },
        (up) => { res.writeHead(up.statusCode, { 'Content-Type': 'application/json' }); up.pipe(res); }
      );
      forward.on('timeout', () => forward.destroy(new Error('timeout')));
      forward.on('error', () => { if (!res.headersSent) reply(502, { error: 'Daemon unavailable' }); });
      forward.end(body);
    });
  });
}

// Tailscale 이 아직 안 올라와 주소가 없으면(EADDRNOTAVAIL) 잠시 뒤 다시 묶는다.
function startRelay(host, port, daemonPort) {
  const server = createRelay(daemonPort);
  server.on('error', (err) => {
    console.error(`Relay ${host}:${port} unavailable (${err.code || err.message}), retrying in ${RELAY_RETRY_MS / 1000}s`);
    setTimeout(() => server.listen(port, host), RELAY_RETRY_MS).unref();
  });
  server.on('listening', () => console.log(`Relay listening on http://${host}:${port}`));
  server.listen(port, host);
  return server;
}

async function main() {
  const cfg = loadConfig();
  const daemonPath = process.argv[2] || cfg.daemonPath;
  if (!daemonPath) throw new Error('daemon path missing (argv[2] or config.daemonPath)');
  const daemonPort = cfg.daemonPort || 19452;
  try {
    overrideCardText(daemonPath, daemonPort);
    console.log('Card text: session titles');
  } catch (err) {
    console.error('Card text override unavailable, using preset text:', err.message);
  }
  if (cfg.relayHost) startRelay(cfg.relayHost, cfg.relayPort || 19453, daemonPort);
  await import(pathToFileURL(daemonPath).href);
}

if (require.main === module) {
  main().catch((err) => { console.error(err.message); process.exit(1); });
}

module.exports = { buildCard, createRelay, isAllowedPeer };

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
// 카드 나누기: Discord 는 앱(Client ID)마다 카드를 한 장씩 붙인다. config.cards 에 앱을 적으면 devbox 웹앱과
// Codex 세션이 각자의 카드로 나간다. 적지 않은 종류는 Claude 카드에 함께 나온다.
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
//   all : 카드를 나눠 만들 때의 전체 세션 — 다른 카드에 있는 세션의 기록을 지우지 않게
function buildCard(sessions, now = Date.now(), all = sessions) {
  const live = new Set(all.map((s) => s.sessionId));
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
    // 이름이 모두 같으면 한 줄로 묶이므로 둘째 줄에는 동작을 쓴다: "devbox 웹앱 ×2" / "답변 작성 중"
    state: names.length > 1 ? clip(joinNames(names.slice(half)), 'Claude Code') : clip(latest.activity, 'Working'),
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

// 따로 나갈 수 있는 카드와 그 세션 id 모양. id 는 보내는 쪽이 붙인다 (devbox 의 web/presence.py, presence-hook.js --codex).
const KINDS = { devbox: /^web-/, codex: /^codex-/ };

// config.cards = { devbox: { clientId, image? }, codex: { … } } 에서 쓸 수 있는 것만.
// image 는 그 앱에 올린 그림 이름이나 https 주소. 없으면 Discord 가 앱 아이콘을 쓴다.
function readCards(cfg) {
  const cards = {};
  for (const kind of Object.keys(KINDS)) {
    const card = cfg.cards && cfg.cards[kind];
    if (card && /^\d{17,20}$/.test(card.clientId)) cards[kind] = card;
  }
  return cards;
}

function kindOf(session, cards) {
  return Object.keys(cards).find((kind) => KINDS[kind].test(session.sessionId)) || 'claude';
}

// 카드를 나눴을 때의 유형과 제목. Discord 앱은 "플레이 중"(type 0)은 앱이 달라도 한 장만 내보내고 다른 유형은 모두 내보낸다.
// 그래서 ORDER 에서 맨 앞에 일하는 카드만 "플레이 중"으로, 나머지는 "시청 중"(type 3)으로 보내 함께 보이게 한다.
// 윗줄 문구("플레이 중", "<제목> 시청 중")는 Discord 가 정하므로 "작업"이라는 말은 제목에 넣는다.
const PLAYING = 0, WATCHING = 3;
const ORDER = ['devbox', 'claude', 'codex'];
const NAMES = { devbox: 'devbox', claude: 'Claude Code', codex: 'Codex' };
function headOf(kind, all, cards) {
  const first = ORDER.find((k) => all.some((s) => kindOf(s, cards) === k));
  const working = sessionsOf(kind, all, cards).some((s) => s.sessionId !== VIEW);
  if (kind !== first) return { type: WATCHING, name: `${NAMES[kind]} 작업` };
  return { type: PLAYING, name: working ? `${NAMES[kind]} 작업 중` : NAMES[kind] };
}

// 상태 아이콘. Claude 앱에만 올라가 있어 다른 앱의 카드에는 주소로 넣는다.
// 번호는 https://discord.com/api/v10/oauth2/applications/1472915568930848829/assets 에서 본다.
const ICON_URL = 'https://cdn.discordapp.com/app-assets/1472915568930848829/';
const ICONS = {
  idle: '1473264261877858390', starting: '1473264261882052671', reading: '1473264261915476062', searching: '1473264262020599808',
  terminal: '1473264262028984422', coding: '1473264262242635859', thinking: '1473264262284841146',
};

// 웹앱을 켜 두기만 한 상태(devbox 의 web/presence.py). 같은 카드에 일하는 세션이 있으면 그 세션만 보인다.
const VIEW = 'web-open';
function sessionsOf(kind, all, cards) {
  const mine = all.filter((s) => kindOf(s, cards) === kind);
  const working = mine.filter((s) => s.sessionId !== VIEW);
  return working.length ? working : mine;
}

// 마지막으로 활동을 보낸 Discord 연결 — 숨기기를 풀거나 다시 연결됐을 때 여기로 다시 보낸다.
let lastClient = null;
let lastActivity = null;
let lastSent; // 마지막으로 보낸 Claude 카드(JSON). 카드를 지우거나 다시 연결되면 비운다

// 데몬이 고른 활동 → 실제로 보낼 활동. 세션이 있으면 세션 카드, 없으면 대기 카드(다른 카드만 일하는 중이면 null).
async function composeCard(activity, port, cards) {
  const all = await getSessions(port);
  const sessions = sessionsOf('claude', all, cards);
  const card = buildCard(sessions, Date.now(), all);
  if (!card && all.length) return null;
  if (card && sessions.length < all.length) {
    // 데몬은 모든 세션을 보고 작은 아이콘을 고른다 — 다른 카드로 나간 세션의 것이 섞이지 않게 다시 고른다
    const latest = sessions.reduce((a, b) => (b.lastActivityAt > a.lastActivityAt ? b : a));
    activity = { ...activity, smallImageKey: latest.smallImageKey, smallImageText: latest.smallImageText };
  }
  const head = Object.keys(cards).length > 0 && (card ? headOf('claude', all, cards) : { type: PLAYING, name: NAMES.claude });
  return { ...activity, ...(card || IDLE_CARD), ...head, startTimestamp: CLOCK_START };
}

// 나눈 카드의 작은 아이콘과 툴팁("<동작> · <세션>"). 가장 최근에 움직인 세션의 것이다.
function iconOf(sessions, text) {
  const latest = sessions.reduce((a, b) => (b.lastActivityAt > a.lastActivityAt ? b : a));
  if (!Object.hasOwn(ICONS, latest.smallImageKey)) return {};
  return { smallImageKey: `${ICON_URL}${ICONS[latest.smallImageKey]}.png`, smallImageText: text.smallImageText || clip(`${text.state}${SEP}${text.details}`) };
}

// 앱마다 Discord 연결을 하나씩 더 맺어 그 종류의 세션만 보여 준다. 일하는 세션이 없으면 카드를 지운다.
// 돌려주는 함수를 부르면 지금 상태로 맞춘다.
const EXTRA_RETRY_MS = 5000;
const EXTRA_SETTLE_MS = 150; // 등록(start) 직후 곧 동작(activity)이 온다 — "Starting session..." 이 번쩍이지 않게 모아서 보낸다
function startExtraCards(cards, port, { create, send, clear, raiseClaude }) {
  const links = Object.entries(cards).map(([kind, card]) => ({ kind, card, client: create(card.clientId), connected: false, shown: 'null' }));

  async function update(link, all) {
    const sessions = sessionsOf(link.kind, all, cards);
    const text = buildCard(sessions, Date.now(), all);
    // 시간은 이 카드가 일을 시작한 때부터 센다. 숨긴 동안에는 그대로 둔다.
    if (text) link.since = link.since || new Date();
    else if (!isPaused()) link.since = null;
    if (!link.connected) return;
    const activity = text && {
      details: text.details, state: text.state, startTimestamp: link.since, ...headOf(link.kind, all, cards),
      ...(link.card.image && { largeImageKey: link.card.image }),
      ...iconOf(sessions, text),
    };
    const next = JSON.stringify(activity);
    if (next === link.shown) return;
    link.shown = next;
    try {
      await (activity ? send.call(link.client.user, activity) : clear.call(link.client.user));
      if (process.env.PRESENCE_DEBUG) console.log(`Card(${link.kind}): ${activity ? `${activity.details} | ${activity.state}` : 'cleared'}`);
    } catch { link.shown = undefined; }
    // "시청 중"끼리는 최근에 보낸 것이 위로 온다 — 셋이 함께 일하면 Claude 를 다시 보내 Codex 위에 둔다
    if (link.kind === 'codex' && ORDER.every((k) => all.some((s) => kindOf(s, cards) === k))) raiseClaude();
  }

  // 겹쳐 불리면 하나로 묶어 다시 한 번 — 늦게 온 옛 목록이 새 카드를 덮지 않게.
  let busy = false, again = false;
  async function refresh() {
    again = true;
    if (busy) return;
    busy = true;
    try {
      while (again) {
        await new Promise((resolve) => setTimeout(resolve, EXTRA_SETTLE_MS));
        again = false;
        const all = isPaused() ? [] : await getSessions(port);
        await Promise.all(links.map((link) => update(link, all)));
      }
    } catch { /* 데몬이 아직 안 떴으면 다음 변경 때 맞춘다 */ } finally { busy = false; }
  }

  for (const link of links) {
    link.client.on('ready', () => { link.connected = true; link.shown = 'null'; console.log(`Card connected: ${link.kind}`); refresh(); });
    link.client.on('disconnected', () => { link.connected = false; });
    const connect = () => { if (!link.connected) link.client.login().catch(() => {}); };
    connect();
    setInterval(connect, EXTRA_RETRY_MS).unref();
  }
  return refresh;
}

// 숨기기 파일이 생기거나 지워지면 바로 카드를 지우거나 다시 보낸다 (다음 hook 을 기다리지 않게).
function watchPause(refreshExtras) {
  fs.watchFile(PAUSE_FILE, { interval: 1000 }, async () => {
    refreshExtras();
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
function overrideCardText(daemonPath, port, cards) {
  const { Client, ClientUser } = createRequire(daemonPath)('@xhayper/discord-rpc');
  const send = ClientUser.prototype.setActivity;
  const clear = ClientUser.prototype.clearActivity;
  const extras = new Set();
  const refreshExtras = startExtraCards(cards, port, {
    create: (clientId) => { const client = new Client({ clientId }); extras.add(client); return client; }, send, clear,
    raiseClaude: () => {
      if (!lastClient) return;
      lastSent = undefined;
      lastClient.setActivity(lastActivity || {}).catch(() => {});
    },
  });

  ClientUser.prototype.setActivity = async function (activity, pid) {
    lastClient = this;
    lastActivity = activity;
    refreshExtras();
    if (isPaused()) { lastSent = undefined; return clear.call(this, pid); }
    try {
      activity = await composeCard(activity, port, cards);
    } catch { /* 세션 목록을 못 읽으면 데몬이 고른 문구 그대로 보낸다 */ }
    const next = JSON.stringify(activity);
    if (next === lastSent) return;
    lastSent = next;
    if (process.env.PRESENCE_DEBUG) console.log(activity ? `Card: ${activity.details} | ${activity.state} | since ${CLOCK_START.toLocaleTimeString()}` : 'Card: cleared');
    try {
      return await (activity ? send.call(this, activity, pid) : clear.call(this, pid));
    } catch (err) { lastSent = undefined; throw err; }
  };

  // 데몬은 세션이 모두 빠지면 카드를 지운다 — 숨기기 중이 아니면 대기 카드로 바꿔 보낸다.
  ClientUser.prototype.clearActivity = async function (pid) {
    if (isPaused()) { lastSent = undefined; refreshExtras(); return clear.call(this, pid); }
    return this.setActivity(lastActivity || {}, pid);
  };

  // Discord 에 (다시) 연결되면 바로 지금 카드를 보낸다. 데몬은 세션이 바뀔 때만 보내므로,
  // 이게 없으면 데몬 시작 직후나 Discord 재시작 뒤 다음 hook 까지 카드가 비어 있다.
  const emit = Client.prototype.emit;
  Client.prototype.emit = function (event, ...args) {
    const result = emit.call(this, event, ...args);
    if (event === 'ready' && this.user && !extras.has(this)) {
      lastSent = undefined;
      setTimeout(() => this.user.setActivity(lastActivity || {}).catch(() => {}), 500);
    }
    return result;
  };

  watchPause(refreshExtras);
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
    overrideCardText(daemonPath, daemonPort, readCards(cfg));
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

// Claude Code → claude-presence 데몬 hook (Windows 안정 버전, 의존성 없음)
//
// settings.json의 각 hook에서 이 파일을 호출한다:
//   node "D:\workspace\discord-claude-presence\presence-hook.js"
// Codex 는 ~/.codex/hooks.json 에서 뒤에 --codex 를 붙여 호출한다 (이벤트 JSON 모양이 같다).
// stdin으로 들어온 Claude Code hook 이벤트(JSON)를 읽어,
// 패키지 데몬(http://127.0.0.1:<port>)의 세션 API로 POST한다.
//
// 기존 claude-hook.sh와 동일한 details/아이콘 매핑을 사용 (기본 앱에 올라간 아이콘 key).
// details 는 "<동작> · <세션 제목>" 으로 보낸다 — presence-daemon.js 가 이를 나눠 카드 두 줄에 쓴다.
// ⚠️ 항상 조용히 exit 0 — Claude Code를 절대 막지 않는다.

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const HOME = path.join(os.homedir(), '.claude-presence');
const CONFIG = path.join(HOME, 'config.json');
const LOG = path.join(HOME, 'daemon.log');
const WRAPPER = path.join(__dirname, 'presence-daemon.js');
const SEP = ' · ';
// Codex 세션은 id 앞에 codex- 를 붙인다 — presence-daemon.js 가 이걸 보고 Codex 카드로 보낸다.
// 카드는 공개되는데 Codex 의 대화 이름은 물음에서 저절로 만들어지므로, 이름과 폴더는 보내지 않고 "Codex" 만 쓴다.
const CODEX = process.argv.includes('--codex');
const MAX_DETAILS = 128; // 데몬 스키마의 details 길이 제한
const TITLE_TAIL_BYTES = 512 * 1024; // 세션 제목은 기록 파일 끝부분에서만 찾는다 (이벤트마다 도는 코드라 가볍게)

function loadConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch { return {}; }
}
const cfg = loadConfig();
const PORT = cfg.daemonPort || 19452;
// config.daemonUrl 이 있으면 다른 컴퓨터의 데몬으로 보낸다 (예: 원격 개발 VM → Discord 가 켜진 PC).
const REMOTE = Boolean(cfg.daemonUrl);
const BASE = REMOTE ? cfg.daemonUrl.replace(/\/+$/, '') : `http://127.0.0.1:${PORT}`;

// 원격 데몬에 닿지 못하면(PC 꺼짐 등) 도구 호출마다 타임아웃을 기다리게 된다.
// 실패 시각을 파일에 남기고, 그 뒤 RETRY_AFTER_MS 동안은 보내지 않고 바로 끝낸다.
const UNREACHABLE = path.join(HOME, 'unreachable');
const RETRY_AFTER_MS = 60 * 1000;

function recentlyUnreachable() {
  try { return Date.now() - fs.statSync(UNREACHABLE).mtimeMs < RETRY_AFTER_MS; } catch { return false; }
}
function markReachable(ok) {
  if (!REMOTE) return;
  try {
    if (ok) fs.rmSync(UNREACHABLE, { force: true });
    else { fs.mkdirSync(HOME, { recursive: true }); fs.writeFileSync(UNREACHABLE, ''); }
  } catch { /* ignore */ }
}

// 응답 상태 코드를 돌려준다 (연결 실패·타임아웃이면 undefined)
function post(endpoint, body) {
  return new Promise((resolve) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request(
      BASE + endpoint,
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': data.length }, timeout: 1200 },
      (res) => { res.resume(); res.on('end', () => { markReachable(true); resolve(res.statusCode); }); }
    );
    req.on('error', () => { markReachable(false); resolve(); });
    req.on('timeout', () => { markReachable(false); req.destroy(); resolve(); });
    req.write(data);
    req.end();
  });
}

function getHealth() {
  return new Promise((resolve) => {
    const req = http.get(BASE + '/health', { timeout: 600 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

// 데몬이 꺼져 있으면 띄운다 (세션 시작·프롬프트 제출 때만 시도해 툴 지연 방지).
// 래퍼(presence-daemon.js)를 거쳐 띄워 카드 문구를 세션 제목으로 바꾸고, 출력은 daemon.log 에 쌓는다.
async function ensureDaemon() {
  if (REMOTE) return true; // 원격 데몬은 그 컴퓨터의 hook 이 띄운다
  if (await getHealth()) return true;
  const daemonPath = cfg.daemonPath;
  if (daemonPath && fs.existsSync(daemonPath)) {
    try {
      const args = fs.existsSync(WRAPPER) ? [WRAPPER, daemonPath] : [daemonPath];
      const log = fs.openSync(LOG, 'a');
      const child = spawn(process.execPath, args, { detached: true, stdio: ['ignore', log, log], windowsHide: true });
      child.unref();
    } catch { /* ignore */ }
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 300));
      if (await getHealth()) return true;
    }
  }
  return false;
}

// 세션 제목. Claude Code 는 제목을 여러 곳에 둔다 — 앞에서부터 처음 찾은 것을 쓴다.
//   1) <기록 폴더>/<세션 id>/custom-title.json 의 customTitle   (이름 바꾸기, 새 형식)
//   2) 세션 기록(transcript) 끝부분의 마지막 custom-title 항목     (이름 바꾸기, 예전 형식)
//   3) ~/.claude/sessions/<pid>.json 의 name                        (앱/Remote Control 에서 붙인 이름)
// 없으면 빈 문자열 → 카드에는 저장소(프로젝트) 이름이 나간다.
function readSessionTitle(transcriptPath, sessionId) {
  return readTitleSidecar(transcriptPath, sessionId) || readTranscriptTitle(transcriptPath) || readRegistryName(sessionId);
}

function readTitleSidecar(transcriptPath, sessionId) {
  if (!transcriptPath || !sessionId) return '';
  try {
    const file = path.join(path.dirname(transcriptPath), sessionId, 'custom-title.json');
    const title = JSON.parse(fs.readFileSync(file, 'utf8')).customTitle;
    return typeof title === 'string' ? title.trim() : '';
  } catch {
    return '';
  }
}

// 이름을 붙인 적 없는 Remote Control 세션은 "bridge-cse-…" 같은 자동 이름이라 제목으로 쓰지 않는다.
const AUTO_NAME = /^bridge-cse-/i;

function readRegistryName(sessionId) {
  if (!sessionId) return '';
  const dir = path.join(os.homedir(), '.claude', 'sessions');
  try {
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.json')) continue;
      try {
        const entry = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
        if (entry.sessionId !== sessionId) continue;
        const name = typeof entry.name === 'string' ? entry.name.trim() : '';
        return AUTO_NAME.test(name) ? '' : name;
      } catch { /* 다른 프로세스가 쓰는 중이면 건너뛴다 */ }
    }
  } catch { /* 폴더 없음 */ }
  return '';
}

function readTranscriptTitle(transcriptPath) {
  if (!transcriptPath) return '';
  let fd;
  try {
    fd = fs.openSync(transcriptPath, 'r');
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, TITLE_TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, size - length);
    const text = buffer.toString('utf8');
    const at = text.lastIndexOf('"type":"custom-title"');
    if (at === -1) return '';
    const lineStart = text.lastIndexOf('\n', at) + 1;
    const lineEnd = text.indexOf('\n', at);
    const entry = JSON.parse(text.slice(lineStart, lineEnd === -1 ? undefined : lineEnd));
    return typeof entry.customTitle === 'string' ? entry.customTitle.trim() : '';
  } catch {
    return '';
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

// 워크트리 세션(<저장소>/.claude/worktrees/<이름>)은 폴더 이름이 임의 문자열이라 저장소 이름을 대신 쓴다.
function repoNameOfWorktree(cwd) {
  const match = /^(.*)[\\/]\.claude[\\/]worktrees[\\/][^\\/]+[\\/]?$/.exec(cwd);
  return match ? match[1].split(/[\\/]/).pop() : '';
}

// tool_name → [details, smallImageKey, smallImageText]  (claude-hook.sh와 동일)
const TOOL_MAP = {
  apply_patch: ['Editing a file', 'coding', 'Writing code'], // Codex 의 파일 수정
  Write: ['Editing a file', 'coding', 'Writing code'],
  Edit: ['Editing a file', 'coding', 'Writing code'],
  MultiEdit: ['Editing a file', 'coding', 'Writing code'],
  NotebookEdit: ['Editing a file', 'coding', 'Writing code'],
  Bash: ['Running a command', 'terminal', 'Running a command'],
  PowerShell: ['Running a command', 'terminal', 'Running a command'],
  Read: ['Reading a file', 'reading', 'Reading files'],
  Grep: ['Searching codebase', 'searching', 'Searching'],
  Glob: ['Searching codebase', 'searching', 'Searching'],
  WebSearch: ['Searching the web', 'searching', 'Searching'],
  WebFetch: ['Searching the web', 'searching', 'Searching'],
  Task: ['Running a subtask', 'thinking', 'Thinking...'],
};

async function main(input) {
  const event = input.hook_event_name;
  if (!input.session_id || !event) return;
  if (CODEX && event === 'SessionStart') return; // 앱에서 대화를 열기만 해도 온다 — 물을 때부터 띄운다
  const sid = (CODEX ? 'codex-' : '') + input.session_id;
  if (REMOTE && recentlyUnreachable()) return;
  const tool = input.tool_name || '';
  const cwd = input.cwd || '';
  const start = () => post(`/sessions/${sid}/start`, {
    pid: process.ppid,
    // 데몬은 pid 와 경로가 같으면 같은 세션으로 본다. Codex 앱은 한 프로세스가 여러 대화를 돌리므로 대화마다 다르게.
    projectPath: CODEX ? `${sid}/Codex` : cwd,
  });

  // revive=false 면 세션이 없을 때(404) 다시 등록하지 않는다 — 답변을 끝내 카드에서 뺀 세션을 되살리지 않게.
  async function report(details, smallImageKey, smallImageText, revive = true) {
    const title = CODEX ? 'Codex' : readSessionTitle(input.transcript_path, sid) || repoNameOfWorktree(cwd);
    const body = {
      details: (title ? details + SEP + title : details).slice(0, MAX_DETAILS),
      smallImageKey, smallImageText, priority: 'hook',
    };
    // 데몬이 재시작됐거나 답변이 끝나 세션을 뺐으면 404가 온다 — 다시 등록하고 한 번 더 보낸다.
    if ((await post(`/sessions/${sid}/activity`, body)) === 404 && revive) {
      await start();
      await post(`/sessions/${sid}/activity`, body);
    }
  }

  switch (event) {
    case 'SessionStart': {
      await ensureDaemon();
      const resume = input.source === 'resume' || input.matcher === 'resume';
      await start();
      await report(resume ? 'Resuming session...' : 'Starting session...', 'starting', 'Starting up');
      break;
    }
    case 'SessionEnd':
      await post(`/sessions/${sid}/end`, {});
      break;
    case 'UserPromptSubmit':
      await ensureDaemon();
      await report('Thinking...', 'thinking', 'Thinking...');
      break;
    case 'PreToolUse': {
      const [details, icon, iconText] = TOOL_MAP[tool] || ['Working...', 'coding', 'Working'];
      await report(details, icon, iconText);
      break;
    }
    case 'PostToolUse':
      // 도구 실행 직후 — 클로드가 결과를 처리하는 중. 다음 도구 전까지 "작업 중"을 유지해
      // 긴 작업 사이에도 카드가 idle로 빠지지 않게 한다.
      await report('Thinking...', 'thinking', 'Thinking...');
      break;
    case 'Interrupt': // Codex: 사용자가 답을 멈췄다
    case 'Stop':
      // 답변이 끝나면 카드에서 바로 뺀다. 다음 프롬프트(UserPromptSubmit)의 404 처리로 다시 등록된다.
      await post(`/sessions/${sid}/end`, {});
      break;
    case 'Notification':
      // 작업 중 권한 확인이면 세션이 살아 있어 그대로 표시된다. 답변이 끝난 뒤의 입력 대기 알림은
      // 세션이 이미 빠져 있으므로(404) 되살리지 않는다.
      await report('Waiting for input', 'idle', 'Idle', false);
      break;
    default:
      break;
  }
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (raw += d));
process.stdin.on('end', async () => {
  try { await main(JSON.parse(raw || '{}')); } catch { /* ignore */ }
  process.exit(0);
});
setTimeout(() => process.exit(0), 4000); // 안전장치

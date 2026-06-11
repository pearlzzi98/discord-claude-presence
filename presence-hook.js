// Claude Code → claude-presence 데몬 hook (Windows 안정 버전, 의존성 없음)
//
// settings.json의 각 hook에서 이 파일을 호출한다:
//   node "D:\workspace\discord-claude-presence\presence-hook.js"
// stdin으로 들어온 Claude Code hook 이벤트(JSON)를 읽어,
// 패키지 데몬(http://127.0.0.1:<port>)의 세션 API로 POST한다.
//
// 기존 claude-hook.sh와 동일한 details/아이콘 매핑을 사용 (기본 앱에 올라간 아이콘 key).
// ⚠️ 항상 조용히 exit 0 — Claude Code를 절대 막지 않는다.

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const CONFIG = path.join(os.homedir(), '.claude-presence', 'config.json');

function loadConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch { return {}; }
}
const cfg = loadConfig();
const PORT = cfg.daemonPort || 19452;
const BASE = `http://127.0.0.1:${PORT}`;

function post(endpoint, body) {
  return new Promise((resolve) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request(
      BASE + endpoint,
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': data.length }, timeout: 1200 },
      (res) => { res.resume(); res.on('end', resolve); }
    );
    req.on('error', () => resolve());
    req.on('timeout', () => { req.destroy(); resolve(); });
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

// 데몬이 꺼져 있으면 띄운다 (SessionStart에서만 시도해 툴 지연 방지)
async function ensureDaemon() {
  if (await getHealth()) return true;
  const daemonPath = cfg.daemonPath;
  if (daemonPath && fs.existsSync(daemonPath)) {
    try {
      const child = spawn(process.execPath, [daemonPath], { detached: true, stdio: 'ignore' });
      child.unref();
    } catch { /* ignore */ }
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 300));
      if (await getHealth()) return true;
    }
  }
  return false;
}

// tool_name → [details, smallImageKey, smallImageText]  (claude-hook.sh와 동일)
const TOOL_MAP = {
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
  const sid = input.session_id;
  if (!sid || !event) return;
  const tool = input.tool_name || '';
  const cwd = input.cwd || '';

  switch (event) {
    case 'SessionStart': {
      await ensureDaemon();
      const resume = input.source === 'resume' || input.matcher === 'resume';
      await post(`/sessions/${sid}/start`, { pid: process.ppid, projectPath: cwd });
      await post(`/sessions/${sid}/activity`, {
        details: resume ? 'Resuming session...' : 'Starting session...',
        smallImageKey: 'starting', smallImageText: 'Starting up', priority: 'hook',
      });
      break;
    }
    case 'SessionEnd':
      await post(`/sessions/${sid}/end`, {});
      break;
    case 'UserPromptSubmit':
      await post(`/sessions/${sid}/activity`, { details: 'Thinking...', smallImageKey: 'thinking', smallImageText: 'Thinking...', priority: 'hook' });
      break;
    case 'PreToolUse': {
      const [details, icon, iconText] = TOOL_MAP[tool] || ['Working...', 'coding', 'Working'];
      await post(`/sessions/${sid}/activity`, { details, smallImageKey: icon, smallImageText: iconText, priority: 'hook' });
      break;
    }
    case 'PostToolUse':
      // 도구 실행 직후 — 클로드가 결과를 처리하는 중. 다음 도구 전까지 "작업 중"을 유지해
      // 긴 작업 사이에도 카드가 idle로 빠지지 않게 한다.
      await post(`/sessions/${sid}/activity`, { details: 'Thinking...', smallImageKey: 'thinking', smallImageText: 'Thinking...', priority: 'hook' });
      break;
    case 'Stop':
      await post(`/sessions/${sid}/activity`, { details: 'Finished', smallImageKey: 'idle', smallImageText: 'Idle', priority: 'hook' });
      break;
    case 'Notification':
      await post(`/sessions/${sid}/activity`, { details: 'Waiting for input', smallImageKey: 'idle', smallImageText: 'Idle', priority: 'hook' });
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

# discord-claude-presence

Claude Code가 지금 무엇을 하고 있는지(파일 편집 / 명령 실행 / 검색 / 생각 중 …)를
**Discord Rich Presence 카드**로 실시간 표시하는 연동 설정.

큰 Claude 로고 + 작업별 작은 아이콘이 Discord 프로필에 뜨고, 세션이 끝나면 자동으로 꺼집니다.

---

## 구성 한눈에 보기

```
Claude Code 세션
   │  (hook 이벤트를 stdin JSON 으로 전달)
   ▼
presence-hook.js          ← 이벤트 중계 (의존성 없음)
   │  HTTP POST  http://127.0.0.1:19452/sessions/<id>/...
   ▼
presence-daemon.js        ← 데몬 래퍼: 카드 문구를 세션 제목·현재 동작으로 교체
   └─ claude-presence 데몬  ← npm 전역 패키지 claude-code-discord-status (v2.0.1)
   │  Discord IPC
   ▼
Discord Rich Presence 카드
```

- **`presence-hook.js`** — Claude Code의 hook 이벤트(JSON)를 stdin으로 받아 데몬의 세션 API로 POST.
  의존성이 전혀 없고(Node 내장 모듈만 사용), 항상 조용히 `exit 0` 하므로 Claude Code 동작을 절대 막지 않음.
  데몬이 재시작돼 세션이 사라지면(404) 자동으로 다시 등록함.
- **`presence-daemon.js`** — 패키지 데몬을 그대로 실행하면서, Discord로 활동을 보내는 마지막 지점에서
  문구만 바꿔 끼우는 래퍼. 패키지 파일은 수정하지 않으며, 교체에 실패하면 데몬의 원래 문구가 나감.
- **데몬** — 별도 npm 전역 패키지(`claude-code-discord-status`)가 제공. Discord와 IPC로 연결되어 카드를 그림.
  hook이 래퍼를 거쳐 자동 기동하므로 따로 띄울 필요 없음. 출력은 `~/.claude-presence/daemon.log`에 쌓임.

## 카드에 표시되는 내용

| 열린 세션 | 첫째 줄 | 둘째 줄 |
|-----------|---------|---------|
| 1개 | 세션 제목 | 현재 동작 (`Editing a file` 등) |
| 2개 | 먼저 시작한 세션의 제목 | 다른 세션의 제목 |
| 3개 이상 | 최근에 움직인 두 세션 중 먼저 시작한 쪽 | 나머지 한 쪽 + `외 N개` |

- 세션 제목은 세션 기록(transcript)의 `custom-title`에서 읽음. 제목이 없는 세션은 프로젝트 폴더 이름이 나감.
- 세션이 여러 개일 때 지금 움직이는 세션과 동작은 작은 아이콘의 툴팁에 표시됨.
- ⚠️ 카드는 프로필을 볼 수 있는 모든 사람에게 보임 — 세션 제목에 공개하면 안 되는 이름을 쓰지 말 것.
- `claude-presence start`로 데몬을 직접 띄우면 래퍼를 거치지 않아 프리셋 문구가 나감.
  `claude-presence stop` 후 아무 세션에서나 프롬프트를 보내면 hook이 래퍼로 다시 띄움.

---

## 사전 준비

| 항목 | 내용 |
|------|------|
| Node.js | `presence-hook.js` 실행에 필요 (Claude Code 환경에 이미 있음) |
| 데몬 패키지 | `npm i -g claude-code-discord-status` (CLI 이름: `claude-presence`) |
| Discord | 데스크톱 앱이 켜져 있어야 카드가 표시됨 |
| 설정 파일 | `~/.claude-presence/config.json` (데몬이 생성/관리) |

---

## 설치 / 설정

### 1. 데몬 패키지 설치

```powershell
npm install -g claude-code-discord-status
claude-presence --help
```

설정은 `~/.claude-presence/config.json` 에 저장됩니다:

```json
{
  "discordClientId": "<your-discord-application-id>",
  "daemonPort": 19452,
  "preset": "professional",
  "daemonPath": "C:\\Users\\<you>\\AppData\\Roaming\\npm\\node_modules\\claude-code-discord-status\\dist\\daemon\\index.js"
}
```

`presence-hook.js`는 이 파일에서 `daemonPort`와 `daemonPath`를 읽습니다.

### 2. Claude Code hook 등록

`~/.claude/settings.json` 의 `hooks` 블록에 아래 6개 이벤트를 등록합니다.
(경로는 이 저장소의 `presence-hook.js` 절대경로로 맞추세요.)

```json
{
  "hooks": {
    "SessionStart":     [ { "matcher": "", "hooks": [ { "type": "command", "command": "node \"D:\\workspace\\discord-claude-presence\\presence-hook.js\"" } ] } ],
    "UserPromptSubmit": [ { "hooks": [ { "type": "command", "command": "node \"D:\\workspace\\discord-claude-presence\\presence-hook.js\"" } ] } ],
    "PreToolUse":       [ { "matcher": "Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell|Read|Grep|Glob|WebSearch|WebFetch|Task", "hooks": [ { "type": "command", "command": "node \"D:\\workspace\\discord-claude-presence\\presence-hook.js\"" } ] } ],
    "PostToolUse":      [ { "matcher": "Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell|Read|Grep|Glob|WebSearch|WebFetch|Task", "hooks": [ { "type": "command", "command": "node \"D:\\workspace\\discord-claude-presence\\presence-hook.js\"" } ] } ],
    "Notification":     [ { "hooks": [ { "type": "command", "command": "node \"D:\\workspace\\discord-claude-presence\\presence-hook.js\"" } ] } ],
    "Stop":             [ { "hooks": [ { "type": "command", "command": "node \"D:\\workspace\\discord-claude-presence\\presence-hook.js\"" } ] } ],
    "SessionEnd":       [ { "hooks": [ { "type": "command", "command": "node \"D:\\workspace\\discord-claude-presence\\presence-hook.js\"" } ] } ]
  }
}
```

### 3. 끝 — 새 세션을 열면 자동 작동

데몬을 미리 띄우거나 Windows 자동시작에 등록할 필요가 **없습니다**.
첫 세션의 `SessionStart` hook에서 `presence-hook.js`가 데몬이 꺼져 있는지 확인하고,
꺼져 있으면 백그라운드(detached) 프로세스로 직접 기동합니다.

---

### 4. (선택) devbox 웹앱·Codex 카드 따로 띄우기

Discord는 앱(Client ID)마다 카드를 한 장씩 붙입니다. 앱을 따로 등록하면 세 곳에서 동시에 일할 때 카드가 세 장 나옵니다.

1. [Discord 개발자 페이지](https://discord.com/developers/applications)에서 앱을 두 개 만듭니다. **앱 이름이 카드 제목**이 됩니다(예: `devbox`, `Codex`).
   General Information의 App Icon에 그림을 올리고 Application ID를 복사합니다.
2. `~/.claude-presence/config.json`에 적고 데몬을 다시 시작합니다.

   ```json
   "cards": {
     "devbox": { "clientId": "<devbox 앱의 Application ID>" },
     "codex":  { "clientId": "<Codex 앱의 Application ID>" }
   }
   ```

   `image`를 더하면 큰 그림을 정할 수 있습니다(그 앱의 Rich Presence에 올린 그림 이름이나 https 주소).
   지금 하는 일을 나타내는 작은 아이콘은 큰 그림 위에 겹치므로 적어 두는 것이 좋습니다.
   앱 아이콘을 그대로 쓰려면 `https://cdn.discordapp.com/app-icons/<Application ID>/<icon>.png`를 적습니다.
   `<icon>`은 `https://discord.com/api/v10/applications/<Application ID>/rpc`에 나옵니다. 아이콘을 바꾸면 이 값도 바뀝니다.
3. Codex가 신호를 보내게 `~/.codex/hooks.json`을 만듭니다. Codex 앱의 설정 > Hooks(터미널은 `/hooks`)에서 **확인하고 신뢰해야** 실행됩니다.

   ```json
   {
     "hooks": {
       "UserPromptSubmit": [ { "hooks": [ { "type": "command", "command": "node \"D:\\workspace\\discord-claude-presence\\presence-hook.js\" --codex" } ] } ],
       "PreToolUse": [ { "hooks": [ { "type": "command", "command": "node \"D:\\workspace\\discord-claude-presence\\presence-hook.js\" --codex" } ] } ],
       "PostToolUse": [ { "hooks": [ { "type": "command", "command": "node \"D:\\workspace\\discord-claude-presence\\presence-hook.js\" --codex" } ] } ],
       "Stop": [ { "hooks": [ { "type": "command", "command": "node \"D:\\workspace\\discord-claude-presence\\presence-hook.js\" --codex" } ] } ],
       "Interrupt": [ { "hooks": [ { "type": "command", "command": "node \"D:\\workspace\\discord-claude-presence\\presence-hook.js\" --codex", "timeout": 3 } ] } ],
       "SessionEnd": [ { "hooks": [ { "type": "command", "command": "node \"D:\\workspace\\discord-claude-presence\\presence-hook.js\" --codex", "timeout": 3 } ] } ]
     }
   }
   ```

- 일하는 카드가 devbox, Claude Code, Codex 순서로 함께 보입니다. Discord가 "플레이 중"은 한 장만 보여 주므로 맨 앞 카드만 "플레이 중"이고 나머지는 "시청 중"입니다.
- 경과 시간은 카드마다 따로 갑니다. devbox와 Codex는 일을 시작한 때부터 셉니다.
- 적지 않은 종류는 Claude 카드에 함께 나옵니다. Codex 카드는 일하는 동안만 보입니다.
- devbox 카드는 웹앱을 켜 둔 동안 보입니다. 답하는 중이면 그 대화와 하는 일, 아니면 `<열어 둔 대화> / 대기 중`이나 `<메뉴> / 보는 중`입니다.
- 작은 아이콘에 마우스를 올리면 지금 하는 일과 대화가 나옵니다.
- devbox 카드에는 대화 이름이 나옵니다. Codex 카드에는 대화 이름과 폴더를 보내지 않습니다.

---

## 동작 방식 (전부 자동)

| 시점 | hook 이벤트 | Discord 카드 표시 |
|------|-------------|-------------------|
| 세션 시작 | `SessionStart` | `Starting session...` (데몬 자동 기동 + 세션 등록) |
| 세션 재개 | `SessionStart` (resume) | `Resuming session...` |
| 프롬프트 제출 | `UserPromptSubmit` | `Thinking...` |
| 파일 편집 | `PreToolUse` (Write/Edit/MultiEdit) | `Editing a file` |
| 명령 실행 | `PreToolUse` (Bash/PowerShell) | `Running a command` |
| 파일 읽기 | `PreToolUse` (Read) | `Reading a file` |
| 검색 | `PreToolUse` (Grep/Glob) | `Searching codebase` |
| 웹 검색/가져오기 | `PreToolUse` (WebSearch/WebFetch) | `Searching the web` |
| 서브태스크 | `PreToolUse` (Task) | `Running a subtask` |
| 도구 완료 후 | `PostToolUse` | `Thinking...` (결과 처리 중 — 작업 중 표시 유지) |
| 응답 종료 | `Stop` | `Finished` (idle) |
| 입력 대기 | `Notification` | `Waiting for input` (idle) |
| 세션 종료 | `SessionEnd` | presence OFF |

작업별 아이콘 키 매핑은 `presence-hook.js`의 `TOOL_MAP`에 정의되어 있습니다.

> **실시간 반영**: 도구를 쓸 때마다 `PreToolUse`(시작)와 `PostToolUse`(완료) 두 이벤트가 발생해
> 카드가 수시로 갱신됩니다. Windows에서 명령은 `PowerShell` 툴로 나가므로 매처에 `PowerShell`을 포함해야
> 명령 실행도 실시간 반영됩니다. 또한 긴 단일 작업 중 카드가 idle로 빠지지 않도록
> `~/.claude-presence/config.json`의 `idleTimeout`/`removeTimeout`을 늘릴 수 있습니다(예: 30분 / 60분).

---

## 검증

새 세션에서 아무 작업이나 한 뒤:

```powershell
claude-presence status
```

```
Daemon Status
  Discord    Connected
  Sessions   1 active      ← 성공
  Preset     Professional
```

`Sessions 1 active`가 뜨고 Discord에 카드가 보이면 정상입니다.

---

## 기술 스택

- **Node.js** (내장 모듈 `http`/`fs`/`os`/`path`/`child_process`만 사용 — 무의존성)
- **Claude Code Hooks** (SessionStart / UserPromptSubmit / PreToolUse / PostToolUse / Notification / Stop / SessionEnd)
- **데몬**: [`claude-code-discord-status`](https://www.npmjs.com/package/claude-code-discord-status) v2.0.1 (CLI: `claude-presence`)
- **Discord Rich Presence** (데몬이 Discord IPC로 연결)

---

## 트러블슈팅

- **카드가 안 뜸** → Discord 데스크톱 앱이 켜져 있는지 확인. `claude-presence status`에서 `Discord Connected` 확인.
- **`Sessions 0 active`** → hook 경로(절대경로)와 `~/.claude/settings.json` 등록 상태 확인.
- **데몬이 안 켜짐** → `~/.claude-presence/config.json`의 `daemonPath`가 실제 설치 경로를 가리키는지 확인.
  로그: `~/.claude-presence/daemon.log`.

---

## 출처 / 크레딧

이 저장소는 아래 프로젝트와 글을 바탕으로 한 **개인용 연동 설정**입니다.
핵심 데몬(`claude-code-discord-status`)은 Bruno Jurković가 만들었으며, 모든 공로는 원저자에게 있습니다.

- 원본 글: [Claude Code has a Discord status now — Bruno Jurković](https://brunoj.com/claude-code-has-a-discord-status-now/)
- 데몬 GitHub: [BrunoJurkovic/claude-code-discord-status](https://github.com/BrunoJurkovic/claude-code-discord-status)
- npm: [`claude-code-discord-status`](https://www.npmjs.com/package/claude-code-discord-status)

이 저장소가 추가한 부분은 위 데몬을 Windows에서 안정적으로 물리기 위한 무의존성 hook
(`presence-hook.js`)과 설정·문서뿐입니다.

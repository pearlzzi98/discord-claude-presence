# CLAUDE.md

이 저장소에서 작업할 때 Claude Code가 참고할 컨텍스트.

## 프로젝트 정체성

`discord-claude-presence`는 **Claude Code의 hook을 외부 npm 데몬에 연결하는 글루/설정 프로젝트**다.
직접 Discord와 통신하지 않는다 — 그 일은 별도 패키지(`claude-code-discord-status`)의 데몬이 한다.
이 저장소가 책임지는 것은 **hook 이벤트를 데몬 API로 중계하는 파일**, **카드 문구를 바꾸는 데몬 래퍼**,
**상태를 보여 주고 데몬을 다루는 트레이** 셋뿐이다.

## 핵심 파일

- **`presence-hook.js`** — Claude Code hook 이벤트(JSON)를 stdin으로 받아
  `http://127.0.0.1:<port>`의 데몬 세션 API로 POST한다.
  - 무의존성: Node 내장 모듈만 사용 (`http`/`fs`/`os`/`path`/`child_process`).
  - 항상 조용히 `exit 0` (+ 4초 안전 타임아웃). **절대 Claude Code를 막지 않는다.**
  - `ensureDaemon()` (SessionStart·UserPromptSubmit에서 호출): 데몬 health 체크 → 꺼져 있으면
    `presence-daemon.js`를 거쳐 detached로 자동 기동, 출력은 `~/.claude-presence/daemon.log`에 append.
  - `report()`: details를 `"<동작> · <세션 제목>"`으로 보낸다. 404(데몬 재시작·답변 종료로 세션 없음)면 다시 등록 후 재전송.
    `revive=false`(Notification)면 다시 등록하지 않는다.
  - **Stop = 세션 종료**: 답변이 끝나면 `/end`로 세션 목록에서 바로 뺀다(끝난 세션이 "Finished"로 남지 않게).
    남은 세션이 없으면 래퍼가 대기 카드를 보낸다.
    다음 프롬프트의 404 처리로 다시 등록된다. 답변 뒤 입력 대기 Notification은 뺀 세션을 되살리지 않는다.
  - `readSessionTitle()`: 제목을 다음 순서로 찾는다 —
    ① `<기록 폴더>/<세션 id>/custom-title.json`의 `customTitle`(이름 바꾸기, 새 형식)
    ② `transcript_path` 끝 512KB의 마지막 `custom-title` 항목(예전 형식)
    ③ `~/.claude/sessions/<pid>.json`의 `name`(앱·Remote Control에서 붙인 이름. `bridge-cse-…` 자동 이름은 무시).
    devbox Remote Control 세션은 ①이나 ③에만 제목이 있다. 모두 없으면 워크트리 세션(`…/.claude/worktrees/<이름>`)은 저장소 이름을 쓴다.
  - `config.daemonUrl`이 있으면 원격 모드: 그 주소로 보내고 데몬을 띄우지 않는다. 닿지 않으면
    `~/.claude-presence/unreachable`을 남기고 60초 동안 전송을 건너뛴다(PC가 꺼져 있어도 도구 호출이 느려지지 않게).
  - `--codex`: Codex의 `~/.codex/hooks.json`이 붙여 부른다. 세션 id에 `codex-`를 붙이고 제목은 늘 `Codex`다
    (Codex의 대화 이름은 물음에서 저절로 만들어져 공개하면 안 된다). `SessionStart`는 무시, `Interrupt`는 Stop과 같다.
    Codex 앱은 한 프로세스가 여러 대화를 돌리므로 `projectPath`를 대화마다 다르게 보낸다(데몬이 pid+경로로 같은 세션을 가린다).
  - `TOOL_MAP`: tool_name → `[details, smallImageKey, smallImageText]` 매핑. 새 작업 표시를 추가하려면 여기 수정.
- **`presence-daemon.js`** — 데몬 래퍼. 패키지 데몬은 hook의 details를 카드에 쓰지 않고 프리셋 문구를 고르므로,
  `@xhayper/discord-rpc`의 `ClientUser.prototype.setActivity`를 감싸 전송 직전에 `details`/`state`를 교체한다.
  - 세션 목록은 데몬 자신의 `GET /sessions`에서 읽는다. 문구 조합은 `buildCard()` (export됨 — 단독 테스트 가능).
    세션 1개 = 제목 / 동작. 2개 이상 = 모든 세션 이름을 두 줄에 나눠 나열(처음 본 순서 `firstSeen` — 답변마다
    빠졌다 다시 등록돼도 자리 유지, 같은 이름은 `×N`, 128자를 넘치면 `외 N개`). 툴팁은 가장 최근 동작 · 그 세션.
  - 패키지 파일은 수정하지 않는다. 데몬 내부 코드가 아니라 라이브러리 공개 API와 HTTP API에만 기대므로
    패키지 업데이트에 비교적 안전하다. 교체 실패 시 원래 문구로 나간다.
  - **경과 시간**은 데몬(래퍼) 시작 시각 하나로 고정(`CLOCK_START`). 세션이 바뀌거나 답변이 끝나도 0으로 돌아가지 않는다.
  - **Tailscale 중계**: `config.relayHost`(이 PC의 Tailscale 주소)가 있으면 `relayPort`(기본 19453)에서
    다른 컴퓨터의 hook 요청을 받아 데몬(127.0.0.1)으로 넘긴다. 세션 API(POST start/activity/end)와
    GET /health만 통과, 출발지는 100.64.0.0/10·루프백만, 본문 16KB 제한. LAN이 아니라 Tailscale 주소에만 묶는다
    (node.exe 방화벽 허용 규칙이 전 포트라서). `createRelay`/`isAllowedPeer` export — 단독 테스트 가능.
  - **대기 카드**: 작업 중인 세션이 없으면 카드를 지우지 않고 `Claude Code / 대기 중`을 보낸다(`IDLE_CARD`).
    데몬의 `clearActivity`를 가로채 대기 카드로 바꾸고, Discord에 (다시) 연결되면(`ready`) 바로 지금 카드를 보낸다.
    카드가 사라지는 건 숨기기와 데몬 종료 때뿐이다. 특정 세션 제목을 남기지 않아 끝난 세션이 계속 보이지 않는다.
  - **카드 나누기**: Discord는 Client ID마다 카드 한 장이다. `config.cards`의 `devbox`·`codex`에 `clientId`가 있으면
    세션 id 앞머리(`KINDS`: `web-`, `codex-`)로 갈라 앱마다 Discord 연결을 하나씩 더 맺어 보낸다(`startExtraCards`).
    **Discord 앱은 "플레이 중"(type 0)을 앱이 달라도 한 장만 내보낸다** (2026-12-27 실제 화면과 Discord 웹 클라이언트 코드로 확인).
    그래서 devbox → Claude → Codex 순서로 맨 앞에서 일하는 카드만 "플레이 중", 나머지는 "시청 중"(type 3)으로 보내 함께 보이게 한다(`headOf`).
    "시청 중"끼리는 최근에 보낸 것이 위로 오므로, 셋이 함께 일할 때 Codex가 바뀌면 Claude를 다시 보내 순서를 지킨다.
    윗줄 문구는 Discord가 정하므로 "작업 중"은 활동 이름(`name`)에 넣는다. Claude의 대기 카드는 다른 곳이 일하는 동안 지운다.
    경과 시간은 카드마다 따로다: devbox·Codex는 그 카드가 일을 시작한 때, Claude는 `CLOCK_START`.
    **켜 두기만 한 devbox**: 웹앱은 답하지 않을 때도 세션 `web-open`(`VIEW`)으로 `대기 중 · <열어 둔 대화들>`이나 `보는 중 · <메뉴>`를 보낸다.
    같은 카드에 일하는 세션이 있으면 `web-open`은 빼고(`sessionsOf`), 이것만 있으면 제목이 `devbox 작업 중`이 아니라 `devbox`다.
    **작은 아이콘**(`ICONS`): 상태 그림은 Claude 앱에만 올라가 있어 나눈 카드에는 Discord CDN 주소로 넣는다(`iconOf`). 툴팁은 가장 최근 `<동작> · <세션>`.
    없는 종류는 Claude 카드에 함께 나온다. 나눈 카드는 세션이 없으면 지운다(대기 카드는 Claude 것만).
  - **카드 숨기기**: `~/.claude-presence/paused` 파일이 있으면 카드를 지운 채 둔다. `fs.watchFile`로 파일을 보고
    생기면 즉시 지우고(`Card hidden`), 지워지면 지금 카드를 다시 보낸다(`Card shown`). 숨긴 동안 들어온 활동은 보내지 않는다.
  - `PRESENCE_DEBUG=1`로 띄우면 Discord로 나가는 문구를 `Card: … | … | since <시작 시각>`으로 출력한다.
- **`presence-tray.ps1`** — 트레이 아이콘 (Windows PowerShell 5.1, 추가 설치 없음). `/health`를 3초마다 읽어
  아이콘 색(초록 표시 중 · 회청 세션 없음 · 회색 숨김 · 주황 Discord 끊김 · 빨강 데몬 꺼짐)과 툴팁(세션 수·가동 시간)으로 보여 준다.
  - 메뉴: 카드 숨기기 / 데몬 (재)시작(래퍼 경유) / 로그 열기 / 로그인 시 자동 시작(시작 프로그램 폴더 바로가기) / 트레이 종료.
  - 트레이를 띄우면 데몬이 꺼져 있을 때 래퍼로 띄운다. 트레이를 꺼도 데몬은 계속 돈다. 이름 있는 mutex로 하나만 뜬다.
  - **재시작은 세션을 보존한다**: 데몬은 세션 목록을 메모리에만 두므로, 재시작 전에 `/sessions`를 받아 두었다가
    다시 등록한다. 안 그러면 긴 명령을 돌리는 세션(다음 hook까지 신호 없음)이 한동안 카드에서 빠진다.
    JSON은 UTF-8 바이트로 보낸다(PowerShell 5.1 문자열 본문은 한글이 깨지거나 BOM 때문에 Invalid JSON).
  - 같은 기능을 명령으로도 쓸 수 있다: `-Action status|start|restart|hide|show|autostart-on|autostart-off`.
  - **UTF-8 BOM으로 저장할 것** — PowerShell 5.1은 BOM이 없으면 한글을 깨뜨린다.
  - 자동 시작 바로가기는 그것을 만든 스크립트 경로를 가리킨다 — 워크트리가 아니라 본 체크아웃의 트레이에서 켤 것.

## 외부 의존 (이 저장소 밖)

- **데몬 패키지**: `claude-code-discord-status` v2.0.1 (npm 전역). CLI 이름은 `claude-presence`.
  - 데몬 본체: `…/npm/node_modules/claude-code-discord-status/dist/daemon/index.js`
- **설정**: `~/.claude-presence/config.json` — `daemonPort`(19452), `daemonPath`, `preset`, `discordClientId`, `cards`(나눌 카드의 앱),
  `relayHost`/`relayPort`(PC에서 원격 요청을 받을 때). `presence-hook.js`가 여기서 포트/데몬경로/`daemonUrl`을 읽는다.
- **hook 등록**: `~/.claude/settings.json`의 `hooks` 블록에 7개 이벤트가 `presence-hook.js`를 호출하도록 등록됨
  (SessionStart / UserPromptSubmit / PreToolUse / PostToolUse / Notification / Stop / SessionEnd).
- **devbox(원격 VM) 세션**: `pearlzzi98/devbox` 저장소(PC의 `D:\workspace\local-to-remote`)가 VM 정본이다.
  거기의 `vm/hooks/presence-hook.js`가 이 저장소 `presence-hook.js`의 **사본**이고, `setup.sh`가
  `~/.claude/hooks/`에 설치, `dotfiles/claude-presence.config.json`(`daemonUrl` = `http://local-pc:19453`)을
  `~/.claude-presence/config.json`으로 설치, `dotfiles/settings.hooks.json`에 7개 이벤트를 배선한다.
  **`presence-hook.js`를 고치면 그 사본도 같이 갱신할 것** (`tests/test-discord-presence.sh`가 계약을 검사).
- **devbox 웹앱**: 웹앱은 Claude의 hook을 끄고 실행하므로 위 사본을 쓰지 않는다. devbox 저장소의 `web/presence.py`가
  답의 시작·끝과 하는 일의 종류를 중계로 직접 보낸다(세션 id `web-<대화>`, 카드에는 `<대화 이름> / 읽는 중` 등. 이름이 정해지기 전에는 `devbox 웹앱` — 물음의 첫 줄은 보내지 않음).
  켜 둔 동안에는 `web-open` 하나로 열어 둔 대화나 메뉴를 보낸다.
  `"<동작> · <제목>"` 형식이나 세션 API를 바꾸면 그 파일도 같이 맞출 것.

## 작업 시 주의

- `presence-hook.js`는 이벤트마다 새로 실행되므로 수정하면 **열려 있는 세션에도 즉시** 반영된다.
  `settings.json`의 hook 등록 변경도 실행 중 세션이 다시 읽는 것을 확인함(2026-12-10, devbox Remote Control 세션).
- 데스크톱 앱에서 세션을 **보기만** 하면 프로세스가 없어 hook이 돌지 않는다 — 데몬이 알 방법이 없다.
  카드에는 hook을 보낸(작업 중인) 세션만 오른다.
- Windows에서 node의 홈 폴더는 `HOME`이 아니라 `USERPROFILE`이다. `HOME=…`으로 격리한 테스트가
  실제 `~/.claude-presence/config.json`을 읽어 라이브 데몬에 보낼 수 있으니, 격리 테스트는 Linux(devbox)에서 돌릴 것.
- `presence-daemon.js`를 수정하면 데몬을 다시 띄워야 한다: 트레이의 "데몬 (재)시작" 또는
  `presence-tray.ps1 -Action restart`. `claude-presence start`로 직접 띄우면 래퍼를 거치지 않아 프리셋 문구가 나간다.
- hook 이벤트별 동작은 `main()`의 `switch (event)`에 있다. details/아이콘 문구를 바꾸려면 거기 또는 `TOOL_MAP`.
- 검증은 `claude-presence status`로 `Sessions N active` 확인, 카드 문구는 `PRESENCE_DEBUG=1` 출력으로 확인.
- 테스트로 데몬에 JSON을 보낼 때 PowerShell 파이프(BOM)나 Git Bash의 curl(`\\`→`\` 변환)을 쓰면 `Invalid JSON`이 난다.
  node 스크립트로 보낼 것.
- 카드는 공개된다 — 세션 제목·프로젝트 이름이 그대로 나간다는 점을 문구 관련 변경 시 항상 고려할 것.
- DIY 잔재(`presence.js`, `hook-status.js`, `status.json`, `start-presence.vbs`, `generate-icon.js`)는
  모두 제거됨. 소스는 `presence-hook.js`·`presence-daemon.js`·`presence-tray.ps1` 셋만 유지한다 — 다시 늘리지 말 것
  (트레이는 2026-12-10 사용자 결정으로 추가).

## 출처

- 원본 글: https://brunoj.com/claude-code-has-a-discord-status-now/ (Bruno Jurković)
- 데몬 원저자/저장소: https://github.com/BrunoJurkovic/claude-code-discord-status
- 이 저장소는 위 데몬을 Windows에서 물리기 위한 hook/설정/문서 래퍼다. 데몬 자체 공로는 원저자에게 있다.

## 저장소 상태

- git 저장소다. 기본 브랜치 `main`, 원격 `origin` = https://github.com/pearlzzi98/discord-claude-presence (**public**).
- `node_modules/`는 `.gitignore`로 제외. 실제 설정(`~/.claude-presence/config.json`)은 저장소 밖이라 추적되지 않는다.
- 추적 파일에 시크릿·토큰류 없음(공개 안전). 노출되는 건 공용 기본 Client ID 자리(플레이스홀더), 워크스페이스 경로, 포트뿐.
- 진행 이력: `docs/todo/<YYYY-MM-DD>_<주제>.md` (미완료는 `- [ ]`, 완료는 `- [x]`).

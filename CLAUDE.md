# CLAUDE.md

이 저장소에서 작업할 때 Claude Code가 참고할 컨텍스트.

## 프로젝트 정체성

`discord-claude-presence`는 **Claude Code의 hook을 외부 npm 데몬에 연결하는 글루/설정 프로젝트**다.
직접 Discord와 통신하지 않는다 — 그 일은 별도 패키지(`claude-code-discord-status`)의 데몬이 한다.
이 저장소가 책임지는 것은 **hook 이벤트를 데몬 API로 중계하는 한 파일**뿐이다.

## 핵심 파일

- **`presence-hook.js`** — 이 저장소의 유일한 소스. Claude Code hook 이벤트(JSON)를 stdin으로 받아
  `http://127.0.0.1:<port>`의 데몬 세션 API로 POST한다.
  - 무의존성: Node 내장 모듈만 사용 (`http`/`fs`/`os`/`path`/`child_process`).
  - 항상 조용히 `exit 0` (+ 4초 안전 타임아웃). **절대 Claude Code를 막지 않는다.**
  - `ensureDaemon()` (SessionStart에서만 호출): 데몬 health 체크 → 꺼져 있으면 detached로 자동 기동.
  - `TOOL_MAP`: tool_name → `[details, smallImageKey, smallImageText]` 매핑. 새 작업 표시를 추가하려면 여기 수정.

## 외부 의존 (이 저장소 밖)

- **데몬 패키지**: `claude-code-discord-status` v2.0.1 (npm 전역). CLI 이름은 `claude-presence`.
  - 데몬 본체: `…/npm/node_modules/claude-code-discord-status/dist/daemon/index.js`
- **설정**: `~/.claude-presence/config.json` — `daemonPort`(19452), `daemonPath`, `preset`, `discordClientId`.
  `presence-hook.js`가 여기서 포트/데몬경로를 읽는다.
- **hook 등록**: `~/.claude/settings.json`의 `hooks` 블록에 6개 이벤트가 `presence-hook.js`를 호출하도록 등록됨
  (SessionStart / UserPromptSubmit / PreToolUse / Notification / Stop / SessionEnd).

## 작업 시 주의

- `presence-hook.js`를 수정하면 **새 세션부터** 반영된다(hook은 세션 시작 시 로드).
- hook 이벤트별 동작은 `main()`의 `switch (event)`에 있다. details/아이콘 문구를 바꾸려면 거기 또는 `TOOL_MAP`.
- 검증은 항상 `claude-presence status`로 `Sessions N active` 확인.
- DIY 잔재(`presence.js`, `hook-status.js`, `status.json`, `start-presence.vbs`, `generate-icon.js`)는
  모두 제거됨. `presence-hook.js` 하나만 유지하는 것이 현재 설계다 — 다시 늘리지 말 것.

## 출처

- 원본 글: https://brunoj.com/claude-code-has-a-discord-status-now/ (Bruno Jurković)
- 데몬 원저자/저장소: https://github.com/BrunoJurkovic/claude-code-discord-status
- 이 저장소는 위 데몬을 Windows에서 물리기 위한 hook/설정/문서 래퍼다. 데몬 자체 공로는 원저자에게 있다.

## 저장소 상태

- git 저장소다. 기본 브랜치 `main`, 원격 `origin` = https://github.com/pearlzzi98/discord-claude-presence (**public**).
- `node_modules/`는 `.gitignore`로 제외. 실제 설정(`~/.claude-presence/config.json`)은 저장소 밖이라 추적되지 않는다.
- 추적 파일에 시크릿·토큰류 없음(공개 안전). 노출되는 건 공용 기본 Client ID 자리(플레이스홀더), 워크스페이스 경로, 포트뿐.
- 진행 이력: `docs/todo/<YYYY-MM-DD>_<주제>.md` (미완료는 `- [ ]`, 완료는 `- [x]`).

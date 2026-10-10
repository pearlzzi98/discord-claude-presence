# CLAUDE.md

이 저장소에서 작업할 때 Claude Code가 참고할 컨텍스트.

## 프로젝트 정체성

`discord-claude-presence`는 **Claude Code의 hook을 외부 npm 데몬에 연결하는 글루/설정 프로젝트**다.
직접 Discord와 통신하지 않는다 — 그 일은 별도 패키지(`claude-code-discord-status`)의 데몬이 한다.
이 저장소가 책임지는 것은 **hook 이벤트를 데몬 API로 중계하는 파일**과 **카드 문구를 바꾸는 데몬 래퍼** 둘뿐이다.

## 핵심 파일

- **`presence-hook.js`** — Claude Code hook 이벤트(JSON)를 stdin으로 받아
  `http://127.0.0.1:<port>`의 데몬 세션 API로 POST한다.
  - 무의존성: Node 내장 모듈만 사용 (`http`/`fs`/`os`/`path`/`child_process`).
  - 항상 조용히 `exit 0` (+ 4초 안전 타임아웃). **절대 Claude Code를 막지 않는다.**
  - `ensureDaemon()` (SessionStart·UserPromptSubmit에서 호출): 데몬 health 체크 → 꺼져 있으면
    `presence-daemon.js`를 거쳐 detached로 자동 기동, 출력은 `~/.claude-presence/daemon.log`에 append.
  - `report()`: details를 `"<동작> · <세션 제목>"`으로 보낸다. 404(데몬 재시작으로 세션 소실)면 다시 등록 후 재전송.
  - `readSessionTitle()`: `transcript_path` 파일 끝 512KB에서 마지막 `custom-title` 항목을 읽는다.
  - `TOOL_MAP`: tool_name → `[details, smallImageKey, smallImageText]` 매핑. 새 작업 표시를 추가하려면 여기 수정.
- **`presence-daemon.js`** — 데몬 래퍼. 패키지 데몬은 hook의 details를 카드에 쓰지 않고 프리셋 문구를 고르므로,
  `@xhayper/discord-rpc`의 `ClientUser.prototype.setActivity`를 감싸 전송 직전에 `details`/`state`를 교체한다.
  - 세션 목록은 데몬 자신의 `GET /sessions`에서 읽는다. 문구 조합은 `buildCard()` (export됨 — 단독 테스트 가능).
  - 패키지 파일은 수정하지 않는다. 데몬 내부 코드가 아니라 라이브러리 공개 API와 HTTP API에만 기대므로
    패키지 업데이트에 비교적 안전하다. 교체 실패 시 원래 문구로 나간다.
  - `PRESENCE_DEBUG=1`로 띄우면 Discord로 나가는 문구를 `Card: … | …`로 출력한다.

## 외부 의존 (이 저장소 밖)

- **데몬 패키지**: `claude-code-discord-status` v2.0.1 (npm 전역). CLI 이름은 `claude-presence`.
  - 데몬 본체: `…/npm/node_modules/claude-code-discord-status/dist/daemon/index.js`
- **설정**: `~/.claude-presence/config.json` — `daemonPort`(19452), `daemonPath`, `preset`, `discordClientId`.
  `presence-hook.js`가 여기서 포트/데몬경로를 읽는다.
- **hook 등록**: `~/.claude/settings.json`의 `hooks` 블록에 7개 이벤트가 `presence-hook.js`를 호출하도록 등록됨
  (SessionStart / UserPromptSubmit / PreToolUse / PostToolUse / Notification / Stop / SessionEnd).

## 작업 시 주의

- `presence-hook.js`는 이벤트마다 새로 실행되므로 수정하면 **열려 있는 세션에도 즉시** 반영된다.
  `settings.json`의 hook 등록(이벤트·매처) 변경만 새 세션부터 적용된다.
- `presence-daemon.js`를 수정하면 데몬을 다시 띄워야 한다: `claude-presence stop` 후 아무 세션에서 프롬프트 제출.
  `claude-presence start`로 직접 띄우면 래퍼를 거치지 않아 프리셋 문구가 나간다.
- hook 이벤트별 동작은 `main()`의 `switch (event)`에 있다. details/아이콘 문구를 바꾸려면 거기 또는 `TOOL_MAP`.
- 검증은 `claude-presence status`로 `Sessions N active` 확인, 카드 문구는 `PRESENCE_DEBUG=1` 출력으로 확인.
- 테스트로 데몬에 JSON을 보낼 때 PowerShell 파이프(BOM)나 Git Bash의 curl(`\\`→`\` 변환)을 쓰면 `Invalid JSON`이 난다.
  node 스크립트로 보낼 것.
- 카드는 공개된다 — 세션 제목·프로젝트 이름이 그대로 나간다는 점을 문구 관련 변경 시 항상 고려할 것.
- DIY 잔재(`presence.js`, `hook-status.js`, `status.json`, `start-presence.vbs`, `generate-icon.js`)는
  모두 제거됨. 소스는 `presence-hook.js`와 `presence-daemon.js` 둘만 유지한다 — 다시 늘리지 말 것.

## 출처

- 원본 글: https://brunoj.com/claude-code-has-a-discord-status-now/ (Bruno Jurković)
- 데몬 원저자/저장소: https://github.com/BrunoJurkovic/claude-code-discord-status
- 이 저장소는 위 데몬을 Windows에서 물리기 위한 hook/설정/문서 래퍼다. 데몬 자체 공로는 원저자에게 있다.

## 저장소 상태

- git 저장소다. 기본 브랜치 `main`, 원격 `origin` = https://github.com/pearlzzi98/discord-claude-presence (**public**).
- `node_modules/`는 `.gitignore`로 제외. 실제 설정(`~/.claude-presence/config.json`)은 저장소 밖이라 추적되지 않는다.
- 추적 파일에 시크릿·토큰류 없음(공개 안전). 노출되는 건 공용 기본 Client ID 자리(플레이스홀더), 워크스페이스 경로, 포트뿐.
- 진행 이력: `docs/todo/<YYYY-MM-DD>_<주제>.md` (미완료는 `- [ ]`, 완료는 `- [x]`).

# 2026-06-11 — presence-hook 단일 파일 체계로 전환

Claude Code hook → Discord Rich Presence 연동을 `presence-hook.js` 단일 파일 + npm 데몬 자동기동
방식으로 정리한 세션. DIY 잔재 제거 및 문서 부트스트랩 포함.

## 기능

- [x] `~/.claude/settings.json`에 6개 hook(SessionStart / UserPromptSubmit / PreToolUse /
  Notification / Stop / SessionEnd)을 `presence-hook.js`로 연결 — 확인 결과 이미 목표 상태와 동일해
  교체 불필요.
- [x] 데몬 자동 기동 동작 검증: `claude-presence status` → `Discord Connected`, `Sessions 1 active`,
  `Searching codebase — active` 실시간 반영 확인. (데몬 = `claude-code-discord-status` v2.0.1)

## 개선

- [x] DIY 잔재 정리: 남아있던 `status.json` 삭제. (`presence.js`, `hook-status.js`,
  `start-presence.vbs`, `generate-icon.js`는 이미 부재) 이제 루트 핵심 파일은 `presence-hook.js` 하나.
- [x] 문서 부트스트랩: `README.md`(설치/동작/검증/트러블슈팅), `CLAUDE.md`(프로젝트 컨텍스트) 신규 작성.

## 버그수정

- (이번 세션 없음)

## 이어서 할 일 / 미완료

- [ ] **git 저장소 초기화** — 현재 `discord-claude-presence`는 git 저장소가 아님(원격 없음).
  `git init` + `.gitignore`(node_modules) + 첫 커밋 필요. 영향: 저장소 루트 전체.
- [ ] **`.gitignore` 작성** — `node_modules/` 등 제외. 영향: 저장소 루트.
- [ ] **drawio 연동 다이어그램 추가(선택)** — `docs/diagrams/`에 hook→데몬→Discord 흐름도.
  현재 다이어그램 파일 없음. 영향: `docs/diagrams/`.
- [ ] **`TOOL_MAP` 아이콘 키 검증(선택)** — `presence-hook.js`의 smallImageKey들이 데몬에 실제
  업로드된 아이콘 key와 모두 일치하는지 확인. 영향: `presence-hook.js`, 데몬 preset 아이콘셋.

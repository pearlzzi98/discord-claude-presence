# TODO — discord-claude-presence

전체 진행 현황 집계. 세션별 상세는 `docs/todo/<날짜>_<주제>.md` 참고.

## 완료

- [x] hook 6종을 `presence-hook.js`로 연결 (`~/.claude/settings.json`)
- [x] 데몬 자동 기동 + presence 카드 동작 검증 (`claude-presence status` → Sessions 1 active)
- [x] DIY 잔재 제거 (`status.json` 등) — 핵심 파일 `presence-hook.js` 단일화
- [x] 문서 부트스트랩 (`README.md`, `CLAUDE.md`)
- [x] git 초기화 + `.gitignore` + `main` 브랜치 + GitHub push (`pearlzzi98/discord-claude-presence`)
- [x] 히스토리에서 기본 Client ID 제거 (amend + force-push)
- [x] 원본 출처/크레딧 추가 (Bruno Jurković)
- [x] public 공개 안전성 검증 후 저장소 public 전환

## 미완료

- [ ] (선택) `docs/diagrams/`에 hook→데몬→Discord 흐름 drawio 다이어그램
- [ ] (선택) `presence-hook.js`의 `TOOL_MAP` 아이콘 key ↔ 데몬 업로드 아이콘 정합성 점검

세부 이력: [docs/todo/2026-06-11_presence-hook-cutover.md](docs/todo/2026-06-11_presence-hook-cutover.md)

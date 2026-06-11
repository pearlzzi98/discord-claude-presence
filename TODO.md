# TODO — discord-claude-presence

전체 진행 현황 집계. 세션별 상세는 `docs/todo/<날짜>_<주제>.md` 참고.

## 완료

- [x] hook 6종을 `presence-hook.js`로 연결 (`~/.claude/settings.json`)
- [x] 데몬 자동 기동 + presence 카드 동작 검증 (`claude-presence status` → Sessions 1 active)
- [x] DIY 잔재 제거 (`status.json` 등) — 핵심 파일 `presence-hook.js` 단일화
- [x] 문서 부트스트랩 (`README.md`, `CLAUDE.md`)

## 미완료

- [ ] git 저장소 초기화 (`git init` + 첫 커밋) — 저장소 루트
- [ ] `.gitignore` 작성 (`node_modules/` 제외) — 저장소 루트
- [ ] (선택) `docs/diagrams/`에 hook→데몬→Discord 흐름 drawio 다이어그램
- [ ] (선택) `presence-hook.js`의 `TOOL_MAP` 아이콘 key ↔ 데몬 업로드 아이콘 정합성 점검

세부 이력: [docs/todo/2026-06-11_presence-hook-cutover.md](docs/todo/2026-06-11_presence-hook-cutover.md)

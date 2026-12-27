# 2026-12-27 — devbox 웹앱·Codex·Claude Code 카드 따로 띄우기

## 기능

- [x] devbox 웹앱: 답하는 동안 `devbox 웹앱 / 답변 작성 중` (devbox 저장소 `web/presence.py`가 Tailscale 중계로 보냄)
- [x] 카드 나누기: `config.cards`에 앱을 적으면 종류마다 카드 한 장 (`presence-daemon.js`)
- [x] devbox 웹앱을 켜 두기만 해도 `<열어 둔 대화> / 대기 중`이나 `<메뉴> / 보는 중` (세션 `web-open`, `sessionsOf`)
- [x] devbox·Codex 카드에도 상태 아이콘과 툴팁 (`iconOf`)
- [x] Codex 신호: `presence-hook.js --codex` + `~/.codex/hooks.json`

## 버그수정

- [x] 이름이 같은 세션만 여럿이면 둘째 줄이 `Claude Code`로 나오던 것 — 지금 동작을 쓴다
- [x] devbox·Codex 카드가 프로필에 안 보이던 것 — Discord가 "플레이 중"은 한 장만 내보낸다. 맨 앞 카드만 "플레이 중", 나머지는 "시청 중"으로 보낸다(`headOf`)

## 이어서 할 일 / 미완료

- [x] [수동: 로그인] Discord 앱 두 개 등록 → Application ID를 `config.cards`에 적기
- [ ] [수동: 기기] Codex 앱에서 hook 신뢰하기 (`~/.codex/hooks.json`은 설치함)
- [ ] 실제 Discord 프로필에서 실제 devbox·Codex 작업이 나오는지 확인
- [ ] devbox에 웹앱 새 버전 설치

## 결정

| 항목 | 결정 | 이유 |
|---|---|---|
| devbox 카드의 제목 | 대화 이름 | 사용자 결정. 이름이 정해지기 전에 쓰는 물음의 첫 줄은 보내지 않는다 |
| Codex 카드의 제목 | `Codex` 고정 | hook에 대화 이름이 오지 않는다 |
| 일하지 않을 때 | Codex 카드는 지움, devbox는 웹앱을 닫으면 지움, Claude는 대기 카드 유지 | 켜 둔 devbox는 대기 중으로 보이게(사용자 결정). 쓰지 않는 앱이 늘 "플레이 중"으로 보이지 않게 |
| 카드 배치 | devbox → Claude → Codex 순서로 함께 | 사용자 결정. 번갈아 보이기(15초)를 써 본 뒤 바꿨다 |
| 경과 시간 | 카드마다 따로 | 사용자 결정 |
| "작업 중" 문구 | 활동 이름에 넣음(`devbox 작업 중`) | 윗줄 문구는 Discord가 정해 바꿀 수 없다 |
| Codex 범위 | PC의 Codex만 | devbox에 붙이면 웹앱의 GPT 답이 두 카드에 겹쳐 나올 수 있다 |

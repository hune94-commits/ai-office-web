# AI 비서실 (ai-office-web)

비서 4명(산이 · 부하피클 · 뮤즈 · 부이)과 한 화면에서 일하는 정적 웹 앱입니다.
GitHub Pages 로 서비스되고, 서버는 [ai-office-relay](https://github.com/hune94-commits/ai-office-relay) 입니다.

## 화면

1. **비서실 지시** — 대상 선택 → 1회 질문 → 25초마다 새 답변 확인, 화면에 뜬 메시지는 즉시 확인(ack).
2. **에이전트 채팅방** — 28초마다 피드 동기화, 5인 말풍선, 회의 중계는 배지로 접어 표시.

### 말풍선 색

| 구분 | 위치 | 색 |
| --- | --- | --- |
| 나 | 오른쪽 | `#FEE500` (노랑) |
| 산이 `pickle` | 왼쪽 | 민트 |
| 부하피클 `pickle2` | 왼쪽 | 하늘 |
| 뮤즈 `muse` | 왼쪽 | 연보라 |
| 부이 `vooy` | 왼쪽 | 살구 |

### 자동 회의

입력창 위 `💬 1회 질문 / 🤝 자동 회의` 토글 + `4턴 / 6턴 / 8턴`(기본 4) + 참여 에이전트 체크.
선택값은 `sessionStorage` 에 저장됩니다. 1턴 머리말(`[자동 회의 n/m] 주제:`)은 떼고 주제만 보여 주고,
2턴 이후 중계문은 `🤝 회의 2/4 · 피클에게 전달 중` 한 줄 배지로 접힙니다(누르면 원문).
`정리`·`되돌리기` 는 **이 화면에서만** 동작하고 서버 기록은 건드리지 않습니다.

## 설정

`config.js` 의 공개 값 두 개만 채우면 됩니다. 비밀 키는 절대 넣지 마세요.

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "…apps.googleusercontent.com",
  RELAY_BASE_URL: "https://<Render 주소>",
};
```

Google Cloud 콘솔 → OAuth 클라이언트(웹) → **승인된 JavaScript 원본**에
`https://hune94-commits.github.io` 를 등록해야 로그인 버튼이 동작합니다.

## 홈 화면에 추가 (PWA)

`manifest.webmanifest` + `sw.js` 로 앱처럼 설치할 수 있습니다.

- Android(크롬·삼성인터넷): 주소창 오른쪽 `⋮` → **앱 설치 / 홈 화면에 추가**
- iPhone(사파리): 공유 버튼 → **홈 화면에 추가**
- 이름 `AI 비서실` · `standalone`(주소창 없이) · 테마 `#1a7f5a` · 아이콘 `icon.svg` / `icon-192.png` / `icon-512.png` / `icon-maskable-512.png`
- 서비스 워커는 **네트워크 우선**이라 평소엔 항상 최신 파일을 쓰고, 오프라인일 때만 캐시로 껍데기를 엽니다(로그인과 릴레이 통신은 원래부터 네트워크 필요).
- 바로가기 `?tab=room` 으로 열면 채팅방 탭부터 시작합니다.

## @멘션 묶음 표시

`@전체` 처럼 여러 명에게 한 번에 보내면 서버는 대상마다 항목을 따로 만들지만,
화면에서는 같은 문구·같은 시각(10초 이내)의 내 질문을 **한 말풍선**으로 묶어 보여 줍니다.
그 아래에 도착한 답변만 차례로 붙고, 아직 대기 중인 대상은 하단 상태줄(`다음 답변을 기다려요 · …`)에만 표시됩니다.

## 로그인·세션

- Google Identity Services 로그인 → 서버에서 ID 토큰 검증 → 24시간 세션 토큰 발급.
- 세션은 `sessionStorage` 에만 저장(탭을 닫으면 사라짐). 만료·`401` 이면 로그인 화면으로 돌아갑니다.
- 서버의 `ALLOWED_EMAILS` 에 없는 계정은 403.

## 배포 (GitHub Pages)

`main` 브랜치 루트를 그대로 올리면 됩니다. Pages 설정: Branch `main` / `/ (root)`.
`https://hune94-commits.github.io/ai-office-web/`

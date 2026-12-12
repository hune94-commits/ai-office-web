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

## 로그인·세션

- Google Identity Services 로그인 → 서버에서 ID 토큰 검증 → 24시간 세션 토큰 발급.
- 세션은 `sessionStorage` 에만 저장(탭을 닫으면 사라짐). 만료·`401` 이면 로그인 화면으로 돌아갑니다.
- 서버의 `ALLOWED_EMAILS` 에 없는 계정은 403.

## 배포 (GitHub Pages)

`main` 브랜치 루트를 그대로 올리면 됩니다. Pages 설정: Branch `main` / `/ (root)`.
`https://hune94-commits.github.io/ai-office-web/`

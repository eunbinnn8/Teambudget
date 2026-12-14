# CLAUDE.md — 팀 예산관리

구글 시트(DB) + Apps Script 웹앱(API) + GitHub Pages(화면)로 만드는 팀 예산관리 페이지.

## 작업 규칙

1. **작업을 시작하면 먼저 읽는다:** [prd.md](prd.md) → [plan.md](plan.md) → [status.md](status.md)
2. **구현 전에 plan 을 확인받는다.** plan.md 는 2026-12-14 승인됨. 승인된 plan 안의 단계는 매번 묻지 않고 이어서 진행한다. plan 자체(범위·순서·기능)를 바꿔야 하면 plan.md 를 먼저 고치고 확인받는다.
3. **단계가 끝나면 status.md 를 갱신한다.** 단계 상태, 정해진 것, 확인이 필요한 것, 다음 할 일, 작업 기록.
4. **가상 데이터만 쓴다.** 실제 부서·사람 이름·금액·개인정보를 코드, 시트, 예시, 문서 어디에도 넣지 않는다.
5. **비밀값을 파일에 쓰지 않는다.** API 키·비밀번호·토큰·개인 계정 정보를 파일에 넣지 않는다. 페이지에 비밀번호를 넣어 "보호"하는 방식도 쓰지 않는다 (브라우저에서 보이므로 보안이 아니다). 웹앱 주소는 `docs/config.js` 에만 두고, 공개된다는 점은 prd 7장에 적힌 한계로 다룬다.
6. **모르면 묻는다.** 요구사항이 애매하거나 prd 에 없는 결정이 필요하면 추측하지 말고 사용자에게 묻는다.

## 구조

```
apps-script/Code.gs   Apps Script 웹앱 (사용자가 편집기에 붙여 넣음)
docs/index.html       화면
docs/app.js           화면 동작, API 호출
docs/config.js        API_URL 한 줄
```

## 기술 규칙

- 화면 → Apps Script: `POST` + `Content-Type: text/plain;charset=utf-8`, 본문은 JSON 문자열. `application/json` 금지 (CORS 사전 요청으로 막힘)
- 응답: `{ok:true, data, warnings}` / `{ok:false, error:{code, message}}`
- 쓰기 작업(등록·수정·삭제)은 모두 `LockService.getScriptLock()` 안에서, 변경이력 시트 기록까지 포함
- 삭제는 상태를 `삭제`로만 바꾼다. 행을 지우지 않는다
- 로그인: 팀 공용 비밀번호는 스크립트 속성 `TEAM_PASSWORD` 에만. `create`·`update`·`delete` 는 서버가 토큰을 확인한다(`WRITE_ACTIONS`). 조회는 토큰 없이. 비밀번호를 코드·문서·대화에 쓰지 않는다
- 실제 비밀번호를 모르므로 "맞는 비밀번호" 경로는 모의 환경에서만 시험한다. 실제 웹앱에서는 거절 경로(토큰 없음·틀린 비밀번호)만 시험한다 — 틀린 비밀번호 시험은 잠금 횟수에 들어가니 최소로
- 검증은 서버(`Code.gs`)가 기준. 화면 검증은 편의용
- 화면에 값을 넣을 때 `textContent` 사용, `innerHTML` 에 데이터 넣지 않기
- 외부 라이브러리·빌드 도구 없이 순수 HTML/JS
- 문서와 화면 문구는 한국어

## 직접 하기 · 사용자 작업 최소화

- **검증은 Claude 가 직접 한다.** 웹앱 API 직접 호출, 헤드리스 크롬(`C:/Program Files/Google/Chrome/Application/chrome.exe`)으로 화면 조작, 배포 전에는 Node vm 에서 `Code.gs` 를 돌리는 모의 환경. 사용자에게 "실행해서 결과 알려 달라"고 하지 않는다.
- Windows 의 curl 은 명령줄 한글이 깨진다. 한글이 든 요청은 Python/Node 로 보낸다.
- Apps Script 반영은 `clasp push` → `clasp deploy -i <기존 배포ID>` (주소 유지). "새 배포"는 주소가 바뀌므로 쓰지 않는다. clasp 를 못 쓰면 사용자에게 붙여 넣기·"배포 관리 → 수정 → 새 버전"을 한 번에 모아 요청한다.
- 사용자에게는 Claude 가 못 하는 일(구글 로그인·권한 동의, GitHub 저장소 설정)만 한 번에 모아 요청한다.
- git commit / push, 외부 공개는 사용자 승인 후에만 한다.
- clasp 인증 파일(`~/.clasprc.json`)과 `.clasp.json` 은 저장소에 넣지 않는다.

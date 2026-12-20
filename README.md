# 카카오톡 채널 고객응대 현황판

카카오톡 채널 관리자센터의 **1:1 채팅 목록**을 읽어 총 문의 / 읽지 않음 / 미응답 / 답변 완료 / 완료 수를 집계하고,
미응답 상담을 오래 기다린 순으로 보여주는 **읽기 전용** 현황판입니다. 어제 대비 미응답 증감, 24시간 초과 강조 포함.

![demo](docs/dashboard-demo.png)
> 위 화면은 **데모 데이터**로 만든 것입니다(실제 채널 아님).

## 구조 (중요)

```
[내 PC]  npm run login  → 사람이 직접 로그인/추가인증 (세션을 .auth/ 에 보관)
[내 PC]  npm run collect → 브라우저 자동화로 목록 읽기 → 집계 → data/history.json
                          └ (선택) DASHBOARD_URL 로 집계 결과만 전송
[Railway] npm start     → 현황판 웹 (집계 결과 조회 전용)
```

- **수집은 로그인·추가인증이 필요하므로 사람이 있는 PC에서 실행**합니다. Railway에서는 수집하지 않고 현황판만 띄웁니다.
- 카카오 공식 API로는 기존 대화를 가져올 수 없어 관리자센터 웹 화면을 Playwright로 읽습니다.
- 읽기 전용: 메시지 전송, 상담 상태 변경, 입력/제출 동작이 코드에 없습니다. 클릭은 목록의 "다음 페이지" 버튼(설정 시)뿐입니다.
- 고객 이름·대화 원문은 읽지도, 저장하지도 않습니다. 저장되는 것은 날짜별 집계 숫자와 미응답 건의 `마지막 메시지 시각 / 상담 상태 / 읽지않음 여부` 뿐입니다(저장 시 허용 필드만 복사).
- 계정·비밀번호·인증번호는 코드/환경변수에 없습니다. 브라우저 세션(쿠키)만 `.auth/`(gitignore)에 보관됩니다.

## 실행 순서

사전 준비: Node 20+ (권장 22)

```bash
npm install
npx playwright install chromium     # 수집 PC에서 1회
cp .env.example .env                # KAKAO_CENTER_URL 을 본인 채널 주소로 수정
```

1. **선택자 보정 (최초 1회, 필수)** — 관리자센터 화면 구조는 비공개라 `config/selectors.json` 의 값은 추정값입니다.
   ```bash
   npm run inspect
   ```
   창이 열리면 로그인 후 1:1 채팅 목록 화면에서 대기하면, 첫 번째 행의 태그/클래스 구조(텍스트 제외)가 출력됩니다.
   이를 보고 `row`, `time`, `status`, `unread`, `listContainer`, `statusRules` 를 수정하세요.
   - 화면 상단 탭/필터에 표시되는 건수(예: 전체 N, 미답변 N)가 있다면 `pageCounts` 에 선택자를 넣으면 **수집 집계와 자동 대조**됩니다.
2. **로그인** — `npm run login`
   브라우저 창이 열리면 카카오 계정으로 **직접** 로그인합니다. 추가인증(카카오톡/SMS)이 뜨면 직접 완료합니다.
   채팅 목록이 확인되면 세션이 저장되고 창이 닫힙니다.
3. **수집** — `npm run collect`
   목록을 끝까지(스크롤/다음 버튼) 읽고 요약을 출력하며 `data/history.json` 에 저장합니다.
4. **현황판 확인** — `npm start` 후 http://localhost:3000 (같은 `data/` 를 읽음)

세션이 만료되기 전까지 3번만 반복하면 됩니다(작업 스케줄러/cron 가능).

## 로그인이 풀렸을 때 / 추가인증이 떴을 때

| 상황 | `npm run collect` (무인) | `HEADED=1 npm run collect` (창 열림) |
|---|---|---|
| 로그인 필요 | 즉시 중단, **종료코드 10**, "`npm run login` 실행" 안내 | 창에서 사람이 로그인하면 이어서 수집 (최대 10분 대기) |
| 추가인증 요청 | 즉시 중단, **종료코드 11** | 자동화는 아무것도 누르지 않고 대기, 사람이 인증 완료하면 이어서 수집 |
| 목록/선택자 문제 | 종료코드 12 | 〃 |

인증을 자동으로 처리하거나 우회하는 코드는 없습니다. 중단된 날은 수집 기록이 없으므로, 현황판 상단에
"오늘 수집 기록이 없습니다" 경고가 표시됩니다.

## 집계 기준

- 총 문의 = 목록의 전체 상담 수. 읽지 않음은 다른 상태와 겹칠 수 있고, 미응답/답변/완료는 서로 겹치지 않습니다.
- 상태는 행의 상태 배지 문구를 `statusRules`(정규식, 위에서부터 검사)로 분류합니다. 분류 못 한 행은 `분류불가`로 세고 현황판에 경고합니다.
- 시각 표기(`오후 3:20`, `어제`, `12월 18일`, `2025. 12. 18.` 등)를 KST 기준으로 변환합니다. 날짜만 있는 경우 "(날짜만)" 으로 표시합니다.
- 같은 날 여러 번 실행하면 마지막 결과가 그날 기록이 됩니다. 어제 대비는 직전 기록일과 비교합니다.

## GitHub → Railway 배포

1. GitHub에 push, Railway에서 "Deploy from GitHub repo" 선택 (`railway.json` 포함).
2. Variables 설정:
   - `INGEST_TOKEN` : 긴 무작위 문자열 (수집 PC의 전송 인증용)
   - `DASH_USER`, `DASH_PASS` : 현황판 조회용 Basic 인증 (**반드시 설정**, 미설정 시 누구나 조회 가능)
   - `DATA_DIR=/data`
3. Railway Volume을 `/data` 에 마운트 (없으면 재배포 때 기록이 사라져 "어제 대비"가 깨집니다).
4. 수집 PC의 `.env` 에 `DASHBOARD_URL=https://<앱>.up.railway.app`, `INGEST_TOKEN=<같은 값>` 을 넣으면 `npm run collect` 마다 집계 결과가 전송됩니다.

## Vercel 배포 (Railway 대신)

Vercel은 디스크가 임시이므로 기록 저장소로 **Upstash Redis** 가 필요합니다. 코드는 환경변수가 있으면 자동으로 Redis, 없으면 파일에 저장합니다.

1. Vercel에서 저장소 import (`vercel.json`, `api/index.js` 포함). Framework Preset은 Other.
2. Vercel Marketplace에서 Upstash Redis를 연결하면 `KV_REST_API_URL`/`KV_REST_API_TOKEN` 이 자동 주입됩니다(직접 `UPSTASH_REDIS_REST_URL`/`_TOKEN` 을 넣어도 됨).
3. Environment Variables: `INGEST_TOKEN`, `DASH_USER`, `DASH_PASS` (Basic 인증, 필수). `DATA_DIR`·볼륨은 불필요.
4. 수집 PC `.env` 의 `DASHBOARD_URL` 을 Vercel 주소로 설정.

모든 요청이 Express 함수로 들어가므로(정적 파일도 `web/` 를 함수가 서빙) 조회 인증이 화면에도 적용됩니다.
Redis 저장소는 가짜 Upstash 서버로 테스트했고, 실제 Vercel/Upstash 배포는 아직 검증하지 못했습니다.

## 테스트

```bash
CHROMIUM_PATH=/path/to/chromium npm test   # 설치된 Chromium을 쓸 때. 기본은 playwright install 한 브라우저
```
단위 테스트(시각 파싱·집계·저장 필드 제한·서버 인증)와 **모의 관리자센터**(무한 스크롤/다음 버튼, 로그인·추가인증 화면)를 대상으로 한 수집기 테스트가 있습니다.

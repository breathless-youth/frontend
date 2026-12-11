# apps/web

Vite + React 웹 앱. 모바일이 원격 URL 웹뷰로 여는 모든 화면(홈·기록·설정·세션·소셜)의 실제 구현이다([ADR 0001](../../docs/adr/0001-webview-based-study-room-architecture.md)). 브라우저로 직접 접속해도 같은 화면이 뜨므로 독립 브라우저 서비스로도 배포 가능하다. 배경은 루트 [CLAUDE.md](../../CLAUDE.md)와 [ADR 0003](../../docs/adr/0003-phased-rollout-webview-mvp-then-native.md).

## 역할·구조

싱글 세션과 멀티룸(`getUserMedia` + MediaPipe + 표준 `RTCPeerConnection` P2P, [ADR 0006](../../docs/adr/0006-p2p-mesh-stomp-over-livekit.md))을 포함한 모든 화면의 구현체이다. 모바일 웹뷰가 원격 URL로 그대로 열고 브라우저로 직접 접근하는 독립 배포도 가능하다.

- `src/routes/`는 페이지 컴포넌트(`react-router-dom` 연결), `src/features/`는 기능 디렉터리, `src/lib/utils.ts`는 `cn` 등 공용 유틸.
- `src/components/ui/`는 shadcn 스타일 프리미티브. 새 컴포넌트는 이 디렉터리 관례(`cva` variants, `cn` 헬퍼)를 따른다.
- 경로 별칭 `@/*` → `src/*`는 `tsconfig.app.json`·`vite.config.ts` 양쪽에 있다. 하나만 바꾸지 말 것.

## 개인정보 원칙 (변경 불가)

브라우저 MediaPipe 추론은 클라이언트에서만 한다. 원본 프레임·얼굴 데이터를 서버로 보내지 않는다. 멀티룸에서 카메라 영상은 WebRTC P2P로 상대 참여자에게 전송되지만(서버 미경유, 녹화·저장 안 함) AI 분석용 원본 데이터는 전송하지 않는다. 싱글/멀티 안내 문구를 동일하게 쓰지 말 것. 근거는 [ADR 0002](../../docs/adr/0002-native-mobile-study-room-and-independent-web.md).

## 관측 도구 식별자 정제 (Sentry · GA4 · Amplitude)

신 앱 셸은 URL에 `userId`를 싣지 않지만, 토큰이 없는 구 앱 웹뷰는 여전히 모든 문서를 `?userId=N`으로 열고 웹은 그 값을 구 방식 신원으로 쓴다(`lib/userId.ts`의 `legacyUserId`). 그래서 관측 도구로 나가는 URL에서 식별자를 정제하는 것이 상시 규칙이다. **왜 이런 구조인지, fail-closed 원칙, 실제 겪은 사고는 [ADR 0008](../../docs/adr/0008-observability-identifier-scrubbing.md)에 있다.** 정제 규칙의 단일 소스는 `lib/sanitizePath.ts`의 `ALLOWED_SEARCH_PARAMS`이고 GA4·Sentry가 함께 쓴다. **분석용 쿼리를 추가하면 이 목록에 명시적으로 추가한다.**

### Sentry (`lib/sentry.ts`)

- **DSN은 `VITE_SENTRY_DSN` 환경변수로만 주입한다**(미설정이면 초기화 건너뜀, 하드코딩 금지). **스크러빙 콜백 네 개를 모두 유지할 것** — `beforeSend`·`beforeSendTransaction`·`beforeSendSpan`·`beforeBreadcrumb`. `beforeSend`는 에러 이벤트에서만 불리므로 트랜잭션·스팬·브레드크럼은 나머지 셋이 막는다. 에러 경로만 막고 계약을 지켰다고 판단하지 말 것.
- **Session Replay는 카메라 차단 조건으로만 켠다.** `blockAllMedia: true` + 카메라 요소 `sentry-block` 이중 태깅. transport의 `stripUserIdParam`과 `useCompression: false`는 한 세트다. **새 식별자 쿼리 파라미터는 `ALLOWED_SEARCH_PARAMS`(전송 허용 목록)에 넣지 말고 `stripUserIdParam`의 제거 패턴에만 추가한다.** rrweb 브레드크럼·성능 스팬은 `scrubRecordingEvent`, `replay_event`는 `scrubReplayEvent`가 씻는다. `sanitizeUrl`은 비 http(s) 스킴(`blob:`·`data:`)에서 스킴만 남긴다(그대로 정제하면 망가진다). 앱은 여전히 리플레이 금지(전 화면 WebView 셸이라 실익 없음). 근거는 [ADR 0008](../../docs/adr/0008-observability-identifier-scrubbing.md).
- **처리된 실패는 `reportHandled(error, tag)`로 보낸다**(핵심 기능이 죽거나 저하되는 실패에만, 다음 실행에서 복구되는 무해한 실패에는 쓰지 않는다). 렌더 크래시는 라우트 레벨 `Sentry.ErrorBoundary`가 받고 바운더리 밖 에러는 `createRoot`의 React 19 에러 훅(`sentryRootOptions`)이 잡는다. **`onCaughtError`를 `sentryRootOptions`에 추가하지 말 것**(이중 전송). `vi.mock("@sentry/react")`로 `captureException`을 세는 테스트는 쓰지 말 것(가짜 단언). 세션 에러 태그는 `session_phase`·`bridge` 둘이고 값은 enum/boolean만(자유 문자열·식별자 금지).
- **`environment`는 `import.meta.env.MODE`를 쓰지 않는다.** `vite.config.ts`의 `define`이 배포 환경과 커밋(`__DEPLOY_ENV__`·`__RELEASE__`)을 주입한다. 값은 배포 워크플로의 `VITE_DEPLOY_ENV`·`GITHUB_SHA`이고, 없으면 Vercel 시스템 변수를 쓴다.
- 소스맵은 `sentryVitePlugin`이 `SENTRY_AUTH_TOKEN`이 있을 때만 올린다. **`VITE_` 접두사 금지**(번들에 노출). **`turbo.json`의 `build.env`에서 이 토큰을 빼지 말 것**(빠지면 소스맵 업로드가 티 나지 않게 꺼진다). release는 클라이언트 `__RELEASE__`와 같은 상수를 쓰고(어긋나면 스택트레이스가 압축된 채 남음), 커밋 SHA가 없으면 업로드하지 않는다. `sourcemap: "hidden"` + 업로드 후 `.map` 삭제로 공개 사이트에 소스가 노출되지 않게 한다. 토큰을 바꾼 뒤에는 Sentry Source Maps에서 실제 업로드를 확인한다.

### GA4 (`lib/analytics.ts`)

- **측정 ID는 `VITE_GA4_MEASUREMENT_ID`로만 주입한다**(미설정이면 초기화 건너뜀). SPA라 자동 page_view를 끄고 `AnalyticsRouteTracker`가 라우트마다 보내므로 GA4 콘솔에서 "브라우저 기록 이벤트 기반 페이지 조회"를 꺼둘 것(중복 집계 방지).
- **전송 경로는 반드시 `sanitizePagePath()`를 거친다**(`window.location.href` 그대로 금지). 공부 상태·집중률·카메라 데이터·사용자 식별자를 이 웹 GA4 스트림으로 보내지 말 것. 앱 스트림(네이티브 Firebase Analytics)은 예외다 — 푸시 타겟팅을 위해 Amplitude 이벤트 사본과 백엔드 userId를 받는다([ADR 0010](../../docs/adr/0010-native-firebase-analytics-for-push-targeting.md)). 두 스트림은 GA4 속성도 다르다(웹 속성 ↔ Firebase 프로젝트별 속성).

### Amplitude (`lib/amplitude.ts`)

Amplitude만 수집 범위가 넓다(서버 `user_id` 연결, autocapture, UTM, IP, 공부 도메인 지표). **이 규칙을 GA4·Sentry로 옮겨 쓰지 말 것.**

- **API 키는 `VITE_AMPLITUDE_API_KEY`로만 주입한다**(하드코딩 금지). autocapture는 `pageViews`를 끄고 `sessions`·`elementInteractions`·`formInteractions`·`fileDownloads`는 켠다. **`remoteConfig.fetchRemoteConfig`를 다시 켜지 말 것**(콘솔 설정이 로컬을 덮어써 리뷰를 우회한다). autocapture 변경은 코드로만 한다.
- **URL 정제는 `sanitizeUrlPlugin`이 `init()`보다 먼저 `add()`로 등록돼 전송 직전 일괄로 한다.** 이 플러그인과 `pageUrlEnrichment: false`·`attribution: { trackingMethod: "userProperty" }`는 한 세트라 하나만 되돌리면 누수가 되살아난다. 정제 대상은 `URL_EVENT_PROPERTIES`·`URL_USER_PROPERTIES` 명시 목록이고 키 이름 규칙으로 자동 판별하지 말 것. **검증은 `amplitudePipeline.test.ts`가 한다**(SDK를 mock하지 않고 fetch body를 본다).
- **Session Replay는 카메라 차단 조건으로만 켠다.** `blockSelector: ["video", ".amp-block"]` + 카메라 요소 `amp-block`·`sentry-block` 함께 태깅. 캔버스 수집은 꺼두고 수집률은 Amplitude 콘솔이 결정한다. `@amplitude/unified`는 금지.
- **user_id는 `?userId=N`을 `readUserId()`로 검증해 `setAmplitudeUserId()`로 넣는다.** 서버 값 그대로 보내고(해시·접두어 금지) 번호를 붙이는 곳은 `initAmplitude()` 말미와 `AnalyticsRouteTracker`이고 페이지뷰 전송보다 먼저 호출한다. 그 밖에는 브라우저 로그아웃이나 데이터 삭제가 실패했을 때 뗀 신원을 다시 붙이는 `PcProfileMenu`·`BrowserDataSection`에서만 호출한다. `userId`가 `null`이면 이미 붙은 신원을 지우지 않는다. 신원을 떼는 곳은 브라우저 로그아웃과 브라우저 데이터 삭제의 `resetAmplitudeUser()`뿐이고, 새 비회원 번호는 `AnalyticsRouteTracker`가 평소처럼 붙인다. **웹 GA4(gtag)·Sentry에는 보내지 않는다.** 유일한 예외는 네이티브 Firebase Analytics(앱 스트림)로, 앱이 같은 번호를 GA user_id로 붙인다([ADR 0010](../../docs/adr/0010-native-firebase-analytics-for-push-targeting.md)).
- **네이티브 Firebase Analytics 포워딩은 `lib/firebaseAnalyticsBridge.ts`의 destination 플러그인 하나다.** Amplitude 이벤트·`$identify` 유저 속성을 브리지 `analytics-event`·`analytics-user-properties`로 앱에 넘긴다(FCM 콘솔 타겟팅용, [ADR 0010](../../docs/adr/0010-native-firebase-analytics-for-push-targeting.md)). 이벤트 이름은 목록을 따로 두지 않지만 **값은 토큰만** 통과한다(`packages/types`의 `ANALYTICS_PARAM_VALUE_PATTERN` — enum·에러 코드·정제된 경로·버전은 통과, 공백·한글이 든 자유 문자열은 걸린다. 네이티브도 같은 상수로 다시 거른다). **유저 속성은 `FIREBASE_USER_PROPERTY_KEYS` 화이트리스트만** 넘기고 `$unset`은 `null`로 옮겨 GA 쪽 값을 지운다(GA4 커스텀 유저 속성 25개 한도 — 키를 늘리면 GA 맞춤 정의 등록도 필요). boolean은 문자열로 접는다. 브라우저 단독 모드에서는 아무것도 나가지 않는다.
- 유입 채널은 autocapture `attribution`(UTM·referrer)과 `setAcquisitionChannel()`(자기 신고) 두 경로다. 후자를 지우지 말 것. 공부 도메인 지표(`study_session_started/ended/submitted`)는 `useStudyRoomSession`이 보내고 `ended`는 세션당 한 번, `submitted`는 시도마다이며 집계는 `computeSessionTotals` 결과를 그대로 넘긴다. 다만 `pause_sec`은 뽀모도로 휴식을 뺀 값이고 휴식은 `break_sec`로 따로 싣는다.
- 네이티브 셸 이벤트(`source: "native"`)는 `useNativeAnalyticsRelay`가 받고 카탈로그는 `apps/mobile/lib/nativeAnalytics.ts`가 소유한다(웹은 형식만 검증). 룸 내부 상태 전이 이벤트는 **실제 전이가 일어났을 때만** 찍고(핸들러마다 찍으면 전이 없이도 난다), 권한 상태는 이벤트가 아니라 user property(`camera_permission`), autocapture `Element Clicked`는 SDK 소유 안전망으로만 본다. 구독을 건 뒤 `analytics-ready`를 보내는 순서를 바꾸지 말 것(그 사이 도착한 이벤트가 버려진다). 목록·규칙은 [native-analytics 설계 문서](../../docs/superpowers/specs/2026-09-04-native-analytics-bridge-design.md).
- **설치 유입 경로는 `lib/installAttribution.ts`가 남긴다.** 앱이 보낸 `install-attribution`을 `useNativeAnalyticsRelay`가 받아 `install_source`·`install_ad`·`install_utm_*`를 setOnce로 남기고, 원문은 서버로 보낼 때까지 localStorage에 보관한 뒤에만 앱에 받았다고 답한다. 초대코드는 사용자 속성에 싣지 않는다. 메타 암호문은 웹에서 풀지 말 것(복호화 키는 서버에만 둔다).
- **분석 도구를 더하거나 보내는 항목을 늘리면 개인정보처리방침도 고친다.** Amplitude·Google·Sentry는 7조 처리 위탁과 8조 국외 이전, Meta 앱 이벤트는 9조 행태정보에 있다(2026-11-04 시행). 원본은 랜딩이고 앱 사본은 `legalDocuments.ts`라 둘을 같이 고친다. 경위는 [privacy-policy-analytics-sync.md](../../docs/privacy-policy-analytics-sync.md).
- 그룹 공부방 이벤트(`group_room_*`)는 위키 27절이 원본이고, 다른 사람이 한 일로 생기는 가입·내보내짐은 `groupMembershipTracker.ts`가 내 그룹 목록 차이로 보낸다.

### Meta 광고 전환 (`lib/metaAppEvents.ts`)

앱 설치 광고의 전환은 브리지 `meta-app-event`로 네이티브 Meta SDK에 넘긴다(BY-644, `track-event`의 역방향). **전환 목록은 이 파일이 소유한다** — 네이티브는 이름을 해석하지 않고 형식(영문자 시작·영숫자·`_`·`-`·공백·40자 이내, 파라미터 25개·문자열/수)만 검증하므로 여기만 고치면 웹 배포로 끝난다.

- **Amplitude의 의도적 부분집합이다.** Amplitude 함수와 같은 자리에서 같은 값으로 부르되, Meta는 광고 최적화용 소수의 전환만 원하고 여기 실린 것은 전부 Meta 서버로 나간다(개인정보처리방침 9조 행태정보). 이벤트를 늘릴 때는 그 이유를 이 파일 주석에 남긴다. 예외는 순공 5분 달성(`trackMetaFocusMilestone`, 표준 이벤트 `fb_mobile_achievement_unlocked`)뿐이다. 광고 관리자는 이벤트를 파라미터 값으로 걸러 열을 만들 수 없어 Meta에만 따로 보내고, Amplitude는 `study_session_ended`의 `focusSec`으로 같은 것을 센다. 이 표준 이벤트를 다른 성취에 쓰지 말 것(광고 관리자 열이 순공 5분 달성자 수로 읽힌다).
- 파라미터는 enum·수만, boolean은 1/0으로 접는다. 식별자·초대코드·자유 문자열 금지. 복원 진입(`restored`)·유예 재입장은 새 전환이 아니라 보내지 않는다.
- 브라우저 단독 모드와 Meta env 없는 앱 빌드에서는 조용히 버려진다 — 호출부에서 분기하지 말 것.

## 네이티브 브리지 (`lib/bridge.ts`)

- **`postToNative`의 `try/catch`를 제거하지 말 것.** 존재 검사를 통과해도 호출이 throw할 수 있다(웹뷰 파괴 중 iOS `ReactNativeWebView.postMessage` 껍데기만 남는 경우).
- 게스트 토큰(BY-527): 웹은 access 토큰만 `lib/auth/tokenSource.ts`의 메모리에 들고, refresh 토큰은 브리지를 건너오지 않는다. 메시지 타입과 파서에 refresh 토큰 필드를 추가하지 말 것.
- 토큰 출처는 `main.tsx`의 `initTokenSource()`가 `createRoot` 전에 한 번 정한다. 브리지가 있고 URL에 `guestAuth=1`이 있으면 브리지 출처, 브리지가 없으면 브라우저 비회원 출처(`lib/auth/browserTokenSource.ts`)를 만든다. 표시 없는 구버전 앱과 검색 로봇(`navigator.webdriver`, 로봇 사용자 에이전트)은 출처가 없고 `apiFetch`는 헤더 없이 오늘처럼 보낸다. 라우트 안 훅으로 바꾸지 말 것. 자식 effect의 react-query 요청이 `App` effect보다 먼저 돌아 첫 요청이 토큰 없이 나간다.
- 브라우저 출처는 refresh 토큰을 서버의 `__Host-refresh_token` HttpOnly 쿠키에 두고, 웹은 access 토큰만 탭 메모리에 든다. 열자마자 `POST /api/auth/refresh`로 쿠키 신원을 되찾고, 쿠키가 없거나(400 `VALIDATION_FAILED`) 무효면(401) 새 기기 UUID로 `POST /api/users`에 등록한다. 다른 400(`API-Version` 불일치 등)에는 등록하지 않는다. UUID는 어디에도 저장하지 않는다. 네트워크 오류·5xx에는 새로 등록하지 않는다(잠깐의 장애로 기록이 다른 사람 것이 된다). 브라우저 새 비회원은 온보딩 없이 홈으로 간다.
- 같은 쿠키로 갱신이 겹치면 서버가 재사용으로 보고 그 사용자의 refresh를 모두 폐기한다. 그래서 갱신·등록·로그아웃은 `navigator.locks`의 `focusmakers:auth` 잠금 안에서 하나씩 하고, 결과는 같은 이름의 `BroadcastChannel`로 다른 탭에 알린다(받은 탭은 네트워크 없이 그 토큰을 쓴다). 보낸 탭이 다르면 알림 도착 순서가 보장되지 않아, 잠금 안에서 올린 순번(`focusmakers:auth-epoch`, 숫자만 저장)을 함께 싣고 받은 탭은 이미 받아들인 순번 이하의 알림을 버린다. 출처가 직접 보내는 요청은 `apiFetch`를 쓰지 않는다(자기 `getAccessToken`을 기다리다 멈춘다). 탭마다 출처 객체는 하나이고 계정 전환은 같은 객체가 새 userId를 알리는 것으로 전한다. 신원이 바뀌면 모든 조회를 무효화한다.
- 브라우저 로그아웃(`logoutBrowserGuest`)은 Bearer만 싣고 본문 없이 `POST /api/auth/logout`을 보낸다. 본문을 실으면 서버가 쿠키의 refresh를 폐기하지 않는다. 이어서 새 비회원으로 등록하고, 그 전에 `resetAmplitudeUser()`로 분석 신원을 뗀다. 서버 로그아웃과 새 등록이 모두 실패하면 이전 회원의 refresh 쿠키가 남아 다음 갱신이 그 회원을 되살리므로, 신원을 바꾸지 않고 `false`를 돌려줘 메뉴가 다시 시도하라고 안내한다. 잠금을 기다리는 사이 다른 탭이 이미 로그아웃했으면 로그아웃을 보내지 않는다. 그 탭의 방송은 늦을 수 있어 저장소의 로그아웃 세대(`focusmakers:auth-logout`, 숫자만)로 먼저 알아채고, 바뀐 쿠키로 갱신해 새 비회원을 받는다. 출처의 요청은 응답 본문까지 10초 한도 안에서 읽는다.
- 브라우저 비회원의 데이터 삭제(`deleteBrowserGuestData`)는 잠금 안에서 `DELETE /api/users/me`를 보내고, 204일 때만 새 비회원을 등록해 로그아웃 세대를 올린 뒤 그 신원을 받는다. 실패하면 `false`를 돌려주고 신원은 바꾸지 않는다. 삭제가 401이면 쿠키로 한 번 갱신하고, 갱신된 사용자가 같을 때만 다시 보낸다. 이때 새 비회원은 등록하지 않는다. 갱신이 다른 탭이 만든 새 비회원을 주면 실패로 끝나도 그 신원은 받는다. 잠금을 기다리는 사이 다른 탭이 로그아웃 세대를 올렸으면 삭제를 보내지 않고 그 탭을 따라 쿠키로 갱신한다. 서버가 `__Host-device_id` 쿠키를 삭제하지 않아 새 비회원이 같은 기기 식별자를 다시 쓰는데, 받아들인 동작이다. 삭제가 끝나면 `clearBrowserGuestData`가 타임랩스·내 배경 사진 IndexedDB, sessionStorage 표식, 사용자 번호에 묶인 localStorage 항목을 삭제하고 인증 키는 유지한다. 설정의 `BrowserDataSection`은 이 탭에서 공부 중이면 비활성이고, 다른 탭의 공부는 대화상자를 열 때와 삭제를 확정할 때 `isStudyLockHeld`로 다시 확인한다.
- `createBridgeTokenSource`는 구독을 건 뒤 `auth-ready`를 보낸다. `analytics-ready`와 같은 이유로 순서를 바꾸지 말 것. 첫 토큰 대기 3초, 갱신 대기 10초가 지나면 null로 진행한다.
- `apiFetch`의 401 처리는 `res.status`만 읽는다. 기존 테스트가 fetch를 `{ok,status,json}` 객체로 mock하므로 `headers`·`clone()`을 읽지 말 것.
- 심사용 로그인은 소셜 로그인처럼 앱에 맡긴다. 웹은 `review-login`으로 아이디와 비밀번호만 넘기고 토큰은 받지 않으며, 입구는 앱이 `reviewLogin=1`과 `appVersion`을 붙였고 `GET /api/auth/review-login/status`가 `enabled: true`일 때만 로그인 화면(`GroupLoginScreen`)에 그린다. 비밀번호를 로그·분석 이벤트·오류 보고에 넘기지 말 것.
- `apiFetch`는 API origin(`API_BASE_URL`, 비어 있으면 현재 문서)으로 가는 요청에만 Bearer를 붙인다(BY-673). 다른 origin은 토큰 없이 한 번 보내고 갱신하지 않는다. 이 조건을 지우지 말 것. 브라우저 출처일 때는 같은 조건에서만 `credentials: "include"`와 `Refresh-Transport: cookie`를 더한다. 앱 웹뷰 요청은 바꾸지 않는다.

## 네이티브 glass (`GlassChrome` · `useNativeControl`)

iOS 26 앱에서 시스템 Liquid Glass로 바꿔 그리는 경로이고, 근거는 [ADR 0018](../../docs/adr/0018-native-glass-chrome-over-webview.md)에 있다.

- 화면에 고정되는 뒤로 가기 줄은 `fixed` 바를 따로 만들지 말고 `GlassChrome`으로 선언한다(뒤로 가기 줄은 `ScreenBackHeader`가 감싼다).
- 앱이 그리는 것은 뒤로·닫기 버튼과 제목뿐이다.
- 플래너의 날짜 이동 줄(`PeriodNav`)처럼 조작이 든 가운데 요소는 `center`로 넘기고, 두 모드 모두 웹이 같은 자리에 그린다.
- 하단 CTA와 기간 이동 줄(플래너 날짜, 기록 탭 달·주)은 사용자 결정으로 기존 웹 디자인을 유지하므로 네이티브로 바꾸지 않는다.
- 본문의 세그먼트·스위치·버튼을 앱의 네이티브 부품으로 바꾸려면 `useNativeControl`로 등록하고, 시트 안쪽처럼 따로 스크롤되는 영역의 컨트롤은 등록하지 않는다.
- 앱 부품은 웹 요소보다 늘 위에 그려지고 앱은 `GlassChrome` 위쪽 줄의 아래 끝에서만 잘라 내므로, 다른 `fixed`·`sticky` 웹 줄 아래로 스크롤되는 자리에 등록하면 그 줄 위에 겹친다(수동 기록 길이 칩과 아래 저장 줄은 짧은 화면에서 드물게 겹친다).
- 원격 웹은 구버전 앱에도 바로 배포되므로 앱이 URL로 알린 것만 앱에 맡긴다.
- 고정 요소에 새 모양을 더하면 `glassChromeVersion()`으로 그 모양을 그리는 앱 버전인지 확인하고, 아니면 CSS로 그린다.
- 새 본문 부품 종류는 앱이 `glassControls`로 알린 뒤에야 앱이 그리고, 그 전에는 `useNativeControl`이 웹 원본을 남긴다.
- 싱글룸 세션 화면은 앱 부품을 등록하지 않고 웹이 모두 그린다(v3 개편: 왼쪽 위 과목 줄, 오른쪽 위 배경음·더보기 알약, 하단 일시정지·종료 바). 배경음 버튼은 `nativeId={null}`로 등록을 끈다.
- 싱글룸 카메라 전환과 타이머는 더보기 메뉴(`SessionMoreMenu`의 `pill` 모양)에 있고, 메뉴가 열린 동안 웹 버튼은 `inert`로 막는다.
- 버튼에 색 역할·흐림을 넘기는 부품(라이브룸 하단 조작 바 등)의 아이콘 폭은 등장 애니메이션이 `scale(0.6)`에서 시작해도 맞도록 `getBoundingClientRect`가 아니라 계산된 CSS 폭으로 측정한다.
- 이 필드를 쓰는 부품은 앱이 `glassControls`에 `button-style`을 알렸을 때만 앱에 맡겨지고, 아니면 웹 원본이 그대로 그려진다.
- `theme-dark` 안에 등록된 부품이 있으면 `colorScheme: "dark"`가 함께 나가 앱 부품 층 전체가 다크로 그려진다.
- 라이브룸 하단 조작 바의 버튼 4개를 등록하고, 바가 숨으면 `faded`, 오른쪽 위 더보기 메뉴가 열린 동안은 `disabled`로 보낸다.
- CSS 전환이 도는 동안에는 등록한 부품을 매 프레임 다시 재서, transform으로 미끄러지는 바를 앱 부품이 따라간다.
- 시트·대화상자 안 컨트롤은 등록하지 않는다.

## 포인트 기능 (`lib/pointsCapability.ts`)

- 포인트 화면과 입구(홈 잔액 알약, 설정의 포인트 기록·구매 복원 줄, 결과 화면의 포인트 칸, 프로필의 마스코트 줄)는 `isPointsEnabled()`가 참일 때만 그린다.
- 앱이 웹뷰 주소에 `points=1`을 붙였을 때와 개발 서버에서만 참이다. 예전 앱과 브라우저에는 포인트가 보이지 않는다.
- 운영에서 문제가 생기면 저장소 변수 `PROD_VITE_POINTS_DISABLED`를 `1`로 넣고 웹을 다시 배포해 전체를 끈다. `deploy-web.yml`이 빌드 변수 `VITE_POINTS_DISABLED`로 넘기고, 기본은 빈 값이라 끄지 않는다.
- 충전, 광고, 구매 복원은 앱이 따로 붙이는 `pointsCharge`, `pointsAds`, `pointsRestore` 표시가 있을 때만 앱에 맡긴다. 포인트는 서버가 결제·광고 사업자의 알림을 받아 주므로 웹은 앱의 답으로 잔액을 바꾸지 않고 서버 값을 다시 읽는다([ADR 0022](../../docs/adr/0022-points-iap-and-rewarded-ads-via-native-bridge.md)).
- 결제·구매 복원·가격 조회 메시지에는 `GET /api/points/products`의 `revenueCatAppUserId`를 `appUserId`로 싣는다. 앱은 이 값으로 RevenueCat을 켜거나 로그인하고, 서버는 회원번호로 로그인한 결제를 지급하지 않으므로 회원번호로 대신하지 말 것. 값이 null이면 `createApiPointsGateway`가 회원 전용 거절을 throw해 로그인 화면으로 보내고, 목록을 받지 못하면 결제 창을 열지 않는다.
- 앱은 이 메시지를 처음 받을 때 RevenueCat을 켜므로 결제용 ID가 없는 비회원에게는 가격 조회도 보내지 않는다. 충전 칸은 포인트 수만 보이고 가격 자리에 로그인 안내를 그린다.
- 비회원은 서버가 조회를 열어 주면 포인트 화면을 보고 소품을 미리 입혀 볼 수 있다. 서버가 조회를 `403 MEMBER_ONLY`로 거절하면 그 주소에 로그인 화면을 그린다.
- 출석, 하루 목표, 랭킹 메달, 시작 미션, 광고 보상은 비회원도 받는다(2026-11-18 서버 배포부터). 요청을 그대로 보내고, 서버가 회원 전용이라고 거절할 때만 로그인 화면으로 보낸다. 결과 화면의 포인트 칸과 홈 잔액 알약도 비회원에게 그린다.
- 포인트로 사기, 충전, 결제 상품 구매, 꾸미기 저장(착용, 타이머 배경, 대표 캐릭터), 구매 복원은 회원만 한다. 비회원이 누르면 요청을 보내지 않고 `/points/login`(설정에서는 `/settings/login`)의 기존 로그인 화면으로 보내고, 로그인하면 보던 화면으로 돌아온다. 이런 동작을 더할 때는 `useMemberOnly`의 `allow`를 먼저 부른다.
- 세션 공간 시트에서 고르는 타이머 배경은 예외다. 비회원도 고를 수 있고, 서버에 보내지 않고 기기에만 저장한다. 회원은 서버에도 저장한다.

## 명령

```bash
pnpm --filter web dev
pnpm --filter web lint
pnpm --filter web typecheck
pnpm --filter web test
pnpm --filter web build
```

dev에서 `/api`·`/ws`가 503("DEV_API_PROXY_TARGET 미설정")이면 `apps/web/.env.local`에 `DEV_API_PROXY_TARGET`이 없는 것이다. `.env.local.example`을 복사해 값을 채운다. 주소는 팀 내부 공유 값이고 **저장소가 공개라 커밋 금지**(과거 타깃이 운영으로 잘못 커밋돼 개발 트래픽이 운영 DB로 흘러간 사고의 재발 방지). 실기기에서 화면을 여는 절차는 [device-web-dev-server 런북](../../docs/runbooks/device-web-dev-server.md).

## 컨벤션

- 스타일링은 Tailwind v4(`@tailwindcss/vite`, CSS `@theme inline` 토큰). `tailwind.config.js` 없이 `src/index.css`에서 테마를 정의하고, 새 shadcn 컴포넌트는 기존 `src/components/ui/button.tsx` 패턴을 따른다.
- SFU(LiveKit 등) 미디어 서버를 도입하면 방 토큰 발급 API가 준비됐는지 먼저 확인할 것(공개 키/토큰 커밋 금지). 공부 상태·집중률 계산은 화면 컴포넌트에서 직접 구현하지 말고 순수 TS 공유 패키지로 분리한다.

## 플래너 기록 편집

- 기록 탭의 시간 직접 입력·수정은 `/planner?date=YYYY-MM-DD&from=records&edit=records`로 연다. 이전 `/manual-record` 주소는 호환 입구로 남기고 같은 편집기로 보낸다. 플래너 날짜는 05시 기준이며, 돌아갈 기록 탭 날짜가 다르면 `returnDate`로 보존한다.
- 화면의 시각은 1분 단위로 올림한다. 시작·종료를 올린 값이 같아진 짧은 기록도 직전 1분 칸에 표시하지만, 원래 시각·통계·수정하지 않은 저장 경계는 바꾸지 않는다. 양수 구간이 현재 날짜 창 밖으로 나가면 표시하지 않는다.
- 겹침은 화면에 올린 시각이 아니라 원본의 소수 초까지 비교한다. 여러 기록을 저장할 때는 다른 기록의 원래 자리를 먼저 비우는 순서로 요청한다. 순서만으로 해결할 수 없는 교환은 기존 부분 성공·재시도 동작을 유지한다.
- 드래그가 거절되면 마지막 유효 위치를 유지하고 손을 뗄 때 이유를 안내한다. 저장 응답은 HTTP 성공 여부와 별개로 항목별 결과를 확인하며, 겹침·잘못된 시간·삭제된 기록·서버 오류·결과 미확정을 구분한다.
- 인증된 기록 탭은 개인 수정본의 일간·기간·리듬 조회를 사용한다. 토큰 출처 없는 구 앱만 기존 원본 조회를 유지하며 개인 조회가 실패했다고 원본으로 대체하지 않는다. 날짜·원본 연결 예외와 검증 범위는 [개인 기록 설계](../../docs/superpowers/specs/2026-11-08-planner-personal-records-design.md)를 참고한다.
- 개인 통계 키는 `stats/personal` 아래에 사용자·시간대·조회 및 비교 기간을 포함한다. 과거도 수정 가능하므로 `staleTime: Infinity`를 적용하지 않고, 저장의 성공·부분 성공과 네이티브 갱신 신호에서 무효화한다.
- `edited`는 기록 출처와 과목 유무에 독립적인 수정 여부다. 원본 ID 없는 개인 직접 입력은 문자열 `displayKey`로 구분하며 숫자 ID를 만들지 않는다. 연필은 저장 후 재조회와 선택 패널·삭제 미리보기에서도 유지한다.
- Android 플래너의 하단 시스템 바는 네이티브 호스트의 실제 bottom inset으로 처리한다. 격자에 앱 탭바 전체 높이를 추가하거나 안전 영역을 다시 더하지 않는다.

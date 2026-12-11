/**
 * `API-Version` 요청 헤더의 엔드포인트별 값.
 *
 * **버전은 서버 전체가 아니라 엔드포인트 단위다.** 각 API가 만들어질 때 `1`에서 시작하고 그
 * 엔드포인트의 계약이 바뀔 때마다 오른다. 구 앱(v1.2.x)이 부르던 경로는 토큰 도입으로 명세가
 * 바뀌어 `2`가 됐고, 그 뒤 생긴 경로도 명세가 바뀌면 `2`로 오른다. 앞으로 추가되는 API도 `1`로
 * 시작한다. 원본은 백엔드 Swagger의 각 API `API-Version` 파라미터 기본값이다(백엔드 ADR-0015·0020).
 *
 * **다른 값을 보내면 400이다.** 양방향으로 엄격해서 v2 경로에 `1`을 보내도, v1 경로에 `2`를 보내도
 * 거절된다. 그래서 공통 래퍼에 전역 기본값을 두면 어떤 요청에는 반드시 틀린 값이 나간다 —
 * 값은 여기서만 정하고 호출부는 자기 엔드포인트 키만 넘긴다.
 *
 * **버전을 올릴 때는 이 표만 고치면 되는 게 아니다.** 버전이 올랐다는 건 그 엔드포인트의 응답 모양이나
 * 의미가 바뀌었다는 뜻이라, 아래 `parsedBy`가 가리키는 코드도 같이 바꿔야 한다.
 */

/** 이중 계약 엔드포인트. 구 앱 문서(토큰 출처 없음)는 `legacy`를, 신 앱 문서는 `version`을 보낸다. */
interface DualContractEndpoint {
  readonly version: string;
  /** 구 앱이 쓰던 계약의 버전. 컷오버가 끝나 구 방식 분기를 지울 때 이 필드도 함께 사라진다. */
  readonly legacy: string;
  /** 이 버전의 응답을 읽는 코드 — 버전을 올릴 때 같이 봐야 한다. */
  readonly parsedBy: string;
}

/** 구 앱 대응이 없는 새 경로. 계약이 하나뿐이라 문서 종류와 무관하게 같은 값을 보낸다. */
interface SingleContractEndpoint {
  readonly version: string;
  readonly legacy?: undefined;
  readonly parsedBy: string;
}

export type ApiEndpointSpec = DualContractEndpoint | SingleContractEndpoint;

export const API_ENDPOINTS = {
  /** 홈 시작 미션 조회·완료. 새 토큰 계약, Swagger 기본버전1(BY-1190). */
  homeMission: { version: "1", parsedBy: "apps/web/src/lib/homeMissionApi.ts" },
  /** `POST /api/users` — 등록. v2 응답에는 `userId`가 없고 신원은 access JWT `sub`에 있다. */
  register: {
    version: "2",
    parsedBy: "apps/mobile/lib/auth.ts registerUser, apps/web/src/lib/auth/browserTokenSource.ts",
  },
  /** `POST /api/auth/refresh` — 구 앱에 토큰이 없어 갱신을 부른 적이 없으니 새 경로다. */
  refresh: {
    version: "1",
    parsedBy: "apps/mobile/lib/auth.ts refreshOnce, apps/web/src/lib/auth/browserTokenSource.ts",
  },
  /** `POST /api/auth/logout`: 이 기기의 refresh 폐기. 응답 본문 없이 204. 새 경로다. */
  logout: { version: "1", parsedBy: "apps/web/src/lib/auth/browserTokenSource.ts logout" },
  /**
   * `DELETE /api/users/me`: 계정과 모든 기록 삭제.
   * 응답 본문 없이 204다.
   * 브라우저 비회원의 데이터 삭제가 부른다.
   */
  deleteAccount: {
    version: "1",
    parsedBy: "apps/web/src/lib/auth/browserTokenSource.ts deleteData",
  },
  /** `GET /api/auth/review-login/status`, `POST /api/auth/review-login`: 심사용 로그인. 새 경로다. */
  reviewLogin: {
    version: "1",
    parsedBy: "apps/web/src/lib/reviewLoginApi.ts, apps/mobile/lib/auth.ts reviewLogin",
  },
  /** `PUT /api/push-tokens` — 기기 푸시 토큰 등록. 새 경로다. 응답 본문 없이 204. */
  pushTokens: {
    version: "1",
    parsedBy: "apps/mobile/lib/pushTokenRegistration.ts registerPushToken",
  },

  /** `GET`·`PATCH /api/users/me/profile` ↔ 구 계약 `/api/users/{userId}/profile` */
  profile: { version: "2", legacy: "1", parsedBy: "apps/web/src/lib/profileApi.ts" },
  /** `POST /api/users/me/profile-image/upload-url` — 프로필 사진 업로드 주소 발급. 새 경로다. */
  profileImageUploadUrl: {
    version: "1",
    parsedBy: "apps/web/src/lib/profileApi.ts requestUploadUrl",
  },
  /** `PUT`·`DELETE /api/users/me/profile-image` — 프로필 사진 등록·삭제. 새 경로다. */
  profileImage: { version: "1", parsedBy: "apps/web/src/lib/profileApi.ts" },

  /** `GET /api/stats?date=` */
  stats: { version: "2", legacy: "1", parsedBy: "apps/web/src/lib/statsApi.ts getStats" },
  /** `GET /api/stats/streak` */
  statsStreak: { version: "2", legacy: "1", parsedBy: "apps/web/src/lib/statsApi.ts getStreak" },
  /** `GET /api/stats/period` */
  statsPeriod: {
    version: "2",
    legacy: "1",
    parsedBy: "apps/web/src/lib/statsApi.ts getPeriodStats",
  },
  /** `GET /api/stats/study-days` — 구 앱 계약이 없다. 구 앱 문서가 부르면 실패하고 화면에 `—`가 남는다. */
  studyDays: { version: "1", parsedBy: "apps/web/src/lib/statsApi.ts getStudyDays" },
  /** `GET /api/stats/rhythm` — study-days와 같은 새 경로. 구 앱 문서는 부르지 않는다(주간 탭이 없다). */
  studyRhythm: { version: "1", parsedBy: "apps/web/src/lib/statsApi.ts getStudyRhythm" },

  /** `GET`·`PUT`·`DELETE /api/dday` — 홈 D-Day. 구 앱 계약이 없는 새 경로다(Swagger `API-Version` 기본값 1, 2026-09-24 대조). */
  dday: { version: "1", parsedBy: "apps/web/src/lib/ddayApi.ts" },

  /** `/api/subjects` 이하 전부 — 과목·할 일 CRUD와 순서 저장. 구 앱 계약이 없는 새 경로다. */
  subjects: { version: "1", parsedBy: "apps/web/src/lib/subjectApi.ts" },
  /** `/api/planner` 이하 날짜별 계획과 개인 기록. */
  planner: { version: "1", parsedBy: "apps/web/src/lib/plannerApi.ts" },
  /** `GET /api/notices/active` — 홈 공지. 구 앱 계약이 없는 새 경로다(Swagger 기본값 1, 2026-10-05 대조). */
  notices: { version: "1", parsedBy: "apps/web/src/lib/noticeApi.ts" },
  /** `GET /api/interview/status` — 완료 화면 카드·설정 행. 새 경로다. */
  interview: { version: "1", parsedBy: "apps/web/src/lib/interviewApi.ts" },
  /** `POST /api/users/me/acquisition` — 설치 유입 경로 저장. 새 경로다(Swagger 기본값 1, 2026-11-04 대조). */
  acquisition: { version: "1", parsedBy: "apps/web/src/lib/acquisitionApi.ts postAcquisition" },
  /**
   * `GET /api/rankings/board`: 랭킹판.
   * 구 앱 계약은 없고, 일수 판을 같은 일수 묶음 대신 사람 단위 순위로 주면서 2가 됐다.
   */
  rankingBoard: { version: "2", parsedBy: "apps/web/src/lib/rankingApi.ts getRankingBoard" },
  /** `GET /api/rankings/records/summary`: 메달 버튼과 랭킹 기록 시트. */
  rankingRecordsSummary: {
    version: "1",
    parsedBy: "apps/web/src/lib/rankingApi.ts getRankingRecordsSummary",
  },
  /** `GET /api/rankings/records`: 랭킹 기록 모두 보기. */
  rankingRecords: { version: "1", parsedBy: "apps/web/src/lib/rankingApi.ts getRankingRecords" },
  /** `GET /api/rankings/records/unseen`: 홈 마감 메달 모달. */
  rankingRecordsUnseen: {
    version: "1",
    parsedBy: "apps/web/src/lib/rankingApi.ts getRankingRecordsUnseen",
  },
  /** `POST /api/rankings/records/seen`: 메달 모달을 띄운 뒤 본 것으로 표시. */
  rankingRecordsSeen: {
    version: "1",
    parsedBy: "apps/web/src/lib/rankingApi.ts postRankingRecordsSeen",
  },

  /**
   * `GET /api/points`, `GET /api/points/products`, `GET /api/points/study-reward`, `GET /api/points/history`: 잔액, 충전 상품, 공부 끝 보상, 포인트 기록.
   * 포인트·상점·꾸미기·마스코트 키는 모두 2026-11-16 개발 서버 Swagger의 `API-Version` 기본값 1과 같다.
   * 응답은 같은 Swagger의 `PointBalanceResponse`, `PointProductsResponse`, `StudyRewardResponse`, `PointHistoryResponse`와 필드를 대조했다.
   */
  points: { version: "1", parsedBy: "apps/web/src/lib/pointsApi.ts" },
  /** `GET /api/points/earn`: 오늘 받을 수 있는 포인트와 메달 포인트 표. 응답은 2026-11-16 개발 서버 Swagger의 `EarnOverviewResponse`와 필드를 대조했다. */
  pointsEarn: { version: "1", parsedBy: "apps/web/src/lib/pointsApi.ts" },
  /** `POST /api/points/rewards/{attendance,daily-goal,medals}/claim`: 출석·하루 목표·랭킹 메달 받기. 응답은 `ClaimResponse`와 메달의 `MedalClaimAllResponse`와 대조했다. */
  pointsRewards: { version: "1", parsedBy: "apps/web/src/lib/pointsApi.ts" },
  /** `GET /api/shop/items`, `POST /api/shop/items/{id}/purchase`: 꾸미기 상점 목록과 구매. 응답은 `ShopItemListResponse`, `PurchaseResponse`와 대조했다. */
  shop: { version: "1", parsedBy: "apps/web/src/lib/pointsApi.ts" },
  /** `/api/decorations` 이하 전부: 소품 착용과 타이머 배경 적용. 요청은 `AccessoryEquipRequest`·`DecorationItemRequest`, 응답은 `DecorationResponse`와 대조했다. */
  decorations: { version: "1", parsedBy: "apps/web/src/lib/pointsApi.ts" },
  /** `/api/mascots` 이하 전부: 마스코트 목록, 선택, 구매, 새로 열린 마스코트 확인. 요청은 `MascotSelectRequest`, 응답은 `MascotListResponse`·`MascotPurchaseResponse`와 대조했다. */
  mascots: { version: "1", parsedBy: "apps/web/src/lib/pointsApi.ts" },

  /** `POST /api/study-sessions` — 세션 제출 */
  studySessionSubmit: {
    version: "2",
    legacy: "1",
    parsedBy: "apps/web/src/features/study-session/submitStudySession.ts",
  },
  /** `GET /api/study-sessions/{id}` — 세션 상세 */
  studySessionDetail: {
    version: "2",
    legacy: "1",
    parsedBy: "apps/web/src/lib/studySessionApi.ts",
  },
  /** `PUT /api/study-sessions/active` — 활성 세션 보고 */
  activeSessionReport: {
    version: "2",
    legacy: "1",
    parsedBy: "apps/web/src/features/study-session/reportActiveSession.ts",
  },
  /** `GET /api/study-sessions/active` — 활성 세션 조회 */
  activeSessionRestore: {
    version: "2",
    legacy: "1",
    parsedBy: "apps/web/src/features/study-session/restoreActiveSession.ts",
  },
  /** `POST /api/study-sessions/recovery` — 미확정 세션 마감 */
  sessionRecovery: {
    version: "2",
    legacy: "1",
    parsedBy: "apps/web/src/features/study-session/closeStaleSession.ts",
  },
  /** `POST /api/study-sessions/manual`, `PATCH`·`DELETE /api/study-sessions/manual/{id}`: 수동 기록. 구 앱이 부른 적 없는 새 경로다. */
  studySessionManual: { version: "1", parsedBy: "apps/web/src/lib/manualRecordApi.ts" },

  /** `POST /api/rooms` — 방 생성 */
  roomCreate: { version: "2", legacy: "1", parsedBy: "apps/web/src/lib/roomApi.ts createRoom" },
  /** `POST /api/rooms/join` — 방 참여 */
  roomJoin: { version: "2", legacy: "1", parsedBy: "apps/web/src/lib/roomApi.ts joinRoom" },
  /** `POST /api/rooms/{roomId}/leave` — 방 퇴장 */
  roomLeave: { version: "2", legacy: "1", parsedBy: "apps/web/src/lib/roomApi.ts leaveRoom" },

  /** `/api/groups`와 `/api/group-applications` 이하 전부: 그룹 공부방. 새 경로라 구 앱 명세가 없다. */
  groups: { version: "1", parsedBy: "apps/web/src/lib/groupRoomApi.ts" },
  /** `/api/blocks` 이하 전부: 차단 목록과 차단 해제. 새 경로라 구 앱 명세가 없다. */
  blocks: { version: "1", parsedBy: "apps/web/src/lib/groupRoomApi.ts" },

  /**
   * `PUT /api/premium-waitlist/me`: 프리미엄 기능 사전 신청(BY-1392 실험, 2026-11-30까지). 응답 본문 없이 204.
   * 계약은 BE BY-1394와 맞춘 설계 문서 4절이 원본이다. 토큰 출처가 없는 구 앱에는 카드를 보이지 않아 구 계약이 없다.
   */
  premiumWaitlist: {
    version: "2",
    parsedBy: "apps/web/src/features/premium-fake-door/premiumWaitlistApi.ts",
  },

  /** `POST /api/rtc-stats` — WebRTC 통계 보고 */
  rtcStats: { version: "2", legacy: "1", parsedBy: "apps/web/src/lib/rtcStatsApi.ts" },
} as const satisfies Record<string, ApiEndpointSpec>;

export type ApiEndpoint = keyof typeof API_ENDPOINTS;

/**
 * 이 요청에 실을 `API-Version` 값.
 *
 * `legacy`는 토큰 출처가 없는 문서(구 앱 웹뷰·브라우저 단독)라는 뜻이다. 그런 문서라도 계약이 하나뿐인
 * 엔드포인트에는 그 하나를 보낸다 — 구 계약이 없으니 고를 것도 없다.
 */
export function apiVersionFor(endpoint: ApiEndpoint, legacy: boolean): string {
  const spec: ApiEndpointSpec = API_ENDPOINTS[endpoint];
  return legacy ? (spec.legacy ?? spec.version) : spec.version;
}

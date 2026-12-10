/**
 * WebView ↔ 네이티브 브리지 메시지 계약
 *
 * 매초 갱신되는 타이머와 상태 전환은 이 통로를 건너지 않는다
 * — 상태기계와 화면이 같은 메모리(웹)에 있으므로 직접 읽는다.
 * 브리지에는 웹이 만들 수 없는 원시 신호(가속도·앱 생명주기)와 네이티브만 할 수 있는 동작(권한·네비게이션 등)만 오간다.
 * 잠금화면 공부 표시(`live-activity`)는 예외로, OS가 앱 밖에서 시간을 세도록 상태가 바뀔 때만 스냅샷을 넘긴다.
 */

/** 네이티브 → 웹. */
export type ToWebMessage =
  /** 가속도 임계 초과 여부. 원시 값은 넘기지 않는다(스펙 §3 "가속도 신호의 경계"). */
  | { type: "device-handling"; active: boolean; atMs: number }
  /** `request-camera-gate` 응답. `granted: false`면 네이티브가 권한 안내 화면을 이미 띄운 상태다. */
  | { type: "camera-gate-result"; granted: boolean; atMs: number }
  /**
   * `request-push-permission` 응답
   *
   * 앱이 이미 물었던 기기는 창 없이 저장된 답을 돌려준다.
   * 요청이 실패하거나 응답 상한을 넘기면 `undetermined`다.
   */
  | {
      type: "push-permission-result";
      status: "granted" | "denied" | "undetermined";
      atMs: number;
    }
  /**
   * 시스템 테마 변경 통지 — Android 전용 발신. Android WebView는 시스템 다크를
   * `prefers-color-scheme`에 전달하지 않아 웹이 스스로 알 수 없다. 초기 테마는 웹뷰 URL의
   * `theme` 쿼리로 오고(첫 페인트 전 반영 — `apps/web/index.html`의 인라인 스크립트), 앱 실행 중
   * 변경만 이 메시지로 온다(`apps/web/src/lib/nativeTheme.ts`가 구독). iOS는 미디어쿼리가
   * 동작하므로 쿼리도 메시지도 보내지 않는다.
   */
  | { type: "theme"; scheme: "light" | "dark"; atMs: number }
  /**
   * 탭 웹뷰를 탭 루트로 초기화하라는 요청 — Android 전용 발신. 시스템 뒤로가기로 탭을 떠날 때
   * 웹뷰가 내부 히스토리를 유지한 채 남아, 재진입 시 이전 하위 페이지가 보이는 문제를 막는다.
   * `path`는 그 탭의 루트 웹 경로다. 웹은 현재 쿼리를 그대로 둔 채 replace로
   * 이동한다(`apps/web/src/lib/nativeRouteReset.ts`).
   */
  | { type: "reset-route"; path: string; atMs: number }
  /**
   * 앱 프로세스가 방금 시작했다는 알림 — 홈 웹뷰에만, 실행마다 한 번만 온다.
   *
   * 웹은 화면만 보고 "앱을 새로 켰다"와 "안드로이드 전역 복구로 웹뷰가 다시 섰다"를 구분할 수
   * 없다. 그 정보는 네이티브만 갖고 있어서 메시지로 넘긴다. 쿼리로 붙이지 않는 이유는 전역
   * 복구가 컴포넌트를 다시 만들지 않고 URL만 새로 만들어, 같은 쿼리가 다시 붙기 때문이다.
   */
  | { type: "app-launched"; atMs: number }
  /**
   * 세션 모달이 닫혔다는 알림.
   * 결과 화면 확인이나 1분 미만 종료로 웹이 `navigate-home`을 보내 모달이 닫힐 때 네이티브가 모든 탭 웹뷰에 보낸다.
   * 웹이 수동 기록을 저장·수정·삭제하고 `records-changed`를 보낼 때도 같은 이유로 모든 탭 웹뷰에 보낸다.
   * 세션은 별도 document라 탭의 통계 캐시를 직접 무효화할 수 없고, 재노출 신호는 제출 직전에도 와서 순서를 믿을 수 없다.
   * 웹은 통계 쿼리를 무효화해 다음 표시 때 새로 받는다.
   */
  | { type: "session-closed"; atMs: number }
  /**
   * 탭 웹뷰가 지금 보이는지.
   * 탭은 웹뷰를 띄워 둔 채 바뀌어 문서가 가려진 줄 모른다.
   * 포커스가 바뀔 때와 가려진 채 문서가 새로 뜬 직후에 보낸다(`RemoteWebViewHost`).
   * 웹은 첫 신호 전까지 보이는 것으로 본다(`apps/web/src/lib/nativeTabFocus.ts`).
   */
  | { type: "tab-focus"; focused: boolean; atMs: number }
  /** 앱의 포그라운드 여부. 권한 창·백그라운드는 탭 이동과 구분한다. */
  | { type: "app-visibility"; visible: boolean; atMs: number }
  /**
   * 세션 중에 들어온 초대.
   * 세션 화면이 열려 있을 때 초대 링크나 초대 푸시가 오면 네이티브가 화면을 쌓지 않고 세션 웹뷰에만 보낸다.
   * 기록 저장은 웹만 시작할 수 있어서, 웹이 확인 창으로 묻고 저장한 뒤 `navigate-home`의 `inviteCode`로 돌려준다.
   */
  | { type: "session-invite"; code: string; atMs: number }
  /**
   * 현재 신원과 access 토큰. `auth-ready`의 응답으로 그 문서에 가고, 갱신·재등록 뒤에는 마운트된
   * 모든 호스트(탭 5개 + 세션 모달)에 간다.
   * 다른 탭이 낡은 토큰으로 401을 맞지 않게 하기 위해서다.
   * `track-event`의 단일 sink 규칙과 반대다. refresh 토큰은 싣지 않는다. 둘 다 null이면 등록
   * 실패다. 웹은 헤더 없이 보낸다.
   */
  | { type: "auth-token"; userId: number | null; accessToken: string | null; atMs: number }
  /**
   * 영상 저장·공유 결과
   *
   * `video-save`·`video-share`에 대한 응답이고 요청의 `id`를 그대로 싣는다.
   * 같은 다이얼로그에서 저장과 공유가 겹칠 수 있어 타입만으로는 어느 요청의 답인지 가를 수 없다.
   * `dismissed`는 사용자가 공유 시트를 닫은 경우이고 `denied`는 사진 추가 권한을 거부한 경우다.
   */
  | {
      type: "video-result";
      id: string;
      action: "save" | "share";
      status: VideoResultStatus;
      atMs: number;
    }
  /**
   * 방해 앱 잠금 상태
   *
   * `app-lock-query`·`app-lock-authorize`·`app-lock-pick`에 대한 응답이고 요청의 `id`를 그대로 싣는다.
   * 응답이 늦게 오면 타입만으로는 시간이 다 된 요청의 답인지 새 요청의 답인지 가를 수 없다.
   * 고른 앱은 개수만 싣는다.
   * 앱 이름과 선택 토큰은 기기 밖으로 내보내지 않는다.
   * `revoked`는 전에 허용했는데 지금은 아닌 상태다.
   * iOS가 권한을 끄면 거부가 아니라 미결정으로 되돌려서 네이티브가 기록으로 가른다.
   */
  | {
      type: "app-lock-state";
      id: string;
      supported: boolean;
      authorized: boolean;
      revoked: boolean;
      appCount: number;
      categoryCount: number;
      atMs: number;
    }
  /**
   * `app-lock-start`로 실제로 잠갔다는 알림
   *
   * 권한이나 고른 앱이 없어 잠그지 않았으면 오지 않는다.
   */
  | { type: "app-lock-started"; appCount: number; categoryCount: number; atMs: number }
  /**
   * 앱 사진 선택기 결과
   *
   * `pick-profile-photo`에 대한 응답이고 요청의 `id`를 그대로 싣는다.
   * `picked`의 `data`는 앱이 512px 정사각형으로 줄인 JPEG의 base64다.
   * `cancelled`는 사용자가 고르지 않고 닫은 경우이고 `failed`는 앱이 사진을 읽지 못한 경우다.
   */
  | { type: "profile-photo-result"; id: string; status: "picked"; data: string; atMs: number }
  | { type: "profile-photo-result"; id: string; status: "cancelled" | "failed"; atMs: number }
  /**
   * 앱 배경 사진 선택기 결과
   *
   * `pick-background-photo`에 대한 응답이고 요청의 `id`를 그대로 싣는다.
   * `picked`의 `data`는 앱이 자르지 않고 긴 변 1920px로 줄인 JPEG의 base64이고 `width`·`height`는 그 크기다.
   * `cancelled`는 사용자가 고르지 않고 닫은 경우이고 `failed`는 앱이 사진을 읽지 못한 경우다.
   */
  | {
      type: "background-photo-result";
      id: string;
      status: "picked";
      data: string;
      width: number;
      height: number;
      atMs: number;
    }
  | { type: "background-photo-result"; id: string; status: "cancelled" | "failed"; atMs: number }
  /**
   * 앱을 쓰는 중에 온 그룹 알림
   *
   * 앱이 포그라운드에서 그룹 푸시를 받았고 세션 화면이 아닐 때 보이는 탭 웹뷰 하나에만 보낸다.
   * 제목과 본문은 서버가 보낸 알림 문구 그대로이고 웹은 위쪽 두 줄 토스트로 그린다.
   * `link`는 앱이 허용 규칙으로 확인한 푸시 링크이고 웹은 누르면 `open-push-link`로 그대로 돌려준다.
   * `pushType`은 서버가 실은 알림 종류이고 열림 계측에만 쓴다.
   */
  | {
      type: "in-app-notification";
      title: string;
      body: string;
      link: string;
      pushType?: string;
      atMs: number;
    }
  | SocialLoginResultMessage
  | ReviewLoginResultMessage
  | PointsChargePricesResultMessage
  | PointsChargePurchaseResultMessage
  | PointsChargeRestoreResultMessage
  | PointsAdShowResultMessage
  | LogoutResultMessage
  | DeleteAccountResultMessage
  | CameraPermissionMessage
  | TrackEventMessage
  | InstallAttributionMessage
  | NativeControlPressMessage;

/**
 * 메타 광고 지연 딥링크의 `fm_ad` 값 형식
 *
 * 광고마다 `focusmakers://?fm_ad=ios_v1`처럼 플랫폼과 영상 번호만 넣기로 했다.
 * 앱과 웹이 같은 값으로 거르므로 형식 밖 값은 분석으로 나가지 않는다.
 */
export const INSTALL_AD_LABEL_PATTERN = /^(ios|aos)_v\d{1,2}$/;
/**
 * 구글 광고 지연 딥링크의 `fm_ad` 값 형식
 *
 * 구글 광고 그룹마다 `focusmakers://?fm_ad=g_planner`처럼 `g_`로 시작하는 소재 이름을 넣기로 했다.
 * 메타 형식과 겹치지 않아 서버가 두 광고를 섞지 않는다.
 */
export const INSTALL_GOOGLE_AD_LABEL_PATTERN = /^g_[a-z0-9_]{1,30}$/;
/** 플레이 설치 정보 원문의 최대 길이. 메타 암호문이 붙어도 1천 자 안팎이라 넉넉히 잡았다. */
export const INSTALL_REFERRER_MAX_LENGTH = 4096;

/**
 * 앱이 설치 직후 읽은 유입 정보
 *
 * 설치 정보와 지연 딥링크는 네이티브만 읽을 수 있고 분석 SDK는 웹에 있어서 앱이 넘긴다.
 * 앱은 설치당 한 번 읽어 기기에 보관하고, 웹이 `install-attribution-received`로 받았다고 답할 때까지 준비된 웹뷰에 다시 보낸다.
 * 메타 암호문은 앱과 웹이 풀지 않고 원문 그대로 실어 나중에 서버가 푼다.
 */
export interface InstallAttributionMessage {
  type: "install-attribution";
  platform: "ios" | "android";
  /** 플레이 설치 정보 원문이다. iOS이거나 읽지 못했으면 null이다. */
  installReferrer: string | null;
  /** 메타 지연 딥링크의 `fm_ad` 값이다. 없거나 형식에 맞지 않으면 null이다. */
  deepLinkAd: string | null;
  /** 구글 지연 딥링크의 `fm_ad` 값이다. Android만 읽고, 없거나 형식에 맞지 않으면 null이다. */
  googleDeepLinkAd: string | null;
  /** 앱이 값을 읽은 시각이다. 웹뷰가 늦게 떠도 이 시각을 기준으로 삼는다. */
  capturedAtMs: number;
  atMs: number;
}

/**
 * OS 카메라 권한 허용 여부 — `request-camera-permission`에 대한 응답.
 *
 * 설정(S6)의 카메라 권한 행이 토글로 표시한다. **웹이 스스로 알 수 없어서** 네이티브가
 * 실어 보낸다: `navigator.permissions.query({name:"camera"})`는 iOS WKWebView가 지원하지
 * 않아 앱 안에서는 쓸 수 없다(Android WebView만 동작해 플랫폼별로 갈린다).
 *
 * 3상태(`undetermined`·`granted`·`denied`)를 그대로 넘기지 않고 boolean으로 좁힌다 —
 * 화면이 구분하는 것은 "허용됨"과 "그 외"뿐이고, 미결정을 별도로 보여줄 자리가 S6에 없다.
 *
 * **"모름"은 이 메시지의 부재로 표현한다.** 조회 실패 시 네이티브는 아무것도 보내지 않고,
 * 브라우저 단독 모드에서는 애초에 오지 않는다 — 웹은 그 동안 `null`을 유지해 토글 자리를
 * 비운다(RN 원본의 `granted === null` 분기와 같은 모양). 모르는 값을 `false`로 단정하면
 * 화면이 "허용 안 됨"이라고 틀린 단언을 하게 된다.
 */
export interface CameraPermissionMessage {
  type: "camera-permission";
  granted: boolean;
  /**
   * OS 마이크 권한 허용 여부
   *
   * 설정의 권한 행들이 같은 때에 묻는 값이라 새 메시지를 더하지 않고 이 답에 함께 싣는다.
   * 이 값을 싣지 않는 옛 앱에서는 비어 있고, 웹은 그때 마이크 권한 행을 숨긴다.
   * 조회에 실패하거나 아직 묻지 않았어도 비워 둔다.
   */
  micGranted?: boolean;
  atMs: number;
}

/** `video-result`의 결과 목록. 웹 파서가 이 목록으로 검사하므로 유니온과 목록이 어긋나지 않는다. */
export const VIDEO_RESULT_STATUSES = ["saved", "shared", "dismissed", "denied", "failed"] as const;
export type VideoResultStatus = (typeof VIDEO_RESULT_STATUSES)[number];

/**
 * 공유 시트를 거치지 않고 바로 열 수 있는 앱
 *
 * 앱은 이 앱을 열 수 없으면 OS 공유 시트로 돌아간다.
 */
export const VIDEO_SHARE_TARGETS = ["instagram", "kakao"] as const;
export type VideoShareTarget = (typeof VIDEO_SHARE_TARGETS)[number];

/** 소셜 로그인 공급자. 셸 파서가 이 목록으로 검사하므로 유니온과 목록이 어긋나지 않는다. */
export const SOCIAL_LOGIN_PROVIDERS = ["GOOGLE", "KAKAO", "APPLE"] as const;
export type SocialLoginProvider = (typeof SOCIAL_LOGIN_PROVIDERS)[number];

/** 소셜 로그인 실패 코드. 웹 파서가 이 목록으로 검사한다. */
export const SOCIAL_LOGIN_FAILURE_CODES = [
  "INVALID_SOCIAL_TOKEN",
  "ALREADY_LINKED",
  "SOCIAL_PROVIDER_UNAVAILABLE",
  "USER_NOT_FOUND",
  "UNKNOWN",
] as const;
export type SocialLoginFailureCode = (typeof SOCIAL_LOGIN_FAILURE_CODES)[number];

/** 심사용 로그인이 실패한 까닭이며 앞의 셋은 서버 오류 코드 그대로다. */
/** 심사용 로그인 아이디의 최대 길이이며 서버가 64자까지 받아 웹 입력칸과 앱 검사가 같이 쓴다. */
export const REVIEW_LOGIN_ID_MAX_LENGTH = 64;

/** 심사용 로그인 비밀번호의 최대 길이이며 서버에는 상한이 없어 브리지로 넘길 만큼만 정했다. */
export const REVIEW_LOGIN_PASSWORD_MAX_LENGTH = 256;

export const REVIEW_LOGIN_FAILURE_CODES = [
  "REVIEW_LOGIN_DISABLED",
  "INVALID_REVIEW_CREDENTIALS",
  "TOO_MANY_REQUESTS",
  "UNKNOWN",
] as const;
export type ReviewLoginFailureCode = (typeof REVIEW_LOGIN_FAILURE_CODES)[number];

/**
 * 심사용 로그인 결과
 *
 * `review-login`에 대한 응답이고 요청의 `id`를 그대로 싣는다.
 * 성공이면 앱이 새 토큰의 `auth-token`을 먼저 보낸 뒤에 이 결과를 보낸다.
 * 비밀번호와 토큰은 싣지 않는다.
 */
export type ReviewLoginResultMessage =
  | { type: "review-login-result"; id: string; status: "success"; atMs: number }
  | {
      type: "review-login-result";
      id: string;
      status: "failed";
      code: ReviewLoginFailureCode;
      atMs: number;
    };

/** 스토어가 그 기기의 통화로 만든 충전 상품 가격 문구 */
export type PointsChargePrice = { storeProductId: string; priceLabel: string };

/**
 * 충전 상품 가격 조회 결과
 *
 * `points-charge-prices`에 대한 응답이고 요청의 `id`를 그대로 싣는다.
 * 스토어가 모르는 상품은 목록에서 빠지고, 조회에 실패하면 빈 목록이다.
 */
export type PointsChargePricesResultMessage = {
  type: "points-charge-prices-result";
  id: string;
  prices: PointsChargePrice[];
  atMs: number;
};

export const POINTS_CHARGE_PURCHASE_STATUSES = ["completed", "cancelled", "failed"] as const;
export type PointsChargePurchaseStatus = (typeof POINTS_CHARGE_PURCHASE_STATUSES)[number];

/**
 * 포인트 충전 결제 결과
 *
 * `points-charge-purchase`에 대한 응답이고 요청의 `id`를 그대로 싣는다.
 * `completed`는 스토어 결제가 끝났다는 뜻이고 포인트는 서버가 결제 알림을 받은 뒤에 들어온다.
 * `cancelled`는 사용자가 결제 창을 닫았거나 앞선 결제가 아직 진행 중인 경우다.
 */
export type PointsChargePurchaseResultMessage = {
  type: "points-charge-purchase-result";
  id: string;
  status: PointsChargePurchaseStatus;
  atMs: number;
};

/** 가격 조회 요청 한 번에 실을 수 있는 스토어 상품 ID 수이며 웹과 앱이 같은 값으로 자르고 검증한다. */
export const POINTS_CHARGE_PRICES_MAX_PRODUCTS = 20;

/** 구매 복원 요청 한 번에 실을 수 있는 스토어 상품 ID 수이며 웹과 앱이 같은 값으로 자르고 검증한다. */
export const POINTS_CHARGE_RESTORE_MAX_PRODUCTS = 200;

export const POINTS_CHARGE_RESTORE_STATUSES = ["restored", "nothing", "failed"] as const;
export type PointsChargeRestoreStatus = (typeof POINTS_CHARGE_RESTORE_STATUSES)[number];

/**
 * 구매 복원 결과
 *
 * `points-charge-restore`에 대한 응답이고 요청의 `id`를 그대로 싣는다.
 * `restored`는 스토어 결제 기록에서 요청한 상품을 찾았다는 뜻이고 보유는 서버가 결제 알림을 받은 뒤에 바뀐다.
 * `nothing`은 결제 기록에 요청한 상품이 없는 경우다.
 * `failed`는 스토어나 결제 SDK가 답하지 못했거나 앞선 결제나 복원이 아직 진행 중인 경우다.
 */
export type PointsChargeRestoreResultMessage = {
  type: "points-charge-restore-result";
  id: string;
  status: PointsChargeRestoreStatus;
  atMs: number;
};

export const POINTS_AD_STATUSES = ["rewarded", "cancelled", "unavailable"] as const;
export type PointsAdStatus = (typeof POINTS_AD_STATUSES)[number];

/**
 * 보상형 광고 시청 결과
 *
 * `points-ad-show`에 대한 응답이고 요청의 `id`를 그대로 싣는다.
 * `rewarded`는 광고 SDK가 보상 조건을 채웠다고 알렸다는 뜻이고 포인트는 서버가 광고 사업자의 확인을 받은 뒤에 들어온다.
 * `cancelled`는 사용자가 광고를 끝까지 보지 않고 닫았거나 앞선 광고가 아직 떠 있는 경우다.
 * `unavailable`은 띄울 광고가 없거나 불러오지 못한 경우다.
 */
export type PointsAdShowResultMessage = {
  type: "points-ad-show-result";
  id: string;
  status: PointsAdStatus;
  atMs: number;
};

/**
 * 소셜 로그인 결과
 *
 * `social-login`에 대한 응답이고 요청의 `id`를 그대로 싣는다.
 * 성공이면 앱이 새 토큰의 `auth-token`을 먼저 보낸 뒤에 이 결과를 보낸다.
 * `cancelled`는 사용자가 로그인 창을 닫았거나 앞선 요청이 아직 진행 중인 경우다.
 * ID 토큰과 nonce는 싣지 않는다.
 */
export type SocialLoginResultMessage =
  | { type: "social-login-result"; id: string; status: "success"; isNewUser: boolean; atMs: number }
  | { type: "social-login-result"; id: string; status: "cancelled"; atMs: number }
  | {
      type: "social-login-result";
      id: string;
      status: "failed";
      code: SocialLoginFailureCode;
      atMs: number;
    };

/**
 * 로그아웃 결과
 *
 * `logout`에 대한 응답이고 요청의 `id`를 그대로 싣는다.
 * 앱은 서버 응답과 상관없이 저장된 토큰을 지우고 새 비회원으로 가입한 뒤 보내므로 실패가 없다.
 * 앱은 이 결과를 보낸 뒤 모든 탭 웹뷰를 첫 화면으로 다시 띄우고 홈 탭으로 옮긴다.
 */
export type LogoutResultMessage = { type: "logout-result"; id: string; atMs: number };

/**
 * 계정 삭제 실패 코드
 *
 * `NETWORK`는 서버에 닿지 못한 경우, `SERVER`는 서버가 지우지 않았다고 답한 경우다.
 * 웹 파서가 이 목록으로 검사한다.
 */
export const DELETE_ACCOUNT_FAILURE_CODES = ["NETWORK", "SERVER", "UNKNOWN"] as const;
export type DeleteAccountFailureCode = (typeof DELETE_ACCOUNT_FAILURE_CODES)[number];

/**
 * 계정 삭제 결과
 *
 * `delete-account`에 대한 응답이고 요청의 `id`를 그대로 싣는다.
 * 성공이면 앱이 새 비회원 토큰의 `auth-token`을 먼저 보내고, 결과를 보낸 뒤 로그아웃처럼 모든 탭 웹뷰를 다시 띄운다.
 * `cancelled`는 애플 계정의 다시 로그인 창을 사용자가 닫은 경우이고 서버에 요청하지 않았다.
 * 실패하면 계정과 토큰은 그대로다.
 */
export type DeleteAccountResultMessage =
  | { type: "delete-account-result"; id: string; status: "success" | "cancelled"; atMs: number }
  | {
      type: "delete-account-result";
      id: string;
      status: "failed";
      code: DeleteAccountFailureCode;
      atMs: number;
    };

/** 웹 → 네이티브. */
/**
 * 햅틱 세기
 *
 * 세 단계는 expo-haptics `ImpactFeedbackStyle`과 같다.
 * `alert`는 타이머가 끝난 것처럼 놓치면 안 되는 알림용이고 `alertHaptic=1`을 알린 앱만 받는다.
 */
export type HapticStyle = "light" | "medium" | "heavy" | "alert";

/**
 * 잠금화면 공부 표시에 넘기는 세션 스냅샷
 *
 * elapsedSec은 atMs 시점에 화면 큰 숫자가 보이던 값이다.
 * distracted는 관리 모드의 딴짓 상태라 세션은 이어지지만 화면 큰 숫자는 멈춰 있다.
 */
export type LiveActivitySnapshot = {
  mode: "timer" | "camera";
  subject: string | null;
  state: "running" | "paused" | "break" | "distracted";
  elapsedSec: number;
};

export type ToNativeMessage =
  /**
   * 홈 화면이 구독까지 걸고 신호를 받을 준비가 됐음을 알린다. 네이티브는 이걸 받은 순간에만
   * `app-launched`로 응답한다.
   *
   * 로드 이벤트에 발신을 걸 수 없어서 생긴 handshake다 — Android의 react-native-webview는
   * 로드가 실패해도 finish 이벤트를 합성해 `onLoad`까지 불러 준다(RNCWebViewClient.java의
   * emitFinishEvent). 어느 로드 콜백이든 "웹 JS가 실제로 돌았다"를 보장하지 못하므로, 그 보장을
   * 웹이 스스로 보내는 메시지로 만든다. 실패한 로드에서는 이 메시지 자체가 나가지 않는다.
   */
  | { type: "home-ready"; atMs: number }
  | ReportScreenMessage
  /**
   * 가속도 센서 구독을 켜고 끈다.
   *
   * 감지 수명은 웹이 소유한다(일시정지·카메라 전환 중 정지 — 설계 §5 "샘플링과 수명").
   * 센서는 네이티브에만 있으므로 그 판단을 이 통로로 내려보낸다. 끄면 네이티브가
   * 구독을 해제하고 열려 있던 조작 구간을 `device-handling: false`로 닫는다.
   */
  | { type: "motion-sensor"; enabled: boolean; atMs: number }
  /**
   * 웹 홈·랭킹의 "집중 시작"이 확정됐다 — 네이티브가 카메라 권한 게이트를 돌리고
   * 세션 화면을 push한다(BY-334에서 웹 발신 추가).
   *
   * **권한 요청과 화면 스택은 네이티브 소유**라 웹이 대신할 수 없다. 네이티브가 권한 게이트를
   * 거쳐 세션 모달을 열고, 브라우저 단독 모드에서는 애초에 발신되지 않는다.
   *
   * `measureMode: "timer"`는 카메라 없이 공부하겠다는 뜻이라 네이티브가 권한 게이트를 건너뛰고 세션 화면을 연다.
   * 카메라 방식은 이 필드를 싣지 않으므로, 필드를 모르는 구버전 앱은 예전처럼 권한을 확인한다.
   */
  | {
      type: "start-session";
      atMs: number;
      initialSubjectId?: number;
      measureMode?: "timer";
      /**
       * 첫 세션 가이드를 볼 사용자라 카메라 권한을 가이드 끝(`공부 시작하기`)에서 묻는다는 표시
       *
       * 웹은 앱이 주소에 `cameraPermissionLater=1`을 붙였을 때만 싣는다.
       * 앱은 아직 묻지 않은 기기면 묻지 않고 세션 화면을 열고, 세션 화면 주소에 `cameraPermission=later`를 싣는다.
       * 이미 허용·거부한 기기는 지금처럼 게이트를 돈다.
       */
      cameraPermission?: "later";
    }
  /**
   * 설정(S6) 카메라 권한 행에서 OS 설정 앱을 열어달라는 요청. 네이티브가 OS 설정 앱을 연다.
   */
  | { type: "open-settings"; atMs: number }
  /**
   * 설정(S6)이 카메라 권한 상태를 물어본다 — 네이티브가 `camera-permission`으로 답한다.
   *
   * **폴링이 아니라 웹이 필요한 시점에만 묻는 방식이다.** 권한은 사용자가 OS 설정에 다녀오는
   * 동안 바뀌므로 한 번 받아 두면 낡는데, 그 복귀 시점을 웹이 `visibilitychange`로 알 수
   * 있어 네이티브에 앱 생명주기 배선을 새로 넣지 않아도 된다(웹뷰 재노출 시 재조회는
   * react-query의 `refetchOnWindowFocus`가 이미 쓰고 있는 신호다).
   *
   * 브라우저 단독 모드에서는 발신되지 않는다 — 받는 쪽이 없으면 답도 없고, 그 경우 화면은
   * 토글 없는 상태로 남는다(`CameraPermissionMessage` 주석 참고).
   */
  | { type: "request-camera-permission"; atMs: number }
  /**
   * OS 공유 시트를 열어달라는 요청 — 그룹 초대 공유가 보낸다.
   *
   * **Android 웹뷰에는 `navigator.share`가 없다**(Web Share API는 Chrome 브라우저 전용,
   * 2026-08-20 에뮬레이터 실측) — iOS WKWebView는 시트가 떠서 웹이 직접 처리하고, Android만
   * 이 통로로 네이티브 RN `Share.share`에 맡긴다. 응답은 없다 — 시트 노출·취소 피드백은
   * OS가 이미 주므로 왕복이 필요 없고, 브라우저 단독 모드에서는 발신되지 않는다(웹이
   * 클립보드 복사로 폴백).
   *
   * `url`·`title`은 선택 필드다. `title`은 시트 제목으로 쓴다. `url`은 BY-427이 공유시트
   * 썸네일 카드를 위해 도입했으나, 카톡에서 본문 링크와 겹쳐 프리뷰가 두 번 생기는 원인이라
   * BY-584 이후 현행 웹 발신자는 의도적으로 생략한다 — 링크는 text 본문에 둔다. 이 필드는
   * 레거시 웹 메시지 수신 호환을 위해 남겨 둔다.
   */
  | { type: "share"; text: string; url?: string; title?: string; atMs: number }
  /**
   * 타임랩스 영상 조각
   *
   * 웹이 mp4를 원본 384KB씩 잘라 base64로 바꾼 뒤 `seq` 0부터 차례로 보낸다.
   * 13MB 문자열을 한 번에 보내면 저사양 기기에서 웹·네이티브·JS가 같은 문자열을 동시에 들고 있어 메모리를 압박한다.
   * 앱은 받는 대로 캐시 파일에 이어 쓰고 답하지 않는다.
   * `id`는 웹이 저장·공유마다 `crypto.randomUUID()`로 새로 만들고 앱은 그 모양만 받는다.
   */
  | { type: "video-chunk"; id: string; seq: number; data: string; atMs: number }
  /**
   * 모은 영상을 사진 앱에 저장하라는 요청
   *
   * 앱은 받은 조각 수가 `chunks`와 같은지 확인하고 사진 추가 권한을 물은 뒤 `video-result`로 답한다.
   * 권한 거부는 `denied`로만 알리고 안내와 설정 열기는 웹이 맡는다.
   */
  | { type: "video-save"; id: string; chunks: number; atMs: number }
  /**
   * 모은 영상을 OS 공유 시트로 보내라는 요청
   *
   * 파일과 함께 설치 링크가 든 `text`를 본문으로 넘긴다.
   * `target`이 있으면 앱은 그 앱을 먼저 바로 열어 보고, 열 수 없으면 OS 공유 시트를 연다.
   * 앱은 시트가 닫히거나 대상 앱을 연 뒤 `video-result`로 답한다.
   */
  | {
      type: "video-share";
      id: string;
      chunks: number;
      text: string;
      title?: string;
      target?: VideoShareTarget;
      atMs: number;
    }
  /**
   * 화면 회전 잠금 제어 — 그룹 공부방(`/social/groups/:id/room`)이 마운트 동안 `unlocked: true`,
   * 언마운트에서 `false`를 보낸다. 룸은 탭 웹뷰 안 웹 라우트라 네이티브 화면 전환이 없어
   * 솔로 세션(`room/[id]`)의 마운트 기반 해제 경로를 탈 수 없다 — `set-back-lock`과 같은
   * 웹 주도 패턴으로 잠금을 제어한다.
   *
   * 네이티브 반응은 양 플랫폼 공통이다(BY-444 — 종전 "iOS 무시"는 iOS 루트 세로 잠금이
   * 통째로 우회되던 버그 동안에만 성립하던 결정이라 폐기했다. 잠금이 실동작하는 지금은 이
   * 개방이 없으면 iOS 소셜 룸 가로 모드가 죽는다). 되잠그는 책임은 푼 쪽(룸 언마운트)에 있고,
   * document 세대가 바뀌어 그 책임자가 사라지면 네이티브가 복구 진입 시점에 세로로 복원한다
   * (`RemoteWebViewHost` 참고). 브라우저 단독 모드에서는 발신돼도 받는 쪽이 없다.
   */
  | { type: "set-orientation"; unlocked: boolean; atMs: number }
  /**
   * 카메라 권한 게이트 실행 요청 — 실시간 룸이 입장을 확정하기 전에 보낸다.
   *
   * 솔로 세션은 `start-session` 브리지가 게이트를 돌리지만 소셜 룸은 웹 라우팅이라 그 경로를
   * 지나지 않는다. Android 웹뷰는 앱에 OS 권한이 없으면 묻지 않고 거부하므로, 웹이 먼저
   * 게이트를 요청하고 `camera-gate-result` 응답을 기다린다. 거부면 룸에 입장하지 않는다.
   * 게이트 자체는 양 플랫폼 공통이다 — iOS도 거부 상태에서 안내 없이 카메라 획득만 실패하는
   * 공백이 같다.
   *
   * 응답이 오지 않을 때의 판단은 웹이 셸 표시(`cameraGate=1` 쿼리)로 가른다 — 표시가 있으면
   * 차단, 없으면(이 메시지를 모르는 구버전 앱) 통과다. 상세는 `apps/web/src/lib/nativeCameraGate.ts`.
   */
  | {
      type: "request-camera-gate";
      atMs: number;
      /**
       * 싱글 세션 화면 안에서 묻는 게이트(`cameraPermission=later`로 연 세션)
       *
       * 거부하면 앱이 세션 화면을 카메라 없이 시작 출구가 있는 권한 안내 화면으로 바꾸고, 과목은 그 출구로 넘긴다.
       * 없으면 소셜 룸 입장 게이트다.
       */
      roomType?: "single";
      initialSubjectId?: number;
    }
  /**
   * OS 알림 권한 요청
   *
   * 앱이 웹뷰 주소에 `pushPermission=1`을 붙였을 때만 보내고, 앱은 `push-permission-result`로 답한다.
   * 이 표시가 있는 앱은 실행할 때 알림 권한을 묻지 않으므로 묻는 시점은 웹이 정한다.
   */
  | { type: "request-push-permission"; atMs: number }
  /**
   * 휴식 끝 OS 알림 예약
   *
   * 앱이 웹뷰 주소에 `restNotify=1`을 붙였을 때만 보낸다. 앱은 `fireAtMs`에 로컬 알림을 띄운다.
   * 같은 `id`로 다시 보내면 앞의 예약을 바꾼다. 응답은 없다.
   */
  | {
      type: "schedule-rest-notification";
      id: string;
      fireAtMs: number;
      title: string;
      body: string;
      atMs: number;
    }
  /** 휴식 끝 OS 알림 예약 취소. 없는 `id`면 아무 일도 없다. */
  | { type: "cancel-rest-notification"; id: string; atMs: number }
  /**
   * 첫 화면을 보여도 된다는 신호
   *
   * 앱은 이 신호가 올 때까지 스플래시를 유지한다.
   * 홈은 온보딩으로 보낼지 판정한 뒤에 보내서 홈이 잠깐 보였다가 온보딩으로 바뀌는 일을 막는다.
   */
  | { type: "launch-ready"; atMs: number }
  /** 웹이 `auth-token` 구독을 걸었다 — `analytics-ready`와 같은 handshake. 네이티브는 현재 토큰으로 그 문서에 답한다. */
  | { type: "auth-ready"; atMs: number }
  /**
   * 웹이 401을 받았다. 네이티브가 갱신(앱 전체 single-flight)하고, 결과와 무관하게 이 문서에
   * `auth-token`으로 답한다 — 갱신이 실패해도 문서의 대기가 풀려야 한다.
   */
  | { type: "request-token-refresh"; atMs: number }
  /**
   * 짧은 햅틱 — 과목 시트의 임계 스냅·측정 선택처럼 손끝 피드백이 필요한 순간에 웹이 보낸다.
   * 웹뷰에는 `navigator.vibrate`가 없거나(iOS) 강한 진동뿐이라(Android) 네이티브가 대신 낸다.
   * 응답은 없다. 브라우저 단독 모드에서는 발신되지 않는다(웹이 `navigator.vibrate`로 폴백).
   */
  | { type: "haptic"; style: HapticStyle; atMs: number }
  /**
   * 수동 기록을 저장·수정·삭제했다는 알림.
   * 탭마다 별도 웹뷰 문서라 저장한 탭의 캐시 무효화가 다른 탭에 닿지 않는다.
   * 네이티브는 `session-closed`를 모든 탭 웹뷰에 보내 같은 통계 무효화를 태운다.
   * 이 메시지를 모르는 구버전 앱은 버리므로, 그때 다른 탭은 다음 재조회 때 갱신된다.
   */
  | { type: "records-changed"; atMs: number }
  /**
   * 프로필 저장 성공 알림
   *
   * 앱은 실행 직후 오버레이에 보여 줄 목표 문구를 기기에 저장해 두고, 백그라운드 전환 때도 다시 받는다.
   * 그런데 앱 전환기에서 바로 종료하면 그 요청이 저장까지 가지 못해 바꾼 문구가 한 번 늦게 보인다.
   * 그래서 웹이 저장 응답의 값을 넘기고 앱은 네트워크 없이 바로 저장한다.
   * 목표와 닉네임은 사용자가 쓴 글이라 앱은 저장만 하고 로그나 분석으로 내보내지 않는다.
   * 이 메시지를 모르는 구버전 앱은 버리므로 다음 갱신 때 반영된다.
   */
  | { type: "profile-updated"; goal: string | null; nickname: string; atMs: number }
  /**
   * 방해 앱 잠금 설정 조작
   *
   * 설정 화면이 상태 조회, 권한 요청, 잠글 앱 고르기를 요청하고 네이티브는 `app-lock-state`로 답한다.
   * `id`는 웹이 요청마다 새로 만들고 앱은 응답에 그대로 돌려준다.
   */
  | { type: "app-lock-query"; id: string; atMs: number }
  | { type: "app-lock-authorize"; id: string; atMs: number }
  | { type: "app-lock-pick"; id: string; atMs: number }
  /**
   * 공부 시작·종료에 맞춘 잠금과 해제
   *
   * 언제 잠글지는 세션을 가진 웹이 정하고 네이티브는 권한과 선택이 있을 때만 잠근다.
   * 일시정지에는 보내지 않아 잠금이 유지된다.
   */
  | { type: "app-lock-start"; atMs: number }
  | { type: "app-lock-stop"; atMs: number }
  /**
   * Android 배터리 예외 안내 시트 다시 열기
   *
   * 처음 켤 때 한 번 뜬 안내를 닫은 사용자가 설정 화면에서 다시 연다.
   * 응답은 없고, 이 메시지를 모르는 구버전 앱은 버린다.
   */
  | { type: "app-lock-battery-guide"; atMs: number }
  /**
   * 잠금화면 공부 표시 상태
   *
   * 상태가 바뀔 때만 오고 매초 오지 않는다.
   * session이 null이면 표시를 끝낸다.
   */
  | { type: "live-activity"; session: LiveActivitySnapshot | null; atMs: number }
  /**
   * `install-attribution`을 기기에 보관했다는 답
   *
   * 앱은 이 답을 받은 뒤에야 보관하던 유입 정보를 지운다.
   * 이 메시지를 모르는 구버전 웹은 답하지 않으므로 앱은 다음 준비 신호 때 다시 보낸다.
   */
  | { type: "install-attribution-received"; atMs: number }
  /**
   * 앱 사진 선택기 열기
   *
   * Android 웹뷰의 파일 입력은 큰 카메라 사진을 읽지 못해 앱이 시스템 선택기로 고르고 줄여 보낸다.
   * 앱이 웹뷰 주소에 `profilePhotoPicker=1`을 붙였을 때만 보내고, 앱은 같은 `id`의 `profile-photo-result`로 답한다.
   */
  | { type: "pick-profile-photo"; id: string; atMs: number }
  /**
   * 타이머 배경 사진 고르기 요청
   *
   * 프로필 사진과 같은 이유로 Android는 앱이 시스템 선택기로 고르고 줄여 보낸다.
   * 앱이 웹뷰 주소에 `backgroundPhotoPicker=1`을 붙였을 때만 보내고, 앱은 같은 `id`의 `background-photo-result`로 답한다.
   */
  | { type: "pick-background-photo"; id: string; atMs: number }
  /**
   * 앱 안 알림 토스트를 눌렀다
   *
   * 앱은 알림을 누른 것과 같은 허용 규칙과 이동 경로로 `link`를 연다.
   * 웹은 `in-app-notification`을 받은 문서에서만 보내므로 이 메시지를 모르는 옛 바이너리에는 가지 않는다.
   * `pushType`은 받은 알림의 종류를 그대로 돌려주는 값이고 열림 계측에만 쓴다.
   */
  | { type: "open-push-link"; link: string; pushType?: string; atMs: number }
  /**
   * 소셜 로그인 요청
   *
   * 앱이 웹뷰 주소의 `socialLogin`에 넣은 공급자만 보내고, 앱은 같은 `id`의 `social-login-result`로 답한다.
   */
  | { type: "social-login"; id: string; provider: SocialLoginProvider; atMs: number }
  /**
   * 심사용 로그인 요청
   *
   * 앱이 웹뷰 주소에 `reviewLogin=1`을 붙였을 때만 보내고, 앱은 같은 `id`의 `review-login-result`로 답한다.
   * 토큰은 앱만 가지므로 서버 요청과 토큰 저장은 앱이 하고, 앱 버전은 앱이 자기 값을 싣는다.
   * 앱과 웹 모두 비밀번호를 로그와 분석 이벤트에 남기지 않는다.
   */
  | { type: "review-login"; id: string; loginId: string; password: string; atMs: number }
  /**
   * 이 기기 로그아웃 요청
   *
   * 앱이 웹뷰 주소에 `accountActions=1`을 붙였을 때만 보내고, 앱은 같은 `id`의 `logout-result`로 답한다.
   * `provider`는 프로필의 로그인 공급자이고 앱이 남기는 완료 이벤트에만 쓴다.
   */
  | { type: "logout"; id: string; provider: SocialLoginProvider; atMs: number }
  /**
   * 계정 삭제 요청
   *
   * `accountActions=1`일 때만 보내고, 앱은 같은 `id`의 `delete-account-result`로 답한다.
   * `provider`는 프로필의 로그인 공급자이고, 애플이면 앱이 애플 로그인을 다시 띄워 서버가 요구하는 인가 코드를 받는다.
   */
  | { type: "delete-account"; id: string; provider: SocialLoginProvider; atMs: number }
  /**
   * 충전 상품 가격 조회 요청
   *
   * 앱이 웹뷰 주소에 `pointsCharge=1`을 붙였을 때만 보내고, 앱은 같은 `id`의 `points-charge-prices-result`로 답한다.
   * 상품 ID는 서버의 충전 상품 목록이 준 스토어 상품 ID다.
   * 앱은 결제와 같은 `appUserId`로 결제 SDK를 켜거나 로그인한 뒤 가격을 묻는다.
   * 웹은 결제용 ID가 없는 비회원에게는 이 메시지를 보내지 않고, 예전 웹이 null로 보내면 앱은 결제 SDK를 켜지 않고 빈 목록으로 답한다.
   */
  | {
      type: "points-charge-prices";
      id: string;
      storeProductIds: string[];
      appUserId: string | null;
      atMs: number;
    }
  /**
   * 포인트 충전 결제 요청
   *
   * `pointsCharge=1`일 때만 보내고, 앱은 같은 `id`의 `points-charge-purchase-result`로 답한다.
   * 앱은 결제 전에 `appUserId`로 결제 SDK를 켜거나 로그인해서 서버가 결제 알림의 주인을 알 수 있게 한다.
   * `appUserId`는 서버 충전 상품 목록의 `revenueCatAppUserId`이고 회원번호가 아니다.
   * 앱은 이 값이 null이면 회원번호로 대신하지 않고 `failed`로 답한다.
   */
  | {
      type: "points-charge-purchase";
      id: string;
      storeProductId: string;
      appUserId: string | null;
      atMs: number;
    }
  /**
   * 구매 복원 요청
   *
   * 앱이 웹뷰 주소에 `pointsRestore=1`을 붙였을 때만 보내고, 앱은 같은 `id`의 `points-charge-restore-result`로 답한다.
   * 상품 ID는 서버의 상점 목록에서 스토어 결제로 파는 상품의 스토어 상품 ID다.
   * 충전 묶음은 써서 없어지는 상품이라 싣지 않고, 앱은 결제 기록에 이 목록의 상품이 있는지만 본다.
   * 앱은 결제와 같은 `appUserId`로 결제 SDK를 켜거나 로그인한 뒤 복원하고, 이 값이 null이면 `failed`로 답한다.
   */
  | {
      type: "points-charge-restore";
      id: string;
      storeProductIds: string[];
      appUserId: string | null;
      atMs: number;
    }
  /**
   * 보상형 광고 보기 요청
   *
   * 앱이 웹뷰 주소에 `pointsAds=1`을 붙였을 때만 보내고, 앱은 같은 `id`의 `points-ad-show-result`로 답한다.
   * 앱은 광고의 서버 확인 옵션에 지금 사용자 ID를 실어 서버가 보상을 줄 계정을 알 수 있게 한다.
   */
  | { type: "points-ad-show"; id: string; atMs: number }
  | SetTabBarMessage
  | SetBackGestureMessage
  | SetBackLockMessage
  | NavigateTabMessage
  | NavigateHomeMessage
  | AnalyticsReadyMessage
  | MetaAppEventMessage
  | AnalyticsEventMessage
  | AnalyticsUserPropertiesMessage
  | SetGlassChromeMessage
  | SetInlineControlsMessage;

/** `RemoteWebViewHost`가 처리하고 끝내서 다음 단계로 넘기지 않는 메시지. */
type HostConsumedType =
  | "home-ready"
  | "analytics-ready"
  | "set-back-gesture"
  | "set-orientation"
  | "set-glass-chrome"
  | "set-inline-controls";

/** 호스트를 지나 화면(`RemoteScreen`)으로 넘어오는 메시지. */
export type HostPassedMessage = Exclude<ToNativeMessage, { type: HostConsumedType }>;

/** `RemoteScreen`이 처리하고 끝내는 메시지. `report-screen`은 호스트가 경로를 저장한 뒤 넘긴다. */
type ScreenConsumedType = "set-back-lock" | "report-screen" | "launch-ready";

/**
 * 공용 핸들러(`handleBridgeMessage`)가 받는 메시지. 앞 단계가 처리한 타입을 빼 두어야
 * 핸들러의 never 검사가 "어디에서도 처리하지 않은 메시지"만 잡는다.
 */
export type HandlerMessage = Exclude<HostPassedMessage, { type: ScreenConsumedType }>;

/**
 * 웹 SPA의 현재 화면 보고(BY-436) — 라우트가 바뀔 때마다 웹이 보낸다.
 *
 * 두 가지 복구에 쓰인다. 웹 렌더러 프로세스가 죽으면:
 * 1. Android는 WebView를 재마운트하는데 초기 `source`가 탭 루트 경로라 사용자가 있던
 *    화면(그룹 공부방 등)을 잃는다 — `path`·`restoreQuery`가 돌아갈 곳을 알려준다.
 *    router state가 재마운트에서 사라지는 화면은 되살릴 값을 `restoreQuery`로 실어 보낸다.
 * 2. 복구 동안 덮는 스플래시의 톤 — 어두운 룸·세션 화면에서 죽었는데 라이트 스켈레톤을
 *    덮으면 흰 번쩍임이 된다. `dark`가 다크 배경 스플래시를 고르게 한다.
 *
 * 공용 쿼리(userId·appVersion)는 네이티브가 다시 붙이므로 여기 싣지 않는다.
 */
export interface ReportScreenMessage {
  type: "report-screen";
  /** 쿼리 없는 pathname (예: `/social/groups/10/room`). */
  path: string;
  /** 복원에 필요한 화면별 쿼리 (예: 플래너의 `{ date: "2026-12-10" }`). 없으면 생략. */
  restoreQuery?: Record<string, string>;
  /** 어두운 전체 화면(룸·세션) 여부. */
  dark: boolean;
  atMs: number;
}

/** `navigate-tab`이 갈 수 있는 탭. 셸 파서가 이 목록으로 검사하므로 유니온과 목록이 어긋나지 않는다. */
export const NAVIGATE_TAB_TARGETS = ["records", "social", "ranking"] as const;
/** `navigate-tab` 발신처. 위와 같은 이유로 목록이 원천이다. */
export const NAVIGATE_TAB_SOURCES = [
  "card",
  "study_result",
  "invite_card",
  "home_ranking_card",
  "overtake_popup",
  "top3_modal",
  "result_ranking_card",
] as const;

/**
 * 네이티브 하단 탭을 전환해 달라는 요청 — S4 결과 화면의 `기록으로 가기`와 홈 친구 초대 카드가
 * 보낸다(옛 홈의 연속 공부 카드도 보냈다).
 *
 * 탭 전환은 네이티브 탭바 소유라 웹 라우터의 `navigate("/records")`로는 웹뷰 안의 document만
 * 바뀔 뿐 네이티브 탭이 움직이지 않는다 — `navigate-home`(세션 모달 닫기)과 같은 이유로
 * 신호만 보내고 실제 전환은 네이티브가 한다.
 *
 * `tab`은 목적지가 확정된 탭 간 이동만 담는다(탭바 IA 원칙 "목적지가 확정되지 않은 탭을
 * 임의로 늘리지 않는다"와 같은 태도). `records`는 결과 화면의 `기록으로 가기`, `social`은 홈
 * 친구 초대 카드다.
 * `ranking`은 홈 랭킹 카드·마감 모달·결과 랭킹 카드다(옛 홈 추월 팝업도 보냈다).
 * 새 이동이 확정되면 유니온을 넓힌다.
 * 넓히는 것은 호환 변경이다.
 * 다만 배포된 셸은 모르는 값을 버리므로 새 값은 셸 빌드가 나간 뒤에야 동작한다.
 *
 * 브라우저 단독 모드에서는 발신하지 않는다 — 호출부가 웹 라우트(`/records`·`/social`)로 직접
 * 이동한다(쿼리 승계 포함, 발신부 참고).
 */
export interface NavigateTabMessage {
  type: "navigate-tab";
  tab: (typeof NAVIGATE_TAB_TARGETS)[number];
  /**
   * 발신처 — 네이티브가 `tab_pressed.via`로 옮겨 적는다(`apps/mobile/lib/nativeAnalytics.ts`).
   * `card`는 옛 홈의 연속 공부 카드, `study_result`는 S4 결과 화면의 `기록으로 가기`(BY-560),
   * `invite_card`는 홈 친구 초대 카드다. 없으면 `card`로 본다 — 이 필드가 생기기 전 웹과의 호환이다.
   * `home_ranking_card`·`top3_modal`·`result_ranking_card`는 랭킹 진입점이고, `overtake_popup`은 옛 홈 추월 팝업이다.
   */
  via?: (typeof NAVIGATE_TAB_SOURCES)[number];
  atMs: number;
}

/**
 * 네이티브 하단 탭 바를 감춘다/보인다 — **웹 라우트가 전체 화면인지 웹만 알기 때문에** 필요하다.
 *
 * 문의하기·약관·개인정보처리방침 같은 화면은 탭 바 없는 전체 화면 라우트인데
 * (`apps/web/src/App.tsx`), 이 화면들은 탭 웹뷰 **안에서 웹 라우팅으로** 열린다. 네이티브
 * 스택을 건너지 않으므로 네이티브는 이동을 알 수 없고, 탭 바가 그대로 남아 시안(탭 바
 * 없음)과 어긋난다.
 *
 * **웹이 탭 바를 직접 가릴 수는 없다.** `app/(tabs)/_layout.tsx`에서 탭 바는 웹뷰와 형제로
 * 렌더되어 웹뷰 바깥에 있다 — 웹이 아무리 전체 화면을 칠해도 그 영역에 닿지 못한다.
 *
 * 세션(`/room/:id`)은 이 메시지를 쓰지 않는다 — 네이티브가 `fullScreenModal`로 띄워 탭 바가
 * 이미 덮이고, 세션 웹뷰는 탭 라우트로 돌아오지 않아 `visible: true`를 되돌려줄 기회가 없다.
 */
export interface SetTabBarMessage {
  type: "set-tab-bar";
  visible: boolean;
  /**
   * 웹 모달이 덮고 있는 동안 탭 바를 자리에 둔 채 딤을 씌우고 터치만 막으라는 뜻이다.
   * `visible: false`와 함께 온다 — 이 필드를 모르는 구버전 앱은 `visible`만 읽고 탭 바를
   * 통째로 감추므로, 카드가 한 번 튀는 대신 탭이 눌리는 문제는 업데이트 전에도 사라진다.
   * 전체 화면 라우트라 탭 바가 이미 없을 때는 보내지 않는다 — 딤을 그리려고 탭 바가
   * 되살아나면 안 된다.
   */
  blockedByModal?: boolean;
  atMs: number;
}

/**
 * iOS 웹뷰의 가장자리 스와이프(back-forward) 제스처를 끈다/켠다 — `set-tab-bar`와 같은 이유로
 * **어느 웹 라우트에 있는지 웹만 알기 때문에** 필요하다.
 *
 * 이 제스처는 설정 → 문의하기처럼 웹 안에서만 일어난 이동을 스와이프로 되돌리기 위해 웹뷰
 * 전체에 켜져 있다(`RemoteWebViewHost`의 `allowsBackForwardNavigationGestures` 주석). 그런데
 * 그룹 공부방(`/social/groups/:id/room`)에서는 같은 제스처의 히스토리 back이 **방을 이탈**시켜 제출 없이
 * 측정이 유실된다. 세션 종료는 나가기 버튼으로만 확정하므로 세션 동안 웹이 이 제스처를 끈다
 * (Android 하드웨어 뒤로가기는 `set-back-lock`이 막는다).
 *
 * `enabled: true`로 되돌리는 책임은 끈 쪽(세션 언마운트)에 있다 — 켜진 상태가 기본값이다.
 * Android에는 대응 제스처가 없어 no-op이고, 브라우저 단독 모드에서는 발신돼도 받는 쪽이 없다.
 */
export interface SetBackGestureMessage {
  type: "set-back-gesture";
  enabled: boolean;
  atMs: number;
}

/**
 * Android 하드웨어 뒤로가기 잠금 — 그룹 공부방(`/social/groups/:id/room`)이 보낸다.
 *
 * 세션 중 뒤로가기로 방을 이탈하면 제출 없이 측정이 유실된다. 싱글룸은 자기 네이티브
 * 화면(`app/room/[id].tsx`)의 `blockHardwareBack`으로 항상 막지만, 그룹 공부방은 탭 웹뷰 안
 * 웹 라우팅이라 화면 단위 prop을 걸 자리가 없다 — 그래서 룸에 있는 동안만 웹이 이
 * 신호로 잠근다. 화면 내의 나가기 버튼으로만 세션을 종료할 수 있다(싱글룸과 같은 정책).
 *
 * `locked: false`로 되푸는 책임은 잠근 쪽(세션 언마운트)에 있다 — 풀린 상태가 기본값이다.
 * 네이티브는 잠금이 걸린 동안을 그룹 공부방 세션 중으로도 보고 업데이트 알림창을 미룬다.
 * 그래서 세션이 아닌 화면에서 이 잠금을 쓰면 그 화면도 세션 중으로 취급된다.
 * iOS 가장자리 스와이프는 `set-back-gesture`가 담당하고, 브라우저 단독 모드에서는
 * 발신돼도 받는 쪽이 없다.
 */
export interface SetBackLockMessage {
  type: "set-back-lock";
  locked: boolean;
  atMs: number;
}

/**
 * S4(공부 결과)·미달 종료 안내의 CTA가 보낸다 — **네이티브 홈 탭으로 돌려보내 달라는 요청**이다.
 *
 * 웹 라우터의 `navigate("/")`만으로는 WebView 안의 웹 홈이 열릴 뿐 네이티브 홈 탭으로 가지
 * 않는다(모바일이 `apps/web`을 WebView로 로드하는 구조이기 때문 — ADR 0001). 세션 화면은
 * 네이티브 쪽에서 `fullScreenModal`로 띄워져 있으므로, 돌아가는 방법(모달 닫기)은 네이티브만
 * 안다 — 그래서 신호만 보내고 실제 네비게이션은 `apps/mobile/app/room/[id].tsx`가 한다.
 *
 * 브리지가 없는 브라우저 단독 모드(ADR 0001)에서는 이 메시지가 조용히 버려지고, 호출부가
 * 남겨 둔 웹 라우터 폴백(`navigate("/home", {replace:true})`, `location.search` 승계)이 그대로
 * 동작한다.
 */
export interface NavigateHomeMessage {
  type: "navigate-home";
  /**
   * 모달을 닫은 뒤 이어서 열 탭. S4의 `기록으로 가기`가 솔로 결과에서 싣는다 — 모달 닫기와 탭
   * 전환을 **한 메시지**로 보내야 한다. 둘로 나누면 첫 메시지가 이 WebView를 언마운트하는
   * 사이 둘째(`navigate-tab`)가 유실될 수 있다.
   * 솔로 결과의 랭킹 카드도 같은 이유로 `ranking`을 싣는다.
   * 네이티브는 `records`를 `tab_pressed {via: study_result}`로, `ranking`을 `tab_pressed {via: result_ranking_card}`로 센다.
   * 없으면 홈 탭에 머문다.
   *
   * 값은 `records`와 `ranking`이다.
   * `navigate-tab`의 목적지 목록을 그대로 참조하면 셸 파서·핸들러가 모르는 값이 타입만 통과해 알리지 않고 홈에 머문다.
   * 다른 탭이 필요해지면 파서·핸들러와 함께 넓힌다.
   */
  tab?: "records" | "ranking";
  /**
   * 모달을 닫은 뒤 열 초대코드 화면의 코드.
   * 세션 중 초대를 받아 기록을 저장한 웹이 싣는다.
   * `tab`과 같은 이유로 모달 닫기와 한 메시지로 보내고, 둘 다 오면 초대가 우선한다.
   */
  inviteCode?: string;
  atMs: number;
}

/** 네이티브 분석 이벤트 속성에 허용하는 값 — 원시값뿐이다. 식별자·자유 문자열은 싣지 않는다. */
export type NativeAnalyticsPropertyValue = string | number | boolean | null;

/**
 * 네이티브에서만 일어나는 사용자 이벤트를 웹 Amplitude로 넘긴다 — 하단 탭 터치, 카메라 권한
 * 게이트 결과, 권한 거부 안내(S2-3) 화면의 행동, 업데이트 권장 알림창 응답, 알림 탭 등.
 *
 * 분석의 원천은 웹 Amplitude다 — 앱의 Firebase Analytics는 푸시 타겟팅용 사본만 받는다
 * (`AnalyticsEventMessage`, ADR 0010). 네이티브 Amplitude SDK를 따로 들이면 device_id가 웹뷰와 갈라져
 * 신원 통합이 필요해지므로, 대신 이벤트를 웹으로 옮겨 담아 같은 user_id·세션으로 찍히게 한다.
 *
 * - **이벤트 카탈로그(이름·속성)는 발신자인 `apps/mobile/lib/nativeAnalytics.ts`가 소유한다.**
 *   웹은 이름을 해석하지 않고 형식만 검증해(`^[a-z][a-z0-9_]*$`, 속성은 원시값) 그대로 전송한다.
 * - 전달 대상은 하나다.
 *   탭 5개의 웹뷰가 동시에 마운트돼 있어 아무 웹뷰에나 주입하면 한
 *   터치가 N번 찍힌다. 네이티브는 "포커스된 화면의 웹뷰이면서 `analytics-ready`를 보낸 document"
 *   하나에만 보내고, 그런 웹뷰가 없는 동안(권한 거부 화면·로드 실패·재로드 중)은 큐에 보관했다가
 *   준비되는 순간 순서대로 흘려보낸다.
 * - `atMs`는 이벤트가 **실제로 일어난** 시각이다. 큐를 거쳐 늦게 도착할 수 있으므로 웹은 전송
 *   시각 대신 이 값을 Amplitude `time`으로 쓴다(`apps/web/src/lib/amplitude.ts`).
 * - 강제 업데이트 화면처럼 웹뷰가 아예 마운트되지 않는 구간의 이벤트는 이 통로로 잡을 수 없다.
 */
export interface TrackEventMessage {
  type: "track-event";
  /** snake_case 이벤트명. 카탈로그는 `apps/mobile/lib/nativeAnalytics.ts`. */
  name: string;
  /** 이벤트 속성. 생략 가능. */
  properties?: Record<string, NativeAnalyticsPropertyValue>;
  atMs: number;
}

/**
 * 웹이 `track-event`를 받을 구독을 걸었다는 신호 — document가 로드될 때마다 한 번 보낸다
 * (`apps/web/src/lib/nativeAnalytics.ts`).
 *
 * `home-ready`와 같은 이유의 handshake다: 어느 로드 콜백도 "웹 JS가 돌았고 구독까지 걸렸다"를
 * 보장하지 못한다. 네이티브는 이 신호를 받은 document에만 이벤트를 주입하고, 재로드·렌더러 복구로
 * document 세대가 바뀌면 다음 신호가 올 때까지 다시 큐에 쌓는다.
 */
export interface AnalyticsReadyMessage {
  type: "analytics-ready";
  atMs: number;
}

/** Meta 앱 이벤트 파라미터 값 — SDK 계약(`Params`)이 문자열·수만 받는다. boolean은 1/0으로 접어 보낸다. */
export type MetaAppEventParamValue = string | number;

/**
 * 웹이 아는 광고 전환을 네이티브 Meta SDK로 넘긴다 — 첫 공부 세션 시작·종료와 순공 1분 달성.
 *
 * 앱 설치 광고의 성과 측정은 네이티브 SDK만 할 수 있다(설치 이벤트·iOS SKAdNetwork). SDK는 앱에 있고 전환은
 * 대부분 웹 화면에서 일어나므로, `track-event`(네이티브 → 웹 Amplitude)의 역방향으로 웹이 보낸다.
 *
 * - **이벤트 정의(이름·파라미터)는 발신자인 `apps/web/src/lib/metaAppEvents.ts`가 소유한다.** 네이티브는
 *   이름을 화이트리스트하지 않고 형식만 검증해(`apps/mobile/lib/webBridge.ts`) SDK에 그대로 넘긴다 — 전환
 *   목록이 바뀌어도 앱을 다시 빌드하지 않기 위해서다.
 * - `name`은 Meta 규칙(영문자로 시작, 영숫자·`_`·`-`·공백, 40자 이내). Meta 표준 이벤트명(`fb_mobile_*`)도
 *   이 형식이다. `params`는 25개 이내, 값은 문자열·수만. 식별자·초대코드·자유 문자열은 싣지 않는다
 *   (`track-event`와 같은 원칙).
 * - `valueToSum`은 Meta가 합산하는 수치(매출 등)다. 지금은 쓰지 않고 계약만 열어 둔다.
 * - Meta env가 없는 빌드(개발)와 브라우저 단독 모드에서는 아무 일도 일어나지 않는다.
 */
export interface MetaAppEventMessage {
  type: "meta-app-event";
  name: string;
  params?: Record<string, MetaAppEventParamValue>;
  valueToSum?: number;
  atMs: number;
}

/** Firebase Analytics 이벤트 파라미터 값 — SDK 계약이 문자열·수만 받는다. boolean은 웹이 "true"/"false"로 접는다. */
export type AnalyticsEventParamValue = string | number;

/*
 * Firebase Analytics 계약 상수. 웹 발신(`apps/web/src/lib/firebaseAnalyticsBridge.ts`)과 네이티브 수신
 * (`apps/mobile/lib/webBridge.ts`)이 같은 값으로 거른다 — 한쪽만 고치면 웹이 보낸 것을 네이티브가 버리거나,
 * 네이티브가 받을 것을 웹이 안 보내는 어긋남이 생기므로 여기가 원천이다.
 */
/** 이벤트명·파라미터 키 — Firebase 규칙: 영문자로 시작, 영숫자·`_`, 40자 이내. */
export const ANALYTICS_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
/** 유저 속성 키 — 같은 문자 집합, 24자 이내. */
export const ANALYTICS_USER_PROPERTY_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,23}$/;
/**
 * 문자열 값은 토큰만 — enum(`single`), 에러 코드(`HTTP_404`), 정제된 경로(`/room/:id`), 버전(`1.0.2`).
 * 공백·한글·문장부호가 든 자유 문자열(닉네임·목표 문구)은 걸린다. Meta 경로(`meta-app-event`)와 같은 원칙:
 * 계약을 말로만 적으면 실수 한 번에 사용자 입력이 Google 서버로 나간다.
 *
 * ponytail: 토큰꼴 식별자(초대코드·숫자 ID)는 못 막는다 — Meta 경로와 같은 한계다. 키 화이트리스트를 두면 확실하지만
 * "이벤트 목록은 웹 카탈로그가 소유한다"는 설계를 깨므로, 카탈로그에 그런 속성이 생기면 그때 옮긴다.
 */
export const ANALYTICS_PARAM_VALUE_PATTERN = /^[A-Za-z0-9_.:/-]{1,64}$/;
/** 이벤트 하나의 파라미터 상한(Firebase 규칙 25개). 유저 속성 한 번의 갱신에도 같은 상한을 쓴다. */
export const ANALYTICS_EVENT_MAX_PARAMS = 25;
/** 유저 속성 값 상한(Firebase 규칙 36자). */
export const ANALYTICS_USER_PROPERTY_VALUE_MAX_LENGTH = 36;

/**
 * 웹 Amplitude 이벤트를 네이티브 Firebase Analytics(GA4)에도 흘린다 — FCM 콘솔의 오디언스·유저 속성 타겟팅은
 * Firebase Analytics 데이터만 보기 때문이다. `meta-app-event`와 같은 역방향 통로다.
 *
 * - **이벤트 정의는 여전히 웹 Amplitude 카탈로그가 소유한다.** 웹은 Amplitude 전송 파이프라인의 destination
 *   플러그인(`apps/web/src/lib/firebaseAnalyticsBridge.ts`)에서 Firebase 형식에 맞는 이벤트만 골라 보내고,
 *   네이티브는 이름을 화이트리스트하지 않고 형식만 검증해(`apps/mobile/lib/webBridge.ts`) SDK에 넘긴다.
 * - `name`·파라미터 키는 Firebase 규칙(영문자로 시작, 영숫자·`_`, 40자 이내). 파라미터는 25개 이내, 문자열 값은
 *   64자 이내 토큰만(`ANALYTICS_PARAM_VALUE_PATTERN`). 예약 접두사(`firebase_`·`google_`·`ga_`)는 네이티브가 버린다.
 * - 수치 파라미터(공부 시간·집중률 같은 집계값)는 키 화이트리스트 없이 그대로 간다 — 개인정보 라벨·방침의
 *   Google 위탁 범위에 "집계된 공부 지표"가 들어가야 하는 이유다(ADR 0010).
 */
export interface AnalyticsEventMessage {
  type: "analytics-event";
  name: string;
  params?: Record<string, AnalyticsEventParamValue>;
  atMs: number;
}

/**
 * 웹 Amplitude 유저 속성(`$identify`)을 Firebase 유저 속성으로 옮긴다 — 오디언스 조건에 쓰는 값이다.
 *
 * - **키는 웹의 화이트리스트만** 넘어온다(`FIREBASE_USER_PROPERTY_KEYS`). GA4는 프로젝트당 커스텀 유저 속성이
 *   25개라 Amplitude 속성을 카탈로그째 흘리면 attribution이 만드는 `utm_*`·`referrer` 따위가 한도를 먹는다.
 * - `$set`·`$setOnce`는 값, `$unset`은 `null`로 온다. Firebase는 `null`로 속성을 지우므로 GA 쪽 값이
 *   Amplitude와 어긋난 채 남지 않는다(지운 디데이로 오디언스가 잘못 잡히는 것을 막는다).
 * - 키는 24자, 값은 36자 이내 토큰(`ANALYTICS_PARAM_VALUE_PATTERN`) — 넘는 항목은 웹이 빼고 보낸다.
 */
export interface AnalyticsUserPropertiesMessage {
  type: "analytics-user-properties";
  properties: Record<string, string | null>;
  atMs: number;
}

/*
 * 네이티브 glass 부품 규칙 상수. 웹 파서(`apps/web/src/lib/bridge.ts`)와 네이티브 파서(`apps/mobile/lib/webBridge.ts`)가 같은 값으로 거른다.
 * 한쪽만 고치면 한쪽이 보낸 메시지를 다른 쪽이 버린다.
 */
/** 부품 id와 누름 id 형식. 앱이 네이티브 뷰를 찾는 키라서 문자 집합을 좁힌다. */
export const NATIVE_CONTROL_ID_PATTERN = /^[a-z0-9:-]{1,64}$/;
/** 네이티브 부품에 넘기는 글자의 최대 길이. 넘으면 앱이 메시지 전체를 버린다. */
export const NATIVE_CONTROL_LABEL_MAX_LENGTH = 40;
/** 앱에 포함된 버튼 이미지 이름 형식. 앱이 이름으로 파일을 찾으므로 경로 문자를 받지 않는다. */
export const NATIVE_CONTROL_IMAGE_PATTERN = /^[a-z0-9-]{1,32}$/;
/** 버튼 SF Symbol 이름 형식. 앱이 이름으로 이미지를 찾으므로 경로 문자가 섞인 값은 받지 않는다. */
export const NATIVE_CONTROL_SYSTEM_IMAGE_PATTERN = /^[a-z0-9.]{1,64}$/;
/** 부품 좌표 x·y의 최솟값(CSS px). 범위 밖 값으로 만든 뷰는 화면 밖에 남거나 레이아웃 계산을 망가뜨린다. */
export const NATIVE_CONTROL_POSITION_MIN = -10000;
/** 부품 좌표와 크기의 최댓값(CSS px). 폭과 높이의 최솟값은 0이다. */
export const NATIVE_CONTROL_COORDINATE_MAX = 100000;
/** 한 메시지에 담는 부품의 최대 개수. 웹 실수로 등록이 늘어도 앱이 네이티브 뷰를 그만큼 만들지 않게 막는다. */
export const NATIVE_CONTROL_MAX_COUNT = 32;
/** 세그먼트 칸 수의 최솟값. */
export const NATIVE_SEGMENT_MIN_OPTIONS = 2;
/** 세그먼트 칸 수의 최댓값. 이보다 많으면 칸 글자가 잘려 읽히지 않는다. */
export const NATIVE_SEGMENT_MAX_OPTIONS = 5;
/** 버튼 아이콘 크기의 최댓값(pt). 웹이 측정한 아이콘 폭을 보내며 0보다 커야 한다. */
export const NATIVE_CONTROL_ICON_SIZE_MAX = 64;
/** 버튼 색 역할. 앱 파서가 이 목록으로 검사하므로 유니온과 목록이 어긋나지 않는다. */
export const NATIVE_BUTTON_TONES = ["default", "prominent", "danger", "active"] as const;
export type NativeButtonTone = (typeof NATIVE_BUTTON_TONES)[number];
/**
 * `glassControls` 목록의 버튼 모양 표시
 *
 * 부품 종류가 아니라 앱이 버튼 색 역할, 아이콘 크기, 회전 수, 부품 흐림, 층 테마 고정을 그린다는 뜻이다.
 * 이 표시가 없는 앱은 새 필드를 버리고 기본 모양으로 그려서 웹은 그런 부품을 웹 원본으로 남긴다.
 */
export const GLASS_CONTROLS_BUTTON_STYLE = "button-style";

/** 문서 좌표의 사각형(CSS px). */
export interface ControlFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 위쪽 왼쪽 버튼 종류. 네이티브 파서가 이 목록으로 검사하므로 유니온과 목록이 어긋나지 않는다. */
export const GLASS_CHROME_LEADING = ["back", "close"] as const;
export type GlassChromeLeading = (typeof GLASS_CHROME_LEADING)[number];

export interface GlassChromeTop {
  leading: GlassChromeLeading;
  leadingLabel: string; // 접근성 라벨, 예: "뒤로 가기", "닫기"
  title: string | null;
}

/**
 * 고정 요소를 네이티브 glass로 그려 달라는 요청
 *
 * 웹뷰 안 CSS로는 iOS의 Liquid Glass를 만들 수 없어서 웹은 자리만 비우고 앱이 웹뷰 위 층에 그린다.
 * `obscured`는 웹 시트나 대화상자가 열려 있다는 뜻이다.
 * 네이티브 뷰는 항상 웹보다 위에 그려지므로 그동안 앱이 이 층을 숨긴다.
 * 누르면 앱이 `native-control-press`로 알린다.
 */
export interface SetGlassChromeMessage {
  type: "set-glass-chrome";
  top: GlassChromeTop | null;
  obscured: boolean;
  atMs: number;
}

export type InlineControl =
  | {
      id: string;
      kind: "segment";
      frame: ControlFrame;
      labels: string[]; // 2~5개
      selected: number;
      disabled: boolean[]; // labels와 같은 길이
      accessibilityLabel: string | null;
      faded?: boolean; // 참이면 앱이 흐리게 감추고 누름을 받지 않는다
    }
  | {
      id: string;
      kind: "switch";
      frame: ControlFrame;
      on: boolean;
      disabled: boolean;
      interactive: boolean; // false면 모양만 보이고 누름은 웹으로 통과
      accessibilityLabel: string;
      faded?: boolean;
    }
  | {
      id: string;
      kind: "button";
      frame: ControlFrame;
      title: string | null;
      systemImage: string | null; // SF Symbol 이름
      image?: string | null; // 앱에 포함된 이미지 이름. 있으면 systemImage 대신 그린다
      shape: "capsule" | "circle";
      disabled: boolean;
      accessibilityLabel: string;
      tone?: NativeButtonTone; // 없으면 default
      iconSize?: number; // 아이콘 크기(pt), 없으면 앱 기본 크기
      turns?: number; // 늘 때마다 앱이 아이콘 회전 효과를 한 번 낸다
      faded?: boolean;
    };

/**
 * 본문 안 컨트롤을 네이티브 부품으로 덮어 달라는 요청
 *
 * 앱은 부품을 웹뷰 스크롤뷰 안 `frame` 자리에 두어 페이지 스크롤을 따라가게 한다.
 * 매번 등록된 부품 전체를 보내고 앱은 목록에 없는 부품을 삭제한다.
 * `hidden`은 페이지 전환이나 웹 시트가 열린 동안 잠시 숨기라는 뜻이다.
 * `colorScheme`이 있으면 앱이 그 웹뷰의 본문 부품 층 전체를 그 테마로 그린다.
 */
export interface SetInlineControlsMessage {
  type: "set-inline-controls";
  controls: InlineControl[]; // 최대 32개
  hidden: boolean;
  colorScheme?: "dark";
  atMs: number;
}

/**
 * 네이티브 glass 부품을 눌렀다는 알림
 *
 * 고정 요소는 예약 id `chrome:leading`으로 오고 본문 부품은 등록한 id로 온다.
 * `value`는 세그먼트면 고른 번호, 스위치면 켜짐 1과 꺼짐 0, 버튼이면 0이다.
 */
export interface NativeControlPressMessage {
  type: "native-control-press";
  id: string;
  value: number;
  atMs: number;
}

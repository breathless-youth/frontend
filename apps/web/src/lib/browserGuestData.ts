import { clearPcSessionMarker } from "@/desktop/session/pcSessionMarker";
import { consumeProfileSavedNotice } from "@/features/profile/profileSavedNotice";

/** 키 끝에 사용자 번호가 붙어 있어 앞부분으로 찾는다. */
const LOCAL_PREFIXES = [
  "focusmakers.groupMembership.v1.",
  "focusmakers.premiumFakeDoor.v1.",
  "focusmakers.sessionBanner.v1.",
  "focusmakers:session-guide-v2:",
  "focusmakers:planner-plan-opened:",
  "focusmakers:onboarding:",
  "home-v3:subject:",
  "group-notification-asked:",
  "fm:onboarding-repeat:v1:",
  "focuson.focusFeedback.usedSession.",
];
/** 사용자 번호가 키가 아닌 값 안에 있어 키 전체로 찾는다. */
const LOCAL_KEYS = ["focusmakers:my-mascot-look.v1"];
const DATABASES = ["focuson-timelapse", "focusmakers-timer-background"];

/**
 * 브라우저 비회원의 기기 안 데이터 정리
 *
 * 타임랩스 사진과 내 배경 사진은 서버에 없어 서버 삭제로 지워지지 않는다.
 * 정리는 서버 삭제가 끝난 뒤의 덤이라 실패해도 결과를 바꾸지 않는다.
 * 열린 연결이 있으면 삭제가 미뤄지는데, 기다리면 화면이 멈춰 보여 결과를 기다리지 않는다.
 */
export function clearBrowserGuestData(
  idb: Pick<IDBFactory, "deleteDatabase"> | undefined = globalThis.indexedDB,
): void {
  // 두 표시는 sessionStorage에 있고 각 모듈이 저장소 오류를 삼킨다.
  clearPcSessionMarker();
  consumeProfileSavedNotice();
  try {
    for (const key of Object.keys(localStorage)) {
      if (LOCAL_KEYS.includes(key) || LOCAL_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // 저장소를 막은 브라우저에는 지울 것도 없다.
  }
  for (const name of DATABASES) {
    try {
      idb?.deleteDatabase(name);
    } catch {
      // 위와 같은 이유로 넘어간다.
    }
  }
}

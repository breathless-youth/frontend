export type StudyLocks = Pick<LockManager, "request">;

const LOCK_NAME = "focusmakers:pc-study";

/**
 * 같은 브라우저에서 공부 세션을 하나만 열게 하는 탭 잠금
 *
 * 다른 탭이 쥐고 있으면 기다리지 않고 null을 돌려준다.
 * 잡았으면 돌려준 함수를 부를 때까지 쥐고, 탭이 닫히면 브라우저가 푼다.
 * 잠금을 쓸 수 없는 브라우저에서는 막지 않고 시작을 허용한다.
 */
export function tryAcquireStudyLock(
  locks: StudyLocks | undefined = globalThis.navigator?.locks,
): Promise<(() => void) | null> {
  if (locks === undefined) return Promise.resolve(() => {});
  return new Promise((resolve) => {
    locks
      .request(LOCK_NAME, { ifAvailable: true }, (lock) => {
        if (lock === null) {
          resolve(null);
          return;
        }
        return new Promise<void>((release) => resolve(() => release()));
      })
      // 문서가 활성 상태가 아니거나 보안 정책으로 거절되면 잠금 없는 브라우저와 같이 본다.
      .catch(() => resolve(() => {}));
  });
}

/**
 * 이 브라우저의 어느 탭이 공부 잠금을 쥐고 있는지
 *
 * 다른 탭의 공부는 이 탭의 상태로 알 수 없어서 잠금 목록을 조회한다.
 * 조회할 수 없는 브라우저에서는 막지 않는다.
 */
export async function isStudyLockHeld(
  locks: Pick<LockManager, "query"> | undefined = globalThis.navigator?.locks,
): Promise<boolean> {
  if (locks === undefined) return false;
  try {
    const { held = [] } = await locks.query();
    return held.some((lock) => lock.name === LOCK_NAME);
  } catch {
    return false;
  }
}

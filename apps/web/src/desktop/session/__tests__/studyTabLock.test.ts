import { describe, expect, it } from "vitest";

import { isStudyLockHeld, type StudyLocks, tryAcquireStudyLock } from "../studyTabLock";

// Web Locks의 ifAvailable 동작만 흉내 낸다. jsdom에는 navigator.locks가 없다.
function fakeLocks(): StudyLocks {
  const held = new Set<string>();
  return {
    request: (async (name: string, _opts: LockOptions, cb: (lock: Lock | null) => unknown) => {
      if (held.has(name)) return cb(null);
      held.add(name);
      try {
        return await cb({ name, mode: "exclusive" } as Lock);
      } finally {
        held.delete(name);
      }
    }) as StudyLocks["request"],
  };
}

describe("tryAcquireStudyLock", () => {
  it("비어 있으면 푸는 함수를 돌려준다", async () => {
    const release = await tryAcquireStudyLock(fakeLocks());
    expect(release).toBeTypeOf("function");
  });

  it("이미 잡혀 있으면 null을 돌려준다", async () => {
    const locks = fakeLocks();
    await tryAcquireStudyLock(locks);
    await expect(tryAcquireStudyLock(locks)).resolves.toBeNull();
  });

  it("푼 뒤에는 다시 잡힌다", async () => {
    const locks = fakeLocks();
    const release = await tryAcquireStudyLock(locks);
    release?.();
    // 잠금은 콜백의 Promise가 끝난 다음 마이크로태스크에서 풀린다.
    await Promise.resolve();
    await Promise.resolve();
    await expect(tryAcquireStudyLock(locks)).resolves.toBeTypeOf("function");
  });

  it("잠금을 쓸 수 없으면 막지 않는다", async () => {
    const release = await tryAcquireStudyLock(undefined);
    expect(release).toBeTypeOf("function");
    expect(() => release?.()).not.toThrow();
  });

  it("잠금 요청이 실패하면 잠금 없이 시작하게 한다", async () => {
    const locks: StudyLocks = {
      request: (() =>
        Promise.reject(new DOMException("denied", "SecurityError"))) as StudyLocks["request"],
    };
    await expect(tryAcquireStudyLock(locks)).resolves.toBeTypeOf("function");
  });
});

describe("isStudyLockHeld", () => {
  it("다른 탭이 공부 잠금을 쥐고 있으면 참이다", async () => {
    const locks = {
      query: async () => ({ held: [{ name: "focusmakers:pc-study" }], pending: [] }),
    };
    await expect(isStudyLockHeld(locks as unknown as Pick<LockManager, "query">)).resolves.toBe(
      true,
    );
  });

  it("공부 잠금이 없으면 거짓이다", async () => {
    const locks = { query: async () => ({ held: [{ name: "focusmakers:auth" }], pending: [] }) };
    await expect(isStudyLockHeld(locks as unknown as Pick<LockManager, "query">)).resolves.toBe(
      false,
    );
  });

  it("Web Locks가 없거나 조회가 실패하면 거짓이다", async () => {
    await expect(isStudyLockHeld(undefined)).resolves.toBe(false);
    const broken = { query: () => Promise.reject(new Error("x")) };
    await expect(isStudyLockHeld(broken as unknown as Pick<LockManager, "query">)).resolves.toBe(
      false,
    );
  });
});

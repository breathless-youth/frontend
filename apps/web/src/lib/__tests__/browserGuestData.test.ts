import { afterEach, describe, expect, it, vi } from "vitest";

import { clearBrowserGuestData } from "../browserGuestData";

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("clearBrowserGuestData", () => {
  it("이 비회원의 브라우저 저장소만 지우고 다른 키는 남긴다", () => {
    sessionStorage.setItem("focusmakers.pc.session", "1");
    sessionStorage.setItem("focusmakers:profile-saved-notice", "1");
    localStorage.setItem("focusmakers.groupMembership.v1.7", "[]");
    localStorage.setItem("focusmakers.premiumFakeDoor.v1.7", "{}");
    localStorage.setItem("focusmakers.sessionBanner.v1.7", "a");
    localStorage.setItem("focusmakers:session-guide-v2:7", "seen");
    localStorage.setItem("focusmakers:planner-plan-opened:7", "1");
    localStorage.setItem("focusmakers:onboarding:7", "settled");
    localStorage.setItem("home-v3:subject:7", "3");
    localStorage.setItem("group-notification-asked:7:9", "1");
    localStorage.setItem("fm:onboarding-repeat:v1:7", "{}");
    localStorage.setItem("focuson.focusFeedback.usedSession.7", "1");
    localStorage.setItem("focusmakers:my-mascot-look.v1", "{}");
    localStorage.setItem("focusmakers:auth-logout", "3");
    localStorage.setItem("focusmakers:auth-epoch", "2");
    const deleteDatabase = vi.fn();

    clearBrowserGuestData({ deleteDatabase } as unknown as Pick<IDBFactory, "deleteDatabase">);

    expect(sessionStorage.getItem("focusmakers.pc.session")).toBeNull();
    expect(sessionStorage.getItem("focusmakers:profile-saved-notice")).toBeNull();
    expect(localStorage.getItem("focusmakers.groupMembership.v1.7")).toBeNull();
    expect(localStorage.getItem("focusmakers.premiumFakeDoor.v1.7")).toBeNull();
    expect(localStorage.getItem("focusmakers.sessionBanner.v1.7")).toBeNull();
    expect(localStorage.getItem("focusmakers:session-guide-v2:7")).toBeNull();
    expect(localStorage.getItem("focusmakers:planner-plan-opened:7")).toBeNull();
    expect(localStorage.getItem("focusmakers:onboarding:7")).toBeNull();
    expect(localStorage.getItem("home-v3:subject:7")).toBeNull();
    expect(localStorage.getItem("group-notification-asked:7:9")).toBeNull();
    expect(localStorage.getItem("fm:onboarding-repeat:v1:7")).toBeNull();
    expect(localStorage.getItem("focuson.focusFeedback.usedSession.7")).toBeNull();
    expect(localStorage.getItem("focusmakers:my-mascot-look.v1")).toBeNull();
    expect(localStorage.getItem("focusmakers:auth-logout")).toBe("3");
    expect(localStorage.getItem("focusmakers:auth-epoch")).toBe("2");
    expect(deleteDatabase.mock.calls.map(([name]) => name).sort()).toEqual([
      "focusmakers-timer-background",
      "focuson-timelapse",
    ]);
  });

  it("저장소가 막혀 있어도 throw하지 않는다", () => {
    const deleteDatabase = vi.fn(() => {
      throw new Error("blocked");
    });
    expect(() =>
      clearBrowserGuestData({ deleteDatabase } as unknown as Pick<IDBFactory, "deleteDatabase">),
    ).not.toThrow();
  });

  it("localStorage 삭제가 throw해도 두 DB 삭제를 계속한다", () => {
    localStorage.setItem("focusmakers.groupMembership.v1.7", "[]");
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const deleteDatabase = vi.fn();
    try {
      expect(() =>
        clearBrowserGuestData({ deleteDatabase } as unknown as Pick<IDBFactory, "deleteDatabase">),
      ).not.toThrow();
    } finally {
      vi.restoreAllMocks();
    }
    expect(deleteDatabase.mock.calls.map(([name]) => name).sort()).toEqual([
      "focusmakers-timer-background",
      "focuson-timelapse",
    ]);
  });
});

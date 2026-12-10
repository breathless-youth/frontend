import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type * as tokenSourceModule from "@/lib/auth/tokenSource";
import type { AuthSnapshot, TokenSource } from "@/lib/auth/tokenSource";

import { GroupRoomPage } from "@/routes/GroupRoomPage";

const mocks = vi.hoisted(() => ({ source: null as TokenSource | null }));
vi.mock("@/lib/auth/tokenSource", async (importOriginal) => ({
  ...(await importOriginal<typeof tokenSourceModule>()),
  getTokenSource: () => mocks.source,
}));

/** 아직 `auth-token`이 오지 않은 출처 — `arrive`로 도착을 흉내낸다. */
function pendingSource(): { source: TokenSource; arrive: (userId: number) => void } {
  let snapshot: AuthSnapshot | null = null;
  const listeners = new Set<(snapshot: AuthSnapshot) => void>();
  return {
    source: {
      getAccessToken: vi.fn(),
      getCurrentToken: vi.fn(),
      refresh: vi.fn(),
      getUserId: () => snapshot?.userId ?? null,
      hasSettled: () => snapshot !== null,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    arrive: (userId) => {
      snapshot = { userId, accessToken: "t" };
      for (const listener of listeners) listener(snapshot);
    },
  };
}

function renderRoom() {
  return render(
    <MemoryRouter initialEntries={["/social/groups/10/room"]}>
      <Routes>
        <Route path="/social" element={<div>그룹 탭</div>} />
        <Route path="/social/groups/:groupId/room" element={<GroupRoomPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  mocks.source = null;
});

describe("공용 공부방 본체 — 신원 대기", () => {
  /**
   * 회귀 가드
   *
   * 웹뷰 주소에서 userId를 뺀 뒤로 첫 렌더의 `userId`는 늘 null이다.
   * 그걸 "못 들어감"으로 읽으면 주소만으로 방을 다시 여는 렌더러 사망 복구가 그 방에서 쫓겨난다.
   */
  it("신원이 도착하기 전에는 그룹 탭으로 내보내지 않는다", () => {
    const { source } = pendingSource();
    mocks.source = source;

    renderRoom();

    expect(screen.queryByText("그룹 탭")).not.toBeInTheDocument();
  });

  it("출처가 없으면(브라우저 단독) 기다리지 않고 지금처럼 내보낸다", () => {
    renderRoom();

    expect(screen.getByText("그룹 탭")).toBeInTheDocument();
  });
});

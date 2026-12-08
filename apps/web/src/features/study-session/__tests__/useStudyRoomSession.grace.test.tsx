import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as Amplitude from "@/lib/amplitude";

import { createMockFocusDetector } from "../adapters/focusDetector";
import { createMockSystemPauseSource } from "../adapters/systemPauseSource";
import { FOCUS_STATE, distractionState } from "../sessionState";
import { useStudyRoomSession } from "../useStudyRoomSession";

vi.mock("@/lib/amplitude", async (importOriginal) => ({
  ...(await importOriginal<typeof Amplitude>()),
  trackStudySessionDistracted: vi.fn(),
}));

const NOW = Date.UTC(2026, 10, 13, 1, 0, 0);

function setup(roomType: "single" | "social" = "single") {
  const detector = createMockFocusDetector();
  const systemPause = createMockSystemPauseSource();
  const hook = renderHook(() => useStudyRoomSession(null, { detector, systemPause, roomType }));
  return { ...hook, detector };
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("useStudyRoomSession 유예", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("유예는 집중 상태로 순공에 들어가고 서버 이벤트를 남기지 않는다", async () => {
    const { result, detector } = setup();
    await advance(5_000);
    act(() => {
      detector.emit({ source: "NO_EVIDENCE", active: true });
    });
    await advance(14_000);
    expect(result.current.grace).toBe(false);
    await advance(1_000);
    expect(result.current.grace).toBe(true);
    expect(result.current.sessionState).toEqual(FOCUS_STATE);

    // 확정(신호가 끊김 없이 30초) 전까지는 유예다.
    await advance(5_000);
    expect(result.current.grace).toBe(true);
    expect(result.current.focusSec).toBe(25);
    expect(result.current.sessionEvents).toEqual([]);
  });

  it("비집중이 확정되면 유예가 아니고, 그때부터 순공이 멈춘다", async () => {
    const { result, detector } = setup();
    act(() => {
      detector.emit({ source: "AWAY", active: true });
    });
    await advance(9_000);
    expect(result.current.grace).toBe(true);

    await advance(1_000);
    expect(result.current.grace).toBe(false);
    expect(result.current.sessionState).toEqual(distractionState("AWAY"));
    await advance(5_000);
    expect(result.current.focusSec).toBe(10);
  });

  it("공부가 3초 이어지면 유예가 풀린다", async () => {
    const { result, detector } = setup();
    act(() => {
      detector.emit({ source: "PHONE", active: true });
    });
    await advance(4_000);
    act(() => {
      detector.emit({ source: "PHONE", active: false });
    });
    await advance(2_000);
    expect(result.current.grace).toBe(true);
    await advance(1_000);
    expect(result.current.grace).toBe(false);
  });
});

describe("useStudyRoomSession 소셜룸은 유예 없이 예전 시간에 비집중", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("자리 비움이 2초 이어지면 유예 없이 바로 비집중이다", async () => {
    const { result, detector } = setup("social");
    act(() => {
      detector.emit({ source: "AWAY", active: true });
    });
    await advance(1_000);
    expect(result.current.grace).toBe(false);
    expect(result.current.sessionState).toEqual(FOCUS_STATE);

    await advance(2_000);
    expect(result.current.grace).toBe(false);
    expect(result.current.sessionState).toEqual(distractionState("AWAY"));
  });

  it("공부 흔적 없음 신호가 와도 소셜룸은 유예를 띄우지 않는다", async () => {
    const { result, detector } = setup("social");
    act(() => {
      detector.emit({ source: "NO_EVIDENCE", active: true });
    });
    await advance(30_000);
    expect(result.current.grace).toBe(false);
    expect(result.current.sessionState).toEqual(FOCUS_STATE);
  });
});

describe("useStudyRoomSession 일시정지·휴식에서 돌아오면 처음부터 다시 판정", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("유예 중 일시정지했다가 재개해도 바로 비집중이 되지 않는다", async () => {
    const { result, detector } = setup();
    act(() => {
      detector.emit({ source: "SCREEN_GAZE", active: true });
    });
    await advance(16_000);
    expect(result.current.grace).toBe(true);

    act(() => {
      result.current.pause("MANUAL");
    });
    await advance(20_000);
    act(() => {
      result.current.resume();
    });
    await advance(1_000);

    expect(result.current.sessionState).toEqual(FOCUS_STATE);
    expect(result.current.grace).toBe(false);
  });

  it("재개 뒤에도 신호가 이어지면 유예부터 다시 거쳐 30초 뒤 비집중이 된다", async () => {
    const { result, detector } = setup();
    act(() => {
      detector.emit({ source: "SCREEN_GAZE", active: true });
    });
    await advance(16_000);
    act(() => {
      result.current.pause("MANUAL");
    });
    await advance(20_000);
    act(() => {
      result.current.resume();
    });

    await advance(16_000);
    expect(result.current.grace).toBe(true);
    expect(result.current.sessionState).toEqual(FOCUS_STATE);
    await advance(13_000);
    expect(result.current.sessionState).toEqual(FOCUS_STATE);
    await advance(2_000);
    expect(result.current.sessionState).toEqual(distractionState("SCREEN"));
  });

  it("휴식 중 자리를 비웠다가 휴식이 끝나도 바로 자리 이탈이 되지 않는다", async () => {
    const { result, detector } = setup();
    act(() => {
      result.current.startBreak();
    });
    act(() => {
      detector.emit({ source: "AWAY", active: true });
    });
    await advance(30_000);
    act(() => {
      result.current.endBreak();
    });
    await advance(1_000);

    expect(result.current.sessionState).toEqual(FOCUS_STATE);
  });
});

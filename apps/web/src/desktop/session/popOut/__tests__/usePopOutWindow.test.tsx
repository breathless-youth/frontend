import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { installFakeDocumentPip, type FakeDocumentPip } from "@/test/fakeDocumentPip";

import { usePopOutWindow } from "../usePopOutWindow";

const MINI = { width: 240, height: 88 };
const EXPANDED = { width: 320, height: 340 };

let pip: FakeDocumentPip | null = null;
afterEach(() => {
  pip?.uninstall();
  pip = null;
  vi.useRealTimers();
});

describe("usePopOutWindow", () => {
  it("문서 PiP가 없는 브라우저면 지원하지 않는다고 알리고 열지 않는다", async () => {
    const { result } = renderHook(() => usePopOutWindow({ onClosed: vi.fn() }));
    expect(result.current.supported).toBe(false);
    await act(async () => {
      expect(await result.current.open(MINI)).toBe(false);
    });
    expect(result.current.popOutWindow).toBeNull();
  });

  it("열면 요청한 크기로 창을 열고 원래 문서의 스타일을 복사한다", async () => {
    pip = installFakeDocumentPip();
    const style = document.createElement("style");
    style.textContent = ".pop-out-probe { color: red; }";
    document.head.append(style);
    const { result } = renderHook(() => usePopOutWindow({ onClosed: vi.fn() }));
    await act(async () => {
      expect(await result.current.open(MINI)).toBe(true);
    });
    expect(pip.requestWindow).toHaveBeenCalledWith(MINI);
    expect(result.current.popOutWindow!.document.head.textContent).toContain(".pop-out-probe");
    style.remove();
  });

  it("이미 열려 있으면 다시 열지 않는다", async () => {
    pip = installFakeDocumentPip();
    const { result } = renderHook(() => usePopOutWindow({ onClosed: vi.fn() }));
    await act(async () => {
      await result.current.open(MINI);
    });
    await act(async () => {
      expect(await result.current.open(MINI)).toBe(false);
    });
    expect(pip.requestWindow).toHaveBeenCalledTimes(1);
  });

  it("여는 중에 다시 열면 요청을 한 번만 보낸다", async () => {
    pip = installFakeDocumentPip();
    const { result } = renderHook(() => usePopOutWindow({ onClosed: vi.fn() }));
    await act(async () => {
      const first = result.current.open(MINI);
      const second = result.current.open(MINI);
      expect(await second).toBe(false);
      expect(await first).toBe(true);
    });
    expect(pip.requestWindow).toHaveBeenCalledTimes(1);
    expect(result.current.popOutWindow).not.toBeNull();
  });

  it("여는 중에 세션 화면이 사라지면 열린 창을 닫고 알리지 않는다", async () => {
    pip = installFakeDocumentPip();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const openFake = pip.requestWindow.getMockImplementation()!;
    pip.requestWindow.mockImplementationOnce(async (...args: unknown[]) => {
      await gate;
      return openFake(...args);
    });
    const onClosed = vi.fn();
    const { result, unmount } = renderHook(() => usePopOutWindow({ onClosed }));
    let pending!: Promise<boolean>;
    act(() => {
      pending = result.current.open(MINI);
    });
    unmount();
    release();
    expect(await pending).toBe(false);
    expect(pip.last()!.closed).toBe(true);
    expect(onClosed).not.toHaveBeenCalled();
  });

  it("창이 거절되면 열린 것으로 치지 않는다", async () => {
    pip = installFakeDocumentPip();
    pip.requestWindow.mockRejectedValueOnce(new DOMException("no", "NotAllowedError"));
    const { result } = renderHook(() => usePopOutWindow({ onClosed: vi.fn() }));
    await act(async () => {
      expect(await result.current.open(MINI)).toBe(false);
    });
    expect(result.current.popOutWindow).toBeNull();
  });

  it("사용자가 창을 닫으면 user로 한 번만 알리고 띄워 둔 초를 넘긴다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    pip = installFakeDocumentPip();
    const onClosed = vi.fn();
    const { result, unmount } = renderHook(() => usePopOutWindow({ onClosed }));
    await act(async () => {
      await result.current.open(MINI);
    });
    vi.setSystemTime(Date.now() + 90_000);
    act(() => pip!.last()!.close());
    expect(onClosed).toHaveBeenCalledWith("user", 90);
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(result.current.popOutWindow).toBeNull();
    unmount();
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it("앱이 이유를 정해 닫으면 그 이유로 알린다", async () => {
    pip = installFakeDocumentPip();
    const onClosed = vi.fn();
    const { result } = renderHook(() => usePopOutWindow({ onClosed }));
    await act(async () => {
      await result.current.open(MINI);
    });
    act(() => result.current.close("session_end"));
    expect(onClosed).toHaveBeenCalledWith("session_end", 0);
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(result.current.popOutWindow).toBeNull();
  });

  it("닫은 뒤 다시 열고 사용자가 닫으면 이유가 user로 돌아온다", async () => {
    pip = installFakeDocumentPip();
    const onClosed = vi.fn();
    const { result } = renderHook(() => usePopOutWindow({ onClosed }));
    await act(async () => {
      await result.current.open(MINI);
    });
    act(() => result.current.close("session_end"));
    await act(async () => {
      expect(await result.current.open(MINI)).toBe(true);
    });
    act(() => pip!.last()!.close());
    expect(onClosed).toHaveBeenLastCalledWith("user", 0);
    expect(onClosed).toHaveBeenCalledTimes(2);
  });

  it("세션 화면이 사라지면 창을 닫고 session_end로 알린다", async () => {
    pip = installFakeDocumentPip();
    const onClosed = vi.fn();
    const { result, unmount } = renderHook(() => usePopOutWindow({ onClosed }));
    await act(async () => {
      await result.current.open(MINI);
    });
    const win = pip.last()!;
    unmount();
    expect(win.closed).toBe(true);
    expect(onClosed).toHaveBeenCalledWith("session_end", 0);
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it("크기를 바꾸면 지금 크기와의 차이만큼 늘인다", async () => {
    pip = installFakeDocumentPip();
    const { result } = renderHook(() => usePopOutWindow({ onClosed: vi.fn() }));
    await act(async () => {
      await result.current.open(MINI);
    });
    act(() => result.current.resize(EXPANDED));
    expect(pip.last()!.resizeBy).toHaveBeenCalledWith(80, 252);
    act(() => result.current.resize(MINI));
    expect(pip.last()!.resizeBy).toHaveBeenLastCalledWith(-80, -252);
  });
});

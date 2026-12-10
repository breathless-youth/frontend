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

  it("사용자가 창 가장자리를 끌어 크기가 바뀌었으면 실제 안쪽 크기와의 차이로 늘인다", async () => {
    pip = installFakeDocumentPip();
    const { result } = renderHook(() => usePopOutWindow({ onClosed: vi.fn() }));
    await act(async () => {
      await result.current.open(MINI);
    });
    const win = pip.last()!;
    win.innerWidth = 300;
    win.innerHeight = 120;
    act(() => result.current.resize(EXPANDED));
    expect(win.resizeBy).toHaveBeenCalledExactlyOnceWith(20, 220);
  });

  it("크기가 이미 같으면 창 크기를 건드리지 않는다", async () => {
    pip = installFakeDocumentPip();
    const { result } = renderHook(() => usePopOutWindow({ onClosed: vi.fn() }));
    await act(async () => {
      await result.current.open(MINI);
    });
    act(() => result.current.resize(MINI));
    expect(pip.last()!.resizeBy).not.toHaveBeenCalled();
  });

  it("브라우저가 크기 바꾸기를 거절해도 오류를 밖으로 던지지 않는다", async () => {
    pip = installFakeDocumentPip();
    const { result } = renderHook(() => usePopOutWindow({ onClosed: vi.fn() }));
    await act(async () => {
      await result.current.open(MINI);
    });
    pip.last()!.resizeBy.mockImplementation(() => {
      throw new DOMException("no", "NotAllowedError");
    });
    expect(() => result.current.resize(EXPANDED)).not.toThrow();
  });

  it("끌어서 바뀐 창은 창 안을 클릭했을 때 사용자 동작이 살아 있으면 원래 크기로 돌아간다", async () => {
    pip = installFakeDocumentPip();
    const { result } = renderHook(() => usePopOutWindow({ onClosed: vi.fn() }));
    await act(async () => {
      await result.current.open(MINI);
    });
    const win = pip.last()!;
    const userActivation = { isActive: false };
    Object.assign(win, { navigator: { userActivation } });
    win.innerWidth = 300;
    win.innerHeight = 120;

    win.dispatchEvent(new MouseEvent("click"));
    expect(win.resizeBy).not.toHaveBeenCalled();

    userActivation.isActive = true;
    win.dispatchEvent(new MouseEvent("click"));
    expect(win.resizeBy).toHaveBeenCalledExactlyOnceWith(-60, -32);

    win.dispatchEvent(new MouseEvent("click"));
    expect(win.resizeBy).toHaveBeenCalledTimes(1);
  });

  it("창 안의 핀치 확대와 보통 스크롤을 모두 막는다", async () => {
    pip = installFakeDocumentPip();
    const { result } = renderHook(() => usePopOutWindow({ onClosed: vi.fn() }));
    await act(async () => {
      await result.current.open(MINI);
    });
    const win = pip.last()!;
    const pinch = new WheelEvent("wheel", { ctrlKey: true, cancelable: true });
    const scroll = new WheelEvent("wheel", { cancelable: true });
    win.dispatchEvent(pinch);
    win.dispatchEvent(scroll);
    expect(pinch.defaultPrevented).toBe(true);
    expect(scroll.defaultPrevented).toBe(true);
  });

  it("창 안의 확대·축소·원래대로 단축키는 막고 다른 단축키는 그대로 둔다", async () => {
    pip = installFakeDocumentPip();
    const { result } = renderHook(() => usePopOutWindow({ onClosed: vi.fn() }));
    await act(async () => {
      await result.current.open(MINI);
    });
    const win = pip.last()!;
    const press = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent("keydown", { cancelable: true, ...init });
      win.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(press({ key: "=", metaKey: true })).toBe(true);
    expect(press({ key: "+", ctrlKey: true })).toBe(true);
    expect(press({ key: "-", metaKey: true })).toBe(true);
    expect(press({ key: "0", ctrlKey: true })).toBe(true);
    expect(press({ key: "=" })).toBe(false);
    expect(press({ key: "w", metaKey: true })).toBe(false);
  });
});

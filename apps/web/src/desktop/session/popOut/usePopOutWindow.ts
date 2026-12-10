import { useEffect, useLayoutEffect, useRef, useState } from "react";

export interface PopOutSize {
  width: number;
  height: number;
}

export type PopOutCloseReason = "user" | "session_end";

export function isPopOutSupported(): boolean {
  return typeof window !== "undefined" && window.documentPictureInPicture !== undefined;
}

/**
 * 원래 문서의 스타일시트를 새 문서로 복사
 *
 * 다른 출처의 시트는 규칙을 읽을 수 없어 같은 주소를 링크로 건다.
 */
function copyStyleSheets(target: Document) {
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const style = target.createElement("style");
      style.textContent = Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n");
      target.head.append(style);
    } catch {
      if (sheet.href === null) continue;
      const link = target.createElement("link");
      link.rel = "stylesheet";
      link.href = sheet.href;
      target.head.append(link);
    }
  }
}

/**
 * 문서 PiP 창 한 개의 생명주기
 *
 * 창은 사용자가 직접 닫을 수 있어서 닫힘은 창의 pagehide 하나로만 알아챈다.
 * 앱이 닫을 때는 이유를 먼저 적어 두고 닫아, pagehide가 그 이유로 알린다.
 * 세션 화면이 사라지면 창도 닫아 주인 없는 창이 남지 않게 한다.
 */
export function usePopOutWindow({
  onClosed,
}: {
  onClosed: (by: PopOutCloseReason, openSec: number) => void;
}) {
  const [popOutWindow, setPopOutWindow] = useState<Window | null>(null);
  // 크기는 그 크기로 연 창과 함께 들어, 이전 창의 닫힘이 새 창의 크기를 지우지 않게 한다.
  const sizeRef = useRef<{ win: Window; size: PopOutSize } | null>(null);
  const closeReasonRef = useRef<PopOutCloseReason>("user");
  // 닫힘은 창의 이벤트 리스너에서 알리므로 effect 이벤트가 아니라 최신 콜백을 든 ref로 부른다.
  const onClosedRef = useRef(onClosed);
  useLayoutEffect(() => {
    onClosedRef.current = onClosed;
  });
  // 창을 기다리는 사이 화면이 사라지면 그 창을 맡을 정리 effect가 없다.
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // 렌더된 상태는 창을 기다리는 동안 바뀌지 않아 빠른 두 번째 클릭을 막지 못한다.
  const openingRef = useRef(false);

  async function open(size: PopOutSize): Promise<boolean> {
    const api = window.documentPictureInPicture;
    if (api === undefined || popOutWindow !== null || openingRef.current) return false;
    openingRef.current = true;
    let win: Window;
    try {
      win = await api.requestWindow(size);
    } catch {
      // 클릭 없이 부르거나 브라우저가 막으면 거절된다.
      return false;
    } finally {
      openingRef.current = false;
    }
    if (!mountedRef.current) {
      win.close();
      return false;
    }
    copyStyleSheets(win.document);
    const openedAt = Date.now();
    sizeRef.current = { win, size };
    closeReasonRef.current = "user";
    win.addEventListener(
      "pagehide",
      () => {
        // 새 창이 이미 자리를 잡았으면 이전 창의 닫힘이 그 창을 지우지 않게 한다.
        setPopOutWindow((current) => (current === win ? null : current));
        if (sizeRef.current?.win === win) sizeRef.current = null;
        onClosedRef.current(closeReasonRef.current, Math.round((Date.now() - openedAt) / 1000));
      },
      { once: true },
    );
    setPopOutWindow(win);
    return true;
  }

  function close(by: PopOutCloseReason = "user") {
    if (popOutWindow === null) return;
    closeReasonRef.current = by;
    popOutWindow.close();
  }

  // 창은 안쪽 크기로 열었지만 resizeTo는 바깥 크기를 받아 테두리만큼 어긋난다.
  // resizeBy는 바깥 크기에 차이만 더하므로 안쪽 크기의 차이를 그대로 넘긴다.
  function resize(size: PopOutSize) {
    const current = sizeRef.current;
    if (popOutWindow === null || current?.win !== popOutWindow) return;
    popOutWindow.resizeBy(size.width - current.size.width, size.height - current.size.height);
    sizeRef.current = { win: popOutWindow, size };
  }

  useEffect(() => {
    if (popOutWindow === null) return;
    return () => {
      // 사용자가 이미 닫은 창이면 이유를 덮어쓰거나 다시 닫지 않는다.
      if (popOutWindow.closed) return;
      closeReasonRef.current = "session_end";
      popOutWindow.close();
    };
  }, [popOutWindow]);

  return { supported: isPopOutSupported(), popOutWindow, open, close, resize };
}

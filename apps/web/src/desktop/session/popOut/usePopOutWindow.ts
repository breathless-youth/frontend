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

// Cmd·Ctrl과 함께 누르면 Chrome이 확대, 축소, 원래 크기로 되돌리는 키다.
const ZOOM_KEYS = new Set(["=", "+", "-", "0"]);

/**
 * 창의 안쪽 크기 맞추기
 *
 * 창은 안쪽 크기로 열었지만 resizeTo는 바깥 크기를 받아 테두리만큼 어긋난다.
 * resizeBy는 바깥 크기에 차이만 더하므로 안쪽 크기의 차이를 그대로 넘긴다.
 * 차이는 기억해 둔 크기가 아니라 지금 안쪽 크기로 재야 사용자가 끌어 바꾼 창도 맞는다.
 * 사용자 동작 없이 부르면 브라우저가 거절하는데, 그 오류가 클릭 처리를 깨지 않게 삼킨다.
 */
function resizeInner(win: Window, size: PopOutSize) {
  const dx = size.width - win.innerWidth;
  const dy = size.height - win.innerHeight;
  if (dx === 0 && dy === 0) return;
  try {
    win.resizeBy(dx, dy);
  } catch {
    // 거절되면 크기를 그대로 두고 다음 클릭에 다시 맞춘다.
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
  // 사용자가 가장자리를 끌어 바꾼 창을 되돌릴 기준이라 마지막으로 맞춘 크기를 들고 있는다.
  const targetSizeRef = useRef<PopOutSize | null>(null);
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
    targetSizeRef.current = size;
    closeReasonRef.current = "user";
    // 사용자가 창 가장자리를 끄는 것은 막을 수 없고, 끈 뒤에는 사용자 동작이 없어 바로 되돌릴 수도 없다.
    // 그래서 다음에 창 안을 클릭해 사용자 동작이 생길 때 원래 크기로 돌린다.
    // pointerdown에서 돌리면 그 사용자 동작을 먼저 써 버려 펼치기 버튼이 창을 키우지 못한다.
    // 버블 단계의 click은 portal에 붙은 React 핸들러 뒤에 돌아서, 버튼이 이미 맞춘 크기면 차이가 없어 아무것도 하지 않는다.
    // 리스너는 창이 닫히면 창과 함께 사라진다.
    win.addEventListener("click", () => {
      const target = targetSizeRef.current;
      if (target !== null && win.navigator.userActivation.isActive) resizeInner(win, target);
    });
    // 창 내용이 고정 크기라 확대하면 잘리므로 창 안의 핀치와 확대 단축키를 막는다.
    // 스크롤하면 창 밖으로 넘친 내용 쪽으로 화면이 밀리므로 보통 스크롤도 함께 막는다.
    // Chrome 메뉴의 확대와 원래 탭에서 바꾼 사이트 확대 비율은 페이지가 막을 수 없다.
    win.addEventListener("wheel", (event) => event.preventDefault(), { passive: false });
    win.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && ZOOM_KEYS.has(event.key)) event.preventDefault();
    });
    win.addEventListener(
      "pagehide",
      () => {
        // 새 창이 이미 자리를 잡았으면 이전 창의 닫힘이 그 창을 지우지 않게 한다.
        setPopOutWindow((current) => (current === win ? null : current));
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

  function resize(size: PopOutSize) {
    if (popOutWindow === null) return;
    targetSizeRef.current = size;
    resizeInner(popOutWindow, size);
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

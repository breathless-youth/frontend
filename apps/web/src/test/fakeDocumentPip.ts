import { vi, type Mock } from "vitest";

export interface FakePipWindow extends EventTarget {
  document: Document;
  close: () => void;
  resizeBy: Mock;
  innerWidth: number;
  innerHeight: number;
  closed: boolean;
}

export interface FakeDocumentPip {
  requestWindow: Mock;
  /** 마지막으로 연 가짜 창 */
  last: () => FakePipWindow | null;
  uninstall: () => void;
}

/**
 * 테스트용 문서 PiP
 *
 * jsdom에는 문서 PiP가 없어서 새 HTML 문서를 가진 가짜 창을 돌려준다.
 * 문서는 iframe에서 가져와 window가 붙어 있어서 그 안에서도 Testing Library 질의와 fireEvent가 그대로 돈다.
 * 실제 브라우저처럼 창을 닫으면 pagehide가 한 번 난다.
 * 안쪽 크기는 요청한 크기로 시작하고 resizeBy만큼 바뀌어서 사용자가 끌어 바꾼 크기도 흉내 낼 수 있다.
 * 닫은 뒤에도 React가 portal을 걷어 낼 문서가 남아 있어야 해서 iframe은 uninstall에서만 치운다.
 */
export function installFakeDocumentPip(): FakeDocumentPip {
  let last: FakePipWindow | null = null;
  const frames = new Set<HTMLIFrameElement>();
  const requestWindow = vi.fn(async ({ width, height }: { width: number; height: number }) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    frames.add(frame);
    const win = Object.assign(new EventTarget(), {
      document: frame.contentDocument!,
      closed: false,
      innerWidth: width,
      innerHeight: height,
      resizeBy: vi.fn((dx: number, dy: number) => {
        win.innerWidth += dx;
        win.innerHeight += dy;
      }),
      close() {
        if (win.closed) return;
        win.closed = true;
        win.dispatchEvent(new Event("pagehide"));
      },
    });
    last = win;
    return win as unknown as Window;
  });
  Object.defineProperty(window, "documentPictureInPicture", {
    value: { window: null, requestWindow },
    configurable: true,
  });
  return {
    requestWindow,
    last: () => last,
    uninstall: () => {
      for (const frame of frames) frame.remove();
      frames.clear();
      Reflect.deleteProperty(window, "documentPictureInPicture");
    },
  };
}

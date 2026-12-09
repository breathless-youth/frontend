import { useState } from "react";

export type PcFlyoutKind = "space" | "ambient";

/**
 * 홈이 들고 세션에 넘기는 레일 도구 상태
 *
 * 공부를 시작하는 순간 도구를 그리는 쪽이 홈에서 세션으로 바뀌어도 열어 둔 창이 닫히지 않게 열림 상태를 홈이 든다.
 */
export interface PcToolsHost {
  /** 레일 안 도구 자리. 도구를 그리는 쪽이 이 자리로 포털을 보낸다. */
  slot: HTMLElement | null;
  /** 열린 플라이아웃. 공간과 배경음 창은 하나만 열린다. */
  flyout: PcFlyoutKind | null;
  onFlyoutOpenChange: (kind: PcFlyoutKind, open: boolean) => void;
  /** 타이머 패널을 보이는지. 닫아도 타이머는 계속 돈다. */
  timerOpen: boolean;
  onTimerOpenChange: (open: boolean) => void;
}

/** 레일 도구의 열림 상태 */
export function usePcToolsHost(slot: HTMLElement | null): PcToolsHost {
  const [flyout, setFlyout] = useState<PcFlyoutKind | null>(null);
  const [timerOpen, setTimerOpen] = useState(false);
  return {
    slot,
    flyout,
    // 다른 창을 열 때 앞 창의 닫힘 알림이 늦게 와도 새로 연 창을 닫지 않는다.
    onFlyoutOpenChange: (kind, open) =>
      setFlyout((current) => (open ? kind : current === kind ? null : current)),
    timerOpen,
    onTimerOpenChange: setTimerOpen,
  };
}

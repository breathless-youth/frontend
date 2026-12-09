import { Minus, Pause, Play, Plus, X } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { formatPomodoroRemaining } from "@/features/multi-timer/multiTimerFormat";
import type { ModeState } from "@/features/multi-timer/multiTimerMachine";
import type { MultiTimerControls } from "@/features/multi-timer/useMultiTimer";
import { TimerSetupBody } from "@/features/study-session/components/SessionTimerSheet";
import { cn } from "@/lib/utils";

import { PANEL_HEADER_ICON_BUTTON_CLASS } from "../home/panelHeaderButtonClass";
import { PC_FLYOUT_SURFACE } from "../home/PcFlyout";
import { markStudyPanelEvent } from "../home/studyPanelEvents";
import { type StudyPanelState, useStudyPanel } from "../home/useStudyPanel";

const TIMER_PANEL_KEY = "focusmakers.pc.timerPanel";
// 공부시간 패널 왼쪽에 24px 띄워 처음 열 때 두 패널이 겹치지 않게 둔다.
const DEFAULT_TIMER_PANEL: StudyPanelState = { right: 448, top: 24, minimized: false };

/**
 * 끌어서 움직이는 타이머·스톱워치 패널
 *
 * 공부시간 패널과 같은 끌기 훅을 저장 키와 처음 자리만 바꿔 쓴다.
 * 아무것도 돌지 않는 타이머는 폰 시트와 같은 시간 고르기 본문을 그리고, 시작하면 그 자리에서 도는 모습으로 바뀐다.
 * 그 밖에는 폰 칩과 같은 남은 시간·흐른 시간 오른쪽에 시작·멈춤·계속을 맡는 둥근 버튼 하나를 그린다.
 * 접으면 머리줄만 남고 그 줄에 시간이 보이며, 타이머·스톱워치는 계속 돈다.
 * X는 타이머·스톱워치를 끄고 패널을 닫는다.
 * 패널에서 시작한 누름과 포커스를 표시해, 타이머를 다루는 동안 열린 플라이아웃이 닫히지 않는다.
 * 시간 고르기 본문이 읽는 세션 변수를 PC 창과 같은 앱 테마 변수로 채운다.
 */
export function PcTimerPanel({
  timer,
  mode,
  layer,
  onActivate,
  onClose,
}: {
  timer: MultiTimerControls;
  /** timer.mode를 null이 아닌 값으로 좁혀 넘긴다. */
  mode: ModeState;
  /** 겹친 창 사이의 층 */
  layer: number;
  /** 누르거나 포커스가 들어오면 부른다. */
  onActivate: () => void;
  /** X나 취소를 누르면 부른다. 타이머·스톱워치를 끄고 패널을 숨기는 일은 부르는 쪽이 한다. */
  onClose: () => void;
}) {
  const { t } = useTranslation(["desktop", "study-session"]);
  const titleId = useId();
  const bodyId = useId();
  const { ref, right, top, minimized, toggleMinimized, handleProps } = useStudyPanel({
    storageKey: TIMER_PANEL_KEY,
    initial: DEFAULT_TIMER_PANEL,
  });
  const stopwatch = mode.kind === "stopwatch";
  const choosing = !stopwatch && mode.status === "setup";
  const running = mode.status === "running" && !timer.held;
  // 남은 시간 표기는 초를 올리므로 스톱워치는 지난 초까지만 세도록 먼저 내린다.
  const time = formatPomodoroRemaining(
    stopwatch ? Math.floor(timer.remainingMs / 1000) * 1000 : timer.remainingMs,
  );
  return (
    <section
      ref={ref}
      aria-labelledby={titleId}
      onPointerDownCapture={(event) => {
        markStudyPanelEvent(event.nativeEvent);
        onActivate();
      }}
      onFocusCapture={(event) => {
        markStudyPanelEvent(event.nativeEvent);
        onActivate();
      }}
      style={{ ...PC_FLYOUT_SURFACE, right, top, zIndex: layer }}
      className="absolute z-10 flex max-h-[calc(100%-2rem)] w-100 flex-col rounded-xl bg-muted text-foreground shadow-sb-card"
    >
      <div
        role="group"
        tabIndex={0}
        aria-label={t("session.timerPanel.move")}
        {...handleProps}
        className="flex min-h-11 shrink-0 cursor-grab touch-none items-center gap-2.5 rounded-xl py-2.5 pr-2.5 pl-5 select-none focus-visible:ring-2 focus-visible:ring-(--state-focus) focus-visible:outline-none active:cursor-grabbing"
      >
        <h2 id={titleId} className="text-[15px] leading-5 font-bold">
          {t(stopwatch ? "study-session:timerChip.stopwatch" : "study-session:timerChip.timer")}
        </h2>
        {minimized && !choosing && (
          <p className="text-[15px] leading-5 font-extrabold tabular-nums">{time}</p>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            aria-expanded={!minimized}
            aria-controls={bodyId}
            aria-label={t(minimized ? "session.timerPanel.expand" : "session.timerPanel.minimize")}
            onClick={toggleMinimized}
            className={PANEL_HEADER_ICON_BUTTON_CLASS}
          >
            {minimized ? (
              <Plus aria-hidden="true" className="size-5" />
            ) : (
              <Minus aria-hidden="true" className="size-5" />
            )}
          </button>
          <button
            type="button"
            aria-label={t("session.timerPanel.close")}
            onClick={onClose}
            className={PANEL_HEADER_ICON_BUTTON_CLASS}
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>
      </div>
      <div
        id={bodyId}
        hidden={minimized}
        className="flex min-h-0 flex-col gap-4 overflow-y-auto px-5 pb-5"
      >
        {choosing ? (
          // 시작하면 같은 패널이 도는 모습으로 바뀌어 따로 할 일이 없다.
          <TimerSetupBody timer={timer} onStart={() => {}} onCancel={onClose} />
        ) : (
          <div className="flex items-center justify-evenly pt-2">
            <div className="flex flex-col items-center gap-1">
              {/* 1초마다 읽히지 않도록 aria-live는 걸지 않는다. */}
              <p
                role="timer"
                aria-label={t(
                  stopwatch
                    ? "study-session:timerChip.elapsed"
                    : "study-session:timerChip.remaining",
                )}
                className="text-5xl leading-14 font-bold tabular-nums"
              >
                {time}
              </p>
              {!stopwatch && (
                <p className="text-sm leading-5 text-muted-foreground tabular-nums">
                  {t("study-session:timerChip.total", {
                    total: formatPomodoroRemaining(mode.settings.timerSec * 1000),
                  })}
                </p>
              )}
            </div>
            <Button
              type="button"
              size="icon"
              // 공부시간 패널 일시정지 버튼과 같은 색을 써서 두 멈춤 버튼이 같아 보이게 한다.
              variant={running ? "secondary" : mode.status === "setup" ? "default" : "raised"}
              aria-label={t(
                running
                  ? "study-session:timerChip.pause"
                  : mode.status === "setup"
                    ? "study-session:timerChip.start"
                    : "study-session:timerChip.resume",
              )}
              onClick={() => timer.pressPrimary()}
              className={cn(
                "shrink-0 focus-visible:ring-2 focus-visible:ring-(--state-focus) focus-visible:outline-none",
                running && "border border-border",
              )}
            >
              {running ? (
                <Pause aria-hidden="true" fill="currentColor" strokeWidth={0} className="size-6" />
              ) : (
                <Play aria-hidden="true" fill="currentColor" strokeWidth={0} className="size-6" />
              )}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

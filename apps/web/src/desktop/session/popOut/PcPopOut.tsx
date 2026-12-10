import { Maximize, Minimize, Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { formatElapsed } from "@/features/study-session/formatDuration";
import { SessionMascot } from "@/features/study-session/mascot/SessionMascot";
import { popOutMascotCell } from "@/features/study-session/mascot/mascotExpression";
import { sessionSurfaceStyle } from "@/features/study-session/sessionTheme";
import {
  isFocusRunning,
  isStudyRunning,
  type SessionState,
} from "@/features/study-session/sessionState";
import { cn } from "@/lib/utils";

import type { PopOutSize } from "./usePopOutWindow";

export const POP_OUT_SIZE = {
  mini: { width: 240, height: 88 },
  expanded: { width: 320, height: 340 },
} as const satisfies Record<string, PopOutSize>;

/**
 * 꺼낸 창의 큰 숫자
 *
 * 휴대폰 세션 화면처럼 카메라가 있으면 순공을, 없으면 공부시간을 보인다.
 */
// eslint-disable-next-line react-refresh/only-export-components -- 창이 보일 숫자 규칙을 그 창과 한 파일에 둔다
export function popOutClock({
  cameraOn,
  state,
  focusSec,
  studySec,
}: {
  cameraOn: boolean;
  state: SessionState;
  focusSec: number;
  studySec: number;
}): { seconds: number; stopped: boolean } {
  return cameraOn
    ? { seconds: focusSec, stopped: !isFocusRunning(state) }
    : { seconds: studySec, stopped: !isStudyRunning(state) };
}

export interface PcPopOutProps {
  state: SessionState;
  seconds: number;
  stopped: boolean;
  subjectName: string | null;
  onTogglePause: () => void;
  /** 꺼낸 창 객체는 부른 쪽 훅이 들고 있어서 창 크기는 부른 쪽이 바꾼다. */
  onExpandedChange: (expanded: boolean) => void;
}

// 시트의 실루엣 칸이 이미 회색이라 일시정지에 회색 필터를 따로 걸지 않는다.
// 기본 크기의 regular·short-side-lg 변형까지 덮어써서 창 크기와 상관없이 크기를 고정한다.
const MINI_MASCOT =
  "static shrink-0 translate-y-0 [--mascot-box:3.5rem] regular:[--mascot-box:3.5rem] short-side-lg:[--mascot-box:3.5rem]";
const EXPANDED_MASCOT =
  "static shrink-0 translate-y-0 [--mascot-box:5.5rem] regular:[--mascot-box:5.5rem] short-side-lg:[--mascot-box:5.5rem]";
const FOCUS_RING =
  "focus-visible:ring-2 focus-visible:ring-(--state-focus) focus-visible:outline-none";

/**
 * 꺼낸 공부 상태 창
 *
 * 다른 창을 쓰는 동안 곁눈으로 보는 창이라 미니 모드는 마스코트와 숫자와 상태 문구만 둔다.
 * 일시정지는 펼친 모드에만 둬서 작은 창을 잘못 눌러 멈추는 일이 없게 한다.
 * 종료는 결과가 원래 탭에 뜨므로 이 창에 두지 않는다.
 * 세션 화면이 다크만 쓰므로 이 창도 늘 다크로 그린다.
 */
export function PcPopOut({
  state,
  seconds,
  stopped,
  subjectName,
  onTogglePause,
  onExpandedChange,
}: PcPopOutProps) {
  const { t } = useTranslation("desktop");
  const [expanded, setExpanded] = useState(false);
  // 펼치기·접기 버튼은 모드가 바뀌면 사라지므로 키보드 사용자가 포커스를 잃지 않게 반대쪽 버튼으로 옮긴다.
  // 두 버튼은 한 번에 하나만 그려져서 ref 하나를 같이 쓴다.
  const toggleButtonRef = useRef<HTMLButtonElement>(null);
  // 처음 그릴 때와 숫자만 바뀐 렌더에서는 옮기지 않도록 누른 직후 한 번만 옮긴다.
  const focusPendingRef = useRef(false);
  const paused = state.kind === "PAUSE";
  const status = paused ? "pause" : state.kind === "DISTRACTION" ? "distract" : "focus";

  const toggleExpanded = (next: boolean) => {
    focusPendingRef.current = true;
    setExpanded(next);
    onExpandedChange(next);
  };
  useEffect(() => {
    if (!focusPendingRef.current) return;
    focusPendingRef.current = false;
    toggleButtonRef.current?.focus();
  }, [expanded]);

  const clock = (
    <p
      className={cn(
        "font-bold tabular-nums",
        expanded ? "text-5xl leading-14" : "text-2xl leading-8",
        stopped ? "text-text-tertiary" : "text-white",
      )}
    >
      {formatElapsed(seconds)}
    </p>
  );
  const statusText = (
    <p
      role="status"
      aria-live="polite"
      className={cn("text-sm leading-5", stopped ? "text-text-tertiary" : "text-white/60")}
    >
      {t(`session.popOut.${status}`)}
    </p>
  );

  return (
    <div
      style={sessionSurfaceStyle}
      className="theme-dark group relative flex h-dvh w-screen overflow-hidden bg-background text-foreground select-none"
    >
      {expanded ? (
        <div className="flex flex-1 flex-col items-center px-5 pt-6 pb-5">
          <SessionMascot state={state} cellFor={popOutMascotCell} className={EXPANDED_MASCOT} />
          <div className="mt-3 flex flex-col items-center gap-1.5">
            {clock}
            <div className="flex items-center gap-2">
              {subjectName !== null && (
                <span className="max-w-40 truncate rounded-full bg-bg-layer-2 px-2.5 py-0.5 text-xs leading-4.5 font-semibold">
                  {subjectName}
                </span>
              )}
              {statusText}
            </div>
          </div>
          <div className="mt-auto flex w-full gap-2">
            <Button
              // 계속하기는 회색 일시정지와 헷갈리지 않게 공부시간 패널과 같은 파란 테두리 버튼으로 바꾼다.
              variant={paused ? "raised" : "secondary"}
              onClick={onTogglePause}
              className={cn(
                "h-auto min-h-11 flex-1 gap-1.5 rounded-full py-3 text-base leading-6 font-bold",
                !paused && "border border-border",
                FOCUS_RING,
              )}
            >
              {paused ? (
                <Play aria-hidden="true" fill="currentColor" strokeWidth={0} className="size-4" />
              ) : (
                <Pause aria-hidden="true" fill="currentColor" strokeWidth={0} className="size-4" />
              )}
              {t(paused ? "session.resume" : "session.pause")}
            </Button>
            <Button
              ref={toggleButtonRef}
              variant="secondary"
              aria-label={t("session.popOut.collapse")}
              onClick={() => toggleExpanded(false)}
              className={cn("size-11 shrink-0 rounded-full border border-border p-0", FOCUS_RING)}
            >
              <Minimize aria-hidden="true" className="size-4" />
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 items-center gap-3 px-4">
          <SessionMascot state={state} cellFor={popOutMascotCell} className={MINI_MASCOT} />
          <div className="flex min-w-0 flex-col">
            {clock}
            {statusText}
          </div>
          {/* 미니 창은 숫자를 크게 두려고 펼치기를 숨겨 두고 마우스를 올리거나 포커스가 들어올 때만 숫자 위에 띄운다. */}
          <Button
            ref={toggleButtonRef}
            onClick={() => toggleExpanded(true)}
            className={cn(
              "absolute inset-y-0 right-4 left-21 my-auto h-11 gap-1.5 rounded-full font-bold opacity-0 group-hover:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none",
              FOCUS_RING,
            )}
          >
            <Maximize aria-hidden="true" className="size-4" />
            {t("session.popOut.expand")}
          </Button>
        </div>
      )}
    </div>
  );
}

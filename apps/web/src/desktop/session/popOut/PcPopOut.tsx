import { Maximize, Minimize, Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import type { CameraFacing } from "@/features/study-session/adapters/cameraAdapter";
import { CameraPreviewSurface } from "@/features/study-session/components/CameraPreviewSurface";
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

// 펼친 높이는 폭 320을 채운 4:3 영상 240에 위아래 여백 16씩과 시간과 문구 52를 더한 값이다.
// 카메라가 꺼지면 마스코트까지 한 줄에 들어가서 양옆 여백 20씩, 마스코트 56, 간격 12씩, 시간 120, 버튼 48 두 개와 사이 8을 더해 폭이 344가 된다.
// 그 줄의 높이는 마스코트 56에 위아래 여백 20씩을 더한 96이다.
export const POP_OUT_SIZE = {
  mini: { width: 240, height: 88 },
  expanded: { width: 320, height: 324 },
  expandedNoCamera: { width: 344, height: 96 },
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
  /** 일시정지에는 카메라가 멈춰 스트림이 없어도 창 크기는 카메라 여부를 따르므로 펼친 배치도 이 값을 따른다. */
  cameraOn: boolean;
  /** 원래 탭이 측정에 쓰는 스트림을 보여 주기만 하고, 측정용 영상 요소는 넘기지 않는다. */
  stream: MediaStream | null;
  facing: CameraFacing;
  onTogglePause: () => void;
  /** 꺼낸 창 객체는 부른 쪽 훅이 들고 있어서 창 크기는 부른 쪽이 바꾼다. */
  onExpandedChange: (expanded: boolean) => void;
}

// 시트의 실루엣 칸이 이미 회색이라 일시정지에 회색 필터를 따로 걸지 않는다.
// 기본 크기의 regular·short-side-lg 변형까지 덮어써서 창 크기와 상관없이 크기를 고정한다.
const MINI_MASCOT =
  "static shrink-0 translate-y-0 [--mascot-box:3.5rem] regular:[--mascot-box:3.5rem] short-side-lg:[--mascot-box:3.5rem]";
const FOCUS_RING =
  "focus-visible:ring-2 focus-visible:ring-(--state-focus) focus-visible:outline-none";

/**
 * 꺼낸 공부 상태 창
 *
 * 다른 창을 쓰는 동안 곁눈으로 보는 창이라 미니 모드는 마스코트와 숫자와 상태 문구만 둔다.
 * 일시정지는 펼친 모드에만 둬서 작은 창을 잘못 눌러 멈추는 일이 없게 한다.
 * 펼친 모드는 카메라 영상을 위에 둬서 자동 멈춤이 왜 걸렸는지 사용자가 바로 볼 수 있게 한다.
 * 마스코트를 영상 위에 얹으면 아래 줄이 비어서 일시정지와 접기를 시간 옆에 함께 둘 수 있다.
 * 종료는 결과가 원래 탭에 뜨므로 이 창에 두지 않는다.
 * 세션 화면이 다크만 쓰므로 이 창도 늘 다크로 그린다.
 * 사용자가 창 가장자리를 끌어 늘이는 것은 막을 수 없어서 내용은 고정 크기로 왼쪽 위에 두고 남는 자리는 배경만 채운다.
 */
export function PcPopOut({
  state,
  seconds,
  stopped,
  cameraOn,
  stream,
  facing,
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
  const videoRef = useRef<HTMLVideoElement>(null);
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
        "text-2xl leading-8 font-bold tabular-nums",
        stopped ? "text-text-tertiary" : "text-white",
      )}
    >
      {formatElapsed(seconds)}
    </p>
  );
  const mascot = <SessionMascot state={state} cellFor={popOutMascotCell} className={MINI_MASCOT} />;
  const statusText = (
    <div className="flex min-w-0 flex-col">
      {clock}
      <p
        role="status"
        aria-live="polite"
        className={cn(
          "truncate text-sm leading-5",
          stopped ? "text-text-tertiary" : "text-white/60",
        )}
      >
        {t(`session.popOut.${status}`)}
      </p>
    </div>
  );

  return (
    <div
      style={sessionSurfaceStyle}
      className="theme-dark group h-dvh w-screen overflow-hidden bg-background text-foreground select-none"
    >
      {expanded ? (
        <div className={cameraOn ? "w-80" : "w-86"}>
          {cameraOn && (
            // 영상은 창 가장자리까지 붙여 작은 창에서도 최대한 크게 보이게 한다.
            <div className="relative">
              {stream !== null ? (
                <CameraPreviewSurface
                  stream={stream}
                  facing={facing}
                  videoRef={videoRef}
                  className="relative aspect-4/3 w-full"
                />
              ) : (
                // 스트림이 오기 전이나 일시정지로 카메라가 멈춘 동안에도 창 크기에 맞게 영상 자리를 비워 둔다.
                <div className="aspect-4/3 w-full bg-(--session-camera-base)" />
              )}
              <SessionMascot
                state={state}
                cellFor={popOutMascotCell}
                // 카메라 배경이 밝으면 마스코트가 묻혀서 그림자로 윤곽을 띄운다.
                className={cn(MINI_MASCOT, "absolute top-auto bottom-1.5 left-1.5 drop-shadow-lg")}
              />
            </div>
          )}
          <div className={cn("flex items-center gap-3 px-5", cameraOn ? "py-4" : "py-5")}>
            {!cameraOn && mascot}
            {statusText}
            <div className="ml-auto flex shrink-0 gap-2">
              <Button
                // 계속하기는 회색 일시정지와 헷갈리지 않게 공부시간 패널과 같은 파란 테두리 버튼으로 바꾼다.
                variant={paused ? "raised" : "secondary"}
                aria-label={t(paused ? "session.resume" : "session.pause")}
                onClick={onTogglePause}
                className={cn(
                  "size-12 shrink-0 rounded-full p-0",
                  !paused && "border border-border",
                  FOCUS_RING,
                )}
              >
                {paused ? (
                  <Play aria-hidden="true" fill="currentColor" strokeWidth={0} className="size-4" />
                ) : (
                  <Pause
                    aria-hidden="true"
                    fill="currentColor"
                    strokeWidth={0}
                    className="size-4"
                  />
                )}
              </Button>
              <Button
                ref={toggleButtonRef}
                variant="secondary"
                aria-label={t("session.popOut.collapse")}
                onClick={() => toggleExpanded(false)}
                className={cn("size-12 shrink-0 rounded-full border border-border p-0", FOCUS_RING)}
              >
                <Minimize aria-hidden="true" className="size-4" />
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="relative flex h-22 w-60 items-center gap-3 px-4">
          {mascot}
          {/* 둥근 펼치기 버튼이 숫자를 다 덮지 못해 버튼이 떠 있는 동안에는 글자를 감춘다. */}
          <div className="min-w-0 transition-opacity group-hover:opacity-0 group-has-[:focus-visible]:opacity-0 motion-reduce:transition-none">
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

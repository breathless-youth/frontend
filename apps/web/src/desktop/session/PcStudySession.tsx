import { CircleHelp, PictureInPicture2 } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import type { StudySessionResponse } from "@focusmakers/types";

import { Button } from "@/components/ui/button";

import { useAmbientSound } from "@/features/ambient-sound/useAmbientSound";
import { HomeBandBlock } from "@/features/home-v3/HomeV3Content";
import { HomeStudyCard } from "@/features/home-v3/HomeStudyCard";
import { HomeSubjectSelect } from "@/features/home-v3/HomeSubjectSelect";
import type { StudyTone } from "@/features/home-v3/studyTone";
import type { HomeV3ContentProps } from "@/features/home-v3/homeV3ContentTypes";
import { useMultiTimer } from "@/features/multi-timer/useMultiTimer";
import type { CameraAdapter } from "@/features/study-session/adapters/cameraAdapter";
import { AutoEndNotice } from "@/features/study-session/components/AutoEndNotice";
import { NoFocusEndNotice } from "@/features/study-session/components/NoFocusEndNotice";
import { SessionResumeDialog } from "@/features/study-session/components/SessionResumeDialog";
import { SessionConfirmDialog } from "@/features/study-session/components/SessionConfirmDialog";
import { DESKTOP_DETECTION_PARAMS } from "@/features/study-session/detection";
import { sessionCountdownSeconds } from "@/features/study-session/sessionCountdown";
import type { CameraView } from "@/features/study-session/displayUsage";
import { exitConfirmDescription } from "@/features/study-session/formatDuration";
import type { RestoredSession } from "@/features/study-session/restoreActiveSession";
import { markSessionGuideSeen, sessionGuideState } from "@/features/study-session/sessionGuide";
import { type DistractionTrigger, MANUAL_END_REASON } from "@/features/study-session/sessionState";
import { sessionSurfaceStyle } from "@/features/study-session/sessionTheme";
import { useSessionCountdown } from "@/features/study-session/useSessionCountdown";
import { useSessionGate } from "@/features/study-session/useSessionGate";
import {
  autoEndNoticeVisible,
  useSoloSessionEngine,
} from "@/features/study-session/useSoloSessionEngine";
import { spaceTrack, useTimerBackground } from "@/features/timer-background/timerBackground";
import {
  trackCameraPipExpanded,
  trackCameraPipShrunk,
  trackSessionNoticeConfirmed,
  trackSessionPopOutClosed,
  trackSessionPopOutOpened,
  trackStudySessionExitCancelled,
  trackStudySessionExitRequested,
} from "@/lib/amplitude";
import { useBackDismiss } from "@/lib/backDismiss";
import { haptic } from "@/lib/haptics";
import { queryClient } from "@/lib/queryClient";
import { statsKeys } from "@/lib/statsQueries";
import { showToast } from "@/lib/toast";

import {
  PANEL_HEADER_ICON_BUTTON_CLASS,
  PANEL_HEADER_TEXT_BUTTON_CLASS,
} from "../home/panelHeaderButtonClass";
import { PcRailTools } from "../home/PcRailTools";
import type { PcToolsHost } from "../home/pcToolsHost";
import { PcStudyPanel } from "../home/PcStudyPanel";
import { addSessionToToday } from "./liveStats";
import { PcCameraWindow } from "./PcCameraWindow";
import { PcSessionControls } from "./PcSessionControls";
import { PcSessionEndDialog } from "./PcSessionEndDialog";
import { PcSessionGuide } from "./PcSessionGuide";
import { PcTimerPanel } from "./PcTimerPanel";
import { PcPopOut, POP_OUT_SIZE, popOutClock } from "./popOut/PcPopOut";
import { usePopOutWindow } from "./popOut/usePopOutWindow";
import { clearPcSessionMarker, writePcSessionMarker } from "./pcSessionMarker";
import type { PcSessionRequest } from "./usePcSession";

// 휴대폰 안내 부품은 화면 전체를 덮는 자리라, 창 안에서는 그 자리와 안전 영역 여백을 걷어 낸다.
const NOTICE_IN_DIALOG = "relative inset-auto overflow-visible bg-transparent px-0 pt-0 pb-0";

/** 월페이퍼 감독관이 볼 세션 상태. 비집중이 아니면 trigger가 null이다. */
export interface PcWatchState {
  trigger: DistractionTrigger | null;
  studying: boolean;
}

interface PcStudySessionProps {
  request: PcSessionRequest;
  content: HomeV3ContentProps;
  /** 가이드와 종료 안내 창이 놓일 홈 상자 */
  box: HTMLElement | null;
  /** 세션을 만들기 전까지 대신 보일 홈 패널 */
  pending: ReactNode;
  /** 세션을 닫고 홈 상태로 돌아간다. */
  onEnd: () => void;
  /** 저장이 끝난 세션을 홈으로 올린다. */
  onResult: (sessions: StudySessionResponse[], startedAtMs: number) => void;
  /** 감시 상태가 바뀔 때와 세션이 닫힐 때(null) 부른다. */
  onWatchChange: (state: PcWatchState | null) => void;
  /** 레일 도구 자리와 열림 상태. 홈이 든다. */
  tools: PcToolsHost;
}

/**
 * PC 홈 위 공부 세션
 *
 * 휴대폰 세션 화면과 같은 게이트를 지난 뒤에 세션을 만들어, 서버 진행 기록을 받기 전에 0분부터 시작하지 않는다.
 * 그 사이에는 홈 패널을 그대로 보여 시작 버튼이 눌린 모양으로 남는다.
 * 과목은 홈 목록에서 고른 값이라 다시 확인하지 않는다.
 * 가이드와 종료 안내 창이 상자를 기준으로 놓여 상자가 그려진 뒤에 세션을 만든다.
 * 꺼진 자율 모드 기록은 휴대폰 세션 화면과 같은 확인 창을 상자 안에 띄우고, 끝내기를 고르면 경로를 바꾸지 않고 홈 상태로 돌아온다.
 */
export function PcStudySession({
  request,
  content,
  box,
  pending,
  onEnd,
  onResult,
  onWatchChange,
  tools,
}: PcStudySessionProps) {
  const gate = useSessionGate(request.subjectId, true);
  const endResumable = async () => {
    await gate.endResumable();
    clearPcSessionMarker();
    // 나간 시점으로 확정한 기록이 오늘 집계에 들어간다.
    void queryClient.invalidateQueries({ queryKey: statsKeys.all });
    onEnd();
  };
  // 새로고침 뒤 이어 가려던 세션이 이미 확정돼 서버에 없으면 표시를 지우고 홈으로 둔다.
  // 조회가 실패했으면 기록이 남아 있을 수 있어 표시를 남긴 채 홈으로 두고, 다음 새로고침이 다시 이어 간다.
  const nothingToResume = request.resume && gate.ready && gate.restored === null;
  const restoreFailed = gate.restoreFailed;
  useEffect(() => {
    if (!nothingToResume) return;
    if (!restoreFailed) clearPcSessionMarker();
    onEnd();
  }, [nothingToResume, restoreFailed, onEnd]);
  if (!gate.ready || nothingToResume || box === null) return pending;
  if (gate.askAwayMin !== null) {
    return (
      <>
        {pending}
        <SessionResumeDialog
          awayMin={gate.askAwayMin}
          place="room"
          container={box}
          onResume={async () => {
            // 창을 연 채 2시간이 지나면 서버가 확정해서 이어받을 기록이 없어 끝내기와 같게 처리한다.
            if (!gate.acceptResume()) await endResumable();
          }}
          onEnd={endResumable}
        />
      </>
    );
  }
  // 사용자가 바뀌면 앞 사용자의 세션을 이어받지 않게 통째로 새로 만든다.
  return (
    <PcSessionScreen
      key={gate.userId}
      userId={gate.userId}
      restored={gate.restored}
      resumeAway={gate.resumeAway}
      initialSubjectId={gate.initialSubjectId}
      camera={request.camera}
      content={content}
      box={box}
      onEnd={onEnd}
      onResult={onResult}
      onWatchChange={onWatchChange}
      tools={tools}
    />
  );
}

interface PcSessionScreenProps {
  userId: number | null;
  restored: RestoredSession | null;
  resumeAway: boolean;
  initialSubjectId: number | undefined;
  camera: CameraAdapter | undefined;
  content: HomeV3ContentProps;
  box: HTMLElement;
  onEnd: () => void;
  onResult: (sessions: StudySessionResponse[], startedAtMs: number) => void;
  onWatchChange: (state: PcWatchState | null) => void;
  tools: PcToolsHost;
}

/**
 * PC 공부 중 화면
 *
 * 마운트하면 세션이 시작되고, 공부하는 동안만 이 탭에 세션 표시를 남긴다.
 * 패널은 홈과 같은 진행 띠와 공부 카드를 그리고, 공부 카드 시간에는 이번 세션을 더한다.
 * 진행 띠의 시작 버튼은 막아 공부 중에 세션 요청이 새로 나가지 않게 한다.
 * 종료 확인 창은 휴대폰 세션 화면과 같은 다크 창이라 세션 색 변수를 단 자리에 띄운다.
 * 결과는 주소를 바꾸지 않고 홈으로 올려 보내 홈 위 창으로 연다.
 * 배경음과 타이머 훅은 세션마다 하나라 여기 두고, 레일 버튼은 홈 레일의 도구 자리로 보낸다.
 * 카운트다운과 제출 중에는 타이머 입구를 넘기지 않아 레일의 타이머·스톱워치가 막힌다.
 * 카메라 창과 두 패널은 마지막에 만진 쪽이 위이고, 크게 본 카메라는 패널과 레일 아래에 깔려 공부를 멈추거나 끝낼 수 있다.
 * 숨긴 카메라는 휴대폰의 심플 모드와 같은 표시 기록으로 센다.
 * 다른 탭으로 옮겨도 카메라 프레임과 감지가 계속 돌아서 관리 모드도 멈추지 않는다.
 * 1분 미만·자동 종료·제출 실패는 휴대폰과 같은 안내를 상자 가운데 창으로 보이고, 미달 안내는 확인하면 홈 상태로 돌아온다.
 * ponytail: 기기 등록 전이라 저장하지 못한 세션은 PC 홈에 신원이 늘 있어 오지 않는다고 보고 따로 그리지 않는다.
 */
function PcSessionScreen({
  userId,
  restored,
  resumeAway,
  initialSubjectId,
  camera,
  content,
  box,
  onEnd,
  onResult,
  onWatchChange,
  tools,
}: PcSessionScreenProps) {
  const { t } = useTranslation(["study-session", "desktop", "common"]);
  const {
    phase,
    startedAtMs,
    endReason,
    endedWithoutFocus,
    sessionState,
    focusSec,
    studySec,
    cameraOn,
    cameraStream,
    cameraFacing,
    videoRef,
    displayUsage,
    displayContextRef,
    subjectSelection,
    selectSubject,
    countdownSeconds,
    startStudying,
    pause,
    resume,
    startBreak,
    endBreak,
    endAndSubmit,
    prefetchMascotLook,
    ambientUsage,
    multiTimerUsage,
  } = useSoloSessionEngine({
    userId,
    restored,
    resumeAway,
    initialSubjectId,
    camera,
    keepMeasuringWhenHidden: true,
    // PC 웹캠은 늘 가로라 저장한 세로 비율로 찍으면 위아래가 잘린다.
    timelapseAspect: "16:9",
    detectionParams: DESKTOP_DETECTION_PARAMS,
    countdownSeconds: sessionCountdownSeconds(),
    notify: showToast,
    // PC 결과 창은 결과 설문을 띄우지 않아 설문 대상 여부는 넘기지 않는다.
    onResult: (sessions, at) => onResult(sessions, at),
  });
  const openResult = (sessions: StudySessionResponse[]) => onResult(sessions, startedAtMs);
  const studying = phase.name === "studying";
  const ambient = useAmbientSound({
    sessionState,
    phase,
    usage: ambientUsage,
    roomType: "single",
  });
  const multiTimer = useMultiTimer({
    sessionState,
    studying,
    onStartBreak: startBreak,
    onEndBreak: endBreak,
    onResumeSession: resume,
    usage: multiTimerUsage,
  });
  const paused = sessionState.kind === "PAUSE";
  // 월페이퍼는 홈에 있어 감독관이 볼 상태를 홈에 알리고, 세션이 닫히면 거둔다.
  const watchTrigger = sessionState.kind === "DISTRACTION" ? sessionState.trigger : null;
  useEffect(() => {
    onWatchChange({ trigger: watchTrigger, studying });
  }, [watchTrigger, studying, onWatchChange]);
  useEffect(() => () => onWatchChange(null), [onWatchChange]);
  const tone: StudyTone | undefined = !studying
    ? undefined
    : paused
      ? "pause"
      : sessionState.kind === "DISTRACTION"
        ? "distract"
        : "focus";
  const [cameraHidden, setCameraHidden] = useState(false);
  const [cameraExpanded, setCameraExpanded] = useState(false);
  const [front, setFront] = useState<"panel" | "camera" | "timer">("panel");
  const timerOpenerRef = useRef<HTMLElement | null>(null);
  const showCameraRef = useRef<HTMLButtonElement>(null);
  const hideCameraRef = useRef<HTMLButtonElement>(null);
  const cameraView: CameraView =
    !cameraOn || cameraHidden ? "simple" : cameraExpanded ? "expanded" : "pip";
  // 실제 전이만 센다. 같은 화면을 다시 그린 것은 switchTo가 null을 돌려준다.
  useEffect(() => {
    const change = displayUsage.switchTo(cameraView);
    if (change === null) return;
    if (change.from === "pip" && cameraView === "expanded") trackCameraPipExpanded();
    if (change.from === "expanded" && cameraView === "pip") {
      trackCameraPipShrunk({ expandedSec: change.sec });
    }
  }, [cameraView, displayUsage]);
  const space = useTimerBackground();
  useLayoutEffect(() => {
    const spaceInfo = spaceTrack(space);
    displayContextRef.current = {
      spaceKind: spaceInfo.kind,
      ...(spaceInfo.item && { spaceItem: spaceInfo.item }),
      faceMask: false,
    };
  });
  const [exitOpen, setExitOpen] = useState(false);
  const [dialogLayer, setDialogLayer] = useState<HTMLDivElement | null>(null);
  const exitRef = useRef<HTMLButtonElement>(null);
  // 제출 중·제출 실패에도 표시를 남겨, 그 사이 새로고침하면 서버 진행 기록으로 다시 열어 종료를 다시 누를 수 있게 한다.
  const keepMarker = studying || phase.name === "submitting" || phase.name === "error";
  useEffect(() => {
    if (!keepMarker || userId === null) return;
    writePcSessionMarker(userId);
    return clearPcSessionMarker;
  }, [keepMarker, userId]);
  // 저장이 끝나면 서버 기록에 이번 세션이 들어가 다시 더하면 두 번 센다.
  const stats =
    phase.name === "done"
      ? content.stats
      : addSessionToToday(content.stats, { studySec, focusSec });

  // 처음 관리 모드면 시작하자마자 가이드를 연다.
  const [guide, setGuide] = useState<"first" | "help" | null>(() =>
    cameraOn && userId !== null && sessionGuideState(userId) !== "seen" ? "first" : null,
  );
  // 처음 가이드는 카운트다운 앞에 떠서, 닫을 때까지 세지 않는다.
  const countdownLeft = useSessionCountdown(countdownSeconds, startStudying, guide === "first");
  const countdownShown = phase.name === "counting" && guide !== "first";
  const pausedBeforeGuideRef = useRef(false);
  const pauseRef = useRef<HTMLButtonElement>(null);
  // 보는 동안 순공이 흐르지 않게 멈추고, 원래 멈춰 있었으면 닫아도 풀지 않는다.
  function openGuide(kind: "first" | "help") {
    pausedBeforeGuideRef.current = paused;
    if (!paused) pause();
    setGuide(kind);
  }
  function closeGuide() {
    // 휴대폰 가이드와 달리 어떻게 닫아도 본 것으로 남겨 다음 시작에 다시 뜨지 않는다.
    if (userId !== null) markSessionGuideSeen(userId);
    if (!pausedBeforeGuideRef.current) resume();
    setGuide(null);
  }
  // 첫 가이드를 보는 동안 순공이 흐르지 않게 시작하자마자 멈춘다.
  // 개발 모드가 effect를 두 번 돌려도 이미 멈춘 세션은 다시 멈추지 않는다.
  const pauseForFirstGuide = useEffectEvent(() => {
    if (guide === "first" && !paused) pause();
  });
  useEffect(() => {
    pauseForFirstGuide();
  }, []);

  function hideCamera() {
    // 숨기기 버튼이 막히며 포커스를 잃지 않게 새로 생긴 카메라 보기로 옮긴다.
    flushSync(() => {
      setCameraExpanded(false);
      setCameraHidden(true);
    });
    showCameraRef.current?.focus();
  }
  function showCamera() {
    flushSync(() => setCameraHidden(false));
    hideCameraRef.current?.focus();
  }
  function togglePause() {
    // 두 햅틱 모두 일시정지 상태에서 울려 진동이 기기 조작 감지로 이어지지 않는다.
    if (paused) {
      haptic("medium");
      resume();
    } else {
      pause();
      haptic("light");
    }
  }
  const popOut = usePopOutWindow({
    onClosed: (by, openSec) => trackSessionPopOutClosed({ openSec, by }),
  });
  // 펼친 창 크기는 카메라 여부로 갈려서, 펼친 채 카메라가 켜지거나 꺼지면 다시 맞춘다.
  const [popOutExpanded, setPopOutExpanded] = useState(false);
  function resizePopOut(expanded: boolean) {
    popOut.resize(
      !expanded
        ? POP_OUT_SIZE.mini
        : cameraOn
          ? POP_OUT_SIZE.expanded
          : POP_OUT_SIZE.expandedNoCamera,
    );
  }
  const resizePopOutForCamera = useEffectEvent(() => {
    if (popOutExpanded) resizePopOut(true);
  });
  useEffect(() => {
    resizePopOutForCamera();
  }, [cameraOn]);
  async function togglePopOut(from: "camera" | "panel") {
    if (popOut.popOutWindow !== null) {
      popOut.close("user");
      return;
    }
    // 버튼을 막아 두지만, 막히기 직전에 들어온 누름도 공부 중이 아니면 창을 열지 않는다.
    if (!studying) return;
    // 새 창은 미니 모드로 열리므로 지난 창의 펼침 여부를 지운다.
    setPopOutExpanded(false);
    if (await popOut.open(POP_OUT_SIZE.mini)) trackSessionPopOutOpened({ from });
  }
  // 공부가 끝나 저장·결과로 넘어가면 꺼낸 창도 거둔다. 결과는 원래 탭에 뜬다.
  // 창을 기다리는 사이 공부가 끝나면 창이 나중에 생기므로 창이 생길 때도 다시 본다.
  // 닫기는 렌더마다 새로 만들어져 effect 이벤트로 감싸고, 이 두 값이 바뀔 때만 돈다.
  const popOutWindow = popOut.popOutWindow;
  const closePopOutOnSessionEnd = useEffectEvent(() => popOut.close("session_end"));
  useEffect(() => {
    if (!studying && popOutWindow !== null) closePopOutOnSessionEnd();
  }, [studying, popOutWindow]);
  /**
   * 타이머 패널 열기
   *
   * 돌던 타이머나 스톱워치는 끄지 않고 패널만 연다.
   */
  function openTimer(opener: HTMLElement) {
    if (multiTimer.mode === null) multiTimer.open("timer");
    showTimerPanel(opener);
  }
  // 스톱워치는 폰 칩처럼 00:00으로 열고, 패널의 재생 버튼을 눌러야 흐른다.
  // 이미 무언가 돌고 있으면 바꾸지 않고 패널만 연다.
  function openStopwatch(opener: HTMLElement) {
    if (!multiTimer.kindLocked) {
      if (multiTimer.mode !== null) multiTimer.close();
      multiTimer.open("stopwatch");
    }
    showTimerPanel(opener);
  }
  // 레일에서 부른 패널은 방금 고른 창이라 다른 패널 위로 올린다.
  function showTimerPanel(opener: HTMLElement) {
    timerOpenerRef.current = opener;
    setFront("timer");
    tools.onTimerOpenChange(true);
  }
  // 고르던 타이머든 도는 타이머·스톱워치든 끄고 패널을 숨긴다.
  // 돌린 채 치워 두는 길은 패널의 접기 버튼이다.
  // 누른 버튼이 사라져 포커스가 문서 처음으로 가지 않게 패널을 연 레일 버튼으로 돌려준다.
  function closeTimerPanel() {
    if (multiTimer.mode !== null) multiTimer.close();
    tools.onTimerOpenChange(false);
    timerOpenerRef.current?.focus();
  }
  function requestExit() {
    trackStudySessionExitRequested("single");
    // 결과 화면이 처음 그림부터 고른 마스코트를 그리도록 확인 창을 읽는 사이에 모습을 다시 받는다.
    prefetchMascotLook();
    setExitOpen(true);
  }
  function cancelExit() {
    trackStudySessionExitCancelled("single");
    setExitOpen(false);
  }
  function confirmExit() {
    haptic("medium");
    setExitOpen(false);
    void endAndSubmit(MANUAL_END_REASON);
  }
  // 공부 중이거나 저장하는 동안 탭을 닫으면 기록이 끊겨 브라우저의 확인 창을 띄운다.
  const guarding = studying || phase.name === "submitting";
  useEffect(() => {
    if (!guarding) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // 예전 브라우저는 이 값이 있어야 확인 창을 띄운다.
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [guarding]);
  // 뒤로 가기는 홈을 떠나지 않고 종료 확인 창을 열고, 창이 열려 있으면 창만 닫는다.
  // 쓴 항목은 번갈아 드는 다른 쪽이 다시 쌓아, 종료 버튼으로 창을 여닫을 때는 기록을 건드리지 않는다.
  const [backPresses, setBackPresses] = useState(0);
  const onBack = () => {
    setBackPresses((count) => count + 1);
    if (exitOpen) cancelExit();
    else requestExit();
  };
  useBackDismiss(studying && backPresses % 2 === 0, onBack);
  useBackDismiss(studying && backPresses % 2 === 1, onBack);

  return (
    <>
      <PcStudyPanel
        stats={stats}
        tone={tone}
        layer={front === "panel" ? 12 : 10}
        onActivate={() => setFront("panel")}
        headerActions={
          <>
            {popOut.supported && (
              <button
                type="button"
                aria-label={t("desktop:session.popOut.toggle")}
                aria-pressed={popOut.popOutWindow !== null}
                disabled={!studying}
                onClick={() => void togglePopOut("panel")}
                className={`${PANEL_HEADER_ICON_BUTTON_CLASS} disabled:opacity-40 aria-pressed:text-(--state-focus)`}
              >
                <PictureInPicture2 aria-hidden="true" className="size-5" />
              </button>
            )}
            {cameraOn && cameraHidden && (
              <button
                ref={showCameraRef}
                type="button"
                onClick={showCamera}
                className={PANEL_HEADER_TEXT_BUTTON_CLASS}
              >
                {t("desktop:session.showCamera")}
              </button>
            )}
            {cameraOn && (
              <button
                type="button"
                aria-label={t("desktop:session.help")}
                disabled={!studying}
                onClick={() => openGuide("help")}
                className={`${PANEL_HEADER_ICON_BUTTON_CLASS} disabled:opacity-40`}
              >
                <CircleHelp aria-hidden="true" className="size-5" />
              </button>
            )}
          </>
        }
      >
        <HomeBandBlock {...content} startingStudy studying />
        <div data-pc-guide="stats">
          <HomeStudyCard stats={stats} tone={tone}>
            <HomeSubjectSelect
              subjects={content.subjects}
              subjectId={subjectSelection}
              starting={!studying}
              menuOpen={content.menuOpen}
              onMenuOpenChange={content.onMenuOpenChange}
              onSelect={(id) => {
                if (id !== subjectSelection) selectSubject(id);
              }}
            />
          </HomeStudyCard>
        </div>
        <PcSessionControls
          paused={paused}
          saving={phase.name === "submitting"}
          disabled={!studying}
          onTogglePause={togglePause}
          onExit={requestExit}
          pauseRef={pauseRef}
          exitRef={exitRef}
        />
      </PcStudyPanel>
      {tools.timerOpen && multiTimer.mode !== null && (
        <PcTimerPanel
          timer={multiTimer}
          mode={multiTimer.mode}
          layer={front === "timer" ? 12 : 10}
          onActivate={() => setFront("timer")}
          onClose={closeTimerPanel}
        />
      )}
      <PcRailTools
        host={tools}
        container={box}
        ambient={ambient}
        timer={studying ? { openTimer, openStopwatch } : undefined}
      />
      {cameraOn && (
        <p className="pointer-events-none absolute inset-x-0 bottom-1 text-center text-xs leading-4 text-white/55">
          {t("desktop:session.cameraNotice")}
        </p>
      )}
      {cameraOn && (
        <PcCameraWindow
          stream={cameraStream}
          facing={cameraFacing}
          videoRef={videoRef}
          hidden={cameraHidden}
          expanded={cameraExpanded}
          onExpandedChange={setCameraExpanded}
          onHide={hideCamera}
          onActivate={() => setFront("camera")}
          layer={cameraExpanded ? 5 : front === "camera" ? 12 : 10}
          hideButtonRef={hideCameraRef}
          countdown={countdownShown ? countdownLeft : null}
          popOut={
            popOut.supported
              ? {
                  open: popOut.popOutWindow !== null,
                  disabled: !studying,
                  onToggle: () => void togglePopOut("camera"),
                }
              : undefined
          }
        />
      )}
      {countdownShown && (
        <span className="sr-only" aria-live="polite">
          {t("countdown.srUntilStart", { seconds: countdownLeft })}
        </span>
      )}
      <div ref={setDialogLayer} style={sessionSurfaceStyle} className="theme-dark" />
      <SessionConfirmDialog
        open={exitOpen && studying}
        container={dialogLayer}
        title={t("exitConfirm.title")}
        description={exitConfirmDescription(focusSec)}
        cancelLabel={t("exitConfirm.cancel")}
        confirmLabel={t("exitConfirm.confirm")}
        returnFocus={() => exitRef.current}
        onCancel={cancelExit}
        onConfirm={confirmExit}
      />
      {guide !== null && (studying || phase.name === "counting") && (
        <PcSessionGuide box={box} onClose={closeGuide} returnFocus={() => pauseRef.current} />
      )}
      {phase.name === "done" && endedWithoutFocus && (
        <PcSessionEndDialog container={box} title={t("noFocusEnd.title")}>
          <NoFocusEndNotice
            onGoHome={() => {
              trackSessionNoticeConfirmed({ notice: "sub_minute", roomType: "single" });
              onEnd();
            }}
            className={NOTICE_IN_DIALOG}
          />
        </PcSessionEndDialog>
      )}
      {phase.name === "done" && !endedWithoutFocus && autoEndNoticeVisible(phase, endReason) && (
        <PcSessionEndDialog container={box} title={t("autoEnd.title")}>
          <AutoEndNotice
            trigger={endReason.trigger}
            focusSec={focusSec}
            studySec={studySec}
            onSeeResult={() => {
              trackSessionNoticeConfirmed({ notice: "auto_end", roomType: "single" });
              openResult(phase.sessions);
            }}
            className={NOTICE_IN_DIALOG}
          />
        </PcSessionEndDialog>
      )}
      {phase.name === "error" && (
        <PcSessionEndDialog container={box} title={phase.message}>
          <p className="text-center text-sm leading-5 text-foreground">{phase.message}</p>
          <Button className="mt-5 min-h-12" onClick={() => void endAndSubmit()}>
            {t("common:actions.retry")}
          </Button>
        </PcSessionEndDialog>
      )}
      {popOut.popOutWindow !== null &&
        createPortal(
          <PcPopOut
            state={sessionState}
            {...popOutClock({ cameraOn, state: sessionState, focusSec, studySec })}
            cameraOn={cameraOn}
            stream={cameraStream}
            facing={cameraFacing}
            onTogglePause={togglePause}
            onExpandedChange={(expanded) => {
              setPopOutExpanded(expanded);
              resizePopOut(expanded);
            }}
          />,
          popOut.popOutWindow.document.body,
        )}
    </>
  );
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import type {
  ObservationPayload,
  StatusEventPayload,
  StudySessionResponse,
  StudySessionSource,
} from "@focusmakers/types";

import * as Sentry from "@sentry/react";

import {
  trackAmbientSoundPlayed,
  trackCameraFlipped,
  trackFocusMilestoneReached,
  trackStudySessionDistracted,
  trackStudySessionEnded,
  trackStudySessionPaused,
  trackStudySessionResumed,
  trackStudySessionStarted,
  trackStudySessionSubmitted,
  type MultiTimerUse,
  type SessionDisplayEnd,
  type StudyRoomType,
} from "@/lib/amplitude";
import type { MeasureMode } from "@/features/measure-mode/measureMode";
import { formatLockStartedToast } from "@/features/app-lock/appLockSummary";
import {
  startAppLock,
  stopAppLock,
  subscribeAppLockStarted,
} from "@/features/app-lock/nativeAppLock";
import {
  META_FOCUS_MILESTONE_SEC,
  trackMetaFocusMilestone,
  trackMetaStudySessionEnded,
  trackMetaStudySessionStarted,
} from "@/lib/metaAppEvents";
import { ApiError } from "@/lib/api";
import { isNativeBridgeAvailable } from "@/lib/bridge";
import { haptic } from "@/lib/haptics";
import { queryClient } from "@/lib/queryClient";
import { reportHandled } from "@/lib/sentry";
import { statsKeys } from "@/lib/statsQueries";
import { plannerKeys } from "@/lib/plannerQueries";
import { showTopToast } from "@/lib/toast";

import type { CameraAdapter, CameraFlipResult } from "./adapters/cameraAdapter";
import { createMockCameraAdapter } from "./adapters/cameraAdapter";
import type { FocusDetector } from "./adapters/focusDetector";
import { createMockFocusDetector } from "./adapters/focusDetector";
import type { SystemPauseSource } from "./adapters/systemPauseSource";
import { createSystemPauseSource } from "./adapters/systemPauseSource";
import type { DetectionParams, DetectionState, TriggerSignals } from "./detection";
import {
  DEFAULT_DETECTION_PARAMS,
  NO_TRIGGER_SIGNALS,
  SOCIAL_DETECTION_PARAMS,
  createDetectionState,
  restartDetection,
  stepDetection,
  usesStudyEvidence,
} from "./detection";
import type { PauseTrigger, SessionEndReason, SessionState } from "./sessionState";
import {
  BREAK_STATE,
  FOCUS_STATE,
  MANUAL_END_REASON,
  autoEndReason,
  distractionState,
  isBreak,
  isSameSessionState,
  isSessionHeld,
  pauseState,
} from "./sessionState";
import {
  floorToSecondGrid,
  snapStatusEvents,
  snapSubjectTracker,
  snapTimeline,
} from "./displayClock";
import type { SessionTimeline, SessionTotals } from "./sessionTimeline";
import {
  closeSessionTimeline,
  cutSessionTimeline,
  splitPauseSec,
  computeSessionTotals,
  createSessionTimeline,
  currentState,
  currentStateSinceMs,
  isClosed,
  toStatusEvents,
  transition,
} from "./sessionTimeline";
import { reportActiveSession } from "./reportActiveSession";
import { clampObservations } from "./sessionRequestClamp";
import type { RestoredSession } from "./restoreActiveSession";
import { wasPausedAtReport } from "./sessionResume";
import type { SessionTuningConfig } from "./sessionTuning";
import type { SubjectSegmentTracker, SubjectSelection } from "./subjectSegments";
import {
  createSubjectSegmentTracker,
  materializeSubjectSegments,
  selectSubjectSegment,
} from "./subjectSegments";
import { AWAY_LIMIT_MS, DEFAULT_SESSION_TUNING, SLEEP_GAP_MS } from "./sessionTuning";
import { submitErrorMessage } from "./submitErrorMessage";
import { submitStudySession } from "./submitStudySession";
import type { PausedSnapshot } from "./usePauseAutoEnd";
import { usePauseAutoEnd } from "./usePauseAutoEnd";

/** 공부 화면 카메라 미리보기의 페이드 길이(`CameraPreviewSurface`의 `duration-300`)와 같다. */
const CAMERA_PREVIEW_FADE_MS = 300;

/** 제출 라이프사이클. 세션 내부 상태(FOCUS/DISTRACTION/PAUSE)와는 **다른 축**이다. */
export type StudyRoomPhase =
  /** 공부 시작 카운트다운. 시계·판정·서버 보고가 돌지 않고 `startStudying()`을 기다린다. */
  | { name: "counting" }
  | { name: "studying" }
  | { name: "submitting" }
  | { name: "done"; sessions: StudySessionResponse[] }
  | { name: "error"; message: string }
  | { name: "unsaved"; studySec: number };

export interface StudyRoomSessionOptions {
  readonly initialSubjectId?: number;
  /** 기본값은 테스트용 mock이다. 실제 화면은 `RoomPage`가 `mediaStreamCamera` 구현체를 주입한다. */
  readonly camera?: CameraAdapter;
  readonly detector?: FocusDetector;
  /** 화면 꺼짐·백그라운드 신호원. 기본값은 표준 Page Visibility 기반 구현. */
  readonly systemPause?: SystemPauseSource;
  /** 감지 유지시간 — 하드코딩하지 않고 주입한다(mvp-scope.md "감지 파라미터", 튜닝 예정). */
  readonly detectionParams?: DetectionParams;
  /** 타이머·감지 판정 주기(ms). 초 표시는 1초마다 바뀌지만 감지 판정은 더 촘촘해야 한다. */
  readonly tickMs?: number;
  /**
   * 세션 튜닝 파라미터 — 지금은 일시정지 자동 종료 임계값(S3-8) 하나뿐이다.
   * 기본값은 `autoEndPauseMinutes: 20`(2026-07-26 리더 확정). 테스트는 짧은 값을 주입해
   * 감시를 빠르게 재현한다.
   */
  readonly tuning?: SessionTuningConfig;
  /** 자동 종료 감시 주기(ms) — 테스트 주입용. */
  readonly autoEndPollMs?: number;
  /**
   * 서버에서 받아 온 진행중 세션. 있으면 그 값에서 이어서 시작한다.
   * 마운트 시점에 한 번만 읽는다 — 세션이 도는 중에 바뀌면 타이머가 흔들린다.
   */
  readonly restored?: RestoredSession | null;
  /**
   * 이어서 공부하기로 고른 복원
   *
   * 자율 모드 기록의 공백을 일시정지가 아니라 공부 구간으로 열어 앱 밖 시간도 공부 시간에 넣는다.
   * 마운트 시점에 한 번만 읽는다.
   */
  readonly resumeAway?: boolean;
  /**
   * 화면이 가려져도 관리 모드를 멈추지 않는 세션
   *
   * PC 브라우저는 다른 탭으로 옮겨도 카메라 프레임과 감지 타이머가 계속 돌아 측정이 이어진다.
   * 그래서 일시정지하지 않고 그 순간의 진행을 한 번 보고만 하며, 카메라가 측정하고 있어 2시간 상한도 걸지 않는다.
   * 휴대폰 앱과 휴대폰 브라우저는 가려지면 카메라가 멈춰서 이 값을 넘기지 않는다.
   */
  readonly keepMeasuringWhenHidden?: boolean;
  /**
   * 계측용 룸 종류(BY-472) — 소셜룸(`LiveRoomSession`)이 이 훅을 재사용하므로, 이 값
   * 없이는 `study_session_*` 이벤트에서 개인/그룹 세션이 구분되지 않아 F1 퍼널이 오염된다.
   * `detectionParams`를 따로 주지 않으면 감지 시간도 이 값으로 고른다. 싱글룸만 유예를 쓴다.
   */
  readonly roomType?: StudyRoomType;
  /**
   * 새 세션을 공부 시작 카운트다운 단계로 연다. 그동안 카메라와 감지기는 켜지지만 시계·판정·서버 보고는 돌지 않고,
   * `startStudying()`을 부른 순간이 세션 시작 시각이 된다. 이어받은 세션에는 적용하지 않는다.
   */
  readonly countdown?: boolean;
  /**
   * 카메라를 아직 켜지 않는다. 권한을 첫 세션 가이드 끝에서 묻는 세션이 답을 받을 때까지 쓴다.
   * 풀면 바로 켠다.
   */
  readonly holdCamera?: boolean;
  /**
   * 제출 직전에 "이 세션에서 완료한 할 일 id"를 돌려준다. 과목 목록은 화면(`useSubjects`)이 들고 있어
   * 훅이 모른다. 다른 옵션과 달리 매 렌더 ref로 갱신해 제출 시점의 최신 함수를 부른다. 세션 시작 시각은
   * 훅 안에만 있어 인자로 넘긴다. 없으면 필드를 싣지 않는다(소셜룸 등).
   */
  readonly getCompletedTaskIds?: (
    startedAtMs: number,
  ) => number[] | undefined | Promise<number[] | undefined>;
  /**
   * 이 세션의 관찰 기록(하품 등)을 돌려준다. 스냅샷·제출 때 읽어 싣고, 종료 때 하품 횟수를 계측에 싣는다.
   * 하품을 재지 않는 소셜룸은 넘기지 않는다.
   */
  readonly getObservations?: () => ObservationPayload[];
  /**
   * 계측용 배경음 사용 시간 조회 — 종료 시점에 한 번 읽어 `study_session_ended`에 싣는다.
   * 세션 로직에는 관여하지 않는다.
   */
  readonly ambientUsage?: () => { used: boolean; sec: number };
  /**
   * 계측용 소리별 배경음 재생 시간 조회
   *
   * 종료 시점에 한 번 읽어 소리마다 `ambient_sound_played`로 보낸다.
   */
  readonly ambientSoundPlays?: () => readonly {
    readonly id: string;
    readonly group: "noise" | "ambience" | "music";
    readonly sec: number;
  }[];
  /**
   * 계측용 멀티 타이머 사용 기록 조회
   *
   * 종료 시점에 한 번 읽어 `study_session_ended`에 싣는다.
   * 멀티 타이머가 없는 소셜룸은 생략한다.
   */
  readonly multiTimerUsage?: () => MultiTimerUse;
  /**
   * 계측용 싱글룸 화면 표시 기록 조회
   *
   * 종료 시점에 한 번 읽어 `study_session_ended`에 싣는다.
   * 작은 카메라 창이 없는 소셜룸은 생략한다.
   */
  readonly displayUsage?: () => SessionDisplayEnd;
  /**
   * 세션이 끝난 순간 한 번 부르는 알림
   *
   * 서버 제출 성패와 관계없이 기기가 잰 값을 준다.
   * 타임랩스가 이 값으로 사진을 남길지 정한다.
   * 소셜룸은 넘기지 않는다.
   */
  readonly onEnded?: (ended: EndedSession) => void;
  /**
   * 켜져 있던 카메라를 다시 잡지 못했을 때 부르는 알림
   *
   * 화면이 토스트로 알린다.
   * 소셜룸은 넘기지 않는다. 카메라 꺼짐이 타일과 컨트롤 바에 그대로 보인다.
   */
  readonly onCameraLost?: () => void;
  /**
   * 측정 방식
   *
   * 카메라 없이 타이머로만 측정하는 세션은 TIMER를 넘겨 진행 보고와 제출에 싣는다.
   * 넘기지 않으면 카메라로 측정하는 세션이고 요청은 이 옵션이 없던 때와 같다.
   */
  readonly source?: Exclude<StudySessionSource, "MANUAL">;
}

/**
 * 세션이 끝난 순간의 기기 집계
 *
 * 제출 재시도와 무관하게 세션당 한 번 나온다.
 */
export interface EndedSession {
  readonly startedAtMs: number;
  readonly endedAtMs: number;
  readonly studySec: number;
  readonly focusSec: number;
  /** 결과 화면 타임라인과 같은 비공부 구간 */
  readonly events: readonly StatusEventPayload[];
}

/** 새 세션의 초기 상태. 마운트할 때와 카운트다운이 끝나 실제로 시작할 때 같은 모양을 만든다. */
function newSessionInitial(startedAtMs: number, initialSubjectId: number | undefined) {
  return {
    startedAtMs,
    timeline: createSessionTimeline(startedAtMs),
    baseStudySec: 0,
    baseFocusSec: 0,
    priorEvents: [] as StatusEventPayload[],
    serverSeenMs: 0,
    restored: false,
    resumedAway: false,
    subjectTracker:
      initialSubjectId !== undefined &&
      Number.isSafeInteger(initialSubjectId) &&
      initialSubjectId > 0
        ? selectSubjectSegment(createSubjectSegmentTracker(), initialSubjectId, startedAtMs)
        : createSubjectSegmentTracker(),
  };
}

/** 진행 보고 한 번의 요청 옵션 */
interface SnapshotRequest {
  /** 앱을 나가는 순간의 보고라 페이지가 닫혀도 끝까지 보낸다. */
  readonly keepalive?: boolean;
  /**
   * 앞 보고가 끝나기를 기다리지 않고 보낼지
   *
   * 앱에 돌아온 순간의 보고에 건다.
   * 앱 밖에서 웹뷰 시계가 멈춰 나가는 보고가 매달려 있으면 그 뒤에 서는 동안 서버가 2시간으로 확정할 수 있다.
   */
  readonly immediate?: boolean;
}

/** 서버가 준 이벤트 뒤에 타임라인이 만든 이벤트를 잇는다. 화면과 제출이 같은 규칙을 쓰게 한 곳에 둔다. */
function buildEvents(
  priorEvents: readonly StatusEventPayload[],
  timeline: SessionTimeline,
  untilMs: number,
): StatusEventPayload[] {
  return [...priorEvents, ...toStatusEvents(timeline, untilMs)];
}

/**
 * 스터디룸 세션 로직 — 입장 시각 기록, **순공·총 공부 2축 타이머**, 세션 상태 머신,
 * 상태 이벤트(`StatusEventPayload[]`) 누적, 종료 시 세션 제출.
 *
 * 계산은 전부 순수 모듈(`sessionTimeline`·`detection`)에 있고 이 훅은 배선만 한다.
 * 세션 중에는 일정 주기로 진행 스냅샷만 서버에 보고하고(비정상 종료 대비), 최종 제출은 종료 시
 * 1회 한다. 서버는 앱이 잰 studySec/focusSec을 그대로 저장한다.
 */
export function useStudyRoomSession(userId: number | null, options: StudyRoomSessionOptions = {}) {
  const [camera] = useState<CameraAdapter>(() => options.camera ?? createMockCameraAdapter());
  const [detector] = useState<FocusDetector>(() => options.detector ?? createMockFocusDetector());
  // 유예와 공부 흔적 판정은 싱글룸만 쓴다. 소셜·그룹룸은 유예 도입 전 감지 시간을 그대로 쓴다.
  const [detectionParams] = useState<DetectionParams>(
    () =>
      options.detectionParams ??
      (usesStudyEvidence(options.roomType ?? "single")
        ? DEFAULT_DETECTION_PARAMS
        : SOCIAL_DETECTION_PARAMS),
  );
  const [systemPause] = useState<SystemPauseSource>(
    () => options.systemPause ?? createSystemPauseSource(),
  );
  const [tuning] = useState<SessionTuningConfig>(() => options.tuning ?? DEFAULT_SESSION_TUNING);
  const tickMs = options.tickMs ?? 200;
  // 계측과 감지 시간 선택에 쓴다. 마운트 후 바뀌지 않는다(옵션 전체가 마운트 1회 계약).
  const roomType: StudyRoomType = options.roomType ?? "single";
  const source = options.source ?? "MEASURED";
  const keepMeasuringWhenHidden = options.keepMeasuringWhenHidden === true;
  const measureMode: MeasureMode = source === "TIMER" ? "timer" : "camera";
  // 계측 전용 — 호출부가 렌더마다 새 함수를 줄 수 있어 최신 것을 들고 있다가 종료 시점에 읽는다.
  const ambientUsageRef = useRef(options.ambientUsage);
  const ambientSoundPlaysRef = useRef(options.ambientSoundPlays);
  const multiTimerUsageRef = useRef(options.multiTimerUsage);
  const displayUsageRef = useRef(options.displayUsage);
  useLayoutEffect(() => {
    ambientUsageRef.current = options.ambientUsage;
    ambientSoundPlaysRef.current = options.ambientSoundPlays;
    multiTimerUsageRef.current = options.multiTimerUsage;
    displayUsageRef.current = options.displayUsage;
  });
  const onEndedRef = useRef(options.onEnded);
  useLayoutEffect(() => {
    onEndedRef.current = options.onEnded;
  });

  /**
   * 복원 초기 상태. 마운트 시점에 한 번만 읽는다 — 세션이 도는 중에 바뀌면 타이머가 흔들린다.
   *
   * 앱이 죽어 있던 공백을 일시정지 구간으로 열어 두면, 그 시간이 공부시간에 안 들어가고
   * 20분 자동 종료 시계도 저절로 그 시점을 가리킨다. 공백을 위한 별도 계산이 필요 없다.
   *
   * 크래시 시점에 이미 일시정지 중이었으면 서버가 준 마지막 이벤트가 마지막 보고 시각에서
   * 끝나는 일시정지다. 그대로 두고 공백을 이어 붙이면 일시정지가 2회로 세져, 사용자가 한 번
   * 누른 것이 결과 화면에 두 번으로 보인다. 그래서 그 이벤트를 빼고 그 시작 시각부터 연다.
   * 이어서 공부하기를 고른 자율 모드 기록은 공백을 일시정지가 아니라 공부 구간으로 연다.
   */
  const [initial, setInitial] = useState(() => {
    const restored = options.restored ?? null;
    if (restored === null) {
      return newSessionInitial(Date.now(), options.initialSubjectId);
    }
    const priorEvents = [...restored.events];
    const pausedAtReport = wasPausedAtReport(restored) ? priorEvents.pop() : undefined;
    const gapFromMs =
      pausedAtReport !== undefined ? Date.parse(pausedAtReport.startedAt) : restored.reportedAtMs;
    // 일시정지 중에 끊긴 기록은 이어서 공부하기를 골랐어도 앱 밖 시간을 공부로 치지 않는다.
    const resumedAway = options.resumeAway === true && pausedAtReport === undefined;
    return {
      startedAtMs: restored.startedAtMs,
      timeline: createSessionTimeline(
        gapFromMs,
        resumedAway ? FOCUS_STATE : pauseState("BACKGROUND"),
      ),
      baseStudySec: restored.baseStudySec,
      baseFocusSec: restored.baseFocusSec,
      priorEvents,
      serverSeenMs: restored.reportedAtMs,
      restored: true,
      resumedAway,
      // 마지막 구간의 과목이 마지막 보고 시각부터 다시 열린다 — 죽어 있던 동안은 위 타임라인이
      // 일시정지로 기록해 서버 계산에서 그 몫이 0이 된다.
      subjectTracker: createSubjectSegmentTracker(
        restored.subjectSegments ?? [],
        restored.reportedAtMs,
      ),
    };
  });

  const startedAtMsRef = useRef(initial.startedAtMs);
  // 최초 종료 클릭 시점에 고정 — 재시도해도 같은 세션으로 멱등 제출되게 한다.
  const endedAtMsRef = useRef<number | null>(null);
  // 종료 사유도 같은 이유로 최초 1회만 고정한다 — 재시도가 사유를 덮어쓰면 자동 종료로 끝난
  // 세션이 수동 종료로 둔갑해 S3-8 대신 엉뚱한 화면이 뜬다.
  const endReasonRef = useRef<SessionEndReason | null>(null);
  const timelineRef = useRef<SessionTimeline>(initial.timeline);
  // 콜백과 인터벌은 전이 직후 값을 동기로 봐야 해서 ref를 읽고, 화면은 이 사본을 읽는다.
  const [timeline, setTimeline] = useState<SessionTimeline>(initial.timeline);

  /** 분석 이벤트 전용 카운터 — 세션 로직에는 관여하지 않는다. */
  const endTrackedRef = useRef(false);
  const focusMilestoneTrackedRef = useRef(false);
  const submitAttemptRef = useRef(0);
  // 제출 in-flight 중 재진입 차단 — 일시정지 감시자와 유예 감시가 같은 복귀 이벤트에서
  // 동시에 발화할 수 있고, "다시 제출" 연타도 같은 경로다. 서버는 멱등이지만
  // 시도 계측(attempt)이 부풀고 타임라인 닫기가 중복 실행된다.
  const submitInFlightRef = useRef(false);
  // 진행 스냅샷 보고 가드 — 겹침·정지·중복보고를 각각 막는다.
  const snapshotInFlightRef = useRef(0);
  const requestSnapshotRef = useRef<((request?: SnapshotRequest) => void) | null>(null);
  const snapshotStoppedRef = useRef(false);
  const snapshotErrorReportedRef = useRef(false);
  /**
   * 자율 모드에서 앱 밖에 있는지
   *
   * 앱 밖에 있는 동안은 주기 보고를 멈춘다.
   */
  const awayRef = useRef(false);
  /**
   * 자율 모드에서 공부하던 채 앱을 나간 시각
   *
   * 2시간 상한을 재는 기준이다.
   * 일시정지 중에 나갔으면 일시정지 자동 종료가 맡아서 null로 둔다.
   */
  const awayFromMsRef = useRef<number | null>(null);
  /**
   * 가려져도 측정을 이어 가는 세션이 숨은 뒤 보고를 이미 보냈는지
   *
   * 숨김과 pagehide가 잇달아 와도 숨김 보고는 한 번만 보내고, 닫히는 순간의 보고는 pagehide 리스너가 따로 보낸다.
   * 숨긴 동안에도 30초 보고는 이어 가야 해서 주기 보고를 멈추는 awayRef와 따로 둔다.
   */
  const hiddenReportedRef = useRef(false);

  /**
   * 과목 구간 — 전환 시각 기록은 `subjectSegments.ts`, 여기는 시각을 넘겨주는 연결만.
   * ref인 이유는 스냅샷·제출이 렌더와 무관한 시점(인터벌·종료)에 최신 값을 읽기 때문이고,
   * 화면은 선택이 바뀔 때만 갱신되는 아래 state 사본을 본다.
   */
  const subjectTrackerRef = useRef<SubjectSegmentTracker>(initial.subjectTracker);
  const [subjectTracker, setSubjectTracker] = useState<SubjectSegmentTracker>(
    initial.subjectTracker,
  );
  // 완료 할 일은 제출 때만 읽는다 — 호출부가 렌더마다 새 함수를 줄 수 있어 최신 것을 들고 있는다.
  const getCompletedTaskIdsRef = useRef(options.getCompletedTaskIds);
  useLayoutEffect(() => {
    getCompletedTaskIdsRef.current = options.getCompletedTaskIds;
  });
  const getObservationsRef = useRef(options.getObservations);
  useLayoutEffect(() => {
    getObservationsRef.current = options.getObservations;
  });
  const onCameraLostRef = useRef(options.onCameraLost);
  useLayoutEffect(() => {
    onCameraLostRef.current = options.onCameraLost;
  });

  const signalsRef = useRef<TriggerSignals>({ ...NO_TRIGGER_SIGNALS });
  const detectionRef = useRef<DetectionState>(createDetectionState(initial.startedAtMs));
  /** 직전 tick이 일시정지·휴식이었는가. 공부로 돌아온 첫 tick에서 판정을 처음부터 다시 센다. */
  const wasHeldRef = useRef(false);
  /** `pause`가 감지 tick보다 아래에 선언돼 tick 안에서는 이 ref로 부른다. */
  const pauseRef = useRef<((trigger?: PauseTrigger, atMs?: number) => void) | null>(null);

  /** 서버에서 받아 온 누적값 위에 지금 타임라인이 잰 값을 얹는다. */
  const withBase = useCallback(
    (computed: SessionTotals): SessionTotals => ({
      studySec: initial.baseStudySec + computed.studySec,
      focusSec: initial.baseFocusSec + computed.focusSec,
      pauseSec: computed.pauseSec,
      distractionSec: computed.distractionSec,
    }),
    [initial.baseFocusSec, initial.baseStudySec],
  );

  /** 스냅샷과 제출이 쓰는 최신 타임라인 기준 이벤트 목록이다. */
  const allEvents = useCallback(
    (untilMs: number): StatusEventPayload[] =>
      buildEvents(initial.priorEvents, timelineRef.current, untilMs),
    [initial.priorEvents],
  );

  /**
   * 유예 중인가
   *
   * 비집중 원신호가 잠깐 이어졌지만 아직 확정 전이다. 순공은 그대로 흐르고 타임라인에는 집중으로 남아
   * 서버로 나가지 않는다. 화면 문구만 바꾸려고 세션 상태와 따로 둔다.
   */
  const [grace, setGrace] = useState(false);
  const [sessionState, setSessionState] = useState<SessionState>(() =>
    currentState(initial.timeline),
  );
  /**
   * 화면에 보일 집계와 그 집계를 낸 시각
   *
   * 과목 시간도 같은 시각으로 계산해야 순공과 같은 순간에 바뀐다.
   */
  const [display, setDisplay] = useState<{ totals: SessionTotals; nowMs: number }>(() => {
    const nowMs = floorToSecondGrid(Date.now(), initial.startedAtMs);
    return {
      totals: withBase(
        computeSessionTotals(snapTimeline(initial.timeline, initial.startedAtMs), nowMs),
      ),
      nowMs,
    };
  });
  /**
   * 화면 집계를 지금 시각으로 다시 내는 함수
   *
   * 과목을 바꿀 때도 불러 과목 경계와 화면의 지금 시각이 같은 눈금에서 나오게 한다.
   * 눈금 위에서는 1초마다 총 공부나 일시정지가 오르므로 네 값이 같으면 시각도 같아 이전 state를 유지해도 된다.
   * 끝난 세션은 원래 밀리초로 낸 종료 집계를 보여 주므로 덮어쓰지 않는다.
   */
  const refreshDisplay = useCallback(
    (nowMs: number) => {
      if (isClosed(timelineRef.current)) {
        return;
      }
      const displayNowMs = floorToSecondGrid(nowMs, initial.startedAtMs);
      const next = withBase(
        computeSessionTotals(snapTimeline(timelineRef.current, initial.startedAtMs), displayNowMs),
      );
      setDisplay((prev) =>
        prev.totals.studySec === next.studySec &&
        prev.totals.focusSec === next.focusSec &&
        prev.totals.pauseSec === next.pauseSec &&
        prev.totals.distractionSec === next.distractionSec
          ? prev
          : { totals: next, nowMs: displayNowMs },
      );
    },
    [initial.startedAtMs, withBase],
  );
  const [cameraFacing, setCameraFacing] = useState(camera.facing);
  const [isCameraRunning, setIsCameraRunning] = useState(camera.isRunning);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(camera.stream ?? null);
  /**
   * 어댑터의 실행 상태와 스트림을 화면 state에 반영하는 함수
   *
   * 값이 그대로면 React가 리렌더를 건너뛴다.
   */
  const syncCamera = useCallback(() => {
    setIsCameraRunning(camera.isRunning);
    setCameraStream(camera.stream ?? null);
  }, [camera]);
  /**
   * 세션 화면이 떠 있는 동안만 참인 표시
   *
   * 화면을 떠난 뒤 끝난 재획득이 실패 알림을 내지 않게 한다.
   */
  const cameraActiveRef = useRef(false);
  const [phase, setPhase] = useState<StudyRoomPhase>(() =>
    options.countdown === true && !initial.restored ? { name: "counting" } : { name: "studying" },
  );
  const [endReason, setEndReason] = useState<SessionEndReason | null>(null);
  /**
   * 일시정지 시작 **벽시계** 시각 스냅샷 — 자동 종료 감시자(`usePauseAutoEnd`)의 유일한 입력.
   * 트리거는 여기 실려 있지만 S3-8 문구 선택용일 뿐 임계값 판정에는 쓰이지 않는다.
   */
  const [pausedSnapshot, setPausedSnapshot] = useState<PausedSnapshot | null>(() => {
    // 복원은 일시정지로 시작하는데 applyState를 거치지 않으므로 여기서 직접 심는다.
    // 빠뜨리면 자동 종료 감시자가 복원 세션을 아예 안 본다.
    const state = currentState(initial.timeline);
    return state.kind === "PAUSE" && state.trigger !== "BREAK"
      ? { sinceMs: currentStateSinceMs(initial.timeline), trigger: state.trigger }
      : null;
  });

  /** 타임라인에 구간을 끊고 화면 상태를 맞춘다 — 상태 전이의 단일 통로. */
  const applyState = useCallback(
    (next: SessionState, atMs: number = Date.now()) => {
      const before = timelineRef.current;
      timelineRef.current = transition(before, next, atMs);
      setTimeline(timelineRef.current);
      // 비집중 구간이 방금 닫혔으면 한 건으로 남긴다(BY-616 확장) — 전이의 단일 통로라 여기가 유일한
      // 관측점이다. `transition`이 같은 상태를 무시하면 타임라인 참조가 그대로라 아무것도 찍히지 않는다.
      if (timelineRef.current !== before) {
        const closed = timelineRef.current.segments[timelineRef.current.segments.length - 2];
        if (closed?.state.kind === "DISTRACTION" && closed.endedAtMs !== null) {
          trackStudySessionDistracted({
            status: closed.state.trigger,
            durationSec: Math.round((closed.endedAtMs - closed.startedAtMs) / 1000),
            roomType,
          });
        }
      }
      setSessionState((prev) => (isSameSessionState(prev, next) ? prev : next));
      // 전이 **후의** 타임라인에서 읽는다 — `transition`이 같은 상태를 무시했을 수도 있어
      // `next`를 그대로 믿으면 일시정지 시작 시각이 매번 갱신돼 자동 종료가 영원히 안 온다.
      const applied = currentState(timelineRef.current);
      setPausedSnapshot((prev) => {
        // 휴식은 모드가 끝을 정하는 구간이라 방치된 일시정지처럼 자동 종료하면 안 된다.
        if (applied.kind !== "PAUSE" || applied.trigger === "BREAK") {
          return prev === null ? prev : null;
        }
        const sinceMs = currentStateSinceMs(timelineRef.current);
        return prev !== null && prev.sinceMs === sinceMs && prev.trigger === applied.trigger
          ? prev
          : { sinceMs, trigger: applied.trigger };
      });
    },
    [roomType],
  );

  /**
   * 세션 시작 이벤트 — 새 세션은 카운트다운이 끝나 공부를 시작하는 순간, 이어받은 세션은 진입하는 순간이다.
   * 세션 완주율(시작 대비 `study_session_ended`)의 분모가 된다.
   *
   * 계측만 하고 세션 로직에는 관여하지 않는다. 처음 공부 중이 될 때 한 번만 보낸다.
   */
  const startTrackedRef = useRef(false);
  useEffect(() => {
    // 카운트다운이 끝나 실제로 공부를 시작한 순간에 한 번만 보낸다.
    if (phase.name !== "studying" || startTrackedRef.current) {
      return;
    }
    startTrackedRef.current = true;
    // 복원 진입은 같은 세션의 두 번째 "시작"이다 — 완주율 분모가 부풀지 않게 표시해서 보낸다.
    trackStudySessionStarted(roomType, initial.restored, measureMode);
    // Meta 광고 전환 — 복원 진입은 함수 안에서 걸러진다.
    trackMetaStudySessionStarted(roomType, initial.restored);
  }, [phase.name, roomType, initial.restored, measureMode]);

  /**
   * 순공 1분 달성 이벤트
   *
   * 세션 종료가 아니라 60초에 닿는 순간 보내야 세션을 끝내지 않고 앱을 끈 사람도 집계된다.
   * 화면 집계에는 복원 전 순공이 이미 들어 있어서 복원 세션은 진입하자마자 판정된다.
   * 기기당 한 번 보장은 메타와 Amplitude 함수가 각각 맡고, 여기서는 같은 세션에서 다시 부르지 않게만 막는다.
   */
  const displayFocusSec = display.totals.focusSec;
  useEffect(() => {
    if (focusMilestoneTrackedRef.current || displayFocusSec < META_FOCUS_MILESTONE_SEC) {
      return;
    }
    focusMilestoneTrackedRef.current = true;
    trackMetaFocusMilestone();
    trackFocusMilestoneReached(roomType);
  }, [displayFocusSec, roomType]);

  /**
   * 방해 앱 잠금
   *
   * 솔로와 소셜이 함께 쓰는 세션 수명에 건다.
   * 일시정지에는 아무것도 보내지 않아 잠금이 유지되고, 끝내지 않고 화면을 떠나도 풀린다.
   * 잠갔다는 알림을 놓치지 않게 구독을 먼저 건다.
   */
  useEffect(() => {
    const unsubscribe = subscribeAppLockStarted(({ appCount, categoryCount }) => {
      showTopToast(formatLockStartedToast(appCount, categoryCount));
    });
    startAppLock();
    return () => {
      unsubscribe();
      stopAppLock();
    };
  }, []);

  /**
   * 에러 이벤트에 "세션의 어느 단계였나"를 싣는다(BY-372). setPhase 호출부마다 심지 않고
   * phase.name 변화를 여기서 한 번에 관측한다 — 전환 지점이 늘어도 이 코드는 안 바뀐다.
   * DSN 미설정이면 둘 다 no-op. 값은 phase명(enum)뿐 — 개인정보 없음.
   */
  useEffect(() => {
    Sentry.setTag("session_phase", phase.name);
    Sentry.addBreadcrumb({ category: "session", message: `phase → ${phase.name}`, level: "info" });
    return () => {
      // setTag는 전역 스코프에 남는다 — 언마운트 시 지우지 않으면 결과·홈 등 세션 밖
      // 라우트의 에러에 마지막 phase가 그대로 실려 세션 에러처럼 보인다.
      Sentry.setTag("session_phase", undefined);
    };
  }, [phase.name]);

  // 웹뷰인지 브라우저 단독인지 — 브리지 관련 에러 분류의 핵심 축. 마운트 1회.
  useEffect(() => {
    Sentry.setTag("bridge", isNativeBridgeAvailable() ? "webview" : "browser");
  }, []);

  /**
   * 일시정지 동안에는 카메라를 끈다
   *
   * 표시등을 끄고 배터리를 아끼려는 것이다. 재개하면 다시 열고, 첫 프레임이 올 때까지 1~2초는 감지기가
   * 판정을 건너뛴다. 휴식은 사용자가 멈춘 것이 아니라 켜 둔다.
   * 소셜룸은 같은 트랙을 참여자에게 보내므로 지금처럼 켜 둔다.
   */
  const cameraHeld =
    options.holdCamera === true || (roomType === "single" && isSessionHeld(sessionState));
  // 미리보기 창이 사라지는 동안은 움직이는 장면이 남도록, 페이드가 끝난 뒤에 끈다. 재개는 바로 켠다.
  const [cameraOff, setCameraOff] = useState(cameraHeld);
  if (!cameraHeld && cameraOff) {
    setCameraOff(false);
  }
  useEffect(() => {
    if (!cameraHeld) {
      return;
    }
    const timer = setTimeout(() => setCameraOff(true), CAMERA_PREVIEW_FADE_MS);
    return () => clearTimeout(timer);
  }, [cameraHeld]);
  const cameraOpenedRef = useRef(false);
  useEffect(() => {
    if (cameraOff) {
      return;
    }
    let cancelled = false;
    // `syncCamera`를 쓰지 않는다.
    // 컴파일러가 `camera.stream` 읽기를 그 함수의 의존성으로 잡아 스트림이 바뀔 때마다 새 함수가 된다.
    // 여기 의존성에 넣으면 재획득할 때마다 카메라를 껐다 켠다.
    const applyCamera = () => {
      setIsCameraRunning(camera.isRunning);
      setCameraStream(camera.stream ?? null);
    };
    // 한 번 켜졌던 카메라를 재개 때 다시 열지 못했으면 알린다. 처음부터 못 연 경우(권한 거부)는 화면이 따로 안내한다.
    const reopening = cameraOpenedRef.current;
    const starting = camera.start();
    // 동기 시작 어댑터(mock)는 여기서 이미 반영되고, 비동기 어댑터는 아래 then에서 반영된다.
    applyCamera();
    void starting.then(() => {
      if (cancelled) {
        return;
      }
      applyCamera();
      if (camera.isRunning) {
        cameraOpenedRef.current = true;
      } else if (reopening) {
        onCameraLostRef.current?.();
      }
    });
    return () => {
      cancelled = true;
      camera.stop();
      setIsCameraRunning(false);
      setCameraStream(null);
    };
  }, [camera, cameraOff]);

  useEffect(() => {
    cameraActiveRef.current = true;
    return () => {
      cameraActiveRef.current = false;
    };
  }, []);

  // 감지는 공부를 시작한 뒤에만 켠다. 카운트다운 동안에는 카메라 미리보기만 보인다.
  const counting = phase.name === "counting";
  useEffect(() => {
    if (counting) {
      return;
    }
    detector.start();
    const unsubscribe = detector.subscribe((signal) => {
      const next = { ...signalsRef.current, [signal.source]: signal.active };
      signalsRef.current = next;
      // 신호가 바뀐 시각을 다음 tick이 아니라 **수신 시각**으로 기록한다.
      // tick에서만 반영하면 유지시간 판정이 최대 tickMs만큼 늦어진다.
      detectionRef.current = stepDetection(detectionRef.current, next, Date.now(), detectionParams);
    });
    return () => {
      unsubscribe();
      detector.stop();
    };
  }, [counting, detectionParams, detector]);

  /**
   * 끊긴 카메라 다시 잡기
   *
   * Android 웹뷰는 백그라운드에서 카메라 트랙을 끊는다.
   * 어댑터가 다시 열고, 여기서는 결과를 화면에 반영한다.
   * 켜져 있던 카메라가 꺼진 채 끝났을 때만 실패를 알린다.
   */
  const reviveCamera = useCallback(async () => {
    if (camera.ensureLive === undefined) {
      return;
    }
    const wasRunning = camera.isRunning;
    await camera.ensureLive();
    if (!cameraActiveRef.current) {
      return;
    }
    syncCamera();
    if (wasRunning && !camera.isRunning) {
      onCameraLostRef.current?.();
    }
  }, [camera, syncCamera]);

  /**
   * 화면이 보이는 중에 트랙이 끊기면(다른 앱이 카메라를 가져가는 등) 바로 다시 잡는다.
   * 숨은 동안 끊긴 것은 복귀(`onReturnFromBackground`)가 맡는다. 숨은 웹뷰에서는 카메라를 열 수 없다.
   * `stop()`으로 우리가 끈 트랙은 `ended`를 내지 않는다.
   */
  useEffect(() => {
    const track = cameraStream?.getVideoTracks?.()[0];
    // 트랙 표면을 일부만 흉내 낸 대역이 있다(어댑터의 `reportStreamSettings`와 같은 이유).
    if (typeof track?.addEventListener !== "function") {
      return;
    }
    const onEnded = () => {
      if (document.visibilityState === "visible") {
        void reviveCamera();
      }
    };
    track.addEventListener("ended", onEnded);
    return () => track.removeEventListener("ended", onEnded);
  }, [cameraStream, reviveCamera]);

  useEffect(() => {
    if (phase.name !== "studying") {
      return;
    }
    const sleepGapEnabled = keepMeasuringWhenHidden && source !== "TIMER";
    let lastTickMs = Date.now();
    const timer = setInterval(() => {
      const nowMs = Date.now();
      // 덮개를 닫아 잠든 동안은 프레임이 오지 않아 마지막 상태가 그대로 쌓이므로, 깨어나면 잠든 시점부터 멈춘다.
      // 감지 판정보다 먼저 멈추지 않으면 유예 중이던 비집중이 깨어난 시각에 확정되어 공백이 집중으로 남는다.
      if (sleepGapEnabled && nowMs - lastTickMs > SLEEP_GAP_MS) {
        const wasHeld = isSessionHeld(currentState(timelineRef.current));
        pauseRef.current?.("BACKGROUND", lastTickMs);
        if (!wasHeld) {
          requestSnapshotRef.current?.({ immediate: true });
        }
      }
      lastTickMs = nowMs;
      const held = currentState(timelineRef.current).kind === "PAUSE";
      if (!held && wasHeldRef.current) {
        detectionRef.current = restartDetection(signalsRef.current, nowMs);
      }
      wasHeldRef.current = held;

      detectionRef.current = stepDetection(
        detectionRef.current,
        signalsRef.current,
        nowMs,
        detectionParams,
      );

      // 일시정지 중에는 감지가 상태를 덮어쓰지 않는다 — 재개 시점에 다시 반영된다.
      if (!held) {
        const active = detectionRef.current.active;
        applyState(active === null ? FOCUS_STATE : distractionState(active), nowMs);
        setGrace(detectionRef.current.grace);
      } else {
        setGrace(false);
      }

      refreshDisplay(nowMs);
    }, tickMs);
    return () => clearInterval(timer);
  }, [
    applyState,
    detectionParams,
    keepMeasuringWhenHidden,
    phase.name,
    refreshDisplay,
    source,
    tickMs,
  ]);

  // studying에 들어서면 바로, 그 뒤 30초마다, 과목을 선택하면 즉시 진행 스냅샷을 서버에 보고한다.
  // 강제종료로 최종 제출이 안 와도 서버가 마지막 스냅샷으로 세션을 자동 확정한다.
  // 첫 보고를 미루면 그 사이 새로고침·강제종료된 세션은 서버에 draft가 없어 이어 가지도 확정되지도 않는다.
  // 자율 모드가 앱 밖에 있는 동안은 주기 보고를 보내지 않는다.
  // 서버가 마지막 보고 시각을 나간 시각으로 기억해야 돌아오지 않은 세션이 그 시각으로 확정된다.
  useEffect(() => {
    if (phase.name !== "studying" || userId === null) {
      return;
    }
    let disposed = false;
    let queued: SnapshotRequest | null = null;
    let clockRetry: ReturnType<typeof setTimeout> | undefined;
    const send = (request: SnapshotRequest = {}) => {
      if (disposed || snapshotStoppedRef.current) return;
      // 앱을 나가는 순간의 보고는 앞 보고를 기다리면 페이지가 닫혀 못 나갈 수 있어 바로 보낸다.
      // 서버는 늦게 도착한 옛 보고 시각을 무시해서 겹쳐 보내도 된다.
      if (
        snapshotInFlightRef.current > 0 &&
        request.keepalive !== true &&
        request.immediate !== true
      ) {
        queued = request;
        return;
      }
      queued = null;
      const nowMs = Date.now();
      const tracker = subjectTrackerRef.current;
      const lastClosed = tracker.closed[tracker.closed.length - 1];
      const subjectBoundaryMs =
        tracker.current?.startedAtMs ??
        (lastClosed ? Date.parse(lastClosed.endedAt) : startedAtMsRef.current);
      // 타이머가 실행돼도 제한된 벽시계 정밀도로 같은 시각일 수 있다.
      // 선택 해제도 마지막 구간의 끝보다 보고 시각이 늦어야 복구 시 다시 선택되지 않는다.
      if (nowMs <= Math.max(startedAtMsRef.current, subjectBoundaryMs)) {
        clearTimeout(clockRetry);
        clockRetry = setTimeout(() => send(request), 10);
        return;
      }
      clearTimeout(clockRetry);
      const totals = withBase(computeSessionTotals(timelineRef.current, nowMs));
      const events = allEvents(nowMs);
      snapshotInFlightRef.current += 1;
      reportActiveSession(
        {
          startedAtMs: startedAtMsRef.current,
          reportedAtMs: nowMs,
          studySec: totals.studySec,
          focusSec: totals.focusSec,
          events,
          subjectSegments: materializeSubjectSegments(subjectTrackerRef.current, nowMs),
          observations: getObservationsRef.current?.(),
          source,
        },
        { keepalive: request.keepalive === true },
      )
        .catch((error: unknown) => {
          // 네트워크 실패(ApiError 아님)는 조용히 다음 주기에 다시 보낸다.
          if (!(error instanceof ApiError)) {
            return;
          }
          // 400·404·409는 그 세션 보고를 멈춘다. 409는 세션이 이미 확정된 상태라 재시도하지
          // 않는다. 5xx는 일시 장애로 보고 다음 주기에 다시 보낸다.
          if (error.status === 400 || error.status === 404 || error.status === 409) {
            snapshotStoppedRef.current = true;
          }
          if (!snapshotErrorReportedRef.current) {
            snapshotErrorReportedRef.current = true;
            reportHandled(error, "session-snapshot");
          }
        })
        .finally(() => {
          snapshotInFlightRef.current -= 1;
          if (snapshotInFlightRef.current === 0 && queued !== null && !disposed) send(queued);
        });
    };
    requestSnapshotRef.current = send;
    const initialReport = setTimeout(send, 1);
    const timer = setInterval(() => {
      if (!awayRef.current) send();
    }, 30_000);
    return () => {
      disposed = true;
      requestSnapshotRef.current = null;
      clearTimeout(initialReport);
      clearTimeout(clockRetry);
      clearInterval(timer);
    };
  }, [allEvents, phase.name, source, userId, withBase]);

  /**
   * 수동 일시정지와 백그라운드 전환
   *
   * 서버에는 둘 다 PAUSE 하나로 나간다.
   * MANUAL·BACKGROUND처럼 사용자가 건 일시정지 중이면 트리거가 달라도 구간을 다시 끊지 않는다.
   * `isSameSessionState`는 PAUSE끼리도 `trigger`를 비교해서, 가드가 없으면 수동 일시정지 중 화면이 꺼지는 흔한 경로에서 `MANUAL`이 `BACKGROUND`로 바뀌며 PAUSE 구간이 둘로 쪼개진다.
   * 그러면 사용자는 한 번 눌렀는데 `eventCounts.PAUSE`가 2가 되어 결과 화면에 일시정지 2회로 보인다.
   * 트리거는 둘이어도 상태와 이벤트는 하나로 두기로 했고, 트리거는 내부 계측용이라 먼저 들어온 트리거를 유지한다.
   * 휴식은 이 가드에서 빠진다.
   * 휴식 중 앱을 떠나면 휴식 구간을 끊어 뒤따르는 일시정지가 따로 한 건이 되게 한다.
   */
  const pause = useCallback(
    (trigger: PauseTrigger = "MANUAL", atMs?: number) => {
      if (counting || isSessionHeld(currentState(timelineRef.current))) {
        return;
      }
      applyState(pauseState(trigger), atMs);
      // 닫힌 타임라인(세션 종료 뒤)에는 전이가 적용되지 않는다 — 실제로 멈췄을 때만 찍는다.
      if (isSessionHeld(currentState(timelineRef.current))) {
        trackStudySessionPaused(trigger, roomType);
      }
    },
    [applyState, counting, roomType],
  );
  useLayoutEffect(() => {
    pauseRef.current = pause;
  });

  /**
   * 사용자가 건 일시정지를 닫을 수 있는 전이
   *
   * 재개 버튼과 휴식 재진입이 같은 일시정지를 닫아서 재개 계측을 한 곳에서 찍는다.
   * 일시정지 계측과 짝을 맞추려고 구간이 실제로 바뀌었을 때만 찍는다.
   * 휴식은 사용자가 멈춘 것이 아니라서 휴식에서 나오는 것은 찍지 않는다.
   */
  const applyStateTrackingResume = (next: SessionState) => {
    const beforeTimeline = timelineRef.current;
    const before = currentState(beforeTimeline);
    const pausedSinceMs = currentStateSinceMs(beforeTimeline);
    applyState(next);
    // 정지 중이 아닐 때의 resume(카메라 켜기 확인 등 중복 호출)은 찍지 않는다.
    if (
      before.kind === "PAUSE" &&
      before.trigger !== "BREAK" &&
      timelineRef.current !== beforeTimeline
    ) {
      trackStudySessionResumed({
        pauseSec: Math.round((Date.now() - pausedSinceMs) / 1000),
        trigger: before.trigger,
        roomType,
      });
    }
  };

  /**
   * 카운트다운이 끝나 실제로 공부를 시작한다
   *
   * 지금 시각을 세션 시작 시각으로 다시 잡고 타임라인·과목 구간·화면 집계를 그 시각에서 새로 연다.
   * 카운트다운 동안 감지기가 이미 켜져 있었으므로 그 사이 쌓인 유지시간은 버리고 판정을 처음부터 다시 센다.
   */
  const startStudying = () => {
    if (phase.name !== "counting") {
      return;
    }
    const nowMs = Date.now();
    const next = newSessionInitial(nowMs, options.initialSubjectId);
    startedAtMsRef.current = nowMs;
    timelineRef.current = next.timeline;
    setTimeline(next.timeline);
    subjectTrackerRef.current = next.subjectTracker;
    setSubjectTracker(next.subjectTracker);
    detectionRef.current = restartDetection(signalsRef.current, nowMs);
    setSessionState(currentState(next.timeline));
    setGrace(false);
    setDisplay({ totals: computeSessionTotals(next.timeline, nowMs), nowMs });
    setInitial(next);
    setPhase({ name: "studying" });
  };

  /**
   * 재개
   *
   * 집중으로 돌아가고, 감지가 아직 살아 있으면 다음 tick에서 비집중으로 다시 넘어간다.
   */
  const resume = () => {
    if (counting) {
      return;
    }
    applyStateTrackingResume(FOCUS_STATE);
    // 일시정지 중에도 카메라를 켜 두는 소셜룸에서, 복귀 때 다시 잡지 못했으면 한 번 더 시도한다.
    // 재개는 기다리지 않는다. 카메라가 없어도 세션은 이어진다.
    void reviveCamera();
  };

  /**
   * 휴식 진입
   *
   * 휴식 중 앱을 떠났다 돌아와 휴식을 이어 갈 때도 이 통로로 일시정지를 끊고 다시 휴식에 들어간다.
   * 그 경우는 사용자가 건 일시정지가 끝난 것이라 재개 계측을 남긴다.
   * 집중이나 비집중에서 들어오는 휴식은 사용자가 멈춘 것이 아니라서 아무 계측도 남기지 않는다.
   */
  const startBreak = () => {
    if (counting) {
      return;
    }
    if (isBreak(currentState(timelineRef.current))) {
      return;
    }
    applyStateTrackingResume(BREAK_STATE);
  };

  /**
   * 휴식 끝
   *
   * 휴식이 아닐 때 집중으로 돌리면 사용자가 건 일시정지가 풀리므로 휴식일 때만 움직인다.
   */
  const endBreak = () => {
    if (counting) {
      return;
    }
    if (!isBreak(currentState(timelineRef.current))) {
      return;
    }
    applyState(FOCUS_STATE);
  };

  /**
   * **확정: 수동 재개**(2026-07-26 리더 확정). 화면 꺼짐·백그라운드에서 돌아와도 세션은
   * 자동으로 재개되지 않는다 — 사용자가 일시정지 화면의 재개 버튼을 직접 눌러야 한다.
   * 그래서 복귀 시 세션 상태는 바꾸지 않는다 — 이건 임시가 아니라 확정된 동작이다.
   * 카메라만 다시 잡는다(일시정지 중에도 카메라를 켜 두는 소셜룸).
   * Android는 백그라운드에서 트랙을 끊어, 그대로 두면 일시정지 화면 프리뷰와 재개 뒤 판정이 멈춘 장면에 머문다.
   */
  const onReturnFromBackground = useCallback(() => {
    void reviveCamera();
  }, [reviveCamera]);

  /**
   * 과목 선택 전환 — 지금 시각으로 이전 구간을 닫고 새 구간을 연다. 종료 뒤(`phase !== "studying"`)에는
   * 제출이 endedAt에서 구간을 닫으므로 그 뒤의 전환은 보내지지 않는다 — 막지 않는다.
   */
  const selectSubject = (next: SubjectSelection | null) => {
    if (counting) {
      return;
    }
    const nowMs = Date.now();
    subjectTrackerRef.current = selectSubjectSegment(subjectTrackerRef.current, next, nowMs);
    setSubjectTracker(subjectTrackerRef.current);
    refreshDisplay(nowMs);
    // 0ms 구간은 서버에 보낼 수 없어 다음 밀리초에 새 과목 구간을 포함한다.
    setTimeout(() => requestSnapshotRef.current?.(), 1);
  };

  const flipCamera = async (): Promise<CameraFlipResult> => {
    const result = await camera.flip();
    trackCameraFlipped(result, roomType);
    if (result.ok) {
      setCameraFacing(result.facing);
    }
    // 전환은 기존 스트림을 먼저 정지하므로(Android는 기존 카메라를 놓아야 반대 카메라가
    // 열린다) 복원까지 실패하면 카메라가 실제로 꺼진다. 여기서 실행 상태를 다시 읽지 않으면
    // 화면과 상대에게 나가는 발행이 낡은 "켜짐"으로 남는다.
    // 스트림도 새로 열렸으니 함께 반영한다.
    syncCamera();
    return result;
  };

  /**
   * 세션 종료 + 제출. `reason`은 **최초 호출에만** 반영된다(재시도는 사유를 바꾸지 않는다).
   *
   * TODO(미정: 자동 종료 `endedAt` 기준 — 리더/BE 협의). 지금은 수동·자동 모두 "종료가
   * 판정된 시각"으로 고정한다(`Date.now()`). 자동 종료의 경우 (a) 일시정지 시작 시각과
   * (b) 자동 종료 판정 시각(= 일시정지 시작 + N분) 중 어느 쪽을 보낼지 확정되지 않았다
   * (SCR-S3-7·S3-8 Current Limitations). 어느 쪽이든 **이 한 줄만** 바꾸면 된다 —
   * 시각 계산을 다른 곳으로 흩뜨리지 않는다. 서버 검증
   * (`studySec ≤ (endedAt − startedAt) − PAUSE 합`)과 S4 헤더의 시각 범위가 여기에 달려 있다.
   * atMs를 주면 그 시각을 종료 시각으로 쓰고 그 뒤에 열린 구간은 타임라인에서 잘라 낸다.
   * 앱 밖 2시간 상한처럼 끝난 시각이 지금보다 앞선 종료가 쓴다.
   */
  const endAndSubmit = useCallback(
    async (reason: SessionEndReason = MANUAL_END_REASON, atMs?: number) => {
      // 카운트다운 동안에는 아직 시작한 세션이 없다.
      if (counting || submitInFlightRef.current) {
        return;
      }
      if (endReasonRef.current == null) endReasonRef.current = reason;
      setEndReason(endReasonRef.current);
      // 서버가 마지막으로 본 시각보다 앞설 수 없다. 세션 도중 단말 시계가 뒤로 조정되면
      // 종료 시각이 시작 시각에 붙어, 제출 클램프가 이어받은 누적값을 통째로 깎아 낸다.
      // 서버가 준 이벤트도 세션 구간 밖으로 밀려나 검증에 걸린다.
      if (endedAtMsRef.current == null) {
        endedAtMsRef.current = Math.max(atMs ?? Date.now(), initial.serverSeenMs);
      }
      const endedAtMs = endedAtMsRef.current;
      timelineRef.current =
        atMs === undefined
          ? closeSessionTimeline(timelineRef.current, endedAtMs)
          : cutSessionTimeline(timelineRef.current, endedAtMs);
      setTimeline(timelineRef.current);
      const closed = timelineRef.current;
      const finalTotals = withBase(computeSessionTotals(closed, endedAtMs));
      const events = allEvents(endedAtMs);
      setDisplay({ totals: finalTotals, nowMs: floorToSecondGrid(endedAtMs, initial.startedAtMs) });

      // 종료 집계는 세션당 한 번만 — 제출 재시도가 세션 수를 부풀리면 완주율이 망가진다.
      // 제출 성공/실패는 아래 `study_session_submitted`가 시도마다 따로 기록한다.
      if (!endTrackedRef.current) {
        endTrackedRef.current = true;
        // 결과 화면을 보는 동안에도 잠겨 있지 않게 끝낸 순간 푼다.
        stopAppLock();
        // 인자 `reason`이 아니라 **최초로 확정된** 사유를 쓴다 — 재시도가 사유를 바꾸지 않듯
        // 계측도 최초 값을 따라야 한다. 이름을 달리해 두 값이 다를 수 있음을 드러낸다.
        const finalReason = endReasonRef.current;
        const ambient = ambientUsageRef.current?.();
        const display = displayUsageRef.current?.();
        const { pauseSec, breakSec } = splitPauseSec(closed, endedAtMs);
        trackStudySessionEnded({
          startedAtMs: startedAtMsRef.current,
          endedAtMs,
          roomType,
          studySec: finalTotals.studySec,
          focusSec: finalTotals.focusSec,
          pauseSec,
          distractionSec: finalTotals.distractionSec,
          endReason:
            finalReason?.kind === "AUTO" && finalReason.trigger === "AWAY_LIMIT"
              ? "AWAY_LIMIT"
              : (finalReason?.kind ?? "MANUAL"),
          pauseTrigger:
            finalReason?.kind === "AUTO" && finalReason.trigger !== "AWAY_LIMIT"
              ? finalReason.trigger
              : null,
          willSubmit: userId !== null,
          ...(ambient && { ambientSoundUsed: ambient.used, ambientSoundSec: ambient.sec }),
          breakSec,
          multiTimer: multiTimerUsageRef.current?.() ?? "none",
          // 서버에 남는 수와 같도록 제출과 같은 규칙으로 자른 뒤 센다.
          yawnCount:
            getObservationsRef.current === undefined
              ? undefined
              : clampObservations(getObservationsRef.current(), startedAtMsRef.current, endedAtMs)
                  .length,
          ...(display && { display }),
          measureMode,
        });
        for (const play of ambientSoundPlaysRef.current?.() ?? []) {
          if (play.sec <= 0) continue;
          trackAmbientSoundPlayed({
            soundId: play.id,
            group: play.group,
            playSec: play.sec,
            roomType,
          });
        }
        // Meta 광고 전환 — 같은 "세션당 한 번" 가드 안에서 같은 집계를 보낸다.
        trackMetaStudySessionEnded({
          roomType,
          studySec: finalTotals.studySec,
          focusSec: finalTotals.focusSec,
        });
        onEndedRef.current?.({
          startedAtMs: startedAtMsRef.current,
          endedAtMs,
          studySec: finalTotals.studySec,
          focusSec: finalTotals.focusSec,
          events,
        });
      }

      if (userId === null) {
        setPhase({ name: "unsaved", studySec: finalTotals.studySec });
        return;
      }
      setPhase({ name: "submitting" });
      submitInFlightRef.current = true;
      submitAttemptRef.current += 1;
      const attempt = submitAttemptRef.current;
      await Promise.resolve()
        .then(async () =>
          submitStudySession({
            startedAtMs: startedAtMsRef.current,
            endedAtMs,
            studySec: finalTotals.studySec,
            focusSec: finalTotals.focusSec,
            events,
            subjectSegments: materializeSubjectSegments(subjectTrackerRef.current, endedAtMs),
            // 재시도도 같은 시작 시각으로 다시 파생한다 — 그 사이 체크한 할 일이 있으면 함께 실린다.
            completedTaskIds: await getCompletedTaskIdsRef.current?.(startedAtMsRef.current),
            observations: getObservationsRef.current?.(),
            source,
          }),
        )
        .then((sessions) => {
          trackStudySessionSubmitted(true, attempt, roomType);
          // 브라우저 단독 모드는 같은 document 안에서 홈으로 돌아오므로
          // 여기서 통계를 무효화해야 캐시 기본값(staleTime)과 무관하게 새 기록이 보인다.
          // 네이티브 웹뷰에서는 세션이 별도 document라 이 호출이 홈 탭에 닿지 않고,
          // 모달이 닫힐 때 네이티브가 보내는 session-closed 신호가 홈 탭을 무효화한다.
          void queryClient.invalidateQueries({ queryKey: statsKeys.all });
          void queryClient.invalidateQueries({ queryKey: plannerKeys.all });
          setPhase({ name: "done", sessions });
        })
        .catch((error: unknown) => {
          trackStudySessionSubmitted(false, attempt, roomType);
          // 사용자의 공부 기록이 저장되지 못한 순간 — 재시도 UI가 있지만 발생 자체를 남긴다(BY-372).
          reportHandled(error, "session-submit");
          // 실패는 여기서만 알 수 있어 햅틱도 화면이 아닌 훅에 둔다.
          haptic("medium");
          setPhase({
            name: "error",
            message: submitErrorMessage(error),
          });
        })
        .finally(() => {
          submitInFlightRef.current = false;
        });
    },
    [
      allEvents,
      counting,
      initial.serverSeenMs,
      initial.startedAtMs,
      measureMode,
      roomType,
      source,
      userId,
      withBase,
    ],
  );

  /**
   * 화면 꺼짐·백그라운드 전환
   *
   * 관리 모드는 앱 밖에서 잴 수 없어 수동 일시정지와 같은 pause("BACKGROUND") 통로로 멈춘다.
   * 가려져도 카메라가 계속 측정하는 PC 브라우저의 관리 모드는 멈추지 않고 그 순간의 진행만 보고한다.
   * 가려져도 멈추지 않는 PC 관리 모드는 대신 감지 tick이 절전 공백을 잡아 잠든 시점부터 멈춘다.
   * 자율 모드는 카메라를 쓰지 않아 앱 밖 시간도 공부 시간이고, 나간 시각만 적어 2시간 상한을 잰다.
   * 자율 모드라도 직접 멈췄거나 휴식 중이면 관리 모드와 같게 멈추고 2시간 상한 대신 일시정지 자동 종료를 따른다.
   * 자율 모드는 멈춘 상태로 나가도 그 상태를 한 번 보고해서 다시 열 때 일시정지 중이던 기록으로 읽힌다.
   * 숨은 탭의 타이머는 늦게 돌아서 상한 시각에 한 번 끝내 보고, 돌아왔을 때 다시 확인한다.
   * 복귀하면 onReturnFromBackground가 카메라를 다시 잡는다.
   */
  useEffect(() => {
    if (phase.name !== "studying") {
      return;
    }
    let limitTimer: ReturnType<typeof setTimeout> | undefined;
    // 상한을 넘겼으면 나간 시각에서 2시간 뒤를 종료 시각으로 끝내고 참을 돌려준다.
    const endIfAwayTooLong = () => {
      const awayFromMs = awayFromMsRef.current;
      if (awayFromMs === null || Date.now() - awayFromMs <= AWAY_LIMIT_MS) {
        return false;
      }
      void endAndSubmit(autoEndReason("AWAY_LIMIT"), awayFromMs + AWAY_LIMIT_MS);
      return true;
    };
    const armLimitTimer = () => {
      const awayFromMs = awayFromMsRef.current;
      if (awayFromMs === null) {
        return;
      }
      clearTimeout(limitTimer);
      limitTimer = setTimeout(endIfAwayTooLong, awayFromMs + AWAY_LIMIT_MS + 1 - Date.now());
    };
    // 앱 밖에 있는 동안 다시 구독돼도 상한 시계를 잃지 않는다.
    armLimitTimer();
    const unsubscribe = systemPause.subscribe({
      onLeave: () => {
        if (source !== "TIMER") {
          if (keepMeasuringWhenHidden) {
            if (hiddenReportedRef.current) return;
            hiddenReportedRef.current = true;
            requestSnapshotRef.current?.({ keepalive: true });
          } else {
            pause("BACKGROUND");
          }
          return;
        }
        // visibilitychange와 pagehide가 함께 와도 처음 나간 시각을 지킨다.
        if (awayRef.current) {
          return;
        }
        awayRef.current = true;
        if (currentState(timelineRef.current).kind === "PAUSE") {
          pause("BACKGROUND");
        } else {
          awayFromMsRef.current = Date.now();
          armLimitTimer();
        }
        requestSnapshotRef.current?.({ keepalive: true });
      },
      onReturn: () => {
        hiddenReportedRef.current = false;
        clearTimeout(limitTimer);
        if (awayRef.current && !endIfAwayTooLong()) {
          awayRef.current = false;
          awayFromMsRef.current = null;
          requestSnapshotRef.current?.({ immediate: true });
        }
        onReturnFromBackground();
      },
    });
    return () => {
      clearTimeout(limitTimer);
      unsubscribe();
    };
  }, [
    endAndSubmit,
    keepMeasuringWhenHidden,
    onReturnFromBackground,
    pause,
    phase.name,
    source,
    systemPause,
  ]);

  // 숨긴 채 닫으면 숨김 때 한 번만 보낸 보고가 마지막이 되어, 닫히는 순간의 값을 한 번 더 보낸다.
  useEffect(() => {
    if (!keepMeasuringWhenHidden || phase.name !== "studying") return;
    const flush = () => requestSnapshotRef.current?.({ keepalive: true });
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, [keepMeasuringWhenHidden, phase.name]);

  /**
   * 일시정지 자동 종료 감시 — **감시자는 이것 하나뿐이다**(S3-8).
   *
   * 수동 일시정지든 화면 꺼짐·백그라운드든 같은 `pausedSnapshot` 위에서 같은 임계값으로
   * 판정한다 — 트리거별 타이머를 따로 만들지 않는다(2026-07-26 확정: N값 공용 파라미터).
   * 세션이 이미 끝났으면(`phase !== "studying"`) 감시하지 않는다.
   *
   * ⚠️ 미정(리더 확인): 일시정지 중 종료 확인 다이얼로그(S3-7)를 열어 둔 채 임계값에 도달하면
   * 지금은 자동 종료가 그대로 발동해 `phase`가 바뀌고 다이얼로그가 사라지며 S3-8로 전환된다
   * (스펙의 "제안 기본값"과 같은 동작). 확정 사항이 아니므로 다른 동작이 정해지면 여기서 막는다.
   */
  const handleAutoEnd = useCallback(
    (trigger: PauseTrigger) => {
      void endAndSubmit(autoEndReason(trigger));
    },
    [endAndSubmit],
  );

  usePauseAutoEnd({
    paused: phase.name === "studying" ? pausedSnapshot : null,
    config: tuning,
    onAutoEnd: handleAutoEnd,
    // 화면 꺼짐 중에는 인터벌이 스로틀될 수 있다 — 복귀 시점에 경과를 다시 계산하려면
    // 훅과 **같은** 신호원을 봐야 한다(어댑터 인스턴스를 새로 만들지 않는다).
    systemPause,
    pollMs: options.autoEndPollMs,
  });

  return {
    /**
     * 세션 시작 시각
     *
     * 이어받은 세션은 서버가 준 시각이다.
     * 새 세션은 카운트다운이 끝나는 순간 한 번 다시 정해지고, 그 뒤로는 바뀌지 않는다.
     */
    startedAtMs: initial.startedAtMs,
    /** 순공 시간(초) — 비집중·일시정지에서 멈춘다. */
    focusSec: display.totals.focusSec,
    /** 총 공부 시간(초) — 일시정지에서만 멈춘다. */
    studySec: display.totals.studySec,
    /** 일시정지 누적(초) — 벽시계 기준 별도 집계(2026-07-26 확정). */
    pauseSec: display.totals.pauseSec,
    /**
     * 사용자가 멈춘 일시정지(수동·화면 꺼짐)가 시작된 시각
     *
     * 휴식 화면이 쉰 시간을 세는 기준이다. 공부 중이거나 뽀모도로 휴식이면 null이다.
     */
    pausedSinceMs: phase.name === "studying" ? (pausedSnapshot?.sinceMs ?? null) : null,
    sessionState,
    /** 유예 중인가. 세션 상태가 집중일 때만 참이다. */
    grace: grace && sessionState.kind === "FOCUS",
    phase,
    /**
     * 세션이 어떻게 끝났는가 — 종료 전에는 `null`. 서버로 보내지 않는 **클라이언트 내부 값**이며
     * 종료 후 어떤 화면(S3-8 vs 일반 결과)을 보여줄지, S3-8 본문을 무엇으로 쓸지에만 쓴다.
     */
    endReason,
    cameraFacing,
    isCameraRunning,
    /**
     * `stream`은 실제 어댑터에만 있다(mock에는 없다) — 없으면 null이고, 그러면
     * CameraPreviewSurface가 목업 서피스를 그린다.
     * 재획득으로 스트림만 바뀔 수 있어 state다.
     */
    cameraStream,
    /** 지금 고른 과목 — 없으면 null(과목 없는 시간). */
    subjectSelection: subjectTracker.current?.subjectId ?? null,
    /**
     * 화면 표시용 과목 구간
     *
     * 지금 구간은 순공과 같은 시각에서 닫고, 경계는 1초 눈금에 맞춘 값이다.
     * 스냅샷과 제출은 ref에서 원래 시각으로 다시 읽는다.
     */
    subjectSegments: materializeSubjectSegments(
      snapSubjectTracker(subjectTracker, initial.startedAtMs),
      display.nowMs,
    ),
    /**
     * 화면 표시용 비공부 이벤트
     *
     * 화면이 과목별 시간을 서버와 같은 규칙으로 파생할 때 쓴다.
     * 서버가 준 이벤트 뒤에 이 타임라인을 잇고, 경계는 1초 눈금에 맞춘 값이다.
     */
    sessionEvents: buildEvents(
      snapStatusEvents(initial.priorEvents, initial.startedAtMs),
      snapTimeline(timeline, initial.startedAtMs),
      display.nowMs,
    ),
    selectSubject,
    startStudying,
    pause,
    resume,
    startBreak,
    endBreak,
    onReturnFromBackground,
    flipCamera,
    endAndSubmit,
  };
}

import { useId, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { createAmbientUsage } from "@/features/ambient-sound/ambientUsage";
import {
  type AmbientSoundControls,
  useAmbientSound,
} from "@/features/ambient-sound/useAmbientSound";
import { Stopwatch, TimerOpen } from "@/features/study-session/components/sessionIcons";
import { FOCUS_STATE } from "@/features/study-session/sessionState";
import type { StudyRoomPhase } from "@/features/study-session/useStudyRoomSession";
import { cn } from "@/lib/utils";

import { PcAmbientFlyout } from "./PcAmbientFlyout";
import type { PcToolsHost } from "./pcToolsHost";
import { RAIL_BUTTON_CLASS } from "./railButtonClass";
import { markStudyPanelEvent } from "./studyPanelEvents";

/** 공부 중에만 넘기는 타이머 입구. 패널을 닫을 때 포커스를 돌려줄 수 있게 누른 버튼을 받는다. */
export interface PcTimerActions {
  openTimer: (opener: HTMLElement) => void;
  openStopwatch: (opener: HTMLElement) => void;
}

// 막힌 버튼은 hover 바탕 없이 흐린 글자로 둔다.
const BLOCKED_CLASS =
  "aria-disabled:cursor-not-allowed aria-disabled:text-text-tertiary aria-disabled:hover:bg-transparent";
// 레일 오른쪽에 뜨는 안내 말풍선이다.
const HINT_CLASS =
  "pointer-events-none absolute top-1/2 left-full z-30 ml-3 hidden -translate-y-1/2 rounded-lg bg-foreground px-3 py-2 text-[13px] leading-5 whitespace-nowrap text-background shadow-sb-card group-focus-within:block group-hover:block";

/**
 * 타이머·스톱워치 레일 버튼
 *
 * 공부 전에는 막되 포커스는 받아, 올리거나 포커스하면 이유를 보이고 화면 낭독기는 설명으로 읽는다.
 * 타이머 패널은 플라이아웃과 함께 열려도 돼서, 이 버튼의 누름과 포커스는 열린 플라이아웃을 닫지 않게 표시한다.
 */
function RailTool({
  label,
  icon,
  hint,
  onOpen,
}: {
  label: string;
  icon: ReactNode;
  hint: string;
  onOpen: ((opener: HTMLElement) => void) | undefined;
}) {
  const hintId = useId();
  const blocked = onOpen === undefined;
  return (
    <div className="group relative">
      <button
        type="button"
        aria-disabled={blocked || undefined}
        aria-describedby={blocked ? hintId : undefined}
        onClick={(event) => onOpen?.(event.currentTarget)}
        onPointerDownCapture={(event) => markStudyPanelEvent(event.nativeEvent)}
        onFocusCapture={(event) => markStudyPanelEvent(event.nativeEvent)}
        className={cn(RAIL_BUTTON_CLASS, BLOCKED_CLASS)}
      >
        {icon}
        <span className="text-xs leading-4 font-semibold">{label}</span>
      </button>
      {blocked && (
        <span id={hintId} role="tooltip" className={HINT_CLASS}>
          {hint}
        </span>
      )}
    </div>
  );
}

/**
 * 레일의 배경음·타이머·스톱워치 버튼
 *
 * 홈과 세션 중 지금 그리는 쪽이 레일의 도구 자리로 보내, 공부를 시작해도 버튼은 늘 한 세트다.
 * 타이머 입구를 받지 않으면 공부 전이라 타이머·스톱워치를 막고 배경음 창에 안내를 보인다.
 */
export function PcRailTools({
  host,
  container,
  ambient,
  timer,
}: {
  host: PcToolsHost;
  /** 플라이아웃이 놓일 홈 상자 */
  container: HTMLElement | null;
  ambient: AmbientSoundControls;
  /** 공부 중에만 넘긴다. */
  timer?: PcTimerActions | undefined;
}) {
  const { t } = useTranslation(["study-session", "desktop"]);
  if (host.slot === null) return null;
  const hint = t("desktop:home.tools.needStudy");
  return createPortal(
    <>
      <PcAmbientFlyout
        container={container}
        open={host.flyout === "ambient"}
        onOpenChange={(open) => host.onFlyoutOpenChange("ambient", open)}
        studying={timer !== undefined}
        ambient={ambient}
      />
      <RailTool
        label={t("timerChip.timer")}
        icon={<TimerOpen aria-hidden="true" strokeWidth={1.5} className="size-5" />}
        hint={hint}
        onOpen={timer?.openTimer}
      />
      <RailTool
        label={t("timerChip.stopwatch")}
        icon={<Stopwatch aria-hidden="true" strokeWidth={1.5} className="size-5" />}
        hint={hint}
        onOpen={timer?.openStopwatch}
      />
    </>,
    host.slot,
  );
}

// 훅에는 대기 단계가 없어 아직 공부하지 않는 단계인 카운트다운을 넘긴다.
// 공부 중이 아니면 훅은 고른 조합을 저장만 하고 소리를 내지 않는다.
const BEFORE_STUDY_PHASE: StudyRoomPhase = { name: "counting" };

/**
 * 공부 전 레일 도구
 *
 * 세션이 없거나 세션을 준비하는 동안 홈이 그린다.
 * 배경음 창에서 고른 조합은 저장만 하고, 공부를 시작하면 세션이 그 조합을 읽어 튼다.
 */
export function PcIdleRailTools({
  host,
  container,
}: {
  host: PcToolsHost;
  container: HTMLElement | null;
}) {
  const [usage] = useState(() => createAmbientUsage(Date.now));
  const ambient = useAmbientSound({
    sessionState: FOCUS_STATE,
    phase: BEFORE_STUDY_PHASE,
    usage,
    roomType: "single",
  });
  return <PcRailTools host={host} container={container} ambient={ambient} />;
}

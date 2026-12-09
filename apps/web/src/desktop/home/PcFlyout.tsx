import type { CSSProperties, ReactNode } from "react";

import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { SessionPageOpenScope } from "@/features/study-session/components/SessionPage";
import { SIMPLE_BACKGROUND_COLOR } from "@/features/timer-background/timerBackground";

import { RAIL_BUTTON_CLASS } from "./railButtonClass";
import { isStudyPanelEvent } from "./studyPanelEvents";

// 세션 본문은 세션 변수로 칠해져서, PC 창은 그 변수를 홈 공부시간 패널과 같은 앱 테마 변수로 채운다.
// 값이 앱 테마 변수를 가리키므로 라이트·다크를 바꾸면 창도 따라 바뀐다.
export const PC_FLYOUT_SURFACE = {
  "--session-dialog-title": "var(--foreground)",
  "--session-dialog-body": "var(--muted-foreground)",
  "--session-sheet-line": "var(--border)",
  "--session-sheet-surface": "var(--bg-layer-2)",
  "--session-dialog-cancel-bg": "var(--bg-layer-2)",
  "--session-dialog-cancel-text": "var(--foreground)",
  // 툴팁 바탕이 밝아져서 글자도 앱 글자색으로 바꾼다.
  "--session-tooltip-text": "var(--foreground)",
  // 고른 칸 테두리와 고른 칩은 시안대로 브랜드색으로 칠한다.
  "--session-space-selected": "var(--primary)",
  "--session-space-on-selected": "var(--primary-foreground)",
  "--session-space-tile-line": "var(--border)",
  "--session-space-chip-line": "var(--border)",
  "--session-space-upload-line": "var(--border-strong)",
  "--session-space-tab-idle": "var(--text-tertiary)",
  // 라이트 테마에서는 바탕이 밝아 흰 반투명 꺼짐 트랙이 보이지 않아서 테마 색을 쓴다.
  "--session-switch-off": "var(--border-strong)",
  // 심플 미리보기 바탕은 테마 색이 아니라 심플 공간 자체의 색이다.
  "--session-simple-base": SIMPLE_BACKGROUND_COLOR,
} as unknown as CSSProperties;

/**
 * 레일 버튼과 비모달 플라이아웃 틀
 *
 * 공간과 배경음 창이 같은 자리·폭·모양을 쓴다.
 * 홈을 막지 않는 창이라 보조 기술에 모달로 알리지 않는다.
 * 포털 자리를 홈 상자로 받아 상자 기준으로 놓이고 끌어서 움직이는 패널보다 위 층에 그린다.
 * 바깥을 눌러 닫으면 누른 곳에 포커스를 두고, Esc·다시 누르기로 닫으면 레일 버튼으로 돌려준다.
 * 패널에서 시작한 누름과 포커스는 바깥으로 보지 않아, 패널을 끌거나 써도 창이 남는다.
 */
export function PcFlyout({
  label,
  icon,
  open,
  onOpenChange,
  container,
  children,
}: {
  label: string;
  icon: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  container: HTMLElement | null;
  children: ReactNode;
}) {
  return (
    <Dialog modal={false} open={open} onOpenChange={onOpenChange}>
      <DialogTrigger className={RAIL_BUTTON_CLASS}>
        {icon}
        <span className="text-xs leading-4 font-semibold">{label}</span>
      </DialogTrigger>
      <DialogContent
        container={container}
        showCloseButton={false}
        aria-modal={false}
        aria-describedby={undefined}
        onInteractOutside={(event) => {
          if (isStudyPanelEvent(event.detail.originalEvent)) event.preventDefault();
        }}
        style={PC_FLYOUT_SURFACE}
        // 레일(왼쪽 24 + 폭 88) 오른쪽 12px에서 시작해 상자 아래 16px까지 닿는다.
        className="absolute top-6 bottom-4 left-31 flex w-95 max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-xl border-0 bg-muted p-0 text-foreground shadow-sb-card sm:rounded-xl"
      >
        {/* 제목과 닫기 머리는 본문이 그리고, 그 제목이 창 이름이 된다. */}
        <SessionPageOpenScope open={open}>{children}</SessionPageOpenScope>
      </DialogContent>
    </Dialog>
  );
}

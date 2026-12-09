import { Image } from "lucide-react";
import { useTranslation } from "react-i18next";

import { SpaceContent } from "@/features/timer-background/components/SessionSpacePage";
import { useTimerBackground } from "@/features/timer-background/timerBackground";
import { PC_WATCH_VIEWPORT } from "@/features/timer-background/spaceFiles";
import { useSpaceSelection } from "@/features/timer-background/useSpaceSelection";
import type { WatcherControls } from "@/features/timer-background/watcher/useWatcher";
import { useUserId } from "@/lib/userId";

import { PcFlyout } from "./PcFlyout";

/**
 * 레일의 공간 버튼과 플라이아웃
 *
 * 세션 공간 페이지의 본문을 비모달 창에 담아 홈을 가리지 않고, 고른 공간을 바로 월페이퍼로 보인다.
 * 회원은 세션 화면과 같은 규칙으로 서버에도 저장하고 비회원은 기기에만 저장한다.
 * 열림은 홈이 들어 배경음 창과 하나만 열린다.
 */
export function PcSpaceFlyout({
  container,
  open,
  onOpenChange,
  watcher,
}: {
  container: HTMLElement | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 월페이퍼 감시 소리와 같은 음량 */
  watcher: Pick<WatcherControls, "level" | "setLevel" | "commitLevel" | "toggleMute">;
}) {
  const { t } = useTranslation("study-session");
  const applied = useTimerBackground();
  const userId = useUserId();
  // 홈에 늘 붙어 있어 회원이면 홈을 열 때 서버 공간으로 맞추고, 고르면 서버에도 저장한다.
  // 그래서 세션이 서버의 옛 값으로 덮지 않는다.
  // 월페이퍼와 같은 창 크기로 감독 파일을 받아 둔다.
  const { applySpace } = useSpaceSelection(userId, { viewport: PC_WATCH_VIEWPORT });
  return (
    <PcFlyout
      label={t("space.title")}
      icon={<Image aria-hidden="true" className="size-5" />}
      container={container}
      open={open}
      onOpenChange={onOpenChange}
    >
      <SpaceContent
        landscape={false}
        applied={applied}
        userId={userId}
        onApply={applySpace}
        volume={watcher.level}
        onVolumeChange={watcher.setLevel}
        onVolumeCommit={watcher.commitLevel}
        onToggleMute={watcher.toggleMute}
        // 월페이퍼는 반복 공간 소리를 내지 않아 음량은 감독 공간에서만 쓴다.
        loopSoundAvailable={false}
        surface="pc_home"
        closeButton
      />
    </PcFlyout>
  );
}

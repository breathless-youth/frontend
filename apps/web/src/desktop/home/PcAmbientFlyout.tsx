import { AudioLines } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { AmbientSoundContent } from "@/features/ambient-sound/components/AmbientSoundSheet";
import type { AmbientSoundControls } from "@/features/ambient-sound/useAmbientSound";

import { PcFlyout } from "./PcFlyout";

/**
 * 레일의 배경음 버튼과 플라이아웃
 *
 * 세션 배경음 페이지의 본문을 공간 창과 같은 자리·모양의 비모달 창에 담는다.
 * 공부 전에는 고른 조합을 저장만 해서 본문 위에 공부를 시작하면 들린다고 알린다.
 */
export function PcAmbientFlyout({
  container,
  open,
  onOpenChange,
  studying,
  ambient,
}: {
  container: HTMLElement | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  studying: boolean;
  ambient: AmbientSoundControls;
}) {
  const { t } = useTranslation(["ambient-sound", "desktop"]);
  const [tab, setTab] = useState<string | undefined>(undefined);
  return (
    <PcFlyout
      label={t("sheet.title")}
      icon={<AudioLines aria-hidden="true" className="size-5" />}
      container={container}
      open={open}
      onOpenChange={onOpenChange}
    >
      <AmbientSoundContent
        closeButton
        landscape={false}
        notice={
          studying ? undefined : (
            <p className="shrink-0 px-6 pb-2 text-[13px] leading-5 text-(--session-dialog-body)">
              {t("desktop:home.ambient.beforeStudy")}
            </p>
          )
        }
        catalog={ambient.catalog}
        mix={ambient.mix}
        duckEnabled={ambient.duckEnabled}
        blocked={ambient.blocked}
        canRestore={ambient.canRestore}
        tab={tab}
        onTabChange={setTab}
        onToggleSound={ambient.toggleSound}
        onChangeLevel={ambient.changeLevel}
        onSetDuckEnabled={ambient.setDuckEnabled}
        onToggleAll={ambient.toggleAll}
      />
    </PcFlyout>
  );
}

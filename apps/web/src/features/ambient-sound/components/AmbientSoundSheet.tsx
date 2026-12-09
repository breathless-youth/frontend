import { X } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { InfoTooltip } from "@/components/ui/InfoTooltip";
import { SheetClose, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SessionPage, SessionPageFooter } from "@/features/study-session/components/SessionPage";
import { cn } from "@/lib/utils";
import koAmbientSound from "@/locales/ko/ambient-sound.json";

import type { AmbientSound, SoundId } from "../catalog";
import type { Mix } from "../mix";
import { soundGroups } from "./soundGroups";
import { soundIcon } from "./soundIcons";
import { soundNote } from "./soundNotes";

export interface AmbientSoundContentProps {
  landscape: boolean;
  /** 페이지 아래 순공 타이머. PC 플라이아웃은 넘기지 않는다. */
  timer?: ReactNode;
  catalog: readonly AmbientSound[];
  mix: Mix;
  duckEnabled: boolean;
  /** 자동 재생 정책에 막혀 소리가 못 난 상태. 슬라이더를 움직이면 컨텍스트가 다시 살아난다. */
  blocked: boolean;
  canRestore: boolean;
  /** 열린 탭. 쓰는 쪽이 들어 창을 다시 열어도 고르던 탭이 남는다. */
  tab: string | undefined;
  onTabChange: (tab: string) => void;
  onToggleSound: (id: SoundId) => void;
  onChangeLevel: (id: SoundId, level: number) => void;
  onSetDuckEnabled: (enabled: boolean) => void;
  onToggleAll: () => void;
  /**
   * 머리를 뒤로 가기 대신 제목·안내·전체 스위치·닫기로 그린다.
   *
   * 옆에서 열리는 PC 창은 돌아갈 앞 화면이 없어 닫기로 둔다.
   */
  closeButton?: boolean;
  /** 머리 아래, 탭 위에 둘 안내 한 줄 */
  notice?: ReactNode;
}

export interface AmbientSoundSheetProps extends Omit<
  AmbientSoundContentProps,
  "timer" | "tab" | "onTabChange" | "closeButton" | "notice"
> {
  open: boolean;
  /** 페이지가 그려질 자리. 세션 서브트리의 요소여야 `--session-*` 변수가 풀린다. */
  container: HTMLElement | null;
  /**
   * 닫은 뒤 포커스를 돌려줄 요소.
   *
   * 진입 버튼이 세션 레이어 안에 따로 있어 Trigger 로 감쌀 수 없으므로, 돌려줄 자리를 직접 알려 준다.
   * 안 넘기면 포커스가 body 로 빠져 키보드 사용자가 처음부터 탭을 돌아야 한다.
   */
  returnFocus: () => HTMLElement | null;
  /** 페이지 아래 순공 타이머. */
  timer: ReactNode;
  onOpenChange: (open: boolean) => void;
}

type CataloguedSoundId = keyof typeof koAmbientSound.sounds;

/**
 * 문구 카탈로그에 이름이 있는 소리인지
 *
 * 소리 목록은 정적 JSON에서 오므로 카탈로그 키를 더하지 않은 새 소리는 JSON의 이름을 그대로 쓴다.
 */
function hasCatalogLabel(id: SoundId): id is CataloguedSoundId {
  return Object.hasOwn(koAmbientSound.sounds, id);
}

/**
 * 세션 툴팁 색
 *
 * `InfoTooltip` 기본색은 전역 토큰이라 세션 툴팁 색으로 덮는다.
 * 세션 화면은 흰 글자를 쓰고, 밝은 바탕에 놓이는 PC 창만 글자색 변수를 채운다.
 */
const SESSION_TOOLTIP_CLASS = "bg-(--session-dialog-cancel-bg) text-(--session-tooltip-text,white)";
// 말풍선 꼬리도 본문과 같은 세션 색으로 칠한다.
const SESSION_TOOLTIP_ARROW_CLASS = "fill-(--session-dialog-cancel-bg)";

/** 소리 이름 줄. 아이콘과 글자를 나란히 놓고 그 칸 전체가 켜고 끄는 버튼이다. */
function SoundRow({
  sound,
  icon,
  level,
  on,
  landscape,
  onToggle,
  onChangeLevel,
}: {
  sound: AmbientSound;
  icon: ReactNode;
  level: number;
  on: boolean;
  landscape: boolean;
  onToggle: () => void;
  onChangeLevel: (level: number) => void;
}) {
  const { t } = useTranslation("ambient-sound");
  const label = hasCatalogLabel(sound.id) ? t(`sounds.${sound.id}`) : sound.label;
  const note = soundNote(sound.id);
  // 켜고 끄는 버튼은 글자 폭만 차지하고, 가상 요소로 이름 칸 전체를 눌리게 넓힌다.
  // 그래야 안내 ⓘ를 글자 바로 뒤에 붙여도 줄 전체가 버튼인 채로 남는다.
  const name = (
    <div
      className={cn(
        "relative flex min-h-11 items-center",
        landscape ? "w-32.5 shrink-0 regular:w-37.5" : "min-w-0 flex-1",
      )}
    >
      <button
        type="button"
        aria-pressed={on}
        onClick={onToggle}
        className={cn(
          "flex min-h-11 min-w-0 items-center gap-2.5 text-left text-[15px] leading-5.5 after:absolute after:inset-0 after:content-['']",
          "transition-colors duration-200 active:opacity-80 motion-reduce:transition-none",
          "focus-visible:ring-2 focus-visible:ring-(--state-focus) focus-visible:outline-none",
          on ? "text-(--state-focus)" : "text-(--session-dialog-title)",
        )}
      >
        {icon}
        <span className="truncate">{label}</span>
      </button>
      {note && (
        // 오른쪽 여백을 아이콘 폭만큼 되돌려 ⓘ가 이름 칸을 넓히거나 글자를 줄이지 않게 한다.
        <span className="ml-1 -mr-4 flex shrink-0">
          <InfoTooltip
            label={t("row.aria.tooltip", { label })}
            side="top"
            contentClassName={SESSION_TOOLTIP_CLASS}
            arrowClassName={SESSION_TOOLTIP_ARROW_CLASS}
          >
            {note}
          </InfoTooltip>
        </span>
      )}
    </div>
  );
  // 슬라이더가 이름 칸의 넓힌 터치 영역보다 위에 그려져야 끝자락을 잡아도 슬라이더가 움직인다.
  const slider = (
    <input
      type="range"
      min={0}
      max={100}
      value={level}
      aria-label={t("row.aria.volume", { label })}
      onChange={(event) => onChangeLevel(Number(event.target.value))}
      className={cn(
        "relative min-h-11 accent-(--state-focus)",
        landscape ? "min-w-0 flex-1" : "-mt-2 w-full",
      )}
    />
  );

  if (landscape) {
    return (
      <li className="flex min-h-11 items-center gap-2.5 regular:min-h-12">
        {name}
        {slider}
      </li>
    );
  }
  return (
    <li className="flex flex-col">
      {name}
      {slider}
    </li>
  );
}

/** 머리의 안내 ⓘ와 전체 켜고 끄기 스위치 */
function AmbientHeaderControls({
  mix,
  canRestore,
  onToggleAll,
}: Pick<AmbientSoundContentProps, "mix" | "canRestore" | "onToggleAll">) {
  const { t } = useTranslation("ambient-sound");
  const allOn = Object.keys(mix).length > 0;
  return (
    // 글자와 ⓘ는 4px만 띄운다. ⓘ의 44px 터치 영역은 가상 요소라 간격을 밀지 않는다.
    // ⓘ와 스위치 사이는 두 터치 영역이 겹치지 않게 넓게 둔다.
    <div className="ml-1 flex items-center gap-5.5">
      <InfoTooltip
        label={t("sheet.aria.tooltip")}
        contentClassName={SESSION_TOOLTIP_CLASS}
        arrowClassName={SESSION_TOOLTIP_ARROW_CLASS}
      >
        {t("sheet.tooltip")}
      </InfoTooltip>
      <Switch
        checked={allOn}
        onCheckedChange={onToggleAll}
        disabled={!allOn && !canRestore}
        aria-label={t("sheet.aria.toggleAll")}
      />
    </div>
  );
}

/**
 * 배경음 조절 본문
 *
 * 세션 배경음 페이지와 PC 배경음 창이 같은 목록과 조작을 쓴다.
 * 색은 모두 `--session-*` 변수로 읽어, 세션 화면에서는 세션 색으로, PC 창에서는 앱 테마 색으로 칠해진다.
 * 켜진 소리는 집중 색으로 물든다.
 * 목록은 방향과 관계없이 묶음별 탭으로 나눈다.
 * 가로에서는 폭이 남아 소리 줄을 두 열로 채우고, 한 줄에 이름과 슬라이더를 나란히 둔다.
 * 두 열은 행 단위로 채워 읽는 순서와 포커스 순서가 같다.
 * 묶는 기준은 `soundGroups.ts` 에 있다.
 */
export function AmbientSoundContent({
  landscape,
  timer,
  catalog,
  mix,
  duckEnabled,
  blocked,
  canRestore,
  tab,
  onTabChange,
  onToggleSound,
  onChangeLevel,
  onSetDuckEnabled,
  onToggleAll,
  closeButton = false,
  notice,
}: AmbientSoundContentProps) {
  const { t } = useTranslation(["ambient-sound", "common"]);
  const groups = soundGroups(catalog);
  const activeTab = tab ?? groups[0]?.id;

  const rows = (sounds: readonly AmbientSound[]) => (
    <ul
      className={
        landscape
          ? "grid grid-cols-2 gap-x-6 gap-y-0.75 regular:gap-x-10 regular:gap-y-1"
          : "flex flex-col"
      }
    >
      {sounds.map((sound) => {
        const Icon = soundIcon(sound.id);
        return (
          <SoundRow
            key={sound.id}
            sound={sound}
            icon={<Icon size={20} aria-hidden="true" className="shrink-0" />}
            level={mix[sound.id] ?? 0}
            on={sound.id in mix}
            landscape={landscape}
            onToggle={() => onToggleSound(sound.id)}
            onChangeLevel={(level) => onChangeLevel(sound.id, level)}
          />
        );
      })}
    </ul>
  );

  const duckRow = (
    <div className="flex min-h-11 items-center gap-5.5">
      <span className="flex items-center gap-1 text-[15px] leading-5.5 text-(--session-dialog-title)">
        {t("duck.label")}
        <InfoTooltip
          label={t("duck.aria.tooltip")}
          side="top"
          contentClassName={SESSION_TOOLTIP_CLASS}
          arrowClassName={SESSION_TOOLTIP_ARROW_CLASS}
        >
          {t("duck.tooltip")}
        </InfoTooltip>
      </span>
      <Switch
        checked={duckEnabled}
        onCheckedChange={onSetDuckEnabled}
        aria-label={t("duck.label")}
      />
    </div>
  );

  return (
    <>
      {closeButton && (
        <div className="flex h-13 shrink-0 items-center pr-1 pl-6">
          <SheetTitle className="truncate text-[17px] leading-5.25 font-bold tracking-normal text-(--session-dialog-title)">
            {t("sheet.title")}
          </SheetTitle>
          <AmbientHeaderControls mix={mix} canRestore={canRestore} onToggleAll={onToggleAll} />
          <SheetClose
            aria-label={t("common:actions.close")}
            className="ml-auto flex size-11 shrink-0 items-center justify-center text-(--session-dialog-title) focus-visible:ring-2 focus-visible:ring-(--state-focus) focus-visible:outline-none rounded-full transition-colors duration-150 hover:bg-bg-layer-2 motion-reduce:transition-none"
          >
            <X className="size-5" aria-hidden="true" />
          </SheetClose>
        </div>
      )}
      {notice}
      <Tabs
        value={activeTab}
        onValueChange={onTabChange}
        className={cn(
          // 머리 아래 여백과 탭의 누르는 높이가 겹쳐 넓어 보여서, 뒤로 가기의 누르는 자리 바로 아래까지 올린다.
          "-mt-1 flex min-h-0 flex-1 flex-col gap-4",
          landscape ? "-mt-3" : "px-6",
        )}
      >
        <TabsList className="shrink-0">
          {groups.map((group) => (
            <TabsTrigger
              key={group.id}
              value={group.id}
              className="flex-1 justify-center text-(--session-space-tab-idle) data-[state=active]:border-(--state-focus) data-[state=active]:text-(--session-dialog-title)"
            >
              {group.label}
              <span className="text-[13px] tabular-nums opacity-60">{group.sounds.length}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        {groups.map((group) => (
          <TabsContent
            key={group.id}
            value={group.id}
            className="mt-0 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-2"
          >
            {rows(group.sounds)}
          </TabsContent>
        ))}
      </Tabs>
      {catalog.length === 0 && (
        <p
          className={cn(
            "shrink-0 text-[13px] leading-5 text-(--session-dialog-body)",
            !landscape && "px-6",
          )}
        >
          {t("sheet.loadFailed")}
        </p>
      )}
      {blocked && (
        <p
          className={cn(
            "shrink-0 text-[13px] leading-5 text-(--session-dialog-body)",
            !landscape && "px-6",
          )}
        >
          {t("sheet.blocked")}
        </p>
      )}

      <SessionPageFooter landscape={landscape} leading={duckRow} timer={timer} />
    </>
  );
}

/**
 * 배경음 조절 페이지
 *
 * 포털은 반드시 세션 서브트리 안으로 보낸다.
 * `--session-*` 변수가 `main` 에만 주입돼 `document.body` 로 나가면 색이 통째로 빠지기 때문이다.
 * 카메라 위에 뜨므로 라이트·다크 테마를 따르지 않고 항상 `--session-*` 를 읽는다.
 * 페이지는 닫히면 내용을 그리지 않아, 고르던 탭은 이 컴포넌트가 들어 다시 열어도 남긴다.
 */
export function AmbientSoundSheet({
  open,
  container,
  returnFocus,
  onOpenChange,
  ...content
}: AmbientSoundSheetProps) {
  const { t } = useTranslation("ambient-sound");
  const [tab, setTab] = useState<string | undefined>(undefined);
  return (
    <SessionPage
      open={open}
      onOpenChange={onOpenChange}
      container={container}
      returnFocus={returnFocus}
      title={t("sheet.title")}
      landscape={content.landscape}
      headerExtras={
        <AmbientHeaderControls
          mix={content.mix}
          canRestore={content.canRestore}
          onToggleAll={content.onToggleAll}
        />
      }
    >
      <AmbientSoundContent {...content} tab={tab} onTabChange={setTab} />
    </SessionPage>
  );
}

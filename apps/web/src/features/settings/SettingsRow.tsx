import { ChevronRight, Copy, ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

import { PermissionToggle } from "./PermissionToggle";

/**
 * S6 설정의 리스트 행 (Figma `Settings / Row` 43:117).
 *
 * Figma의 5개 variant(`Toggle`·`ChevronSub`·`Chevron`·`External`·`Value`)는 여기서
 * **트레일링 4종 × 보조 문구 유무**로 표현된다 — `ChevronSub`는 `chevron` + `sublabel`이다.
 *
 * 행 사이 1px 헤어라인은 **행이 아니라 카드가 그린다**(Figma 컴포넌트 설명: "행 사이 1px
 * 헤어라인은 화면에서 배치") — `SettingsSection` 참고.
 *
 * 높이를 고정하지 않는다. Figma 실측(47 / 59 / 65px)은 py 14px + 콘텐츠 높이의 결과이고,
 * 시스템 폰트 확대 시 행이 함께 늘어나야 문구가 잘리지 않는다.
 */

export type SettingsRowTrailing =
  /** OS 카메라 권한 상태 표시(조작 불가). */
  | { kind: "toggle"; granted: boolean }
  /** 앱 내 이동. */
  | { kind: "chevron" }
  /** 앱 밖(외부 브라우저)으로 나감. */
  | { kind: "external" }
  /** 값 표시만 — 누를 수 없다. */
  | { kind: "value"; value: string }
  /** 값 표시 + 앱 내 이동. 값도 접근성 라벨에 잇는다. */
  | { kind: "valueChevron"; value: string }
  /** 값 표시 + 복사 버튼. 버전 정보 행이 쓴다. */
  | { kind: "copy"; value: string; onCopy: () => void };

type SettingsRowProps = {
  label: string;
  /** 라벨 아래 보조 문구. 폰트 확대 시 두 줄이 될 수 있어 줄바꿈을 막지 않는다. */
  sublabel?: string;
  /** 트레일링 앞에 붙는 알약. 화면에만 두면 스크린리더가 못 읽으므로 접근성 라벨에도 잇는다. */
  badge?: string;
  /** 생략하면 트레일링 자리를 비운다 — 상태를 아직 모르는 행(카메라 권한 조회 전)이 쓴다. */
  trailing?: SettingsRowTrailing;
  /**
   * 클릭 동작. **넘기지 않으면 행이 button으로 노출되지 않는다** — 목적지가 확정되지 않은 행을
   * 버튼처럼 읽어주면 스크린리더 사용자에게 없는 화면을 있다고 말하는 셈이다
   * (S1 홈 `StatCard`·S5 세션 아이템과 같은 방어 규칙).
   */
  onPress?: () => void;
  /**
   * 지정하지 않으면 `label`(+ `sublabel`)을 합성해 쓴다. 상태를 함께 읽어야 하는
   * 행(카메라 권한)만 넘긴다.
   *
   * ⚠️ 합성이 필요한 이유: button 전체가 하나의 접근성 요소로 읽히는데, `aria-label`을
   * 명시하면 자식 텍스트를 순회해 만들던 기본 라벨이 통째로 덮어써진다. 라벨만 넘기면
   * `sublabel`이 화면에는 보이지만 스크린리더에서는 사라진다.
   */
  accessibilityLabel?: string;
  /**
   * 지금은 누를 수 없는 행.
   * 버튼은 그대로 두어 포커스와 읽기는 유지하고 누름만 막는다.
   */
  disabled?: boolean;
};

/** 최소 44px 터치 타겟 — 실측 높이(47/59/65)가 이미 넘지만 폰트 축소 상황의 바닥값으로 둔다. */
const ROW_CLASS_NAME = "min-h-11 flex w-full flex-row items-center justify-between gap-3 py-3.5";

function RowTrailing({ trailing }: { trailing: SettingsRowTrailing }) {
  const { t } = useTranslation("settings");
  switch (trailing.kind) {
    case "toggle":
      return <PermissionToggle granted={trailing.granted} />;
    // 손으로 그린 SVG는 획 색 #8B95A1을 하드코딩해 다크에서 밝게 남았다. lucide는 currentColor라
    // 부모의 text-text-tertiary 토큰을 따른다.
    case "chevron":
      return <ChevronRight size={20} className="text-text-tertiary shrink-0" aria-hidden="true" />;
    case "external":
      return <ExternalLink size={16} className="text-text-tertiary shrink-0" aria-hidden="true" />;
    case "value":
      return (
        <span className="text-text-tertiary shrink-0 text-[15px] leading-4.5">
          {trailing.value}
        </span>
      );
    case "valueChevron":
      return (
        <span className="flex shrink-0 items-center gap-1">
          <span className="text-text-tertiary text-[15px] leading-4.5">{trailing.value}</span>
          <ChevronRight size={20} className="text-text-tertiary shrink-0" aria-hidden="true" />
        </span>
      );
    case "copy":
      return (
        <span className="flex shrink-0 items-center gap-2">
          <span className="text-text-tertiary text-[15px] leading-4.5">{trailing.value}</span>
          <button
            type="button"
            onClick={trailing.onCopy}
            aria-label={t("row.aria.copy", { value: trailing.value })}
            // 아이콘은 16이지만 히트 영역은 44 — 세로 음수 마진으로 행 높이는 늘리지 않는다.
            className="text-text-tertiary relative mr-0.5 flex size-4 items-center justify-center rounded-full after:absolute after:-inset-3.5 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--state-focus)"
          >
            <Copy size={16} aria-hidden="true" />
          </button>
        </span>
      );
  }
}

export function SettingsRow({
  label,
  sublabel,
  badge,
  trailing,
  onPress,
  accessibilityLabel,
  disabled = false,
}: SettingsRowProps) {
  const content = (
    <>
      {/* `shrink`가 있어야 라벨이 길어질 때 트레일링을 밀어내지 않고 접힌다.
          flex 자식은 기본 `min-width: auto`라 콘텐츠 너비 밑으로 줄지 않으므로,
          `min-w-0`이 없으면 `shrink`가 있어도 실제로 압축되지 않아 긴 버전 값
          (`26.36.3 / 26.37.0`처럼 늘어난 표기)이 큰 시스템 폰트 배율에서 행 밖으로 밀린다. */}
      <div className="flex min-w-0 shrink flex-col items-start gap-0.75">
        <span className="text-foreground text-base leading-4.75">{label}</span>
        {sublabel !== undefined && (
          <span className="text-text-tertiary text-xs leading-3.75">{sublabel}</span>
        )}
      </div>
      {badge === undefined ? (
        trailing !== undefined && <RowTrailing trailing={trailing} />
      ) : (
        <span className="flex shrink-0 items-center gap-2.5">
          <Badge variant="elevated" className="px-2 py-0.5 text-[11px] leading-3.25">
            {badge}
          </Badge>
          {trailing !== undefined && <RowTrailing trailing={trailing} />}
        </span>
      )}
    </>
  );

  if (onPress === undefined) {
    return <div className={ROW_CLASS_NAME}>{content}</div>;
  }

  return (
    <button
      type="button"
      // disabled 속성은 포커스와 읽기까지 빼므로 aria-disabled로 누름만 막는다.
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onPress}
      aria-label={
        accessibilityLabel ??
        [label, badge, sublabel, trailing?.kind === "valueChevron" ? trailing.value : undefined]
          .filter((part) => part !== undefined)
          .join(", ")
      }
      className={cn(ROW_CLASS_NAME, disabled && "opacity-40")}
    >
      {content}
    </button>
  );
}

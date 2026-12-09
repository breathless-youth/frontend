import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Dialog, DialogContent } from "@/components/ui/dialog";

import type { AmbientSound } from "../../catalog";
import { AmbientSoundContent } from "../AmbientSoundSheet";
import type { AmbientSoundContentProps } from "../AmbientSoundSheet";

const catalog: AmbientSound[] = [
  { id: "white", kind: "synth", label: "백색소음" },
  { id: "rain", kind: "file", label: "빗소리", file: "rain.mp3" },
];

function renderContent(overrides: Partial<AmbientSoundContentProps> = {}) {
  const onOpenChange = vi.fn();
  render(
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} aria-describedby={undefined}>
        <AmbientSoundContent
          landscape={false}
          catalog={catalog}
          mix={{}}
          duckEnabled
          blocked={false}
          canRestore={false}
          tab={undefined}
          onTabChange={vi.fn()}
          onToggleSound={vi.fn()}
          onChangeLevel={vi.fn()}
          onSetDuckEnabled={vi.fn()}
          onToggleAll={vi.fn()}
          closeButton
          {...overrides}
        />
      </DialogContent>
    </Dialog>,
  );
  return { onOpenChange };
}

describe("AmbientSoundContent 닫기 머리", () => {
  it("제목이 창 이름이 되고, 뒤로 가기 대신 전체 스위치와 닫기 버튼을 두며 닫기를 누르면 닫힌다", async () => {
    const { onOpenChange } = renderContent();

    expect(screen.getByRole("dialog", { name: "배경음" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "배경음" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "뒤로 가기" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "닫기" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("안내를 넘기면 머리 아래, 탭 위에 보인다", () => {
    renderContent({ notice: <p>공부 전 안내</p> });

    const notice = screen.getByText("공부 전 안내");
    const tabs = screen.getByRole("tablist");
    expect(notice.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("탭 글자는 공간 탭과 같은 세션 변수로 칠한다", () => {
    renderContent();

    for (const tab of screen.getAllByRole("tab")) {
      expect(tab).toHaveClass("text-(--session-space-tab-idle)");
    }
  });

  it("고른 탭은 쓰는 쪽에 알리고 넘겨받은 탭을 연다", async () => {
    const onTabChange = vi.fn();
    renderContent({ onTabChange, tab: "noise" });

    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(/노이즈/);
    await userEvent.click(screen.getByRole("tab", { name: /배경 소리/ }));

    expect(onTabChange).toHaveBeenCalled();
  });
});

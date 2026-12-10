import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { MASCOT_CELL } from "@/features/study-session/mascot/mascotExpression";
import i18n from "@/lib/i18n";

import { PcPopOut, popOutClock, type PcPopOutProps } from "../PcPopOut";

describe("popOutClock", () => {
  const base = { focusSec: 100, studySec: 160 };
  it("카메라가 켜져 있으면 순공을 보이고 집중일 때만 흐른다", () => {
    expect(popOutClock({ ...base, cameraOn: true, state: { kind: "FOCUS" } })).toEqual({
      seconds: 100,
      stopped: false,
    });
    expect(
      popOutClock({ ...base, cameraOn: true, state: { kind: "DISTRACTION", trigger: "PHONE" } }),
    ).toEqual({ seconds: 100, stopped: true });
    expect(
      popOutClock({ ...base, cameraOn: true, state: { kind: "PAUSE", trigger: "MANUAL" } }),
    ).toEqual({ seconds: 100, stopped: true });
  });
  it("카메라가 꺼져 있으면 공부시간을 보이고 일시정지에만 멈춘다", () => {
    expect(popOutClock({ ...base, cameraOn: false, state: { kind: "FOCUS" } })).toEqual({
      seconds: 160,
      stopped: false,
    });
    expect(
      popOutClock({ ...base, cameraOn: false, state: { kind: "PAUSE", trigger: "MANUAL" } }),
    ).toEqual({ seconds: 160, stopped: true });
  });
});

// jsdom에는 Web Animations API와 matchMedia가 없어서 마스코트는 움직임 없이 칸만 바꾼다.
function renderPopOut(overrides: Partial<PcPopOutProps> = {}) {
  const props: PcPopOutProps = {
    state: { kind: "FOCUS" },
    seconds: 2533,
    stopped: false,
    subjectName: "수학",
    onTogglePause: vi.fn(),
    onExpandedChange: vi.fn(),
    ...overrides,
  };
  const { container, rerender } = render(<PcPopOut {...props} />);
  return { props, container, rerender };
}

describe("PcPopOut", () => {
  it("미니 모드는 시간과 집중 문구를 보이고 일시정지 버튼은 없다", () => {
    renderPopOut();
    expect(screen.getByText("00:42:13")).toHaveClass("text-white");
    expect(screen.getByRole("status")).toHaveTextContent(i18n.t("desktop:session.popOut.focus"));
    expect(screen.queryByRole("button", { name: i18n.t("desktop:session.pause") })).toBeNull();
  });

  it("비집중이면 원인과 상관없이 자동 멈춤이고 멈춘 숫자는 회색이다", () => {
    renderPopOut({ state: { kind: "DISTRACTION", trigger: "AWAY" }, stopped: true });
    expect(screen.getByRole("status")).toHaveTextContent(i18n.t("desktop:session.popOut.distract"));
    expect(screen.getByText("00:42:13")).toHaveClass("text-text-tertiary");
  });

  it("일시정지면 일시정지 문구와 실루엣 마스코트를 보인다", () => {
    const { container } = renderPopOut({
      state: { kind: "PAUSE", trigger: "MANUAL" },
      stopped: true,
    });
    expect(screen.getByRole("status")).toHaveTextContent(i18n.t("desktop:session.popOut.pause"));
    const sheet = container.querySelector("img") as HTMLImageElement;
    expect(sheet.style.getPropertyValue("--mascot-cell")).toBe(String(MASCOT_CELL.silhouette));
  });

  it("펼치기를 누르면 알리고 과목과 일시정지 버튼과 접기를 보인다", async () => {
    const { props } = renderPopOut();
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.expand") }),
    );
    expect(props.onExpandedChange).toHaveBeenCalledWith(true);
    expect(screen.getByText("수학")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: i18n.t("desktop:session.pause") }));
    expect(props.onTogglePause).toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.collapse") }),
    );
    expect(props.onExpandedChange).toHaveBeenLastCalledWith(false);
    expect(screen.queryByText("수학")).toBeNull();
  });

  it("일시정지 중 펼친 모드는 계속하기 버튼을 보인다", async () => {
    renderPopOut({ state: { kind: "PAUSE", trigger: "MANUAL" }, stopped: true });
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.expand") }),
    );
    expect(
      screen.getByRole("button", { name: i18n.t("desktop:session.resume") }),
    ).toBeInTheDocument();
  });

  it("과목이 없으면 펼친 모드에 과목 자리를 그리지 않는다", async () => {
    renderPopOut({ subjectName: null });
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.expand") }),
    );
    expect(screen.queryByText("수학")).toBeNull();
    expect(
      screen.getByRole("button", { name: i18n.t("desktop:session.pause") }),
    ).toBeInTheDocument();
  });

  it("비집중이어도 마스코트는 실루엣이 아니라 집중 칸이다", () => {
    const { container } = renderPopOut({
      state: { kind: "DISTRACTION", trigger: "AWAY" },
      stopped: true,
    });
    const sheet = container.querySelector("img") as HTMLImageElement;
    expect(sheet.style.getPropertyValue("--mascot-cell")).toBe(String(MASCOT_CELL.focus));
  });

  it("펼치면 접기에, 접으면 펼치기에 포커스가 간다", async () => {
    renderPopOut();
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.expand") }),
    );
    expect(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.collapse") }),
    ).toHaveFocus();
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.collapse") }),
    );
    expect(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.expand") }),
    ).toHaveFocus();
  });

  it("펼친 뒤 숫자가 바뀌어 다시 그려져도 일시정지 버튼의 포커스를 빼앗지 않는다", async () => {
    const { props, rerender } = renderPopOut();
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.expand") }),
    );
    const pause = screen.getByRole("button", { name: i18n.t("desktop:session.pause") });
    pause.focus();
    rerender(<PcPopOut {...props} seconds={props.seconds + 1} />);
    expect(pause).toHaveFocus();
  });
});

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

// jsdom에는 MediaStream이 없어서 영상 요소에 붙일 값만 흉내 낸다.
const fakeStream = { getTracks: () => [], getVideoTracks: () => [] } as unknown as MediaStream;

// jsdom에는 Web Animations API와 matchMedia가 없어서 마스코트는 움직임 없이 칸만 바꾼다.
function renderPopOut(overrides: Partial<PcPopOutProps> = {}) {
  const props: PcPopOutProps = {
    state: { kind: "FOCUS" },
    seconds: 2533,
    stopped: false,
    cameraOn: false,
    stream: null,
    facing: "front",
    onTogglePause: vi.fn(),
    onExpandedChange: vi.fn(),
    ...overrides,
  };
  const { container, rerender } = render(<PcPopOut {...props} />);
  return { props, container, rerender };
}

describe("PcPopOut", () => {
  it("창을 늘여도 내용은 미니 크기 그대로다", () => {
    renderPopOut();
    const button = screen.getByRole("button", { name: i18n.t("desktop:session.popOut.expand") });
    expect(button.parentElement).toHaveClass("relative", "w-60", "h-22");
    expect(button.parentElement).not.toHaveClass("flex-1");
  });

  it("펼친 모드의 영상은 여백과 둥근 모서리 없이 내용 폭을 채운다", async () => {
    const { container } = renderPopOut({ cameraOn: true, stream: fakeStream });
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.expand") }),
    );
    const surface = container.querySelector("[data-session-surface='camera']")!;
    expect(surface).toHaveClass("w-full", "aspect-4/3");
    expect(surface.className).not.toMatch(/rounded/);
    const content = surface.parentElement!.parentElement!;
    expect(content).toHaveClass("w-80");
    expect(content.className).not.toMatch(/(^|\s)(p|px|pt)-\d|flex-1/);
  });

  it("카메라가 켜져 있으면 마스코트를 영상 왼쪽 아래에 얹고 시간 옆에 둥근 일시정지와 접기를 둔다", async () => {
    const { container } = renderPopOut({ cameraOn: true, stream: fakeStream });
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.expand") }),
    );
    const videoBox = container.querySelector("[data-session-surface='camera']")!.parentElement!;
    const mascot = container.querySelector("img")!.parentElement!;
    expect(videoBox).toHaveClass("relative");
    expect(videoBox).toContainElement(mascot);
    expect(mascot).toHaveClass("absolute", "left-1.5", "bottom-1.5", "translate-y-0");
    expect(mascot.className).not.toMatch(/(^|\s)(static|top-1\/2)(\s|$)/);

    const pause = screen.getByRole("button", { name: i18n.t("desktop:session.pause") });
    expect(pause).toHaveTextContent(/^$/);
    expect(pause).toHaveClass("size-12", "rounded-full");
    const collapse = screen.getByRole("button", {
      name: i18n.t("desktop:session.popOut.collapse"),
    });
    const row = videoBox.nextElementSibling!;
    expect(row).toHaveClass("py-4", "items-center");
    expect(row).toContainElement(screen.getByText("00:42:13"));
    expect(row).toContainElement(pause);
    expect(row).toContainElement(collapse);
    expect(row).not.toContainElement(mascot);
  });

  it("카메라가 켜져 있는데 스트림이 없으면 영상 자리를 같은 크기의 빈 상자로 두고 카메라 배치를 지킨다", async () => {
    const { container } = renderPopOut({
      state: { kind: "PAUSE", trigger: "MANUAL" },
      stopped: true,
      cameraOn: true,
      stream: null,
    });
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.expand") }),
    );
    expect(container.querySelector("video")).toBeNull();
    const mascot = container.querySelector("img")!.parentElement!;
    expect(mascot).toHaveClass("absolute", "left-1.5", "bottom-1.5");
    const videoBox = mascot.parentElement!;
    expect(videoBox.firstElementChild).toHaveClass("aspect-4/3", "w-full");
    expect(videoBox.parentElement).toHaveClass("w-80");
    expect(videoBox.parentElement).not.toHaveClass("w-86");
    const row = videoBox.nextElementSibling!;
    expect(row).toHaveClass("py-4");
    expect(row).not.toContainElement(mascot);
    expect(row).toContainElement(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.collapse") }),
    );
  });

  it("카메라가 꺼져 있으면 마스코트와 시간과 두 버튼을 한 줄에 둔다", async () => {
    const { container } = renderPopOut();
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.expand") }),
    );
    expect(container.querySelector("video")).toBeNull();
    const mascot = container.querySelector("img")!.parentElement!;
    const row = mascot.parentElement!;
    expect(row).toContainElement(screen.getByText("00:42:13"));
    expect(row).toContainElement(
      screen.getByRole("button", { name: i18n.t("desktop:session.pause") }),
    );
    expect(row).toContainElement(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.collapse") }),
    );
  });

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

  it("펼치기를 누르면 알리고 일시정지 버튼과 접기를 보인다", async () => {
    const { props } = renderPopOut();
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.expand") }),
    );
    expect(props.onExpandedChange).toHaveBeenCalledWith(true);
    await userEvent.click(screen.getByRole("button", { name: i18n.t("desktop:session.pause") }));
    expect(props.onTogglePause).toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.collapse") }),
    );
    expect(props.onExpandedChange).toHaveBeenLastCalledWith(false);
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

  it("카메라가 켜져 있으면 펼친 모드 위에 거울 반전한 영상을 두고 아래에 시간과 상태 문구를 둔다", async () => {
    const { container } = renderPopOut({ cameraOn: true, stream: fakeStream });
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.expand") }),
    );
    const video = container.querySelector("video");
    expect(video).not.toBeNull();
    expect(video).toHaveClass("scale-x-[-1]");
    expect(screen.getByText("00:42:13")).toHaveClass("text-2xl");
    expect(screen.getByRole("status")).toHaveTextContent(i18n.t("desktop:session.popOut.focus"));
  });

  it("카메라가 꺼져 있으면 펼친 모드에 영상을 그리지 않는다", async () => {
    const { container } = renderPopOut();
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.expand") }),
    );
    expect(container.querySelector("video")).toBeNull();
    expect(screen.getByText("00:42:13")).toHaveClass("text-2xl");
  });

  it("일시정지와 접기는 같은 모양의 둥근 아이콘 버튼이다", async () => {
    renderPopOut({ state: { kind: "PAUSE", trigger: "MANUAL" }, stopped: true });
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.expand") }),
    );
    const resume = screen.getByRole("button", { name: i18n.t("desktop:session.resume") });
    expect(resume).toHaveClass("size-12", "rounded-full", "p-0");
    expect(resume).toHaveTextContent(/^$/);
    expect(
      screen.getByRole("button", { name: i18n.t("desktop:session.popOut.collapse") }),
    ).toHaveClass("size-12");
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

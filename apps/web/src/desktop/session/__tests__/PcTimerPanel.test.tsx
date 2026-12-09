import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useMultiTimer } from "@/features/multi-timer/useMultiTimer";
import { FOCUS_STATE } from "@/features/study-session/sessionState";

import { isStudyPanelEvent } from "../../home/studyPanelEvents";
import { PcTimerPanel } from "../PcTimerPanel";

const alarm = { prime: vi.fn(), play: vi.fn(), dispose: vi.fn() };

function Harness({ onClose }: { onClose: () => void }) {
  const timer = useMultiTimer({
    sessionState: FOCUS_STATE,
    studying: true,
    onStartBreak: vi.fn(),
    onEndBreak: vi.fn(),
    onResumeSession: vi.fn(),
    alarm,
  });
  return (
    <div className="relative">
      <button type="button" onClick={() => timer.open("timer")}>
        타이머 열기
      </button>
      <button type="button" onClick={() => timer.open("stopwatch")}>
        스톱워치 열기
      </button>
      {timer.mode !== null && (
        <PcTimerPanel
          timer={timer}
          mode={timer.mode}
          layer={10}
          onActivate={vi.fn()}
          onClose={onClose}
        />
      )}
    </div>
  );
}

function renderPanel() {
  const onClose = vi.fn();
  render(<Harness onClose={onClose} />);
  return { onClose };
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const panel = (name: "타이머" | "스톱워치") => screen.queryByRole("region", { name });

// 시간 옆 둥근 버튼은 글자 없이 아이콘과 접근성 이름만 가진다.
function roundButton(scope: Pick<typeof screen, "getByRole">, name: string) {
  const button = scope.getByRole("button", { name });
  expect(button.textContent).toBe("");
  return button;
}

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("PcTimerPanel", () => {
  it("시작 전에는 휠·알림음·취소·시작을 보이고, 시작하면 남은 시간과 둥근 멈춤 버튼만 남는다", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "타이머 열기" }));

    const timerPanel = within(panel("타이머")!);
    expect(timerPanel.getByRole("spinbutton", { name: "분" })).toBeInTheDocument();
    expect(timerPanel.getByRole("switch")).toBeInTheDocument();
    expect(timerPanel.getByRole("button", { name: "취소" })).toBeInTheDocument();

    fireEvent.click(timerPanel.getByRole("button", { name: "30분 시작" }));

    expect(timerPanel.getByRole("timer", { name: "남은 시간" })).toHaveTextContent("30:00");
    expect(timerPanel.getByText("/ 30:00")).toBeInTheDocument();
    roundButton(timerPanel, "멈춤");
    expect(timerPanel.queryByRole("button", { name: "끄기" })).toBeNull();
    expect(timerPanel.queryByText("멈춤")).toBeNull();
  });

  it("남은 시간이 1초마다 줄고, 둥근 버튼으로 멈추면 서고 계속하면 다시 흐른다", async () => {
    vi.useFakeTimers();
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "타이머 열기" }));
    fireEvent.click(screen.getByRole("button", { name: "30분 시작" }));

    await advance(1000);
    expect(screen.getByRole("timer")).toHaveTextContent("29:59");

    fireEvent.click(roundButton(screen, "멈춤"));
    await advance(3000);
    expect(screen.getByRole("timer")).toHaveTextContent("29:59");

    fireEvent.click(roundButton(screen, "계속"));
    await advance(1000);
    expect(screen.getByRole("timer")).toHaveTextContent("29:58");
    roundButton(screen, "멈춤");
  });

  it("시작 전에 취소하면 시작 전 타이머를 끄고 패널을 닫는다", () => {
    const { onClose } = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "타이머 열기" }));

    fireEvent.click(screen.getByRole("button", { name: "취소" }));

    expect(onClose).toHaveBeenCalledOnce();
    expect(panel("타이머")).toBeNull();
  });

  it("스톱워치는 00:00과 둥근 시작 버튼으로 열리고, 누르면 흐르며 전체 시간 줄이 없다", async () => {
    vi.useFakeTimers();
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "스톱워치 열기" }));

    const stopwatch = within(panel("스톱워치")!);
    expect(stopwatch.getByRole("timer", { name: "흐른 시간" })).toHaveTextContent("00:00");
    expect(stopwatch.queryByText(/^\//)).toBeNull();
    await advance(2000);
    expect(stopwatch.getByRole("timer")).toHaveTextContent("00:00");

    fireEvent.click(roundButton(stopwatch, "시작"));
    await advance(2000);
    expect(stopwatch.getByRole("timer")).toHaveTextContent("00:02");
  });

  it("접으면 본문을 숨기고 머리줄에 시간이 남는다", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "타이머 열기" }));
    fireEvent.click(screen.getByRole("button", { name: "30분 시작" }));

    fireEvent.click(screen.getByRole("button", { name: "타이머 패널 접기" }));

    const header = within(screen.getByRole("group", { name: /타이머 패널/ }));
    expect(header.getByText("30:00")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "멈춤" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "타이머 패널 펼치기" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("닫기는 onClose만 부르고, 타이머를 끄는 일은 패널을 연 쪽에 맡긴다", () => {
    const { onClose } = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "타이머 열기" }));
    fireEvent.click(screen.getByRole("button", { name: "30분 시작" }));

    fireEvent.click(screen.getByRole("button", { name: "타이머 패널 닫기" }));

    expect(onClose).toHaveBeenCalledOnce();
    // 대역은 패널을 숨기지 않아 패널이 타이머를 따로 끄지 않았는지 볼 수 있다.
    expect(screen.getByRole("button", { name: "멈춤" })).toBeInTheDocument();
  });

  it("패널에서 시작한 누름과 포커스를 표시해 열린 플라이아웃이 닫히지 않게 한다", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "타이머 열기" }));
    const seen: boolean[] = [];
    const listener = (event: Event) => seen.push(isStudyPanelEvent(event));
    document.addEventListener("pointerdown", listener);
    document.addEventListener("focusin", listener);

    const minimize = screen.getByRole("button", { name: "타이머 패널 접기" });
    fireEvent.pointerDown(minimize);
    minimize.focus();

    document.removeEventListener("pointerdown", listener);
    document.removeEventListener("focusin", listener);
    expect(seen).toEqual([true, true]);
  });

  it("머리줄에서 방향키로 옮기고 자리를 타이머 패널 키에 저장한다", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "타이머 열기" }));
    const handle = screen.getByRole("group", { name: /타이머 패널/ });
    handle.focus();

    fireEvent.keyDown(handle, { key: "ArrowLeft" });

    expect(JSON.parse(localStorage.getItem("focusmakers.pc.timerPanel")!)).toMatchObject({
      right: 464,
      top: 24,
    });
    expect(localStorage.getItem("focusmakers.pc.studyPanel")).toBeNull();
  });
});

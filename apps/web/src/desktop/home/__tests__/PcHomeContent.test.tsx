import "fake-indexeddb/auto";

import type { StudySessionResponse } from "@focusmakers/types";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IDBFactory } from "fake-indexeddb";
import { useEffect, useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { HomeV3ContentProps } from "@/features/home-v3/homeV3ContentTypes";
import {
  __resetTimerBackgroundPhotoStoreForTests,
  timerBackgroundPhotoStore,
} from "@/features/timer-background/timerBackgroundPhotos";
import { writeTimerBackground } from "@/features/timer-background/timerBackground";
import { readWatcherVolume } from "@/features/timer-background/watcher/watcherSound";
import i18n from "@/lib/i18n";
import { queryClient } from "@/lib/queryClient";
import { PROCTOR_SPACE } from "@/test/spaceFixtures";

import { PcHomeContent } from "../PcHomeContent";

// 세션이 홈에 알리는 감시 상태. 테스트마다 정한다.
const watch = vi.hoisted(() => ({
  state: { trigger: null as "AWAY" | null, studying: true },
}));
// 세션이 결과를 올릴 때 부르는 함수. 마지막으로 그린 세션의 것을 남긴다.
const sessionResult = vi.hoisted(() => ({
  onResult: null as ((sessions: StudySessionResponse[], startedAtMs: number) => void) | null,
}));

vi.mock("../../session/PcStudySession", () => ({
  PcStudySession: ({
    onWatchChange,
    onResult,
  }: {
    onWatchChange: (state: { trigger: "AWAY" | null; studying: boolean } | null) => void;
    onResult: (sessions: StudySessionResponse[], startedAtMs: number) => void;
  }) => {
    sessionResult.onResult = onResult;
    useEffect(() => {
      onWatchChange(watch.state);
      return () => onWatchChange(null);
    }, [onWatchChange]);
    return <p>공부 중</p>;
  },
}));

const sound = vi.hoisted(() => ({
  prime: vi.fn(),
  play: vi.fn(),
  fadeApproach: vi.fn(),
  setMuted: vi.fn(),
  setVolume: vi.fn(),
  stopAll: vi.fn(),
  dispose: vi.fn(),
}));

vi.mock("@/features/timer-background/watcher/watcherSound", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createWatcherSound: () => sound,
}));

// 감독관이 들어왔는지만 본다. 영상 재생은 WatcherBackground 테스트가 본다.
vi.mock("@/features/timer-background/watcher/WatcherBackground", () => ({
  WatcherBackground: ({ present }: { present: boolean }) => (
    <div data-testid="watcher-background" data-present={String(present)} />
  ),
}));

const PHOTO = { bytes: new ArrayBuffer(1), width: 1, height: 1 };

function props(): HomeV3ContentProps {
  return {
    band: {
      status: "success",
      value: { kind: "mission", step: 1, totalSteps: 3, ready: true, progress: 0 },
    },
    stats: {
      status: "success",
      value: { studySeconds: 15512, focusSeconds: 13337, focusRate: 86 },
    },
    subjects: { status: "success", value: [{ id: 1, name: "Math", colorIndex: 0 }] },
    selectedSubjectId: null,
    timelapseCount: 2,
    appLockLabel: "4 apps blocked",
    actions: {
      selectSubject: vi.fn(),
      startStudy: vi.fn(),
      openPlanner: vi.fn(),
      completeMission: vi.fn(),
      editGoal: vi.fn(),
      openTimelapses: vi.fn(),
      openTimelapseSettings: vi.fn(),
      openAppLock: vi.fn(),
      openContact: vi.fn(),
    },
  };
}

function renderHome(session: { key: number; resume: boolean } | null = null) {
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <div className="relative">
          <PcHomeContent
            {...props()}
            dday={null}
            contactHref="/contact/chat"
            session={session}
            onSessionEnd={vi.fn()}
          />
        </div>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  watch.state = { trigger: null, studying: true };
  localStorage.clear();
  globalThis.indexedDB = new IDBFactory();
  __resetTimerBackgroundPhotoStoreForTests();
  queryClient.clear();
});

describe("PcHomeContent", () => {
  it("공부 중에는 문의 버튼을 숨긴다", async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <div className="relative">
            <PcHomeContent
              {...props()}
              dday={null}
              contactHref="/contact/chat"
              session={{ key: 1, resume: false }}
              onSessionEnd={vi.fn()}
            />
          </div>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("공부 중")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /문의/ })).not.toBeInTheDocument();
  });

  it("공부시간 패널 안에 진행 띠·공부 카드·시작 버튼이 보인다", () => {
    renderHome();

    const panel = screen.getByRole("region", { name: "공부시간" });
    expect(
      within(panel).getByRole("region", { name: i18n.t("home:v3.mission.caption") }),
    ).toBeInTheDocument();
    expect(within(panel).getByRole("region", { name: "오늘 공부시간" })).toBeInTheDocument();
    expect(
      within(panel).getByRole("button", { name: i18n.t("home:v3.startStudy") }),
    ).toBeInTheDocument();
  });

  it("폰 홈의 플래너 바로가기·타임랩스·방해 앱 잠금·문의 푸터는 그리지 않는다", () => {
    renderHome();

    expect(screen.queryByText("4 apps blocked")).not.toBeInTheDocument();
    expect(screen.queryByText(i18n.t("home:v3.contact.bubble"))).not.toBeInTheDocument();
  });

  it("접으면 머리줄에 오늘 공부시간과 집중률만 남는다", async () => {
    renderHome();

    await userEvent.click(screen.getByRole("button", { name: "공부시간 패널 접기" }));

    const header = within(screen.getByRole("group", { name: /방향키/ }));
    expect(header.getByText("4:18:32")).toBeInTheDocument();
    expect(header.getByText("86%")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: i18n.t("home:v3.startStudy") }),
    ).not.toBeInTheDocument();
  });

  it("홈 전체를 글자 선택과 그림 끌기에서 뺀다", () => {
    renderHome();

    // 전체 선택이나 끌어 선택이 월페이퍼 사진까지 파랗게 칠하지 않게 한다.
    const home = screen.getByRole("region", { name: "공부시간" }).parentElement!;
    expect(home).toHaveClass("session-no-drag");
  });

  it("공간에서 사진을 고르면 월페이퍼가 바로 바뀐다", async () => {
    await timerBackgroundPhotoStore().add(PHOTO, 1);
    renderHome();
    expect(screen.queryByTestId("timer-background-layer")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "공간" }));
    await userEvent.click(await screen.findByRole("tab", { name: "이미지" }));
    await userEvent.click(await screen.findByRole("button", { name: "내 사진 1" }));

    expect(await screen.findByTestId("timer-background-layer")).toBeInTheDocument();
  });

  it("키보드 순서는 레일 다음 패널 머리줄이고 문의가 마지막이다", async () => {
    renderHome();

    await userEvent.tab();
    expect(screen.getByRole("button", { name: "공간" })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole("group", { name: /방향키/ })).toHaveFocus();

    screen.getByRole("link", { name: /문의/ }).focus();
    await userEvent.tab();
    expect(document.body).toHaveFocus();
  });
});

describe("PcHomeContent 공간 플라이아웃과 공부시간 패널", () => {
  beforeEach(() => {
    // jsdom에는 포인터 붙잡기가 없어 패널 끌기가 부르는 함수만 채운다.
    HTMLElement.prototype.setPointerCapture = vi.fn();
    HTMLElement.prototype.releasePointerCapture = vi.fn();
  });

  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "setPointerCapture");
    Reflect.deleteProperty(HTMLElement.prototype, "releasePointerCapture");
  });

  async function openFlyout() {
    renderHome();
    await userEvent.click(screen.getByRole("button", { name: "공간" }));
    return screen.findByRole("dialog", { name: "공간" });
  }

  async function expectClosed() {
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  }

  it("패널 머리줄을 끌어도 플라이아웃이 열려 있다", async () => {
    const flyout = await openFlyout();
    const handle = screen.getByRole("group", { name: /방향키/ });

    await userEvent.pointer([
      { keys: "[MouseLeft>]", target: handle, coords: { clientX: 900, clientY: 40 } },
      { target: handle, coords: { clientX: 700, clientY: 140 } },
      { keys: "[/MouseLeft]", target: handle, coords: { clientX: 700, clientY: 140 } },
    ]);

    expect(flyout).toBeInTheDocument();
  });

  it("패널의 접기 버튼을 눌러도 플라이아웃이 열려 있다", async () => {
    const flyout = await openFlyout();

    await userEvent.click(screen.getByRole("button", { name: "공부시간 패널 접기" }));

    expect(flyout).toBeInTheDocument();
  });

  it("패널에서 과목 메뉴를 열고 골라도 플라이아웃이 열려 있다", async () => {
    const flyout = await openFlyout();

    await userEvent.click(screen.getByRole("button", { name: i18n.t("home:v3.subject.choose") }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Math" }));

    expect(flyout).toBeInTheDocument();
  });

  it("월페이퍼를 누르면 플라이아웃이 닫힌다", async () => {
    await openFlyout();
    const home = screen.getByRole("region", { name: "공부시간" }).parentElement!;

    await userEvent.click(home.firstElementChild!);

    await expectClosed();
  });

  it("Esc를 누르면 플라이아웃이 닫힌다", async () => {
    await openFlyout();

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    await expectClosed();
  });
});

describe("PcHomeContent 결과 창", () => {
  const SESSION: StudySessionResponse = {
    id: 1,
    userId: 7,
    statDate: "2026-11-22",
    startedAt: "2026-11-22T01:00:00Z",
    endedAt: "2026-11-22T02:00:00Z",
    studySec: 3600,
    focusSec: 3000,
    focusRate: 83,
    events: [],
  };

  /** 세션을 끝내면 홈이 세션을 비우는 실제 흐름을 흉내 낸다. */
  function HomeWithSession() {
    const [session, setSession] = useState<{ key: number; resume: boolean } | null>({
      key: 1,
      resume: false,
    });
    return (
      <div className="relative">
        <PcHomeContent
          {...props()}
          dday={null}
          contactHref="/contact/chat"
          session={session}
          onSessionEnd={() => setSession(null)}
        />
      </div>
    );
  }

  async function finishSession() {
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/home"]}>
          <HomeWithSession />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText("공부 중");
    act(() => sessionResult.onResult?.([SESSION], Date.parse(SESSION.startedAt)));
  }

  beforeEach(() => {
    sessionResult.onResult = null;
  });

  it("세션이 결과를 올리면 세션을 닫고 홈 패널 위에 결과 창을 띄운다", async () => {
    await finishSession();

    expect(await screen.findByRole("dialog", { name: "오늘 공부 완료" })).toBeInTheDocument();
    expect(screen.queryByText("공부 중")).not.toBeInTheDocument();
    // 창이 뒤를 화면 읽기에서 가려 숨은 요소까지 찾는다.
    expect(screen.getByRole("group", { name: /방향키/, hidden: true })).toBeInTheDocument();
  });

  it("결과 창을 닫으면 홈 패널만 남는다", async () => {
    await finishSession();
    await screen.findByRole("dialog", { name: "오늘 공부 완료" });

    await userEvent.keyboard("{Escape}");

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "오늘 공부 완료" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("region", { name: "공부시간" })).toBeInTheDocument();
  });

  it("결과 창을 닫으면 포커스가 홈의 공부 시작 버튼으로 돌아온다", async () => {
    await finishSession();
    await screen.findByRole("dialog", { name: "오늘 공부 완료" });

    await userEvent.keyboard("{Escape}");

    await waitFor(() => expect(screen.getByRole("button", { name: "공부 시작" })).toHaveFocus());
  });
});

describe("PcHomeContent 감시 공간", () => {
  beforeEach(() => {
    writeTimerBackground(PROCTOR_SPACE);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("공부 중 비집중이 이어지면 월페이퍼 감독관이 들어온다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    watch.state = { trigger: "AWAY", studying: true };
    renderHome({ key: 1, resume: false });
    await screen.findByText("공부 중");
    expect(screen.getByTestId("watcher-background")).toHaveAttribute("data-present", "false");

    act(() => vi.advanceTimersByTime(2_000));
    expect(sound.play).toHaveBeenCalledWith("approach");
    act(() => vi.advanceTimersByTime(7_000));

    expect(screen.getByTestId("watcher-background")).toHaveAttribute("data-present", "true");
    expect(sound.prime).toHaveBeenCalled();
  });

  it("공부 중이 아니면 빈 방이고 감시 소리를 깨우지 않는다", () => {
    renderHome();

    window.dispatchEvent(new Event("pointerdown"));

    expect(screen.getByTestId("watcher-background")).toHaveAttribute("data-present", "false");
    expect(sound.prime).not.toHaveBeenCalled();
  });

  it("공간 창의 음량 줄과 소리 끄기가 저장된 음량을 바꾼다", async () => {
    renderHome();
    await userEvent.click(screen.getByRole("button", { name: "공간" }));

    const slider = await screen.findByRole("slider", { name: "공간 음량" });
    fireEvent.change(slider, { target: { value: "30" } });
    fireEvent.pointerUp(slider);
    expect(readWatcherVolume().level).toBe(30);
    expect(sound.setVolume).toHaveBeenLastCalledWith(0.3);

    await userEvent.click(screen.getByRole("button", { name: "공간 소리 끄기" }));
    expect(readWatcherVolume().level).toBe(0);
  });
});

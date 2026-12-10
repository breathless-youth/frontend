import type { StudySessionResponse } from "@focusmakers/types";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import {
  DEFAULT_AMBIENT_SETTINGS,
  createMemoryAmbientSoundStore,
  resetAmbientSoundStore,
  setAmbientSoundStore,
} from "@/features/ambient-sound/ambientSoundStore";
import type { HomeV3ContentProps } from "@/features/home-v3/homeV3ContentTypes";
import { writeMeasureMode } from "@/features/measure-mode/measureMode";
import { createMockCameraAdapter } from "@/features/study-session/adapters/cameraAdapter";
import type { RestoredSession } from "@/features/study-session/restoreActiveSession";
import { setSessionCountdownSecondsForTest } from "@/features/study-session/sessionCountdown";
import { markSessionGuideSeen, sessionGuideState } from "@/features/study-session/sessionGuide";
import { submitStudySession } from "@/features/study-session/submitStudySession";
import { createTimelapseRecorder } from "@/features/timelapse/timelapseRecorder";
import { writeTimerBackground } from "@/features/timer-background/timerBackground";
import {
  trackAmbientSoundChanged,
  trackMultiTimerClosed,
  trackStudySessionEnded,
} from "@/lib/amplitude";
import i18n from "@/lib/i18n";
import { queryClient } from "@/lib/queryClient";
import { visionStub } from "@/test/soloSessionMocks";
import { PROCTOR_SPACE } from "@/test/spaceFixtures";

import { usePcToolsHost } from "../../home/pcToolsHost";
import { PcStudySession } from "../PcStudySession";
import { readPcSessionMarker, writePcSessionMarker } from "../pcSessionMarker";
import type { PcSessionRequest } from "../usePcSession";

const gate = vi.hoisted(() => ({
  restored: null as RestoredSession | null,
  restoreFailed: false,
}));
vi.mock("@/features/study-session/useSessionGate", () => ({
  useSessionGate: () => ({
    ready: true,
    userId: 7,
    restored: gate.restored,
    initialSubjectId: undefined,
    subjectError: false,
    retrySubject: () => {},
    restoreFailed: gate.restoreFailed,
    resumeAway: false,
    askAwayMin: null,
    acceptResume: () => true,
    endResumable: async () => {},
  }),
}));
vi.mock("@/features/study-session/useVisionReadyTracking", async () => {
  const { visionStub } = await import("@/test/soloSessionMocks");
  return { useTrackedVisionDetector: () => ({ visionDetector: visionStub, visionReady: null }) };
});
vi.mock("@/features/timelapse/timelapseRecorder", async () => {
  const { recorderStub } = await import("@/test/soloSessionMocks");
  return { createTimelapseRecorder: vi.fn(() => recorderStub) };
});
vi.mock("@/features/study-session/submitStudySession", () => ({ submitStudySession: vi.fn() }));
vi.mock("@/lib/amplitude", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  trackStudySessionEnded: vi.fn(),
  trackAmbientSoundChanged: vi.fn(),
  trackMultiTimerClosed: vi.fn(),
}));

function content(): HomeV3ContentProps {
  return {
    band: {
      status: "success",
      value: { kind: "mission", step: 2, totalSteps: 3, ready: false, progress: 0 },
    },
    stats: {
      status: "success",
      value: { studySeconds: 15512, focusSeconds: 13337, focusRate: 86 },
    },
    subjects: { status: "success", value: [{ id: 1, name: "Math", colorIndex: 0 }] },
    selectedSubjectId: null,
    appLockLabel: "",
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

const watchChanges = vi.fn();

function SessionInBox({
  request,
  onEnd,
  onResult,
}: {
  request: PcSessionRequest;
  onEnd: () => void;
  onResult: (sessions: StudySessionResponse[], startedAtMs: number) => void;
}) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const tools = usePcToolsHost(slot);
  return (
    <div ref={setBox} className="relative">
      <div ref={setSlot} data-testid="rail-slot" />
      <PcStudySession
        request={request}
        content={content()}
        box={box}
        pending={<p>홈 패널</p>}
        onEnd={onEnd}
        onResult={onResult}
        onWatchChange={watchChanges}
        tools={tools}
      />
    </div>
  );
}

function renderSession(request: PcSessionRequest = { key: 1, resume: false }) {
  const onEnd = vi.fn();
  const onResult = vi.fn();
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/home?userId=7"]}>
        <Routes>
          <Route
            path="/home"
            element={<SessionInBox request={request} onEnd={onEnd} onResult={onResult} />}
          />
          <Route path="*" element={<p>다른 화면</p>} />
        </Routes>
      </MemoryRouter>
      <Toaster />
    </QueryClientProvider>,
  );
  return { onEnd, onResult, ...view };
}

const RESTORED: RestoredSession = {
  startedAtMs: Date.now() - 600_000,
  reportedAtMs: Date.now() - 1_000,
  baseStudySec: 600,
  baseFocusSec: 500,
  events: [],
  source: "TIMER",
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  queryClient.clear();
  gate.restored = null;
  gate.restoreFailed = false;
  writeMeasureMode("timer");
});
afterEach(() => {
  toast.dismiss();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("PcStudySession 열기와 이어 가기", () => {
  it("진행 기록 조회가 실패하면 표시를 남긴 채 홈으로 두고, 다음에 조회되면 이어 간다", async () => {
    writePcSessionMarker(7);
    gate.restoreFailed = true;

    const first = renderSession({ key: 0, resume: true });

    await waitFor(() => expect(first.onEnd).toHaveBeenCalled());
    expect(readPcSessionMarker()).toBe(7);
    first.unmount();

    gate.restoreFailed = false;
    gate.restored = RESTORED;
    renderSession({ key: 0, resume: true });

    await waitFor(() => expect(screen.queryByText("홈 패널")).not.toBeInTheDocument());
    expect(readPcSessionMarker()).toBe(7);
  });

  it("열어 본 카메라를 넘겼는데 이어받은 세션이 자율 모드면 그 카메라를 닫고 카메라 창이 없다", async () => {
    writeMeasureMode("camera");
    markSessionGuideSeen(7);
    gate.restored = RESTORED;
    const adapter = createMockCameraAdapter();
    await adapter.start();

    renderSession({ key: 1, resume: false, camera: adapter });

    await waitFor(() => expect(adapter.isRunning).toBe(false));
    expect(
      screen.queryByRole("group", { name: i18n.t("desktop:session.camera.window") }),
    ).toBeNull();
  });

  it("세션을 열면 이 탭에 표시를 남기고 닫으면 지운다", () => {
    const { unmount } = renderSession();

    expect(readPcSessionMarker()).toBe(7);

    unmount();

    expect(readPcSessionMarker()).toBeNull();
  });

  it("이어 가려던 세션이 서버에 없으면 표시를 지우고 홈으로 둔다", async () => {
    writePcSessionMarker(7);

    const { onEnd } = renderSession({ key: 0, resume: true });

    expect(screen.getByText("홈 패널")).toBeInTheDocument();
    await waitFor(() => expect(onEnd).toHaveBeenCalled());
    expect(readPcSessionMarker()).toBeNull();
  });

  it("이어 갈 세션이 있으면 그 기록에서 다시 연다", async () => {
    gate.restored = RESTORED;

    renderSession({ key: 0, resume: true });

    await waitFor(() => expect(screen.queryByText("홈 패널")).not.toBeInTheDocument());
    expect(readPcSessionMarker()).toBe(7);
  });
});

describe("PcStudySession 공부 중 패널", () => {
  it("공부 시작 대신 일시정지·종료가 보이고 과목 메뉴에 과목 추가가 없다", async () => {
    renderSession();

    expect(screen.queryByRole("button", { name: i18n.t("home:v3.startStudy") })).toBeNull();
    expect(screen.queryByRole("button", { name: i18n.t("home:v3.mission.start") })).toBeNull();
    expect(screen.getByRole("button", { name: i18n.t("desktop:session.pause") })).toBeEnabled();
    expect(screen.getByRole("button", { name: i18n.t("desktop:session.exit") })).toBeEnabled();

    await userEvent.click(screen.getByRole("button", { name: i18n.t("home:v3.subject.choose") }));

    expect(await screen.findByRole("menuitem", { name: /Math/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: i18n.t("home:v3.subject.add") })).toBeNull();
  });

  it("오늘 공부시간에 이번 세션이 1초마다 더해진다", async () => {
    vi.useFakeTimers();
    renderSession();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });

    expect(
      screen.getByLabelText(i18n.t("home:v3.stats.total", { time: "4:18:35" })),
    ).toBeInTheDocument();
  });

  it("이어 가면 서버 기록의 공부시간부터 더한다", async () => {
    gate.restored = RESTORED;

    renderSession({ key: 0, resume: true });

    expect(
      await screen.findByLabelText(i18n.t("home:v3.stats.total", { time: "4:28:32" })),
    ).toBeInTheDocument();
  });

  it("일시정지를 누르면 계속하기로 바뀌고 다시 누르면 돌아온다", async () => {
    renderSession();

    await userEvent.click(screen.getByRole("button", { name: i18n.t("desktop:session.pause") }));
    // 계속하기는 회색 일시정지 버튼과 헷갈리지 않게 파란 테두리 버튼으로 바뀐다.
    expect(screen.getByRole("button", { name: i18n.t("desktop:session.resume") })).toHaveClass(
      "bg-brand-subtle",
    );
    expect(screen.getByText("86%")).toHaveClass("text-state-pause");
    await userEvent.click(screen.getByRole("button", { name: i18n.t("desktop:session.resume") }));
    expect(screen.getByRole("button", { name: i18n.t("desktop:session.pause") })).not.toHaveClass(
      "bg-brand-subtle",
    );

    expect(
      screen.getByRole("button", { name: i18n.t("desktop:session.pause") }),
    ).toBeInTheDocument();
  });

  it("종료를 누르면 확인 창이 뜨고, 계속하기는 닫기만 하고 공부 종료는 제출한다", async () => {
    vi.mocked(submitStudySession).mockResolvedValue([]);
    renderSession();
    const exit = screen.getByRole("button", { name: i18n.t("desktop:session.exit") });

    await userEvent.click(exit);
    const dialog = screen.getByRole("alertdialog", {
      name: i18n.t("study-session:exitConfirm.title"),
    });
    await userEvent.click(
      within(dialog).getByRole("button", { name: i18n.t("study-session:exitConfirm.cancel") }),
    );

    expect(submitStudySession).not.toHaveBeenCalled();
    await waitFor(() => expect(exit).toHaveFocus());

    await userEvent.click(exit);
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("study-session:exitConfirm.confirm") }),
    );

    await waitFor(() => expect(submitStudySession).toHaveBeenCalledTimes(1));
  });

  it("접으면 머리줄에 이번 세션을 더한 오늘 공부시간과 집중률이 보인다", async () => {
    renderSession();

    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:home.panel.minimize") }),
    );

    const header = within(screen.getByRole("group", { name: /방향키/ }));
    expect(header.getByText("4:18:32")).toBeInTheDocument();
    expect(header.getByText("86%")).toBeInTheDocument();
  });
});

describe("PcStudySession 떠나기 방지", () => {
  beforeEach(() => {
    window.history.replaceState(null, "");
  });

  function leave() {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event;
  }

  it("공부 중에 탭을 닫거나 새로고침하면 브라우저가 확인을 묻는다", () => {
    renderSession();

    expect(leave().defaultPrevented).toBe(true);
  });

  it("카운트다운 중에는 쌓인 기록이 없어 묻지 않는다", () => {
    writeMeasureMode("camera");
    markSessionGuideSeen(7);
    setSessionCountdownSecondsForTest(3);
    try {
      renderSession({ key: 1, resume: false, camera: createMockCameraAdapter() });

      expect(screen.getByRole("button", { name: i18n.t("desktop:session.pause") })).toBeDisabled();
      expect(leave().defaultPrevented).toBe(false);
    } finally {
      setSessionCountdownSecondsForTest(0);
    }
  });

  it("끝내고 저장하는 동안에도 탭을 닫으면 브라우저가 확인을 묻는다", async () => {
    vi.mocked(submitStudySession).mockReturnValue(new Promise(() => {}));
    renderSession();

    await userEvent.click(screen.getByRole("button", { name: i18n.t("desktop:session.exit") }));
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("study-session:exitConfirm.confirm") }),
    );
    await waitFor(() => expect(submitStudySession).toHaveBeenCalledTimes(1));

    expect(leave().defaultPrevented).toBe(true);
  });

  const exitDialog = () =>
    screen.queryByRole("alertdialog", { name: i18n.t("study-session:exitConfirm.title") });

  it("공부 중에 뒤로 가기를 하면 홈에 남은 채 종료 확인 창을 연다", async () => {
    renderSession();

    window.history.back();

    await waitFor(() => expect(exitDialog()).toBeInTheDocument());
    // 확인 창이 뒤 화면을 접근성 트리에서 빼서 숨은 요소까지 찾는다.
    expect(
      screen.getByRole("button", { name: i18n.t("desktop:session.pause"), hidden: true }),
    ).toBeInTheDocument();
  });

  it("확인 창이 열린 채 뒤로 가기를 하면 창만 닫고 끝내지 않는다", async () => {
    renderSession();
    window.history.back();
    await waitFor(() => expect(exitDialog()).toBeInTheDocument());

    window.history.back();

    await waitFor(() => expect(exitDialog()).not.toBeInTheDocument());
    expect(submitStudySession).not.toHaveBeenCalled();
    // 다시 막아 두어 한 번 더 뒤로 가기를 해도 홈에 남는다.
    window.history.back();
    await waitFor(() => expect(exitDialog()).toBeInTheDocument());
  });

  it("종료 버튼으로 확인 창을 열고 닫아도 기록을 더 쌓지 않는다", async () => {
    renderSession();
    const entries = window.history.length;
    const exit = screen.getByRole("button", { name: i18n.t("desktop:session.exit") });

    await userEvent.click(exit);
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("study-session:exitConfirm.cancel") }),
    );
    await waitFor(() => expect(exit).toHaveFocus());

    // 남은 항목이 있으면 뒤로 가기가 그 항목을 건너뛰는 사이 다시 쌓는 항목과 엇갈린다.
    expect(window.history.length).toBe(entries);
  });

  it("종료 버튼으로 끝내면 막아 둔 항목을 걷어 다음 뒤로 가기가 헛돌지 않는다", async () => {
    vi.mocked(submitStudySession).mockResolvedValue([]);
    renderSession();
    const guard = window.history.state as unknown;

    await userEvent.click(screen.getByRole("button", { name: i18n.t("desktop:session.exit") }));
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("study-session:exitConfirm.confirm") }),
    );

    await waitFor(() => expect(submitStudySession).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(window.history.state).not.toBe(guard));
    expect(window.history.state).toBeNull();
  });
});

describe("PcStudySession 카메라 창", () => {
  beforeEach(() => {
    writeMeasureMode("camera");
    markSessionGuideSeen(7);
  });

  it("카메라 창을 숨겨도 감지는 멈추지 않는다", async () => {
    const stop = vi.spyOn(visionStub, "stop");
    renderSession({ key: 1, resume: false, camera: createMockCameraAdapter() });
    stop.mockClear();

    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.camera.hide") }),
    );

    expect(stop).not.toHaveBeenCalled();
    expect(document.querySelector("video")).not.toBeNull();
    stop.mockRestore();
  });

  it("다른 탭으로 옮겨도 관리 모드를 멈추지 않고 진행을 keepalive로 보고한다", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve([]),
    });
    vi.stubGlobal("fetch", fetchMock);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      renderSession({ key: 1, resume: false, camera: createMockCameraAdapter() });

      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });

      await waitFor(() =>
        expect(
          // 배경음 목록은 요청 설정 없이 받아 설정이 없는 호출도 있다.
          fetchMock.mock.calls.filter(
            ([, init]) =>
              (init as RequestInit | undefined)?.method === "PUT" &&
              (init as RequestInit).keepalive === true,
          ),
        ).toHaveLength(1),
      );
      expect(
        screen.getByRole("button", { name: i18n.t("desktop:session.pause") }),
      ).toBeInTheDocument();
    } finally {
      visibility.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("숨긴 채 탭을 닫으면 닫는 순간의 진행을 keepalive로 한 번 더 보고한다", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve([]),
    });
    vi.stubGlobal("fetch", fetchMock);
    const keepaliveReports = () =>
      fetchMock.mock.calls.filter(
        ([, init]) =>
          (init as RequestInit | undefined)?.method === "PUT" &&
          (init as RequestInit).keepalive === true,
      );
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      renderSession({ key: 1, resume: false, camera: createMockCameraAdapter() });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await waitFor(() => expect(keepaliveReports()).toHaveLength(1));

      act(() => {
        window.dispatchEvent(new Event("pagehide"));
      });

      await waitFor(() => expect(keepaliveReports()).toHaveLength(2));
    } finally {
      visibility.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("관리 모드면 카메라 창이 있고, 숨기면 머리줄에 카메라 보기가 생긴다", async () => {
    renderSession({ key: 1, resume: false, camera: createMockCameraAdapter() });
    const name = i18n.t("desktop:session.camera.window");

    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.camera.hide") }),
    );

    // 숨긴 창은 화면 낭독기에서 빠져 이름이 계산되지 않으므로 붙인 이름표로 찾는다.
    const hiddenWindow = screen.getByLabelText(name);
    expect(hiddenWindow).toHaveAttribute("inert");
    expect(hiddenWindow).toHaveAttribute("aria-hidden", "true");
    const show = screen.getByRole("button", { name: i18n.t("desktop:session.showCamera") });
    expect(show).toHaveFocus();

    await userEvent.click(show);

    expect(screen.getByRole("group", { name })).not.toHaveAttribute("inert");
    expect(screen.queryByRole("button", { name: i18n.t("desktop:session.showCamera") })).toBeNull();
  });

  it("겹치면 마지막에 만진 쪽이 위다", () => {
    renderSession({ key: 1, resume: false, camera: createMockCameraAdapter() });
    const cameraBox = screen.getByRole("group", { name: i18n.t("desktop:session.camera.window") });
    const panel = screen.getByRole("region", { name: i18n.t("desktop:home.panel.title") });

    fireEvent.pointerDown(cameraBox, { button: 0 });
    expect(Number(cameraBox.style.zIndex)).toBeGreaterThan(Number(panel.style.zIndex));

    fireEvent.pointerDown(panel, { button: 0 });
    expect(Number(panel.style.zIndex)).toBeGreaterThan(Number(cameraBox.style.zIndex));
  });

  it("자율 모드면 카메라 창이 없다", () => {
    writeMeasureMode("timer");
    renderSession();

    expect(
      screen.queryByRole("group", { name: i18n.t("desktop:session.camera.window") }),
    ).toBeNull();
    expect(screen.queryByText(i18n.t("desktop:session.cameraNotice"))).toBeNull();
  });
});

describe("PcStudySession 시작 카운트다운", () => {
  const camera = () => ({ key: 1, resume: false, camera: createMockCameraAdapter() });
  // 가이드 창이 뜨면 뒤 화면이 접근성 트리에서 빠져 역할로 찾지 않는다.
  const cameraWindow = () => document.querySelector<HTMLElement>('[data-pc-guide="camera"]')!;
  const pauseButton = () =>
    screen.getByRole("button", { name: i18n.t("desktop:session.pause"), hidden: true });

  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  beforeEach(() => {
    writeMeasureMode("camera");
    setSessionCountdownSecondsForTest(3);
    vi.useFakeTimers();
  });
  afterEach(() => {
    setSessionCountdownSecondsForTest(0);
  });

  it("새 관리 모드 세션은 카메라 창 안에서 3초를 센 뒤 공부를 시작한다", async () => {
    markSessionGuideSeen(7);
    renderSession(camera());

    expect(within(cameraWindow()).getByText("3")).toBeInTheDocument();
    expect(
      screen.getByText(i18n.t("study-session:countdown.srUntilStart", { seconds: 3 })),
    ).toBeInTheDocument();
    expect(pauseButton()).toBeDisabled();

    await advance(3000);

    expect(within(cameraWindow()).queryByText("1")).not.toBeInTheDocument();
    expect(pauseButton()).toBeEnabled();
  });

  it("처음 보는 계정은 가이드를 닫을 때까지 세지 않는다", async () => {
    renderSession(camera());
    expect(
      screen.getByRole("dialog", { name: i18n.t("desktop:session.guide.welcomeTitle") }),
    ).toBeInTheDocument();

    await advance(5000);
    expect(within(cameraWindow()).queryByText("3")).not.toBeInTheDocument();
    expect(pauseButton()).toBeDisabled();

    fireEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.guide.finishLater") }),
    );
    expect(within(cameraWindow()).getByText("3")).toBeInTheDocument();

    await advance(3000);
    expect(pauseButton()).toBeEnabled();
  });
});

describe("PcStudySession 가이드", () => {
  const camera = () => ({ key: 1, resume: false, camera: createMockCameraAdapter() });
  const welcome = () => i18n.t("desktop:session.guide.welcomeTitle");

  beforeEach(() => {
    writeMeasureMode("camera");
  });

  it("처음 관리 모드면 가이드가 뜨고 보는 동안 일시정지되며 다음에 포커스가 간다", async () => {
    renderSession(camera());

    const guide = await screen.findByRole("dialog", { name: welcome() });
    expect(
      within(guide).getByRole("button", { name: i18n.t("study-session:help.next") }),
    ).toHaveFocus();
    expect(
      screen.getByRole("button", { name: i18n.t("desktop:session.resume"), hidden: true }),
    ).toBeInTheDocument();
  });

  it("끝까지 보면 재개하고 다시 뜨지 않으며 카메라 안내 문구가 상자 아래에 남는다", async () => {
    renderSession(camera());
    await screen.findByRole("dialog", { name: welcome() });

    for (let step = 0; step < 3; step += 1) {
      await userEvent.click(
        screen.getByRole("button", { name: i18n.t("study-session:help.next") }),
      );
    }
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.guide.continue") }),
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: i18n.t("desktop:session.pause") }),
    ).toBeInTheDocument();
    expect(screen.getByText(i18n.t("desktop:session.cameraNotice"))).toBeInTheDocument();
    expect(sessionGuideState(7)).toBe("seen");
  });

  it("Esc나 나중에 하기로 닫아도 다시 뜨지 않는다", async () => {
    renderSession(camera());
    await screen.findByRole("dialog", { name: welcome() });

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(sessionGuideState(7)).toBe("seen");
  });

  it("본 계정은 가이드 없이 시작하고, ?를 누르면 다시 열리며 닫으면 ?로 포커스가 돌아온다", async () => {
    markSessionGuideSeen(7);
    renderSession(camera());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const help = screen.getByRole("button", { name: i18n.t("desktop:session.help") });

    await userEvent.click(help);
    await screen.findByRole("dialog", { name: welcome() });
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("desktop:session.guide.finishLater") }),
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(help).toHaveFocus());
  });

  it("이미 일시정지한 채 ?로 열었다 닫으면 일시정지를 풀지 않는다", async () => {
    markSessionGuideSeen(7);
    renderSession(camera());

    await userEvent.click(screen.getByRole("button", { name: i18n.t("desktop:session.pause") }));
    await userEvent.click(screen.getByRole("button", { name: i18n.t("desktop:session.help") }));
    await userEvent.keyboard("{Escape}");

    expect(
      screen.getByRole("button", { name: i18n.t("desktop:session.resume") }),
    ).toBeInTheDocument();
  });

  it("자율 모드에는 ?가 없고 가이드도 뜨지 않는다", () => {
    writeMeasureMode("timer");
    renderSession();

    expect(screen.queryByRole("button", { name: i18n.t("desktop:session.help") })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("PcStudySession 종료", () => {
  const SESSION = {
    id: 1,
    userId: 7,
    statDate: "2026-11-20",
    startedAt: "2026-11-20T01:00:00Z",
    endedAt: "2026-11-20T01:00:03Z",
    studySec: 3,
    focusSec: 3,
    focusRate: 100,
    events: [],
  };

  it("가로 웹캠이라 저장한 비율과 상관없이 타임랩스를 16:9로 찍는다", async () => {
    renderSession();

    const deps = vi.mocked(createTimelapseRecorder).mock.calls.at(-1)?.[0];
    await expect(deps?.loadSettings?.()).resolves.toMatchObject({ aspect: "16:9" });
  });

  it("저장이 끝나면 주소를 바꾸지 않고 결과와 시작 시각을 홈으로 올린다", async () => {
    vi.useFakeTimers();
    const startedAtMs = new Date(2026, 10, 22, 21, 3).getTime();
    vi.setSystemTime(startedAtMs);
    vi.mocked(submitStudySession).mockResolvedValue([SESSION]);
    const { onResult } = renderSession();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });

    fireEvent.click(screen.getByRole("button", { name: i18n.t("desktop:session.exit") }));
    fireEvent.click(
      screen.getByRole("button", { name: i18n.t("study-session:exitConfirm.confirm") }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(onResult).toHaveBeenCalledExactlyOnceWith([SESSION], startedAtMs);
    expect(screen.queryByText("다른 화면")).toBeNull();
    expect(readPcSessionMarker()).toBeNull();
  });

  it("서버 공간을 고른 채 끝내면 종료 이벤트에 상품 코드와 영상 방식을 싣는다", async () => {
    writeTimerBackground(PROCTOR_SPACE);
    vi.mocked(submitStudySession).mockResolvedValue([]);
    renderSession();

    await userEvent.click(screen.getByRole("button", { name: i18n.t("desktop:session.exit") }));
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("study-session:exitConfirm.confirm") }),
    );

    await waitFor(() => expect(trackStudySessionEnded).toHaveBeenCalledOnce());
    expect(vi.mocked(trackStudySessionEnded).mock.calls[0]?.[0].display).toMatchObject({
      spaceKind: "space",
      spaceItem: { itemCode: "SPACE_PROCTOR", videoMode: "WATCH" },
    });
  });

  it("감시 상태는 바뀔 때마다 알리고 닫을 때만 null을 보낸다", async () => {
    // 앞 테스트의 세션이 정리되며 보낸 null을 세지 않는다.
    watchChanges.mockClear();
    vi.mocked(submitStudySession).mockReturnValue(new Promise(() => {}));
    const { unmount } = renderSession();
    await waitFor(() =>
      expect(watchChanges).toHaveBeenLastCalledWith({ trigger: null, studying: true }),
    );

    await userEvent.click(screen.getByRole("button", { name: i18n.t("desktop:session.exit") }));
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("study-session:exitConfirm.confirm") }),
    );
    await waitFor(() =>
      expect(watchChanges).toHaveBeenLastCalledWith({ trigger: null, studying: false }),
    );
    expect(watchChanges).not.toHaveBeenCalledWith(null);

    unmount();
    expect(watchChanges).toHaveBeenLastCalledWith(null);
  });

  it("순공이 기준보다 짧으면 상자 안 창으로 알리고 홈으로를 누르면 홈 상태로 돌아온다", async () => {
    vi.mocked(submitStudySession).mockResolvedValue([]);
    const { onEnd } = renderSession();

    await userEvent.click(screen.getByRole("button", { name: i18n.t("desktop:session.exit") }));
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("study-session:exitConfirm.confirm") }),
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: i18n.t("study-session:noFocusEnd.title"),
    });
    await userEvent.click(
      within(dialog).getByRole("button", { name: i18n.t("study-session:noFocusEnd.cta") }),
    );

    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("제출이 실패하면 표시를 남긴 채 상자 안 창에 다시 시도를 보이고 누르면 다시 보낸다", async () => {
    vi.mocked(submitStudySession)
      .mockRejectedValueOnce(new Error("일시적 오류"))
      .mockResolvedValue([]);
    renderSession();

    await userEvent.click(screen.getByRole("button", { name: i18n.t("desktop:session.exit") }));
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("study-session:exitConfirm.confirm") }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(readPcSessionMarker()).toBe(7);
    await userEvent.click(
      within(dialog).getByRole("button", { name: i18n.t("common:actions.retry") }),
    );

    await waitFor(() => expect(submitStudySession).toHaveBeenCalledTimes(2));
  });
});

describe("PcStudySession 배경음·타이머", () => {
  const CATALOG_JSON = JSON.stringify({
    version: 1,
    sounds: [{ id: "white", kind: "synth", label: "백색소음" }],
  });
  const slot = () => within(screen.getByTestId("rail-slot"));
  const panel = (name: "타이머" | "스톱워치") => screen.queryByRole("region", { name });

  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  function confirmExit() {
    fireEvent.click(screen.getByRole("button", { name: i18n.t("desktop:session.exit") }));
    fireEvent.click(
      screen.getByRole("button", { name: i18n.t("study-session:exitConfirm.confirm") }),
    );
  }

  beforeEach(() => {
    setAmbientSoundStore(createMemoryAmbientSoundStore(DEFAULT_AMBIENT_SETTINGS));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes("catalog.json")
          ? new Response(CATALOG_JSON, { status: 200 })
          : new Response("{}", { status: 404 }),
      ),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetAmbientSoundStore();
  });

  it("공부 중에는 레일 도구 자리에 배경음·타이머·스톱워치를 막지 않고 그린다", () => {
    renderSession();

    expect(
      slot()
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["배경음", "타이머", "스톱워치"]);
    expect(slot().getByRole("button", { name: "타이머" })).not.toHaveAttribute("aria-disabled");
    expect(slot().getByRole("button", { name: "스톱워치" })).not.toHaveAttribute("aria-disabled");
  });

  it("타이머를 누르면 패널에서 시간을 골라 시작하고 남은 시간이 보인다", async () => {
    renderSession();

    await userEvent.click(slot().getByRole("button", { name: "타이머" }));
    const timerPanel = within(panel("타이머")!);
    await userEvent.click(timerPanel.getByRole("button", { name: "30분 시작" }));

    expect(timerPanel.getByRole("timer", { name: "남은 시간" })).toHaveTextContent("30:00");
    expect(timerPanel.getByRole("button", { name: "멈춤" })).toBeInTheDocument();
  });

  it("스톱워치를 누르면 00:00으로 패널이 열리고, 시작을 눌러야 흐른다", async () => {
    vi.useFakeTimers();
    renderSession();

    fireEvent.click(slot().getByRole("button", { name: "스톱워치" }));
    await advance(1000);
    const stopwatch = within(panel("스톱워치")!);
    expect(stopwatch.getByRole("timer", { name: "흐른 시간" })).toHaveTextContent("00:00");

    fireEvent.click(stopwatch.getByRole("button", { name: "시작" }));
    await advance(1000);

    expect(stopwatch.getByRole("timer", { name: "흐른 시간" })).toHaveTextContent("00:01");
  });

  it("타이머가 도는 중 X를 누르면 끄고 패널을 닫아 레일 버튼으로 포커스가 가고, 다시 누르면 시간 고르기부터 연다", async () => {
    renderSession();
    const railButton = slot().getByRole("button", { name: "타이머" });
    await userEvent.click(railButton);
    await userEvent.click(screen.getByRole("button", { name: "30분 시작" }));

    await userEvent.click(screen.getByRole("button", { name: "타이머 패널 닫기" }));

    expect(panel("타이머")).toBeNull();
    expect(railButton).toHaveFocus();
    expect(trackMultiTimerClosed).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "timer", state: "running", started: true }),
    );

    await userEvent.click(railButton);
    expect(within(panel("타이머")!).getByRole("spinbutton", { name: "분" })).toBeInTheDocument();
  });

  it("무언가 돌고 있으면 타이머·스톱워치 버튼은 바꾸지 않고 패널만 연다", async () => {
    vi.useFakeTimers();
    renderSession();
    fireEvent.click(slot().getByRole("button", { name: "스톱워치" }));
    fireEvent.click(screen.getByRole("button", { name: "시작" }));
    await advance(2000);

    fireEvent.click(slot().getByRole("button", { name: "타이머" }));
    expect(within(panel("스톱워치")!).getByRole("timer")).toHaveTextContent("00:02");

    fireEvent.click(slot().getByRole("button", { name: "스톱워치" }));
    expect(within(panel("스톱워치")!).getByRole("timer")).toHaveTextContent("00:02");
  });

  it("공부를 끝내면 타이머가 꺼지고 패널이 사라지며 도구가 막힌다", async () => {
    vi.mocked(submitStudySession).mockResolvedValue([]);
    renderSession();
    await userEvent.click(slot().getByRole("button", { name: "타이머" }));
    await userEvent.click(screen.getByRole("button", { name: "30분 시작" }));

    confirmExit();

    await waitFor(() => expect(panel("타이머")).toBeNull());
    // 1분 미만 안내 창이 떠서 레일은 보조 기술에서 가려진다.
    expect(slot().getByRole("button", { name: "타이머", hidden: true })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("스톱워치를 쓴 세션을 끝내면 종료 계측에 타이머 사용이 실린다", async () => {
    vi.useFakeTimers();
    vi.mocked(submitStudySession).mockResolvedValue([]);
    renderSession();
    fireEvent.click(slot().getByRole("button", { name: "스톱워치" }));
    fireEvent.click(screen.getByRole("button", { name: "시작" }));
    await advance(3000);

    confirmExit();
    await advance(0);

    expect(vi.mocked(trackStudySessionEnded).mock.calls[0]?.[0]).toMatchObject({
      multiTimer: "stopwatch",
    });
  });

  it("타이머 패널을 다뤄도 열어 둔 배경음 창이 닫히지 않고 공부 중 안내는 없다", async () => {
    renderSession();
    await userEvent.click(slot().getByRole("button", { name: "배경음" }));
    const dialog = await screen.findByRole("dialog", { name: "배경음" });
    expect(within(dialog).queryByText("공부를 시작하면 들려요")).toBeNull();

    await userEvent.click(slot().getByRole("button", { name: "스톱워치" }));
    await userEvent.click(within(panel("스톱워치")!).getByRole("button", { name: "시작" }));

    expect(screen.getByRole("dialog", { name: "배경음" })).toBeInTheDocument();
  });

  it("카운트다운이 끝나 공부가 시작되면 저장해 둔 배경음을 튼다", async () => {
    setAmbientSoundStore(
      createMemoryAmbientSoundStore({ ...DEFAULT_AMBIENT_SETTINGS, mix: { white: 60 } }),
    );
    // 카운트다운은 관리 모드 새 세션에서만 센다.
    writeMeasureMode("camera");
    markSessionGuideSeen(7);
    setSessionCountdownSecondsForTest(3);
    vi.useFakeTimers();
    try {
      renderSession({ key: 1, resume: false, camera: createMockCameraAdapter() });
      await advance(0);
      expect(trackAmbientSoundChanged).not.toHaveBeenCalled();

      await advance(3000);

      expect(trackAmbientSoundChanged).toHaveBeenCalledWith({
        sounds: ["white"],
        source: "auto_start",
        roomType: "single",
      });
    } finally {
      setSessionCountdownSecondsForTest(0);
    }
  });

  it("타이머 패널을 누르면 공부시간 패널·카메라 창 위로 올라온다", () => {
    writeMeasureMode("camera");
    markSessionGuideSeen(7);
    renderSession({ key: 1, resume: false, camera: createMockCameraAdapter() });
    fireEvent.click(slot().getByRole("button", { name: "타이머" }));
    const timerPanel = panel("타이머")!;
    const studyPanel = screen.getByRole("region", { name: i18n.t("desktop:home.panel.title") });
    const cameraBox = screen.getByRole("group", { name: i18n.t("desktop:session.camera.window") });

    fireEvent.pointerDown(studyPanel, { button: 0 });
    expect(Number(studyPanel.style.zIndex)).toBeGreaterThan(Number(timerPanel.style.zIndex));

    fireEvent.pointerDown(timerPanel, { button: 0 });
    expect(Number(timerPanel.style.zIndex)).toBeGreaterThan(Number(studyPanel.style.zIndex));
    expect(Number(timerPanel.style.zIndex)).toBeGreaterThan(Number(cameraBox.style.zIndex));
  });

  it("시간을 고르던 중 스톱워치를 누르면 고르던 타이머를 닫고 스톱워치를 00:00으로 연다", async () => {
    vi.useFakeTimers();
    renderSession();
    fireEvent.click(slot().getByRole("button", { name: "타이머" }));

    fireEvent.click(slot().getByRole("button", { name: "스톱워치" }));
    await advance(1000);

    expect(trackMultiTimerClosed).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "timer", state: "setup", started: false }),
    );
    expect(within(panel("스톱워치")!).getByRole("timer", { name: "흐른 시간" })).toHaveTextContent(
      "00:00",
    );
  });

  it("시간을 고르다 X로 닫으면 시작 전 타이머가 꺼진다", () => {
    renderSession();
    fireEvent.click(slot().getByRole("button", { name: "타이머" }));

    fireEvent.click(screen.getByRole("button", { name: "타이머 패널 닫기" }));

    expect(panel("타이머")).toBeNull();
    expect(trackMultiTimerClosed).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "timer", state: "setup", started: false }),
    );
  });

  it("열린 플라이아웃에서 키보드로 레일 타이머 버튼에 포커스가 가도 창이 닫히지 않는다", async () => {
    renderSession();
    await userEvent.click(slot().getByRole("button", { name: "배경음" }));
    await screen.findByRole("dialog", { name: "배경음" });

    act(() => slot().getByRole("button", { name: "타이머" }).focus());

    expect(screen.getByRole("dialog", { name: "배경음" })).toBeInTheDocument();
  });

  it.each([
    { opener: "타이머", close: "타이머 패널 닫기" },
    { opener: "타이머", close: "취소" },
    { opener: "스톱워치", close: "타이머 패널 닫기" },
  ])(
    "타이머 패널을 X·취소로 닫으면 패널을 연 레일 버튼으로 포커스가 돌아온다 ($opener → $close)",
    async ({ opener, close }) => {
      renderSession();
      const railButton = slot().getByRole("button", { name: opener });
      await userEvent.click(railButton);

      await userEvent.click(screen.getByRole("button", { name: close }));

      expect(railButton).toHaveFocus();
    },
  );

  it("레일에서 타이머 패널을 열면 공부시간 패널 위로 올라온다", () => {
    renderSession();
    const studyPanel = screen.getByRole("region", { name: i18n.t("desktop:home.panel.title") });
    fireEvent.pointerDown(studyPanel, { button: 0 });

    fireEvent.click(slot().getByRole("button", { name: "스톱워치" }));

    expect(Number(panel("스톱워치")!.style.zIndex)).toBeGreaterThan(
      Number(studyPanel.style.zIndex),
    );
  });
});

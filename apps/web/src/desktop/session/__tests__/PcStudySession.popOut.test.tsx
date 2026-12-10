import type { StudySessionResponse } from "@focusmakers/types";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import type { HomeV3ContentProps } from "@/features/home-v3/homeV3ContentTypes";
import { writeMeasureMode } from "@/features/measure-mode/measureMode";
import { createMockCameraAdapter } from "@/features/study-session/adapters/cameraAdapter";
import { setSessionCountdownSecondsForTest } from "@/features/study-session/sessionCountdown";
import { markSessionGuideSeen } from "@/features/study-session/sessionGuide";
import { submitStudySession } from "@/features/study-session/submitStudySession";
import { trackSessionPopOutClosed, trackSessionPopOutOpened } from "@/lib/amplitude";
import i18n from "@/lib/i18n";
import { queryClient } from "@/lib/queryClient";
import { installFakeDocumentPip, type FakeDocumentPip } from "@/test/fakeDocumentPip";

import { usePcToolsHost } from "../../home/pcToolsHost";
import { PcStudySession } from "../PcStudySession";
import type { PcSessionRequest } from "../usePcSession";

vi.mock("@/features/study-session/useSessionGate", () => ({
  useSessionGate: () => ({
    ready: true,
    userId: 7,
    restored: null,
    initialSubjectId: undefined,
    subjectError: false,
    retrySubject: () => {},
    restoreFailed: false,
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
  trackSessionPopOutOpened: vi.fn(),
  trackSessionPopOutClosed: vi.fn(),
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

function SessionInBox({ request }: { request: PcSessionRequest }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const tools = usePcToolsHost(slot);
  return (
    <div ref={setBox} className="relative">
      <div ref={setSlot} />
      <PcStudySession
        request={request}
        content={content()}
        box={box}
        pending={<p>홈 패널</p>}
        onEnd={vi.fn()}
        onResult={vi.fn<(sessions: StudySessionResponse[], startedAtMs: number) => void>()}
        onWatchChange={vi.fn()}
        tools={tools}
      />
    </div>
  );
}

function renderSession(request: PcSessionRequest = { key: 1, resume: false }) {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/home?userId=7"]}>
        <Routes>
          <Route path="/home" element={<SessionInBox request={request} />} />
        </Routes>
      </MemoryRouter>
      <Toaster />
    </QueryClientProvider>,
  );
}

const toggleName = () => i18n.t("desktop:session.popOut.toggle");
const panel = () =>
  within(screen.getByRole("region", { name: i18n.t("desktop:home.panel.title") }));
const cameraWindow = () =>
  within(screen.getByRole("group", { name: i18n.t("desktop:session.camera.window") }));
const cameraSession = () => ({ key: 1, resume: false, camera: createMockCameraAdapter() });

let pip: FakeDocumentPip | null = null;
// 가짜 창은 원래 문서 밖이라 screen이 닿지 않는다.
const popOutBody = () => within(pip!.last()!.document.body);
const waitForPopOut = () => popOutBody().findByText(i18n.t("desktop:session.popOut.focus"));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  queryClient.clear();
  writeMeasureMode("timer");
});
afterEach(() => {
  // 화면을 내리면 열린 창이 세션 종료로 닫혀 알리므로, 그 호출이 다음 테스트로 넘어가지 않게 먼저 내린다.
  cleanup();
  pip?.uninstall();
  pip = null;
  toast.dismiss();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("PcStudySession 공부 상태 창 꺼내기", () => {
  it("문서 PiP가 없으면 카메라 창과 패널 헤더 어디에도 꺼내기 버튼이 없다", () => {
    writeMeasureMode("camera");
    markSessionGuideSeen(7);
    renderSession(cameraSession());

    expect(cameraWindow().queryByRole("button", { name: toggleName() })).toBeNull();
    expect(screen.queryByRole("button", { name: toggleName() })).toBeNull();
  });

  it("패널 헤더에서 꺼내면 미니 크기로 열고 이번 세션 시간과 집중 중을 보인다", async () => {
    pip = installFakeDocumentPip();
    renderSession();

    await userEvent.click(panel().getByRole("button", { name: toggleName() }));

    expect(pip.requestWindow).toHaveBeenCalledWith({ width: 240, height: 88 });
    expect(await waitForPopOut()).toBeInTheDocument();
    expect(popOutBody().getByText("00:00:00")).toBeInTheDocument();
    expect(trackSessionPopOutOpened).toHaveBeenCalledExactlyOnceWith({ from: "panel" });
  });

  it("카메라 창에서 꺼내면 카메라에서 꺼냈다고 알린다", async () => {
    writeMeasureMode("camera");
    markSessionGuideSeen(7);
    pip = installFakeDocumentPip();
    renderSession(cameraSession());

    await userEvent.click(cameraWindow().getByRole("button", { name: toggleName() }));

    await waitFor(() =>
      expect(trackSessionPopOutOpened).toHaveBeenCalledExactlyOnceWith({ from: "camera" }),
    );
  });

  it("열린 동안 두 버튼이 눌린 모양이고 다시 누르면 닫으며 사용자가 닫았다고 알린다", async () => {
    writeMeasureMode("camera");
    markSessionGuideSeen(7);
    pip = installFakeDocumentPip();
    renderSession(cameraSession());

    await userEvent.click(panel().getByRole("button", { name: toggleName() }));

    await waitFor(() =>
      expect(panel().getByRole("button", { name: toggleName() })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
    expect(cameraWindow().getByRole("button", { name: toggleName() })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await userEvent.click(cameraWindow().getByRole("button", { name: toggleName() }));

    expect(pip.last()!.closed).toBe(true);
    expect(trackSessionPopOutClosed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ by: "user" }),
    );
    expect(panel().getByRole("button", { name: toggleName() })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("창 안에서 펼치면 창을 키우고 일시정지하면 세션이 멈춘다", async () => {
    pip = installFakeDocumentPip();
    renderSession();
    await userEvent.click(panel().getByRole("button", { name: toggleName() }));

    fireEvent.click(
      await popOutBody().findByRole("button", { name: i18n.t("desktop:session.popOut.expand") }),
    );

    expect(pip.last()!.resizeBy).toHaveBeenCalledWith(104, 8);

    fireEvent.click(popOutBody().getByRole("button", { name: i18n.t("desktop:session.pause") }));

    expect(
      panel().getByRole("button", { name: i18n.t("desktop:session.resume") }),
    ).toBeInTheDocument();
  });

  it("카메라가 켜져 있으면 영상까지 들어가게 창을 더 키운다", async () => {
    writeMeasureMode("camera");
    markSessionGuideSeen(7);
    pip = installFakeDocumentPip();
    renderSession(cameraSession());
    await userEvent.click(panel().getByRole("button", { name: toggleName() }));

    fireEvent.click(
      await popOutBody().findByRole("button", { name: i18n.t("desktop:session.popOut.expand") }),
    );

    expect(pip.last()!.resizeBy).toHaveBeenCalledWith(80, 236);
  });

  // 가짜 카메라는 스트림을 내지 않아서, 일시정지로 카메라가 멈춘 뒤와 같은 스트림 없는 상태를 그대로 본다.
  it("카메라가 켜진 채 펼쳐 두고 일시정지해 스트림이 없어도 카메라 배치를 지킨다", async () => {
    writeMeasureMode("camera");
    markSessionGuideSeen(7);
    pip = installFakeDocumentPip();
    renderSession(cameraSession());
    await userEvent.click(panel().getByRole("button", { name: toggleName() }));
    fireEvent.click(
      await popOutBody().findByRole("button", { name: i18n.t("desktop:session.popOut.expand") }),
    );

    fireEvent.click(popOutBody().getByRole("button", { name: i18n.t("desktop:session.pause") }));

    expect(
      await popOutBody().findByRole("button", { name: i18n.t("desktop:session.resume") }),
    ).toBeInTheDocument();
    expect(pip.last()!.document.body.querySelector("video")).toBeNull();
    const collapse = popOutBody().getByRole("button", {
      name: i18n.t("desktop:session.popOut.collapse"),
    });
    expect(collapse.closest(".w-80")).not.toBeNull();
    expect(collapse.closest(".w-86")).toBeNull();
    expect(pip.last()!.resizeBy).toHaveBeenCalledTimes(1);
  });

  it("공부를 끝내면 창을 닫고 세션이 끝나 닫았다고 알린다", async () => {
    vi.mocked(submitStudySession).mockResolvedValue([]);
    pip = installFakeDocumentPip();
    renderSession();
    await userEvent.click(panel().getByRole("button", { name: toggleName() }));
    await waitForPopOut();

    await userEvent.click(screen.getByRole("button", { name: i18n.t("desktop:session.exit") }));
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("study-session:exitConfirm.confirm") }),
    );

    await waitFor(() => expect(pip!.last()!.closed).toBe(true));
    expect(trackSessionPopOutClosed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ by: "session_end" }),
    );
  });

  it("창을 기다리는 사이 공부가 끝나면 늦게 열린 창도 세션 종료로 닫는다", async () => {
    vi.mocked(submitStudySession).mockResolvedValue([]);
    pip = installFakeDocumentPip();
    const makeWindow = pip.requestWindow.getMockImplementation()!;
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    pip.requestWindow.mockImplementationOnce(async (...args: unknown[]) => {
      await released;
      return makeWindow(...args);
    });
    renderSession();

    await userEvent.click(panel().getByRole("button", { name: toggleName() }));
    await userEvent.click(screen.getByRole("button", { name: i18n.t("desktop:session.exit") }));
    await userEvent.click(
      screen.getByRole("button", { name: i18n.t("study-session:exitConfirm.confirm") }),
    );
    await act(async () => {
      release();
    });

    await waitFor(() => expect(pip!.last()!.closed).toBe(true));
    expect(trackSessionPopOutClosed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ by: "session_end" }),
    );
  });

  it("카운트다운 중에는 두 꺼내기 버튼이 막혀 열리지 않고, 열지 않은 채 지나가면 닫힘도 알리지 않는다", async () => {
    writeMeasureMode("camera");
    markSessionGuideSeen(7);
    setSessionCountdownSecondsForTest(3);
    vi.useFakeTimers();
    pip = installFakeDocumentPip();
    try {
      const { unmount } = renderSession(cameraSession());
      const panelToggle = panel().getByRole("button", { name: toggleName() });
      const cameraToggle = cameraWindow().getByRole("button", { name: toggleName() });

      expect(panelToggle).toBeDisabled();
      expect(cameraToggle).toBeDisabled();
      fireEvent.click(cameraToggle);
      fireEvent.click(panelToggle);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });

      expect(pip.requestWindow).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: i18n.t("desktop:session.pause") })).toBeEnabled();
      expect(cameraWindow().getByRole("button", { name: toggleName() })).toBeEnabled();

      unmount();

      expect(trackSessionPopOutOpened).not.toHaveBeenCalled();
      expect(trackSessionPopOutClosed).not.toHaveBeenCalled();
    } finally {
      setSessionCountdownSecondsForTest(0);
    }
  });
});

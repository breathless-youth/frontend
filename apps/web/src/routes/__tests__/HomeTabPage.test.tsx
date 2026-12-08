import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import type {
  NoticeResponse,
  PlannerTask,
  PlannerDayResponse,
  SessionRecoveryResponse,
} from "@focusmakers/types";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type * as ReactRouterDom from "react-router-dom";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type * as Amplitude from "@/lib/amplitude";
import type * as TokenSourceModule from "@/lib/auth/tokenSource";
import type { TokenSource } from "@/lib/auth/tokenSource";

import { NATIVE_MESSAGE_ENTRY } from "@/lib/bridge";
import { __resetRankingTabForTests } from "@/lib/rankingCapability";
import { FIXTURE_UNSEEN_ONE } from "@/lib/rankingFixtures";
import { getStreak, listStudySessionStats } from "@/lib/statsApi";
import {
  __resetOnboardingGateForTests,
  markOnboardingPending,
  markOnboardingSettled,
  onboardingRecord,
} from "@/features/onboarding/onboardingGate";
import { todayLabel } from "@/features/home/homeFormat";
import { writeMeasureMode } from "@/features/measure-mode/measureMode";
import type { RestoredSession } from "@/features/study-session/restoreActiveSession";
import { markSessionGuideSeen } from "@/features/study-session/sessionGuide";
import { consumeResumeMarker } from "@/features/study-session/sessionResume";
import { LAUNCH_SIGNAL_WAIT_MS } from "@/features/study-session/useLaunchSessionRecovery";
import { plannerDay, plannerTask } from "@/test/plannerFixtures";
import { homeMission } from "@/test/homeMissionFixtures";
import { localDateKey } from "@/lib/dateKey";
import { HomeTabPage } from "@/routes/HomeTabPage";

/** 옛 세션 마감은 자기 테스트가 따로 있다 — 여기서는 결과만 조작한다. */
const closeStaleSession = vi.hoisted(() =>
  vi.fn<() => Promise<SessionRecoveryResponse | null>>(() => Promise.resolve(null)),
);

vi.mock("@/features/study-session/closeStaleSession", () => ({ closeStaleSession }));

/** 진행 기록 조회도 자기 테스트가 따로 있다. 여기서는 결과만 조작한다. */
const restoreActiveSession = vi.hoisted(() =>
  vi.fn<() => Promise<RestoredSession | null>>(() => Promise.resolve(null)),
);

vi.mock("@/features/study-session/restoreActiveSession", () => ({ restoreActiveSession }));

const analytics = vi.hoisted(() => ({
  trackFocusStartTapped: vi.fn(),
  setStudyStatusUserProperties: vi.fn(),
}));

vi.mock("@/lib/amplitude", async (importOriginal) => ({
  ...(await importOriginal<typeof Amplitude>()),
  trackFocusStartTapped: analytics.trackFocusStartTapped,
  setStudyStatusUserProperties: analytics.setStudyStatusUserProperties,
}));

vi.mock("@/lib/statsApi", () => ({
  listStudySessionStats: vi.fn(),
  getStreak: vi.fn(),
}));

/** 홈이 앱에 보내는 시작 신호와 알림 권한 요청. 동작 자체는 각자 테스트가 본다. */
const launchSignals = vi.hoisted(() => ({
  signalLaunchReady: vi.fn(),
  requestPushPermissionOnHomeArrival: vi.fn(() => Promise.resolve("unsupported")),
}));
vi.mock("@/lib/launchReady", () => ({ signalLaunchReady: launchSignals.signalLaunchReady }));
vi.mock("@/lib/nativePushPermission", () => ({
  requestPushPermissionOnHomeArrival: launchSignals.requestPushPermissionOnHomeArrival,
}));

vi.mock("@/lib/subjectApi", () => ({ listSubjects: vi.fn(async () => []) }));

const carryoverApi = vi.hoisted(() => ({
  getPlannerDay: vi.fn<() => Promise<PlannerDayResponse>>(() =>
    Promise.resolve({
      date: "2026-11-07",
      timeZone: "Asia/Seoul",
      studySec: 0,
      focusSec: 0,
      goal: { goalSec: null, individualGoalSec: null, defaultGoalSec: null },
      subjects: [],
      records: [],
    }),
  ),
  getPlannerCarryover: vi.fn<() => Promise<PlannerTask[]>>(() => Promise.resolve([])),
  carryPlannerTasks: vi.fn<() => Promise<PlannerTask[]>>(() => Promise.resolve([])),
}));
vi.mock("@/lib/plannerApi", () => carryoverApi);

/** 홈 공지는 자기 테스트가 따로 본다. 기본은 띄울 공지가 없게 두고 복구 창 순서 테스트만 바꾼다. */
const getActiveNotices = vi.hoisted(() => vi.fn(() => Promise.resolve<NoticeResponse[]>([])));
vi.mock("@/lib/noticeApi", () => ({ getActiveNotices }));

/**
 * 홈 랭킹 팝업 응답
 *
 * 팝업 자체는 자기 테스트가 따로 본다.
 * 기본은 띄울 것이 없게 두고 순서 테스트만 바꾼다.
 */
const rankingApi = vi.hoisted(() => ({
  getRankingRecordsUnseen: vi.fn(),
  postRankingRecordsSeen: vi.fn(),
}));
vi.mock("@/lib/rankingApi", () => rankingApi);
afterEach(() => vi.unstubAllGlobals());

// 파일의 모든 describe가 같은 기본값에서 시작하게 맨 바깥에 둔다.
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL) =>
      Response.json(String(url).includes("/api/home/mission") ? homeMission(0, 0, false) : {}),
    ),
  );
  rankingApi.getRankingRecordsUnseen.mockResolvedValue({ total: 0, records: [] });
  rankingApi.postRankingRecordsSeen.mockResolvedValue(undefined);
});

vi.mock("@/lib/ddayApi", () => ({
  getDday: vi.fn(() => Promise.resolve(null)),
  putDday: vi.fn(),
  deleteDday: vi.fn(),
}));

const pcShell = vi.hoisted(() => ({ value: false }));
vi.mock("@/desktop/usePcShell", () => ({ usePcShell: () => pcShell.value }));

/** 홈이 통계를 그린 뒤 부르는 Vision 자원 미리 받기. 받기 자체는 자기 테스트가 본다. */
const prefetchVisionAssets = vi.hoisted(() => vi.fn());

vi.mock("@/features/study-session/vision/prefetchVisionAssets", () => ({
  prefetchVisionAssets,
}));

vi.mock("@/routes/lazyRoutes", () => ({ prefetchTimelapsesPage: vi.fn() }));

vi.mock("@/features/timelapse/RecentTimelapses", () => ({
  RecentTimelapses: () => <div data-testid="recent-timelapses" />,
}));

/** 기본은 출처 없음(구 앱·브라우저 단독). D-Day 블록 테스트만 가짜 출처를 끼운다. */
const tokenSourceMock = vi.hoisted(() => ({ source: null as TokenSource | null }));

vi.mock("@/lib/auth/tokenSource", async (importOriginal) => ({
  ...(await importOriginal<typeof TokenSourceModule>()),
  getTokenSource: () => tokenSourceMock.source,
}));

/**
 * `navigate()` 실제 호출 횟수를 센다(이중 탭 방지 검증용, 리뷰 반영). React가 같은 배치 안의
 * 두 번째 `navigate()` 호출이 만든 중간 상태를 커밋 한 번 없이 덮어쓸 수 있어, 목적지 컴포넌트의
 * 렌더/이펙트 횟수만으로는 실제 호출 횟수를 구분하지 못한다 — 그래서 훅을 감싸 호출 자체를 센다.
 * 라우팅은 실제 `useNavigate()`에 그대로 위임하므로 다른 테스트의 동작은 바뀌지 않는다.
 */
const { navigateSpy } = vi.hoisted(() => ({ navigateSpy: vi.fn() }));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouterDom>();
  return {
    ...actual,
    useNavigate: () => {
      const realNavigate = actual.useNavigate();
      const wrapped = (to: unknown, options?: unknown) => {
        navigateSpy(to, options);
        return (realNavigate as (to: unknown, options?: unknown) => void)(to, options);
      };
      return wrapped as typeof realNavigate;
    },
  };
});

const mockedStats = vi.mocked(listStudySessionStats);
const mockedStreak = vi.mocked(getStreak);

const statsResponse = {
  sessions: [],
  sessionCount: 1,
  totalStudySec: 7200,
  totalFocusSec: 5520, // 1시간 32분
  longestFocusSec: 3120, // 52분
  focusRate: 76.7,
  totalEventCounts: { PHONE: 0, DEVICE: 0, AWAY: 0, SLEEP: 0, SCREEN: 0, POSTURE: 0, PAUSE: 0 },
  studiedDatesInMonth: [],
};

const RECOVERED = {
  statDate: "2026-08-27",
  startedAt: "2026-08-27T12:03:00Z",
  endedAt: "2026-08-27T13:48:00Z",
  studySec: 6300,
  focusSec: 5040,
};

const RECOVERY_TITLE = "저장되지 않은 기록을 복구했어요";

const NOTICE: NoticeResponse = {
  id: 3,
  title: "점검 안내",
  content: "c",
  imageUrl: null,
  audience: "ALL",
  badgeText: null,
  buttonText: null,
  buttonUrl: null,
};

/** 네이티브가 주입하는 것과 같은 경로로 앱 실행 신호를 흘린다. */
function emitAppLaunched() {
  const receiver = (globalThis as unknown as Record<string, ((raw: string) => void) | undefined>)[
    NATIVE_MESSAGE_ENTRY
  ];
  receiver?.('{"type":"app-launched","atMs":1}');
}

function renderHome(path = "/home?userId=7") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <HomeTabPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** 이동한 목적지의 경로+쿼리를 그대로 노출하는 스텁. */
function LocationProbe({ testId }: { testId: string }) {
  const location = useLocation();
  return <div data-testid={testId}>{location.pathname + location.search}</div>;
}

function renderHomeWithRoutes(path = "/home?userId=7") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/home" element={<HomeTabPage />} />
          <Route path="/room/:id" element={<LocationProbe testId="room-stub" />} />
          <Route path="/social" element={<LocationProbe testId="social-stub" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("HomeTabPage", () => {
  // 첫 lazy 모듈 변환 시간은 화면 응답을 기다리는 시간에 포함하지 않는다.
  beforeAll(async () => {
    await import("@/features/home-v3/HomeV3Entry");
    await import("@/desktop/home/PcHomeContent");
  });
  it("토큰 계약 홈은 별도 gateway 주입 없이 실제 새 홈을 표시한다", async () => {
    tokenSourceMock.source = {
      getUserId: () => 7,
      getAccessToken: async () => "token",
      getCurrentToken: () => "token",
      hasSettled: () => true,
      subscribe: () => () => {},
      refresh: async () => "token",
    };
    mockedStats.mockResolvedValue(statsResponse);
    mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });
    carryoverApi.getPlannerDay.mockResolvedValue(plannerDay());
    const fetch = vi.fn(async (url: RequestInfo | URL) =>
      Response.json(String(url).includes("/api/home/mission") ? homeMission(0, 0, false) : {}),
    );
    vi.stubGlobal("fetch", fetch);
    try {
      renderHome();
      expect(await screen.findByRole("button", { name: "공부 시작" })).toBeInTheDocument();
      expect(await screen.findByText("오늘 공부시간")).toBeInTheDocument();
      await waitFor(() =>
        expect(fetch.mock.calls.some(([url]) => String(url).includes("/api/home/mission"))).toBe(
          true,
        ),
      );
    } finally {
      tokenSourceMock.source = null;
      vi.unstubAllGlobals();
    }
  });
  it("PC 셸에서는 토큰 계약 홈을 공부시간 패널로 그린다", async () => {
    pcShell.value = true;
    tokenSourceMock.source = {
      getUserId: () => 7,
      getAccessToken: async () => "token",
      getCurrentToken: () => "token",
      hasSettled: () => true,
      subscribe: () => () => {},
      refresh: async () => "token",
    };
    mockedStats.mockResolvedValue(statsResponse);
    mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });
    carryoverApi.getPlannerDay.mockResolvedValue(plannerDay());
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL) =>
        Response.json(String(url).includes("/api/home/mission") ? homeMission(0, 0, false) : {}),
      ),
    );
    try {
      renderHome();

      const panel = await screen.findByRole("region", { name: "공부시간" });
      expect(within(panel).getByRole("button", { name: "공부 시작" })).toBeInTheDocument();
      expect(await screen.findByRole("button", { name: "D-Day 설정" })).toBeInTheDocument();
      expect(screen.queryByText("목표 날짜를 설정하세요")).not.toBeInTheDocument();
    } finally {
      pcShell.value = false;
      tokenSourceMock.source = null;
      vi.unstubAllGlobals();
    }
  });
  beforeEach(() => {
    vi.clearAllMocks();
    closeStaleSession.mockResolvedValue(null);
    restoreActiveSession.mockResolvedValue(null);
    getActiveNotices.mockImplementation(() => Promise.resolve([]));
    localStorage.clear();
    sessionStorage.clear();
  });

  it("성공 시 순공시간·집중률·스탯 카드를 보여준다", async () => {
    mockedStats.mockResolvedValue(statsResponse);
    mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });

    renderHome();

    await waitFor(() => expect(screen.getByText("77%")).toBeInTheDocument());
    expect(screen.getByText("오늘 순공시간")).toBeInTheDocument();
    expect(screen.getByText("집중률")).toBeInTheDocument();
    expect(screen.getByText("총 공부시간").nextElementSibling).toHaveTextContent(/^2시간$/);
    expect(screen.getByText("최대 집중시간").nextElementSibling).toHaveTextContent(/^52분$/);
    expect(screen.getByText("3일 연속 공부 중")).toBeInTheDocument();
  });

  it("오늘 순공시간은 시:분:초로 적고 화면 낭독기에는 한국어 길이로 읽힌다", async () => {
    mockedStats.mockResolvedValue(statsResponse);
    mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });

    renderHome();

    await waitFor(() => expect(screen.getByText("77%")).toBeInTheDocument());
    expect(screen.getByText("1:32:00")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("1시간 32분")).toHaveClass("sr-only");
  });

  it("1분 미만 순공도 초까지 적는다", async () => {
    mockedStats.mockResolvedValue({ ...statsResponse, totalFocusSec: 4 });
    mockedStreak.mockResolvedValue({ streak: 0, maxStreak: 0, studiedDatesInRange: [] });

    renderHome();

    await waitFor(() => expect(screen.getByText("77%")).toBeInTheDocument());
    expect(screen.getByText("0:00:04")).toBeInTheDocument();
  });

  it("시간과 분이 함께 있는 스탯 값도 한 문장으로 읽힌다", async () => {
    mockedStats.mockResolvedValue({ ...statsResponse, totalStudySec: 14520 });
    mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });

    renderHome();

    await waitFor(() => expect(screen.getByText("77%")).toBeInTheDocument());
    expect(screen.getByText("총 공부시간").nextElementSibling).toHaveTextContent(/^4시간 2분$/);
  });

  it("조회 실패 시 오류 상태와 다시 시도를 보여준다", async () => {
    mockedStats.mockRejectedValue(new Error("network"));
    mockedStreak.mockRejectedValue(new Error("network"));

    renderHome();

    await waitFor(() => expect(screen.getByText("기록을 불러오지 못했어요")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "다시 시도" })).toBeInTheDocument();
  });

  it("스트릭 0일이면 0일 연속 공부 중으로 보여준다 — 기록 탭 배너와 같은 템플릿", async () => {
    mockedStats.mockResolvedValue(statsResponse);
    mockedStreak.mockResolvedValue({ streak: 0, maxStreak: 0, studiedDatesInRange: [] });

    renderHome();

    await waitFor(() => expect(screen.getByText("0일 연속 공부 중")).toBeInTheDocument());
  });

  it("userId가 없으면 데이터 조회 없이 단독 모드 안내만 보여준다", () => {
    renderHome("/home");

    expect(screen.getByText(/기기 등록 전/)).toBeInTheDocument();
    expect(mockedStats).not.toHaveBeenCalled();
  });

  describe("푸시 타겟용 공부 상태 user property", () => {
    it("통계가 오면 스트릭·주간 공부일·오늘 분·오늘 공부 여부를 한 번만 보낸다", async () => {
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({
        streak: 3,
        maxStreak: 9,
        studiedDatesInRange: ["2026-10-13", "2026-10-15"],
      });

      renderHome();

      await waitFor(() => expect(screen.getByText("77%")).toBeInTheDocument());
      await waitFor(() => expect(analytics.setStudyStatusUserProperties).toHaveBeenCalled());
      expect(analytics.setStudyStatusUserProperties).toHaveBeenCalledTimes(1);
      expect(analytics.setStudyStatusUserProperties).toHaveBeenCalledWith({
        streakDays: 3,
        maxStreak: 9,
        weekStudyDays: 2,
        todayStudyMin: 120,
        studiedToday: true,
      });
    });

    it("오늘 공부 시간이 1분 미만이면 공부하지 않은 것으로 본다", async () => {
      mockedStats.mockResolvedValue({ ...statsResponse, totalStudySec: 59 });
      mockedStreak.mockResolvedValue({ streak: 0, maxStreak: 0, studiedDatesInRange: [] });

      renderHome();

      await waitFor(() => expect(analytics.setStudyStatusUserProperties).toHaveBeenCalled());
      expect(analytics.setStudyStatusUserProperties).toHaveBeenCalledWith({
        streakDays: 0,
        maxStreak: 0,
        weekStudyDays: 0,
        todayStudyMin: 0,
        studiedToday: false,
      });
    });

    it("통계를 불러오지 못하면 보내지 않는다", async () => {
      mockedStats.mockRejectedValue(new Error("network"));
      mockedStreak.mockRejectedValue(new Error("network"));

      renderHome();

      await waitFor(() => expect(screen.getByText("기록을 불러오지 못했어요")).toBeInTheDocument());
      expect(analytics.setStudyStatusUserProperties).not.toHaveBeenCalled();
    });
  });

  describe("Vision 자원 미리 받기", () => {
    it("통계가 화면에 뜬 뒤에야 부른다 — 첫 화면과 대역폭을 다투지 않는다", async () => {
      let resolveStats: (
        value: Awaited<ReturnType<typeof listStudySessionStats>>,
      ) => void = () => {};
      mockedStats.mockReturnValue(
        new Promise((resolve) => {
          resolveStats = resolve;
        }),
      );
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });

      renderHome();
      await waitFor(() => expect(mockedStreak).toHaveBeenCalled());
      expect(prefetchVisionAssets).not.toHaveBeenCalled();

      resolveStats(statsResponse);
      await waitFor(() => expect(screen.getByText("77%")).toBeInTheDocument());
      await waitFor(() => expect(prefetchVisionAssets).toHaveBeenCalled());
    });

    it("카메라 없는 모드면 통계가 떠도 부르지 않는다", async () => {
      writeMeasureMode("timer");
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });

      renderHome();

      await waitFor(() => expect(screen.getByText("77%")).toBeInTheDocument());
      expect(prefetchVisionAssets).not.toHaveBeenCalled();
    });

    it("통계를 불러오지 못하면 부르지 않는다", async () => {
      mockedStats.mockRejectedValue(new Error("network"));
      mockedStreak.mockRejectedValue(new Error("network"));

      renderHome();

      await waitFor(() => expect(screen.getByText("기록을 불러오지 못했어요")).toBeInTheDocument());
      expect(prefetchVisionAssets).not.toHaveBeenCalled();
    });
  });

  describe("복구 안내 모달", () => {
    it("서버가 대신 확정한 기록이 있으면 모달이 뜬다", async () => {
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });
      closeStaleSession.mockResolvedValue(RECOVERED);

      renderHome();
      emitAppLaunched();

      await waitFor(() => {
        expect(screen.getByRole("dialog")).toBeInTheDocument();
      });
      expect(screen.getByText("저장되지 않은 기록을 복구했어요")).toBeInTheDocument();
      expect(screen.getByText("1시간 24분")).toBeInTheDocument();
    });

    it("확인을 누르면 닫힌다", async () => {
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });
      closeStaleSession.mockResolvedValue(RECOVERED);

      renderHome();
      emitAppLaunched();
      await waitFor(() => {
        expect(screen.getByRole("dialog")).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole("button", { name: "확인" }));

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("공지가 떠 있는 동안은 기다렸다가 공지를 닫으면 뜬다", async () => {
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });
      getActiveNotices.mockImplementation(() => Promise.resolve([NOTICE]));
      closeStaleSession.mockResolvedValue(RECOVERED);

      renderHome();
      emitAppLaunched();
      expect(await screen.findByRole("dialog", { name: "점검 안내" })).toBeInTheDocument();
      await waitFor(() => expect(closeStaleSession).toHaveBeenCalled());
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.queryByText("저장되지 않은 기록을 복구했어요")).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "닫기" }));

      expect(await screen.findByText("저장되지 않은 기록을 복구했어요")).toBeInTheDocument();
    });

    it("공지가 떠 있는 동안 홈이 다시 보여도 복구 창이 겹치지 않는다", async () => {
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });
      getActiveNotices.mockImplementation(() => Promise.resolve([NOTICE]));
      closeStaleSession.mockResolvedValue(RECOVERED);

      renderHome();
      emitAppLaunched();
      await screen.findByRole("dialog", { name: "점검 안내" });
      await waitFor(() => expect(closeStaleSession).toHaveBeenCalled());

      document.dispatchEvent(new Event("visibilitychange"));
      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.queryByText("저장되지 않은 기록을 복구했어요")).toBeNull();
    });

    it("공지 조회가 끝나지 않아도 3초 뒤 복구 창이 뜨고, 늦게 온 공지는 그 위에 뜨지 않는다", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        mockedStats.mockResolvedValue(statsResponse);
        mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });
        let resolveNotices: (value: NoticeResponse[]) => void = () => {};
        getActiveNotices.mockImplementation(
          () =>
            new Promise((resolve) => {
              resolveNotices = resolve;
            }),
        );
        closeStaleSession.mockResolvedValue(RECOVERED);

        renderHome();
        emitAppLaunched();
        await waitFor(() => expect(closeStaleSession).toHaveBeenCalled());
        await act(async () => {
          await Promise.resolve();
        });
        expect(screen.queryByText("저장되지 않은 기록을 복구했어요")).toBeNull();

        await act(async () => {
          await vi.advanceTimersByTimeAsync(3000);
        });
        expect(screen.getByText("저장되지 않은 기록을 복구했어요")).toBeInTheDocument();

        await act(async () => resolveNotices([NOTICE]));
        expect(screen.queryByRole("dialog", { name: "점검 안내" })).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("3초 마감 뒤 늦게 온 공지는 버려서, 나중에 온 복구 창만 뜬다", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        mockedStats.mockResolvedValue(statsResponse);
        mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });
        let resolveNotices: (value: NoticeResponse[]) => void = () => {};
        getActiveNotices.mockImplementation(
          () =>
            new Promise((resolve) => {
              resolveNotices = resolve;
            }),
        );
        closeStaleSession.mockResolvedValue(RECOVERED);

        renderHome();
        await waitFor(() => expect(getActiveNotices).toHaveBeenCalled());
        await act(async () => {
          await vi.advanceTimersByTimeAsync(3000);
        });
        await act(async () => resolveNotices([NOTICE]));
        expect(screen.queryByRole("dialog", { name: "점검 안내" })).toBeNull();

        emitAppLaunched();

        expect(await screen.findByText("저장되지 않은 기록을 복구했어요")).toBeInTheDocument();
        expect(screen.getAllByRole("dialog")).toHaveLength(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("복구 결과가 공지를 닫은 뒤에 와도 뜬다", async () => {
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });
      getActiveNotices.mockImplementation(() => Promise.resolve([NOTICE]));
      closeStaleSession.mockResolvedValue(RECOVERED);

      renderHome();
      fireEvent.click(await screen.findByRole("button", { name: "닫기" }));
      emitAppLaunched();

      expect(await screen.findByText("저장되지 않은 기록을 복구했어요")).toBeInTheDocument();
    });
  });

  describe("이어 공부 확인 창", () => {
    function timerDraft(): RestoredSession {
      const reportedAtMs = Date.now() - (32 * 60_000 + 5_000);
      return {
        startedAtMs: reportedAtMs - 30 * 60_000,
        reportedAtMs,
        baseStudySec: 1800,
        baseFocusSec: 1800,
        events: [],
        source: "TIMER",
      };
    }

    beforeEach(() => {
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("2시간 안에 꺼진 자율 모드 공부가 있으면 확정하지 않고 이어 갈지 묻는다", async () => {
      restoreActiveSession.mockResolvedValue(timerDraft());

      renderHome();
      emitAppLaunched();

      expect(
        await screen.findByRole("dialog", { name: "공부를 이어 갈까요?" }),
      ).toBeInTheDocument();
      expect(screen.getByText("앱 밖에 있던 32분도 공부 시간에 들어가요")).toBeInTheDocument();
      expect(closeStaleSession).not.toHaveBeenCalled();
    });

    it("이어서 공부하기를 고르면 표시를 남기고 확정 없이 카메라 없는 세션 시작을 보낸다", async () => {
      const postMessage = vi.fn();
      vi.stubGlobal("ReactNativeWebView", { postMessage });
      const draft = timerDraft();
      restoreActiveSession.mockResolvedValue(draft);

      renderHome();
      emitAppLaunched();
      fireEvent.click(await screen.findByRole("button", { name: "이어서 공부하기" }));

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).toBeNull();
      });
      expect(closeStaleSession).not.toHaveBeenCalled();
      const started = postMessage.mock.calls
        .map(([raw]) => JSON.parse(String(raw)) as Record<string, unknown>)
        .find((message) => message.type === "start-session");
      expect(started).toMatchObject({ measureMode: "timer" });
      expect(consumeResumeMarker(draft.startedAtMs)).toBe(true);
    });

    it("앱에 세션 시작을 넘기지 못하면 표시를 지우고 창을 연 채 다시 고를 수 있게 한다", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const postMessage = vi.fn(() => {
        throw new Error("bridge closed");
      });
      vi.stubGlobal("ReactNativeWebView", { postMessage });
      const draft = timerDraft();
      restoreActiveSession.mockResolvedValue(draft);

      renderHome();
      emitAppLaunched();
      fireEvent.click(await screen.findByRole("button", { name: "이어서 공부하기" }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "이어서 공부하기" })).toBeEnabled();
      });
      expect(screen.getByRole("dialog", { name: "공부를 이어 갈까요?" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "나간 시점에서 끝내기" })).toBeEnabled();
      expect(postMessage).toHaveBeenCalled();
      expect(consumeResumeMarker(draft.startedAtMs)).toBe(false);
      vi.mocked(console.warn).mockRestore();
    });

    it.each([
      ["확정한 기록이 있으면 2시간 사유로 복구 창을 띄운다", { ...RECOVERED, source: "TIMER" }],
      ["확정할 기록이 없으면 창만 닫는다", null],
    ] as const)(
      "창을 연 채 2시간이 지나 이어서 공부하기를 누르면 세션을 열지 않고 끝낸다: %s",
      async (_label, recovered) => {
        const postMessage = vi.fn();
        vi.stubGlobal("ReactNativeWebView", { postMessage });
        restoreActiveSession.mockResolvedValue(timerDraft());
        closeStaleSession.mockResolvedValue(recovered);

        renderHome();
        emitAppLaunched();
        const resume = await screen.findByRole("button", { name: "이어서 공부하기" });
        vi.useFakeTimers({ toFake: ["Date"] });
        try {
          vi.setSystemTime(Date.now() + 2 * 60 * 60_000);
          fireEvent.click(resume);

          await waitFor(() => {
            expect(screen.queryByRole("dialog", { name: "공부를 이어 갈까요?" })).toBeNull();
          });
        } finally {
          vi.useRealTimers();
        }
        expect(closeStaleSession).toHaveBeenCalledTimes(1);
        const messages = postMessage.mock.calls.map(
          ([raw]) => JSON.parse(String(raw)) as Record<string, unknown>,
        );
        expect(messages.some((message) => message.type === "start-session")).toBe(false);
        const awayLimitText = "앱 밖에 2시간 넘게 있어서 앱을 나간 시점까지 기록을 저장했어요";
        if (recovered === null) {
          expect(screen.queryByText(awayLimitText)).toBeNull();
        } else {
          expect(await screen.findByText(awayLimitText)).toBeInTheDocument();
        }
      },
    );

    it("나간 시점에서 끝내기를 고르면 기록을 확정하고 복구 창 없이 창만 닫는다", async () => {
      restoreActiveSession.mockResolvedValue(timerDraft());
      closeStaleSession.mockResolvedValue(RECOVERED);

      renderHome();
      emitAppLaunched();
      fireEvent.click(await screen.findByRole("button", { name: "나간 시점에서 끝내기" }));

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).toBeNull();
      });
      expect(closeStaleSession).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(RECOVERY_TITLE)).toBeNull();
    });

    it("2시간이 지나 서버가 확정한 자율 모드 기록이면 복구 창이 그 사유를 보여 준다", async () => {
      closeStaleSession.mockResolvedValue({ ...RECOVERED, source: "TIMER" });

      renderHome();
      emitAppLaunched();

      expect(
        await screen.findByText("앱 밖에 2시간 넘게 있어서 앱을 나간 시점까지 기록을 저장했어요"),
      ).toBeInTheDocument();
    });
  });

  it("ⓘ를 누르면 연속 공부 기준 안내가 열린다 — 터치에서도 탭 한 번으로", async () => {
    mockedStats.mockResolvedValue(statsResponse);
    mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });

    renderHome();

    await waitFor(() => expect(screen.getByText("3일 연속 공부 중")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "연속 공부 기준 안내" }));
    expect(
      await screen.findByText("하루 5분 이상 공부하면 연속 공부가 이어져요", {
        selector: "[data-state]",
      }),
    ).toBeInTheDocument();
  });

  describe("주간 도트 — 이번 주 공부한 날", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("오늘은 오늘, 공부한 날은 공부함, 나머지는 기록 없음으로 읽힌다", async () => {
      // 2026-07-28 KST 정오(화요일). Date만 가짜로 두어 react-query 타이머는 그대로 돈다.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-07-28T03:00:00Z"));
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({
        streak: 3,
        maxStreak: 9,
        studiedDatesInRange: ["2026-07-26", "2026-07-27"],
      });

      renderHome();

      await waitFor(() => expect(screen.getByText("3일 연속 공부 중")).toBeInTheDocument());
      expect(screen.getByRole("img", { name: "일요일, 공부함" })).toBeInTheDocument();
      expect(screen.getByRole("img", { name: "월요일, 공부함" })).toBeInTheDocument();
      expect(screen.getByRole("img", { name: "화요일, 오늘" })).toBeInTheDocument();
      expect(screen.getByRole("img", { name: "수요일, 기록 없음" })).toBeInTheDocument();
    });
  });

  describe("친구 초대 카드 — 소셜 탭 이동", () => {
    // 웹뷰 테스트가 심은 브리지 전역이 브라우저 단독 테스트로 새면 폴백 경로가 죽는다.
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("웹뷰에서는 navigate-tab 브리지로 네이티브 소셜 탭을 연다 — 웹 라우팅하지 않는다", async () => {
      const postMessage = vi.fn();
      vi.stubGlobal("ReactNativeWebView", { postMessage });
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });

      renderHomeWithRoutes();

      await waitFor(() => expect(screen.getByText("오늘 순공시간")).toBeInTheDocument());
      fireEvent.click(screen.getByRole("button", { name: /그룹 스터디하러 이동/ }));

      expect(postMessage).toHaveBeenCalledWith(
        expect.stringContaining('"type":"navigate-tab","tab":"social"') as unknown as string,
      );
      expect(postMessage).toHaveBeenCalledWith(
        expect.stringContaining('"via":"invite_card"') as unknown as string,
      );
      // 웹 라우터로 /social에 가면 홈 탭 웹뷰 안의 문서만 바뀌어 탭바와 어긋난다.
      expect(screen.queryByTestId("social-stub")).not.toBeInTheDocument();
    });

    it("빠르게 두 번 누르면 navigate-tab을 한 번만 보낸다", async () => {
      const postMessage = vi.fn();
      vi.stubGlobal("ReactNativeWebView", { postMessage });
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });

      renderHomeWithRoutes();

      await waitFor(() => expect(screen.getByText("오늘 순공시간")).toBeInTheDocument());
      const card = screen.getByRole("button", { name: /그룹 스터디하러 이동/ });
      fireEvent.click(card);
      fireEvent.click(card);

      // 마운트 시 나가는 handshake 메시지는 세지 않는다.
      const navigateCalls = postMessage.mock.calls.filter(([raw]) =>
        String(raw).includes('"type":"navigate-tab"'),
      );
      expect(navigateCalls).toHaveLength(1);
    });

    it("브라우저 단독 모드에서는 쿼리를 승계해 웹 /social로 이동한다", async () => {
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });

      renderHomeWithRoutes();

      await waitFor(() => expect(screen.getByText("오늘 순공시간")).toBeInTheDocument());
      fireEvent.click(screen.getByRole("button", { name: /그룹 스터디하러 이동/ }));

      const stub = await screen.findByTestId("social-stub");
      expect(stub.textContent).toBe("/social?userId=7");
    });

    it("타이틀 두 줄이 보이고 옛 부제는 없다", async () => {
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });

      renderHomeWithRoutes();

      await waitFor(() => expect(screen.getByText("오늘 순공시간")).toBeInTheDocument());

      const card = screen.getByRole("button", { name: /그룹 스터디하러 이동/ });
      expect(card).toHaveTextContent("오늘은 혼자 집중하기 힘든가요?");
      expect(card).toHaveTextContent("사람들과 함께 공부해보세요");
      expect(screen.queryByText("친구들을 초대해서 같이 공부해보세요")).not.toBeInTheDocument();
      // <br />로만 줄바꿈하면 textContent에 구분자가 안 남아 문장이 그대로 붙는다.
      const normalizedText = (card.textContent ?? "").replace(/\s+/g, " ").trim();
      expect(normalizedText).toBe(
        "오늘은 혼자 집중하기 힘든가요? 사람들과 함께 공부해보세요 그룹 스터디하러 이동",
      );
    });
  });

  describe("공부 시작 CTA", () => {
    beforeEach(() => markSessionGuideSeen(7));

    it("쿼리를 승계해 세션 라우트로 바로 이동하고 출처를 남긴다", async () => {
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });

      renderHomeWithRoutes();

      await waitFor(() => expect(screen.getByText("오늘 순공시간")).toBeInTheDocument());
      fireEvent.click(screen.getByRole("button", { name: "공부 시작" }));

      const stub = await screen.findByTestId("room-stub");
      expect(stub.textContent).toBe("/room/1?userId=7");
      expect(analytics.trackFocusStartTapped).toHaveBeenCalledWith("home");
    });

    it("빠르게 두 번 누르면 세션도 한 번만 시작한다", async () => {
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });

      renderHomeWithRoutes();

      await waitFor(() => expect(screen.getByText("오늘 순공시간")).toBeInTheDocument());
      const cta = screen.getByRole("button", { name: "공부 시작" });
      fireEvent.click(cta);
      fireEvent.click(cta);

      await screen.findByTestId("room-stub");
      expect(navigateSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe("홈 메달 자동 안내 제거", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      window.history.replaceState(null, "", "/");
      __resetRankingTabForTests();
    });

    it("공지가 뜬 실행에는 공지를 닫아도 랭킹 팝업을 띄우지 않는다", async () => {
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });
      getActiveNotices.mockImplementation(() => Promise.resolve([NOTICE]));
      rankingApi.getRankingRecordsUnseen.mockResolvedValue(FIXTURE_UNSEEN_ONE);

      renderHome();
      fireEvent.click(await screen.findByRole("button", { name: "닫기" }));
      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.queryByRole("dialog")).toBeNull();
      expect(rankingApi.getRankingRecordsUnseen).not.toHaveBeenCalled();
    });

    it("복구 창이 뜬 실행에는 확인을 눌러도 랭킹 팝업을 띄우지 않는다", async () => {
      window.history.replaceState(null, "", "/home?ranking=1");
      __resetRankingTabForTests();
      // 셸처럼 준비 신호를 받은 자리에서 실행 신호로 답한다.
      const postMessage = vi.fn((raw: string) => {
        if ((JSON.parse(raw) as { type: string }).type === "home-ready") {
          emitAppLaunched();
        }
      });
      vi.stubGlobal("ReactNativeWebView", { postMessage });
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });
      closeStaleSession.mockResolvedValue(RECOVERED);
      rankingApi.getRankingRecordsUnseen.mockResolvedValue(FIXTURE_UNSEEN_ONE);

      renderHome();
      fireEvent.click(await screen.findByRole("button", { name: "확인" }));
      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.queryByRole("dialog")).toBeNull();
      expect(rankingApi.getRankingRecordsUnseen).not.toHaveBeenCalled();
    });

    it("공지와 복구가 없어도 메달을 자동 조회하거나 본 것으로 처리하지 않는다", async () => {
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });
      rankingApi.getRankingRecordsUnseen.mockResolvedValue(FIXTURE_UNSEEN_ONE);
      renderHome();
      await screen.findByText("오늘 순공시간");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(rankingApi.getRankingRecordsUnseen).not.toHaveBeenCalled();
      expect(rankingApi.postRankingRecordsSeen).not.toHaveBeenCalled();
    });

    it("늦게 복구 결과가 와도 메달 없이 복구 안내만 표시한다", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        window.history.replaceState(null, "", "/home?ranking=1");
        __resetRankingTabForTests();
        vi.stubGlobal("ReactNativeWebView", { postMessage: vi.fn() });
        mockedStats.mockResolvedValue(statsResponse);
        mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });
        closeStaleSession.mockResolvedValue(RECOVERED);
        rankingApi.getRankingRecordsUnseen.mockResolvedValue(FIXTURE_UNSEEN_ONE);
        renderHome();
        await act(async () => vi.advanceTimersByTimeAsync(LAUNCH_SIGNAL_WAIT_MS));
        expect(screen.queryByRole("dialog")).toBeNull();
        emitAppLaunched();
        expect(await screen.findByText(RECOVERY_TITLE)).toBeInTheDocument();
        expect(screen.queryByText("1위로 마감했어요")).toBeNull();
        expect(rankingApi.getRankingRecordsUnseen).not.toHaveBeenCalled();
        expect(rankingApi.postRankingRecordsSeen).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("이번 실행 표시를 저장하지 못한 기기", () => {
    let restoreStorage: () => void = () => {};

    beforeEach(() => {
      // sessionStorage 쓰기만 막고 localStorage는 그대로 둔다.
      const original = Storage.prototype.setItem;
      const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
        this: Storage,
        key: string,
        value: string,
      ) {
        if (this === window.sessionStorage) {
          throw new Error("blocked");
        }
        original.call(this, key, value);
      });
      vi.spyOn(console, "warn").mockImplementation(() => {});
      restoreStorage = () => {
        spy.mockRestore();
        vi.mocked(console.warn).mockRestore();
      };
      mockedStats.mockResolvedValue(statsResponse);
      mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });
      rankingApi.getRankingRecordsUnseen.mockResolvedValue(FIXTURE_UNSEEN_ONE);
    });

    afterEach(() => {
      restoreStorage();
      vi.unstubAllGlobals();
      Reflect.deleteProperty(document, "visibilityState");
      window.history.replaceState(null, "", "/");
      __resetRankingTabForTests();
    });

    it("공지를 띄운 문서에서는 공지를 닫아도 랭킹 팝업을 띄우지 않는다", async () => {
      getActiveNotices.mockImplementation(() => Promise.resolve([NOTICE]));

      renderHome();
      fireEvent.click(await screen.findByRole("button", { name: "닫기" }));
      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.queryByRole("dialog")).toBeNull();
      expect(rankingApi.getRankingRecordsUnseen).not.toHaveBeenCalled();
    });

    it("복구 창이 뜬 문서에서는 랭킹 팝업이 앞서지 않고, 확인을 눌러도 띄우지 않는다", async () => {
      window.history.replaceState(null, "", "/home?ranking=1");
      __resetRankingTabForTests();
      const postMessage = vi.fn((raw: string) => {
        if ((JSON.parse(raw) as { type: string }).type === "home-ready") {
          emitAppLaunched();
        }
      });
      vi.stubGlobal("ReactNativeWebView", { postMessage });
      closeStaleSession.mockResolvedValue(RECOVERED);

      renderHome();
      expect(await screen.findByText(RECOVERY_TITLE)).toBeInTheDocument();
      expect(screen.queryByText("1위로 마감했어요")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "확인" }));
      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.queryByRole("dialog")).toBeNull();
      expect(rankingApi.getRankingRecordsUnseen).not.toHaveBeenCalled();
    });

    it("메달 판단 없이 다음 보임 평가의 공지를 표시한다", async () => {
      getActiveNotices.mockResolvedValueOnce([]).mockResolvedValue([NOTICE]);
      renderHome();
      await waitFor(() => expect(getActiveNotices).toHaveBeenCalledTimes(1));
      act(() => document.dispatchEvent(new Event("visibilitychange")));
      expect(await screen.findByText(NOTICE.title)).toBeInTheDocument();
      expect(rankingApi.getRankingRecordsUnseen).not.toHaveBeenCalled();
      expect(rankingApi.postRankingRecordsSeen).not.toHaveBeenCalled();
    });
  });
});

describe("HomeTabPage — 좌상단 D-Day", () => {
  afterEach(() => {
    tokenSourceMock.source = null;
  });

  it("토큰 출처가 없는 문서에는 로고와 날짜가 남는다", async () => {
    mockedStats.mockResolvedValue(statsResponse);
    mockedStreak.mockResolvedValue({ streak: 0, maxStreak: 0, studiedDatesInRange: [] });
    renderHome();

    expect(
      await screen.findByRole("heading", { level: 1, name: "FocusMakers" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "D-Day 설정" })).not.toBeInTheDocument();
  });

  it("토큰 출처가 있는데 첫 토큰이 아직이면 구 헤더도 등록 전 안내도 그리지 않는다", async () => {
    tokenSourceMock.source = {
      getUserId: () => null,
      getAccessToken: () => null,
      hasSettled: () => false,
      subscribe: () => () => {},
    } as unknown as TokenSource;
    renderHome("/home");

    // 온보딩 판정을 기다리는 동안이라 배경만 그린다
    expect(await screen.findByTestId("home-tab-page")).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { level: 1, name: "FocusMakers" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "D-Day 설정" })).not.toBeInTheDocument();
    // 본문도 같은 로딩이다 — "등록 전"이라고 단정하지 않는다
    expect(screen.queryByText(/기기 등록 전이에요/)).not.toBeInTheDocument();
  });

  it("토큰 문서면 좌상단이 D-Day 블록이 된다", async () => {
    tokenSourceMock.source = {
      getUserId: () => 7,
      getAccessToken: () => "token",
      hasSettled: () => true,
      subscribe: () => () => {},
    } as unknown as TokenSource;
    mockedStats.mockResolvedValue(statsResponse);
    mockedStreak.mockResolvedValue({ streak: 0, maxStreak: 0, studiedDatesInRange: [] });
    renderHome("/home");

    expect(await screen.findByRole("button", { name: "D-Day 설정" })).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { level: 1, name: "FocusMakers" }),
    ).not.toBeInTheDocument();
    // 시안대로 헤더는 D-Day 블록 하나다 — 오른쪽 날짜는 구 문서에만 있다
    expect(screen.queryByText(todayLabel())).not.toBeInTheDocument();
    // 블록은 버튼이라 스크린리더용 h1을 따로 둔다
    expect(screen.getByRole("heading", { level: 1, name: "홈" })).toBeInTheDocument();
  });

  it("플래너 카드가 홈의 00시 날짜를 전달하고 빠르게 두 번 눌러도 한 번만 이동한다", async () => {
    tokenSourceMock.source = {
      getUserId: () => 7,
      getAccessToken: () => "token",
      hasSettled: () => true,
      subscribe: () => () => {},
    } as unknown as TokenSource;
    mockedStats.mockResolvedValue(statsResponse);
    mockedStreak.mockResolvedValue({ streak: 0, maxStreak: 0, studiedDatesInRange: [] });
    renderHome("/home?guestAuth=1");

    const button = await screen.findByRole("button", { name: /^플래너/ });
    navigateSpy.mockClear();
    fireEvent.click(button);
    fireEvent.click(button);

    // 날짜 없이 열어 오늘의 플래너가 되고, 셸이 붙인 쿼리는 그대로 들고 간다.
    expect(navigateSpy).toHaveBeenCalledTimes(1);
    expect(navigateSpy).toHaveBeenCalledWith(
      // 들어온 탭을 주소에도 싣는다 — 웹뷰가 다시 로드되면 state는 사라지고 주소만 남는다.
      { pathname: "/planner", search: `?guestAuth=1&date=${localDateKey()}&from=home` },
      { state: { via: "home" } },
    );
  });

  it("토큰 출처가 없는 문서의 헤더에는 플래너 버튼이 없다", async () => {
    mockedStats.mockResolvedValue(statsResponse);
    mockedStreak.mockResolvedValue({ streak: 0, maxStreak: 0, studiedDatesInRange: [] });
    renderHome();

    await screen.findByRole("heading", { level: 1, name: "FocusMakers" });
    expect(screen.queryByRole("button", { name: "플래너" })).not.toBeInTheDocument();
  });
});

describe("HomeTabPage — 최근 타임랩스 (BY-895)", () => {
  it("초대 카드 다음에 보인다", async () => {
    renderHome();

    const section = await screen.findByTestId("recent-timelapses");
    const invite = screen.getByRole("button", { name: /그룹 스터디하러 이동/ });

    expect(invite.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("HomeTabPage — 첫 실행 온보딩", () => {
  function tokenDocument() {
    tokenSourceMock.source = {
      getUserId: () => 7,
      getAccessToken: () => "token",
      hasSettled: () => true,
      subscribe: () => () => {},
    } as unknown as TokenSource;
  }

  /** 앱이 이번 실행에서 계정을 새로 만들었다는 표시(`newUser=1`)를 웹뷰 주소에 붙인다. */
  function newUserLaunch() {
    window.history.replaceState(null, "", "/home?newUser=1");
    __resetOnboardingGateForTests();
  }

  function renderWithOnboardingRoute() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/home?theme=dark"]}>
          <Routes>
            <Route path="/home" element={<HomeTabPage />} />
            <Route path="/onboarding" element={<LocationProbe testId="onboarding-stub" />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    __resetOnboardingGateForTests();
    closeStaleSession.mockResolvedValue(null);
    mockedStats.mockResolvedValue(statsResponse);
    mockedStreak.mockResolvedValue({ streak: 0, maxStreak: 0, studiedDatesInRange: [] });
    tokenDocument();
  });

  afterEach(() => {
    tokenSourceMock.source = null;
    window.history.replaceState(null, "", "/");
    __resetOnboardingGateForTests();
  });

  it("새로 가입한 계정은 쿼리를 유지한 채 온보딩으로 보내고 진행 중 기록을 남긴다", async () => {
    newUserLaunch();

    renderWithOnboardingRoute();

    expect(await screen.findByTestId("onboarding-stub")).toHaveTextContent(
      "/onboarding?theme=dark",
    );
    expect(onboardingRecord(7)).toBe("pending");
    expect(launchSignals.signalLaunchReady).not.toHaveBeenCalled();
    expect(launchSignals.requestPushPermissionOnHomeArrival).not.toHaveBeenCalled();
  });

  it("온보딩을 중간에 끈 계정은 새 계정 표시가 없어도 다시 온보딩으로 보낸다", async () => {
    markOnboardingPending(7);

    renderWithOnboardingRoute();

    expect(await screen.findByTestId("onboarding-stub")).toBeInTheDocument();
  });

  it("온보딩을 끝낸 계정은 새 계정 표시가 남아 있어도 홈이다", async () => {
    newUserLaunch();
    markOnboardingSettled(7);

    renderWithOnboardingRoute();

    expect(await screen.findByRole("button", { name: "공부 시작" })).toBeInTheDocument();
  });

  it("기존 계정은 홈에 머물고 시작 신호를 보낸다", async () => {
    renderWithOnboardingRoute();

    expect(await screen.findByRole("button", { name: "공부 시작" })).toBeInTheDocument();
    expect(launchSignals.signalLaunchReady).toHaveBeenCalled();
    expect(onboardingRecord(7)).toBeNull();
  });

  it("홈에 머무는 계정은 홈 도착 알림 권한 요청을 부른다", async () => {
    renderWithOnboardingRoute();
    await screen.findByRole("button", { name: "공부 시작" });

    expect(launchSignals.requestPushPermissionOnHomeArrival).toHaveBeenCalled();
  });

  it("토큰 출처가 없는 구버전 문서는 새 계정 표시와 상관없이 홈이다", async () => {
    tokenSourceMock.source = null;
    newUserLaunch();

    renderHome();

    expect(await screen.findByRole("button", { name: "공부 시작" })).toBeInTheDocument();
    expect(launchSignals.signalLaunchReady).toHaveBeenCalled();
  });
});

describe("못 끝낸 할 일의 마지막 홈 순서", () => {
  const pendingTask = plannerTask({ date: "2020-01-01" });
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    focusManager.setFocused(true);
    tokenSourceMock.source = {
      getUserId: () => 7,
      hasSettled: () => true,
      getAccessToken: async () => "token",
      getCurrentToken: () => "token",
      refresh: async () => "token",
      subscribe: () => () => {},
    };
    mockedStats.mockResolvedValue(statsResponse);
    mockedStreak.mockResolvedValue({ streak: 3, maxStreak: 9, studiedDatesInRange: [] });
    closeStaleSession.mockResolvedValue(null);
    getActiveNotices.mockResolvedValue([]);
    carryoverApi.getPlannerCarryover.mockResolvedValue([pendingTask]);
    carryoverApi.carryPlannerTasks.mockResolvedValue([]);
    launchSignals.requestPushPermissionOnHomeArrival.mockResolvedValue("unsupported");
  });
  afterEach(() => {
    tokenSourceMock.source = null;
    focusManager.setFocused(undefined);
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/");
    __resetRankingTabForTests();
  });
  it("권한 응답 뒤 메달 판단 없이 미완료 후보를 띄운다", async () => {
    let finishPermission = (_value: string) => {};
    launchSignals.requestPushPermissionOnHomeArrival.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishPermission = resolve;
        }),
    );
    rankingApi.getRankingRecordsUnseen.mockResolvedValue(FIXTURE_UNSEEN_ONE);
    renderHome();
    await screen.findByRole("button", { name: "공부 시작" });
    expect(carryoverApi.getPlannerCarryover).not.toHaveBeenCalled();
    await act(async () => finishPermission("granted"));
    expect(
      await screen.findByRole("dialog", { name: "못 끝낸 할 일이 1개 있어요" }),
    ).toBeInTheDocument();
    expect(rankingApi.getRankingRecordsUnseen).not.toHaveBeenCalled();
    expect(rankingApi.postRankingRecordsSeen).not.toHaveBeenCalled();
  });

  it("공지를 닫으면 같은 홈 접속에서 미완료 안내를 이어 띄운다", async () => {
    getActiveNotices.mockResolvedValue([NOTICE]);
    renderHome();
    await screen.findByText(NOTICE.title);
    expect(carryoverApi.getPlannerCarryover).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(
      await screen.findByRole("dialog", { name: "못 끝낸 할 일이 1개 있어요" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(NOTICE.title)).toBeNull();
  });

  it("공지와 복구가 있으면 하나씩 닫은 뒤 같은 접속의 미완료 안내로 이어진다", async () => {
    vi.stubGlobal("ReactNativeWebView", {
      postMessage: vi.fn((raw: string) => {
        if ((JSON.parse(raw) as { type: string }).type === "home-ready") emitAppLaunched();
      }),
    });
    getActiveNotices.mockResolvedValue([NOTICE]);
    closeStaleSession.mockResolvedValue(RECOVERED);
    renderHome();
    await screen.findByText(NOTICE.title);
    expect(screen.queryByText(RECOVERY_TITLE)).toBeNull();
    expect(carryoverApi.getPlannerCarryover).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(await screen.findByText(RECOVERY_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(NOTICE.title)).toBeNull();
    expect(carryoverApi.getPlannerCarryover).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "확인" }));
    expect(
      await screen.findByRole("dialog", { name: "못 끝낸 할 일이 1개 있어요" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(RECOVERY_TITLE)).toBeNull();
    expect(screen.getAllByRole("dialog", { hidden: true })).toHaveLength(1);
    expect(rankingApi.getRankingRecordsUnseen).not.toHaveBeenCalled();
    expect(rankingApi.postRankingRecordsSeen).not.toHaveBeenCalled();
  });

  it("공지가 열린 채 다시 홈에 와도 닫은 뒤 같은 접속에서 미완료 안내를 띄운다", async () => {
    getActiveNotices.mockResolvedValue([NOTICE]);
    renderHome();
    await screen.findByText(NOTICE.title);
    act(() => focusManager.setFocused(false));
    act(() => focusManager.setFocused(true));
    expect(carryoverApi.getPlannerCarryover).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(
      await screen.findByRole("dialog", { name: "못 끝낸 할 일이 1개 있어요" }),
    ).toBeInTheDocument();
  });

  it("이전 미완료가 없으면 복구 확인 뒤 추가 안내를 표시하지 않는다", async () => {
    carryoverApi.getPlannerCarryover.mockResolvedValue([]);
    vi.stubGlobal("ReactNativeWebView", {
      postMessage: vi.fn((raw: string) => {
        if ((JSON.parse(raw) as { type: string }).type === "home-ready") emitAppLaunched();
      }),
    });
    closeStaleSession.mockResolvedValue(RECOVERED);
    renderHome();
    fireEvent.click(await screen.findByRole("button", { name: "확인" }));
    await waitFor(() => expect(carryoverApi.getPlannerCarryover).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(rankingApi.getRankingRecordsUnseen).not.toHaveBeenCalled();
  });

  it("늦은 복구 동안 미완료 선택을 보존하고 확인 뒤 같은 접속에 이어 띄운다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.stubGlobal("ReactNativeWebView", { postMessage: vi.fn() });
      carryoverApi.getPlannerCarryover.mockResolvedValue([
        pendingTask,
        plannerTask({ key: "t:2", name: "영어 듣기", date: "2020-01-02" }),
      ]);
      closeStaleSession.mockResolvedValue(RECOVERED);
      renderHome();
      await act(async () => vi.advanceTimersByTimeAsync(LAUNCH_SIGNAL_WAIT_MS));
      await screen.findByRole("dialog", { name: "못 끝낸 할 일이 2개 있어요" });
      fireEvent.click(screen.getByRole("checkbox", { name: "영어 듣기" }));
      expect(screen.getByRole("button", { name: "1개 가져오기" })).toBeInTheDocument();
      emitAppLaunched();
      expect(await screen.findByText(RECOVERY_TITLE)).toBeInTheDocument();
      expect(screen.queryByText("못 끝낸 할 일이 2개 있어요")).toBeNull();
      expect(screen.getAllByRole("dialog", { hidden: true })).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: "확인" }));
      expect(
        await screen.findByRole("dialog", { name: "못 끝낸 할 일이 2개 있어요" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("checkbox", { name: "영어 듣기" })).not.toBeChecked();
      fireEvent.click(screen.getByRole("button", { name: "1개 가져오기" }));
      await waitFor(() =>
        expect(carryoverApi.carryPlannerTasks).toHaveBeenCalledWith(
          { offeredKeys: [pendingTask.key, "t:2"], selectedKeys: [pendingTask.key] },
          expect.objectContaining({ timeZone: expect.any(String) }),
        ),
      );
      expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

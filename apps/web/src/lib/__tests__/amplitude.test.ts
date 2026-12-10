import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ANALYTICS_PARAM_VALUE_PATTERN } from "@focusmakers/types";

const mocks = vi.hoisted(() => {
  class FakeIdentify {
    readonly sets: Array<[string, unknown]> = [];
    readonly setOnces: Array<[string, unknown]> = [];
    set(key: string, value: unknown) {
      this.sets.push([key, value]);
      return this;
    }
    setOnce(key: string, value: unknown) {
      this.setOnces.push([key, value]);
      return this;
    }
  }
  return {
    init: vi.fn(),
    track: vi.fn(),
    identify: vi.fn(),
    setUserId: vi.fn(),
    reset: vi.fn(),
    add: vi.fn(),
    sessionReplayPlugin: vi.fn((options: unknown) => ({ name: "session-replay", options })),
    engagementPlugin: vi.fn(() => ({ name: "engagement", type: "enrichment" })),
    showToast: vi.fn(),
    FakeIdentify,
  };
});

vi.mock("@amplitude/analytics-browser", () => ({
  init: mocks.init,
  track: mocks.track,
  identify: mocks.identify,
  setUserId: mocks.setUserId,
  reset: mocks.reset,
  add: mocks.add,
  Identify: mocks.FakeIdentify,
}));

vi.mock("@amplitude/plugin-session-replay-browser", () => ({
  sessionReplayPlugin: mocks.sessionReplayPlugin,
}));

// 실제 모듈은 CDN에서 원격 번들을 로드하는 로더다 — 단위 테스트에서는 등록 여부·순서만 본다
// (jsdom에서 왜 실물을 못 돌리는지는 `amplitudePipeline.test.ts`의 mock 주석 참고).
vi.mock("@amplitude/engagement-browser", () => ({
  plugin: mocks.engagementPlugin,
}));

vi.mock("../toast", () => ({
  showToast: mocks.showToast,
}));

// 모듈이 initialized 플래그를 들고 있어 테스트마다 새로 로드한다.
async function loadModule() {
  return await import("../amplitude");
}

describe("온보딩 후 7일 내 다른 날 재순공", () => {
  const ended = {
    startedAtMs: Date.parse("2026-11-06T09:55:00+09:00"),
    roomType: "single",
    studySec: 300,
    focusSec: 300,
    pauseSec: 0,
    distractionSec: 0,
    endReason: "MANUAL",
    pauseTrigger: null,
    willSubmit: true,
  } as const;

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-06T10:00:00+09:00"));
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it("서로 다른 한국 날짜에 300초 세션을 끝내면 한 번 집계한다", async () => {
    const m = await loadModule();
    m.initAmplitude();
    m.setAmplitudeUserId(7);
    m.trackOnboardingCompleted();
    m.trackStudySessionEnded(ended);
    m.trackStudySessionEnded(ended);
    expect(
      mocks.track.mock.calls.filter(([name]) => name === "onboarding_week_study_repeated"),
    ).toHaveLength(0);

    vi.setSystemTime(new Date("2026-11-07T00:00:00+09:00"));
    m.trackStudySessionEnded({ ...ended, roomType: "social", startedAtMs: Date.now() - 300_000 });
    m.trackStudySessionEnded(ended);

    expect(
      mocks.track.mock.calls.filter(([name]) => name === "onboarding_week_study_repeated"),
    ).toHaveLength(1);
    expect(mocks.track).toHaveBeenCalledWith(
      "onboarding_completed",
      { repeat_tracking_version: 1 },
      { time: Date.parse("2026-11-06T10:00:00+09:00") },
    );
  });

  it("SDK 처리 중 자정이 지나도 세션 종료 시각으로 날짜를 고정한다", async () => {
    const m = await loadModule();
    m.initAmplitude();
    m.setAmplitudeUserId(7);
    m.trackOnboardingCompleted();
    const midnight = Date.parse("2026-11-07T00:00:00+09:00");
    vi.setSystemTime(midnight - 1);
    mocks.track.mockImplementationOnce(() => {
      vi.setSystemTime(midnight);
    });
    m.trackStudySessionEnded(ended);
    expect(mocks.track).toHaveBeenCalledWith("study_session_ended", expect.any(Object), {
      time: midnight - 1,
    });
    vi.setSystemTime(midnight + 300_000);
    m.trackStudySessionEnded({ ...ended, startedAtMs: midnight });
    expect(
      mocks.track.mock.calls.filter(([name]) => name === "onboarding_week_study_repeated"),
    ).toHaveLength(1);
  });

  it("세션이 넘긴 종료 시각이 있으면 계측 시점이 자정을 넘어도 그 시각으로 판정한다", async () => {
    const m = await loadModule();
    m.initAmplitude();
    m.setAmplitudeUserId(7);
    m.trackOnboardingCompleted();
    m.trackStudySessionEnded(ended);
    const midnight = Date.parse("2026-11-07T00:00:00+09:00");
    vi.setSystemTime(midnight + 5);
    m.trackStudySessionEnded({
      ...ended,
      startedAtMs: midnight - 600_000,
      endedAtMs: midnight - 1,
    });
    expect(mocks.track).toHaveBeenCalledWith("study_session_ended", expect.any(Object), {
      time: midnight - 1,
    });
    expect(
      mocks.track.mock.calls.filter(([name]) => name === "onboarding_week_study_repeated"),
    ).toHaveLength(0);
  });
});

/** `add`로 등록된 정제 플러그인을 꺼낸다 — 등록 순서에 의존하지 않고 이름으로 찾는다. */
function sanitizePlugin() {
  const plugins = mocks.add.mock.calls.map(([plugin]) => plugin as { name?: string });
  const found = plugins.find((plugin) => plugin.name === "focusmakers-sanitize-url");
  if (!found) {
    throw new Error("focusmakers-sanitize-url 플러그인이 등록되지 않았다");
  }
  return found as {
    name: string;
    type: string;
    execute: (event: Record<string, unknown>) => Promise<unknown>;
  };
}

let idleCallbacks: IdleRequestCallback[] = [];

beforeEach(() => {
  vi.resetModules();
  idleCallbacks = [];
  vi.stubGlobal("requestIdleCallback", (callback: IdleRequestCallback) => {
    idleCallbacks.push(callback);
    return idleCallbacks.length;
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

/** 유휴 콜백을 돌리고 그 안의 동적 import가 끝날 때까지 기다린다. */
async function runIdle() {
  for (const callback of idleCallbacks.splice(0)) {
    callback({ didTimeout: false, timeRemaining: () => 50 });
  }
  await vi.dynamicImportSettled();
}

describe("initAmplitude", () => {
  it("API 키가 없으면 아무것도 하지 않는다", async () => {
    // 개발자 로컬 .env.local에 실제 키가 있어도 이 테스트가 흔들리면 안 된다 — 빈 값으로 고정.
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "");
    const { initAmplitude } = await loadModule();

    initAmplitude();

    expect(mocks.init).not.toHaveBeenCalled();
    expect(mocks.add).not.toHaveBeenCalled();
  });

  it("중복 호출해도 한 번만 초기화한다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude } = await loadModule();

    initAmplitude();
    initAmplitude();

    expect(mocks.init).toHaveBeenCalledTimes(1);
  });

  it("페이지뷰 외 autocapture를 켜고 IP를 수집한다 — 원격 설정만 계속 막는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude } = await loadModule();

    initAmplitude();

    const [apiKey, options] = mocks.init.mock.calls[0] as [string, Record<string, unknown>];
    expect(apiKey).toBe("test-key");
    // pageViews: 켜면 AnalyticsRouteTracker의 정제된 페이지뷰와 이중 집계된다.
    // attribution의 eventProperty 모드와 pageUrlEnrichment는 우리 정제 플러그인보다 **뒤에**
    // 실행되면서 원본 URL을 덧붙여 정제를 우회한다 — 실제 payload 검증은
    // `amplitudePipeline.test.ts`가 한다.
    expect(options.autocapture).toEqual({
      sessions: true,
      pageViews: false,
      attribution: { trackingMethod: "userProperty", excludeInternalReferrers: true },
      formInteractions: true,
      fileDownloads: true,
      elementInteractions: true,
      pageUrlEnrichment: false,
    });
    expect(options.trackingOptions).toEqual({ ipAddress: true });
    // 콘솔 토글로 수집 범위가 바뀌면 코드 리뷰를 우회한다 — 계속 막는다.
    expect(options.remoteConfig).toEqual({ fetchRemoteConfig: false });
    // 서버 user_id는 1~4자리 DB 순번 — 기본 최소 길이(5자)면 인제스트가 user_id를 제거해
    // 전원이 익명으로 남는다. 실제 payload 검증은 `amplitudePipeline.test.ts`가 한다.
    expect(options.minIdLength).toBe(1);
  });

  it("리플레이 플러그인은 init 때 받지 않고 유휴 시간에 붙인다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude } = await loadModule();

    initAmplitude();
    expect(mocks.init).toHaveBeenCalledTimes(1);
    expect(mocks.sessionReplayPlugin).not.toHaveBeenCalled();

    await runIdle();

    const names = mocks.add.mock.calls.map(([plugin]) => (plugin as { name?: string }).name);
    expect(names).toEqual([
      "focusmakers-sanitize-url",
      "engagement",
      "focusmakers-firebase-analytics-forward",
      "session-replay",
    ]);
  });

  it("Session Replay는 카메라(video) 차단 설정 그대로 붙인다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude } = await loadModule();

    initAmplitude();
    await runIdle();

    // video 차단이 빠지면 세션 화면의 카메라 프리뷰가 리플레이에 실린다(개인정보 원칙).
    expect(mocks.sessionReplayPlugin).toHaveBeenCalledWith({
      sampleRate: 1,
      privacyConfig: { blockSelector: ["video", ".amp-block"] },
    });
  });

  it("Guides & Surveys 플러그인을 정제 플러그인 뒤, init 전에 등록한다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude } = await loadModule();

    initAmplitude();

    // 설문 내용·대상·빈도는 콘솔 소유 — 코드는 렌더러 등록뿐이라 이 등록이 빠지면
    // 콘솔에서 설문을 아무리 만들어도 앱에는 아무것도 뜨지 않는다.
    expect(mocks.engagementPlugin).toHaveBeenCalledTimes(1);
    const plugins = mocks.add.mock.calls.map(([plugin]) => plugin as { name?: string });
    const engagementIndex = plugins.findIndex((plugin) => plugin.name === "engagement");
    const sanitizeIndex = plugins.findIndex((plugin) => plugin.name === "focusmakers-sanitize-url");
    expect(engagementIndex).toBeGreaterThanOrEqual(0);
    // 설문 노출·응답 이벤트는 이 타임라인으로 포워딩된다 — 정제 플러그인이 앞서야
    // URL 속성이 정제된 뒤에 전달·전송된다.
    expect(sanitizeIndex).toBeGreaterThanOrEqual(0);
    expect(sanitizeIndex).toBeLessThan(engagementIndex);
    // 플러그인 방식은 init 과정에서 setup이 자체 boot를 수행한다 — init 전에 등록돼 있어야 한다.
    expect(mocks.add.mock.invocationCallOrder[engagementIndex]).toBeLessThan(
      mocks.init.mock.invocationCallOrder[0],
    );
  });

  it("설문 버튼이 감사 콜백을 부르면 앱 토스트로 감사 문구를 띄운다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const addCallback = vi.fn();
    // 실제 로더처럼 plugin()을 부르는 순간 전역을 만든다.
    // 등록이 플러그인 생성보다 앞서면 전역이 없어 이 테스트가 실패한다.
    mocks.engagementPlugin.mockImplementationOnce(() => {
      vi.stubGlobal("engagement", { addCallback });
      return { name: "engagement", type: "enrichment" };
    });
    const { initAmplitude } = await loadModule();

    initAmplitude();

    // 콘솔 설문 제출 버튼의 "콜백 실행"에 적은 키와 같아야 토스트가 뜬다.
    expect(addCallback).toHaveBeenCalledWith("show-thanks-toast", expect.any(Function));
    const [, onThanks] = addCallback.mock.calls[0] as [string, () => void];
    onThanks();
    expect(mocks.showToast).toHaveBeenCalledWith("소중한 의견 감사합니다!");
  });

  it("리플레이를 받지 못해도 init과 이벤트 수집은 그대로다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    vi.doMock("@amplitude/plugin-session-replay-browser", () => {
      throw new Error("chunk load failed");
    });
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const { initAmplitude, trackAmplitudePageView } = await loadModule();

      initAmplitude();
      await runIdle();
      await new Promise((resolve) => setTimeout(resolve, 0));
      trackAmplitudePageView("/home", "");

      expect(mocks.init).toHaveBeenCalledTimes(1);
      expect(mocks.track).toHaveBeenCalledTimes(1);
      expect(unhandled).not.toHaveBeenCalled();
      const names = mocks.add.mock.calls.map(([plugin]) => (plugin as { name?: string }).name);
      expect(names).toEqual([
        "focusmakers-sanitize-url",
        "engagement",
        "focusmakers-firebase-analytics-forward",
      ]);
    } finally {
      process.off("unhandledRejection", unhandled);
      vi.doUnmock("@amplitude/plugin-session-replay-browser");
    }
  });
});

describe("URL 정제 플러그인", () => {
  it("init 전에 enrichment 타입으로 등록된다 — 세션 시작 이벤트부터 걸려야 한다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude } = await loadModule();

    initAmplitude();

    const plugin = sanitizePlugin();
    expect(plugin.type).toBe("enrichment");
    const index = mocks.add.mock.calls.findIndex(
      ([registered]) => (registered as { name?: string }).name === plugin.name,
    );
    expect(mocks.add.mock.invocationCallOrder[index]).toBeLessThan(
      mocks.init.mock.invocationCallOrder[0],
    );
  });

  it("autocapture·pageUrlEnrichment가 담은 원본 URL에서 userId를 지운다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude } = await loadModule();
    initAmplitude();

    const origin = window.location.origin;
    const event = {
      event_properties: {
        // pageUrlEnrichment가 속성 없는 이벤트(Start Session 등)에 채워 넣는 원본 href.
        "[Amplitude] Page Location": `${origin}/room/42?userId=7&appVersion=1.0.0`,
        "[Amplitude] Previous Page Location": `${origin}/home?userId=7`,
        "[Amplitude] Page URL": `${origin}/room/42`,
        "[Amplitude] Page Path": "/room/42",
        "[Amplitude] Element Href": `${origin}/records?userId=7`,
      },
    };

    await sanitizePlugin().execute(event);

    expect(event.event_properties).toEqual({
      "[Amplitude] Page Location": `${origin}/room/:id?appVersion=1.0.0`,
      "[Amplitude] Previous Page Location": `${origin}/home`,
      "[Amplitude] Page URL": `${origin}/room/:id`,
      "[Amplitude] Page Path": "/room/:id",
      "[Amplitude] Element Href": `${origin}/records`,
    });
  });

  it("attribution이 담는 referrer를 user property 안에서도 정제한다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude } = await loadModule();
    initAmplitude();

    const origin = window.location.origin;
    const event = {
      user_properties: {
        $set: { referrer: `${origin}/home?userId=7`, referring_domain: "focusmakers.kr" },
        $setOnce: { initial_referrer: `${origin}/room/42?userId=7` },
      },
    };

    await sanitizePlugin().execute(event);

    expect(event.user_properties).toEqual({
      $set: { referrer: `${origin}/home`, referring_domain: "focusmakers.kr" },
      $setOnce: { initial_referrer: `${origin}/room/:id` },
    });
  });

  it("URL이 아닌 속성은 건드리지 않는다 — Element Path는 DOM 경로다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude } = await loadModule();
    initAmplitude();

    const event = {
      event_properties: {
        "[Amplitude] Element Path": "div > button.start",
        "[Amplitude] Element Text": "공부 시작",
        "[Amplitude] Page Title": "FocusMakers",
      },
    };

    await sanitizePlugin().execute(event);

    expect(event.event_properties).toEqual({
      "[Amplitude] Element Path": "div > button.start",
      "[Amplitude] Element Text": "공부 시작",
      "[Amplitude] Page Title": "FocusMakers",
    });
  });

  it("속성이 없는 이벤트도 그대로 통과시킨다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude } = await loadModule();
    initAmplitude();

    const event = { event_type: "study_session_started" };

    await expect(sanitizePlugin().execute(event)).resolves.toBe(event);
  });
});

describe("resetAmplitudeUser", () => {
  it("로그아웃하면 신원과 기기 식별자를 새로 하고 다음 신원을 다시 붙인다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, resetAmplitudeUser, setAmplitudeUserId } = await loadModule();
    initAmplitude();
    setAmplitudeUserId(7);

    resetAmplitudeUser();
    setAmplitudeUserId(8);

    expect(mocks.reset).toHaveBeenCalledTimes(1);
    expect(mocks.setUserId.mock.calls).toEqual([["7"], ["8"]]);
    expect(mocks.setUserId.mock.invocationCallOrder[1]).toBeGreaterThan(
      mocks.reset.mock.invocationCallOrder[0]!,
    );
  });

  it("로그아웃 뒤 같은 번호가 다시 오면 다시 붙인다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, resetAmplitudeUser, setAmplitudeUserId } = await loadModule();
    initAmplitude();
    setAmplitudeUserId(7);

    resetAmplitudeUser();
    setAmplitudeUserId(7);

    expect(mocks.setUserId.mock.calls).toEqual([["7"], ["7"]]);
  });

  it("미초기화 상태에서는 아무것도 하지 않는다", async () => {
    const { resetAmplitudeUser } = await loadModule();

    resetAmplitudeUser();

    expect(mocks.reset).not.toHaveBeenCalled();
  });
});

describe("setAmplitudeUserId", () => {
  it("init 시점의 URL에 userId가 있으면 그 자리에서 신원을 붙인다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    window.history.replaceState({}, "", "/home?userId=42");
    const { initAmplitude } = await loadModule();

    initAmplitude();

    // 첫 라우트 이펙트를 기다리면 그 사이 이벤트(Start Session 등)가 익명으로 남는다.
    expect(mocks.setUserId).toHaveBeenCalledWith("42");
    expect(mocks.setUserId.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.init.mock.invocationCallOrder[0],
    );
    window.history.replaceState({}, "", "/");
  });

  it("URL에 userId가 없으면 익명으로 남긴다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude } = await loadModule();

    initAmplitude();

    expect(mocks.setUserId).not.toHaveBeenCalled();
  });

  it("미초기화 상태에서는 조용히 무시한다", async () => {
    const { setAmplitudeUserId } = await loadModule();

    setAmplitudeUserId(7);

    expect(mocks.setUserId).not.toHaveBeenCalled();
  });

  it("DB user_id를 그대로 문자열로 보낸다 — 해시·접두어를 붙이면 백엔드와 조인되지 않는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, setAmplitudeUserId } = await loadModule();
    initAmplitude();

    setAmplitudeUserId(7);

    expect(mocks.setUserId).toHaveBeenCalledWith("7");
  });

  it("같은 id로 다시 불러도 SDK를 건드리지 않는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, setAmplitudeUserId } = await loadModule();
    initAmplitude();

    setAmplitudeUserId(7);
    setAmplitudeUserId(7);
    setAmplitudeUserId(8);

    expect(mocks.setUserId.mock.calls).toEqual([["7"], ["8"]]);
  });

  it("null이면 이미 붙은 신원을 지우지 않는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, setAmplitudeUserId } = await loadModule();
    initAmplitude();

    setAmplitudeUserId(7);
    setAmplitudeUserId(null);

    expect(mocks.setUserId.mock.calls).toEqual([["7"]]);
  });
});

describe("trackAmplitudePageView", () => {
  it("미초기화 상태에서는 조용히 무시한다", async () => {
    const { trackAmplitudePageView } = await loadModule();

    expect(() => trackAmplitudePageView("/records", "")).not.toThrow();
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("초기화 후 정제된 경로로 페이지뷰를 보낸다 — userId는 어디에도 남지 않는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackAmplitudePageView } = await loadModule();
    initAmplitude();

    trackAmplitudePageView("/room/42/result", "?userId=7&appVersion=1.0.0");

    const [eventType, payload] = mocks.track.mock.calls[0] as [string, Record<string, string>];
    expect(eventType).toBe("[Amplitude] Page Viewed");
    expect(payload["[Amplitude] Page Path"]).toBe("/room/:id/result?appVersion=1.0.0");
    expect(payload["[Amplitude] Page Location"]).toBe(
      window.location.origin + "/room/:id/result?appVersion=1.0.0",
    );
    // 신원은 setUserId라는 제 자리로만 간다 — URL 문자열에 섞으면 화면이 사용자 수만큼 쪼개진다.
    expect(JSON.stringify(mocks.track.mock.calls)).not.toContain("userId");
  });
});

describe("setAcquisitionChannel", () => {
  it("미초기화 상태에서는 조용히 무시한다", async () => {
    const { setAcquisitionChannel } = await loadModule();

    expect(() => setAcquisitionChannel("preregister")).not.toThrow();
    expect(mocks.identify).not.toHaveBeenCalled();
  });

  it("acquisition_channel user property를 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, setAcquisitionChannel } = await loadModule();
    initAmplitude();

    setAcquisitionChannel("preregister");

    expect(mocks.identify).toHaveBeenCalledTimes(1);
    const [sent] = mocks.identify.mock.calls[0] as [InstanceType<typeof mocks.FakeIdentify>];
    expect(sent.sets).toEqual([["acquisition_channel", "preregister"]]);
  });
});

describe("syncAppLocaleUserProperty", () => {
  it("지금 화면 언어를 app_locale로 보내고, 언어가 바뀌면 다시 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, syncAppLocaleUserProperty } = await loadModule();
    const { default: i18n } = await import("@/lib/i18n");
    await i18n.changeLanguage("ko");
    initAmplitude();

    const stop = syncAppLocaleUserProperty();
    await i18n.changeLanguage("ja");
    stop();
    await i18n.changeLanguage("ko");

    const sets = mocks.identify.mock.calls.map(
      ([sent]) => (sent as InstanceType<typeof mocks.FakeIdentify>).sets,
    );
    expect(sets).toEqual([[["app_locale", "ko"]], [["app_locale", "ja"]]]);
  });
});

describe("syncAppLocaleUserProperty 사용자 번호", () => {
  it("사용자 번호가 붙으면 그 사용자 앞으로 app_locale을 한 번 더 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, setAmplitudeUserId, syncAppLocaleUserProperty } = await loadModule();
    const { default: i18n } = await import("@/lib/i18n");
    await i18n.changeLanguage("en");
    initAmplitude();

    const stop = syncAppLocaleUserProperty();
    setAmplitudeUserId(7);
    stop();
    await i18n.changeLanguage("ko");

    const sets = mocks.identify.mock.calls.map(
      ([sent]) => (sent as InstanceType<typeof mocks.FakeIdentify>).sets,
    );
    expect(sets).toEqual([[["app_locale", "en"]], [["app_locale", "en"]]]);
  });
});

describe("setInstallAttributionUserProperties", () => {
  it("미초기화 상태에서는 아무것도 보내지 않는다", async () => {
    const { setInstallAttributionUserProperties } = await loadModule();

    setInstallAttributionUserProperties({ install_source: "unknown" });

    expect(mocks.identify).not.toHaveBeenCalled();
  });

  it("서버가 첫 값을 지키므로 set으로 보내 웹이 먼저 남긴 값도 바로잡는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, setInstallAttributionUserProperties } = await loadModule();
    initAmplitude();

    setInstallAttributionUserProperties({ install_source: "google_ad", install_ad: "g_planner" });

    const [sent] = mocks.identify.mock.calls[0] as [InstanceType<typeof mocks.FakeIdentify>];
    expect(sent.sets).toEqual([
      ["install_source", "google_ad"],
      ["install_ad", "g_planner"],
    ]);
    expect(sent.setOnces).toEqual([]);
  });
});

describe("공부 세션 이벤트", () => {
  it("미초기화 상태에서는 조용히 무시한다", async () => {
    const { trackStudySessionEnded, trackStudySessionStarted, trackStudySessionSubmitted } =
      await loadModule();

    trackStudySessionStarted("single");
    trackStudySessionSubmitted(true, 1, "single");
    trackStudySessionEnded({
      roomType: "single",
      studySec: 60,
      focusSec: 30,
      pauseSec: 0,
      distractionSec: 30,
      endReason: "MANUAL",
      pauseTrigger: null,
      willSubmit: true,
    });

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("세 이벤트 전부에 room_type을 싣는다 — 없으면 소셜 세션이 F1 퍼널에 섞인다(BY-472)", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackStudySessionStarted, trackStudySessionSubmitted } =
      await loadModule();
    initAmplitude();

    trackStudySessionStarted("social");
    trackStudySessionSubmitted(true, 1, "social");

    expect(mocks.track).toHaveBeenCalledWith("study_session_started", {
      room_type: "social",
      restored: false,
      measure_mode: "camera",
    });
    // 복원 진입(웹뷰 재로드·앱 재실행 뒤 이어받기)은 같은 세션의 두 번째 시작 — 분모에서 가른다.
    trackStudySessionStarted("single", true);
    expect(mocks.track).toHaveBeenCalledWith("study_session_started", {
      room_type: "single",
      restored: true,
      measure_mode: "camera",
    });
    expect(mocks.track).toHaveBeenCalledWith("study_session_submitted", {
      ok: true,
      attempt: 1,
      room_type: "social",
    });
  });

  it("시작·종료 이벤트에 측정 방식을 싣는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackStudySessionStarted, trackStudySessionEnded } = await loadModule();
    initAmplitude();

    trackStudySessionStarted("single", false, "timer");
    trackStudySessionEnded({
      roomType: "single",
      studySec: 600,
      focusSec: 600,
      pauseSec: 0,
      distractionSec: 0,
      endReason: "MANUAL",
      pauseTrigger: null,
      willSubmit: true,
      measureMode: "timer",
    });

    expect(mocks.track).toHaveBeenCalledWith("study_session_started", {
      room_type: "single",
      restored: false,
      measure_mode: "timer",
    });
    expect(mocks.track.mock.calls[1]?.[1]).toMatchObject({ measure_mode: "timer" });
  });

  it("집중률을 studySec 기준 백분율로 계산해 담는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackStudySessionEnded } = await loadModule();
    initAmplitude();

    trackStudySessionEnded({
      roomType: "single",
      studySec: 1200,
      focusSec: 900,
      pauseSec: 120,
      distractionSec: 300,
      endReason: "AUTO",
      pauseTrigger: "BACKGROUND",
      willSubmit: true,
    });

    expect(mocks.track).toHaveBeenCalledWith(
      "study_session_ended",
      {
        room_type: "single",
        study_sec: 1200,
        focus_sec: 900,
        pause_sec: 120,
        distraction_sec: 300,
        focus_rate_percent: 75,
        end_reason: "AUTO",
        pause_trigger: "BACKGROUND",
        will_submit: true,
        ambient_sound_used: false,
        ambient_sound_sec: 0,
        break_sec: 0,
        multi_timer: "none",
        yawn_count: 0,
        measure_mode: "camera",
      },
      { time: expect.any(Number) },
    );
  });

  it("세션 중 하품 횟수를 싣는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackStudySessionEnded } = await loadModule();
    initAmplitude();

    trackStudySessionEnded({
      roomType: "single",
      studySec: 600,
      focusSec: 600,
      pauseSec: 0,
      distractionSec: 0,
      endReason: "MANUAL",
      pauseTrigger: null,
      willSubmit: true,
      yawnCount: 3,
    });

    expect(mocks.track.mock.calls[0]?.[1]).toMatchObject({ yawn_count: 3 });
  });

  it("하품 하나가 끝나면 길이만 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackStudySessionYawned } = await loadModule();
    initAmplitude();

    trackStudySessionYawned({ startedAtMs: 1000, endedAtMs: 3500 });

    expect(mocks.track).toHaveBeenCalledWith(
      "study_session_yawned",
      { duration_ms: 2500 },
      { time: 3500 },
    );
  });

  it("휴식 길이와 시작한 멀티 타이머 종류를 싣는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackStudySessionEnded } = await loadModule();
    initAmplitude();

    trackStudySessionEnded({
      roomType: "single",
      studySec: 1200,
      focusSec: 900,
      pauseSec: 60,
      distractionSec: 300,
      endReason: "MANUAL",
      pauseTrigger: null,
      willSubmit: true,
      breakSec: 300,
      multiTimer: "both",
    });

    expect(mocks.track.mock.calls[0]?.[1]).toMatchObject({
      pause_sec: 60,
      break_sec: 300,
      multi_timer: "both",
    });
  });

  it("싱글룸 화면 표시 기록을 넘기면 화면별 초와 공간·얼굴 가림을 싣고, 안 넘기면 키가 없다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackStudySessionEnded } = await loadModule();
    initAmplitude();
    const base = {
      roomType: "single",
      studySec: 1200,
      focusSec: 900,
      pauseSec: 0,
      distractionSec: 300,
      endReason: "MANUAL",
      pauseTrigger: null,
      willSubmit: true,
    } as const;

    trackStudySessionEnded({
      ...base,
      display: {
        pipSec: 600,
        expandedSec: 120,
        simpleSec: 480,
        pipExpandCount: 2,
        spaceKind: "space",
        spaceItem: { itemCode: "SPACE_PROCTOR", videoMode: "WATCH" },
        faceMask: true,
      },
    });
    trackStudySessionEnded(base);

    expect(mocks.track.mock.calls[0]?.[1]).toMatchObject({
      pip_sec: 600,
      expanded_sec: 120,
      simple_sec: 480,
      pip_expand_count: 2,
      space_kind: "space",
      space_item_code: "SPACE_PROCTOR",
      space_video_mode: "WATCH",
      face_mask: true,
    });
    expect(mocks.track.mock.calls[1]?.[1]).not.toHaveProperty("pip_sec");
    expect(mocks.track.mock.calls[1]?.[1]).not.toHaveProperty("space_kind");
    expect(mocks.track.mock.calls[1]?.[1]).not.toHaveProperty("space_item_code");
  });

  it("0초 세션의 집중률은 0 — 0 나눗셈이 NaN으로 새어 나가면 안 된다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackStudySessionEnded } = await loadModule();
    initAmplitude();

    trackStudySessionEnded({
      roomType: "single",
      studySec: 0,
      focusSec: 0,
      pauseSec: 0,
      distractionSec: 0,
      endReason: "MANUAL",
      pauseTrigger: null,
      willSubmit: false,
    });

    const [, payload] = mocks.track.mock.calls[0] as [string, Record<string, unknown>];
    expect(payload.focus_rate_percent).toBe(0);
  });

  it("제출 결과는 시도 번호와 함께 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackStudySessionSubmitted } = await loadModule();
    initAmplitude();

    trackStudySessionSubmitted(false, 2, "single");

    expect(mocks.track).toHaveBeenCalledWith("study_session_submitted", {
      ok: false,
      attempt: 2,
      room_type: "single",
    });
  });
});

describe("소셜룸 이벤트 (BY-472)", () => {
  it("미초기화 상태에서는 전부 조용히 무시한다", async () => {
    const module = await loadModule();

    module.trackSocialRoomCreated();
    module.trackSocialRoomJoinFailed("ROOM_CLOSED");
    module.trackSocialRoomEntered(false);
    module.trackSocialRoomExited({
      memberCount: 2,
      exitReason: "session_end",
      durationSec: 60,
      togetherSec: 0,
    });
    module.trackSocialRoomRejoinFailed("leave", "ROOM_CLOSED");
    module.trackSocialRoomGraceExceeded();

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("입장 실패는 서버 코드를 reason으로 보존한다 — 문구가 아니라 코드로 집계해야 한다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackSocialRoomJoinFailed } = await loadModule();
    initAmplitude();

    trackSocialRoomJoinFailed("INVITE_CODE_NOT_FOUND");

    expect(mocks.track).toHaveBeenCalledWith("social_room_join_failed", {
      reason: "INVITE_CODE_NOT_FOUND",
    });
  });

  it("입장·퇴장 이벤트가 유예 재입장·퇴장 사유·인원·체류 시간을 싣는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackSocialRoomEntered, trackSocialRoomExited } = await loadModule();
    initAmplitude();

    trackSocialRoomEntered(true);
    trackSocialRoomExited({
      memberCount: 3,
      exitReason: "grace_expired",
      durationSec: 125,
      togetherSec: 30,
    });

    expect(mocks.track).toHaveBeenCalledWith("social_room_entered", { grace_rejoin: true });
    expect(mocks.track).toHaveBeenCalledWith("social_room_exited", {
      member_count: 3,
      exit_reason: "grace_expired",
      duration_sec: 125,
      together_sec: 30,
    });
  });

  it("공부방 입장·퇴장은 그룹 방이면 공개 여부를, 늘 함께한 시간을 싣는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackSocialRoomEntered, trackSocialRoomExited } = await loadModule();
    initAmplitude();
    mocks.track.mockClear();

    trackSocialRoomEntered(false, { visibility: "public" });
    trackSocialRoomExited({
      memberCount: 3,
      exitReason: "session_end",
      durationSec: 600,
      togetherSec: 420,
      visibility: "public",
    });
    trackSocialRoomExited({
      memberCount: 2,
      exitReason: "session_end",
      durationSec: 60,
      togetherSec: 0,
    });

    expect(mocks.track.mock.calls).toEqual([
      ["social_room_entered", { grace_rejoin: false, visibility: "public" }],
      [
        "social_room_exited",
        {
          member_count: 3,
          exit_reason: "session_end",
          duration_sec: 600,
          together_sec: 420,
          visibility: "public",
        },
      ],
      [
        "social_room_exited",
        { member_count: 2, exit_reason: "session_end", duration_sec: 60, together_sec: 0 },
      ],
    ]);
    // 공개 여부가 없는 방은 빈 값도 싣지 않는다.
    const [, inviteExit] = mocks.track.mock.calls[2] as [string, Record<string, unknown>];
    expect(Object.keys(inviteExit)).not.toContain("visibility");
  });

  it("재입장 실패는 leave/retry 판정과 사유를 함께 싣는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackSocialRoomRejoinFailed } = await loadModule();
    initAmplitude();

    trackSocialRoomRejoinFailed("retry", "HTTP_500");

    expect(mocks.track).toHaveBeenCalledWith("social_room_rejoin_failed", {
      kind: "retry",
      reason: "HTTP_500",
    });
  });
});

describe("그룹 공부방 이벤트", () => {
  it("미초기화 상태에서는 보내지 않는다", async () => {
    const module = await loadModule();

    module.trackGroupRoomCreated({ visibility: "public", category: "CSAT" });
    module.trackGroupRoomApplicationSent({ category: "CSAT" });
    module.trackGroupRoomApplicationAnswered("accepted");
    module.trackGroupRoomJoined({ via: "application", visibility: "public" });
    module.trackGroupRoomLeft("left");
    module.trackGroupRoomNotificationToggled(true);
    module.trackGroupRoomReported("application");
    module.trackGroupRoomMicToggled(true);
    module.setGroupRoomCount(2);

    expect(mocks.track).not.toHaveBeenCalled();
    expect(mocks.identify).not.toHaveBeenCalled();
  });

  it("그룹 이벤트 속성은 정한 토큰만이다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const module = await loadModule();
    module.initAmplitude();
    mocks.track.mockClear();

    module.trackGroupRoomCreated({ visibility: "private", category: "CIVIL_SERVICE" });
    module.trackGroupRoomApplicationSent({ category: "CSAT" });
    module.trackGroupRoomApplicationAnswered("reported");
    module.trackGroupRoomJoined({ via: "invite_link", visibility: "private" });
    module.trackGroupRoomLeft("room_deleted");
    module.trackGroupRoomNotificationToggled(true);
    module.trackGroupRoomReported("member");
    module.trackGroupRoomMicToggled(false);

    expect(mocks.track.mock.calls).toEqual([
      ["group_room_created", { visibility: "private", category: "CIVIL_SERVICE" }],
      ["group_room_application_sent", { category: "CSAT" }],
      ["group_room_application_answered", { result: "reported" }],
      ["group_room_joined", { via: "invite_link", visibility: "private" }],
      ["group_room_left", { reason: "room_deleted" }],
      ["group_room_notification_toggled", { on: true }],
      ["group_room_reported", { target: "member" }],
      ["group_room_mic_toggled", { on: false }],
    ]);
    // Firebase 사본은 토큰인 문자열만 통과시키므로 문자열 값이 모두 그 규칙에 맞아야 한다.
    for (const [, payload] of mocks.track.mock.calls) {
      for (const value of Object.values(payload as Record<string, unknown>)) {
        if (typeof value === "string") {
          expect(value).toMatch(ANALYTICS_PARAM_VALUE_PATTERN);
        }
      }
    }
  });

  it("들어간 그룹 수를 사용자 속성으로 남긴다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const module = await loadModule();
    module.initAmplitude();
    mocks.identify.mockClear();

    module.setGroupRoomCount(3);

    const identify = mocks.identify.mock.calls.at(-1)?.[0] as InstanceType<
      typeof mocks.FakeIdentify
    >;
    expect(identify.sets).toEqual([["group_room_count", 3]]);
  });

  it("시험·목표에는 서버 값만 받는다", async () => {
    const module = await loadModule();

    // @ts-expect-error 화면에 보이는 글자는 서버 값이 아니라서 받지 않는다.
    module.trackGroupRoomCreated({ visibility: "public", category: "수능" });
    // @ts-expect-error 신청 계측도 같은 서버 값만 받는다.
    module.trackGroupRoomApplicationSent({ category: "수능" });

    expect(mocks.track).not.toHaveBeenCalled();
  });
});

describe("소셜 로그인 이벤트", () => {
  it("미초기화 상태에서는 보내지 않는다", async () => {
    const module = await loadModule();

    module.trackLoginScreenViewed("tab");
    module.trackSocialLoginSucceeded({ provider: "GOOGLE", isNewUser: true });
    module.trackSocialLoginFailed({ provider: "KAKAO", reason: "UNKNOWN" });
    module.trackSocialLoginTapped({ provider: "GOOGLE" });
    module.trackSocialLoginCancelled({ provider: "APPLE" });

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("들어온 곳, 공급자, 신규 여부, 실패 코드를 싣는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const module = await loadModule();
    module.initAmplitude();
    mocks.track.mockClear();

    module.trackLoginScreenViewed("invite");
    module.trackSocialLoginTapped({ provider: "KAKAO" });
    module.trackSocialLoginSucceeded({ provider: "APPLE", isNewUser: false });
    module.trackSocialLoginFailed({ provider: "KAKAO", reason: "SOCIAL_PROVIDER_UNAVAILABLE" });
    module.trackSocialLoginCancelled({ provider: "KAKAO" });

    expect(mocks.track.mock.calls).toEqual([
      ["login_screen_viewed", { entry: "invite" }],
      ["social_login_tapped", { provider: "KAKAO" }],
      ["social_login_succeeded", { provider: "APPLE", is_new_user: false }],
      ["social_login_failed", { provider: "KAKAO", reason: "SOCIAL_PROVIDER_UNAVAILABLE" }],
      ["social_login_cancelled", { provider: "KAKAO" }],
    ]);
    for (const [, payload] of mocks.track.mock.calls) {
      for (const value of Object.values(payload as Record<string, unknown>)) {
        if (typeof value === "string") {
          expect(value).toMatch(ANALYTICS_PARAM_VALUE_PATTERN);
        }
      }
    }
  });
});

describe("초대 루프 이벤트 (BY-472)", () => {
  it("공유·링크 진입·스토어 이동을 각 속성과 함께 보낸다 — 초대코드 값은 어디에도 없다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackInviteShared, trackInviteLinkOpened, trackStoreLinkRedirected } =
      await loadModule();
    initAmplitude();

    trackInviteShared("shared", "code_page");
    trackInviteShared("copied", "room_menu");
    trackInviteLinkOpened(true, "public");
    trackStoreLinkRedirected("android");

    expect(mocks.track).toHaveBeenCalledWith("invite_shared", {
      method: "shared",
      source: "code_page",
    });
    expect(mocks.track).toHaveBeenCalledWith("invite_shared", {
      method: "copied",
      source: "room_menu",
    });
    expect(mocks.track).toHaveBeenCalledWith("invite_link_opened", {
      has_code: true,
      invite_kind: "public",
    });
    expect(mocks.track).toHaveBeenCalledWith("store_link_redirected", { platform: "android" });
  });
});

describe("WebRTC 연결 이벤트 (BY-472)", () => {
  it("수립은 경로 종류와 피어 수, 실패는 피어 수를 싣는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackPeerConnectionEstablished, trackPeerConnectionFailed } =
      await loadModule();
    initAmplitude();

    trackPeerConnectionEstablished({ peerCount: 2, path: "relay" });
    trackPeerConnectionFailed(3);

    expect(mocks.track).toHaveBeenCalledWith("peer_connection_established", {
      peer_count: 2,
      path: "relay",
    });
    expect(mocks.track).toHaveBeenCalledWith("peer_connection_failed", { peer_count: 3 });
  });
});

describe("API 응답 시간 요약 이벤트", () => {
  it("중간값·최댓값·개수만 싣는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackApiLatencySampled } = await loadModule();
    initAmplitude();

    trackApiLatencySampled({ medianMs: 80, maxMs: 210, sampleCount: 10 });

    expect(mocks.track).toHaveBeenCalledWith("api_latency_sampled", {
      median_ms: 80,
      max_ms: 210,
      sample_count: 10,
    });
  });

  it("초기화되지 않았으면 보내지 않는다", async () => {
    const { trackApiLatencySampled } = await loadModule();

    trackApiLatencySampled({ medianMs: 80, maxMs: 210, sampleCount: 10 });

    expect(mocks.track).not.toHaveBeenCalledWith("api_latency_sampled", expect.anything());
  });
});

describe("브리지 기반 앱 이벤트 (BY-472)", () => {
  it("앱 실행을 보낸다 — 홈 웹뷰에만 한 번 오는 app-launched의 짝", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackAppLaunched } = await loadModule();
    initAmplitude();

    trackAppLaunched();

    expect(mocks.track).toHaveBeenCalledWith("app_launched");
  });

  it("카메라 권한 상태는 이벤트가 아니라 user property로 남긴다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, setCameraPermissionUserProperty } = await loadModule();
    initAmplitude();

    setCameraPermissionUserProperty(false);

    const [sent] = mocks.identify.mock.calls[0] as [InstanceType<typeof mocks.FakeIdentify>];
    expect(sent.sets).toEqual([["camera_permission", false]]);
    expect(mocks.track).not.toHaveBeenCalledWith("camera_permission_result", expect.anything());
  });

  it("앱 환경 user property를 일괄 설정한다 — appVersion이 없으면 생략한다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, setAppEnvironmentUserProperties } = await loadModule();
    initAmplitude();

    setAppEnvironmentUserProperties({ isWebview: true, appVersion: "1.0.2", theme: "dark" });
    setAppEnvironmentUserProperties({ isWebview: false, appVersion: null, theme: "light" });

    const [first] = mocks.identify.mock.calls[0] as [InstanceType<typeof mocks.FakeIdentify>];
    expect(first.sets).toEqual([
      ["is_webview", true],
      ["app_version", "1.0.2"],
      ["theme", "dark"],
    ]);
    const [second] = mocks.identify.mock.calls[1] as [InstanceType<typeof mocks.FakeIdentify>];
    expect(second.sets).toEqual([
      ["is_webview", false],
      ["theme", "light"],
    ]);
  });

  it("실행 중 테마 변경을 user property로 반영한다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, setThemeUserProperty } = await loadModule();
    initAmplitude();

    setThemeUserProperty("dark");

    const [sent] = mocks.identify.mock.calls[0] as [InstanceType<typeof mocks.FakeIdentify>];
    expect(sent.sets).toEqual([["theme", "dark"]]);
  });
});

describe("네이티브 셸 이벤트", () => {
  it("미초기화 상태에서는 조용히 무시한다", async () => {
    const { trackNativeShellEvent } = await loadModule();

    trackNativeShellEvent({ type: "track-event", name: "tab_pressed", atMs: 1 });

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("source: native와 발생 시각(time)을 붙여 보낸다 — 큐를 거쳐 늦게 와도 타임라인이 맞아야 한다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackNativeShellEvent } = await loadModule();
    initAmplitude();

    trackNativeShellEvent({
      type: "track-event",
      name: "tab_pressed",
      properties: { tab: "social", from_tab: "home" },
      atMs: 1234,
    });

    expect(mocks.track).toHaveBeenCalledWith(
      "tab_pressed",
      { tab: "social", from_tab: "home", source: "native" },
      { time: 1234 },
    );
  });

  it("속성이 없는 이벤트도 source만 붙여 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackNativeShellEvent } = await loadModule();
    initAmplitude();

    trackNativeShellEvent({ type: "track-event", name: "permission_denied_viewed", atMs: 5 });

    expect(mocks.track).toHaveBeenCalledWith(
      "permission_denied_viewed",
      { source: "native" },
      { time: 5 },
    );
  });
});

describe("세션 내부·홈·설정·복구 이벤트 (BY-616 확장)", () => {
  it("미초기화 상태에서는 전부 조용히 무시한다", async () => {
    const m = await loadModule();

    m.trackStudySessionPaused("MANUAL", "single");
    m.trackStudySessionResumed({ pauseSec: 3, trigger: "MANUAL", roomType: "single" });
    m.trackStudySessionDistracted({ status: "AWAY", durationSec: 4, roomType: "single" });
    m.trackCameraFlipped({ ok: true, facing: "back" }, "single");
    m.trackStudySessionExitRequested("single");
    m.trackStudySessionExitCancelled("single");
    m.trackSocialRoomCameraToggled(true, true);
    m.trackSocialRoomCameraOnDismissed();
    m.trackSocialRoomBackgroundReturned({ hiddenSec: 5, expired: false });
    m.trackFocusStartTapped();
    m.trackOsSettingsOpened("settings_tab");
    m.trackSessionRecoveryPrompted(120);
    m.trackSessionRecoveryConfirmed();

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("일시정지·재개·비집중·카메라 전환은 room_type과 함께 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackStudySessionPaused("BACKGROUND", "social");
    m.trackStudySessionResumed({ pauseSec: 42, trigger: "BACKGROUND", roomType: "social" });
    m.trackStudySessionDistracted({ status: "PHONE", durationSec: 7, roomType: "single" });
    m.trackCameraFlipped({ ok: true, facing: "back" }, "single");
    m.trackCameraFlipped({ ok: false, reason: "no-alternative" }, "social");

    expect(mocks.track).toHaveBeenCalledWith("study_session_paused", {
      trigger: "BACKGROUND",
      room_type: "social",
    });
    expect(mocks.track).toHaveBeenCalledWith("study_session_resumed", {
      pause_sec: 42,
      trigger: "BACKGROUND",
      room_type: "social",
    });
    expect(mocks.track).toHaveBeenCalledWith("study_session_distracted", {
      status: "PHONE",
      duration_sec: 7,
      room_type: "single",
    });
    expect(mocks.track).toHaveBeenCalledWith("camera_flipped", {
      ok: true,
      facing: "back",
      reason: null,
      room_type: "single",
    });
    expect(mocks.track).toHaveBeenCalledWith("camera_flipped", {
      ok: false,
      facing: null,
      reason: "no-alternative",
      room_type: "social",
    });
  });

  it("종료 요청·취소, 소셜룸 카메라·복귀, 홈 CTA·설정·복구 안내를 각 속성과 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackStudySessionExitRequested("single");
    m.trackStudySessionExitCancelled("social");
    m.trackSocialRoomCameraToggled(false, false);
    m.trackSocialRoomCameraToggled(true, true);
    m.trackSocialRoomCameraOnDismissed();
    m.trackSocialRoomBackgroundReturned({ hiddenSec: 31, expired: true });
    m.trackFocusStartTapped();
    m.trackOsSettingsOpened("settings_tab");
    m.trackSessionRecoveryPrompted(5040);
    m.trackSessionRecoveryConfirmed();

    expect(mocks.track.mock.calls).toEqual([
      ["study_session_exit_requested", { room_type: "single" }],
      ["study_session_exit_cancelled", { room_type: "social" }],
      ["social_room_camera_toggled", { on: false, face_mask: false }],
      ["social_room_camera_toggled", { on: true, face_mask: true }],
      ["social_room_camera_on_dismissed"],
      ["social_room_background_returned", { hidden_sec: 31, expired: true }],
      ["focus_start_tapped", { destination: "session", source: "home" }],
      ["os_settings_opened", { source: "settings_tab" }],
      ["session_recovery_prompted", { focus_sec: 5040 }],
      ["session_recovery_confirmed"],
    ]);
  });

  it("자율 모드 이어 공부 확인 창의 노출과 응답을 자리와 함께 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackStudySessionResumePrompted({ awayMin: 32, place: "home" });
    m.trackStudySessionResumeAnswered({ choice: "resume", place: "home" });
    m.trackStudySessionResumeAnswered({ choice: "end", place: "room" });

    expect(mocks.track.mock.calls).toEqual([
      ["study_session_resume_prompted", { away_min: 32, place: "home" }],
      ["study_session_resume_answered", { choice: "resume", place: "home" }],
      ["study_session_resume_answered", { choice: "end", place: "room" }],
    ]);
  });
});

describe("온보딩 이벤트", () => {
  it("미초기화 상태에서는 전부 조용히 무시한다", async () => {
    const m = await loadModule();

    m.trackOnboardingStepViewed("auto_timer");
    m.trackOnboardingNotificationResult("granted");
    m.trackOnboardingCompleted();

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("단계 노출·알림 결과·완료를 각 속성과 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackOnboardingStepViewed("ready");
    m.trackOnboardingNotificationResult("unsupported");
    m.trackOnboardingCompleted();

    expect(mocks.track.mock.calls).toEqual([
      ["onboarding_step_viewed", { step: "ready" }],
      ["onboarding_notification_result", { result: "unsupported" }],
      ["onboarding_completed"],
    ]);
  });
});

describe("화면별 잔여 상호작용 이벤트 (BY-616 확장 2차)", () => {
  it("미초기화 상태에서는 전부 조용히 무시한다", async () => {
    const m = await loadModule();

    m.trackRecordsDateSelected({ isToday: true, hasRecords: false });
    m.trackRecordsMonthChanged({ delta: -1, method: "swipe" });
    m.trackSettingsRowPressed("terms");
    m.trackTimelapseSettingChanged({ setting: "enabled", value: false });
    m.trackProfileSaveSubmitted({ nickname: true, goal: false, category: false });
    m.trackProfileSaveResult({ ok: true });
    m.trackStudyResultConfirmed({ roomType: "single", via: "home" });
    m.trackSessionNoticeConfirmed({ notice: "auto_end", roomType: "single" });
    m.trackErrorRetryPressed("home");
    m.trackErrorFallbackReloaded();
    m.trackScreenBackPressed("/profile");
    m.trackForceUpdateStoreOpened();
    m.trackForceUpdatePrompted({ appVersion: "0.9.0", minVersion: "1.0.0" });

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("각 이벤트를 정해진 이름·속성으로 보낸다 — 값(닉네임·날짜·문구)은 어디에도 없다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackRecordsDateSelected({ isToday: false, hasRecords: true });
    m.trackRecordsMonthChanged({ delta: 1, method: "button" });
    m.trackRecordsSessionExpanded({ expanded: true });
    m.trackRecordsViewChanged("weekly");
    m.trackRecordsWeekChanged(-1, "swipe");
    m.trackRecordsPeriodPickerOpened("daily");
    m.trackRecordsPeriodPicked({ view: "weekly", toToday: true });
    m.trackRecordsRhythmShown({ state: "mine", studyDays: 22 });
    m.trackRecordsRhythmShown({ state: "sample", reason: "below_threshold", studyDays: 13 });
    m.trackRecordsRhythmShown({ state: "sample", reason: "error" });
    m.trackPlannerOpened({ via: "records", isToday: false });
    m.trackPlannerDateChanged({ delta: -1, method: "swipe" });
    m.trackSubjectItemAdded("task", false, "social");
    m.trackSubjectItemAdded("subject", true, "planner");
    m.trackSettingsRowPressed("profile");
    m.trackTimelapseSettingChanged({ setting: "aspect", value: "16:9" });
    m.trackTimelapseSettingChanged({ setting: "face_mask", value: true });
    m.trackTimelapseSettingChanged({ setting: "face_mask_emoji", value: "cat" });
    m.trackProfileSaveSubmitted({ nickname: true, goal: true, category: false });
    m.trackProfileSaveResult({ ok: false, reason: "CONFLICT" });
    m.trackProfileSaveResult({ ok: true });
    m.trackStudyResultConfirmed({ roomType: "social", via: "records" });
    m.trackSessionNoticeConfirmed({ notice: "sub_minute", roomType: "single" });
    m.trackErrorRetryPressed("live_room_entry");
    m.trackErrorFallbackReloaded();
    m.trackScreenBackPressed("/social/code");
    m.trackForceUpdateStoreOpened();
    m.trackForceUpdatePrompted({ appVersion: "0.9.0", minVersion: "1.0.0" });

    expect(mocks.track.mock.calls).toEqual([
      ["records_date_selected", { is_today: false, has_records: true }],
      ["records_month_changed", { delta: 1, method: "button" }],
      ["records_session_expanded", { expanded: true }],
      ["records_view_changed", { view: "weekly" }],
      ["records_week_changed", { delta: -1, method: "swipe" }],
      ["records_period_picker_opened", { view: "daily" }],
      ["records_period_picked", { view: "weekly", to_today: true }],
      ["records_rhythm_shown", { state: "mine", study_days: 22 }],
      ["records_rhythm_shown", { state: "sample", reason: "below_threshold", study_days: 13 }],
      ["records_rhythm_shown", { state: "sample", reason: "error" }],
      ["planner_opened", { via: "records", is_today: false }],
      ["planner_date_changed", { delta: -1, method: "swipe" }],
      [
        "subject_item_added",
        { kind: "task", via_suggestion: false, surface: "sheet", room_type: "social" },
      ],
      ["subject_item_added", { kind: "subject", via_suggestion: true, surface: "planner" }],
      ["settings_row_pressed", { row: "profile" }],
      ["timelapse_setting_changed", { setting: "aspect", value: "16:9" }],
      ["timelapse_setting_changed", { setting: "face_mask", value: true }],
      ["timelapse_setting_changed", { setting: "face_mask_emoji", value: "cat" }],
      [
        "profile_save_submitted",
        { changed_nickname: true, changed_goal: true, changed_category: false },
      ],
      ["profile_save_failed", { reason: "CONFLICT" }],
      ["profile_save_succeeded"],
      ["study_result_confirmed", { room_type: "social", via: "records" }],
      ["session_notice_confirmed", { notice: "sub_minute", room_type: "single" }],
      ["error_retry_pressed", { screen: "live_room_entry" }],
      ["error_fallback_reloaded"],
      ["screen_back_pressed", { path: "/social/code" }],
      ["force_update_store_opened", { source: "web" }],
      ["force_update_prompted", { source: "web", app_version: "0.9.0", min_version: "1.0.0" }],
    ]);
  });
});

describe("최종 검토 추가 이벤트 (BY-616, 2026-09-05)", () => {
  it("미초기화 상태에서는 전부 조용히 무시한다", async () => {
    const m = await loadModule();

    m.trackSessionOrientationChanged({ orientation: "landscape", roomType: "single" });
    m.trackSessionSimpleModeToggled(true);
    m.trackSocialRoomCreateFailed("HTTP_500");

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("세션 회전·심플 모드·방 생성 실패를 정해진 이름·속성으로 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackSessionOrientationChanged({ orientation: "landscape", roomType: "social" });
    m.trackSessionSimpleModeToggled(false);
    m.trackSessionSimpleModeToggled(true, "expanded");
    m.trackSocialRoomCreateFailed("NETWORK_OR_UNKNOWN");

    expect(mocks.track.mock.calls).toEqual([
      ["session_orientation_changed", { orientation: "landscape", room_type: "social" }],
      ["session_simple_mode_toggled", { on: false }],
      ["session_simple_mode_toggled", { on: true, from: "expanded" }],
      ["social_room_create_failed", { reason: "NETWORK_OR_UNKNOWN" }],
    ]);
  });
});

describe("세션 도움말 이벤트", () => {
  it("미초기화 상태에서는 전부 조용히 무시한다", async () => {
    const m = await loadModule();

    m.trackStudySessionHelpShown("auto", "single");
    m.trackStudySessionHelpStepViewed({
      step: 1,
      stepId: "grace",
      trigger: "auto",
      roomType: "single",
    });
    m.trackStudySessionHelpCompleted("menu", "single", {
      cta: "close",
      timelapseEnabled: null,
    });
    m.trackStudySessionHelpDismissed({
      step: 3,
      stepId: "ready",
      trigger: "menu",
      roomType: "single",
      reason: "escape",
    });

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("노출·단계·완료·닫기를 단계 id와 도움말 판(4)을 담아 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackStudySessionHelpShown("auto", "single");
    m.trackStudySessionHelpStepViewed({
      step: 2,
      stepId: "distract",
      trigger: "auto",
      roomType: "single",
    });
    m.trackStudySessionHelpCompleted("auto", "single", {
      cta: "start",
      timelapseEnabled: false,
    });
    m.trackStudySessionHelpCompleted("menu", "single", {
      cta: "close",
      timelapseEnabled: null,
    });
    m.trackStudySessionHelpDismissed({
      step: 3,
      stepId: "ready",
      trigger: "auto",
      roomType: "single",
      reason: "escape",
    });

    expect(mocks.track.mock.calls).toEqual([
      ["study_session_help_shown", { trigger: "auto", room_type: "single", help_version: 4 }],
      [
        "study_session_help_step_viewed",
        { step: 2, step_id: "distract", trigger: "auto", room_type: "single", help_version: 4 },
      ],
      [
        "study_session_help_completed",
        {
          trigger: "auto",
          cta: "start",
          timelapse_enabled: false,
          room_type: "single",
          help_version: 4,
        },
      ],
      [
        "study_session_help_completed",
        {
          trigger: "menu",
          cta: "close",
          room_type: "single",
          help_version: 4,
        },
      ],
      [
        "study_session_help_dismissed",
        {
          step: 3,
          step_id: "ready",
          trigger: "auto",
          room_type: "single",
          reason: "escape",
          help_version: 4,
        },
      ],
    ]);
  });
});

describe("카메라 확인 창 이벤트", () => {
  it("미초기화 상태에서는 전부 조용히 무시한다", async () => {
    const m = await loadModule();

    m.trackStudySessionCameraPromptShown("single");
    m.trackStudySessionFaceMaskToggled({ on: true, roomType: "single" });
    m.trackStudySessionFaceMaskEmojiSelected({ emojiId: "cat", roomType: "single" });
    m.trackStudySessionCameraPromptAnswered({
      choice: "camera",
      roomType: "single",
      faceMask: false,
    });

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("노출과 답을 정해진 이름·속성으로 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackStudySessionCameraPromptShown("single");
    m.trackStudySessionFaceMaskToggled({ on: true, roomType: "single" });
    m.trackStudySessionFaceMaskEmojiSelected({ emojiId: "cat", roomType: "single" });
    m.trackStudySessionCameraPromptAnswered({
      choice: "simple",
      roomType: "single",
      faceMask: true,
    });

    expect(mocks.track.mock.calls).toEqual([
      ["study_session_camera_prompt_shown", { room_type: "single" }],
      ["study_session_face_mask_toggled", { on: true, room_type: "single" }],
      ["study_session_face_mask_emoji_selected", { emoji_id: "cat", room_type: "single" }],
      [
        "study_session_camera_prompt_answered",
        { choice: "simple", room_type: "single", face_mask: true },
      ],
    ]);
  });
});

describe("배경음 이벤트", () => {
  it("미초기화 상태에서는 전부 조용히 무시한다", async () => {
    const m = await loadModule();

    m.trackAmbientSoundChanged({ sounds: ["white"], source: "dialog", roomType: "single" });
    m.trackAmbientSoundDuckToggled(false, "single");

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("조합 변경·연동 토글을 정해진 이름·속성으로 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackAmbientSoundChanged({
      sounds: ["white", "rain"],
      source: "auto_start",
      roomType: "single",
    });
    m.trackAmbientSoundChanged({ sounds: [], source: "dialog", roomType: "social" });
    m.trackAmbientSoundDuckToggled(true, "social");

    expect(mocks.track.mock.calls).toEqual([
      [
        "ambient_sound_changed",
        { sounds: "white,rain", sound_count: 2, source: "auto_start", room_type: "single" },
      ],
      [
        "ambient_sound_changed",
        { sounds: "", sound_count: 0, source: "dialog", room_type: "social" },
      ],
      ["ambient_sound_duck_toggled", { enabled: true, room_type: "social" }],
    ]);
  });

  it("소리별 재생 시간을 정해진 이름·속성으로 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackAmbientSoundPlayed({
      soundId: "lofi-breeze",
      group: "music",
      playSec: 1530,
      roomType: "single",
    });

    expect(mocks.track.mock.calls).toEqual([
      [
        "ambient_sound_played",
        { sound_id: "lofi-breeze", group: "music", play_sec: 1530, room_type: "single" },
      ],
    ]);
  });

  it("세션 종료 이벤트에 배경음 사용 여부·시간을 싣고, 없으면 false/0 이다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackStudySessionEnded } = await loadModule();
    initAmplitude();
    const base = {
      roomType: "single" as const,
      studySec: 100,
      focusSec: 50,
      pauseSec: 0,
      distractionSec: 50,
      endReason: "MANUAL" as const,
      pauseTrigger: null,
      willSubmit: true,
    };

    trackStudySessionEnded({ ...base, ambientSoundUsed: true, ambientSoundSec: 42 });
    trackStudySessionEnded(base);

    const payloads = mocks.track.mock.calls.map(
      ([, payload]) => payload as Record<string, unknown>,
    );
    expect(payloads[0]).toMatchObject({ ambient_sound_used: true, ambient_sound_sec: 42 });
    expect(payloads[1]).toMatchObject({ ambient_sound_used: false, ambient_sound_sec: 0 });
  });
});

describe("Vision 검출기 준비 이벤트", () => {
  it("미초기화 상태에서는 조용히 무시한다", async () => {
    const m = await loadModule();

    m.trackVisionDetectorReady({
      loadMs: 2220,
      roomType: "single",
      runtime: "worker",
      wasmCache: "hit",
      modelCache: "hit",
    });

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("로딩→준비 시간·룸 종류·런타임·캐시 판정만 싣는다 — 카메라·검출 데이터와 식별자는 없다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackVisionDetectorReady({
      loadMs: 8741,
      roomType: "social",
      runtime: "worker",
      wasmCache: "miss",
      modelCache: "unknown",
    });

    expect(mocks.track).toHaveBeenCalledWith("vision_detector_ready", {
      load_ms: 8741,
      room_type: "social",
      runtime: "worker",
      wasm_cache: "miss",
      model_cache: "unknown",
    });
  });
});

describe("Vision 런타임 폴백 이벤트", () => {
  it("미초기화 상태에서는 조용히 무시한다", async () => {
    const m = await loadModule();

    m.trackVisionRuntimeFallback({ roomType: "single" });

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("룸 종류와 갈아탄 이유만 싣는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackVisionRuntimeFallback({ roomType: "social" });

    expect(mocks.track).toHaveBeenCalledWith("vision_runtime_fallback", {
      room_type: "social",
      reason: "frame_capture",
    });
  });
});

describe("타임랩스 영상 이벤트", () => {
  it("미초기화 상태에서는 조용히 무시한다", async () => {
    const m = await loadModule();

    m.trackTimelapseVideoCreated({
      method: "webcodecs",
      durationMs: 1,
      bytes: 1,
      frames: 1,
      aspect: "9:16",
    });
    m.trackTimelapseVideoFailed({ method: "none", stage: "unsupported" });

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("방식·걸린 시간·크기·장수·비율만 싣는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackTimelapseVideoCreated({
      method: "recorder",
      durationMs: 30_412,
      bytes: 8_912_331,
      frames: 360,
      aspect: "16:9",
    });
    m.trackTimelapseVideoFailed({ method: "webcodecs", stage: "encode" });

    expect(mocks.track).toHaveBeenCalledWith("timelapse_video_created", {
      method: "recorder",
      duration_ms: 30_412,
      bytes: 8_912_331,
      frames: 360,
      aspect: "16:9",
    });
    expect(mocks.track).toHaveBeenCalledWith("timelapse_video_failed", {
      method: "webcodecs",
      stage: "encode",
    });
  });
});

describe("타임랩스 공유 이벤트", () => {
  it("미초기화 상태에서는 조용히 무시한다", async () => {
    const m = await loadModule();

    m.trackTimelapseShareTapped({ button: "save", result: "saved", entry: "result" });

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("버튼·결과·진입 화면만 싣는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackTimelapseShareTapped({ button: "kakao", result: "dismissed", entry: "list" });

    expect(mocks.track).toHaveBeenCalledWith("timelapse_share_tapped", {
      button: "kakao",
      result: "dismissed",
      entry: "list",
    });
  });

  it("공유 시트의 설정 열기는 출처를 timelapse_share로 남긴다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackOsSettingsOpened("timelapse_share");

    expect(mocks.track).toHaveBeenCalledWith("os_settings_opened", { source: "timelapse_share" });
  });
});

describe("방해 앱 잠금 이벤트", () => {
  it("미초기화 상태에서는 조용히 무시한다", async () => {
    const m = await loadModule();

    m.trackAppLockPermissionResult({ platform: "ios", granted: true });
    m.trackAppLockAppsSelected({ appCount: 1, categoryCount: 0 });
    m.trackAppLockToggled({ on: true, source: "settings" });
    m.setAppLockEnabledUserProperty(true);

    expect(mocks.track).not.toHaveBeenCalled();
    expect(mocks.identify).not.toHaveBeenCalled();
  });

  it("권한 결과·고른 개수·켜고 끔을 이름과 속성대로 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackAppLockPermissionResult({ platform: "android", granted: false });
    m.trackAppLockAppsSelected({ appCount: 3, categoryCount: 1 });
    m.trackAppLockToggled({ on: false, source: "permission_lost" });

    expect(mocks.track).toHaveBeenCalledWith("app_lock_permission_result", {
      platform: "android",
      granted: false,
    });
    expect(mocks.track).toHaveBeenCalledWith("app_lock_apps_selected", {
      app_count: 3,
      category_count: 1,
    });
    expect(mocks.track).toHaveBeenCalledWith("app_lock_toggled", {
      on: false,
      source: "permission_lost",
    });
  });

  it("켜짐 상태는 app_lock_enabled user property로 남긴다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.setAppLockEnabledUserProperty(true);

    const [sent] = mocks.identify.mock.calls[0] as [InstanceType<typeof mocks.FakeIdentify>];
    expect(sent.sets).toEqual([["app_lock_enabled", true]]);
  });
});

describe("Amplitude 의존성 가드", () => {
  it("@amplitude/unified를 쓰지 않는다 — initAll이 카메라 차단·URL 정제 설정을 우회한다", () => {
    // vitest는 패키지 루트(apps/web)에서 돈다 — jsdom에선 import.meta.url이 file 스킴이 아니라 못 쓴다.
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const banned = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter(
      (name) => name === "@amplitude/unified",
    );

    expect(banned).toEqual([]);
  });
});

describe("결과 화면 이탈 핸드오프 (study_result_exited)", () => {
  const KEY = "fm_pending_result_exit";

  afterEach(() => {
    localStorage.clear();
  });

  it("예약은 초기화와 무관하게 저장되고, 도착 화면이 한 번만 보내며 지운다", async () => {
    const staging = await loadModule();
    staging.stageStudyResultExit({ roomType: "single", focusSec: 1200, consumeAt: "/home" });
    expect(localStorage.getItem(KEY)).toContain('"focusSec":1200');

    vi.resetModules();
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const arriving = await loadModule();
    arriving.initAmplitude();
    mocks.track.mockClear();

    arriving.consumeStudyResultExit("/home");
    arriving.consumeStudyResultExit("/home");

    expect(mocks.track.mock.calls).toEqual([
      ["study_result_exited", { room_type: "single", focus_sec: 1200, destination: "home" }],
    ]);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("10분 넘은 예약은 보내지 않고 버린다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();
    mocks.track.mockClear();
    localStorage.setItem(
      KEY,
      JSON.stringify({
        roomType: "single",
        focusSec: 1200,
        consumeAt: "/home",
        ts: Date.now() - 11 * 60_000,
      }),
    );

    m.consumeStudyResultExit("/home");

    expect(mocks.track).not.toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  /**
   * 네이티브는 탭 5개 웹뷰를 동시에 마운트해 두고 `visibilitychange`는 앱 전체 포/백그라운드에만 반응한다.
   * 잠금 해제 한 번에 다섯 웹뷰가 동시에 여기로 들어온다.
   * 못박은 경로가 아니면 손대지 않아야 정작 도착한 탭이 보낼 몫이 남는다.
   */
  it("다른 화면은 남의 예약을 집어가지도 지우지도 않는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();
    m.stageStudyResultExit({ roomType: "single", focusSec: 1200, consumeAt: "/home" });
    mocks.track.mockClear();

    m.consumeStudyResultExit("/social");
    m.consumeStudyResultExit("/records");
    m.consumeStudyResultExit("/settings");

    expect(mocks.track).not.toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toContain('"consumeAt":"/home"');

    m.consumeStudyResultExit("/home");
    expect(mocks.track).toHaveBeenCalledWith("study_result_exited", {
      room_type: "single",
      focus_sec: 1200,
      destination: "home",
    });
  });

  it("기록 화면 몫이면 destination이 record다 — 소셜 탭 복귀는 home으로 센다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.stageStudyResultExit({ roomType: "single", focusSec: 900, consumeAt: "/records" });
    mocks.track.mockClear();
    m.consumeStudyResultExit("/records");

    m.stageStudyResultExit({ roomType: "social", focusSec: 800, consumeAt: "/social" });
    m.consumeStudyResultExit("/social");

    expect(mocks.track.mock.calls).toEqual([
      ["study_result_exited", { room_type: "single", focus_sec: 900, destination: "record" }],
      ["study_result_exited", { room_type: "social", focus_sec: 800, destination: "home" }],
    ]);
  });

  it("결과 확인에 surface를 넘기면 속성에 싣고, 없으면 지금처럼 넣지 않는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();
    mocks.track.mockClear();

    m.trackStudyResultConfirmed({ roomType: "single", via: "home", surface: "pc_home" });
    m.trackStudyResultConfirmed({ roomType: "single", via: "records" });

    expect(mocks.track.mock.calls).toEqual([
      ["study_result_confirmed", { room_type: "single", via: "home", surface: "pc_home" }],
      ["study_result_confirmed", { room_type: "single", via: "records" }],
    ]);
  });

  it("이탈 예약의 surface가 study_result_exited에 실린다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();
    m.stageStudyResultExit({
      roomType: "single",
      focusSec: 900,
      consumeAt: "/home",
      surface: "pc_home",
    });
    mocks.track.mockClear();

    m.consumeStudyResultExit("/home");

    expect(mocks.track.mock.calls).toEqual([
      [
        "study_result_exited",
        { room_type: "single", focus_sec: 900, destination: "home", surface: "pc_home" },
      ],
    ]);
  });

  it("모르는 surface가 든 예약은 보내지 않고 버린다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();
    mocks.track.mockClear();
    localStorage.setItem(
      KEY,
      JSON.stringify({
        roomType: "single",
        focusSec: 900,
        consumeAt: "/home",
        surface: "tv",
        ts: Date.now(),
      }),
    );

    m.consumeStudyResultExit("/home");

    expect(mocks.track).not.toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("그룹 공부방 결과의 예약은 그 그룹 홈만 보내고 홈 복귀로 센다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();
    m.stageStudyResultExit({ roomType: "social", focusSec: 700, consumeAt: "/social/groups/10" });
    mocks.track.mockClear();

    m.consumeStudyResultExit("/social/groups/11");
    m.consumeStudyResultExit("/social");
    expect(mocks.track).not.toHaveBeenCalled();

    m.consumeStudyResultExit("/social/groups/10");
    expect(mocks.track.mock.calls).toEqual([
      ["study_result_exited", { room_type: "social", focus_sec: 700, destination: "home" }],
    ]);
  });

  it("형태가 다른 예약은 보내지 않고 버린다 — 빈 객체는 TTL 가드를 우회해 NaN을 보낼 뻔했다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();
    mocks.track.mockClear();

    for (const bad of [
      "{}",
      '{"roomType":"solo","focusSec":1200,"consumeAt":"/home","ts":1}',
      '{"roomType":"single","focusSec":"1200","consumeAt":"/home","ts":1}',
      // 경로가 없던 옛 버전의 예약 — 어디서 소비할지 모르므로 버린다.
      '{"roomType":"single","focusSec":1200,"ts":1}',
      '{"roomType":"single","focusSec":1200,"consumeAt":"toString","ts":1}',
    ]) {
      localStorage.setItem(KEY, bad);
      m.consumeStudyResultExit("/home");
      expect(localStorage.getItem(KEY)).toBeNull();
    }

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("미초기화면 예약을 건드리지 않는다 — 깨진 payload도 던지지 않는다", async () => {
    const m = await loadModule();
    localStorage.setItem(KEY, "{not json");

    m.consumeStudyResultExit("/home");
    expect(localStorage.getItem(KEY)).toBe("{not json");

    vi.resetModules();
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const initialized = await loadModule();
    initialized.initAmplitude();
    expect(() => initialized.consumeStudyResultExit("/home")).not.toThrow();
    expect(mocks.track).not.toHaveBeenCalledWith("study_result_exited", expect.anything());
  });

  it("결과 카드가 랭킹 탭으로 가던 때 남은 예약은 형식이 맞지 않아 보내지 않는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();
    localStorage.setItem(
      KEY,
      JSON.stringify({ roomType: "single", focusSec: 900, consumeAt: "/ranking", ts: Date.now() }),
    );
    mocks.track.mockClear();

    m.consumeStudyResultExit("/ranking");

    expect(mocks.track).not.toHaveBeenCalledWith("study_result_exited", expect.anything());
  });
});

describe("인터뷰 모집 이벤트", () => {
  it("미초기화 상태에서는 보내지 않는다", async () => {
    const m = await loadModule();
    m.trackInterviewShown({ source: "g1_revisit", exposure: 1 });
    m.trackInterviewClicked({ source: "settings" });
    m.trackInterviewDismissed({ source: "g3_complete", exposure: 2, action: "x" });
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("source·노출 순번·action을 그대로 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackInterviewShown({ source: "g2_return", exposure: 2 });
    m.trackInterviewClicked({ source: "g3_complete", exposure: 1 });
    m.trackInterviewClicked({ source: "settings" });
    m.trackInterviewDismissed({ source: "g1_revisit", exposure: 1, action: "never_again" });

    expect(mocks.track.mock.calls.slice(-4)).toEqual([
      ["interview_shown", { source: "g2_return", exposure: 2 }],
      ["interview_clicked", { source: "g3_complete", exposure: 1 }],
      ["interview_clicked", { source: "settings" }],
      ["interview_dismissed", { source: "g1_revisit", exposure: 1, action: "never_again" }],
    ]);
  });
});

describe("집중 도움 설문 이벤트", () => {
  it("미초기화 상태에서는 보내지 않는다", async () => {
    const m = await loadModule();
    m.trackFocusFeedbackShown({ roomType: "single", studySec: 1200 });
    m.trackFocusFeedbackAnswered({ roomType: "single", studySec: 1200, impact: "helped" });
    m.trackFocusFeedbackCommentSubmitted({
      roomType: "single",
      studySec: 1200,
      impact: "hindered",
      comment: "화면을 자주 보게 됐어요.",
    });
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("노출·선택지·자유 응답을 새 이벤트로 보내고 총 공부 시간을 싣는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();
    mocks.track.mockClear();

    m.trackFocusFeedbackShown({ roomType: "social", studySec: 3600 });
    m.trackFocusFeedbackAnswered({ roomType: "social", studySec: 3600, impact: "helped" });
    m.trackFocusFeedbackCommentSubmitted({
      roomType: "social",
      studySec: 3600,
      impact: "helped",
      comment: "흐트러질 때 다시 집중할 수 있었어요.",
    });

    expect(mocks.track.mock.calls).toEqual([
      ["focus_feedback_shown", { room_type: "social", study_sec: 3600 }],
      ["focus_feedback_answered", { room_type: "social", study_sec: 3600, impact: "helped" }],
      [
        "focus_feedback_comment_submitted",
        {
          room_type: "social",
          study_sec: 3600,
          impact: "helped",
          comment: "흐트러질 때 다시 집중할 수 있었어요.",
        },
      ],
    ]);
  });
});

describe("랭킹 이벤트", () => {
  it("판 보기·기록 열기·메달 누르기·집중 시작 출처를 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackRankingBoardViewed({
      type: "TIME_SLOT",
      period: "DAILY",
      slot: "MORNING",
      state: "ranked",
    });
    m.trackRankingBoardViewed({ type: "TOTAL_TIME", period: null, slot: null, state: "first" });
    m.trackRankingRecordsOpened(18);
    m.trackRankingRecordsOpened(null);
    m.trackRankingRecordTapped({ rank: 1, type: "FOCUS_TIME", period: "WEEKLY", from: "sheet" });
    m.trackFocusStartTapped("ranking_empty");

    expect(mocks.track.mock.calls).toEqual([
      [
        "ranking_board_viewed",
        { type: "TIME_SLOT", period: "DAILY", slot: "MORNING", state: "ranked" },
      ],
      [
        "ranking_board_viewed",
        { type: "TOTAL_TIME", period: "none", slot: "none", state: "first" },
      ],
      ["ranking_records_opened", { total: 18 }],
      ["ranking_records_opened", {}],
      ["ranking_record_tapped", { rank: 1, type: "FOCUS_TIME", period: "WEEKLY", from: "sheet" }],
      ["focus_start_tapped", { destination: "session", source: "ranking_empty" }],
    ]);
  });

  it("미초기화 상태에서는 보내지 않는다", async () => {
    const m = await loadModule();

    m.trackRankingBoardViewed({ type: "FOCUS_TIME", period: "WEEKLY", slot: null, state: "first" });
    m.trackRankingRecordsOpened(1);
    m.trackRankingRecordTapped({ rank: 2, type: "FOCUS_RATE", period: "MONTHLY", from: "all" });

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("노출 지점 이벤트는 숫자와 정해진 값만 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackRankingMedalModalShown({ count: 3, bestRank: 1, mixedPeriod: true });
    m.trackRankingMedalModalAction("records");
    m.trackFocusStartTapped("ranking_records");

    expect(mocks.track.mock.calls).toEqual([
      ["ranking_medal_modal_shown", { count: 3, best_rank: 1, mixed_period: true }],
      ["ranking_medal_modal_action", { action: "records" }],
      ["focus_start_tapped", { destination: "session", source: "ranking_records" }],
    ]);
  });

  it("노출 지점 이벤트도 미초기화 상태에서는 보내지 않는다", async () => {
    const m = await loadModule();

    m.trackRankingMedalModalShown({ count: 1, bestRank: 2, mixedPeriod: false });
    m.trackRankingMedalModalAction("close");

    expect(mocks.track).not.toHaveBeenCalled();
  });
});

describe("수동 기록 이벤트", () => {
  it("미초기화 상태에서는 아무것도 보내지 않는다", async () => {
    const m = await loadModule();

    m.trackManualRecordAdd({
      entry: "planner_button",
      durationMin: 60,
      hasSubject: false,
      daysAgo: 0,
      trimmedMin: 0,
      pieces: 1,
    });
    m.trackManualRecordEdit({ entry: "records", durationMin: 30, hasSubject: true, daysAgo: 2 });
    m.trackManualRecordDelete({ entry: "planner_cell", durationMin: 90, daysAgo: 1 });
    m.trackManualRecordOverlapBlocked({ entry: "records", daysAgo: 0 });

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("명세의 이름과 snake_case 속성으로 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackManualRecordAdd({
      entry: "planner_cell",
      durationMin: 90,
      hasSubject: true,
      daysAgo: 3,
      trimmedMin: 30,
      pieces: 2,
    });
    m.trackManualRecordEdit({ entry: "records", durationMin: 45, hasSubject: false, daysAgo: 0 });
    m.trackManualRecordDelete({ entry: "planner_cell", durationMin: 120, daysAgo: 1 });
    m.trackManualRecordOverlapBlocked({ entry: "planner_button", daysAgo: 0 });

    expect(mocks.track.mock.calls).toEqual([
      [
        "manual_record_add",
        {
          entry: "planner_cell",
          duration_min: 90,
          has_subject: true,
          days_ago: 3,
          trimmed_min: 30,
          pieces: 2,
        },
      ],
      [
        "manual_record_edit",
        { entry: "records", duration_min: 45, has_subject: false, days_ago: 0 },
      ],
      ["manual_record_delete", { entry: "planner_cell", duration_min: 120, days_ago: 1 }],
      ["manual_record_overlap_blocked", { entry: "planner_button", days_ago: 0 }],
    ]);
  });
});

describe("푸시 타겟용 user property", () => {
  type Sent = InstanceType<typeof mocks.FakeIdentify>;
  const sentSets = () => (mocks.identify.mock.calls as [Sent][]).map(([sent]) => sent.sets);

  it("미초기화 상태에서는 전부 무시한다", async () => {
    const m = await loadModule();

    m.setStudyStatusUserProperties({
      streakDays: 1,
      maxStreak: 1,
      weekStudyDays: 1,
      todayStudyMin: 1,
      studiedToday: true,
    });
    m.setSubjectsUserProperties({ subjectCount: 1, taskCount: 1 });
    m.setHasTimelapseUserProperty(true);
    m.setStudyDaysTotalUserProperty(3);

    expect(mocks.identify).not.toHaveBeenCalled();
  });

  it("홈 통계 값을 한 번의 identify로 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.setStudyStatusUserProperties({
      streakDays: 3,
      maxStreak: 9,
      weekStudyDays: 2,
      todayStudyMin: 120,
      studiedToday: true,
    });

    expect(sentSets()).toEqual([
      [
        ["streak_days", 3],
        ["max_streak", 9],
        ["week_study_days", 2],
        ["today_study_min", 120],
        ["studied_today", true],
      ],
    ]);
  });

  it("과목·할 일 개수와 유무, 타임랩스 유무, 누적 공부일을 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.setSubjectsUserProperties({ subjectCount: 0, taskCount: 0 });
    m.setSubjectsUserProperties({ subjectCount: 2, taskCount: 5 });
    m.setHasTimelapseUserProperty(false);
    m.setStudyDaysTotalUserProperty(12);

    expect(sentSets()).toEqual([
      [
        ["has_subjects", false],
        ["subject_count", 0],
        ["task_count", 0],
      ],
      [
        ["has_subjects", true],
        ["subject_count", 2],
        ["task_count", 5],
      ],
      [["has_timelapse", false]],
      [["study_days_total", 12]],
    ]);
  });

  it("세션 시작은 룸 종류별 이용 이력을 남긴다 — 복원 진입도 이용이다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackStudySessionStarted("social");
    m.trackStudySessionStarted("single", true);
    m.trackStudySessionStarted("social");

    expect(sentSets()).toEqual([[["used_social", true]], [["used_single", true]]]);
  });

  it("초대 공유 성공·배경음 켬·타임랩스 공유 탭은 행동 이력을 한 번만 남기고, 실패·끔은 남기지 않는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackInviteShared("failed", "code_page");
    m.trackAmbientSoundChanged({ sounds: [], source: "dialog", roomType: "single" });
    expect(mocks.identify).not.toHaveBeenCalled();

    m.trackInviteShared("copied", "room_menu");
    m.trackAmbientSoundChanged({ sounds: ["white"], source: "auto_start", roomType: "single" });
    m.trackAmbientSoundChanged({ sounds: ["white", "rain"], source: "dialog", roomType: "social" });
    m.trackTimelapseShareTapped({ button: "save", result: "saved", entry: "list" });

    expect(sentSets()).toEqual([
      [["invite_shared", true]],
      [["ambient_sound_used", true]],
      [["timelapse_shared", true]],
    ]);
  });
});

describe("과목 페이지 이벤트", () => {
  it("미초기화 상태에서는 보내지 않는다", async () => {
    const m = await loadModule();
    m.trackSubjectSheetOpened("button", "single");
    m.trackSubjectSheetClosed({ openSec: 12, closedBy: "back", roomType: "single" });
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("열림은 진입 경로를, 닫힘은 열려 있던 초와 닫은 방법을 싣는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();
    m.trackSubjectSheetOpened("label", "social");
    m.trackSubjectSheetClosed({ openSec: 42, closedBy: "play", roomType: "social" });
    m.trackSubjectItemSelected("subject", "single");
    expect(mocks.track).toHaveBeenCalledWith("subject_sheet_opened", {
      source: "label",
      room_type: "social",
    });
    expect(mocks.track).toHaveBeenCalledWith("subject_sheet_closed", {
      open_sec: 42,
      closed_by: "play",
      room_type: "social",
    });
    expect(mocks.track).toHaveBeenCalledWith("subject_item_selected", {
      kind: "subject",
      room_type: "single",
    });
  });
});

describe("멀티 타이머 이벤트", () => {
  it("미초기화 상태에서는 보내지 않는다", async () => {
    const m = await loadModule();
    m.trackMultiTimerOpened("timer");
    m.trackMultiTimerStarted({
      kind: "timer",
      timerSec: 600,
      focusMin: 25,
      breakMin: 5,
      soundOn: true,
      fromPause: false,
    });
    m.trackMultiTimerPhaseCompleted("timer", true);
    m.trackMultiTimerClosed({
      kind: "timer",
      state: "setup",
      started: false,
      openSec: 3,
    });
    m.trackMultiTimerRestarted("timer");
    expect(mocks.track).not.toHaveBeenCalled();
    expect(mocks.identify).not.toHaveBeenCalled();
  });

  it("종류에 맞는 설정값만 싣고 뽀모도로만 단계를 싣는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackMultiTimerOpened("pomodoro");
    m.trackMultiTimerStarted({
      kind: "timer",
      timerSec: 600,
      focusMin: 25,
      breakMin: 5,
      soundOn: false,
      fromPause: true,
    });
    m.trackMultiTimerStarted({
      kind: "pomodoro",
      timerSec: 600,
      focusMin: 50,
      breakMin: 10,
      soundOn: true,
      fromPause: false,
    });
    m.trackMultiTimerPhaseCompleted("break", true);
    m.trackMultiTimerClosed({
      kind: "timer",
      state: "running",
      started: true,
      openSec: 30,
    });
    m.trackMultiTimerClosed({
      kind: "pomodoro",
      state: "paused",
      started: true,
      openSec: 90,
      phase: "break",
    });
    m.trackMultiTimerRestarted("timer");
    m.trackMultiTimerRestarted("pomodoro", "break");

    expect(mocks.track.mock.calls).toEqual([
      ["multi_timer_opened", { kind: "pomodoro" }],
      ["multi_timer_started", { kind: "timer", timer_sec: 600, sound_on: false, from_pause: true }],
      [
        "multi_timer_started",
        { kind: "pomodoro", focus_min: 50, break_min: 10, sound_on: true, from_pause: false },
      ],
      ["multi_timer_phase_completed", { phase: "break", sound_on: true }],
      ["multi_timer_closed", { kind: "timer", state: "running", started: true, open_sec: 30 }],
      [
        "multi_timer_closed",
        { kind: "pomodoro", state: "paused", started: true, open_sec: 90, phase: "break" },
      ],
      ["multi_timer_restarted", { kind: "timer" }],
      ["multi_timer_restarted", { kind: "pomodoro", phase: "break" }],
    ]);
  });

  it("스톱워치 시작에는 시간 설정값을 싣지 않는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackMultiTimerStarted({
      kind: "stopwatch",
      timerSec: 600,
      focusMin: 25,
      breakMin: 5,
      soundOn: false,
      fromPause: false,
    });

    expect(mocks.track.mock.calls).toEqual([
      ["multi_timer_started", { kind: "stopwatch", sound_on: false, from_pause: false }],
    ]);
  });

  it("처음 시작할 때 이용 이력을 한 번만 남긴다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();
    const start = {
      kind: "timer",
      timerSec: 60,
      focusMin: 25,
      breakMin: 5,
      soundOn: true,
      fromPause: false,
    } as const;

    m.trackMultiTimerOpened("timer");
    expect(mocks.identify).not.toHaveBeenCalled();
    m.trackMultiTimerStarted(start);
    m.trackMultiTimerStarted(start);

    type Sent = InstanceType<typeof mocks.FakeIdentify>;
    const sets = (mocks.identify.mock.calls as [Sent][]).map(([sent]) => sent.sets);
    expect(sets).toEqual([[["used_multi_timer", true]]]);
  });
});

describe("이번에 더한 속성의 Firebase 전달", () => {
  it("문자열 값은 전부 토큰 규칙을 통과한다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    for (const multiTimer of ["none", "timer", "pomodoro", "both"] as const) {
      m.trackStudySessionEnded({
        roomType: "social",
        studySec: 1,
        focusSec: 1,
        pauseSec: 0,
        distractionSec: 0,
        endReason: "MANUAL",
        pauseTrigger: null,
        willSubmit: false,
        breakSec: 0,
        multiTimer,
      });
    }
    m.trackMultiTimerOpened("pomodoro");
    m.trackMultiTimerPhaseCompleted("focus", false);
    m.trackMultiTimerClosed({
      kind: "pomodoro",
      state: "setup",
      started: false,
      openSec: 1,
      phase: "focus",
    });
    m.trackSubjectSheetOpened("button", "single");
    m.trackSubjectItemAdded("task", false, "single");
    m.trackAmbientSoundDuckToggled(true, "social");
    m.trackInviteShared("shared", "code_page");
    m.trackInviteShared("shared", "room_menu");

    const strings = mocks.track.mock.calls.flatMap(([name, payload]) => [
      name as string,
      ...Object.values((payload ?? {}) as Record<string, unknown>).filter(
        (value): value is string => typeof value === "string",
      ),
    ]);
    expect(strings.length).toBeGreaterThan(0);
    for (const value of strings) {
      expect(value).toMatch(ANALYTICS_PARAM_VALUE_PATTERN);
    }
  });
});

describe("프로필 사진 이벤트", () => {
  it("미초기화 상태에서는 보내지 않는다", async () => {
    const m = await loadModule();

    m.trackProfileImageUploaded();
    m.trackProfileImageRemoved();
    m.trackProfileImageUploadFailed("network");

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("등록·삭제·실패 분류를 정해진 이름으로 보내고 값은 토큰 규칙을 통과한다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackProfileImageUploaded();
    m.trackProfileImageRemoved();
    m.trackProfileImageUploadFailed("unusable");
    m.trackProfileImageUploadFailed("network");
    m.trackProfileImageUploadFailed("server");

    const calls = mocks.track.mock.calls.slice(-5);
    expect(calls).toEqual([
      ["profile_image_upload"],
      ["profile_image_remove"],
      ["profile_image_upload_failed", { reason: "unusable" }],
      ["profile_image_upload_failed", { reason: "network" }],
      ["profile_image_upload_failed", { reason: "server" }],
    ]);
    for (const [, payload] of calls) {
      for (const value of Object.values((payload ?? {}) as Record<string, string>)) {
        expect(value).toMatch(ANALYTICS_PARAM_VALUE_PATTERN);
      }
    }
  });
});

describe("순공 1분 달성 (focus_milestone_reached)", () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("처음 한 번만 focus_milestone_reached를 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackFocusMilestoneReached } = await loadModule();
    initAmplitude();
    mocks.track.mockClear();

    trackFocusMilestoneReached("single");
    trackFocusMilestoneReached("social");

    expect(mocks.track).toHaveBeenCalledTimes(1);
    expect(mocks.track).toHaveBeenCalledWith("focus_milestone_reached", { room_type: "single" });
  });

  it("저장소를 못 쓰면 표시 없이 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, trackFocusMilestoneReached } = await loadModule();
    initAmplitude();
    mocks.track.mockClear();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });

    trackFocusMilestoneReached("single");

    expect(mocks.track).toHaveBeenCalledWith("focus_milestone_reached", { room_type: "single" });
  });

  it("미초기화 상태에서는 보내지도 표시하지도 않는다", async () => {
    const { trackFocusMilestoneReached } = await loadModule();

    trackFocusMilestoneReached("single");

    expect(mocks.track).not.toHaveBeenCalled();
    expect(localStorage.getItem("focusmakers:focus-milestone-tracked")).toBeNull();
  });
});

describe("홈 시작 미션·목표", () => {
  it("미션 단계와 목표 분·기본 목표 여부만 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackHomeMissionStepCompleted(1);
    m.trackHomeMissionStepCompleted(2);
    m.trackHomeGoalSaved({ seconds: 5400, asDefault: true });
    m.trackHomeGoalSaved({ seconds: 0, asDefault: false });

    expect(mocks.track.mock.calls).toEqual([
      ["home_mission_step_completed", { step: 1 }],
      ["home_mission_step_completed", { step: 2 }],
      ["home_goal_saved", { goal_min: 90, as_default: true }],
      ["home_goal_saved", { goal_min: 0, as_default: false }],
    ]);
  });

  it("초기화 전에는 보내지 않는다", async () => {
    const m = await loadModule();

    m.trackHomeMissionStepCompleted(1);
    m.trackHomeGoalSaved({ seconds: 5400, asDefault: true });

    expect(mocks.track).not.toHaveBeenCalled();
  });
});

describe("홈 바로가기·과목 선택", () => {
  it("바로가기 대상과 과목 선택 여부만 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackHomeShortcutTapped("planner");
    m.trackHomeShortcutTapped("timelapse");
    m.trackHomeShortcutTapped("timelapse_settings");
    m.trackHomeShortcutTapped("app_lock");
    m.trackHomeSubjectSelected(true);
    m.trackHomeSubjectSelected(false);

    expect(mocks.track.mock.calls).toEqual([
      ["home_shortcut_tapped", { target: "planner" }],
      ["home_shortcut_tapped", { target: "timelapse" }],
      ["home_shortcut_tapped", { target: "timelapse_settings" }],
      ["home_shortcut_tapped", { target: "app_lock" }],
      ["home_subject_selected", { has_subject: true }],
      ["home_subject_selected", { has_subject: false }],
    ]);
  });

  it("초기화 전에는 보내지 않는다", async () => {
    const m = await loadModule();

    m.trackHomeShortcutTapped("planner");
    m.trackHomeSubjectSelected(true);

    expect(mocks.track).not.toHaveBeenCalled();
  });
});

describe("측정 방식 전환", () => {
  it("바꾼 뒤의 방식과 바꾼 자리만 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackStudyMeasureModeChanged("timer", "home");
    m.trackStudyMeasureModeChanged("camera", "home");

    expect(mocks.track.mock.calls).toEqual([
      ["study_measure_mode_changed", { mode: "timer", from: "home" }],
      ["study_measure_mode_changed", { mode: "camera", from: "home" }],
    ]);
  });

  it("초기화 전에는 보내지 않는다", async () => {
    const m = await loadModule();

    m.trackStudyMeasureModeChanged("timer", "home");

    expect(mocks.track).not.toHaveBeenCalled();
  });
});

describe("세션 공간 이벤트", () => {
  it("미초기화 상태에서는 전부 조용히 무시한다", async () => {
    const m = await loadModule();

    m.trackSessionSpaceOpened();
    m.trackSessionSpaceTabSwitched({ tab: "image" });
    m.trackSessionSpacePreviewOpened({ kind: "space" });
    m.trackTimerBackgroundApplied({
      kind: "photo",
      source: "tile",
      tab: "image",
      category: "mine",
      surface: "session",
    });
    m.trackTimerBackgroundPhotoAdded({ count: 1 });
    m.trackTimerBackgroundPhotoRemoved({ count: 0, wasSelected: true });
    m.trackSessionSpacePhotoFailed({ reason: "unusable" });
    m.trackSessionSpacePhotoLimitReached();
    m.trackSessionSpaceVolumeChanged({ volume: 40 });
    m.trackSessionSpaceMuted({ muted: true });

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("정해진 이름과 토큰 속성으로 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackSessionSpaceOpened();
    m.trackSessionSpaceTabSwitched({ tab: "image" });
    m.trackSessionSpacePreviewOpened({
      kind: "space",
      item: { itemCode: "SPACE_PROCTOR", videoMode: "WATCH" },
    });
    m.trackTimerBackgroundApplied({
      kind: "space",
      source: "tile",
      tab: "video",
      category: "DYNAMIC",
      item: { itemCode: "SPACE_PROCTOR", videoMode: "WATCH" },
      surface: "pc_home",
    });
    m.trackTimerBackgroundApplied({
      kind: "photo",
      source: "preview",
      tab: "image",
      category: "mine",
      surface: "session",
    });
    m.trackTimerBackgroundPhotoAdded({ count: 2 });
    m.trackTimerBackgroundPhotoRemoved({ count: 1, wasSelected: false });
    m.trackSessionSpacePhotoFailed({ reason: "storage" });
    m.trackSessionSpacePhotoLimitReached();
    m.trackSessionSpaceVolumeChanged({ volume: 40 });
    m.trackSessionSpaceMuted({ muted: false });

    expect(mocks.track.mock.calls).toEqual([
      ["session_space_opened"],
      ["session_space_tab_switched", { tab: "image" }],
      ["session_space_preview_opened", { kind: "space", item_code: "SPACE_PROCTOR" }],
      [
        "timer_background_applied",
        {
          kind: "space",
          source: "tile",
          tab: "video",
          category: "DYNAMIC",
          item_code: "SPACE_PROCTOR",
          video_mode: "WATCH",
          surface: "pc_home",
        },
      ],
      [
        "timer_background_applied",
        { kind: "photo", source: "preview", tab: "image", category: "mine", surface: "session" },
      ],
      ["timer_background_photo_added", { count: 2, source: "file" }],
      ["timer_background_photo_removed", { count: 1, was_selected: false }],
      ["session_space_photo_failed", { reason: "storage" }],
      ["session_space_photo_limit_reached"],
      ["session_space_volume_changed", { volume: 40 }],
      ["session_space_muted", { muted: false }],
    ]);
  });
});

describe("공간 비집중 장면 이벤트", () => {
  it("초기화 전에는 보내지 않는다", async () => {
    const m = await loadModule();

    m.trackSpaceDistractSceneEntered({ itemCode: "SPACE_RAIN", trigger: "PHONE" });
    m.trackSpaceDistractSceneLeft({ itemCode: "SPACE_RAIN", durationSec: 12 });

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("상품 코드와 원인, 머문 초만 토큰 값으로 싣는다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackSpaceDistractSceneEntered({ itemCode: "SPACE_RAIN", trigger: "PHONE" });
    m.trackSpaceDistractSceneLeft({ itemCode: "SPACE_RAIN", durationSec: 12 });

    expect(mocks.track.mock.calls).toEqual([
      ["space_distract_scene_entered", { item_code: "SPACE_RAIN", trigger: "PHONE" }],
      ["space_distract_scene_left", { item_code: "SPACE_RAIN", duration_sec: 12 }],
    ]);
    for (const [, props] of mocks.track.mock.calls) {
      for (const value of Object.values(props as Record<string, unknown>)) {
        expect(String(value)).toMatch(ANALYTICS_PARAM_VALUE_PATTERN);
      }
    }
  });
});

describe("작은 카메라 창 이벤트", () => {
  it("초기화 전에는 보내지 않는다", async () => {
    const m = await loadModule();

    m.trackCameraPipExpanded();
    m.trackCameraPipShrunk({ expandedSec: 3 });

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("정해진 이름과 속성으로 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackCameraPipExpanded();
    m.trackCameraPipShrunk({ expandedSec: 3 });

    expect(mocks.track.mock.calls).toEqual([
      ["camera_pip_expanded"],
      ["camera_pip_shrunk", { expanded_sec: 3 }],
    ]);
  });
});

describe("PC 공부 상태 창 꺼내기 이벤트", () => {
  it("초기화 전에는 보내지 않는다", async () => {
    const m = await loadModule();

    m.trackSessionPopOutOpened({ from: "camera" });
    m.trackSessionPopOutClosed({ openSec: 42, by: "user" });

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("정해진 이름과 스네이크 표기 속성으로 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackSessionPopOutOpened({ from: "panel" });
    m.trackSessionPopOutClosed({ openSec: 42, by: "session_end" });

    expect(mocks.track.mock.calls).toEqual([
      ["session_pop_out_opened", { from: "panel" }],
      ["session_pop_out_closed", { open_sec: 42, by: "session_end" }],
    ]);
  });
});

describe("세션 더보기·세로 열 이벤트", () => {
  it("초기화 전에는 보내지 않는다", async () => {
    const m = await loadModule();

    m.trackSessionMoreMenuOpened();
    m.trackSessionMoreMenuItemSelected({ item: "planner" });
    m.trackSessionSideButtonPressed({ button: "space" });

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("정해진 이름과 토큰 속성으로 보낸다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const m = await loadModule();
    m.initAmplitude();

    m.trackSessionMoreMenuOpened();
    m.trackSessionMoreMenuItemSelected({ item: "flip_camera" });
    m.trackSessionSideButtonPressed({ button: "timer" });

    expect(mocks.track.mock.calls).toEqual([
      ["session_more_menu_opened"],
      ["session_more_menu_item_selected", { item: "flip_camera" }],
      ["session_side_button_pressed", { button: "timer" }],
    ]);
  });
});

describe("PC 화면 사용자 속성", () => {
  it("PC 셸로 그리는지를 pc_layout으로 남긴다", async () => {
    vi.stubEnv("VITE_AMPLITUDE_API_KEY", "test-key");
    const { initAmplitude, setPcLayoutUserProperty } = await loadModule();
    initAmplitude();

    setPcLayoutUserProperty(true);
    setPcLayoutUserProperty(false);

    const [first] = mocks.identify.mock.calls[0] as [InstanceType<typeof mocks.FakeIdentify>];
    const [second] = mocks.identify.mock.calls[1] as [InstanceType<typeof mocks.FakeIdentify>];
    expect(first.sets).toEqual([["pc_layout", true]]);
    expect(second.sets).toEqual([["pc_layout", false]]);
  });

  it("초기화 전에는 보내지 않는다", async () => {
    const { setPcLayoutUserProperty } = await loadModule();

    setPcLayoutUserProperty(true);

    expect(mocks.identify).not.toHaveBeenCalled();
  });
});

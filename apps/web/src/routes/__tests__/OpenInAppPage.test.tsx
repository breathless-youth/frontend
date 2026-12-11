import { StrictMode } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type * as AppHandoffModule from "@/features/social-room/appHandoff";
import { openInApp } from "@/features/social-room/appHandoff";
import type * as Amplitude from "@/lib/amplitude";
import { trackInviteLinkOpened, trackStoreLinkRedirected } from "@/lib/amplitude";

import { OpenInAppPage } from "../OpenInAppPage";

vi.mock("@/features/social-room/appHandoff", async (importOriginal) => ({
  ...(await importOriginal<typeof AppHandoffModule>()),
  openInApp: vi.fn(),
}));

vi.mock("@/lib/amplitude", async (importOriginal) => ({
  ...(await importOriginal<typeof Amplitude>()),
  trackInviteLinkOpened: vi.fn(),
  trackStoreLinkRedirected: vi.fn(),
}));

const KAKAO_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) KAKAOTALK 10.5.0";
const SAFARI_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Safari/604.1";
const WINDOWS_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

function setUserAgent(ua: string, maxTouchPoints = 5) {
  Object.defineProperty(navigator, "userAgent", { value: ua, configurable: true });
  Object.defineProperty(navigator, "maxTouchPoints", { value: maxTouchPoints, configurable: true });
}

function renderAt(search: string) {
  return render(
    <MemoryRouter initialEntries={[`/social/join${search}`]}>
      <OpenInAppPage />
    </MemoryRouter>,
  );
}

afterEach(() => vi.clearAllMocks());

describe("OpenInAppPage 인앱 스킴 브리지", () => {
  it("인앱 브라우저 + 코드가 있으면 첫 로드에 openInApp을 한 번 부른다", () => {
    setUserAgent(KAKAO_UA);
    renderAt("?userId=7&code=K7Q2MX");
    expect(openInApp).toHaveBeenCalledTimes(1);
    expect(openInApp).toHaveBeenCalledWith("ios", "K7Q2MX");
  });

  it.each(["?code=12", "?code=1234"])(
    "인앱 브라우저라도 모르는 코드(%s)면 첫 로드에 자동 발사하지 않는다",
    (search) => {
      setUserAgent(KAKAO_UA);
      renderAt(search);
      expect(openInApp).not.toHaveBeenCalled();
    },
  );

  it("일반 브라우저는 첫 로드에 자동 발사하지 않는다", () => {
    setUserAgent(SAFARI_UA);
    renderAt("?userId=7&code=K7Q2MX");
    expect(openInApp).not.toHaveBeenCalled();
  });

  it("앱에서 참여하기 버튼은 눌렀을 때 openInApp을 부른다", async () => {
    setUserAgent(SAFARI_UA);
    renderAt("?userId=7&code=K7Q2MX");
    await userEvent.click(screen.getByRole("button", { name: "앱에서 참여하기" }));
    expect(openInApp).toHaveBeenCalledWith("ios", "K7Q2MX");
    expect(trackStoreLinkRedirected).toHaveBeenCalledWith("ios");
  });

  it("StrictMode에서 이펙트가 이중 실행돼도 openInApp은 한 번만 부른다", () => {
    setUserAgent(KAKAO_UA);
    render(
      <StrictMode>
        <MemoryRouter initialEntries={["/social/join?userId=7&code=K7Q2MX"]}>
          <OpenInAppPage />
        </MemoryRouter>
      </StrictMode>,
    );
    expect(openInApp).toHaveBeenCalledTimes(1);
  });
});

describe("OpenInAppPage 모바일 브라우저 안내", () => {
  it("코드가 있으면 읽기 전용 코드와 앱에서 참여하기만 보인다", () => {
    setUserAgent(SAFARI_UA);
    renderAt("?code=K7Q2MX");
    expect(screen.getByRole("heading", { name: "그룹 스터디에 초대받았어요" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "초대코드 K7Q2MX" })).toBeInTheDocument();
    expect(screen.getByText("앱에서 이 코드로 참여할 수 있어요")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "앱에서 참여하기" })).toBeInTheDocument();
  });

  it("코드가 없으면 코드 묶음 없이 입력 안내 문구를 보여 준다", () => {
    setUserAgent(SAFARI_UA);
    renderAt("");
    expect(screen.queryByRole("group", { name: /초대코드/ })).not.toBeInTheDocument();
    expect(screen.getByText("앱에서 초대코드를 입력해 참여할 수 있어요")).toBeInTheDocument();
  });

  it("미완성 코드는 코드 없이 앱을 연다", async () => {
    setUserAgent(SAFARI_UA);
    renderAt("?code=12");
    await userEvent.click(screen.getByRole("button", { name: "앱에서 참여하기" }));
    expect(openInApp).toHaveBeenCalledWith("ios", "");
  });

  it("숫자 4자리 코드는 모르는 코드라 코드 묶음 없이 코드 없는 안내로 앱을 연다", async () => {
    setUserAgent(SAFARI_UA);
    renderAt("?code=1234");
    expect(screen.queryByRole("group", { name: /초대코드/ })).not.toBeInTheDocument();
    expect(screen.getByText("앱에서 초대코드를 입력해 참여할 수 있어요")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "앱에서 참여하기" }));
    expect(openInApp).toHaveBeenCalledWith("ios", "");
  });

  it("PC 브라우저로 연 6자리 그룹 링크는 그 코드와 앱 안내를 보인다", () => {
    setUserAgent(WINDOWS_UA, 0);
    renderAt("?code=K7Q2MX");
    expect(screen.getByRole("heading", { name: "그룹 스터디에 초대받았어요" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "초대코드 K7Q2MX" })).toBeInTheDocument();
    expect(screen.getByText("앱에서 이 코드로 참여할 수 있어요")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    // 컴퓨터에는 열 앱도 보낼 스토어도 없어서 앱으로 넘기는 버튼을 두지 않는다.
    expect(screen.queryByRole("button", { name: "앱에서 참여하기" })).not.toBeInTheDocument();
  });

  it("PC 브라우저는 코드가 없어도 입력칸 없이 앱 안내만 보인다", () => {
    setUserAgent(WINDOWS_UA, 0);
    renderAt("");
    expect(screen.getByRole("heading", { name: "그룹 스터디에 초대받았어요" })).toBeInTheDocument();
    expect(screen.getByText("앱에서 초대코드를 입력해 참여할 수 있어요")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).toHaveAccessibleName("뒤로 가기");
  });
});

describe("OpenInAppPage 공개 그룹 링크", () => {
  it("휴대폰 브라우저는 코드 칸 없이 앱에서 참여하기를 두고 누르면 그 링크 코드로 앱을 연다", async () => {
    setUserAgent(SAFARI_UA);
    renderAt("?code=go-12");
    expect(screen.getByRole("heading", { name: "그룹 스터디에 초대받았어요" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /초대코드/ })).not.toBeInTheDocument();
    expect(screen.getByText("앱에서 이 그룹을 볼 수 있어요")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "앱에서 참여하기" }));
    expect(openInApp).toHaveBeenCalledWith("ios", "go-12");
  });

  it("컴퓨터 브라우저는 안내만 두고 코드 칸과 버튼이 없다", () => {
    setUserAgent(WINDOWS_UA, 0);
    renderAt("?code=go-12");
    expect(screen.getByText("앱에서 이 그룹을 볼 수 있어요")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /초대코드/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).toHaveAccessibleName("뒤로 가기");
  });

  it.each([
    ["?code=go-12", true, "public"],
    ["?code=1234", true, "none"],
    ["?code=K7Q2MX", true, "group"],
    ["", false, "none"],
  ] as const)("%s로 들어오면 링크 종류를 함께 계측한다", (search, hasCode, kind) => {
    setUserAgent(WINDOWS_UA, 0);
    renderAt(search);
    expect(trackInviteLinkOpened).toHaveBeenCalledExactlyOnceWith(hasCode, kind);
  });
});

describe("OpenInAppPage 상단 제목", () => {
  it("상단 바 제목이 h1이고 초대 안내는 h2다", () => {
    setUserAgent(SAFARI_UA);
    renderAt("?code=K7Q2MX");
    expect(screen.getByRole("heading", { level: 1, name: "초대코드로 참여" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "그룹 스터디에 초대받았어요" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
});

describe("OpenInAppPage 뒤로 가기", () => {
  it("기록 없이 링크로 들어와 뒤로 가면 그룹 탭으로 간다", async () => {
    setUserAgent(WINDOWS_UA, 0);
    render(
      <MemoryRouter initialEntries={["/social/join?userId=7&code=K7Q2MX"]}>
        <Routes>
          <Route path="/social/join" element={<OpenInAppPage />} />
          <Route path="/social" element={<div data-testid="group-tab-stub" />} />
        </Routes>
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole("button", { name: "뒤로 가기" }));
    expect(await screen.findByTestId("group-tab-stub")).toBeInTheDocument();
  });
});

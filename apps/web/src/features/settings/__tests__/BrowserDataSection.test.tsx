import type { SocialLoginProvider } from "@focusmakers/types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type * as Amplitude from "@/lib/amplitude";

import { setPcStudying } from "@/desktop/session/pcStudyingStore";
import { isStudyLockHeld } from "@/desktop/session/studyTabLock";
import { isBrowserTokenSource } from "@/lib/auth/browserTokenSource";
import { deleteBrowserGuestData } from "@/lib/auth/tokenSource";
import { clearBrowserGuestData } from "@/lib/browserGuestData";
import { getProfile } from "@/lib/profileApi";
import { showToast } from "@/lib/toast";

import { BrowserDataSection } from "../BrowserDataSection";

vi.mock("@/lib/profileApi");
vi.mock("@/lib/toast", () => ({ showToast: vi.fn() }));
vi.mock("@/lib/browserGuestData", () => ({ clearBrowserGuestData: vi.fn() }));
vi.mock("@/desktop/session/studyTabLock", () => ({ isStudyLockHeld: vi.fn(async () => false) }));
// 삭제 뒤 새 비회원으로 바뀌는 흐름을 재현하려고 신원을 바꿀 수 있는 가짜 출처를 쓴다.
const identity = vi.hoisted(() => {
  let userId: number | null = 1;
  const listeners = new Set<() => void>();
  return {
    source: {
      getUserId: () => userId,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    switchTo(next: number) {
      userId = next;
      for (const notify of listeners) notify();
    },
    reset() {
      userId = 1;
    },
  };
});
vi.mock("@/lib/auth/tokenSource", () => ({
  getTokenSource: vi.fn(() => identity.source),
  deleteBrowserGuestData: vi.fn(),
}));
vi.mock("@/lib/auth/browserTokenSource", () => ({ isBrowserTokenSource: vi.fn(() => true) }));

const analytics = vi.hoisted(() => ({
  resetAmplitudeUser: vi.fn(),
  setAmplitudeUserId: vi.fn(),
}));
vi.mock("@/lib/amplitude", async (importOriginal) => ({
  ...(await importOriginal<typeof Amplitude>()),
  ...analytics,
}));

const PROFILE = {
  nickname: "열공곰",
  goal: null,
  category: null,
  initial: "열",
  colorIndex: 0,
  profileImageUrl: null,
};

/**
 * 설정 화면의 데이터 묶음만 그린다.
 *
 * 출처는 판별 함수로 정하고, 신원은 가짜 출처가 준다.
 */
function renderSection({
  browser = true,
  loginProvider = null,
}: { browser?: boolean; loginProvider?: SocialLoginProvider | null } = {}) {
  vi.mocked(isBrowserTokenSource).mockReturnValue(browser);
  vi.mocked(getProfile).mockResolvedValue({ ...PROFILE, loginProvider });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/settings"]}>
        <BrowserDataSection />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openDialog() {
  fireEvent.click(await screen.findByRole("button", { name: "데이터 삭제" }));
  return within(await screen.findByRole("alertdialog"));
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  identity.reset();
  act(() => setPcStudying(false));
});

describe("브라우저 데이터 묶음", () => {
  it("브라우저 비회원에게 데이터 삭제와 안내를 보인다", async () => {
    renderSection();

    expect(await screen.findByRole("button", { name: "데이터 삭제" })).toBeInTheDocument();
    expect(screen.getByText("데이터")).toBeInTheDocument();
    expect(
      screen.getByText(
        "공부 기록은 이 브라우저에 저장돼요. 다른 브라우저에서 열거나 쿠키를 지우면 기록이 이어지지 않아요.",
      ),
    ).toBeInTheDocument();
  });

  it("앱 웹뷰에서는 보이지 않는다", async () => {
    renderSection({ browser: false });

    await act(async () => {});
    expect(screen.queryByRole("button", { name: "데이터 삭제" })).toBeNull();
    expect(getProfile).not.toHaveBeenCalled();
  });

  it("소셜 회원에게는 보이지 않는다", async () => {
    renderSection({ loginProvider: "GOOGLE" });

    await waitFor(() => expect(getProfile).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "데이터 삭제" })).toBeNull();
  });

  it("이 탭에서 공부 중이면 비활성이고 눌러도 확인창이 열리지 않는다", async () => {
    act(() => setPcStudying(true));
    renderSection();

    const row = await screen.findByRole("button", { name: "데이터 삭제" });
    expect(row).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(row);
    await act(async () => {});
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(isStudyLockHeld).not.toHaveBeenCalled();
  });

  it("다른 탭이 공부 중이면 확인창 대신 안내 토스트를 띄운다", async () => {
    vi.mocked(isStudyLockHeld).mockResolvedValueOnce(true);
    renderSection();

    fireEvent.click(await screen.findByRole("button", { name: "데이터 삭제" }));

    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith(
        "다른 탭에서 공부 중이에요. 공부를 마친 뒤 삭제해 주세요.",
      ),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("삭제가 끝나면 기기 데이터를 지우고 완료 토스트를 띄운다", async () => {
    vi.mocked(deleteBrowserGuestData).mockResolvedValue(true);
    renderSection();

    const dialog = await openDialog();
    expect(dialog.getByText("데이터를 삭제할까요?")).toBeInTheDocument();
    expect(
      dialog.getByText("이 브라우저에 쌓인 공부 기록과 정보가 모두 삭제되고, 되돌릴 수 없어요."),
    ).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "삭제하기" }));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith("데이터를 삭제했어요"));
    expect(deleteBrowserGuestData).toHaveBeenCalledTimes(1);
    expect(clearBrowserGuestData).toHaveBeenCalledTimes(1);
    expect(analytics.resetAmplitudeUser).toHaveBeenCalledTimes(1);
    expect(analytics.setAmplitudeUserId).not.toHaveBeenCalled();
    // 신원 전환 뒤에 떼면 새 비회원 번호를 붙이는 AnalyticsRouteTracker와 경합하므로 삭제 요청보다 먼저 뗀다.
    expect(vi.mocked(analytics.resetAmplitudeUser).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(deleteBrowserGuestData).mock.invocationCallOrder[0],
    );
  });

  it("삭제 뒤 새 비회원의 프로필을 받는 동안에도 묶음을 그대로 둔다", async () => {
    renderSection();
    // 새 비회원의 프로필이 늦게 오는 동안을 재현한다.
    vi.mocked(getProfile).mockReturnValue(new Promise(() => {}));
    vi.mocked(deleteBrowserGuestData).mockImplementation(async () => {
      act(() => identity.switchTo(2));
      return true;
    });

    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole("button", { name: "삭제하기" }));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith("데이터를 삭제했어요"));
    expect(screen.getByRole("button", { name: "데이터 삭제" })).toBeInTheDocument();
  });

  it("삭제하지 못하면 기기 데이터를 두고 실패 토스트를 띄우며 확인창을 닫는다", async () => {
    vi.mocked(deleteBrowserGuestData).mockResolvedValue(false);
    renderSection();

    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole("button", { name: "삭제하기" }));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith("잠시 후 다시 시도해 주세요"));
    expect(clearBrowserGuestData).not.toHaveBeenCalled();
    expect(analytics.setAmplitudeUserId).toHaveBeenCalledWith(1);
    const [reset] = vi.mocked(analytics.resetAmplitudeUser).mock.invocationCallOrder;
    const [remove] = vi.mocked(deleteBrowserGuestData).mock.invocationCallOrder;
    const [restore] = vi.mocked(analytics.setAmplitudeUserId).mock.invocationCallOrder;
    expect(reset).toBeLessThan(remove);
    expect(remove).toBeLessThan(restore);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("실패 사이에 다른 탭의 새 비회원을 받았으면 그 번호로 분석 신원을 되돌린다", async () => {
    renderSection();
    // 401 갱신이 다른 탭의 새 비회원을 받아 신원만 바뀌고 삭제는 실패한 경우다.
    vi.mocked(deleteBrowserGuestData).mockImplementation(async () => {
      act(() => identity.switchTo(2));
      return false;
    });

    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole("button", { name: "삭제하기" }));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith("잠시 후 다시 시도해 주세요"));
    expect(analytics.setAmplitudeUserId).toHaveBeenCalledWith(2);
  });

  it("삭제 요청이 거절돼도 실패 토스트를 띄우고 다시 누를 수 있게 돌아온다", async () => {
    vi.mocked(deleteBrowserGuestData).mockRejectedValueOnce(new Error("network"));
    renderSection();

    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole("button", { name: "삭제하기" }));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith("잠시 후 다시 시도해 주세요"));
    expect(clearBrowserGuestData).not.toHaveBeenCalled();
    expect(analytics.setAmplitudeUserId).toHaveBeenCalledWith(1);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    vi.mocked(deleteBrowserGuestData).mockResolvedValueOnce(true);
    const retry = await openDialog();
    fireEvent.click(retry.getByRole("button", { name: "삭제하기" }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("데이터를 삭제했어요"));
    expect(deleteBrowserGuestData).toHaveBeenCalledTimes(2);
  });

  it("확인창을 연 사이 다른 탭이 공부를 시작하면 삭제하지 않고 안내한다", async () => {
    renderSection();

    const dialog = await openDialog();
    vi.mocked(isStudyLockHeld).mockResolvedValueOnce(true);
    fireEvent.click(dialog.getByRole("button", { name: "삭제하기" }));

    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith(
        "다른 탭에서 공부 중이에요. 공부를 마친 뒤 삭제해 주세요.",
      ),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(deleteBrowserGuestData).not.toHaveBeenCalled();
    expect(analytics.resetAmplitudeUser).not.toHaveBeenCalled();
  });

  it("삭제하기를 빠르게 두 번 눌러도 한 번만 요청한다", async () => {
    vi.mocked(deleteBrowserGuestData).mockReturnValue(new Promise(() => {}));
    renderSection();

    const dialog = await openDialog();
    const confirm = dialog.getByRole("button", { name: "삭제하기" });
    // 한 act 안에서 눌러야 pending 비활성이 반영되기 전의 두 번째 누름을 재현한다.
    act(() => {
      confirm.click();
      confirm.click();
    });

    await waitFor(() => expect(deleteBrowserGuestData).toHaveBeenCalled());
    await act(async () => {});
    expect(deleteBrowserGuestData).toHaveBeenCalledTimes(1);
  });
});

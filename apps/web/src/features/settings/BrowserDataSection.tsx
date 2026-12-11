import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { usePcStudying } from "@/desktop/session/pcStudyingStore";
import { isStudyLockHeld } from "@/desktop/session/studyTabLock";
import { resetAmplitudeUser, setAmplitudeUserId } from "@/lib/amplitude";
import { isBrowserTokenSource } from "@/lib/auth/browserTokenSource";
import { deleteBrowserGuestData, getTokenSource } from "@/lib/auth/tokenSource";
import { clearBrowserGuestData } from "@/lib/browserGuestData";
import { isSocialLoginProvider } from "@/lib/nativeSocialLogin";
import { profileQuery } from "@/lib/profileQueries";
import { showToast } from "@/lib/toast";
import { useUserId } from "@/lib/userId";

import { SettingsRow } from "./SettingsRow";
import { SettingsSection } from "./SettingsSection";

/**
 * 브라우저 비회원의 데이터 묶음
 *
 * 앱이 없는 브라우저에서는 계정 삭제를 맡길 곳이 없어 이 화면이 서버 삭제와 새 비회원 전환을 직접 한다.
 * 다른 탭의 공부는 화면 상태로 알 수 없어 누를 때 탭 잠금을 조회한다.
 */
export function BrowserDataSection() {
  const { t } = useTranslation("settings");
  const browser = isBrowserTokenSource(getTokenSource());
  const userId = useUserId();
  const profile = useQuery({
    ...profileQuery(userId ?? 0),
    enabled: browser && userId !== null,
    // 삭제 뒤 새 비회원으로 바뀌면 그 프로필이 오기 전까지 묶음과 확인창이 사라져 포커스를 잃는다.
    placeholderData: keepPreviousData,
  });
  const studying = usePcStudying();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  // 버튼 비활성은 다음 렌더에 붙어서, 같은 순간의 두 번째 누름은 이 값으로 막는다.
  const inFlightRef = useRef(false);

  if (!browser || profile.data === undefined || isSocialLoginProvider(profile.data.loginProvider)) {
    return null;
  }

  async function openConfirm() {
    if (await isStudyLockHeld()) {
      showToast(t("browserData.otherTabStudying"));
      return;
    }
    setOpen(true);
  }

  async function confirm() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setPending(true);
    try {
      // 확인창을 연 사이 다른 탭이 공부를 시작했을 수 있어 삭제 직전에 다시 확인한다.
      if (await isStudyLockHeld()) {
        showToast(t("browserData.otherTabStudying"));
        return;
      }
      // 새 비회원 번호가 오기 전의 이벤트에 삭제한 번호가 실리지 않도록 분석 신원부터 뗀다.
      resetAmplitudeUser();
      const done = await deleteBrowserGuestData().catch(() => false);
      if (done) {
        clearBrowserGuestData();
        showToast(t("browserData.done"));
      } else {
        // 실패해도 401 갱신이 다른 탭의 새 비회원을 받았을 수 있어 화면이 그린 번호 대신 지금 신원을 붙인다.
        setAmplitudeUserId(getTokenSource()?.getUserId() ?? null);
        showToast(t("errors.retryLater", { ns: "common" }));
      }
    } finally {
      inFlightRef.current = false;
      setPending(false);
      setOpen(false);
    }
  }

  return (
    <>
      <SettingsSection
        className="mt-6"
        label={t("sections.data")}
        caption={t("browserData.caption")}
      >
        <SettingsRow
          label={t("rows.deleteData")}
          trailing={{ kind: "chevron" }}
          disabled={studying}
          onPress={() => void openConfirm()}
        />
      </SettingsSection>
      <ConfirmDialog
        open={open}
        title={t("browserData.title")}
        description={t("browserData.description")}
        cancelLabel={t("actions.cancel", { ns: "common" })}
        confirmLabel={t("browserData.confirm")}
        pending={pending}
        onCancel={() => setOpen(false)}
        onConfirm={() => void confirm()}
      />
    </>
  );
}

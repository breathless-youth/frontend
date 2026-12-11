import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { ScreenBackHeader } from "@/components/ScreenBackHeader";
import { Button } from "@/components/ui/button";
import {
  INVITE_CODE_CELL_CLASS,
  INVITE_CODE_ROW_CLASS,
} from "@/features/group-room/inviteCodeCell";
import { publicInviteCode } from "@/features/group-room/model/publicInviteLink";
import { openInApp, shouldAutoOpenInApp } from "@/features/social-room/appHandoff";
import { parseInviteParam } from "@/features/social-room/inviteParam";
import type { InviteParam } from "@/features/social-room/inviteParam";
import { detectStorePlatform } from "@/features/social-room/storeLink";
import { trackInviteLinkOpened, trackStoreLinkRedirected } from "@/lib/amplitude";
import { isNativeBridgeAvailable } from "@/lib/bridge";
import { slideNavigate } from "@/lib/pageTransition";

/**
 * 초대 링크 앱 열기 안내
 *
 * 그룹 공부방 표시가 없는 브라우저는 신원이 없어 참여할 수 없어서 받은 코드를 보여 주고 앱으로 넘긴다.
 * iOS는 스토어를 거치면 코드가 앱에 전달되지 않아 설치 뒤 입력할 코드를 화면에 남긴다.
 * 컴퓨터 브라우저는 열 앱도 보낼 스토어도 없어서 버튼 없이 안내만 보인다.
 */
export function OpenInAppPage() {
  const { t } = useTranslation("social-room");
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();

  // `has_code`는 들어온 링크의 뜻이라 마운트 때 한 번만 정한다.
  const [initialHasCode] = useState(() => searchParams.get("code") !== null);
  const [initialKind] = useState<InviteParam["kind"] | "none">(
    () => parseInviteParam(searchParams.get("code"))?.kind ?? "none",
  );
  useEffect(() => {
    trackInviteLinkOpened(initialHasCode, initialKind);
  }, [initialHasCode, initialKind]);

  // 앱 밖 모바일 브라우저에게만 스토어를 권한다.
  // 설치 여부는 웹이 알 수 없지만, 설치자는 링크를 누르면 유니버설 링크·App Links로 앱이 바로 열려서 이 화면에 오는 것은 대부분 미설치자다.
  const inApp = isNativeBridgeAvailable();
  const storePlatform = inApp
    ? null
    : detectStorePlatform(navigator.userAgent, navigator.maxTouchPoints);
  // 어느 코드도 아니면 코드 없는 링크와 같게 다룬다.
  const linkInvite = parseInviteParam(searchParams.get("code"));
  const handoffCode =
    linkInvite?.kind === "public" ? publicInviteCode(linkInvite.groupId) : (linkInvite?.code ?? "");
  // 공개 그룹 링크는 보여 줄 코드가 없다.
  const shownCode = linkInvite?.kind === "group" ? linkInvite.code : null;

  // 인앱 브라우저는 유니버설 링크가 발동하지 않아 앱으로 못 넘어간다.
  // 코드가 실린 링크로 들어왔고 앱 밖 모바일이면 첫 로드에 한 번 스킴으로 앱 열기를 시도한다.
  const autoOpenTried = useRef(false);
  useEffect(() => {
    if (autoOpenTried.current) return;
    autoOpenTried.current = true;
    if (storePlatform !== null && shouldAutoOpenInApp(navigator.userAgent, handoffCode)) {
      openInApp(storePlatform, handoffCode);
    }
  }, [handoffCode, storePlatform]);

  // 기본 폴백(/settings)은 설정 하위 화면 전제라 딥링크로 들어오면 그룹 탭으로 보낸다.
  // 기록이 있으면 뒤로 가고, 쿼리 승계 규칙은 ScreenBackHeader 기본 동작과 같다.
  const goBack = () => {
    slideNavigate("back", () => {
      const historyState = window.history.state as { idx?: number } | null;
      if (historyState?.idx) {
        navigate(-1);
        return;
      }
      navigate({ pathname: "/social", search: location.search }, { replace: true });
    });
  };

  return (
    <main
      data-testid="open-in-app-page"
      className="theme-soft-blue bg-soft-blue page-column flex min-h-dvh flex-col text-foreground"
    >
      <ScreenBackHeader title={t("join.title")} onBack={goBack} />

      <div className="flex grow flex-col items-center justify-center gap-2 px-5">
        <h2 className="text-lg font-bold text-foreground">{t("join.invited")}</h2>
        {shownCode !== null && (
          <>
            <div className="size-2" aria-hidden="true" />
            <div
              role="group"
              aria-label={t("codeCells.aria.label", { code: shownCode })}
              className={INVITE_CODE_ROW_CLASS}
            >
              {shownCode.split("").map((character, index) => (
                <div key={index} aria-hidden="true" className={INVITE_CODE_CELL_CLASS}>
                  {character}
                </div>
              ))}
            </div>
          </>
        )}
        <p className="text-sm leading-5 text-muted-foreground">
          {linkInvite?.kind === "public"
            ? t("join.inAppPublic")
            : handoffCode !== ""
              ? t("join.inAppWithCode")
              : t("join.inAppNoCode")}
        </p>
      </div>

      {storePlatform !== null && (
        <div className="px-5 pb-[calc(env(safe-area-inset-bottom)+24px)]">
          <Button
            variant="default"
            size="xl"
            className="shadow-sb-cta w-full"
            onClick={() => {
              // 초대발 신규 설치 근사이고, 이동 전 전송이 베스트 에포트인 사유는 trackStoreLinkRedirected 주석에 있다.
              trackStoreLinkRedirected(storePlatform);
              openInApp(storePlatform, handoffCode);
            }}
          >
            {t("join.openApp")}
          </Button>
        </div>
      )}
    </main>
  );
}

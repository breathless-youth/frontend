import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { trackInterviewClicked, trackSettingsRowPressed } from "@/lib/amplitude";
import { copyText } from "@/lib/clipboard";
import { hasGroupRooms } from "@/lib/groupRoomCapability";
import { hardNavigate } from "@/lib/hardNavigation";
import { isKoreanLocale } from "@/lib/i18n";
import { interviewStatusQuery } from "@/lib/interviewQueries";
import { slideNavigate } from "@/lib/pageTransition";
import { showToast } from "@/lib/toast";
import { useTimerBackgroundName } from "@/features/timer-background/useTimerBackgroundName";
import { useUserId } from "@/lib/userId";
import { RestorePurchasesRow } from "@/features/points/components/shop/RestorePurchasesRow";
import { usePointsBalance } from "@/features/points/components/shop/usePointsBalance";
import { appPointsGateway } from "@/features/points/gateway/appPointsGateway";
import { formatPoints } from "@/features/points/model/formatPoints";
import { pointsSearch } from "@/features/points/pointsSearch";
import { isPointsEnabled } from "@/lib/pointsCapability";
import { hasAppLockCapability } from "@/features/app-lock/appLockCapability";
import { formatAppLockRowValue } from "@/features/app-lock/appLockSummary";
import { useAppLockSettings } from "@/features/app-lock/useAppLockSettings";
import { consumeProfileSavedNotice } from "@/features/profile/profileSavedNotice";
import { AccountSection } from "@/features/settings/AccountSection";
import { BrowserDataSection } from "@/features/settings/BrowserDataSection";
import { PermissionRow } from "@/features/settings/PermissionRow";
import { SettingsRow } from "@/features/settings/SettingsRow";
import { SettingsSection } from "@/features/settings/SettingsSection";
import {
  appVersionLabel,
  cameraPermissionRowLabel,
  micPermissionRowLabel,
} from "@/features/settings/settingsInfo";
import { useDevicePermissions } from "@/features/settings/useDevicePermissions";
import { openInterviewForm } from "@/features/interview/interviewForm";
import { afterApplied } from "@/features/interview/interviewGate";
import { updateInterviewState } from "@/features/interview/interviewStore";
import { detectStorePlatform } from "@/features/social-room/storeLink";
import { prefetchBlockListPage, prefetchSettingsSubPages } from "@/routes/lazyRoutes";

/** 탭 바가 다시 올라오는 애니메이션이 끝나기를 기다리는 시간(ms) */
const PROFILE_SAVED_TOAST_DELAY_MS = 450;

/**
 * 설정
 *
 * 1. 카메라 권한 행: 원본은 `expo-camera`로 OS 권한 상태를 직접 조회해 트레일링 토글에 반영한다.
 *    웹에는 그 API가 없어(Permissions API의 `camera`를 iOS WKWebView가 지원하지 않는다)
 *    한동안 토글 없이 고정 렌더했지만, 지금은 `useDevicePermissions`가 브리지로 네이티브에 물어
 *    같은 토글을 되살린다. 값을 모르는 동안(브라우저 단독 모드·조회 실패)은 원본의
 *    `granted === null` 분기 그대로 트레일링을 비운다. `onPress`는 `Linking.openSettings()`
 *    대신 `postToNative({ type: "open-settings", atMs: Date.now() })`로 네이티브에 요청만
 *    보낸다. 브라우저 단독 모드에서는 브리지가 없어 아무 동작도 하지 않는다.
 * 2. 버전 정보: 원본은 `expo-constants`에서 직접 읽는다. 웹은 네이티브 셸이 없어 그 값을
 *    얻을 수 없으므로 네이티브 셸이 실어 보내는 쿼리 `appVersion`을 읽는다. 여기에 웹
 *    자체 버전(`__WEB_VERSION__`)을 합쳐 한 줄로 보여준다. 앱과 웹이 각자 배포되기 때문에
 *    둘 중 하나만으로는 사용자가 무엇을 쓰고 있는지 알 수 없다.
 */
export function SettingsPage() {
  const { t } = useTranslation("settings");
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const permissions = useDevicePermissions();
  const appLock = useAppLockSettings();
  const userId = useUserId();
  const timerBackgroundName = useTimerBackgroundName(userId);
  // 기록을 지원하지 않는 경계에서는 줄과 잔액 조회를 함께 뺀다.
  const pointsHistoryRow = isPointsEnabled() && appPointsGateway().capabilities.history;
  const points = usePointsBalance(pointsHistoryRow ? userId : null);
  // 보상이 국내 기프티콘이라 영어 화면에서는 상태를 묻지 않아 행이 생기지 않는다.
  const interview = useQuery({
    ...interviewStatusQuery(userId ?? 0),
    enabled: userId !== null && isKoreanLocale(),
  });
  // 다시 받기가 실패해도 쿼리는 예전 data를 들고 있다. 서버가 막 끈 행을 계속 보이지 않게 실패면 숨긴다.
  const interviewFormUrl =
    !interview.isError && interview.data?.settingsEnabled ? interview.data.settingsUrl : null;
  const interviewError = interview.error;
  useEffect(() => {
    if (interviewError !== null) {
      console.warn("[interview] failed to load status, hiding the apply row", interviewError);
    }
  }, [interviewError]);

  // 그룹 공부방을 여는 앱에서만 차단 목록 줄을 둔다.
  const showsBlockList = hasGroupRooms();

  // 프로필 저장 뒤 돌아왔을 때의 토스트다.
  // 표시는 한 번만 읽히므로 결과를 ref에 고정해, StrictMode가 이펙트를 두 번 돌려도 두 번째 읽기가 false로 덮지 않게 한다.
  // 프로필 화면은 탭 바를 숨겨서 돌아오는 순간 탭 바가 다시 올라오며 웹뷰 높이가 바뀐다.
  // 그동안 하단 토스트가 따라 움직이므로 탭 바가 다 올라온 뒤에 띄운다.
  const profileSavedRef = useRef<boolean | null>(null);
  profileSavedRef.current ??= consumeProfileSavedNotice();
  useEffect(() => {
    if (!profileSavedRef.current) {
      return;
    }
    const timer = setTimeout(() => {
      showToast(t("saved", { ns: "profile" }));
    }, PROFILE_SAVED_TOAST_DELAY_MS);
    return () => clearTimeout(timer);
  }, [t]);

  // 하위 화면 청크를 미리 받아 첫 진입 때 전환이 청크를 기다리지 않게 한다.
  useEffect(() => {
    prefetchSettingsSubPages();
    if (showsBlockList) {
      prefetchBlockListPage();
    }
  }, [showsBlockList]);

  const versionLabel = appVersionLabel(
    searchParams.get("appVersion"),
    __WEB_VERSION__,
    detectStorePlatform(navigator.userAgent, navigator.maxTouchPoints),
  );

  const handleCopyVersion = async () => {
    // clipboard 는 비보안 컨텍스트·구형 웹뷰에서 없거나 거부될 수 있다. copyText 가 그 경우
    // false 를 주므로 성공·실패를 갈라 안내한다.
    const copied = await copyText(versionLabel);
    showToast(copied ? t("version.copied") : t("version.copyFailed"));
  };

  return (
    <main
      data-testid="settings-page"
      // 홈·기록과 같은 규칙으로 상단 안전영역을 더한다.
      // 이 값이 빠져 있어 웹뷰에서 설정 제목만 상태 바 쪽으로 올라붙었다.
      // RN 원본의 `useSafeAreaInsets().top + 17`에 대응한다.
      // theme-soft-blue: 이 화면 서브트리에서만 V2 팔레트를 켠다. bg-soft-blue 가 배경 그라디언트.
      className="theme-soft-blue bg-soft-blue page-column min-h-dvh pb-(--tab-bar-reserve) pt-[calc(env(safe-area-inset-top)+17px)] text-foreground"
    >
      <div className="px-5">
        <h1 className="text-2xl leading-7.25 font-bold text-foreground">{t("title")}</h1>

        <SettingsSection className="mt-5.75" label={t("sections.profile")}>
          <SettingsRow
            label={t("rows.editProfile")}
            trailing={{ kind: "chevron" }}
            onPress={() => {
              trackSettingsRowPressed("profile");
              slideNavigate("forward", () =>
                navigate({ pathname: "/profile", search: location.search }),
              );
            }}
          />
          {pointsHistoryRow && !points.memberOnly && (
            <SettingsRow
              label={t("settings.history", { ns: "points-shop" })}
              trailing={
                points.balance === undefined
                  ? { kind: "chevron" }
                  : { kind: "valueChevron", value: formatPoints(points.balance) }
              }
              onPress={() => {
                trackSettingsRowPressed("points_history");
                slideNavigate("forward", () =>
                  navigate({ pathname: "/points/history", search: pointsSearch(location.search) }),
                );
              }}
            />
          )}
          {/* 복원 메시지를 모르는 예전 앱과 브라우저에서는 맡길 곳이 없어 줄을 그리지 않는다. */}
          {/* 서버가 포인트 조회를 회원 전용으로 거절한 사용자에게는 포인트 기록 줄과 함께 숨긴다. */}
          {isPointsEnabled() && appPointsGateway().capabilities.restore && !points.memberOnly && (
            <RestorePurchasesRow readable={points.balance !== undefined} />
          )}
        </SettingsSection>

        <SettingsSection className="mt-5" label={t("sections.service")}>
          <PermissionRow
            label={t("rows.cameraPermission")}
            tooltip={t("cameraPermission.tooltip")}
            tooltipLabel={t("cameraPermission.aria.tooltip")}
            granted={permissions.camera}
            rowLabel={cameraPermissionRowLabel}
          />
          {/* 마이크는 그룹 공부방에서만 쓰고, 값을 알려 주지 않는 앱과 브라우저에서는 열 수단이 없어 숨긴다. */}
          {hasGroupRooms() && permissions.microphone !== null && (
            <PermissionRow
              label={t("rows.micPermission")}
              tooltip={t("micPermission.tooltip")}
              tooltipLabel={t("micPermission.aria.tooltip")}
              granted={permissions.microphone}
              rowLabel={micPermissionRowLabel}
              permission="mic"
            />
          )}
          <SettingsRow
            label={t("rows.timerBackground")}
            trailing={{ kind: "valueChevron", value: timerBackgroundName }}
            onPress={() => {
              trackSettingsRowPressed("timer_background");
              slideNavigate("forward", () =>
                navigate({ pathname: "/timer-background-settings", search: location.search }),
              );
            }}
          />
          <SettingsRow
            label={t("rows.timelapse")}
            trailing={{ kind: "chevron" }}
            onPress={() => {
              trackSettingsRowPressed("timelapse");
              slideNavigate("forward", () =>
                navigate({ pathname: "/timelapse-settings", search: location.search }),
              );
            }}
          />
          {/* 스크린타임 모듈이 없는 앱과 브라우저에서는 잠글 수단이 없어 숨긴다. */}
          {hasAppLockCapability() && (
            <SettingsRow
              label={t("rows.appLock")}
              trailing={{
                kind: "valueChevron",
                value: formatAppLockRowValue(
                  appLock.enabled,
                  appLock.appCount,
                  appLock.categoryCount,
                ),
              }}
              onPress={() => {
                trackSettingsRowPressed("app_lock");
                slideNavigate("forward", () =>
                  navigate({ pathname: "/app-lock-settings", search: location.search }),
                );
              }}
            />
          )}
          {showsBlockList && (
            <SettingsRow
              label={t("rows.blockList")}
              trailing={{ kind: "chevron" }}
              onPress={() => {
                trackSettingsRowPressed("block_list");
                slideNavigate("forward", () =>
                  navigate({ pathname: "/blocks", search: location.search }),
                );
              }}
            />
          )}
        </SettingsSection>

        <SettingsSection className="mt-5" label={t("sections.support")}>
          {/*
            문의 폼은 앱 안에서 iframe으로 띄운다.
            외부 브라우저로 나가지 않으므로 앱 내 이동을 뜻하는 chevron을 쓴다.
            약관·방침과 달리 텍스트로 옮길 수 없다: 응답을 제출해야 하는 인터랙티브 폼이다.
          */}
          <SettingsRow
            label={t("rows.contact")}
            trailing={{ kind: "chevron" }}
            onPress={() => {
              // SPA `navigate()`가 아니라 문서 단위 이동인 `hardNavigate`를 써야 한다.
              // 배포 헤더 설정상 /contact만 COEP 없이 내려오는데, pushState는 문서를 새로 만들지 않아 설정 문서의 `require-corp`를 그대로 이어받고 구글 폼 iframe이 차단된다.
              // 쿼리는 통째로 이어받아 딥링크나 새로고침 뒤에도 신원(`userId`)이 사라지지 않게 한다.
              trackSettingsRowPressed("contact");
              hardNavigate(`/contact${location.search}`);
            }}
          />
          {interviewFormUrl !== null && (
            <SettingsRow
              label={t("rows.interview")}
              badge={t("rows.interviewBadge")}
              trailing={{ kind: "chevron" }}
              onPress={() => {
                trackSettingsRowPressed("interview");
                trackInterviewClicked({ source: "settings" });
                // 신청한 사람에게는 홈 카드·모달을 다시 띄우지 않도록 먼저 기록한다.
                updateInterviewState(afterApplied);
                openInterviewForm(interviewFormUrl, location.search);
              }}
            />
          )}
        </SettingsSection>

        <SettingsSection className="mt-6" label={t("sections.legal")}>
          {/*
            이용약관·개인정보처리방침은 앱 안에서 직접 보여준다.
            웹에도 같은 문서가 있지만 외부 브라우저로 내보내지 않는다.
            본문은 `features/settings/legalDocuments.ts`가 소유하고 이 화면은 라우트만 안다.
          */}
          <SettingsRow
            label={t("rows.terms")}
            trailing={{ kind: "chevron" }}
            onPress={() => {
              trackSettingsRowPressed("terms");
              slideNavigate("forward", () => navigate("/terms"));
            }}
          />
          <SettingsRow
            label={t("rows.privacy")}
            trailing={{ kind: "chevron" }}
            onPress={() => {
              trackSettingsRowPressed("privacy");
              slideNavigate("forward", () => navigate("/privacy"));
            }}
          />
          <SettingsRow
            label={t("rows.licenses")}
            trailing={{ kind: "chevron" }}
            onPress={() => {
              trackSettingsRowPressed("licenses");
              slideNavigate("forward", () => navigate("/licenses"));
            }}
          />
          <SettingsRow
            label={t("rows.version")}
            trailing={{ kind: "copy", value: versionLabel, onCopy: handleCopyVersion }}
          />
        </SettingsSection>

        <AccountSection />
        <BrowserDataSection />
      </div>
    </main>
  );
}

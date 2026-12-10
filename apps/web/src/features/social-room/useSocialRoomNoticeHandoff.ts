import { useEffect, useRef, useState } from "react";

import { showToast } from "@/lib/toast";

import { consumeSocialRoomNotice } from "./socialRoomNotice";
import type { SocialRoomNotice } from "./socialRoomNotice";

/**
 * 방이나 공부방에서 밀려나며 남긴 안내를 도착한 탭 화면에서 한 번 띄우기
 *
 * 안내는 1회성이라 소비 결과를 ref에 고정해 StrictMode가 effect를 두 번 돌려도 두 번째 소비가 null로 바뀌지 않는다.
 * 공부방은 같은 탭 웹뷰 안에서 그룹 홈으로 돌아와서 도착한 화면이 바로 소비한다.
 * 자리비움 안내만 확인 창으로 띄우고 나머지 안내는 토스트로 띄운다.
 */
export function useSocialRoomNoticeHandoff(): {
  graceMessage: string | null;
  dismissGrace: () => void;
} {
  const noticeRef = useRef<SocialRoomNotice | null | undefined>(undefined);
  if (noticeRef.current == null) {
    noticeRef.current = consumeSocialRoomNotice();
  }
  const [graceMessage, setGraceMessage] = useState<string | null>(null);
  useEffect(() => {
    const notice = noticeRef.current;
    if (notice == null) {
      return;
    }
    if (notice.kind === "grace-end") {
      setGraceMessage(notice.message);
    } else {
      showToast(notice.message);
    }
  }, []);
  return { graceMessage, dismissGrace: () => setGraceMessage(null) };
}

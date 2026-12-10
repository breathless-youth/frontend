/**
 * 세션 튜닝 파라미터 — 정책 상수를 하드코딩 대신 모아 두는 자리.
 */

export interface SessionTuningConfig {
  /**
   * 일시정지가 N분 유지되면 세션을 자동 종료하고 그때까지의 기록을 저장한다(S3-8).
   * 수동 일시정지와 화면 꺼짐·백그라운드가 **같은 규칙·같은 감시 로직**을 공유한다 —
   * 트리거별로 타이머를 2개 만들지 않는다.
   *
   * **확정값: 20분**(2026-07-26 리더 확정). `null` = 감시 비활성.
   */
  readonly autoEndPauseMinutes: number | null;
}

export const DEFAULT_SESSION_TUNING: SessionTuningConfig = {
  autoEndPauseMinutes: 20,
};

/**
 * 그룹 공부방의 일시정지 자동 종료
 *
 * 다른 멤버와 함께 쉬는 동안 잠깐 카메라를 끄는 일이 잦아서 싱글룸보다 길게 1시간을 둔다.
 * 휴식은 일시정지 감시에 들지 않아서 휴식 시간은 이 1시간에 세지 않는다.
 */
export const GROUP_ROOM_SESSION_TUNING: SessionTuningConfig = {
  autoEndPauseMinutes: 60,
};

/**
 * 감시 임계값(ms) — `usePauseAutoEnd`가 보는 **유일한** 값. `null`이면 감시하지 않는다.
 *
 * SCR-S3-7·S3-8 Interaction Contract가 `autoEndAfterPauseMs`라는 이름으로 요구한 값이다.
 * 설정 필드는 사람이 읽는 단위(분)로 두고 여기서 한 번만 ms로 환산한다 — 두 단위가 코드
 * 여기저기에 섞이면 60배 실수가 난다.
 */
export function autoEndAfterPauseMs(config: SessionTuningConfig): number | null {
  const minutes = config.autoEndPauseMinutes;
  if (minutes === null || !Number.isFinite(minutes) || minutes <= 0) {
    return null;
  }
  return minutes * 60_000;
}

/**
 * 자율 모드에서 앱 밖에 있어도 공부 시간으로 치는 상한
 *
 * 서버도 보고가 끊긴 자율 모드 기록을 이 시간 동안 확정하지 않는다.
 * 두 값이 어긋나면 이어서 공부할지 묻는 동안 서버가 먼저 기록을 확정한다.
 */
export const AWAY_LIMIT_MS = 2 * 60 * 60_000;

/**
 * PC 관리 모드에서 절전으로 보는 시계 공백
 *
 * 숨은 탭의 감지 tick 간격은 Chrome·Safari 모두 2초 안팎이라 이 값보다 길게 끊기면 덮개를 닫았거나 절전에 들어간 것이다.
 */
export const SLEEP_GAP_MS = 60_000;

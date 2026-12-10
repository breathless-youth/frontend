import { useSyncExternalStore } from "react";

let studying = false;
const listeners = new Set<() => void>();

/**
 * PC 홈에 공부 세션이 열려 있는지
 *
 * 세션은 홈 안에 있고 상단 바는 그 바깥이라, 홈을 떠나는 이동을 숨길 수 있게 이 탭 안에서만 알린다.
 */
export function setPcStudying(value: boolean): void {
  if (studying === value) return;
  studying = value;
  for (const notify of listeners) notify();
}

function subscribe(notify: () => void): () => void {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

export function usePcStudying(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => studying,
    () => false,
  );
}

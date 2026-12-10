import type { IceServer } from "@focusmakers/types";

import { joinGroupRoom, leaveGroupRoom } from "@/lib/groupRoomApi";

/**
 * 공부방 종류
 *
 * 종류는 그룹 공부방 하나뿐이지만 호출부와 테스트를 바꾸지 않으려고 `kind` 필드를 남긴다.
 */
export type LiveRoomKind = { kind: "group"; groupId: number };

export interface RoomSeat {
  roomId: number;
  graceRejoin: boolean;
  iceServers: IceServer[];
}

/**
 * 공부방 자리 다시 잡기
 *
 * 그룹 공부방은 방이 닫혔다 다시 열리면 방 번호가 바뀌어서 응답의 방 번호를 함께 돌려준다.
 */
export async function renewRoomSeat(room: LiveRoomKind): Promise<RoomSeat> {
  const response = await joinGroupRoom(room.groupId);
  return {
    roomId: response.roomId,
    graceRejoin: response.graceRejoin,
    iceServers: response.iceServers,
  };
}

export function leaveRoomSeat(room: LiveRoomKind): Promise<void> {
  return leaveGroupRoom(room.groupId);
}

/** 공부방을 나가면 돌아갈 그 그룹의 그룹 홈 */
export function liveRoomHomePath(room: LiveRoomKind): string {
  return `/social/groups/${room.groupId}`;
}

export function liveRoomResultPath(room: LiveRoomKind): string {
  return `/social/groups/${room.groupId}/room/result`;
}

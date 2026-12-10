# BY-1419 초대코드 방 삭제 설계

## 배경

그룹 공부방 명세는 숫자 4자리 초대코드 방을 없애고 비공개 그룹으로 합치기로 했고, 강제 업데이트 뒤 호출이 0이 되면 초대코드 방 API를 정리하기로 했다.
운영 Remote Config의 `min_supported_version`은 26.45.2이고 그룹 공부방을 처음 실은 앱은 26.45.1이다.
11월 9일부터 12월 9일까지 운영 서버 로그의 `/api/rooms` 호출은 11월 30일 방 만들기 1건뿐이었고 입장과 퇴장은 0건이었다.
남은 호출은 `groupRooms` 표시 없이 브라우저로 열린 예전 소셜 홈에서 나왔다.
웹이 먼저 입구를 없애야 백엔드가 API를 지울 수 있다(BY-1420).

## 진입 동작

| 들어오는 곳                                                           | 지금                                  | 바뀐 뒤                       |
| --------------------------------------------------------------------- | ------------------------------------- | ----------------------------- |
| `/social` (앱)                                                        | 그룹 탭                               | 그룹 탭                       |
| `/social` (브라우저)                                                  | 예전 소셜 홈                          | 그룹 탭                       |
| `/social/join?code=` 6자리·공개 (앱)                                  | 그룹 참여, 공개 그룹 소개             | 그대로                        |
| `/social/join?code=` (브라우저)                                       | 앱 열기 안내 또는 4자리 입력 폼       | 앱 열기 안내(`OpenInAppPage`) |
| `/social/join?code=1234`                                              | 앱은 `/social`, 브라우저는 4자리 안내 | 모르는 코드로 처리            |
| `/social/room/:roomId`, `/social/room/:roomId/result`, `/social/code` | 예전 방 화면                          | 라우트 삭제                   |

## 결정

| 번호 | 항목                                             | 결정                                                             | 이유                                                                                                                |
| ---- | ------------------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 1    | 브라우저 `/social`                               | 그룹 탭을 연다                                                   | BY-1197(브라우저 그룹 탭)의 라우팅이 같은 줄이라 버릴 안내 화면을 만들지 않는다. PC 셸의 그룹 탭도 `/social`로 간다 |
| 2    | 예전 방 주소                                     | 라우트를 지운다                                                  | 한 달 동안 입장이 0건이라 이 주소로 들어올 세션이 없다                                                              |
| 3    | 4자리 초대 링크                                  | 모르는 코드로 처리한다                                           | 4자리 방을 만들 곳이 사라지고 예전 링크를 누르는 경우는 드물다                                                      |
| 4    | 브라우저 초대 링크 안내                          | `InviteCodeJoinPage`를 안내 화면만 남겨 `OpenInAppPage`로 바꾼다 | 앱 열기·스토어 이동·자동 앱 열기 로직을 한 곳에 둔다                                                                |
| 5    | 브라우저 `/social` 문구                          | 필요 없음                                                        | 결정 1로 안내 화면을 두지 않는다                                                                                    |
| 6    | Meta 전환 `social_room_entered`, `invite_shared` | 지우고 대체하지 않는다                                           | 그룹 공부방 출시 뒤 사실상 0건이고, 그룹 입장은 `study_session_started`(`room_type: social`)로 이미 간다            |
| 7    | `LiveRoomPage` 테스트                            | 그리는 화면을 `GroupRoomPage`로 바꿔 살린다                      | 공용 공부방 본체의 검증을 줄이지 않는다                                                                             |

개발용 `?groupMockRoomCode` 연결은 BY-1420이 `/api/rooms`를 지우면 동작하지 않아 함께 지운다.

## 변경

### 통째로 삭제

- `routes/SocialHomePage.tsx`, `routes/SocialTabRoute.tsx`, `routes/InviteCodeSharePage.tsx`, `routes/LiveRoomPage.tsx`
- `lib/roomApi.ts`
- `features/social-room/`의 `InviteCodeInput.tsx`, `codeCell.ts`, `icons.tsx`, `joinError.ts`, `inviteCode.ts`
- `features/live-room/components/`의 `RoomTimeText.tsx`, `RoomSubjectPill.tsx`
- 위 파일의 테스트, `socialPages.test.tsx`, `liveRoomEntry.restore.test.tsx`

### 일부 삭제

- `App.tsx`: `/social`은 `GroupTabPage`를 바로 연다. `/social/code`, `/social/room/:roomId`, `/social/room/:roomId/result` 라우트를 지운다.
- `routes/InviteCodeJoinPage.tsx` → `routes/OpenInAppPage.tsx`: 4자리 입력 폼, 입장 요청, `goBack`, 입장 실패 계측을 지우고 안내 화면만 남긴다.
- `routes/InviteJoinRoute.tsx`: 표시가 없으면 `OpenInAppPage`를 열고, 4자리 분기를 지운다.
- `features/social-room/inviteParam.ts`: `room` 종류를 지운다.
- `features/social-room/shareInvite.ts`: `copyInviteCode`를 지운다.
- `features/live-room/roomKind.ts`: `LiveRoomKind`는 `{ kind: "group"; groupId }` 하나만 남긴다. `kind` 필드는 호출부와 테스트를 바꾸지 않도록 유지한다.
- `features/live-room/LiveRoomEntry.tsx`, `LiveRoomSession.tsx`, `components/RoomGrid.tsx`: 초대코드 방 분기를 지우고 그룹 쪽만 남긴다.
- `features/live-room/liveRoomEntryState.ts`: `LiveRoomLocationState`, `isLiveRoomState`를 지운다.
- `features/social-room/useSocialRoomNoticeHandoff.ts`: 초대코드 방만 싣던 `noticeHandoff` 분기를 지운다.
- `lib/nativeScreenReport.ts`, `lib/nativeTabBar.ts`, `lib/inAppNotification.ts`: `/social/room/`, `/social/code` 조건을 지운다.
- `routes/ResultPage.tsx`: 주석만 고친다.
- `lib/amplitude.ts`: `trackSocialRoomCreated`, `trackSocialRoomCreateFailed`, `trackSocialRoomJoinFailed`, `trackSocialRoomRejoinFailed`, `trackInviteShared`를 지운다.
- `lib/metaAppEvents.ts`: `trackMetaSocialRoomEntered`, `trackMetaInviteShared`를 지운다.
- `lib/groupRoomMock.ts`: `?groupMockRoomCode` 연결을 지운다.
- `packages/types`: `RoomCreateRequest`, `RoomCreateResponse`, `RoomJoinRequest`, `RoomJoinResponse`, `RoomJoinErrorCode`, `apiVersion`의 `roomCreate`·`roomJoin`·`roomLeave`를 지운다. `bridge.ts`는 주석만 고친다.
- i18n: social-room(ko, en, ja, zh-Hant)과 live-room `entry.backToSocial`에서 쓰지 않게 된 키를 지운다.
- 모바일 `lib/pushNotificationRouting.ts`: `"/social/code"` 매핑과 주석을 고친다. 다음 앱 빌드에 실린다.

### 유지

- `hasGroupRooms()`: 브라우저 초대 링크 안내, 플래너 시작 시트, 설정의 차단 목록·마이크 줄, 카테고리 칩이 계속 쓴다.
- 그룹 기능의 6자리 초대코드 파일(`features/group-room/model/inviteCode.ts` 등)
- 모바일 셸의 4자리 처리(`sessionInvite`, Install Referrer). 웹이 모르는 코드로 처리하므로 결과가 같고, 고치려면 앱 빌드가 필요하다.

## 테스트

- `routes/__tests__/LiveRoomPage.test.tsx`, `LiveRoomPage.audio.test.tsx`, `LiveRoomPage.identity.test.tsx`를 `features/live-room/__tests__/liveRoomSession*.test.tsx`로 옮긴다. 그리는 화면은 `GroupRoomPage`, 가짜 API는 `groupRoomApi`로 바꾸고 예전 방 전용 묶음(초대코드 공유, 과목, `?code` 복원)만 지운다.
- `liveRoomEntry.test.tsx`는 그룹 기준으로 다시 쓰고, `useRoomRejoin.test.ts`는 renew를 일반 가짜 함수로 바꾼다.
- 경로·계측·타입이 바뀐 곳의 테스트를 맞춘다.
- 새 테스트는 진입 동작 표를 확인하는 라우트 테스트만 둔다.

## 범위 밖

- BY-1197의 나머지: 브라우저의 로그인 게이트 확인, 플래너 시작 시트·설정·카테고리 칩 판정
- 모바일 셸의 4자리 처리, 그룹 쪽 Meta 전환, `GroupRoomPage.test.tsx`와의 테스트 겹침 정리
- 백엔드 초대코드 방 API 삭제(BY-1420, 이 작업을 배포한 뒤)

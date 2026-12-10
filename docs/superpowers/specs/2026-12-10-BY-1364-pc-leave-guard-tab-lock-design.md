# BY-1364 PC 떠나기 방지·탭 중복 잠금 설계

상위 스토리는 BY-1193이고, PC 첫 출시에 꼭 들어가야 하는 작업이다. 실제로 겪은 사례는 없고 예방 목적이다. 수동 확인으로 완료를 판단하고 계측은 넣지 않는다.

## 범위

- PC 브라우저 세션(`usePcShell()`이 참일 때)에만 적용한다. PC 세션은 앱 웹뷰에서 열리지 않으므로 웹뷰 여부를 따로 검사하지 않는다.
- 다른 기기·다른 브라우저에서 겹친 공부는 막지 않는다.

## 결정

| #   | 항목                              | 결정                                                                                                        | 근거                                                                                                                 |
| --- | --------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| D1  | 떠나기 방지를 켜는 구간           | `studying`과 `submitting`일 때                                                                              | 카운트다운 중에는 쌓인 기록이 없다                                                                                   |
| D2  | 뒤로 가기                         | 기존 `useBackDismiss`로 같은 주소 항목을 쌓고, 뒤로 가기가 오면 기존 종료 확인 창을 연다                    | `BrowserRouter`라 `useBlocker`를 쓸 수 없다                                                                          |
| D3  | 상단 바 `홈` 탭                   | 막지 않는다                                                                                                 | 탭이 홈 하나뿐이고 눌러도 같은 화면이다                                                                              |
| D4  | 프로필 메뉴 `내 정보`·`로그아웃`  | 세션이 열려 있는 동안 숨기지 않고 비활성으로 둔다                                                           | 홈을 떠나거나 계정이 바뀌면 공부가 끝난다. 숨기면 메뉴 모양이 바뀌고 구분선만 남아, 사용자 확인 뒤 비활성으로 바꿨다 |
| D5  | 나중에 들어올 탭                  | 같은 공부 중 신호로 흐리게 비활성(`aria-disabled`) 처리한다                                                 | 상단 바는 배치가 흔들리면 안 된다. 이번에는 코드 없이 규칙만 남긴다                                                  |
| D6  | `pagehide` 보고                   | 숨김 때 보고했어도 `pagehide`에서 keepalive 보고를 한 번 더 보낸다                                          | 숨긴 채 닫으면 마지막 기록이 최대 30초 늦었다                                                                        |
| D7  | 탭 잠금 시점                      | `공부 시작`을 누를 때부터 세션이 닫힐 때(`request === null`)까지 잡는다. 새로고침 뒤 이어 갈 때 다시 잡는다 | `usePcSession`이 세션 요청을 쥐고 있다                                                                               |
| D8  | 다른 탭 안내                      | 누르는 순간 잠금을 시도하고, 실패하면 토스트 `다른 탭에서 공부 중이에요`를 띄운다                           | 탭 사이 상태를 계속 맞추는 코드가 필요 없다                                                                          |
| D9  | `navigator.locks`가 없는 브라우저 | 잠금 없이 시작을 허용한다                                                                                   | `browserTokenSource`의 대체 경로와 같은 판단이다                                                                     |

## 구성

### 떠나기 방지 (`PcStudySession`)

- `studying || submitting`이면 `beforeunload` 리스너를 걸고 `preventDefault()`를 부른다. 문구는 브라우저 기본값을 쓴다.
- 새로고침을 확인하면 기존 규칙대로 그 탭의 공부를 이어 간다.
- 뒤로 가기는 두 줄로 처리한다.

```tsx
useBackDismiss(studying && !exitOpen, requestExit);
useBackDismiss(studying && exitOpen, cancelExit);
```

- 첫 줄은 뒤로 가기가 오면 종료 확인 창을 연다. 창이 열리면 무장이 풀리고 둘째 줄이 그 창을 뒤로 가기로 닫는다. 창을 닫으면 첫 줄이 다시 항목을 쌓는다.

### pagehide 보고 (`useStudyRoomSession`)

- `keepMeasuringWhenHidden`이 참이고 `studying`이면 `window`의 `pagehide`에 리스너를 하나 더 걸어 `requestSnapshotRef.current?.({ keepalive: true })`를 부른다.
- 모바일과 같이 쓰는 `systemPauseSource`는 바꾸지 않는다. 모바일 관리 모드의 일시정지 흐름에 영향을 주지 않기 위해서다.
- 숨김과 닫기가 이어지면 keepalive 보고가 두 번 나간다. 같은 진행 기록을 덮어쓰는 `PUT`이라 문제가 없고, 두 번째 보고가 가장 최근 값을 싣는다.

### 공부 중 신호 (`desktop/session/pcStudyingStore.ts`)

- `measureMode.ts`처럼 `useSyncExternalStore`를 쓰는 모듈 저장소다. 탭 안에서만 쓰므로 storage 이벤트는 듣지 않는다.
- `usePcSession`이 `request !== null`인 동안 켜고, 닫히거나 언마운트되면 끈다.
- `PcProfileMenu`는 신호가 켜져 있으면 `내 정보`와 `로그아웃` 항목을 비활성으로 그린다.

### 탭 잠금 (`desktop/session/studyTabLock.ts`)

```ts
export async function tryAcquireStudyLock(locks = navigator.locks): Promise<(() => void) | null>;
```

- `locks.request(name, { ifAvailable: true }, cb)`로 잡는다. `cb`가 `null`을 받으면 `null`을 돌려준다. 잡았으면 `cb`가 풀기 전까지 끝나지 않는 Promise를 돌려주고, 호출한 쪽에는 그 Promise를 끝내는 `release`를 준다.
- `locks`가 없으면 아무것도 하지 않는 `release`를 돌려준다.
- `usePcSession.start()`는 두 번 눌림 가드 다음에 잠금을 시도한다. 실패하면 토스트를 띄우고 카메라를 열지 않는다.
- `release`는 ref에 두고 `request`가 `null`이 되거나 훅이 언마운트될 때 부른다. 탭이 닫히면 브라우저가 풀어 준다.
- 새로고침 뒤 이어 가기(`resume: true`)로 시작한 경우에도 마운트할 때 잠금을 시도한다. 실패하면 요청을 닫고 같은 토스트를 띄운다. 남은 서버 기록은 다음 시작 때 기존 `closeStaleSession`이 마감한다.

### 문구

- `desktop.json` 4개 언어에 `session.otherTab`을 추가한다. 한국어는 `다른 탭에서 공부 중이에요`다.

## 테스트

- `studyTabLock`: 잡기 성공, 이미 잡혀 있을 때 `null`, 풀면 다시 잡힘, `locks`가 없을 때 성공.
- `usePcSession`: 잠금 실패 시 토스트와 시작 안 함, 세션이 닫히면 잠금 풀림, 이어 가기에서 잠금 실패 시 요청 닫힘, 공부 중 신호 켜고 끔.
- `PcStudySession`: 공부 중 `beforeunload` 취소, 카운트다운 중에는 걸지 않음, 뒤로 가기에 종료 확인 창이 열림, 확인 창에서 뒤로 가기는 창만 닫음.
- `useStudyRoomSession`: 숨김 보고 뒤 `pagehide`에 keepalive 보고가 한 번 더 나감.
- `PcShell`·`PcProfileMenu`: 공부 중이면 `내 정보`·`로그아웃`이 비활성이고, 끝나면 다시 활성.
- jsdom에는 `navigator.locks`가 없어서 주입한 가짜로 시험한다.

## Figma

- 프로필 메뉴의 공부 중 비활성 상태 프레임을 라이트·다크로 추가한다.
- 토스트 `다른 탭에서 공부 중이에요` 프레임을 라이트·다크로 하나씩 추가한다.

## 위키

- BY-1193 명세 정책 표에 두 줄을 더한다. 공부 중에는 홈을 떠나는 이동을 막는다는 규칙(D4·D5)과 같은 브라우저 탭 중복 잠금(D7·D8)이다.

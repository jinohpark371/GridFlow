# GA4 단계별 이벤트 설계

## 목적

배포된 GridFlow에서 사용자가 **어느 단계까지 가는지**, **추천 결과를 받아들이는지**를 GA4 숫자로 본다.
모델(테마 적합도·순서 추천)이 실제로 쓸모 있는지 재는 첫 지표이자, 이후 "사용자 수정 기록으로 재학습"을 할지 판단하는 근거로 쓴다.

## 목표 / 비목표

- 목표
  - 단계별 이탈률: 새 게시물 시작 → 테마 선택 → 분석 시작 → 분석 성공 → 그리드에 추가
  - 결과 화면에서 "그리드에 추가" vs "다시 고르기"·"테마 바꾸기" 비율
  - 분석 결과의 남은 장수·빼기 추천 장수·분석 못 한 장수, 실패 종류
- 비목표
  - **빼기 추천 수락률**: 지금 화면에는 빼기 추천을 거절하는 동작(액션)이 없어 잴 수 없음. "그래도 넣기" 버튼은 데이터가 쌓인 뒤 별도 작업
  - 사용자별 추적, 로그인, 서버 저장
- 하면 안 되는 것
  - 사진·파일 이름·개별 점수를 GA4로 보내기 (테마 이름과 장수 같은 숫자만)
  - 휴대폰 뒤로가기를 "다시 고르기"로 세기

## 접근 방법

| 방법 | 내용 | 판단 |
|---|---|---|
| 1. 핸들러마다 `sendGAEvent` 직접 호출 | 가장 단순 | 기록 코드가 흩어지고 테스트 어려움 |
| **2. `lib/analytics.ts`의 순수 함수 `eventFor`가 이벤트를 정하고, `GridFlowApp.tsx`가 보냄** | 규칙표 한 곳 + 전송 한 곳 | **선택** — 순수 함수라 단위 테스트 가능, `lib/`=로직·`components/`=화면 규칙과 맞음, 이후 이벤트 추가가 한 줄 |
| 3. `state.step` 변화를 `useEffect`로 감지 | 코드 최소 | 버튼 이동과 뒤로가기를 구분 못 함 |

## 설계

### `Frontend/lib/analytics.ts` (신규)

```ts
export interface AnalyticsEvent {
  name: string;
  params: Record<string, string | number>;
}

/** 이 액션이 일어날 때 남길 이벤트. state는 dispatch 전 상태. 기록하지 않으면 null */
export function eventFor(state: AppState, action: Action): AnalyticsEvent | null;
```

| 액션 | 조건 | 이벤트 이름 | params |
|---|---|---|---|
| `START_NEW` | | `start_post` | 없음 |
| `SELECT_THEME` | | `select_theme` | `theme` |
| `ANALYZE_START` | 초안이 1장 이상 (reducer가 무시하는 경우 제외) | `analyze_start` | `theme`, `photo_count` |
| `ANALYZE_SUCCESS` | | `analyze_success` | `theme`, `photo_count`, `kept_count`, `removed_count`, `skipped_count` |
| `ANALYZE_FAILURE` | | `analyze_failure` | `theme`, `error_kind` (`network`/`timeout`/`bad_request`/`server` 등 `ApiErrorKind`) |
| `ADD_POST` | 결과 화면이고 남은 사진이 1장 이상 (reducer가 무시하는 경우 제외) | `add_to_grid` | `theme`, `photo_count`(게시물 장수) |
| `NAVIGATE` | 결과 화면 → `pick` | `result_repick` | `theme` |
| `NAVIGATE` | 결과 화면 → `theme` | `result_change_theme` | `theme` |
| 그 외 | | `null` | |

- `theme`은 `ThemeId`(`mono`/`vivid`/`golden`). `themeId`가 없으면 params에서 뺀다
- 장수는 `selectResultView`/`action.result` 기준

### `Frontend/components/GridFlowApp.tsx`

```ts
const send = (action: Action) => {
  const event = eventFor(state, action);   // dispatch 전에 읽어야 "어느 화면에서 눌렀나"가 정확함
  dispatch(action);
  if (event) sendGAEvent("event", event.name, event.params);
};
```

- 버튼에서 부르던 `dispatch`를 `send`로 바꾼다
- **휴대폰 뒤로가기(`popstate`) 처리는 `dispatch` 그대로** — 뒤로가기가 `result_repick`으로 섞이지 않게
- `runAnalyze`의 `ANALYZE_SUCCESS`/`FAILURE`는 `await` 뒤에 불려 클로저의 `state`가 분석 시작 전 값이지만, 필요한 `theme`·`photo_count`는 그 사이 바뀌지 않으므로 그대로 써도 됨. 뒤로가기로 취소된 요청은 지금처럼 `return`해 기록하지 않음
- `sendGAEvent`는 이미 설치한 `@next/third-parties/google`의 함수 (새 패키지 없음)

### GA4에서 보는 법

탐색 → 유입경로 탐색에 `start_post → select_theme → analyze_start → analyze_success → add_to_grid`를 넣는다.
`removed_count` 등 숫자 params를 보고서에서 쓰려면 GA4 관리 → 맞춤 정의에서 맞춤 측정항목으로 등록해야 한다 (사용자가 GA4 화면에서 직접).

## 테스트

- `Frontend/lib/analytics.test.ts`: 위 표의 각 행과 `null`이 나오는 경우(사진 추가, 결과 화면이 아닌 곳의 `NAVIGATE`, 0장일 때 `ANALYZE_START`)
- 기존 `npm test`·`typecheck`·`lint`·`build`·`e2e` 통과
- 배포 후 GA4 실시간 보고서 → 이벤트 수에서 이벤트가 들어오는지 확인 (사용자)

## 빌더에게 맡기는 것

- `AnalyticsEvent` 타입 세부, 테스트용 상태를 만드는 헬퍼
- `Frontend/CLAUDE.md` 구조 설명에 `lib/analytics.ts` 한 줄 추가

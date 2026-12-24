# GA4 단계별 이벤트 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 사용자의 단계 이동과 결과 화면 선택을 GA4 이벤트 8종으로 기록한다.

**Architecture:** `Frontend/lib/analytics.ts`의 순수 함수 `eventFor(state, action)`가 "이 액션이면 어떤 이벤트"를 정하고, `Frontend/components/GridFlowApp.tsx`의 `send(action)`가 `dispatch` 뒤 `sendGAEvent`로 보낸다. 휴대폰 뒤로가기(`popstate`)는 `dispatch`를 그대로 써서 기록하지 않는다.

**Tech Stack:** Next.js 16.4.6(App Router, 정적 내보내기), TypeScript, Vitest, Playwright, `@next/third-parties@16.4.6`(`sendGAEvent`)

**Spec:** `docs/superpowers/specs/2026-12-24-ga4-step-events-design.md`

## Global Constraints

- 새 패키지 설치 없음. `sendGAEvent`는 `@next/third-parties/google`에서 가져온다
- `lib/`은 순수 로직(GA 호출 금지), GA 전송은 `components/GridFlowApp.tsx`에서만
- 사진·파일 이름(`0.jpg` 등)·개별 점수는 params에 넣지 않는다. 허용 params: `theme`, `photo_count`, `kept_count`, `removed_count`, `skipped_count`, `error_kind`
- 이벤트 이름은 정확히: `start_post`, `select_theme`, `analyze_start`, `analyze_success`, `analyze_failure`, `add_to_grid`, `result_repick`, `result_change_theme`
- 브랜치 `feature/ga4-단계별-이벤트/36`, 커밋 메시지 한글, 끝에 `(#36)`, Co-Authored-By 줄 없음
- 명령은 `Frontend/`에서 실행

## Review Focus

1. e2e(Playwright)가 실제 GA4로 이벤트를 보내 통계를 오염시킴 → 테스트에서는 `googletagmanager.com`·`google-analytics.com` 요청을 막아야 함 (Task 2 Step 1)
2. 휴대폰 뒤로가기로 결과 → 사진 고르기에 가면 `result_repick`이 기록되면 안 됨 (Task 2 Step 1)
3. reducer가 무시하는 액션(초안 0장의 `ANALYZE_START`, 남은 사진 0장의 `ADD_POST`)은 기록하면 안 됨 (Task 1 Step 1)
4. 결과 화면이 아닌 곳의 `NAVIGATE`(예: 분석 실패 화면의 "사진 다시 고르기")는 `null` (Task 1 Step 1)
5. `themeId`가 `null`인 상태에서 params에 `theme: null`이 들어가면 안 됨 — 키 자체를 뺀다 (Task 1 Step 1)

---

### Task 1: `eventFor` 규칙표

**Files:**
- Create: `Frontend/lib/analytics.ts`
- Test: `Frontend/lib/analytics.test.ts`

**Interfaces:**
- Consumes: `AppState`, `Action`, `reducer`, `initialState`, `selectResultView` (`@/lib/state`), `ArrangeError`, `ArrangeResult` (`@/lib/api`)
- Produces:
  ```ts
  export interface AnalyticsEvent { name: string; params: Record<string, string | number> }
  export function eventFor(state: AppState, action: Action): AnalyticsEvent | null
  ```

- [ ] **Step 1: 실패하는 테스트 작성** — `state.test.ts`의 `photos`·`run`·`stateAtResult` 헬퍼 방식을 그대로 쓴다 (결과: `order` 2장, `removed` 1장, `skipped` 0장, 테마 `golden`, 초안 3장)

```ts
describe("eventFor", () => {
  it("새 게시물 시작", () => expect(eventFor(initialState, { type: "START_NEW" })).toEqual({ name: "start_post", params: {} }));
  it("테마 선택", () => /* SELECT_THEME vivid */ ({ name: "select_theme", params: { theme: "vivid" } }));
  it("분석 시작은 테마와 장수", () => /* pick 단계, golden, 3장 */ ({ name: "analyze_start", params: { theme: "golden", photo_count: 3 } }));
  it("초안 0장의 분석 시작은 기록 안 함", () => /* draft 0장 */ null);
  it("분석 성공은 남은·빼기 추천·분석 못 한 장수", () =>
    ({ name: "analyze_success", params: { theme: "golden", photo_count: 3, kept_count: 2, removed_count: 1, skipped_count: 0 } }));
  it("분석 실패는 에러 종류", () => /* ArrangeError("timeout", …) */ ({ name: "analyze_failure", params: { theme: "golden", error_kind: "timeout" } }));
  it("그리드에 추가는 게시물 장수", () => /* stateAtResult */ ({ name: "add_to_grid", params: { theme: "golden", photo_count: 2 } }));
  it("남은 사진 0장이면 그리드에 추가 기록 안 함", () => /* result.order = [] */ null);
  it("결과 화면 → 사진 고르기", () => ({ name: "result_repick", params: { theme: "golden" } }));
  it("결과 화면 → 테마", () => ({ name: "result_change_theme", params: { theme: "golden" } }));
  it("결과 화면이 아닌 곳의 NAVIGATE는 기록 안 함", () => /* analyzing → pick */ null);
  it("themeId가 없으면 theme 키를 넣지 않는다", () => /* home 상태에서 ANALYZE_FAILURE */ expect(event.params).not.toHaveProperty("theme"));
  it("사진 추가·삭제·게시물 열기는 기록 안 함", () => /* ADD_PHOTOS, REMOVE_PHOTO, OPEN_POST */ null);
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run lib/analytics.test.ts`
Expected: FAIL — `Failed to resolve import "./analytics"`

- [ ] **Step 3: `eventFor(state, action)` 구현** — `action.type`으로 `switch`. 무시 조건은 reducer와 같은 기준을 쓴다: `ANALYZE_START`는 `state.draft.length === 0`이면 `null`, `ADD_POST`는 `state.step !== "result"`이거나 `selectResultView(state).ordered.length === 0`이면 `null`. `theme`은 `state.themeId`가 있을 때만 넣는 작은 헬퍼로 처리

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run lib/analytics.test.ts`
Expected: PASS 13개

- [ ] **Step 5: 커밋**

```bash
git add Frontend/lib/analytics.ts Frontend/lib/analytics.test.ts
git commit -m "feat(frontend): 액션별 GA4 이벤트를 정하는 eventFor 추가 (#36)"
```

---

### Task 2: `GridFlowApp`에서 전송 + e2e 확인

**Files:**
- Modify: `Frontend/components/GridFlowApp.tsx` (버튼 쪽 `dispatch` 호출: 54, 73, 83, 91, 99, 102, 111, 117, 132, 137, 150, 157, 158, 161행)
- Modify: `Frontend/e2e/flow.spec.ts`
- Modify: `Frontend/CLAUDE.md` (구조 절)

**Interfaces:**
- Consumes: `eventFor`, `AnalyticsEvent` (Task 1), `sendGAEvent` (`@next/third-parties/google`), `Action` (`@/lib/state`)
- Produces: 없음 (화면 동작 변화 없음)

- [ ] **Step 1: 실패하는 e2e 작성** (`e2e/flow.spec.ts`)
  - 모든 테스트 앞에 `test.beforeEach`로 `**/googletagmanager.com/**`, `**/google-analytics.com/**` 요청을 `route.abort()` — 실제 GA4로 보내지 않게
  - 헬퍼 `gaEvents(page)`: `page.evaluate(() => (window.dataLayer ?? []).map((a) => Array.from(a)).filter((a) => a[0] === "event").map((a) => a[1]))` — 이벤트 이름 배열
  - 새 테스트 `"단계마다 GA4 이벤트를 남기고 뒤로가기는 기록하지 않는다"`: 기존 `okResponse`로 시작 → 테마 → 사진 → 분석 → 결과 → 휴대폰 뒤로가기(`page.goBack()`) → 다시 분석 → 결과에서 "그리드에 추가"
    ```ts
    expect(await gaEvents(page)).toEqual([
      "start_post", "select_theme", "analyze_start", "analyze_success",
      "analyze_start", "analyze_success", "add_to_grid",
    ]); // result_repick 없음
    ```
  - 같은 테스트 안에서 `add_to_grid`의 params가 `{ theme: …, photo_count: … }`이고 `0.jpg` 같은 파일 이름이 dataLayer 어디에도 없음을 확인

- [ ] **Step 2: 실패 확인**

Run: `npm run e2e -- -g "GA4"`
Expected: FAIL — 이벤트 배열이 `[]` (아직 보내지 않음)

- [ ] **Step 3: `send(action: Action): void` 추가하고 버튼 쪽 `dispatch`를 교체**
  - `send`는 `eventFor(state, action)`을 **dispatch 전에** 계산 → `dispatch(action)` → 결과가 있으면 `sendGAEvent("event", event.name, event.params)`
  - `onPopState` 안의 `dispatch({ type: "NAVIGATE", … })`(42행)는 그대로 둔다
  - `runAnalyze`의 `ANALYZE_SUCCESS`/`ANALYZE_FAILURE`도 `send`로 (클로저의 `state`는 분석 시작 시점 값 — 설계 문서대로 그대로 사용)

- [ ] **Step 4: 통과 확인**

Run: `npm run e2e`
Expected: 기존 5개 + 새 1개 = 6 passed

- [ ] **Step 5: 전체 검사**

Run: `npm run typecheck && npm run lint && npm test -- --run && npm run build`
Expected: 모두 통과, `npm test`에 `@next/third-parties: GA has not been initialized` 경고가 나오지 않음 (단위 테스트는 `GridFlowApp`을 그리지 않음)

- [ ] **Step 6: `Frontend/CLAUDE.md` 구조 절에 한 줄 추가**
  - `lib/analytics.ts`: 액션 → GA4 이벤트 규칙(순수 함수). 전송은 `GridFlowApp.tsx`의 `send`만, 뒤로가기는 기록 안 함

- [ ] **Step 7: 커밋**

```bash
git add Frontend/components/GridFlowApp.tsx Frontend/e2e/flow.spec.ts Frontend/CLAUDE.md
git commit -m "feat(frontend): 버튼 동작마다 GA4 단계 이벤트 전송 (#36)"
```

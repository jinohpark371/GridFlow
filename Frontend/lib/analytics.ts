import { selectResultView, type Action, type AppState } from "./state";

/** GA4로 보낼 이벤트 — 사진·파일 이름·점수는 넣지 않고 테마와 장수 같은 숫자만 */
export interface AnalyticsEvent {
  name: string;
  params: Record<string, string | number>;
}

/** themeId가 없으면 키 자체를 빼서 GA4에 "null" 값이 쌓이지 않게 */
function themeParam(state: AppState): Record<string, string> {
  return state.themeId ? { theme: state.themeId } : {};
}

/**
 * 이 액션이 일어날 때 남길 이벤트. state는 dispatch 전 상태라 "어느 화면에서 눌렀나"를 알 수 있다.
 * reducer가 무시하는 액션은 기록하지 않는다. 기록할 게 없으면 null
 */
export function eventFor(state: AppState, action: Action): AnalyticsEvent | null {
  switch (action.type) {
    case "START_NEW":
      return { name: "start_post", params: {} };
    case "SELECT_THEME":
      return { name: "select_theme", params: { theme: action.themeId } };
    case "ANALYZE_START":
      if (state.draft.length === 0) return null;
      return { name: "analyze_start", params: { ...themeParam(state), photo_count: state.draft.length } };
    case "ANALYZE_SUCCESS":
      return {
        name: "analyze_success",
        params: {
          ...themeParam(state),
          photo_count: state.draft.length,
          kept_count: action.result.order.length,
          removed_count: action.result.removed.length,
          skipped_count: action.result.skipped.length,
        },
      };
    case "ANALYZE_FAILURE":
      return { name: "analyze_failure", params: { ...themeParam(state), error_kind: action.error.kind } };
    case "ADD_POST": {
      if (state.step !== "result" || !state.themeId) return null;
      const { ordered } = selectResultView(state);
      if (ordered.length === 0) return null;
      return { name: "add_to_grid", params: { ...themeParam(state), photo_count: ordered.length } };
    }
    case "NAVIGATE":
      if (state.step !== "result") return null;
      if (action.step === "pick") return { name: "result_repick", params: themeParam(state) };
      if (action.step === "theme") return { name: "result_change_theme", params: themeParam(state) };
      return null;
    default:
      return null;
  }
}

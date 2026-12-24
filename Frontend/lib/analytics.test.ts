import { describe, expect, it } from "vitest";
import { eventFor } from "./analytics";
import { ArrangeError, type ArrangeResult } from "./api";
import { initialState, reducer, type Action, type AppState } from "./state";

function photos(count: number) {
  return Array.from({ length: count }, (_, i) => ({ blob: new Blob([String(i)]), url: `blob:${i}` }));
}

function run(actions: Action[], from: AppState = initialState): AppState {
  return actions.reduce(reducer, from);
}

const result: ArrangeResult = {
  order: ["2.jpg", "0.jpg"],
  removed: [{ id: "1.jpg", score: 0.2 }],
  skipped: [],
};

function stateAtPick(count = 3): AppState {
  return run([{ type: "START_NEW" }, { type: "SELECT_THEME", themeId: "golden" }, { type: "ADD_PHOTOS", photos: photos(count) }]);
}

function stateAtAnalyzing(): AppState {
  return run([{ type: "ANALYZE_START" }], stateAtPick());
}

function stateAtResult(arranged: ArrangeResult = result): AppState {
  return run([{ type: "ANALYZE_SUCCESS", result: arranged }], stateAtAnalyzing());
}

describe("eventFor", () => {
  it("새 게시물 시작", () => {
    expect(eventFor(initialState, { type: "START_NEW" })).toEqual({ name: "start_post", params: {} });
  });

  it("테마 선택", () => {
    const state = run([{ type: "START_NEW" }]);

    expect(eventFor(state, { type: "SELECT_THEME", themeId: "vivid" })).toEqual({ name: "select_theme", params: { theme: "vivid" } });
  });

  it("분석 시작은 테마와 장수", () => {
    expect(eventFor(stateAtPick(), { type: "ANALYZE_START" })).toEqual({
      name: "analyze_start",
      params: { theme: "golden", photo_count: 3 },
    });
  });

  it("초안 0장의 분석 시작은 기록 안 함", () => {
    expect(eventFor(stateAtPick(0), { type: "ANALYZE_START" })).toBeNull();
  });

  it("분석 성공은 남은·빼기 추천·분석 못 한 장수", () => {
    expect(eventFor(stateAtAnalyzing(), { type: "ANALYZE_SUCCESS", result })).toEqual({
      name: "analyze_success",
      params: { theme: "golden", photo_count: 3, kept_count: 2, removed_count: 1, skipped_count: 0 },
    });
  });

  it("분석 실패는 에러 종류", () => {
    const error = new ArrangeError("timeout", "시간 초과");

    expect(eventFor(stateAtAnalyzing(), { type: "ANALYZE_FAILURE", error })).toEqual({
      name: "analyze_failure",
      params: { theme: "golden", error_kind: "timeout" },
    });
  });

  it("그리드에 추가는 게시물 장수", () => {
    expect(eventFor(stateAtResult(), { type: "ADD_POST" })).toEqual({ name: "add_to_grid", params: { theme: "golden", photo_count: 2 } });
  });

  it("남은 사진 0장이면 그리드에 추가 기록 안 함", () => {
    const allRemoved = stateAtResult({ order: [], removed: [{ id: "0.jpg", score: 0.1 }], skipped: [] });

    expect(eventFor(allRemoved, { type: "ADD_POST" })).toBeNull();
  });

  it("테마가 없으면 그리드에 추가 기록 안 함 (reducer와 같은 기준)", () => {
    expect(eventFor({ ...stateAtResult(), themeId: null }, { type: "ADD_POST" })).toBeNull();
  });

  it("결과 화면 → 사진 고르기", () => {
    expect(eventFor(stateAtResult(), { type: "NAVIGATE", step: "pick" })).toEqual({ name: "result_repick", params: { theme: "golden" } });
  });

  it("결과 화면 → 테마", () => {
    expect(eventFor(stateAtResult(), { type: "NAVIGATE", step: "theme" })).toEqual({
      name: "result_change_theme",
      params: { theme: "golden" },
    });
  });

  it("결과 화면이 아닌 곳의 NAVIGATE는 기록 안 함", () => {
    expect(eventFor(stateAtAnalyzing(), { type: "NAVIGATE", step: "pick" })).toBeNull();
  });

  it("themeId가 없으면 theme 키를 넣지 않는다", () => {
    const event = eventFor(initialState, { type: "ANALYZE_FAILURE", error: new ArrangeError("network", "연결 실패") });

    expect(event?.params).not.toHaveProperty("theme");
    expect(event?.params).toEqual({ error_kind: "network" });
  });

  it("사진 추가·삭제·게시물 열기는 기록 안 함", () => {
    const state = stateAtPick();

    expect(eventFor(state, { type: "ADD_PHOTOS", photos: photos(1) })).toBeNull();
    expect(eventFor(state, { type: "REMOVE_PHOTO", id: "0.jpg" })).toBeNull();
    expect(eventFor(state, { type: "OPEN_POST", postId: "post-0" })).toBeNull();
  });
});

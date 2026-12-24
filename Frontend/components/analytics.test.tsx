import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ArrangeResult } from "@/lib/api";
import { GridFlowApp } from "./GridFlowApp";

const gaMock = vi.hoisted(() => ({ sendGAEvent: vi.fn() }));
vi.mock("@next/third-parties/google", () => gaMock);

// 분석 응답을 테스트가 원하는 때에 돌려주려고 arrange를 바꿔 둔다 (signal을 무시 = 응답 본문을 받는 중에 취소된 상황)
const arrangeMock = vi.hoisted(() => ({ resolve: null as ((r: ArrangeResult) => void) | null }));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    arrange: () =>
      new Promise<ArrangeResult>((resolve) => {
        arrangeMock.resolve = resolve;
      }),
  };
});
vi.mock("@/lib/resize", () => ({ resizeImage: async (file: Blob) => file }));
vi.mock("@/lib/introSeen", () => ({ hasSeenIntro: () => true, markIntroSeen: () => {}, subscribeIntroSeen: () => () => {} }));

const eventNames = () => gaMock.sendGAEvent.mock.calls.map((args) => args[1]);

describe("GridFlowApp GA4 이벤트", () => {
  beforeEach(() => {
    gaMock.sendGAEvent.mockClear();
    URL.createObjectURL = vi.fn(() => "blob:test");
    URL.revokeObjectURL = vi.fn();
  });

  it("분석 중 뒤로가기로 취소한 뒤 늦게 온 응답은 analyze_success로 기록하지 않는다", async () => {
    const { container } = render(<GridFlowApp />);
    await userEvent.click(screen.getByRole("button", { name: "+ 새 게시물" }));
    await userEvent.click(screen.getByRole("button", { name: /골든아워/ }));
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await userEvent.upload(input, [new File(["a"], "a.jpg", { type: "image/jpeg" })]);
    await userEvent.click(screen.getByRole("button", { name: "분석하기" }));

    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate")); // 휴대폰 뒤로가기
    });
    await act(async () => {
      arrangeMock.resolve?.({ order: ["0.jpg"], removed: [], skipped: [] });
    });

    expect(screen.getByRole("button", { name: "분석하기" })).toBeInTheDocument(); // 화면은 사진 고르기
    expect(eventNames()).toEqual(["start_post", "select_theme", "analyze_start"]);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { yieldForPaint } from "../../src/page/yieldForPaint.js";

describe("yieldForPaint", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("resolves after two animation frames", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal(
      "requestAnimationFrame",
      (cb: FrameRequestCallback): number => {
        frames.push(cb);
        return frames.length;
      },
    );

    let settled = false;
    const done = yieldForPaint().then(() => {
      settled = true;
    });

    expect(frames).toHaveLength(1);
    expect(settled).toBe(false);

    frames[0]!(0);
    expect(frames).toHaveLength(2);
    expect(settled).toBe(false);

    frames[1]!(0);
    await done;
    expect(settled).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import {
  resolveTradeConflict,
  type CycleSnapshot,
  type ResolveConflictInput,
  type ReversalSteps,
  type TradeOpinion,
} from "../../src/strategy/resolveTradeConflict.js";

const none: ReversalSteps = {
  lineBreak: false,
  failedRetest: false,
  signalBar: false,
  followThrough: false,
};

const all: ReversalSteps = {
  lineBreak: true,
  failedRetest: true,
  signalBar: true,
  followThrough: true,
};

function input(patch: Partial<ResolveConflictInput> = {}): ResolveConflictInput {
  return {
    direction: "up",
    entry: 10,
    stop: 8,
    target: 14,
    size: 1,
    close: 12,
    inProfit: true,
    cycle: { form: "swing", location: "middle" },
    opinions: [],
    steps: none,
    ...patch,
  };
}

function opinion(patch: Partial<TradeOpinion> & Pick<TradeOpinion, "role" | "relation" | "act">): TradeOpinion {
  return patch;
}

describe("resolveTradeConflict", () => {
  it("tightens and keeps a climax partial in a spike, and does not exit", () => {
    const actions = resolveTradeConflict(
      input({
        cycle: { form: "spike", location: "extreme", side: "up" },
        opinions: [
          opinion({ role: "premise", relation: "against", act: "exit", stop: 9, price: 12 }),
          opinion({ role: "premise", relation: "against", act: "partial", fraction: 0.25, price: 12 }),
        ],
      }),
    );
    expect(actions).toEqual([
      { kind: "adjust", stop: 9, target: 14 },
      { kind: "exit", fraction: 0.25, price: 12 },
    ]);
  });

  it("drops an against tighten in the middle of a channel and keeps a management tighten", () => {
    const actions = resolveTradeConflict(
      input({
        cycle: { form: "channel", location: "middle" },
        opinions: [
          opinion({ role: "premise", relation: "against", act: "tighten", stop: 11 }),
          opinion({ role: "manage", relation: "with", act: "tighten", stop: 9 }),
        ],
      }),
    );
    expect(actions).toEqual([{ kind: "adjust", stop: 9, target: 14 }]);
  });

  it("flattens at a channel extreme when all four steps are present", () => {
    const actions = resolveTradeConflict(
      input({
        cycle: { form: "channel", location: "extreme", side: "up" },
        steps: all,
        opinions: [opinion({ role: "premise", relation: "against", act: "exit", stop: 9.5, price: 12 })],
      }),
    );
    expect(actions).toEqual([{ kind: "exit", fraction: 1, price: 12 }]);
  });

  it("only tightens at a channel extreme while a step is missing", () => {
    const actions = resolveTradeConflict(
      input({
        cycle: { form: "channel", location: "extreme", side: "up" },
        steps: { ...all, followThrough: false },
        opinions: [opinion({ role: "premise", relation: "against", act: "exit", stop: 9.5, price: 12 })],
      }),
    );
    expect(actions).toEqual([{ kind: "adjust", stop: 9.5, target: 14 }]);
  });

  it("flattens a long in a bear spike when all four steps are present", () => {
    const actions = resolveTradeConflict(
      input({
        cycle: { form: "spike", location: "extreme", side: "down" },
        steps: all,
        opinions: [opinion({ role: "premise", relation: "against", act: "exit", price: 11 })],
      }),
    );
    expect(actions).toEqual([{ kind: "exit", fraction: 1, price: 11 }]);
  });

  it("does nothing in the middle of a range", () => {
    const actions = resolveTradeConflict(
      input({
        cycle: { form: "range", location: "middle" },
        opinions: [
          opinion({ role: "manage", relation: "against", act: "tighten", stop: 9 }),
          opinion({ role: "premise", relation: "against", act: "exit", stop: 10, price: 12 }),
        ],
      }),
    );
    expect(actions).toEqual([]);
  });

  it("only tightens at a range extreme while a step is missing", () => {
    const actions = resolveTradeConflict(
      input({
        cycle: { form: "range", location: "extreme" },
        steps: { ...all, followThrough: false },
        opinions: [
          opinion({ role: "premise", relation: "against", act: "exit", stop: 9, price: 12 }),
          opinion({ role: "premise", relation: "with", act: "add", size: 1, price: 11 }),
        ],
      }),
    );
    expect(actions).toEqual([{ kind: "adjust", stop: 9, target: 14 }]);
  });

  it("flattens a swing when all four steps are present and does not add", () => {
    const actions = resolveTradeConflict(
      input({
        cycle: { form: "swing", location: "middle" },
        steps: all,
        opinions: [
          opinion({ role: "premise", relation: "against", act: "exit", price: 11.5 }),
          opinion({ role: "premise", relation: "with", act: "add", size: 1, price: 12 }),
          opinion({ role: "manage", relation: "with", act: "tighten", stop: 9 }),
        ],
      }),
    );
    expect(actions).toEqual([{ kind: "exit", fraction: 1, price: 11.5 }]);
  });

  it("keeps the tighter stop and the single largest partial", () => {
    const actions = resolveTradeConflict(
      input({
        opinions: [
          opinion({ role: "manage", relation: "with", act: "tighten", stop: 9 }),
          opinion({ role: "manage", relation: "with", act: "tighten", stop: 8.5 }),
          opinion({ role: "manage", relation: "with", act: "partial", fraction: 0.5, price: 12 }),
          opinion({ role: "manage", relation: "with", act: "partial", fraction: 0.8, price: 12.5 }),
        ],
      }),
    );
    expect(actions).toEqual([
      { kind: "adjust", stop: 9, target: 14 },
      { kind: "exit", fraction: 0.8, price: 12.5 },
    ]);
  });

  it("does not add inside a range or after the position has already been added to", () => {
    const add = opinion({ role: "premise", relation: "with", act: "add", size: 2, price: 11 });
    expect(
      resolveTradeConflict(input({ cycle: { form: "range", location: "extreme" }, opinions: [add] })),
    ).toEqual([]);
    expect(
      resolveTradeConflict(input({ cycle: { form: "range", location: "middle" }, opinions: [add] })),
    ).toEqual([]);
    expect(resolveTradeConflict(input({ size: 2, opinions: [add] }))).toEqual([]);
    expect(resolveTradeConflict(input({ opinions: [add, { ...add, price: 12 }] }))).toEqual([
      { kind: "add", size: 1, price: 11 },
    ]);
  });

  it("uses the lower stop for a short", () => {
    const actions = resolveTradeConflict(
      input({
        direction: "down",
        entry: 10,
        stop: 12,
        target: 6,
        close: 9,
        opinions: [
          opinion({ role: "manage", relation: "with", act: "tighten", stop: 11 }),
          opinion({ role: "manage", relation: "with", act: "tighten", stop: 11.5 }),
        ],
      }),
    );
    expect(actions).toEqual([{ kind: "adjust", stop: 11, target: 6 }]);
  });

  it("ignores a management exit", () => {
    const actions = resolveTradeConflict(
      input({
        opinions: [opinion({ role: "manage", relation: "against", act: "exit", price: 12 })],
      }),
    );
    expect(actions).toEqual([]);
  });

  it("drops a partial when the position is not in profit", () => {
    const actions = resolveTradeConflict(
      input({
        inProfit: false,
        opinions: [opinion({ role: "manage", relation: "with", act: "partial", fraction: 0.5, price: 12 })],
      }),
    );
    expect(actions).toEqual([]);
  });

  it("throws when the cycle, a partial, or an exit on a flat position is invalid", () => {
    expect(() =>
      resolveTradeConflict(input({ cycle: { form: "trend" } as unknown as CycleSnapshot })),
    ).toThrow(TypeError);
    expect(() =>
      resolveTradeConflict(
        input({
          opinions: [opinion({ role: "manage", relation: "with", act: "partial", fraction: 0, price: 12 })],
        }),
      ),
    ).toThrow(/fraction/);
    expect(() =>
      resolveTradeConflict(
        input({
          size: 0,
          steps: all,
          opinions: [opinion({ role: "premise", relation: "against", act: "exit", price: 12 })],
        }),
      ),
    ).toThrow(/open position/);
  });
});

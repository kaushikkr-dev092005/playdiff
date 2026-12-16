import { describe, expect, it } from "vitest";
import { explore } from "../src/engine/explore.ts";
import { minimizeTrace } from "../src/engine/minimize.ts";
import { partitionEntropy } from "../src/engine/score.ts";
import { canonicalJson } from "../src/engine/canonical.ts";
import { contentHash, sha256Hex } from "../src/engine/hash.ts";
import { createPitlaneAdapter } from "../src/adapters/pitlane/adapter.ts";
import { DEFAULT_SPACE, type PitAction } from "../src/adapters/pitlane/model.ts";
import { AUTHORED_PAIR, GLOBAL_UNDO, SELECTIVE_UNDO, SNAPSHOT_UNDO, toCandidates } from "../src/adapters/pitlane/policies.ts";
import { discover } from "../src/adapters/pitlane/session.ts";
import type { Adapter } from "../src/engine/types.ts";

const adapter = createPitlaneAdapter(DEFAULT_SPACE);

describe("canonical form and hashing", () => {
  it("sorts keys and preserves list order", () => {
    expect(canonicalJson({ b: 1, a: [3, 1, { d: 1, c: 2 }] })).toBe('{"a":[3,1,{"c":2,"d":1}],"b":1}');
  });
  it("computes standard SHA-256", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("computes entropy of a partition", () => {
    expect(partitionEntropy([1, 1])).toBe(1);
    expect(partitionEntropy([2])).toBe(0);
    expect(partitionEntropy([1, 1, 1])).toBeCloseTo(Math.log2(3));
  });
});

describe("shortest disagreement search", () => {
  it("finds the first separating depth with a proof of shortness", () => {
    const r = explore(adapter, toCandidates(AUTHORED_PAIR), adapter.initial(1), { mode: "shortest" });
    expect(r.firstSeparatingDepth).toBe(3);
    expect(r.shortestProven).toBe(true);
    expect(r.cutShort).toBeNull();
    expect(r.witnesses).toHaveLength(4);
    expect(r.witnesses.every((w) => w.edits === 2 && w.probes === 1)).toBe(true);
  });

  it("features the move-then-paint example from the search results", () => {
    const d = discover(
      DEFAULT_SPACE,
      AUTHORED_PAIR.map((p) => ({ ...p })),
    );
    expect(d.verified).toBe(true);
    expect(d.featured!.actions.map((a) => adapter.describe(a))).toEqual(["You move car 07 to right", "Mira paints car 07 orange", "You press Undo"]);
    const byId = Object.fromEntries(d.featured!.groups.flatMap((g) => g.candidateIds.map((id) => [id, g.observed!.objects[0]])));
    expect(byId.A).toEqual({ id: "car-07", position: { x: 540, y: 200 }, paint: "blue" });
    expect(byId.B).toEqual({ id: "car-07", position: { x: 180, y: 200 }, paint: "blue" });
  });

  it("is deterministic across runs", () => {
    const h = () => {
      const r = explore(adapter, toCandidates(AUTHORED_PAIR), adapter.initial(1), { mode: "shortest" });
      return contentHash({ w: r.witnesses.map((w) => [w.actions, w.groups]), s: { ...r.stats, elapsedMs: 0 } });
    };
    expect(h()).toBe(h());
  });

  it("refuses to manufacture a disagreement when candidates agree", () => {
    const r = explore(
      adapter,
      [
        { id: "A", label: "A", program: { kind: "policy", expr: SELECTIVE_UNDO } },
        { id: "A2", label: "A2", program: { kind: "policy", expr: SELECTIVE_UNDO } },
      ],
      adapter.initial(1),
      { mode: "shortest" },
    );
    expect(r.witnesses).toHaveLength(0);
    expect(r.firstSeparatingDepth).toBeNull();
    expect(r.cutShort).toBeNull();
    expect(r.stats.nodes).toBe(650);
  });

  it("changes its results when a policy's event selector changes (no hardcoded replay)", () => {
    const mutated = { op: "replay", events: { op: "removeAt", from: { op: "history" }, index: { op: "lastIndex", where: { op: "fieldIs", field: "paint" } } } };
    const base = explore(adapter, toCandidates(AUTHORED_PAIR), adapter.initial(1), { mode: "shortest" });
    const changed = explore(adapter, toCandidates([AUTHORED_PAIR[0]!, { ...AUTHORED_PAIR[1]!, expr: mutated }]), adapter.initial(1), { mode: "shortest" });
    expect(canonicalJson(changed.witnesses.map((w) => w.actions))).not.toBe(canonicalJson(base.witnesses.map((w) => w.actions)));
  });

  it("reports cut-short searches honestly", () => {
    const r = explore(adapter, toCandidates(AUTHORED_PAIR), adapter.initial(1), { mode: "shortest", nodeCap: 10 });
    expect(r.cutShort).toBe("nodeCap");
    expect(r.witnesses).toHaveLength(0);
    const c = explore(adapter, toCandidates(AUTHORED_PAIR), adapter.initial(1), { mode: "shortest", signal: { aborted: true } });
    expect(c.cutShort).toBe("cancelled");
  });

  it("classifies crashes as execution failures, never as clarifications", () => {
    const crashing = {
      id: "X",
      label: "crash",
      program: {
        kind: "native" as const,
        name: "crash",
        run: () => {
          throw new Error("boom");
        },
      },
    };
    const r = explore(adapter, [{ id: "A", label: "A", program: { kind: "policy", expr: GLOBAL_UNDO } }, crashing], adapter.initial(1), { mode: "shortest" });
    expect(r.failures.length).toBeGreaterThan(0);
    expect(r.witnesses).toHaveLength(0);
  });

  it("ranks by entropy when three programs are compared", () => {
    const r = explore(adapter, toCandidates([...AUTHORED_PAIR, { id: "C", label: "C", assumption: "", expr: SELECTIVE_UNDO }]), adapter.initial(1), {
      mode: "shortest",
    });
    expect(r.witnesses[0]!.entropy).toBeCloseTo(Math.log2(3));
  });

  it("emits availability differences separately", () => {
    // Toy adapter: action "b" only exists for program 1 after "a".
    type S = { n: number; p: number };
    const toy: Adapter<S, string, number, number> = {
      id: "toy",
      version: "1",
      initial: () => ({ n: 0, p: 0 }),
      next: (s) => (s.n === 0 ? ["a"] : s.p === 1 ? ["b"] : []),
      legal: () => true,
      step: (s, a, p) => ({ n: s.n + 1, p: a === "a" ? p : s.p }),
      observe: () => 0,
      canonical: (o) => String(o),
      describe: (a) => a,
      kind: () => "edit",
      actionKey: (a) => a,
    };
    const r = explore(
      toy,
      [
        { id: "0", label: "0", program: 0 },
        { id: "1", label: "1", program: 1 },
      ],
      toy.initial(0),
      { maxEdits: 3, maxProbes: 0 },
    );
    expect(r.availability).toHaveLength(1);
    expect(r.availability[0]!.availableIn).toEqual(["1"]);
    expect(r.witnesses).toHaveLength(0);
  });
});

describe("trace reduction", () => {
  it("reduces a long hand-authored trace while keeping the disagreement", () => {
    const right = DEFAULT_SPACE.positionSlots[1]!.at;
    const left = DEFAULT_SPACE.positionSlots[0]!.at;
    const long: PitAction[] = [
      { type: "setPaint", actor: "You", objectId: "car-07", value: "orange" },
      { type: "setPaint", actor: "You", objectId: "car-07", value: "blue" },
      { type: "setPosition", actor: "Mira", objectId: "car-07", value: right },
      { type: "setPosition", actor: "Mira", objectId: "car-07", value: left },
      { type: "setPosition", actor: "You", objectId: "car-07", value: right },
      { type: "setPaint", actor: "Mira", objectId: "car-07", value: "orange" },
      { type: "undo", actor: "You" },
    ];
    const cands = [
      { id: "A", label: "A", program: { kind: "policy" as const, expr: GLOBAL_UNDO } },
      { id: "B", label: "B", program: { kind: "policy" as const, expr: SNAPSHOT_UNDO } },
    ];
    const m = minimizeTrace(adapter, cands, adapter.initial(1), long);
    expect(m.label).toBe("reduced");
    expect(m.actions.length).toBeLessThan(long.length);
    expect(m.actions[m.actions.length - 1]!.type).toBe("undo");
  });
});

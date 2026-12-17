/**
 * Passing the tests does not mean there is only one behavior that passes them.
 * After an implementation is found, this looks for another program that also
 * satisfies every case but produces a different visible result on some short
 * trace. That trace is the next question worth asking a person.
 */
import { canonicalJson } from "../engine/canonical.ts";
import { explore, type SearchConfig, type Witness } from "../engine/explore.ts";
import { defaultClock, type Adapter, type Clock } from "../engine/types.ts";
import { checkCase, type Case, type Observable } from "../export/assertions.ts";
import type { Expr, Language } from "./language.ts";
import { makeEnumerator } from "./search.ts";

type Program = { kind: "policy"; expr: Expr };

export type Ambiguity<A> =
  | {
      kind: "found";
      rival: Expr;
      actions: A[];
      stats: { explored: number; editNodes: number; probeNodes: number; depth: number; elapsedMs: number };
    }
  | {
      kind: "none";
      /** Other programs that pass every case and were compared with the chosen one. */
      compared: number;
      /** False when the time limit or cancellation stopped the search early. */
      complete: boolean;
      maxSize: number;
    };

export type AmbiguityArgs<S, A, O> = {
  adapter: Adapter<S, A, O, Program>;
  observable: Observable<O>;
  language: Language<any>;
  /** Everything the chosen program already has to satisfy: baseline and locked decisions. */
  cases: readonly Case<S, A>[];
  chosen: Expr;
  initial: S;
  search: Partial<SearchConfig>;
  maxSize?: number;
  timeBudgetMs?: number;
  clock?: Clock;
  signal?: { aborted: boolean };
  /** Awaited every few milliseconds so a UI thread can paint and handle input. */
  pause?: () => Promise<void>;
};

const SLICE_MS = 25;

export async function findAmbiguity<S, A, O>(args: AmbiguityArgs<S, A, O>): Promise<Ambiguity<A>> {
  const clock = args.clock ?? defaultClock;
  const maxSize = args.maxSize ?? 7;
  const budget = args.timeBudgetMs ?? 2500;
  const start = clock();
  let sliceStart = start;
  let compared = 0;
  const chosenKey = canonicalJson(args.chosen);
  const chosen = { id: "chosen", label: "chosen", program: { kind: "policy" as const, expr: args.chosen } };
  const enumerator = makeEnumerator(args.language, { maxSize, maxPerBucket: 20000 });

  for (let size = 1; size <= maxSize; size++) {
    // Among the rivals of the smallest size that has any, keep the one with the shortest question.
    let best: { rival: Expr; witness: Witness<A, O>; stats: { nodes: number; editNodes: number; probeNodes: number; elapsedMs: number } } | null = null;
    let stopped = false;
    for (const expr of enumerator.of(args.language.rootType, size, null)) {
      if (clock() - sliceStart > SLICE_MS && args.pause) {
        await args.pause();
        sliceStart = clock();
      }
      if (args.signal?.aborted || clock() - start > budget) {
        stopped = true;
        break;
      }
      if (canonicalJson(expr) === chosenKey) continue;
      const program = { kind: "policy" as const, expr };
      if (!args.cases.every((c) => passes(args, c, program))) continue;

      const result = explore(args.adapter, [chosen, { id: "rival", label: "rival", program }], args.initial, {
        ...args.search,
        mode: "shortest",
        maxProbes: 1,
        probeTerminal: true,
        timeBudgetMs: Math.max(1, budget - (clock() - start)),
        clock,
      });
      const witness = result.witnesses[0];
      if (!witness) {
        if (result.cutShort) stopped = true;
        else compared++;
        continue;
      }
      compared++;
      if (!best || witness.depth < best.witness.depth) best = { rival: expr, witness, stats: result.stats };
    }
    if (best) {
      return {
        kind: "found",
        rival: best.rival,
        actions: best.witness.actions,
        stats: {
          explored: best.stats.nodes,
          editNodes: best.stats.editNodes,
          probeNodes: best.stats.probeNodes,
          depth: best.witness.depth,
          elapsedMs: best.stats.elapsedMs,
        },
      };
    }
    if (stopped) return { kind: "none", compared, complete: false, maxSize };
  }
  return { kind: "none", compared, complete: true, maxSize };
}

function passes<S, A, O>(args: AmbiguityArgs<S, A, O>, c: Case<S, A>, program: Program): boolean {
  try {
    return checkCase(args.adapter, args.observable, c, program).pass;
  } catch {
    return false;
  }
}

import type { Clock } from "../engine/types.ts";
import { defaultClock } from "../engine/types.ts";
import { canonicalJson } from "../engine/canonical.ts";
import { opTable, type ArgSpec, type Expr, type Language } from "./language.ts";

/**
 * Bounded bottom-up enumeration of well-typed programs, smallest first.
 * This is the "local policy search" used without a model: it can only find
 * compositions of the adapter's approved primitives within a size bound.
 */
export type EnumOptions = { maxSize: number; maxPerBucket: number; intValues?: (arg: ArgSpec & { kind: "int" }) => number[] };

export function makeEnumerator<Ctx>(lang: Language<Ctx>, opts: EnumOptions) {
  const table = [...opTable(lang).values()];
  const memo = new Map<string, Expr[]>();

  const of = (type: string, size: number, itemType: string | null): Expr[] => {
    const key = `${type}|${size}|${itemType}`;
    const hit = memo.get(key);
    if (hit) return hit;
    const out: Expr[] = [];
    const push = (e: Expr) => {
      if (out.length < opts.maxPerBucket) out.push(e);
    };
    if (size >= 1) {
      if (type === "Bool") {
        if (size === 1) {
          push({ op: "true" });
        }
        for (const a of of("Bool", size - 1, itemType)) if (a.op !== "not" && a.op !== "true" && a.op !== "false") push({ op: "not", arg: a });
        for (let ls = 1; ls < size - 1; ls++) {
          const rs = size - 1 - ls;
          if (rs < ls) continue;
          const L = of("Bool", ls, itemType);
          const R = of("Bool", rs, itemType);
          for (let i = 0; i < L.length; i++)
            for (let j = 0; j < R.length; j++) {
              if (ls === rs && j <= i) continue;
              const l = L[i]!;
              const r = R[j]!;
              if (l.op === "true" || r.op === "true") continue;
              push({ op: "and", args: [l, r] });
              push({ op: "or", args: [l, r] });
            }
        }
      }
      // if(cond, then, else) for any type
      for (let cs = 1; cs < size - 2; cs++)
        for (let ts = 1; ts < size - 1 - cs; ts++) {
          const es = size - 1 - cs - ts;
          if (es < 1) continue;
          for (const c of of("Bool", cs, itemType)) {
            if (c.op === "true") continue;
            for (const t of of(type, ts, itemType))
              for (const e of of(type, es, itemType)) if (canonicalJson(t) !== canonicalJson(e)) push({ op: "if", cond: c, then: t, else: e });
          }
        }
      for (const spec of table) {
        if (spec.result !== type) continue;
        if (spec.itemType && spec.itemType !== itemType) continue;
        const argEntries = Object.entries(spec.args);
        const rec = (i: number, remaining: number, acc: Record<string, unknown>) => {
          if (out.length >= opts.maxPerBucket) return;
          if (i === argEntries.length) {
            if (remaining === 0) push({ op: spec.op, ...acc });
            return;
          }
          const [name, arg] = argEntries[i]!;
          if (arg.kind === "enum") {
            for (const v of arg.values) rec(i + 1, remaining, { ...acc, [name]: v });
            return;
          }
          if (arg.kind === "int") {
            const vals = opts.intValues?.(arg) ?? range(arg.min, Math.min(arg.max, arg.min + 3));
            for (const v of vals) rec(i + 1, remaining, { ...acc, [name]: v });
            return;
          }
          if (arg.kind === "expr" && arg.optional) rec(i + 1, remaining, acc);
          for (let s = 1; s <= remaining; s++) {
            const subs = arg.kind === "fn" ? of(arg.type, s, arg.itemType) : of(arg.type, s, itemType);
            for (const sub of subs) rec(i + 1, remaining - s, { ...acc, [name]: sub });
          }
        };
        rec(0, size - 1, {});
      }
    }
    memo.set(key, out);
    return out;
  };

  return { of };
}

function range(a: number, b: number): number[] {
  const r: number[] = [];
  for (let i = a; i <= b; i++) r.push(i);
  return r;
}

export type SearchProgress = { tried: number; size: number; elapsedMs: number };

export type ProgramSearchResult = {
  found: Expr | null;
  /** Other passing programs at the same size, for transparency. */
  alternatives: Expr[];
  tried: number;
  maxSizeSearched: number;
  exhausted: boolean;
  cutShort: null | "time" | "count" | "cancelled";
  elapsedMs: number;
};

/** Finds the smallest program of the root type for which `accept` returns true. */
export function searchPrograms<Ctx>(
  lang: Language<Ctx>,
  accept: (e: Expr) => boolean,
  opts: {
    maxSize: number;
    maxTried: number;
    timeBudgetMs: number;
    maxPerBucket?: number;
    clock?: Clock;
    signal?: { aborted: boolean };
  },
): ProgramSearchResult {
  const clock = opts.clock ?? defaultClock;
  const start = clock();
  const en = makeEnumerator(lang, { maxSize: opts.maxSize, maxPerBucket: opts.maxPerBucket ?? 20000 });
  let tried = 0;
  let cutShort: ProgramSearchResult["cutShort"] = null;
  let maxSizeSearched = 0;
  for (let size = 1; size <= opts.maxSize; size++) {
    const found: Expr[] = [];
    for (const e of en.of(lang.rootType, size, null)) {
      if (opts.signal?.aborted) {
        cutShort = "cancelled";
        break;
      }
      if (tried >= opts.maxTried) {
        cutShort = "count";
        break;
      }
      if (clock() - start > opts.timeBudgetMs) {
        cutShort = "time";
        break;
      }
      tried++;
      let ok = false;
      try {
        ok = accept(e);
      } catch {
        ok = false;
      }
      if (ok) found.push(e);
      if (found.length >= 4) break;
    }
    maxSizeSearched = size;
    if (found.length > 0)
      return { found: found[0]!, alternatives: found.slice(1), tried, maxSizeSearched, exhausted: false, cutShort, elapsedMs: clock() - start };
    if (cutShort) break;
  }
  return { found: null, alternatives: [], tried, maxSizeSearched, exhausted: cutShort === null, cutShort, elapsedMs: clock() - start };
}

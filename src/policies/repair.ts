import type { Adapter } from "../engine/types.ts";
import { checkCase, type Case, type Observable } from "../export/assertions.ts";
import type { Expr, Language } from "./language.ts";
import { searchPrograms, type ProgramSearchResult } from "./search.ts";

/** Local policy search shared by adapters: smallest program passing every case, checked case by case. */
export function localRepair<S, A, O>(
  adapter: Adapter<S, A, O, { kind: "policy"; expr: Expr }>,
  observable: Observable<O>,
  language: Language<any>,
  cases: readonly Case<S, A>[],
  opts: { maxSize?: number; timeBudgetMs?: number; signal?: { aborted: boolean } } = {},
): { result: ProgramSearchResult; constraints: number; expr: Expr | null } {
  const accept = (expr: Expr) => {
    const program = { kind: "policy" as const, expr };
    for (const c of cases) if (!checkCase(adapter, observable, c, program).pass) return false;
    return true;
  };
  const result = searchPrograms(language, accept, {
    maxSize: opts.maxSize ?? 8,
    maxTried: 200000,
    timeBudgetMs: opts.timeBudgetMs ?? 4000,
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  return { result, constraints: cases.length, expr: result.found };
}

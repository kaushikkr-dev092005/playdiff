import { contentHash } from "../../engine/hash.ts";
import { emitExpression, renderProgram, validateProgram, type Expr } from "../../policies/language.ts";
import type { Decision } from "../../export/decision.ts";
import { lit, simpleExport } from "../../export/simple.ts";
import { CAL_LANGUAGE } from "./language.ts";
import type { CalAction, CalState } from "./model.ts";

export const CAL_BASE_PATHS = [
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "src/types.ts",
  "src/series.ts",
  "src/rule.ts",
  "tests/baseline.test.ts",
] as const;
export const CAL_RULE_PATH = "src/rule.ts";
export const calPolicyHash = (expr: Expr) => contentHash({ language: CAL_LANGUAGE.id, version: CAL_LANGUAGE.version, expr });

export function emitCalRule(expr: Expr): string {
  const v = validateProgram(CAL_LANGUAGE, expr);
  if (!v.ok) throw new Error("refusing to emit an invalid policy: " + v.errors.join("; "));
  return `// Where a future occurrence goes when "this and all future" is moved.
// Emitted by PlayDiff from a checked policy. Rule: ${renderProgram(expr).replace(/\*\//g, "* /")}
import type { Occurrence } from "./types";

export function newStart(occurrence: Occurrence, deltaMin: number): number {
  const rule: (o: Occurrence) => number = ${emitExpression(CAL_LANGUAGE, expr)};
  return rule(occurrence);
}
`;
}

/** Numbers are written into the generated source unquoted, so nothing else may pass through here. */
function int(value: unknown): string {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new Error("refusing to emit a calendar test: times must be integers");
  return String(value);
}

export function emitCalTest(d: Decision): { path: string; content: string } {
  const s = d.initial as CalState;
  const steps = (d.actions as CalAction[]).map((a) =>
    a.type === "reschedule" ? `  s = reschedule(s, ${lit(a.id)}, ${int(a.start)});` : `  s = shiftFromHere(s, ${lit(a.id)}, ${int(a.deltaMin)});`,
  );
  return {
    path: `tests/playdiff/decision-${d.id.slice(0, 12)}.test.ts`,
    content: `// PlayDiff decision test. Expected values were approved by a person, not computed by the code under test.
import { expect, it } from "vitest";
import { reschedule, shiftFromHere } from "../../src/series";
import type { Series } from "../../src/types";

const START: Series = ${lit(s)};

it(${lit(`decision ${d.id.slice(0, 12)}: ${d.requirement.slice(0, 80)}`)}, () => {
  let s = START;
${steps.join("\n")}
${d.assertions.map((a) => `  expect(s.occurrences.find((o) => o.id === ${lit(a.path.split(".")[0])})?.start, ${lit(a.path)}).toBe(${lit(a.expected)});`).join("\n")}
});
`,
  };
}

export function calExport(base: Record<string, string>, d: Decision, expr: Expr | null) {
  return simpleExport({
    root: "examples/calendar-app",
    basePaths: CAL_BASE_PATHS,
    base,
    decision: d,
    policy: expr ? { path: CAL_RULE_PATH, content: emitCalRule(expr) } : null,
    test: emitCalTest(d),
    policyHash: expr ? calPolicyHash(expr) : null,
  });
}

import { contentHash } from "../../engine/hash.ts";
import { emitExpression, renderProgram, validateProgram, type Expr } from "../../policies/language.ts";
import type { Decision } from "../../export/decision.ts";
import { lit, simpleExport } from "../../export/simple.ts";
import { RECEIPT_FIELDS } from "./adapter.ts";
import { CART_LANGUAGE, CART_PRELUDE } from "./language.ts";
import type { CartState } from "./model.ts";

export const CART_BASE_PATHS = [
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "src/types.ts",
  "src/checkout.ts",
  "src/rule.ts",
  "tests/baseline.test.ts",
] as const;
export const CART_RULE_PATH = "src/rule.ts";

export const cartPolicyHash = (expr: Expr) => contentHash({ language: CART_LANGUAGE.id, version: CART_LANGUAGE.version, expr });

export function emitCartRule(expr: Expr): string {
  const v = validateProgram(CART_LANGUAGE, expr);
  if (!v.ok) throw new Error("refusing to emit an invalid policy: " + v.errors.join("; "));
  return `// Pricing rule: which amount the discount and the tax apply to.
// Emitted by PlayDiff from a checked policy. Rule: ${renderProgram(expr).replace(/\*\//g, "* /")}
import type { Cart, Discount } from "./types";

export ${CART_PRELUDE}

export function bill(cart: Cart): { discountBase: number; taxBase: number } {
  return ${emitExpression(CART_LANGUAGE, expr)};
}
`;
}

export function emitCartTest(d: Decision): { path: string; content: string } {
  const cart = d.initial as CartState;
  const exp = Object.fromEntries(d.assertions.map((a) => [a.path.replace("receipt.", ""), a.expected]));
  // Field names are written into the generated source as property accesses.
  for (const k of Object.keys(exp))
    if (!(RECEIPT_FIELDS as readonly string[]).includes(k)) throw new Error("refusing to emit a cart test: unknown receipt field");
  return {
    path: `tests/playdiff/decision-${d.id.slice(0, 12)}.test.ts`,
    content: `// PlayDiff decision test. Expected values were approved by a person, not computed by the code under test.
import { expect, it } from "vitest";
import { checkout } from "../../src/checkout";
import type { Cart } from "../../src/types";

const CART: Cart = ${lit({ lines: cart.lines, discount: cart.discount, taxBasisPoints: cart.taxBasisPoints })};

it(${lit(`decision ${d.id.slice(0, 12)}: ${d.requirement.slice(0, 80)}`)}, () => {
  const receipt = checkout(CART);
${Object.entries(exp)
  .map(([k, v]) => `  expect(receipt.${k}, ${lit(k)}).toBe(${lit(v)});`)
  .join("\n")}
});
`,
  };
}

export function cartExport(base: Record<string, string>, d: Decision, expr: Expr | null) {
  return simpleExport({
    root: "examples/cart-app",
    basePaths: CART_BASE_PATHS,
    base,
    decision: d,
    policy: expr ? { path: CART_RULE_PATH, content: emitCartRule(expr) } : null,
    test: emitCartTest(d),
    policyHash: expr ? cartPolicyHash(expr) : null,
  });
}

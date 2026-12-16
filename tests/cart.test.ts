import { describe, expect, it } from "vitest";
import { explore } from "../src/engine/explore.ts";
import { runTrace } from "../src/engine/execute.ts";
import { checkCase } from "../src/export/assertions.ts";
import { canonicalJson } from "../src/engine/canonical.ts";
import { applyRate, cartInitial, DEFAULT_CART_SPACE } from "../src/adapters/cart/model.ts";
import { cartBaseline, cartObservable, createCartAdapter, priceWith } from "../src/adapters/cart/adapter.ts";
import { CART_LANGUAGE } from "../src/adapters/cart/language.ts";
import { CART_AUTHORED, CART_RULES, cartHeldOut, cartRuleCase, DISCOUNT_THEN_TAX, TAX_ON_FULL } from "../src/adapters/cart/policies.ts";
import { localRepair } from "../src/policies/repair.ts";

const adapter = createCartAdapter(DEFAULT_CART_SPACE);
const prog = (expr: unknown) => ({ kind: "policy" as const, expr: expr as never });

describe("Cart: apply the discount and calculate tax", () => {
  it("rounds half up in integer cents without overflow", () => {
    expect(applyRate(1005, 1000)).toBe(101); // 100.5 -> 101
    expect(applyRate(1004, 1000)).toBe(100);
    expect(applyRate(0, 1000)).toBe(0);
    expect(applyRate(9_999_999 * 99, 1999)).toBe(Number((BigInt(9_999_999 * 99) * 1999n + 5000n) / 10000n));
  });

  it("10,000-cent subtotal, 1,000-cent discount, 10% tax: A = 9,900, B = 10,000", () => {
    expect(priceWith(DISCOUNT_THEN_TAX, cartInitial()).total).toBe(9900);
    expect(priceWith(TAX_ON_FULL, cartInitial()).total).toBe(10000);
  });

  it("both pass the baseline; the shortest disagreement is checking out immediately", () => {
    for (const c of CART_AUTHORED)
      for (const b of cartBaseline()) expect(checkCase(adapter, cartObservable, b, prog(c.expr)).pass, `${c.id} ${b.id}`).toBe(true);
    const r = explore(
      adapter,
      CART_AUTHORED.map((c) => ({ id: c.id, label: c.label, program: prog(c.expr) })),
      adapter.initial(1),
      { mode: "shortest", maxEdits: 2 },
    );
    expect(r.firstSeparatingDepth).toBe(1);
    expect(r.witnesses[0]!.actions).toEqual([{ type: "checkout", actor: "You" }]);
  });

  it("local repair finds a program for each independent rule and it holds on held-out carts", () => {
    for (const rule of CART_RULES) {
      const decision = cartRuleCase(rule, "d", "d", cartInitial());
      const percent = cartRuleCase(rule, "p", "p", { ...cartInitial(), discount: { kind: "percent", basisPoints: 1000, capCents: null } });
      const r = localRepair(adapter, cartObservable, CART_LANGUAGE, [decision, percent, ...cartBaseline()], { maxSize: 9, timeBudgetMs: 8000 });
      expect(r.expr, rule.id).not.toBeNull();
      for (const h of cartHeldOut())
        expect(checkCase(adapter, cartObservable, cartRuleCase(rule, h.name, h.name, h.cart), prog(r.expr)).pass, `${rule.id} ${h.name}`).toBe(true);
    }
  });

  it("observations are integers and exact", () => {
    for (const h of cartHeldOut()) {
      const o = runTrace(adapter, { initial: h.cart, actions: [{ type: "checkout", actor: "You" }] }, prog(DISCOUNT_THEN_TAX)).outcome;
      expect(o.status).toBe("ok");
      if (o.status === "ok") for (const v of Object.values(o.observed.receipt!)) expect(Number.isSafeInteger(v)).toBe(true);
    }
    expect(canonicalJson(priceWith(DISCOUNT_THEN_TAX, cartHeldOut()[1]!.cart))).toBe('{"discount":0,"subtotal":1005,"tax":101,"total":1106}');
  });
});

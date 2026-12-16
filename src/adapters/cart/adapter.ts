import type { Adapter } from "../../engine/types.ts";
import { canonicalJson } from "../../engine/canonical.ts";
import type { Assertion, Case, Observable } from "../../export/assertions.ts";
import { evaluate, type Expr } from "../../policies/language.ts";
import { CART_LANGUAGE, type Bill } from "./language.ts";
import {
  applyRate,
  describeDiscount,
  discountOn,
  MAX_CENTS,
  money,
  pct,
  subtotalOf,
  type CartAction,
  type CartObservation,
  type CartSpace,
  type CartState,
  type Receipt,
} from "./model.ts";

export type CartProgram = { kind: "policy"; expr: Expr };
export const CART_ADAPTER_VERSION = "cart@1.0.0";

export function priceWith(expr: Expr, cart: CartState): Receipt {
  const b = evaluate(CART_LANGUAGE, expr, { cart }) as Bill;
  const subtotal = subtotalOf(cart.lines);
  const discount = discountOn(cart.discount, b.discountBase);
  const tax = applyRate(b.taxBase, cart.taxBasisPoints);
  return { subtotal, discount, tax, total: Math.max(0, subtotal - discount + tax) };
}

export function createCartAdapter(space: CartSpace): Adapter<CartState, CartAction, CartObservation, CartProgram> {
  return {
    id: "cart",
    version: CART_ADAPTER_VERSION,
    initial: () => ({
      lines: [{ sku: "kit-01", name: "Pit crew kit", unitCents: 10000, qty: 1 }],
      discount: space.discountOptions[0]!,
      taxBasisPoints: space.taxOptions[0]!,
      receipt: null,
    }),
    next(s) {
      const out: CartAction[] = [];
      for (const bp of space.taxOptions) if (bp !== s.taxBasisPoints) out.push({ type: "setTax", actor: space.actor, basisPoints: bp });
      for (const d of space.discountOptions)
        if (canonicalJson(d) !== canonicalJson(s.discount)) out.push({ type: "setDiscount", actor: space.actor, discount: d });
      for (const l of s.lines) if (l.qty < 3) out.push({ type: "setQty", actor: space.actor, sku: l.sku, qty: l.qty + 1 });
      out.push({ type: "checkout", actor: space.actor });
      return out;
    },
    legal(s, a) {
      const okCents = (c: number) => Number.isInteger(c) && c >= 0 && c <= MAX_CENTS;
      switch (a.type) {
        case "setQty":
          return Number.isInteger(a.qty) && a.qty >= 0 && a.qty <= 999 && s.lines.some((l) => l.sku === a.sku);
        case "setUnit":
          return okCents(a.unitCents) && s.lines.some((l) => l.sku === a.sku);
        case "setTax":
          return Number.isInteger(a.basisPoints) && a.basisPoints >= 0 && a.basisPoints <= 5000;
        case "setDiscount":
          return a.discount.kind === "fixed"
            ? okCents(a.discount.cents)
            : Number.isInteger(a.discount.basisPoints) &&
                a.discount.basisPoints >= 0 &&
                a.discount.basisPoints <= 10000 &&
                (a.discount.capCents === null || okCents(a.discount.capCents));
        case "checkout":
          return subtotalOf(s.lines) <= MAX_CENTS;
      }
    },
    step(s, a, p) {
      switch (a.type) {
        case "setQty":
          return { ...s, lines: s.lines.map((l) => (l.sku === a.sku ? { ...l, qty: a.qty } : l)), receipt: null };
        case "setUnit":
          return { ...s, lines: s.lines.map((l) => (l.sku === a.sku ? { ...l, unitCents: a.unitCents } : l)), receipt: null };
        case "setTax":
          return { ...s, taxBasisPoints: a.basisPoints, receipt: null };
        case "setDiscount":
          return { ...s, discount: a.discount, receipt: null };
        case "checkout":
          return { ...s, receipt: priceWith(p.expr, s) };
      }
    },
    observe: (s) => ({ receipt: s.receipt }),
    canonical: (o) => canonicalJson(o),
    describe(a) {
      switch (a.type) {
        case "setQty":
          return `${a.actor} set${a.actor === "You" ? "" : "s"} ${a.sku} quantity to ${a.qty}`;
        case "setUnit":
          return `${a.actor} set${a.actor === "You" ? "" : "s"} ${a.sku} price to ${money(a.unitCents)}`;
        case "setTax":
          return `${a.actor} set${a.actor === "You" ? "" : "s"} tax to ${pct(a.basisPoints)}`;
        case "setDiscount":
          return `${a.actor} set${a.actor === "You" ? "" : "s"} discount to ${describeDiscount(a.discount)}`;
        case "checkout":
          return `${a.actor} check${a.actor === "You" ? "" : "s"} out`;
      }
    },
    kind: (a) => (a.type === "checkout" ? "probe" : "edit"),
    actionKey: (a) => canonicalJson(a),
    futureKey: (s) => canonicalJson(s),
  };
}

export const RECEIPT_FIELDS = ["subtotal", "discount", "tax", "total"] as const;

export const cartObservable: Observable<CartObservation> = {
  paths: () => RECEIPT_FIELDS.map((f) => `receipt.${f}`),
  read: (o, p) => (o.receipt ? o.receipt[p.slice(8) as keyof Receipt] : null),
  describePath: (p) => p.slice(8),
};

/**
 * Baseline both interpretations pass: with no discount or no tax, the
 * order does not matter. Expected values are computed directly from the
 * documented arithmetic, not from a policy.
 */
export function cartBaseline(): Case<CartState, CartAction>[] {
  const mk = (id: string, label: string, cart: CartState): Case<CartState, CartAction> => {
    const subtotal = subtotalOf(cart.lines);
    const discount = discountOn(cart.discount, subtotal);
    const tax = applyRate(Math.max(0, subtotal - discount), cart.taxBasisPoints);
    const r = { subtotal, discount, tax, total: Math.max(0, subtotal - discount + tax) };
    const assertions: Assertion[] = RECEIPT_FIELDS.map((f) => ({ path: `receipt.${f}`, expected: r[f] }));
    return { id, label, initial: cart, actions: [{ type: "checkout", actor: "You" }], assertions };
  };
  const line = (unitCents: number, qty = 1, sku = "kit-01") => ({ sku, name: sku, unitCents, qty });
  return [
    mk("cart-no-tax", "no tax: discount simply comes off", {
      lines: [line(10000)],
      discount: { kind: "fixed", cents: 1000 },
      taxBasisPoints: 0,
      receipt: null,
    }),
    mk("cart-no-discount", "no discount: tax on the subtotal", {
      lines: [line(10000)],
      discount: { kind: "fixed", cents: 0 },
      taxBasisPoints: 1000,
      receipt: null,
    }),
    mk("cart-empty", "empty cart totals zero", { lines: [line(0, 0)], discount: { kind: "fixed", cents: 1000 }, taxBasisPoints: 1000, receipt: null }),
    mk("cart-multi-no-tax", "two items, no tax", {
      lines: [line(1999, 2), line(500, 3, "tyre-02")],
      discount: { kind: "percent", basisPoints: 1000, capCents: 300 },
      taxBasisPoints: 0,
      receipt: null,
    }),
  ];
}

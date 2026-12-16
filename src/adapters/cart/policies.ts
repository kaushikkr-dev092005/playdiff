import type { Expr } from "../../policies/language.ts";
import { applyRate, discountOn, subtotalOf, type CartAction, type CartState, type Receipt } from "./model.ts";
import type { Case } from "../../export/assertions.ts";
import { RECEIPT_FIELDS } from "./adapter.ts";

const SUB: Expr = { op: "subtotal" };

/** A: discount first, then tax on the discounted amount. */
export const DISCOUNT_THEN_TAX: Expr = { op: "bill", discountBase: SUB, taxBase: { op: "minus", a: SUB, b: { op: "discountOn", base: SUB } } };
/** B: tax on the full subtotal, discount taken off the total. */
export const TAX_ON_FULL: Expr = { op: "bill", discountBase: SUB, taxBase: SUB };

export const CART_AUTHORED = [
  { id: "A", label: "Version A", assumption: "Take the discount off first, then charge tax on what the customer pays.", expr: DISCOUNT_THEN_TAX },
  { id: "B", label: "Version B", assumption: "Charge tax on the full price, then take the discount off the total.", expr: TAX_ON_FULL },
];

export type CartRule = { id: string; text: string; receipt(cart: CartState): Receipt };

const receiptOf = (cart: CartState, taxBase: (sub: number, disc: number) => number, discBase: (sub: number) => number = (s) => s): Receipt => {
  const subtotal = subtotalOf(cart.lines);
  const discount = discountOn(cart.discount, discBase(subtotal));
  const tax = applyRate(taxBase(subtotal, discount), cart.taxBasisPoints);
  return { subtotal, discount, tax, total: Math.max(0, subtotal - discount + tax) };
};

/** Independently computed rules a user may confirm. */
export const CART_RULES: CartRule[] = [
  { id: "tax-after-discount", text: "Tax is charged on the discounted amount.", receipt: (c) => receiptOf(c, (s, d) => Math.max(0, s - d)) },
  { id: "tax-on-full-price", text: "Tax is charged on the full price before the discount.", receipt: (c) => receiptOf(c, (s) => s) },
  {
    id: "discount-on-taxed-total",
    text: "The discount is computed on the price including tax.",
    receipt: (c) => {
      const subtotal = subtotalOf(c.lines);
      const tax = applyRate(subtotal, c.taxBasisPoints);
      const discount = discountOn(c.discount, subtotal + tax);
      return { subtotal, discount, tax, total: Math.max(0, subtotal - discount + tax) };
    },
  },
];

export function cartRuleCase(rule: CartRule, id: string, label: string, cart: CartState): Case<CartState, CartAction> {
  const r = rule.receipt(cart);
  return {
    id,
    label,
    initial: cart,
    actions: [{ type: "checkout", actor: "You" }],
    assertions: RECEIPT_FIELDS.map((f) => ({ path: `receipt.${f}`, expected: r[f] })),
  };
}

/** Held-out carts: zero, rounding ties, caps, multi-item, large values. */
export function cartHeldOut(): { name: string; cart: CartState }[] {
  const L = (unitCents: number, qty = 1, sku = "kit-01") => ({ sku, name: sku, unitCents, qty });
  return [
    { name: "zero subtotal", cart: { lines: [L(0)], discount: { kind: "fixed", cents: 500 }, taxBasisPoints: 1000, receipt: null } },
    { name: "rounding tie (half cent)", cart: { lines: [L(1005)], discount: { kind: "fixed", cents: 0 }, taxBasisPoints: 1000, receipt: null } },
    { name: "rounding tie after discount", cart: { lines: [L(1150)], discount: { kind: "fixed", cents: 125 }, taxBasisPoints: 1000, receipt: null } },
    {
      name: "percent discount hits its cap",
      cart: { lines: [L(20000)], discount: { kind: "percent", basisPoints: 2000, capCents: 1500 }, taxBasisPoints: 825, receipt: null },
    },
    { name: "discount larger than cart", cart: { lines: [L(700)], discount: { kind: "fixed", cents: 1000 }, taxBasisPoints: 1000, receipt: null } },
    {
      name: "multi-item cart",
      cart: {
        lines: [L(1999, 3), L(4550, 2, "tyre-02"), L(99, 7, "decal-03")],
        discount: { kind: "percent", basisPoints: 1500, capCents: null },
        taxBasisPoints: 725,
        receipt: null,
      },
    },
    { name: "large cart, no overflow", cart: { lines: [L(9_999_999, 99)], discount: { kind: "fixed", cents: 123_456 }, taxBasisPoints: 1999, receipt: null } },
  ];
}

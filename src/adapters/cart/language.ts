import type { Language, OpSpec } from "../../policies/language.ts";
import { applyRate, discountOn, subtotalOf, type CartState } from "./model.ts";

/**
 * Approved primitives for pricing: the subtotal, the discount and the tax
 * as functions of a base amount, and integer-cent arithmetic. The program
 * decides which base each one applies to. No numeric literals exist, so a
 * program cannot hardcode prices or rates.
 */
export type CartCtx = { cart: CartState };
export type Bill = { discountBase: number; taxBase: number };

const ops: OpSpec<CartCtx>[] = [
  {
    op: "bill",
    result: "Bill",
    doc: "The receipt: discount = discountOn(discountBase), tax = taxOn(taxBase), total = max(0, subtotal - discount + tax).",
    args: { discountBase: { kind: "expr", type: "Money" }, taxBase: { kind: "expr", type: "Money" } },
    eval: (a) => ({ discountBase: a.discountBase as number, taxBase: a.taxBase as number }),
    emit: (a) => `({ discountBase: ${a.discountBase}, taxBase: ${a.taxBase} })`,
  },
  {
    op: "subtotal",
    result: "Money",
    doc: "Sum of unit price × quantity, in cents.",
    args: {},
    eval: (_a, env) => subtotalOf(env.ctx.cart.lines),
    emit: () => "pd.subtotal(cart)",
  },
  {
    op: "taxOn",
    result: "Money",
    doc: "Tax on a base amount at the cart's rate, rounded half up to the cent.",
    args: { base: { kind: "expr", type: "Money" } },
    eval: (a, env) => applyRate(a.base as number, env.ctx.cart.taxBasisPoints),
    emit: (a) => `pd.applyRate(${a.base}, cart.taxBasisPoints)`,
  },
  {
    op: "discountOn",
    result: "Money",
    doc: "The cart's discount applied to a base amount (fixed or percent with cap), never more than the base.",
    args: { base: { kind: "expr", type: "Money" } },
    eval: (a, env) => discountOn(env.ctx.cart.discount, a.base as number),
    emit: (a) => `pd.discountOn(cart.discount, ${a.base})`,
  },
  {
    op: "plus",
    result: "Money",
    doc: "a + b",
    args: { a: { kind: "expr", type: "Money" }, b: { kind: "expr", type: "Money" } },
    eval: (a) => (a.a as number) + (a.b as number),
    emit: (a) => `(${a.a} + ${a.b})`,
  },
  {
    op: "minus",
    result: "Money",
    doc: "max(0, a - b)",
    args: { a: { kind: "expr", type: "Money" }, b: { kind: "expr", type: "Money" } },
    eval: (a) => Math.max(0, (a.a as number) - (a.b as number)),
    emit: (a) => `Math.max(0, ${a.a} - ${a.b})`,
  },
];

export const CART_LANGUAGE: Language<CartCtx> = {
  id: "cart.pricing",
  version: "1.0.0",
  rootType: "Bill",
  ops,
  limits: { maxDepth: 10, maxNodes: 30, maxOps: 2000 },
};

export const CART_PRELUDE = `const pd = {
  subtotal(cart: Cart): number {
    return cart.lines.reduce((s, l) => s + l.unitCents * l.qty, 0);
  },
  applyRate(amountCents: number, basisPoints: number): number {
    if (amountCents <= 0 || basisPoints <= 0) return 0;
    return Number((BigInt(amountCents) * BigInt(basisPoints) + 5000n) / 10000n);
  },
  discountOn(d: Discount, baseCents: number): number {
    if (baseCents <= 0) return 0;
    if (d.kind === "fixed") return Math.min(d.cents, baseCents);
    const raw = pd.applyRate(baseCents, d.basisPoints);
    return Math.min(d.capCents === null ? raw : Math.min(raw, d.capCents), baseCents);
  },
};`;

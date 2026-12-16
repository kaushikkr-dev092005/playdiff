/**
 * Cart: one business rule, "apply the discount and calculate tax".
 * All money is integer cents. Rounding is round-half-up on non-negative
 * amounts, computed with BigInt so large carts cannot overflow.
 * These are illustrative product policies, not tax advice.
 */
export type Line = { sku: string; name: string; unitCents: number; qty: number };
export type Discount = { kind: "fixed"; cents: number } | { kind: "percent"; basisPoints: number; capCents: number | null };
export type Receipt = { subtotal: number; discount: number; tax: number; total: number };
export type CartState = { lines: Line[]; discount: Discount; taxBasisPoints: number; receipt: Receipt | null };

export type CartAction =
  | { type: "setQty"; actor: string; sku: string; qty: number }
  | { type: "setUnit"; actor: string; sku: string; unitCents: number }
  | { type: "setTax"; actor: string; basisPoints: number }
  | { type: "setDiscount"; actor: string; discount: Discount }
  | { type: "checkout"; actor: string };

export type CartObservation = { receipt: Receipt | null };

export const MAX_CENTS = 10_000_000_00; // $10M per cart keeps every value a safe integer

/** round-half-up(amount * bp / 10000) for amount >= 0. */
export function applyRate(amountCents: number, basisPoints: number): number {
  if (amountCents <= 0 || basisPoints <= 0) return 0;
  const n = BigInt(amountCents) * BigInt(basisPoints);
  return Number((n + 5000n) / 10000n);
}

export function subtotalOf(lines: readonly Line[]): number {
  return lines.reduce((s, l) => s + l.unitCents * l.qty, 0);
}

export function discountOn(d: Discount, baseCents: number): number {
  if (baseCents <= 0) return 0;
  if (d.kind === "fixed") return Math.min(d.cents, baseCents);
  const raw = applyRate(baseCents, d.basisPoints);
  return Math.min(d.capCents === null ? raw : Math.min(raw, d.capCents), baseCents);
}

export type CartSpace = { actor: string; taxOptions: number[]; discountOptions: Discount[] };

export const DEFAULT_CART_SPACE: CartSpace = {
  actor: "You",
  taxOptions: [1000, 0, 825],
  discountOptions: [
    { kind: "fixed", cents: 1000 },
    { kind: "percent", basisPoints: 1000, capCents: 500 },
  ],
};

export function cartInitial(): CartState {
  return {
    lines: [{ sku: "kit-01", name: "Pit crew kit", unitCents: 10000, qty: 1 }],
    discount: { kind: "fixed", cents: 1000 },
    taxBasisPoints: 1000,
    receipt: null,
  };
}

export const money = (c: number) => (c < 0 ? "-" : "") + "$" + (Math.abs(c) / 100).toFixed(2);
export const pct = (bp: number) => `${(bp / 100).toFixed(bp % 100 ? 2 : 0)}%`;
export const describeDiscount = (d: Discount) =>
  d.kind === "fixed" ? `${money(d.cents)} off` : `${pct(d.basisPoints)} off${d.capCents !== null ? ` (max ${money(d.capCents)})` : ""}`;

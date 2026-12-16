// Pricing rule: which amount the discount and the tax apply to.
// Emitted by PlayDiff from a checked policy. Rule: bill(discountBase: subtotal, taxBase: minus(a: subtotal, b: discountOn(base: subtotal)))
import type { Cart, Discount } from "./types";

export const pd = {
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
};

export function bill(cart: Cart): { discountBase: number; taxBase: number } {
  return ({ discountBase: pd.subtotal(cart), taxBase: Math.max(0, pd.subtotal(cart) - pd.discountOn(cart.discount, pd.subtotal(cart))) });
}

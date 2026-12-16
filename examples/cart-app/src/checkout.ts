import type { Cart, Receipt } from "./types";
import { bill, pd } from "./rule";

/** Integer cents throughout; tax rounds half up (see rule.ts). */
export function checkout(cart: Cart): Receipt {
  const b = bill(cart);
  const subtotal = pd.subtotal(cart);
  const discount = pd.discountOn(cart.discount, b.discountBase);
  const tax = pd.applyRate(b.taxBase, cart.taxBasisPoints);
  return { subtotal, discount, tax, total: Math.max(0, subtotal - discount + tax) };
}

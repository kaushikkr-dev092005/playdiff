import { expect, it } from "vitest";
import { checkout } from "../src/checkout";

it("no tax: the discount simply comes off", () => {
  expect(checkout({ lines: [{ sku: "a", name: "a", unitCents: 10000, qty: 1 }], discount: { kind: "fixed", cents: 1000 }, taxBasisPoints: 0 }).total).toBe(9000);
});

it("no discount: tax on the subtotal", () => {
  expect(checkout({ lines: [{ sku: "a", name: "a", unitCents: 10000, qty: 1 }], discount: { kind: "fixed", cents: 0 }, taxBasisPoints: 1000 }).total).toBe(11000);
});

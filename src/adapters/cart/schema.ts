import { z } from "zod";
import { RECEIPT_FIELDS } from "./adapter.ts";

const cents = z.number().int().min(0).max(1e9);

export const DiscountSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fixed"), cents }).strict(),
  z.object({ kind: z.literal("percent"), basisPoints: z.number().int().min(0).max(10000), capCents: cents.nullable() }).strict(),
]);

export const CartSchema = z
  .object({
    lines: z
      .array(
        z
          .object({
            sku: z.string().regex(/^[a-z0-9-]{1,20}$/),
            name: z.string().max(40),
            unitCents: cents,
            qty: z.number().int().min(0).max(999),
          })
          .strict(),
      )
      .min(1)
      .max(5),
    discount: DiscountSchema,
    taxBasisPoints: z.number().int().min(0).max(5000),
    receipt: z.null(),
  })
  .strict();

const actor = z.string().max(40);
const CartActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("setQty"), actor, sku: z.string().max(40), qty: z.number().int().min(0).max(999) }).strict(),
  z.object({ type: z.literal("setUnit"), actor, sku: z.string().max(40), unitCents: z.number().int().min(0) }).strict(),
  z.object({ type: z.literal("setTax"), actor, basisPoints: z.number().int().min(0).max(5000) }).strict(),
  z.object({ type: z.literal("setDiscount"), actor, discount: DiscountSchema }).strict(),
  z.object({ type: z.literal("checkout"), actor }).strict(),
]);

const paths = new Set(RECEIPT_FIELDS.map((f) => `receipt.${f}`));

export function validateCartInner(initial: unknown, actions: unknown[], assertions: readonly { path: string }[]): string | null {
  if (!CartSchema.safeParse(initial).success) return "Invalid cart";
  const bad = actions.findIndex((a) => !CartActionSchema.safeParse(a).success);
  if (bad >= 0) return `Invalid cart action ${bad + 1}`;
  if (assertions.some((a) => !paths.has(a.path))) return "Invalid cart assertion: unknown receipt field";
  return null;
}

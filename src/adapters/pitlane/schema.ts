import { z } from "zod";
import type { PitAction, PitState } from "./model.ts";

const name = z
  .string()
  .min(1)
  .max(24)
  .regex(/^[\p{L}\p{N} _.'-]+$/u, "letters, numbers, spaces and . _ ' - only");
const id = z
  .string()
  .min(1)
  .max(32)
  .regex(/^[A-Za-z0-9_-]+$/, "letters, numbers, _ and - only");
const paint = z
  .string()
  .min(1)
  .max(16)
  .regex(/^[a-z]+$/);
const coord = z.number().int().min(0).max(2000);
const vec = z.object({ x: coord, y: coord }).strict();

export const PitObjectSchema = z.object({ id, label: z.string().max(4), position: vec, paint }).strict();

export const PitActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("setPosition"), actor: name, objectId: id, value: vec }).strict(),
  z.object({ type: z.literal("setPaint"), actor: name, objectId: id, value: paint }).strict(),
  z.object({ type: z.literal("undo"), actor: name }).strict(),
]);

export const PitInitialSchema = z
  .object({
    base: z.array(PitObjectSchema).min(1).max(4),
    objects: z.array(PitObjectSchema).min(1).max(4),
    history: z.array(z.never()).max(0),
    nextSeq: z.number().int().min(1).max(1),
    undos: z.number().int().min(0).max(0),
  })
  .strict();

export function validatePitInner(initial: unknown, actions: unknown[], assertions: readonly { path: string }[] = []): string | null {
  const i = PitInitialSchema.safeParse(initial);
  if (!i.success) return "Invalid starting state: " + i.error.issues[0]?.message;
  for (let k = 0; k < actions.length; k++) {
    const a = PitActionSchema.safeParse(actions[k]);
    if (!a.success) return `Invalid action ${k + 1}: ` + a.error.issues[0]?.message;
  }
  const paths = new Set(i.data.objects.flatMap((o) => [`${o.id}.position`, `${o.id}.paint`]));
  if (assertions.some((a) => !paths.has(a.path))) return "Invalid assertion: expected <object>.position or <object>.paint";
  return null;
}

export function asPit(initial: unknown, actions: unknown[]): { initial: PitState; actions: PitAction[] } {
  return { initial: PitInitialSchema.parse(initial) as unknown as PitState, actions: actions.map((a) => PitActionSchema.parse(a) as PitAction) };
}

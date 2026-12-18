import { z } from "zod";

const id = z.string().min(1).max(64);
const minutes = z.number().int().safe();

const CalStateSchema = z
  .object({
    title: z.string().max(200),
    occurrences: z
      .array(z.object({ id, seriesStart: minutes, start: minutes, durationMin: z.number().int().min(0).max(100_000) }).strict())
      .min(1)
      .max(200),
  })
  .strict();

const actor = z.string().max(40);
const CalActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("reschedule"), actor, id, start: minutes }).strict(),
  z.object({ type: z.literal("shiftFromHere"), actor, id, deltaMin: minutes }).strict(),
]);

export function validateCalendarInner(initial: unknown, actions: unknown[], assertions: readonly { path: string }[]): string | null {
  if (!CalStateSchema.safeParse(initial).success) return "Invalid calendar series";
  const bad = actions.findIndex((a) => !CalActionSchema.safeParse(a).success);
  if (bad >= 0) return `Invalid calendar action ${bad + 1}`;
  if (assertions.some((a) => !/^[^.]+\.start$/.test(a.path))) return "Invalid calendar assertion: expected <meeting>.start";
  return null;
}

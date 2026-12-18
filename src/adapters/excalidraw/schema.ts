import { z } from "zod";

const id = z.string().min(1).max(128);
const size = z.number().finite();

const ShapeSchema = z
  .object({
    id,
    label: z.string().max(64),
    type: z.enum(["rectangle", "ellipse", "diamond"]),
    x: size,
    y: size,
    width: size,
    height: size,
    backgroundColor: z.string().max(64),
    strokeColor: z.string().max(64),
    fillStyle: z.enum(["solid", "hachure", "cross-hatch"]),
    opacity: size,
    strokeWidth: size,
    locked: z.boolean(),
    isDeleted: z.boolean(),
    groupIds: z.array(id).max(64),
  })
  .strict();

const SceneSchema = z
  .object({
    elements: z.array(ShapeSchema).min(1).max(200),
    selected: z.array(id).max(200),
    nextId: z.number().int().min(0),
  })
  .strict();

const actor = z.string().max(40);
const ActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("addShape"), actor, backgroundColor: z.string().max(64), strokeColor: z.string().max(64) }).strict(),
  z.object({ type: z.literal("select"), actor, ids: z.array(id).max(200) }).strict(),
  z.object({ type: z.literal("selectSimilar"), actor }).strict(),
]);

export function isScene(value: unknown): boolean {
  return SceneSchema.safeParse(value).success;
}

export function validateExcalidrawInner(initial: unknown, actions: unknown[], assertions: readonly { path: string; expected?: unknown }[]): string | null {
  if (!isScene(initial)) return "Not an Excalidraw scene";
  const bad = actions.findIndex((a) => !ActionSchema.safeParse(a).success);
  if (bad >= 0) return `Invalid Excalidraw action ${bad + 1}`;
  if (assertions.some((a) => a.path !== "selected" || !z.array(id).safeParse(a.expected).success))
    return "Invalid Excalidraw assertion: expected a list of selected shape ids";
  return null;
}

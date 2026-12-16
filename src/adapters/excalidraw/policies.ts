import type { Expr } from "../../policies/language.ts";
import type { XState } from "./model.ts";

export const SAME_FILL: Expr = { op: "select", where: { op: "sameAs", field: "backgroundColor" } };
export const SAME_OUTLINE: Expr = { op: "select", where: { op: "sameAs", field: "strokeColor" } };

export const X_AUTHORED = [
  { id: "A", label: "Version A", assumption: "“Looks like this one” means the same fill color.", expr: SAME_FILL },
  { id: "B", label: "Version B", assumption: "“Looks like this one” means the same outline color.", expr: SAME_OUTLINE },
];

/**
 * Labeled negative control: selects a fixed list of element IDs that happens
 * to match the opening scene. It must fail as soon as IDs change.
 */
export function constantIdImpostor(ids: string[]) {
  return {
    id: "impostor",
    label: "Constant-ID impostor (negative control)",
    program: { kind: "native" as const, name: "constant-ids", run: (s: Readonly<XState>) => s.elements.filter((e) => ids.includes(e.id)).map((e) => e.id) },
  };
}

import { contentHash } from "../../engine/hash.ts";
import { emitExpression, renderProgram, validateProgram, type Expr } from "../../policies/language.ts";
import { UNDO_LANGUAGE, UNDO_PRELUDE } from "./language.ts";

/** Path of the policy module inside the example app. Fixed; never derived from input. */
export const UNDO_MODULE_PATH = "src/undo.ts";

export function policyHash(expr: Expr): string {
  return contentHash({ language: UNDO_LANGUAGE.id, version: UNDO_LANGUAGE.version, expr });
}

/**
 * Emits the standalone Undo module for examples/pitlane-app from a checked
 * program using fixed templates only. Throws if the program does not validate.
 */
export function emitUndoModule(expr: Expr): string {
  const v = validateProgram(UNDO_LANGUAGE, expr);
  if (!v.ok) throw new Error("refusing to emit an invalid policy: " + v.errors.join("; "));
  const body = emitExpression(UNDO_LANGUAGE, expr);
  const summary = renderProgram(expr).replace(/\*\//g, "* /");
  return `// Undo policy for the Pitlane board.
// Emitted by PlayDiff from a checked policy using fixed templates.
// Policy ${policyHash(expr).slice(0, 12)}: ${summary}
import type { Edit, UndoResult } from "./types";

${UNDO_PRELUDE}

export function undo(history: readonly Edit[], requester: string): UndoResult {
  void requester;
  return ${body};
}
`;
}

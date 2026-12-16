import ts from "typescript";
import type { Expr } from "../../src/policies/language.ts";
import { emitRuleModule } from "../../src/adapters/excalidraw/emit.ts";
import type { XShape } from "../../src/adapters/excalidraw/model.ts";

/**
 * Compiles the emitted rule module (our own fixed-template output, never model
 * text) so its behavior can be compared with the interpreter and the editor.
 */
export function compileRule(expr: Expr): (el: XShape, ref: XShape) => boolean {
  const src = emitRuleModule(expr).replace(/^import type .*$/m, "");
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod: { exports: Record<string, unknown> } = { exports: {} };
  new Function("module", "exports", js)(mod, mod.exports);
  return mod.exports.isSimilarElement as (el: XShape, ref: XShape) => boolean;
}

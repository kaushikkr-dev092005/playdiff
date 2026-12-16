/**
 * Regenerates the policy modules of the documented clean example bases from
 * the authored Version A of each app, plus package.json / tsconfig copies.
 */
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { emitUndoModule } from "../src/adapters/pitlane/emit.ts";
import { GLOBAL_UNDO } from "../src/adapters/pitlane/policies.ts";
import { emitCartRule } from "../src/adapters/cart/export.ts";
import { DISCOUNT_THEN_TAX } from "../src/adapters/cart/policies.ts";
import { emitCalRule } from "../src/adapters/calendar/export.ts";
import { SHIFT_EXCEPTION } from "../src/adapters/calendar/policies.ts";

writeFileSync("examples/pitlane-app/src/undo.ts", emitUndoModule(GLOBAL_UNDO));
for (const [dir, content] of [
  ["examples/cart-app", emitCartRule(DISCOUNT_THEN_TAX)],
  ["examples/calendar-app", emitCalRule(SHIFT_EXCEPTION)],
] as const) {
  mkdirSync(`${dir}/src`, { recursive: true });
  writeFileSync(`${dir}/src/rule.ts`, content);
  for (const f of ["tsconfig.json"]) copyFileSync(`examples/pitlane-app/${f}`, `${dir}/${f}`);
  const name = dir.split("/")[1];
  writeFileSync(
    `${dir}/package.json`,
    JSON.stringify(
      {
        name,
        version: "1.0.0",
        private: true,
        type: "module",
        scripts: { typecheck: "tsc --noEmit", test: "vitest run" },
        devDependencies: { typescript: "5.9.3", vitest: "5.1.2" },
      },
      null,
      2,
    ) + "\n",
  );
}
console.log("example bases regenerated");

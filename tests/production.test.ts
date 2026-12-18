/**
 * `npm start` must work after `npm ci --omit=dev`. Everything the server loads
 * at runtime therefore has to come from `dependencies`, including the loader.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { expect, it } from "vitest";

const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string>; dependencies: Record<string, string> };
const packageOf = (spec: string) =>
  spec
    .split("/")
    .slice(0, spec.startsWith("@") ? 2 : 1)
    .join("/");

/** Package names imported for their runtime value by `entry` or any local module it reaches. */
function runtimePackages(entry: string): Set<string> {
  const packages = new Set<string>();
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    for (const m of source.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/gm)) {
      const spec = m[1]!;
      if (spec.startsWith("node:")) continue;
      if (spec.startsWith(".")) {
        const target = resolve(dirname(file), spec);
        expect(existsSync(target), `${file} imports ${spec}`).toBe(true);
        visit(target);
      } else packages.add(packageOf(spec));
    }
  };
  visit(resolve(entry));
  return packages;
}

it("npm start only needs production dependencies", () => {
  const start = pkg.scripts.start!;
  const loaders = [...start.matchAll(/--import\s+(\S+)/g)].map((m) => packageOf(m[1]!));
  const needed = new Set([...loaders, ...runtimePackages("server/index.ts")]);
  expect(needed).toContain("tsx");
  expect(needed).toContain("openai");
  expect([...needed].filter((name) => !(name in pkg.dependencies))).toEqual([]);
});

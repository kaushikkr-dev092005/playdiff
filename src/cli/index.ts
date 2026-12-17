/**
 * playdiff CLI: init, doctor, compare, verify.
 *
 *   npm run playdiff -- doctor [excalidraw]
 *   npm run playdiff -- init <id> [--upstream <git-url>] [--commit <sha>]
 *   npm run playdiff -- compare excalidraw [--approve R,T --rule same-fill-and-outline]
 *   npm run playdiff -- verify excalidraw|pitlane
 *
 * Only trusted local checkouts are supported. Nothing here executes commands
 * from imported data or model responses; package-manager commands come from a
 * validated manifest allowlist.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { IntegrationManifest } from "../sdk/integration.ts";

const ROOT = resolve(".");
const [cmd, target = "excalidraw", ...rest] = process.argv.slice(2);

function tsx(script: string, args: string[]) {
  const r = spawnSync(process.execPath, ["--import", "tsx", script, ...args], {
    stdio: "inherit",
    env: { ...process.env, FIREWORKS_API_KEY: process.env.FIREWORKS_API_KEY ?? "" },
  });
  process.exit(r.status ?? 1);
}

function loc(dir: string): number {
  let n = 0;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) n += loc(p);
    else if (/\.(ts|tsx)$/.test(f))
      n += readFileSync(p, "utf8")
        .split("\n")
        .filter((l) => l.trim() && !l.trim().startsWith("//") && !l.trim().startsWith("*")).length;
  }
  return n;
}

function doctor(id: string) {
  const integrationDir = join(ROOT, "integrations", id === "excalidraw" ? "excalidraw" : id);
  const report: { check: string; ok: boolean; detail: string }[] = [];
  const add = (check: string, ok: boolean, detail: string) => report.push({ check, ok, detail });
  const mPath = join(integrationDir, "manifest.json");
  if (!existsSync(mPath)) {
    console.error(`No manifest at ${mPath}. Run: npm run playdiff -- init ${id}`);
    process.exit(1);
  }
  const parsed = IntegrationManifest.safeParse(JSON.parse(readFileSync(mPath, "utf8")));
  add("manifest valid", parsed.success, parsed.success ? mPath : parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  if (!parsed.success) return print(report, null);
  const m = parsed.data;
  const major = Number(process.versions.node.split(".")[0]);
  add("node version", major >= 22, `${process.version} (upstream requires ${m.upstream.node})`);
  const checkout = join(ROOT, ".work", id);
  const has = existsSync(join(checkout, ".git"));
  add("upstream checkout", has, has ? checkout : `missing: git clone ${m.upstream.url} ${checkout}`);
  if (has) {
    const g = (...a: string[]) => spawnSync("git", a, { cwd: checkout, encoding: "utf8" });
    const pinned = g("cat-file", "-e", `${m.upstream.commit}^{commit}`).status === 0;
    add("pinned commit present", pinned, m.upstream.commit);
    const head = g("rev-parse", "HEAD").stdout.trim();
    const dirty = g("status", "--porcelain").stdout.trim();
    add(
      "checkout state",
      true,
      `HEAD ${head.slice(0, 12)}${head === m.upstream.commit ? " (at pin)" : " (differs from pin; worktrees use the pin)"}; ${dirty ? "dirty: " + dirty.split("\n").length + " entries (not used; tests run on the clean pinned commit)" : "clean"}`,
    );
    const pmName = m.upstream.packageManager;
    const pkg = g("show", `${m.upstream.commit}:package.json`).stdout;
    add("package manager matches upstream", pkg.includes(`"packageManager": "${pmName}"`), pmName);
    for (const ip of m.insertionPoints) {
      const file = g("show", `${m.upstream.commit}:${ip.file}`).stdout;
      add(`insertion point ${ip.file}`, file.includes(ip.after), JSON.stringify(ip.after));
    }
    const conflicts = g("grep", "-l", "-i", "selectSimilar", m.upstream.commit, "--", "packages").stdout.trim();
    add("no existing equivalent feature", conflicts === "", conflicts || "none found");
  }
  const adapterLoc = existsSync(join(ROOT, "src/adapters/excalidraw")) && id === "excalidraw" ? loc(join(ROOT, "src/adapters/excalidraw")) : 0;
  const integrationLoc = loc(integrationDir);
  return print(report, { manifest: m, adapterLoc, integrationLoc });
}

function print(
  report: { check: string; ok: boolean; detail: string }[],
  extra: { manifest: IntegrationManifest; adapterLoc: number; integrationLoc: number } | null,
) {
  console.log("\nCompatibility report\n");
  for (const r of report) console.log(`${r.ok ? "ok  " : "FAIL"}  ${r.check}: ${r.detail}`);
  if (extra) {
    const m = extra.manifest;
    console.log(`\nFeature:      ${m.feature}`);
    console.log(`Supported:    ${m.supported}`);
    console.log(`Unsupported:  ${m.unsupported.join("; ")}`);
    console.log(
      `Selectors:    ${Object.entries(m.selectors)
        .map(([k, v]) => `${k}=${v}`)
        .join(", ")}`,
    );
    console.log(`Edits:        ${m.editablePaths.length} upstream paths (fixed, from the manifest)`);
    console.log(`Operations:   ${m.approvedOperations.join(", ")}`);
    console.log(`Commands:     install=${m.commands.install.join(" ")} | test=${m.commands.test.join(" ")} | typecheck=${m.commands.typecheck.join(" ")}`);
    console.log(`Adapter size: ${extra.adapterLoc} non-comment TS lines in src/adapters/${m.id.split("-")[0]}, ${extra.integrationLoc} in integrations/`);
    console.log(`Manual work:  register the action name, index export and en.json label (automated via insertion points); no menu/shortcut entry.`);
  }
  const ok = report.every((r) => r.ok);
  console.log(ok ? "\nReady." : "\nNot ready: fix the failing checks above.");
  process.exit(ok ? 0 : 1);
}

/** Value following `name` in the arguments, or undefined when the flag is absent. */
function option(name: string): string | undefined {
  const i = rest.indexOf(name);
  if (i < 0) return undefined;
  const value = rest[i + 1];
  if (value === undefined || value.startsWith("--")) {
    console.error(`${name} needs a value`);
    process.exit(1);
  }
  return value;
}

function init(id: string) {
  if (!/^[a-z0-9-]{2,40}$/.test(id)) {
    console.error("id: 2-40 lowercase letters, digits or -");
    process.exit(1);
  }
  const dir = join(ROOT, "integrations", id);
  if (existsSync(dir)) {
    console.error(`${dir} already exists`);
    process.exit(1);
  }
  const url = option("--upstream") ?? "https://github.com/OWNER/REPO";
  const commit = option("--commit") ?? "0".repeat(40);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "manifest.json"),
    JSON.stringify(
      {
        schema: "playdiff.integration/1",
        id,
        adapter: `${id}@0.1.0`,
        upstream: { name: id, url, commit, license: "CHECK", copyright: "CHECK", packageManager: "npm@10.0.0", node: ">=22" },
        feature: "Describe one behavior you want to compare",
        supported: "Describe the exact supported states",
        unsupported: ["List states you do not handle"],
        selectors: { state: "how the test reads observable state" },
        insertionPoints: [],
        editablePaths: ["src/feature.ts", "tests/feature.test.ts"],
        approvedOperations: [],
        commands: { install: ["npm", "ci"], test: ["npm", "exec", "vitest", "run"], typecheck: ["npm", "run", "typecheck"], suite: ["npm", "test"] },
      },
      null,
      2,
    ) + "\n",
  );
  writeFileSync(
    join(dir, "adapter.ts"),
    `import type { Adapter } from "../../src/engine/types.ts";
import { canonicalJson } from "../../src/engine/canonical.ts";
import type { Expr } from "../../src/policies/language.ts";

// 1. Model only the state your behavior reads and writes.
export type State = { items: { id: string; value: string }[] };
// 2. Semantic actions with absolute values; one "probe" runs the behavior under test.
export type Action = { type: "set"; actor: string; id: string; value: string } | { type: "probe"; actor: string };
// 3. The observable result compared across candidates.
export type Observation = { result: string[] };
export type Program = { kind: "policy"; expr: Expr };

export const adapter: Adapter<State, Action, Observation, Program> = {
  id: ${JSON.stringify(id)},
  version: ${JSON.stringify(id + "@0.1.0")},
  initial: () => ({ items: [] }),
  next: () => [],
  legal: () => true,
  step: (s) => s,
  observe: (s) => ({ result: s.items.map((i) => i.id) }),
  canonical: (o) => canonicalJson(o),
  describe: (a) => a.type,
  kind: (a) => (a.type === "probe" ? "probe" : "edit"),
  actionKey: (a) => canonicalJson(a),
};
`,
  );
  writeFileSync(
    join(dir, "example.test.ts"),
    `import { expect, it } from "vitest";
import { adapter } from "./adapter.ts";

it("starts empty", () => {
  expect(adapter.observe(adapter.initial(1))).toEqual({ result: [] });
});
`,
  );
  console.log(
    `Scaffolded ${dir}: manifest.json, adapter.ts, example.test.ts.\nNext: fill in the manifest, clone the upstream into .work/${id}, then run: npm run playdiff -- doctor ${id}`,
  );
}

switch (cmd) {
  case "doctor":
    doctor(target);
    break;
  case "init":
    init(target);
    break;
  case "compare":
    if (target !== "excalidraw") throw new Error("compare: only the verified excalidraw integration is wired");
    tsx("integrations/excalidraw/pipeline.ts", ["--compare-only", ...rest]);
    break;
  case "verify":
    if (target === "pitlane") tsx("scripts/verify-export.ts", rest);
    else if (target === "excalidraw") tsx("integrations/excalidraw/verify.ts", rest);
    else throw new Error("verify: pitlane or excalidraw");
    break;
  default:
    console.log("usage: playdiff <init|doctor|compare|verify> [target]");
    process.exit(cmd ? 1 : 0);
}

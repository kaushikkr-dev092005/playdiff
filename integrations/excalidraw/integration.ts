import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { sha256Hex } from "../../src/engine/hash.ts";
import type { Expr } from "../../src/policies/language.ts";
import {
  IntegrationManifest,
  type Integration,
  type NativeObservation,
  type NativeScene,
  type NativeTestRun,
  type Workspace,
} from "../../src/sdk/integration.ts";
import { createExcalidrawAdapter } from "../../src/adapters/excalidraw/adapter.ts";
import { SIMILAR_LANGUAGE } from "../../src/adapters/excalidraw/language.ts";
import { DEFAULT_X_SPACE } from "../../src/adapters/excalidraw/model.ts";
import { candidateFiles, emitNativeTest, emitObserverTest, X_PATHS } from "../../src/adapters/excalidraw/emit.ts";

export const ROOT = resolve(".");
export const WORK = join(ROOT, ".work");
export const UPSTREAM = join(WORK, "excalidraw");
/** Disposable worktrees live outside this repository so upstream tooling never sees PlayDiff config files. */
export const WORKTREES = process.env.PLAYDIFF_WORKTREES ?? join(tmpdir(), "playdiff-wt");
export const manifest = IntegrationManifest.parse(JSON.parse(readFileSync(join(ROOT, "integrations/excalidraw/manifest.json"), "utf8")));
export const SHA = manifest.upstream.commit;
const PM = manifest.upstream.packageManager; // e.g. pnpm@11.28.12

export type Run = { code: number; out: string; ms: number; timedOut: boolean };

export function runSync(cmd: string, args: string[], cwd: string, env: Record<string, string> = {}): Run {
  const t = Date.now();
  const r = spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    shell: process.platform === "win32" && cmd.endsWith(".cmd"),
    env: { ...process.env, FIREWORKS_API_KEY: "", CI: "1", FORCE_COLOR: "0", NO_COLOR: "1", ...env },
    maxBuffer: 64 * 1024 * 1024,
  });
  return { code: r.status ?? -1, out: (r.stdout ?? "") + (r.stderr ?? ""), ms: Date.now() - t, timedOut: false };
}

/** Async run with a hard timeout (kills the process tree on Windows). */
export function run(cmd: string, args: string[], cwd: string, timeoutMs: number, env: Record<string, string> = {}): Promise<Run> {
  return new Promise((res) => {
    const t = Date.now();
    const p = spawn(cmd, args, {
      cwd,
      shell: process.platform === "win32" && cmd.endsWith(".cmd"),
      env: { ...process.env, FIREWORKS_API_KEY: "", CI: "1", FORCE_COLOR: "0", NO_COLOR: "1", ...env },
    });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(p.pid), "/T", "/F"]);
      else p.kill("SIGKILL");
    }, timeoutMs);
    p.on("close", (code) => {
      clearTimeout(timer);
      res({ code: code ?? -1, out, ms: Date.now() - t, timedOut });
    });
  });
}

// Run npx through node directly (no shell), so arguments are never concatenated into a command line.
const NPX_CLI = join(dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js");
export const pm = (args: string[], cwd: string, timeoutMs: number, env: Record<string, string> = {}) =>
  existsSync(NPX_CLI) ? run(process.execPath, [NPX_CLI, "--yes", PM, ...args], cwd, timeoutMs, env) : run("npx", ["--yes", PM, ...args], cwd, timeoutMs, env);
export const git = (args: string[], cwd = UPSTREAM) => runSync("git", ["-c", "core.autocrlf=false", "-c", "core.longpaths=true", ...args], cwd);

export function upstreamFile(path: string): string {
  const r = git(["show", `${SHA}:${path}`]);
  if (r.code !== 0) throw new Error(`cannot read ${path} at ${SHA}: ${r.out.slice(0, 200)}`);
  return r.out;
}

export function baseFiles() {
  return { types: upstreamFile(X_PATHS.types), index: upstreamFile(X_PATHS.index), en: upstreamFile(X_PATHS.en) };
}

export function upstreamInfo() {
  const head = git(["rev-parse", "HEAD"]).out.trim();
  const has = git(["cat-file", "-e", `${SHA}^{commit}`]).code === 0;
  const porcelain = git(["status", "--porcelain"]).out.trim();
  const lock = upstreamFile("pnpm-lock.yaml");
  return {
    checkout: UPSTREAM,
    head,
    pinned: SHA,
    pinnedPresent: has,
    checkoutAtPin: head === SHA,
    checkoutDirty: porcelain.length > 0,
    dirtyEntries: porcelain ? porcelain.split(/\r?\n/).slice(0, 10) : [],
    testedBase: "clean pinned commit (fresh worktree); local changes in the checkout are not used",
    lockfileSha256: sha256Hex(lock),
    packageManager: PM,
    node: process.version,
  };
}

export function writeFiles(dir: string, files: Record<string, string>) {
  for (const [p, content] of Object.entries(files)) {
    if (p.includes("..") || p.startsWith("/")) throw new Error("refusing path " + p);
    const full = join(dir, p);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
}

export function parseVitestJson(file: string): { passed: number; failed: number; skipped: number; failedNames: string[]; failureMessages: string[] } {
  const j = JSON.parse(readFileSync(file, "utf8")) as {
    numPassedTests: number;
    numFailedTests: number;
    numPendingTests: number;
    numTodoTests?: number;
    testResults: { message?: string; assertionResults: { status: string; fullName: string; failureMessages: string[] }[] }[];
  };
  const failed = j.testResults.flatMap((f) => f.assertionResults.filter((a) => a.status === "failed"));
  const fileMessages = j.testResults.map((f) => f.message ?? "").filter(Boolean);
  return {
    passed: j.numPassedTests,
    failed: j.numFailedTests,
    skipped: j.numPendingTests + (j.numTodoTests ?? 0),
    failedNames: failed.map((a) => a.fullName),
    failureMessages: [...failed.flatMap((a) => a.failureMessages), ...fileMessages],
  };
}

export const excalidrawIntegration: Integration<unknown, unknown, unknown, unknown> = {
  manifest,
  adapter: createExcalidrawAdapter(DEFAULT_X_SPACE) as never,
  language: SIMILAR_LANGUAGE,

  async launch(label) {
    mkdirSync(WORKTREES, { recursive: true });
    const dir = join(WORKTREES, label);
    if (existsSync(dir)) {
      git(["worktree", "remove", "--force", dir]);
      rmSync(dir, { recursive: true, force: true });
    }
    git(["worktree", "prune"]);
    const add = git(["worktree", "add", "--detach", dir, SHA]);
    if (add.code !== 0) throw new Error("worktree add failed: " + add.out.slice(0, 400));
    const head = git(["rev-parse", "HEAD"], dir).out.trim();
    if (head !== SHA) throw new Error(`stale base: worktree at ${head}, expected ${SHA}`);
    const t = Date.now();
    const inst = await pm(manifest.commands.install.slice(1), dir, 15 * 60_000);
    if (inst.code !== 0) throw new Error("install failed: " + inst.out.slice(-800));
    return { dir, label, installMs: Date.now() - t };
  },

  applyCandidate(ws, expr: Expr) {
    writeFiles(ws.dir, candidateFiles(baseFiles(), expr));
  },

  async observe(ws, scenes: NativeScene[]) {
    writeFiles(ws.dir, { [X_PATHS.observer]: emitObserverTest() });
    const scenesFile = join(ws.dir, ".playdiff-scenes.json");
    const outFile = join(ws.dir, ".playdiff-observed.json");
    writeFileSync(scenesFile, JSON.stringify({ scenes }));
    rmSync(outFile, { force: true });
    const r = await pm(["exec", "vitest", "run", X_PATHS.observer], ws.dir, 10 * 60_000, { PLAYDIFF_SCENES: scenesFile, PLAYDIFF_OUT: outFile });
    // Remove instrumentation so it can never leak into a patch.
    rmSync(join(ws.dir, X_PATHS.observer), { force: true });
    if (!existsSync(outFile)) throw new Error("native observer produced no output:\n" + r.out.slice(-1500));
    return JSON.parse(readFileSync(outFile, "utf8")) as NativeObservation[];
  },

  emitNativeTest(decision) {
    return { path: X_PATHS.test, content: emitNativeTest(decision as Parameters<typeof emitNativeTest>[0]) };
  },

  async patch(files) {
    mkdirSync(WORKTREES, { recursive: true });
    const ws = join(WORKTREES, "patchgen");
    if (!existsSync(ws)) {
      const add = git(["worktree", "add", "--detach", ws, SHA]);
      if (add.code !== 0) throw new Error("worktree add failed: " + add.out);
    }
    git(["checkout", "--detach", "--force", SHA], ws);
    git(["clean", "-fdq"], ws);
    writeFiles(ws, files);
    git(["add", "-A"], ws);
    const diff = git(["diff", "--cached", "--no-color", "--no-ext-diff", SHA], ws);
    git(["reset", "-q", "--hard", SHA], ws);
    git(["clean", "-fdq"], ws);
    if (diff.code !== 0) throw new Error("git diff failed: " + diff.out);
    return diff.out;
  },

  async runNativeTest(ws, path): Promise<NativeTestRun> {
    const out = join(ws.dir, ".playdiff-vitest.json");
    rmSync(out, { force: true });
    const r = await pm(["exec", "vitest", "run", path, "--reporter=json", `--outputFile=${out}`], ws.dir, 10 * 60_000);
    if (r.timedOut) return { status: "timeout", passed: 0, failed: 0, skipped: 0, failedNames: [], ms: r.ms, excerpt: r.out.slice(-600) };
    if (!existsSync(out)) return { status: "fail-infra", passed: 0, failed: 0, skipped: 0, failedNames: [], ms: r.ms, excerpt: r.out.slice(-1200) };
    const j = parseVitestJson(out);
    const infra = j.failureMessages.some((m) =>
      /Cannot find module|Failed to (load|resolve)|SyntaxError|Transform failed|is not exported|ReferenceError/i.test(m),
    );
    const assertion = j.failed > 0 && j.failureMessages.every((m) => /AssertionError|expected .* to (deeply )?equal|toEqual/i.test(m));
    const status = j.failed === 0 && r.code === 0 ? "pass" : infra || !assertion ? "fail-infra" : "fail-assertion";
    return {
      status,
      passed: j.passed,
      failed: j.failed,
      skipped: j.skipped,
      failedNames: j.failedNames,
      ms: r.ms,
      excerpt: j.failureMessages.join("\n").slice(0, 1500),
    };
  },

  dispose(ws: Workspace) {
    git(["worktree", "remove", "--force", ws.dir]);
    rmSync(ws.dir, { recursive: true, force: true });
  },
};

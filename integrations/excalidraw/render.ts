/**
 * Renders final.patch in the real upstream Excalidraw app (its own Vite dev
 * server, from a fresh worktree of the pinned commit; no PlayDiff code, no
 * API key). Drives the editor through its dev-mode test hook (window.h),
 * runs the real Select similar action and saves a screenshot.
 *
 *   npx tsx integrations/excalidraw/render.ts [artifacts/excalidraw]
 */
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { excalidrawIntegration as X, git } from "./integration.ts";
import { FIVE_SHAPES } from "../../src/adapters/excalidraw/scenes.ts";

const dir = resolve(process.argv[2] ?? "artifacts/excalidraw");
const patch = readFileSync(join(dir, "patches", "final.patch"), "utf8");
const ws = await X.launch("render");
writeFileSync(join(ws.dir, ".final.patch"), patch);
if (git(["apply", join(ws.dir, ".final.patch")], ws.dir).code !== 0) throw new Error("final.patch does not apply");

const PORT = 3417;
const npxCli = join(dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js");
const server = spawn(process.execPath, [npxCli, "--yes", "pnpm@11.28.12", "exec", "vite", "--port", String(PORT), "--strictPort"], {
  cwd: join(ws.dir, "excalidraw-app"),
  env: { ...process.env, FIREWORKS_API_KEY: "", BROWSER: "none" },
});
let log = "";
server.stdout.on("data", (d) => (log += d));
server.stderr.on("data", (d) => (log += d));
const stop = () => {
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"]);
  else server.kill("SIGKILL");
};

const result: Record<string, unknown> = {
  at: new Date().toISOString(),
  url: `http://localhost:${PORT}/`,
  worktreeHead: git(["rev-parse", "HEAD"], ws.dir).out.trim(),
};
try {
  const t0 = Date.now();
  while (!/Local:|ready in/i.test(log)) {
    if (Date.now() - t0 > 240_000) throw new Error("upstream dev server did not start:\n" + log.slice(-1500));
    await new Promise((r) => setTimeout(r, 500));
  }
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.waitForFunction(() => !!(window as any).h?.app?.actionManager, null, { timeout: 180_000 });
  const rows = FIVE_SHAPES.elements.map((e, i) => ({ label: e.label, fill: e.backgroundColor, stroke: e.strokeColor, x: 290 + i * 170, y: 300 }));
  const setup = await page.evaluate((rows) => {
    const h = (window as any).h;
    // Inline anonymous callbacks only: named functions would pick up a bundler helper that does not exist in the page.
    const els = rows.map((r: (typeof rows)[number], i: number) => ({
      id: `shape-${r.label.toLowerCase()}-${Math.random().toString(36).slice(2, 8)}`,
      type: "rectangle",
      x: r.x,
      y: r.y,
      width: 130,
      height: 90,
      angle: 0,
      strokeColor: r.stroke,
      backgroundColor: r.fill,
      fillStyle: "solid",
      strokeWidth: 2,
      strokeStyle: "solid",
      roughness: 1,
      opacity: 100,
      groupIds: [],
      frameId: null,
      index: null,
      roundness: null,
      seed: i + 1,
      version: 1,
      versionNonce: i + 1,
      isDeleted: false,
      boundElements: null,
      updated: 1,
      link: null,
      locked: false,
    }));
    h.elements = els;
    h.setState({ selectedElementIds: { [els[0]!.id]: true } });
    return { registered: !!h.app.actionManager.actions.selectSimilar, ids: els.map((e) => e.id) };
  }, rows);
  // React applies state asynchronously: wait for the reference selection, then run the real action.
  await page.waitForFunction((id) => !!(window as any).h.state.selectedElementIds[id], setup.ids[0]!, { timeout: 10_000 });
  await page.screenshot({ path: join(dir, "upstream-render-before.png") });
  await page.evaluate(() => {
    const h = (window as any).h;
    h.app.actionManager.executeAction(h.app.actionManager.actions.selectSimilar, "api");
  });
  await page.waitForFunction(() => Object.keys((window as any).h.state.selectedElementIds).length > 1, null, { timeout: 10_000 }).catch(() => undefined);
  const selectedIds: string[] = await page.evaluate(() => {
    const s = (window as any).h.state.selectedElementIds;
    return Object.keys(s).filter((k) => s[k]);
  });
  const observed = { ...setup, selected: setup.ids.filter((id) => selectedIds.includes(id)).map((id) => id.split("-")[1]!.toUpperCase()) };
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(dir, "upstream-render.png") });
  await browser.close();
  Object.assign(result, { ok: observed.registered && JSON.stringify(observed.selected) === JSON.stringify(["R", "T"]), observed, pageErrors: errors });
} catch (e) {
  result.ok = false;
  result.error = String(e).slice(0, 2000);
} finally {
  stop();
  X.dispose(ws);
}
writeFileSync(join(dir, "upstream-render.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);

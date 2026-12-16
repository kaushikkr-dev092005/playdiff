/** Screenshots of the Excalidraw, Cart and Calendar flows. Usage: npx tsx scripts/screenshots-apps.ts [baseUrl] */
import { chromium, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";

const base = process.argv[2] ?? "http://localhost:5173";
const out = "artifacts/screenshots";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();

async function open(page: Page, app: string) {
  await page.goto(`${base}/?app=${app}`);
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise<void>((r) => {
      const q = indexedDB.deleteDatabase("playdiff");
      q.onsuccess = q.onerror = q.onblocked = () => r();
    });
  });
  await page.goto(`${base}/?app=${app}`);
}
const ready = (page: Page) =>
  page.waitForFunction(() => !(document.querySelector(".decide-btn") as HTMLButtonElement | null)?.disabled && !!document.querySelector(".decide-btn"), null, {
    timeout: 20000,
  });

for (const app of ["excalidraw", "cart", "calendar"]) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await open(page, app);
  await page.screenshot({ path: `${out}/${app}-1-start.png` });
  if (app === "excalidraw") {
    await page.getByRole("button", { name: "Blind challenge" }).click();
    await page.getByRole("button", { name: "Compare on this scene" }).click();
  } else {
    await page.getByRole("button", { name: "Find the disagreement" }).click();
  }
  await ready(page);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/${app}-2-disagreement.png`, fullPage: true });
  await page.getByRole("button", { name: "Neither — show me" }).click();
  if (app === "excalidraw") await page.getByRole("checkbox", { name: /^T,/ }).click();
  if (app === "cart") {
    await page.getByLabel("Expected Tax").fill("10.00");
    await page.getByLabel("Expected Discount").fill("11.00");
    await page.getByLabel("Expected Total").fill("99.00");
  }
  if (app === "calendar") await page.getByLabel("Expected time for occ-3").selectOption({ label: "12:00 UTC" });
  const rule = page.locator(".rule input[type=checkbox]").first();
  if (await rule.count()) await rule.check();
  await page.screenshot({ path: `${out}/${app}-3-correction.png`, fullPage: true });
  await page.getByRole("button", { name: "Turn this into a test" }).click();
  await page.waitForTimeout(2500);
  const ran = page.getByRole("button", { name: "Run held-out inputs" });
  if (await ran.count()) await ran.click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/${app}-4-result.png`, fullPage: true });
  console.log(app, errors.length ? errors.join(" | ") : "no console errors");
  await page.close();
}
await browser.close();

/**
 * Captures the main states at 1440×900, 390×844 and 360×800 into artifacts/screenshots.
 * Usage: start the app (npm run dev or npm start), then
 *   npx tsx scripts/screenshots.ts [baseUrl]
 */
import { chromium, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";

const base = process.argv[2] ?? "http://localhost:5173";
const out = "artifacts/screenshots";
mkdirSync(out, { recursive: true });

async function reset(page: Page, theme = "light") {
  await page.goto(base);
  await page.evaluate(async (t) => {
    localStorage.clear();
    localStorage.setItem("playdiff.theme", t);
    await new Promise<void>((r) => {
      const req = indexedDB.deleteDatabase("playdiff");
      req.onsuccess = req.onerror = req.onblocked = () => r();
    });
  }, theme);
  await page.goto(base);
}

const browser = await chromium.launch();
for (const [w, h, theme] of [
  [1440, 900, "light"],
  [390, 844, "light"],
  [360, 800, "light"],
  [1440, 900, "dark"],
] as const) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  const tag = `${w}x${h}${theme === "dark" ? "-dark" : ""}`;
  await reset(page, theme);
  await page.screenshot({ path: `${out}/${tag}-1-start.png`, fullPage: false });
  await page.getByRole("button", { name: "Find the disagreement" }).click();
  await page.getByRole("button", { name: "Keep A" }).waitFor();
  await page.waitForFunction(() => !(document.querySelector(".decide-btn") as HTMLButtonElement)?.disabled, null, { timeout: 15000 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${out}/${tag}-2-disagreement.png`, fullPage: true });
  if (theme === "dark") {
    await page.close();
    continue;
  }
  await page.getByRole("button", { name: "Neither — show me" }).click();
  const car = page.getByRole("button", { name: /^Car 07 at/ });
  await car.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/${tag}-3-correction.png`, fullPage: true });
  await page.getByRole("button", { name: "Turn this into a test" }).click();
  await page.locator(".verdict").waitFor();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/${tag}-4-repaired.png`, fullPage: true });
  await page.getByRole("button", { name: "Run the standard battery" }).click();
  await page.waitForTimeout(300);
  await page.locator("#break").screenshot({ path: `${out}/${tag}-5-break.png` });
  if (w === 1440) {
    await page.getByRole("button", { name: "Inspect test" }).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${out}/${tag}-6-inspector.png`, fullPage: false });
  }
  console.log(tag, errors.length ? "console errors: " + errors.join(" | ") : "no console errors");
  await page.close();
}
await browser.close();

import { expect, test } from "@playwright/test";
import { fresh } from "./helpers.ts";

const ready = async (page: import("@playwright/test").Page) => expect(page.getByRole("button", { name: "Keep A" })).toBeEnabled({ timeout: 15_000 });

test("Cart: A totals $99.00, B totals $100.00; Keep A locks the decision", async ({ page }) => {
  await fresh(page, "?app=cart");
  await page.getByRole("button", { name: "Find the disagreement" }).click();
  await ready(page);
  await expect(page.getByRole("img", { name: /Version A: total \$99\.00/ })).toBeVisible();
  await expect(page.getByRole("img", { name: /Version B: total \$100\.00/ })).toBeVisible();
  await page.getByRole("button", { name: "Keep A" }).click();
  await page.getByRole("button", { name: "Turn this into a test" }).click();
  await expect(page.locator(".verdict").getByText("Local assertion passed")).toBeVisible();
});

test("Calendar: three versions put the exception at 11:00, 12:00 and 10:00; a demonstration is repaired", async ({ page }) => {
  await fresh(page, "?app=calendar");
  await page.getByRole("button", { name: "Find the disagreement" }).click();
  await ready(page);
  await expect(page.getByRole("img", { name: /Version A:.*occ-3 Mon 12-21 11:00 UTC/ })).toBeVisible();
  await expect(page.getByRole("img", { name: /Version B:.*occ-3 Mon 12-21 12:00 UTC/ })).toBeVisible();
  await expect(page.getByRole("img", { name: /Version C:.*occ-3 Mon 12-21 10:00 UTC/ })).toBeVisible();
  await page.getByRole("button", { name: "Keep C" }).click();
  await page.getByRole("button", { name: "Turn this into a test" }).click();
  await expect(page.locator(".verdict").getByText("Local assertion passed")).toBeVisible();
});

test("Excalidraw: five-shape scene, reject both, select R and T, confirm the AND rule", async ({ page }) => {
  await fresh(page, "?app=excalidraw");
  await page.getByRole("button", { name: "Blind challenge" }).click();
  await page.getByRole("button", { name: "Compare on this scene" }).click();
  await ready(page);
  await expect(page.getByRole("img", { name: "Version A: selected R, F, T" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Version B: selected R, S, T" })).toBeVisible();
  await page.getByRole("button", { name: "Neither — show me" }).click();
  await page.getByRole("checkbox", { name: /^T,/ }).click();
  await page.getByLabel(/same fill AND the same outline/).check();
  await page.getByRole("button", { name: "Turn this into a test" }).click();
  await expect(page.getByText("Local assertion failed")).toHaveCount(2);
  await expect(page.locator(".verdict").getByText("Local assertion passed")).toBeVisible();
  await page.getByRole("button", { name: "Run held-out inputs" }).click();
  const table = page.getByRole("table", { name: "Fresh input results" });
  // Version C passes every held-out row; the constant-ID impostor fails once IDs change.
  await expect(table.locator("tbody tr td:nth-child(2).fail")).toHaveCount(0);
  await expect(table.locator("tbody tr").first().locator("td").last()).toHaveClass(/fail/);
});

for (const [app, button] of [
  ["cart", "Compare on this cart"],
  ["excalidraw", "Compare on this scene"],
] as const) {
  test(`${app}: a blind-challenge comparison survives a reload`, async ({ page }) => {
    await fresh(page, `?app=${app}`);
    await page.getByRole("button", { name: "Blind challenge" }).click();
    await page.getByRole("button", { name: button }).click();
    const keep = page.getByRole("button", { name: "Keep A" });
    await expect(keep).toBeEnabled({ timeout: 15_000 });
    const saved = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)!), `playdiff.session.v1.${app}`);
    await expect.poll(async () => (await saved()).phase).toBe("compare");
    const before = await saved();
    expect(before.maxEdits).toBe(0);
    await page.reload();
    await expect(keep).toBeVisible();
    expect(await saved()).toEqual(before);
  });
}

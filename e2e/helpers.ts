import { expect, type Page } from "@playwright/test";

export async function fresh(page: Page, query = "") {
  await page.goto("/" + query);
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise<void>((r) => {
      const req = indexedDB.deleteDatabase("playdiff");
      req.onsuccess = req.onerror = req.onblocked = () => r();
    });
  });
  await page.goto("/" + query);
}

export async function findDisagreement(page: Page) {
  await page.getByRole("button", { name: "Find the disagreement" }).click();
  // Autoplay follows the real events and freezes at the first difference.
  await expect(page.getByRole("button", { name: "Keep A" })).toBeEnabled({ timeout: 15_000 });
}

export async function moveCarLeftByKeyboard(page: Page) {
  const car = page.getByRole("button", { name: /^Car 07 at/ });
  await car.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+ArrowLeft");
  await expect(car).toHaveAccessibleName(/at left/);
}

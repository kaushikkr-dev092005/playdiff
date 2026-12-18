import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { findDisagreement, fresh, moveCarLeftByKeyboard } from "./helpers.ts";

test.describe("Pitlane opening interaction", () => {
  test("opens into the workbench and reaches the disagreement quickly", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    const t0 = Date.now();
    await fresh(page);
    await expect(page.getByLabel("Requirement")).toHaveValue("Add Undo to my shared design board.");
    await expect(page.getByText("LOCAL", { exact: true })).toBeVisible();
    await expect(page.getByRole("img", { name: /Starting state: car 07 at left, blue/ })).toBeVisible();
    await findDisagreement(page);
    const elapsed = Date.now() - t0;
    expect(elapsed).toBeLessThan(15_000);
    await expect(page.getByRole("img", { name: /Version A: car 07 at right, blue/ })).toBeVisible();
    await expect(page.getByRole("img", { name: /Version B: car 07 at left, blue/ })).toBeVisible();
    await expect(page.getByText("erases Mira’s edit").first()).toBeVisible();
    await expect(page.getByText("differs", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Neither — show me" })).toBeEnabled();
    await expect(page.getByText(/Shortest disagreement: 3 events/)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("Neither → demonstrate → test → repair → patch", async ({ page }) => {
    await fresh(page);
    await findDisagreement(page);
    await page.getByRole("button", { name: "Neither — show me" }).click();
    await moveCarLeftByKeyboard(page);
    await expect(page.locator("#correct").getByText("unchanged")).toBeVisible(); // paint stays orange, still constrained
    await page.getByRole("button", { name: "Turn this into a test" }).click();
    await expect(page.getByText("Local assertion failed")).toHaveCount(2);
    await expect(page.getByRole("cell", { name: "right" }).first()).toBeVisible();
    await expect(page.getByText("Local policy search", { exact: true })).toBeVisible();
    await expect(page.getByRole("img", { name: /Version C: car 07 at left, orange/ })).toBeVisible();
    await expect(page.locator(".verdict").getByText("Local assertion passed")).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download patch" }).click();
    const file = await (await download).path();
    const patch = await readFile(file!, "utf8");
    expect(patch).toContain("diff --git a/src/undo.ts b/src/undo.ts");
    expect(patch).toContain("it3.actor === requester");
    expect(patch).toContain("tests/playdiff/decision-");
    await expect(page.locator(".decisions li")).toHaveCount(1);
  });

  test("Keep A and Keep B lock decisions and export the selected implementation", async ({ page }) => {
    await fresh(page);
    await findDisagreement(page);
    await page.getByRole("button", { name: "Keep B" }).click();
    await page.getByRole("button", { name: "Turn this into a test" }).click();
    await expect(page.locator(".verdict").getByText("Local assertion passed")).toBeVisible();
    await expect(page.locator(".check.fail")).toHaveCount(1); // A fails B's locked result
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download patch" }).click();
    const patch = await readFile((await (await download).path())!, "utf8");
    expect(patch).toContain("pd.prefix(history");
  });

  test("an unsupported correction is reported, not snapped to a known answer", async ({ page }) => {
    await fresh(page);
    await findDisagreement(page);
    await page.getByRole("button", { name: "Neither — show me" }).click();
    const car = page.getByRole("button", { name: /^Car 07 at/ });
    await car.focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(car).toHaveAccessibleName(/\(540, 220\)/);
    await page.getByRole("button", { name: "Turn this into a test" }).click();
    await expect(page.getByRole("heading", { name: "No implementation found" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/No composition of the approved operations/)).toBeVisible();
  });

  test("a conflicting decision is shown side by side and needs an explicit revision", async ({ page }) => {
    await fresh(page);
    await findDisagreement(page);
    await page.getByRole("button", { name: "Keep A" }).click();
    await page.getByRole("button", { name: "Turn this into a test" }).click();
    await expect(page.locator(".decisions li")).toHaveCount(1);
    await page.getByRole("button", { name: "Back to the comparison" }).count();
    await page.getByRole("button", { name: "Start over" }).click();
    await findDisagreement(page);
    await page.getByRole("button", { name: "Keep B" }).click();
    await page.getByRole("button", { name: "Turn this into a test" }).click();
    await expect(page.getByRole("alert").getByText("This conflicts with an earlier decision")).toBeVisible();
    await expect(page.locator(".decisions li")).toHaveCount(1);
    await page.getByRole("button", { name: /Supersede the earlier decision/ }).click();
    await expect(page.locator(".verdict").getByText("Local assertion passed")).toBeVisible();
    await expect(page.locator(".decisions li")).toHaveCount(2);
    await expect(page.locator(".decisions li.superseded")).toHaveCount(1);
  });

  test("state survives a reload", async ({ page }) => {
    await fresh(page);
    await findDisagreement(page);
    await page.reload();
    await expect(page.getByRole("button", { name: "Keep A" })).toBeEnabled();
    await expect(page.getByRole("img", { name: /Version B/ })).toBeVisible();
  });

  test("try to break my choice: the impostor fails fresh inputs, C passes", async ({ page }) => {
    await fresh(page);
    await findDisagreement(page);
    await page.getByRole("button", { name: "Neither — show me" }).click();
    await moveCarLeftByKeyboard(page);
    await page.getByRole("button", { name: "Turn this into a test" }).click();
    await expect(page.locator(".verdict").getByText("Local assertion passed")).toBeVisible();
    await page.getByRole("button", { name: "Run the standard battery" }).click();
    const table = page.getByRole("table", { name: "Fresh input results" });
    await expect(table).toBeVisible();
    const rows = table.locator("tbody tr");
    await expect(rows).toHaveCount(5);
    // Column order: C, A, B, impostor. C passes every row.
    for (let i = 0; i < 5; i++) await expect(rows.nth(i).locator("td").nth(0)).toHaveText(/^pass/);
    await expect(table.locator("tbody tr td:nth-child(5).fail").first()).toBeVisible();
    await page.getByLabel("Rename You").fill("Zoë");
    await page.getByRole("button", { name: "Run these inputs" }).click();
    await expect(rows).toHaveCount(6);
  });

  test("blind challenge: a pasted trace where everyone agrees is not turned into a disagreement", async ({ page }) => {
    await fresh(page);
    await page.getByRole("button", { name: "Blind challenge" }).click();
    await page.getByText("Paste a trace as JSON").click();
    await page.getByLabel("Trace JSON").fill('[{"type":"setPaint","actor":"You","objectId":"car-07","value":"orange"},{"type":"undo","actor":"You"}]');
    await page.getByRole("button", { name: "Load", exact: true }).click();
    await page.getByRole("button", { name: "Compare on this trace" }).click();
    await expect(page.getByRole("status").filter({ hasText: "agree" })).toHaveCount(1);
    await page.getByLabel("Trace JSON").fill('[{"type":"rm -rf"}]');
    await page.getByRole("button", { name: "Load", exact: true }).click();
    await expect(page.getByText(/Not a valid trace/)).toBeVisible();
  });

  test("tampered decision imports are rejected", async ({ page }) => {
    await fresh(page);
    await page.locator('input[type="file"]').setInputFiles({
      name: "d.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ schema: "playdiff.decision/1", id: "0".repeat(64) })),
    });
    await expect(page.getByText(/Import rejected/)).toBeVisible();
  });
});

test.describe("mobile", () => {
  for (const size of [
    { width: 390, height: 844 },
    { width: 360, height: 800 },
  ]) {
    test(`no horizontal overflow at ${size.width}px and decisions stay reachable`, async ({ page }) => {
      await page.setViewportSize(size);
      await fresh(page);
      await findDisagreement(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      await expect(page.getByRole("button", { name: "Neither — show me" })).toBeVisible();
    });
  }
});

test.describe("damaged saved state", () => {
  const key = "playdiff.session.v1.pitlane";
  const damaged: [string, string][] = [
    ["not JSON", "{oops"],
    ["null", "null"],
    ["a session from another build", JSON.stringify({ requirement: "x", phase: "compare", search: { actions: [{}] } })],
    ["the right version, the wrong shape", JSON.stringify({ v: 1, requirement: "x", phase: "tested", search: 7 })],
  ];
  for (const [name, value] of damaged) {
    test(`${name} is discarded`, async ({ page }) => {
      await fresh(page);
      await page.addInitScript(
        ([k, v]) => {
          if (!sessionStorage.getItem("seeded")) {
            sessionStorage.setItem("seeded", "1");
            localStorage.setItem(k!, v!);
          }
        },
        [key, value],
      );
      await page.reload();
      await expect(page.getByRole("button", { name: "Find the disagreement" })).toBeVisible();
      await expect(page.getByText("Something went wrong")).toHaveCount(0);
    });
  }

  test("a well-formed session with actions the app cannot replay is discarded", async ({ page }) => {
    await fresh(page);
    await findDisagreement(page);
    await page.evaluate((k) => {
      const s = JSON.parse(localStorage.getItem(k)!);
      s.search.actions = [null];
      const bad = JSON.stringify(s);
      // The page saves its state on the way out, so plant the value after that.
      window.addEventListener("pagehide", () => localStorage.setItem(k, bad));
      localStorage.setItem(k, bad);
    }, key);
    await page.reload();
    await expect(page.getByRole("button", { name: "Find the disagreement" })).toBeVisible();
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  });

  test("a render error shows a reset button instead of a blank page", async ({ page }) => {
    await fresh(page);
    await expect(page.getByText("No locked decisions yet")).toBeVisible();
    await page.evaluate(async () => {
      const row = {
        schema: "playdiff.decision/1",
        id: "a".repeat(64),
        revision: 1,
        supersedes: null,
        adapter: { id: "pitlane", version: "pitlane@1.0.0" },
        requirement: "broken on purpose",
        initial: null,
        actions: [null],
        assertions: [{ path: "x", expected: 1 }],
        choice: { kind: "neither", candidateId: null },
        candidates: [],
        selected: null,
        rule: null,
        provenance: { mode: "local", source: "authored", requestedModel: null, returnedModel: null, generationMs: null, note: "" },
        baseFiles: {},
        testHash: null,
        createdAt: "2026-12-17",
      };
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("playdiff", 1);
        open.onupgradeneeded = () => open.result.createObjectStore("decisions", { keyPath: "id" });
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction("decisions", "readwrite");
          tx.objectStore("decisions").put(row);
          tx.objectStore("decisions").put({ id: "not-a-decision" });
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      });
    });
    await page.reload();
    // The row that fails the schema is skipped; the other one is listed and throws when opened.
    const rows = page.locator(".decisions > li");
    await expect(rows).toHaveCount(1);
    await rows.getByRole("button").click();
    await expect(page.getByRole("heading", { name: "Something went wrong in the workbench." })).toBeVisible();
    await page.getByRole("button", { name: "Reset and reload the workbench" }).click();
    await expect(page.getByRole("button", { name: "Find the disagreement" })).toBeVisible();
  });
});

test.describe("ambiguity", () => {
  async function repaired(page: import("@playwright/test").Page) {
    await fresh(page);
    await findDisagreement(page);
    await page.getByRole("button", { name: /Neither/ }).click();
    await moveCarLeftByKeyboard(page);
    await page.getByRole("button", { name: "Turn this into a test" }).click();
    await expect(page.getByText("Local assertion passed").last()).toBeVisible();
  }

  test("after a repair, a rival rule that also passes is offered as the next question", async ({ page }) => {
    await repaired(page);
    const panel = page.locator("#ambiguity");
    await expect(panel.getByRole("heading", { name: /don.t settle this yet/ })).toBeVisible({ timeout: 15_000 });
    await expect(panel.locator("tbody tr").first()).toBeVisible();

    await panel.getByRole("button", { name: "Decide this case" }).click();
    const keepMine = page.getByRole("button", { name: "Keep C" });
    await expect(keepMine).toBeEnabled({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Keep D" })).toBeEnabled();
    await expect(page.getByText("Also passes every test so far, with a different rule")).toBeVisible();

    await keepMine.click();
    await page.getByRole("button", { name: "Turn this into a test" }).click();
    await expect(page.getByText("Local assertion passed").last()).toBeVisible();
    await expect(page.getByText("Earlier decisions: 1/1")).toBeVisible();
    await expect(page.locator(".decisions > li")).toHaveCount(2);
  });

  test("keeping A and answering a follow-up leaves A and B in their original order", async ({ page }) => {
    await fresh(page);
    await findDisagreement(page);
    await page.getByRole("button", { name: "Keep A" }).click();
    await page.getByRole("button", { name: "Turn this into a test" }).click();
    await page.locator("#ambiguity").getByRole("button", { name: "Decide this case" }).click({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Keep A" })).toBeVisible();
    await page.getByRole("button", { name: "Find the disagreement" }).click();
    await expect(page.locator(".decide-btn")).toHaveText(["Keep A", "Keep B", /Neither/]);
  });

  test("a new search after a follow-up compares the original versions again", async ({ page }) => {
    await repaired(page);
    await page.locator("#ambiguity").getByRole("button", { name: "Decide this case" }).click({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Keep D" })).toBeVisible();
    await page.getByRole("button", { name: "Find the disagreement" }).click();
    await expect(page.getByRole("button", { name: "Keep A" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Keep B" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Keep D" })).toHaveCount(0);
  });
});

test("a repaired Neither decision can be exported and imported again", async ({ page }) => {
  await fresh(page);
  await findDisagreement(page);
  await page.getByRole("button", { name: /Neither/ }).click();
  await moveCarLeftByKeyboard(page);
  await page.getByRole("button", { name: "Turn this into a test" }).click();
  const rows = page.locator(".decisions > li");
  await expect(rows).toHaveCount(1);
  await rows.getByRole("button", { name: /Neither → Version C/ }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), rows.getByRole("button", { name: "Export JSON" }).click()]);
  const file = await download.path();
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(rows).toHaveCount(0);
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "decision.json", mimeType: "application/json", buffer: (await import("node:fs")).readFileSync(file) });
  await expect(page.getByText(/^Imported decision [0-9a-f]{12}\./)).toBeVisible();
  await expect(rows).toHaveCount(1);
});

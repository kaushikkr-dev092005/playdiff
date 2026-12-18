import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { classify, ProviderError, type ChatProvider } from "../server/nexus/provider.ts";
import { runSmoke, redactReport, smokeApps } from "../scripts/smoke-lib.ts";
import { SERVER_APPS } from "../server/nexus/apps.ts";
import { APPS } from "../src/studio/apps/registry.ts";

const KEY = "fw_TESTKEY0123456789abcdef";
const fixed = () => new Date("2026-12-18T10:00:00.000Z");

/** Answers each app's proposal request with that app's authored versions, found by the domain text in the prompt. */
const authored: ChatProvider = async ({ messages }) => {
  const text = messages.map((m) => m.content).join("\n");
  const app = APPS.find((a) => text.includes(JSON.stringify(SERVER_APPS[a.id]!.domain).slice(1, -1)));
  if (!app) throw new Error("no app recognised in the prompt");
  const programs = app.authored.map((c) => ({ assumption: c.assumption, observable: "x", program: c.expr }));
  return {
    content: JSON.stringify({ interpretations: programs, unsupported: null }),
    model: "accounts/test/models/mock",
    usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
  };
};

describe("smoke:live", () => {
  it("uses the same default requirement as each studio app", () => {
    const byId = (rows: [string, string][]) => Object.fromEntries(rows);
    expect(byId(smokeApps().map((a) => [a.id, a.requirement]))).toEqual(byId(APPS.map((a) => [a.id, a.defaultRequirement])));
  });

  it("covers all four apps and reports only what the provider returned", async () => {
    const report = await runSmoke({ provider: authored, model: "auto", now: fixed });
    expect(report.results.map((r) => [r.app, r.ok])).toEqual([
      ["pitlane", true],
      ["cart", true],
      ["calendar", true],
      ["excalidraw", true],
    ]);
    expect(report.maxCalls).toBe(8);
    expect(report.totals).toMatchObject({
      appsOk: 4,
      calls: 4,
      appsFailed: 0,
      promptTokens: 400,
      completionTokens: 80,
      totalTokens: 480,
      models: ["accounts/test/models/mock"],
    });
    for (const r of report.results) {
      expect(r.ok && r.proposals.every((p) => p.baselinePass)).toBe(true);
      expect(r.ok && r.disagreement).not.toBe("fewer than two baseline-passing proposals");
    }
    expect(report.note).toContain("4 of 4 apps returned valid proposals");
    expect(report.note).toContain("4 calls, 480 total tokens as reported by the provider");
    expect(report.note).toContain("not coding-agent use");
    expect(report.note).toMatch(/no cost or savings figure is estimated/);
  });

  it("records a failing app without stopping the others", async () => {
    let n = 0;
    const flaky: ChatProvider = (req) => (++n === 2 ? Promise.reject(new ProviderError("rate_limited", "slow down")) : authored(req));
    const report = await runSmoke({ provider: flaky, model: "auto", now: fixed });
    expect(report.results.map((r) => r.ok)).toEqual([true, false, true, true]);
    expect(report.totals).toMatchObject({ appsOk: 3, appsFailed: 1 });
  });

  it("never lets the key into the report, even when a provider echoes it", async () => {
    const leaky: ChatProvider = async () => {
      throw new Error(`request failed for ${KEY}`);
    };
    const report = redactReport(await runSmoke({ provider: leaky, model: "auto", now: fixed }), KEY);
    expect(JSON.stringify(report)).not.toContain(KEY);
    const dirty = { ...(await runSmoke({ provider: authored, model: "auto", now: fixed })), note: `oops ${KEY} and fw_ANOTHERKEY12345678` };
    expect(JSON.stringify(redactReport(dirty, KEY))).not.toMatch(/fw_[A-Za-z0-9_-]{8,}/);
  });

  it("refuses to run without a key and makes no call", () => {
    const cwd = mkdtempSync(join(tmpdir(), "playdiff-smoke-"));
    try {
      const tsx = import.meta.resolve("tsx");
      const r = spawnSync(process.execPath, ["--import", tsx, resolve("scripts/smoke-live.ts")], {
        cwd,
        encoding: "utf8",
        env: { ...process.env, FIREWORKS_API_KEY: "" },
      });
      expect(r.status).toBe(2);
      expect(r.stdout).toContain("UNVERIFIED");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  const malformed: ChatProvider = async () => ({
    content: "not json",
    model: "accounts/test/models/mock",
    usage: { prompt_tokens: 50, completion_tokens: 5, total_tokens: 55 },
  });

  it("counts the tokens of every call, including retries after a malformed reply", async () => {
    const seen = new Map<string, number>();
    const retried: ChatProvider = async (req) => {
      // A retry appends feedback to the prompt, so count per app rather than per prompt.
      const text = req.messages.map((m) => m.content).join("\n");
      const app = APPS.find((a) => text.includes(JSON.stringify(SERVER_APPS[a.id]!.domain).slice(1, -1)))!.id;
      const n = (seen.get(app) ?? 0) + 1;
      seen.set(app, n);
      return n === 1 ? malformed(req) : authored(req);
    };
    const report = await runSmoke({ provider: retried, model: "auto", now: fixed });
    expect(report.totals).toMatchObject({ appsOk: 4, calls: 8, promptTokens: 4 * (50 + 100), completionTokens: 4 * (5 + 20), totalTokens: 4 * (55 + 120) });
    for (const r of report.results) expect(r).toMatchObject({ calls: 2, usage: { total_tokens: 175 } });
  });

  it("counts calls and tokens even when every reply is malformed", async () => {
    const report = await runSmoke({ provider: malformed, model: "auto", now: fixed });
    expect(report.totals).toMatchObject({ appsOk: 0, appsFailed: 4, calls: 8, totalTokens: 8 * 55 });
    expect(report.results.every((r) => !r.ok && r.calls === 2 && r.usage?.total_tokens === 110)).toBe(true);
  });

  it("says so when the provider reports no token usage, instead of printing zero", async () => {
    const silent: ChatProvider = async (req) => ({ ...(await authored(req)), usage: null });
    const report = await runSmoke({ provider: silent, model: "auto", now: fixed });
    expect(report.totals).toMatchObject({ calls: 4, promptTokens: null, completionTokens: null, totalTokens: null });
    expect(report.note).toContain("the provider reported no token usage");
    expect(report.note).not.toContain("0 total tokens");
  });

  it("does not count an app that returned nothing usable as ok", async () => {
    const pitlaneOnly: ChatProvider = async (req) => authored({ ...req, messages: [{ role: "user", content: SERVER_APPS.pitlane!.domain }] });
    const report = await runSmoke({ provider: pitlaneOnly, model: "auto", now: fixed });
    expect(report.totals).toMatchObject({ appsOk: 1, appsFailed: 3 });
    expect(report.note).toContain("1 of 4 apps returned valid proposals");
  });

  it("removes fragments of a key cut short by truncation", () => {
    const report = { note: "partial fw_FAKEK and fw_ alone", results: [], totals: {} } as never;
    expect(JSON.stringify(redactReport(report, KEY))).not.toMatch(/fw_/);
  });

  it("classifies the SDK's timeout as a timeout", () => {
    expect(classify(Object.assign(new Error("Request timed out."), { name: "Error" })).type).toBe("timeout");
    expect(classify(new Error("boom")).type).toBe("provider");
  });
});

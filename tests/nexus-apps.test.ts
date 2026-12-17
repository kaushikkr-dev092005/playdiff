/** Live mode across every studio app, and the server-side repair cap. All with a mocked provider. */
import { describe, expect, it } from "vitest";
import { createNexusService, type Budget } from "../server/nexus/service.ts";
import { ProviderError, type ChatProvider } from "../server/nexus/provider.ts";
import { proposeMessages, repairMessages } from "../server/nexus/prompts.ts";
import { SERVER_APPS } from "../server/nexus/apps.ts";
import { APPS } from "../src/studio/apps/registry.ts";

const sig = () => new AbortController().signal;
const budget = (): Budget => ({ max: 1000, used: 0, maxConcurrent: 2, active: 0, maxRepairsPerDecision: 2 });
const make = (provider: ChatProvider, clock?: () => number) =>
  createNexusService({ provider, requestedModel: "mock", budget: budget(), timeoutMs: 1000, ...(clock ? { clock } : {}) });
const reply =
  (obj: unknown): ChatProvider =>
  async () => ({ content: JSON.stringify(obj), model: "mock", usage: null });

describe.each(APPS.map((a) => [a.id, a] as const))("live mode: %s", (id, app) => {
  it("is registered on the server with the same language the studio uses", () => {
    expect(SERVER_APPS[id]?.language).toBe(app.language);
  });

  it("returns that app's valid proposals", async () => {
    const svc = make(reply({ interpretations: app.authored.map((c) => ({ assumption: c.assumption, program: c.expr })), unsupported: null }));
    const r = await svc.propose({ appId: id, requirement: app.defaultRequirement, count: 2 }, sig());
    expect(r).toMatchObject({ ok: true, rejected: [] });
    expect(r.ok && r.proposals.map((p) => p.program)).toEqual(app.authored.map((c) => c.expr));
  });

  it("returns a valid repair", async () => {
    const svc = make(reply({ program: app.authored[0]!.expr, assumption: "x" }));
    const body = {
      appId: id,
      requirement: "r",
      previous: [],
      witness: { initial: {}, actions: [] },
      assertions: [{ path: "p", expected: 1 }],
      observed: {},
      locked: [],
      attempt: 1,
    };
    expect(await svc.repair(body, sig())).toMatchObject({ ok: true, program: app.authored[0]!.expr });
  });

  it("does not leak the app's reference solutions into prompts", () => {
    const body = { requirement: "r", previous: [], witness: { initial: {}, actions: [] }, assertions: [], observed: {}, locked: [] };
    const text = [...proposeMessages(SERVER_APPS[id]!, "r", 2), ...repairMessages(SERVER_APPS[id]!, body, null)].map((m) => m.content).join("\n");
    // The contract is embedded as JSON, so examples appear with escaped quotes. Check both forms, ignoring whitespace.
    const flat = (s: string) => s.replace(/\\"/g, '"').replace(/\s/g, "");
    for (const c of app.authored) expect(flat(text)).not.toContain(flat(JSON.stringify(c.expr)));
  });
});

describe("repair cap", () => {
  const program = SERVER_APPS.pitlane!.publicExamples[0]!.match(/\{.*\}/)![0];
  const ok: ChatProvider = async () => ({ content: `{"program":${program},"assumption":"x"}`, model: "mock", usage: null });
  const body = (expected: unknown, attempt = 1, requirement = "r") => ({
    appId: "pitlane",
    requirement,
    previous: [],
    witness: { initial: {}, actions: [{ type: "undo" }] },
    assertions: [{ path: "car-07.paint", expected }],
    observed: {},
    locked: [],
    attempt,
  });

  it("holds when the client keeps claiming this is attempt 1", async () => {
    let calls = 0;
    const svc = make(async (req) => (calls++, ok(req)));
    const answers = [];
    for (let i = 0; i < 25; i++) answers.push((await svc.repair(body("orange"), sig())).ok);
    expect(answers.filter(Boolean)).toHaveLength(2);
    expect(calls).toBe(2);
  });

  it("is not reset by rewording the requirement", async () => {
    const svc = make(ok);
    await svc.repair(body("orange", 1, "one"), sig());
    await svc.repair(body("orange", 1, "two"), sig());
    expect(await svc.repair(body("orange", 1, "three"), sig())).toMatchObject({ ok: false, error: { type: "quota" } });
  });

  it("holds against concurrent requests", async () => {
    let calls = 0;
    const svc = make(async (req) => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return ok(req);
    });
    await Promise.all(Array.from({ length: 10 }, () => svc.repair(body("orange"), sig())));
    expect(calls).toBeLessThanOrEqual(2);
  });

  it("does not let one client use up another client's attempts", async () => {
    const svc = make(ok);
    await svc.repair(body("orange"), sig(), "10.0.0.1");
    await svc.repair(body("orange"), sig(), "10.0.0.1");
    expect(await svc.repair(body("orange"), sig(), "10.0.0.1")).toMatchObject({ ok: false, error: { type: "quota" } });
    expect(await svc.repair(body("orange"), sig(), "10.0.0.2")).toMatchObject({ ok: true });
  });

  it("counts each decision separately", async () => {
    const svc = make(ok);
    await svc.repair(body("orange"), sig());
    await svc.repair(body("orange"), sig());
    expect(await svc.repair(body("blue"), sig())).toMatchObject({ ok: true });
  });

  it("gives the attempt back when the provider was unreachable", async () => {
    let down = true;
    const svc = make(async (req) => {
      if (down) throw new ProviderError("unreachable", "offline");
      return ok(req);
    });
    for (let i = 0; i < 5; i++) expect(await svc.repair(body("orange"), sig())).toMatchObject({ error: { type: "unreachable" } });
    down = false;
    expect(await svc.repair(body("orange"), sig())).toMatchObject({ ok: true });
  });

  it("opens again after the window has passed", async () => {
    let now = 0;
    const svc = make(ok, () => now);
    await svc.repair(body("orange"), sig());
    await svc.repair(body("orange"), sig());
    expect(await svc.repair(body("orange"), sig())).toMatchObject({ ok: false });
    now = 11 * 60_000;
    expect(await svc.repair(body("orange"), sig())).toMatchObject({ ok: true });
  });
});

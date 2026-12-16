import { describe, expect, it } from "vitest";
import { createNexusService, extractJson, type Budget } from "../server/nexus/service.ts";
import { ProviderError, type ChatProvider } from "../server/nexus/provider.ts";
import { proposeMessages } from "../server/nexus/prompts.ts";
import { SERVER_APPS } from "../server/nexus/apps.ts";
import { GLOBAL_UNDO, SELECTIVE_UNDO, SNAPSHOT_UNDO } from "../src/adapters/pitlane/policies.ts";
import { canonicalJson } from "../src/engine/canonical.ts";

const budget = (max = 10): Budget => ({ max, used: 0, maxConcurrent: 2, active: 0, maxRepairsPerDecision: 2 });
const reply =
  (obj: unknown, model = "accounts/fireworks/models/some-model"): ChatProvider =>
  async () => ({ content: JSON.stringify(obj), model, usage: { total_tokens: 42 } });
const sig = () => new AbortController().signal;
const req = { appId: "pitlane", requirement: "Add Undo to my shared design board.", count: 3 };

describe("Nexus service (offline, mocked provider)", () => {
  it("validates, dedupes and records provenance without inventing telemetry", async () => {
    const svc = createNexusService({
      provider: reply({
        interpretations: [
          { assumption: "global", observable: "x", program: GLOBAL_UNDO },
          { assumption: "same again", observable: "x", program: GLOBAL_UNDO },
          { assumption: "snapshot <b>bold</b>", observable: "y", program: SNAPSHOT_UNDO },
          { assumption: "bad", observable: "z", program: { op: "exec", cmd: "rm -rf /" } },
        ],
        unsupported: null,
      }),
      requestedModel: "auto",
      budget: budget(),
      timeoutMs: 1000,
    });
    const r = await svc.propose(req, sig());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposals).toHaveLength(2);
    expect(r.rejected).toHaveLength(2);
    expect(r.proposals[1]!.assumption).not.toContain("<");
    expect(r.provenance.requestedModel).toBe("auto");
    expect(r.provenance.returnedModel).toBe("accounts/fireworks/models/some-model");
    expect(r.provenance.usage).toEqual({ total_tokens: 42 });
  });

  it("retries once on malformed output, then reports it", async () => {
    let calls = 0;
    const svc = createNexusService({
      provider: async () => {
        calls++;
        return { content: "Sure! Here you go: not json", model: null, usage: null };
      },
      requestedModel: "auto",
      budget: budget(),
      timeoutMs: 1000,
    });
    const r = await svc.propose(req, sig());
    expect(calls).toBe(2);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.type).toBe("malformed");
      expect(r.provenance?.returnedModel).toBeNull();
    }
  });

  it("handles missing credentials, auth errors, quota, exhausted budget, cancellation and timeouts", async () => {
    const none = createNexusService({ provider: null, requestedModel: "auto", budget: budget(), timeoutMs: 1000 });
    expect((await none.propose(req, sig())) as { error: { type: string } }).toMatchObject({ ok: false, error: { type: "auth" } });

    const auth = createNexusService({
      provider: async () => {
        throw Object.assign(new Error("no"), { status: 401 });
      },
      requestedModel: "auto",
      budget: budget(),
      timeoutMs: 1000,
    });
    expect(await auth.propose(req, sig())).toMatchObject({ ok: false, error: { type: "auth" } });

    const quota = createNexusService({
      provider: async () => {
        throw new ProviderError("quota", "q");
      },
      requestedModel: "auto",
      budget: budget(),
      timeoutMs: 1000,
    });
    expect(await quota.propose(req, sig())).toMatchObject({ ok: false, error: { type: "quota" } });

    const exhausted = createNexusService({ provider: reply({ interpretations: [] }), requestedModel: "auto", budget: budget(0), timeoutMs: 1000 });
    expect(await exhausted.propose(req, sig())).toMatchObject({ ok: false, error: { type: "quota" } });

    const ac = new AbortController();
    const slow: ChatProvider = ({ signal }) => new Promise((_, rej) => signal.addEventListener("abort", () => rej(new Error("aborted"))));
    const cancel = createNexusService({ provider: slow, requestedModel: "auto", budget: budget(), timeoutMs: 5000 });
    const p = cancel.propose(req, ac.signal);
    ac.abort();
    expect(await p).toMatchObject({ ok: false, error: { type: "cancelled" } });

    const timeout = createNexusService({ provider: slow, requestedModel: "auto", budget: budget(), timeoutMs: 30 });
    expect(await timeout.propose(req, sig())).toMatchObject({ ok: false, error: { type: "timeout" } });
  });

  it("rejects unknown keys and oversize requests", async () => {
    const svc = createNexusService({ provider: reply({}), requestedModel: "auto", budget: budget(), timeoutMs: 1000 });
    expect(await svc.propose({ ...req, baseURL: "https://evil" }, sig())).toMatchObject({ ok: false, error: { type: "bad_request" } });
    expect(await svc.propose({ ...req, requirement: "x".repeat(600) }, sig())).toMatchObject({ ok: false, error: { type: "bad_request" } });
  });

  it("repair returns a validated program, re-asks on invalid ones, and caps attempts", async () => {
    let n = 0;
    const svc = createNexusService({
      provider: async () => {
        n++;
        return {
          content: JSON.stringify(
            n === 1 ? { program: { op: "replay", events: { op: "nope" } }, assumption: "x" } : { program: SELECTIVE_UNDO, assumption: "Undo only my edit" },
          ),
          model: "m",
          usage: null,
        };
      },
      requestedModel: "auto",
      budget: budget(),
      timeoutMs: 1000,
    });
    const body = {
      appId: "pitlane",
      requirement: "r",
      previous: [],
      witness: { initial: {}, actions: [] },
      assertions: [{ path: "car-07.paint", expected: "orange" }],
      observed: {},
      locked: [],
      attempt: 1,
    };
    const r = await svc.repair(body, sig());
    expect(r.ok && canonicalJson(r.program)).toBe(canonicalJson(SELECTIVE_UNDO));
    expect(n).toBe(2);
    expect(await svc.repair({ ...body, attempt: 3 }, sig())).toMatchObject({ ok: false, error: { type: "quota" } });
  });

  it("prompts carry the contract and requirement but no reference solutions or keys", () => {
    const msgs = proposeMessages(SERVER_APPS.pitlane!, "Add Undo", 3);
    const all = msgs.map((m) => m.content).join("\n");
    expect(all).toContain("actorIsRequester");
    expect(all).toContain('"Add Undo"');
    for (const ref of [GLOBAL_UNDO, SNAPSHOT_UNDO, SELECTIVE_UNDO]) expect(all).not.toContain(JSON.stringify(ref));
    expect(all).not.toMatch(/FIREWORKS_API_KEY|fw_[A-Za-z0-9]{10}/);
  });

  it("extracts JSON from fenced replies without evaluating anything", () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(() => extractJson("no json")).toThrow();
  });
});

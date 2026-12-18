import { z } from "zod";
import { validateProgram, type Expr } from "../../src/policies/language.ts";
import { contentHash } from "../../src/engine/hash.ts";
import { canonicalJson } from "../../src/engine/canonical.ts";
import { SERVER_APPS, type ServerApp } from "./apps.ts";
import { proposeMessages, repairMessages } from "./prompts.ts";
import { ProviderError, classify, type ChatProvider } from "./provider.ts";

export type Budget = { max: number; used: number; maxConcurrent: number; active: number; maxRepairsPerDecision: number };

export type ServiceConfig = {
  provider: ChatProvider | null;
  requestedModel: string;
  budget: Budget;
  timeoutMs: number;
  clock?: () => number;
  log?: (entry: Record<string, unknown>) => void;
};

const text = (n: number) => z.string().max(n);
export const ProposeRequest = z.object({ appId: text(40), requirement: z.string().min(3).max(500), count: z.number().int().min(2).max(3) }).strict();
export const RepairRequest = z
  .object({
    appId: text(40),
    requirement: z.string().min(1).max(500),
    previous: z.array(z.object({ assumption: text(400), program: z.unknown() }).strict()).max(4),
    witness: z.object({ initial: z.unknown(), actions: z.array(z.unknown()).max(64) }).strict(),
    assertions: z
      .array(z.object({ path: text(120), expected: z.unknown() }).strict())
      .min(1)
      .max(32),
    observed: z.record(text(40), z.unknown()),
    locked: z
      .array(
        z
          .object({ actions: z.array(z.unknown()).max(64), assertions: z.array(z.object({ path: text(120), expected: z.unknown() }).strict()).max(32) })
          .strict(),
      )
      .max(20),
    attempt: z.number().int().min(1).max(5),
  })
  .strict();

const ProposeReply = z.object({
  interpretations: z.array(z.object({ assumption: z.string().max(400), observable: z.string().max(400).optional().default(""), program: z.unknown() })).max(6),
  unsupported: z.string().max(400).nullable().optional(),
});
const RepairReply = z.object({
  program: z.unknown().nullable(),
  assumption: z.string().max(400).optional().default(""),
  conflict: z.string().max(400).nullable().optional(),
  unsupported: z.string().max(400).nullable().optional(),
});

/** Extracts the first JSON object from a model reply (tolerates code fences). Never evaluates anything. */
export function extractJson(content: string): unknown {
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = (fenced ? fenced[1]! : content).trim();
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("no JSON object in reply");
  return JSON.parse(body.slice(start, end + 1));
}

/** Escapes model commentary for display: plain text only, no markup. */
export function plain(s: string | null | undefined, max = 300): string {
  return (s ?? "")
    .replace(/[\u0000-\u001f<>]/g, " ")
    .slice(0, max)
    .trim();
}

const REPAIR_WINDOW_MS = 10 * 60_000;
const MAX_TRACKED_DECISIONS = 5000;
/** Failures where the provider did no work for us, so the attempt is given back. */
const REFUNDED = new Set(["auth", "quota", "rate_limited", "unreachable"]);

/**
 * Counts repair requests per client and decision (app, trace and demonstrated
 * result), so the cap does not depend on the attempt number the client sends,
 * and one visitor cannot use up another visitor's attempts.
 */
function createRepairLedger(max: number, clock: () => number) {
  const seen = new Map<string, { count: number; since: number }>();
  return {
    take(key: string): boolean {
      const now = clock();
      let entry = seen.get(key);
      if (entry && now - entry.since >= REPAIR_WINDOW_MS) {
        seen.delete(key); // re-inserted below, so eviction order follows the new window
        entry = undefined;
      }
      if (!entry) {
        if (seen.size >= MAX_TRACKED_DECISIONS) seen.delete(seen.keys().next().value!);
        entry = { count: 0, since: now };
        seen.set(key, entry);
      }
      if (entry.count >= max) return false;
      entry.count++;
      return true;
    },
    refund(key: string) {
      const entry = seen.get(key);
      if (entry && entry.count > 0) entry.count--;
    },
  };
}

export type Provenance = { requestedModel: string; returnedModel: string | null; durationMs: number; usage: Record<string, number> | null; attempts: number };

type Err = { ok: false; error: { type: string; message: string }; provenance?: Provenance };

export function createNexusService(cfg: ServiceConfig) {
  const clock = cfg.clock ?? (() => Date.now());
  const log = cfg.log ?? (() => {});
  const repairs = createRepairLedger(cfg.budget.maxRepairsPerDecision, clock);

  const status = () => ({
    live: {
      configured: !!cfg.provider,
      model: cfg.requestedModel,
      remaining: Math.max(0, cfg.budget.max - cfg.budget.used),
      max: cfg.budget.max,
      maxRepairsPerDecision: cfg.budget.maxRepairsPerDecision,
    },
  });

  const call = async (messages: Parameters<ChatProvider>[0]["messages"], signal: AbortSignal, maxTokens: number) => {
    if (!cfg.provider) throw new ProviderError("auth", "No FIREWORKS_API_KEY configured on the server");
    if (cfg.budget.used >= cfg.budget.max) throw new ProviderError("quota", "PlayDiff server call budget exhausted");
    if (cfg.budget.active >= cfg.budget.maxConcurrent) throw new ProviderError("rate_limited", "Too many concurrent requests");
    cfg.budget.used++;
    cfg.budget.active++;
    const timeout = AbortSignal.timeout(cfg.timeoutMs);
    const both = AbortSignal.any([signal, timeout]);
    try {
      return await cfg.provider({ messages, signal: both, maxTokens });
    } catch (e) {
      if (timeout.aborted && !signal.aborted) throw new ProviderError("timeout", `No reply within ${cfg.timeoutMs} ms`);
      throw classify(e, signal);
    } finally {
      cfg.budget.active--;
    }
  };

  const fail = (e: unknown, provenance?: Provenance): Err => {
    const pe = e instanceof ProviderError ? e : classify(e);
    log({ event: "nexus_error", type: pe.type });
    return { ok: false, error: { type: pe.type, message: pe.message }, ...(provenance ? { provenance } : {}) };
  };

  async function propose(raw: unknown, signal: AbortSignal) {
    const req = ProposeRequest.safeParse(raw);
    if (!req.success) return { ok: false as const, error: { type: "bad_request", message: req.error.issues[0]?.message ?? "invalid request" } };
    const app: ServerApp | undefined = SERVER_APPS[req.data.appId];
    if (!app) return { ok: false as const, error: { type: "bad_request", message: "unknown app" } };
    const messages = proposeMessages(app, req.data.requirement, req.data.count);
    const t0 = clock();
    let attempts = 0;
    let lastModel: string | null = null;
    let usage: Record<string, number> | null = null;
    let feedback = "";
    for (; attempts < 2;) {
      attempts++;
      let reply;
      try {
        reply = await call(feedback ? [...messages, { role: "user", content: feedback }] : messages, signal, 1800);
      } catch (e) {
        return fail(e, { requestedModel: cfg.requestedModel, returnedModel: lastModel, durationMs: clock() - t0, usage, attempts });
      }
      lastModel = reply.model;
      usage = (reply.usage as Record<string, number>) ?? null;
      let parsed: z.infer<typeof ProposeReply>;
      try {
        parsed = ProposeReply.parse(extractJson(reply.content));
      } catch (e) {
        feedback = `Your reply was not valid JSON for the schema (${plain((e as Error).message, 120)}). Reply with the JSON object only.`;
        log({ event: "nexus_malformed", attempt: attempts });
        continue;
      }
      const proposals: { assumption: string; observable: string; program: Expr; hash: string }[] = [];
      const rejected: { reason: string }[] = [];
      const seen = new Set<string>();
      for (const it of parsed.interpretations) {
        const v = validateProgram(app.language, it.program);
        if (!v.ok) {
          rejected.push({ reason: plain(v.errors.slice(0, 2).join("; "), 240) });
          continue;
        }
        const key = canonicalJson(it.program);
        if (seen.has(key)) {
          rejected.push({ reason: "identical to an earlier interpretation" });
          continue;
        }
        seen.add(key);
        proposals.push({
          assumption: plain(it.assumption, 200),
          observable: plain(it.observable, 200),
          program: it.program as Expr,
          hash: contentHash(it.program),
        });
      }
      const provenance: Provenance = { requestedModel: cfg.requestedModel, returnedModel: lastModel, durationMs: clock() - t0, usage, attempts };
      log({
        event: "nexus_propose",
        valid: proposals.length,
        rejected: rejected.length,
        model: lastModel,
        ms: provenance.durationMs,
        hashes: proposals.map((p) => p.hash.slice(0, 12)),
      });
      return {
        ok: true as const,
        proposals,
        rejected,
        unsupported: parsed.unsupported ? plain(parsed.unsupported) : null,
        provenance,
        payloadPreview: { appId: app.id, requirement: req.data.requirement, count: req.data.count },
      };
    }
    return {
      ok: false as const,
      error: { type: "malformed", message: "The model's reply was not valid JSON for the schema, twice." },
      provenance: { requestedModel: cfg.requestedModel, returnedModel: lastModel, durationMs: clock() - t0, usage, attempts },
    };
  }

  /** `client` identifies the caller for the per-decision cap; the HTTP server passes the remote address. */
  async function repair(raw: unknown, signal: AbortSignal, client = "local") {
    const req = RepairRequest.safeParse(raw);
    if (!req.success) return { ok: false as const, error: { type: "bad_request", message: req.error.issues[0]?.message ?? "invalid request" } };
    if (req.data.attempt > cfg.budget.maxRepairsPerDecision)
      return { ok: false as const, error: { type: "quota", message: `At most ${cfg.budget.maxRepairsPerDecision} repair attempts per decision` } };
    const app = SERVER_APPS[req.data.appId];
    if (!app) return { ok: false as const, error: { type: "bad_request", message: "unknown app" } };
    let key: string;
    try {
      key = contentHash({ client, app: app.id, witness: req.data.witness, assertions: req.data.assertions });
    } catch {
      return { ok: false as const, error: { type: "bad_request", message: "witness or assertions cannot be read" } };
    }
    if (!repairs.take(key))
      return {
        ok: false as const,
        error: {
          type: "quota",
          message: `At most ${cfg.budget.maxRepairsPerDecision} repair attempts per decision. Try again in ${REPAIR_WINDOW_MS / 60_000} minutes.`,
        },
      };
    const t0 = clock();
    let feedback: string | null = null;
    let lastModel: string | null = null;
    let usage: Record<string, number> | null = null;
    for (let attempts = 1; attempts <= 2; attempts++) {
      let reply;
      try {
        reply = await call(repairMessages(app, req.data, feedback), signal, 1200);
      } catch (e) {
        if (attempts === 1 && REFUNDED.has((e instanceof ProviderError ? e : classify(e)).type)) repairs.refund(key);
        return fail(e, { requestedModel: cfg.requestedModel, returnedModel: lastModel, durationMs: clock() - t0, usage, attempts });
      }
      lastModel = reply.model;
      usage = (reply.usage as Record<string, number>) ?? null;
      const provenance: Provenance = { requestedModel: cfg.requestedModel, returnedModel: lastModel, durationMs: clock() - t0, usage, attempts };
      let parsed: z.infer<typeof RepairReply>;
      try {
        parsed = RepairReply.parse(extractJson(reply.content));
      } catch (e) {
        feedback = `Reply was not valid JSON for the schema (${plain((e as Error).message, 120)}).`;
        continue;
      }
      if (parsed.program === null || parsed.program === undefined) {
        return {
          ok: true as const,
          program: null,
          assumption: plain(parsed.assumption),
          conflict: parsed.conflict ? plain(parsed.conflict) : null,
          unsupported: parsed.unsupported ? plain(parsed.unsupported) : "No program returned.",
          provenance,
        };
      }
      const v = validateProgram(app.language, parsed.program);
      if (!v.ok) {
        feedback = `The program failed validation: ${v.errors.slice(0, 3).join("; ")}`;
        continue;
      }
      log({ event: "nexus_repair", model: lastModel, ms: provenance.durationMs, hash: contentHash(parsed.program).slice(0, 12) });
      return { ok: true as const, program: parsed.program as Expr, assumption: plain(parsed.assumption), conflict: null, unsupported: null, provenance };
    }
    return {
      ok: false as const,
      error: { type: "malformed", message: "The model's repair was invalid twice." },
      provenance: { requestedModel: cfg.requestedModel, returnedModel: lastModel, durationMs: clock() - t0, usage, attempts: 2 },
    };
  }

  return { status, propose, repair };
}

/**
 * Live smoke test logic: one proposal request per app, checked the way the
 * studio checks it. Kept apart from the script so it can run against a mock
 * provider. The report holds sanitized provenance only, never the API key.
 */
import { createNexusService } from "../server/nexus/service.ts";
import type { ChatProvider } from "../server/nexus/provider.ts";
import { explore } from "../src/engine/explore.ts";
import { contentHash } from "../src/engine/hash.ts";
import type { Adapter } from "../src/engine/types.ts";
import { checkAll, type Case, type Observable } from "../src/export/assertions.ts";
import type { Expr } from "../src/policies/language.ts";
import { createPitlaneAdapter } from "../src/adapters/pitlane/adapter.ts";
import { baselineCases, pitObservable } from "../src/adapters/pitlane/checks.ts";
import { DEFAULT_SPACE } from "../src/adapters/pitlane/model.ts";
import { cartBaseline, cartObservable, createCartAdapter } from "../src/adapters/cart/adapter.ts";
import { DEFAULT_CART_SPACE } from "../src/adapters/cart/model.ts";
import { calBaseline, calObservable, createCalendarAdapter } from "../src/adapters/calendar/adapter.ts";
import { DEFAULT_CAL_SPACE } from "../src/adapters/calendar/model.ts";
import { createExcalidrawAdapter } from "../src/adapters/excalidraw/adapter.ts";
import { DEFAULT_X_SPACE } from "../src/adapters/excalidraw/model.ts";
import { xBaseline, xObservable } from "../src/adapters/excalidraw/scenes.ts";

type Program = { kind: "policy"; expr: Expr };

export type SmokeApp = {
  id: string;
  requirement: string;
  adapter: Adapter<any, any, any, Program>;
  observable: Observable<any>;
  baseline: readonly Case<any, any>[];
};

/** The requirement text matches each studio app's default; a test keeps them in step. */
export function smokeApps(): SmokeApp[] {
  return [
    {
      id: "pitlane",
      requirement: "Add Undo to my shared design board.",
      adapter: createPitlaneAdapter(DEFAULT_SPACE) as never,
      observable: pitObservable,
      baseline: baselineCases(DEFAULT_SPACE),
    },
    {
      id: "cart",
      requirement: "Apply the discount and calculate tax.",
      adapter: createCartAdapter(DEFAULT_CART_SPACE) as never,
      observable: cartObservable,
      baseline: cartBaseline(),
    },
    {
      id: "calendar",
      requirement: "Move this and all future meetings one hour later.",
      adapter: createCalendarAdapter(DEFAULT_CAL_SPACE) as never,
      observable: calObservable,
      baseline: calBaseline(DEFAULT_CAL_SPACE),
    },
    {
      id: "excalidraw",
      requirement: "Select shapes that look like this one.",
      adapter: createExcalidrawAdapter(DEFAULT_X_SPACE) as never,
      observable: xObservable,
      baseline: xBaseline(),
    },
  ];
}

export type Usage = { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };

export type AppResult =
  | {
      app: string;
      ok: true;
      /** Calls made for this app, and the tokens the provider reported across all of them (null if none reported usage). */
      calls: number;
      usage: Usage | null;
      provenance: { requestedModel: string; returnedModel: string | null; durationMs: number; attempts: number };
      proposals: { hash: string; baselinePass: boolean; assumption: string }[];
      rejected: number;
      unsupported: string | null;
      disagreement: { depth: number | null; explored: number; witness: string[] | null } | "fewer than two baseline-passing proposals";
    }
  | {
      app: string;
      ok: false;
      calls: number;
      usage: Usage | null;
      error: { type: string; message: string };
      provenance: { returnedModel: string | null; durationMs: number; attempts: number } | null;
    };

export type SmokeReport = {
  at: string;
  requestedModel: string;
  wallMs: number;
  maxCalls: number;
  results: AppResult[];
  /**
   * Counted by wrapping the provider, so every call is included, retries too. Token figures are what the provider
   * reported, and null when it reported none. Nothing here is estimated.
   * An app counts as ok only if it returned at least one valid proposal.
   */
  totals: {
    appsOk: number;
    appsFailed: number;
    calls: number;
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
    models: string[];
  };
  note: string;
};

type Meter = { calls: number; usage: Usage | null; models: Set<string> };
const newMeter = (): Meter => ({ calls: 0, usage: null, models: new Set() });

function record(m: Meter, reply: { model: string | null; usage: Usage | null }) {
  if (reply.model) m.models.add(reply.model);
  if (reply.usage) {
    const u = m.usage ?? {};
    m.usage = {
      prompt_tokens: (u.prompt_tokens ?? 0) + (reply.usage.prompt_tokens ?? 0),
      completion_tokens: (u.completion_tokens ?? 0) + (reply.usage.completion_tokens ?? 0),
      total_tokens: (u.total_tokens ?? 0) + (reply.usage.total_tokens ?? 0),
    };
  }
}

export async function runSmoke(opts: {
  provider: ChatProvider;
  model: string;
  apps?: SmokeApp[];
  now?: () => Date;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<SmokeReport> {
  const apps = opts.apps ?? smokeApps();
  const now = opts.now ?? (() => new Date());
  const maxCalls = apps.length * 2; // each proposal may be retried once on malformed output
  const all = newMeter();
  let current = newMeter();
  // The service keeps only the last attempt's usage, so every call is counted here instead.
  const metered: ChatProvider = async (req) => {
    all.calls++;
    current.calls++;
    const reply = await opts.provider(req);
    record(all, reply);
    record(current, reply);
    return reply;
  };
  const svc = createNexusService({
    provider: metered,
    requestedModel: opts.model,
    budget: { max: maxCalls, used: 0, maxConcurrent: 1, active: 0, maxRepairsPerDecision: 1 },
    timeoutMs: opts.timeoutMs ?? 60_000,
  });
  const signal = opts.signal ?? new AbortController().signal;
  const started = now();
  const results: AppResult[] = [];

  for (const app of apps) {
    current = newMeter();
    const r = await svc.propose({ appId: app.id, requirement: app.requirement, count: 3 }, signal);
    if (!r.ok) {
      results.push({
        app: app.id,
        ok: false,
        calls: current.calls,
        usage: current.usage,
        error: r.error,
        provenance: r.provenance ? { returnedModel: r.provenance.returnedModel, durationMs: r.provenance.durationMs, attempts: r.provenance.attempts } : null,
      });
      continue;
    }
    const cands = r.proposals.map((p, i) => ({ id: String.fromCharCode(65 + i), label: p.assumption, program: { kind: "policy" as const, expr: p.program } }));
    const baseline = cands.map((c) => {
      let pass = false;
      try {
        pass = checkAll(app.adapter, app.observable, app.baseline, c.program).pass;
      } catch {
        pass = false;
      }
      return { hash: contentHash(c.program.expr).slice(0, 12), baselinePass: pass, assumption: c.label.slice(0, 200) };
    });
    const passing = cands.filter((_, i) => baseline[i]!.baselinePass);
    let disagreement: Extract<AppResult, { ok: true }>["disagreement"] = "fewer than two baseline-passing proposals";
    if (passing.length >= 2) {
      const search = explore(app.adapter, passing, app.adapter.initial(1), {
        mode: "shortest",
        maxEdits: 3,
        maxProbes: 1,
        probeTerminal: true,
        nodeCap: 5000,
        timeBudgetMs: 2000,
      });
      disagreement = {
        depth: search.firstSeparatingDepth,
        explored: search.stats.nodes,
        witness: search.witnesses[0]?.actions.map((a) => app.adapter.describe(a)) ?? null,
      };
    }
    results.push({
      app: app.id,
      ok: true,
      calls: current.calls,
      usage: current.usage,
      provenance: {
        requestedModel: r.provenance.requestedModel,
        returnedModel: r.provenance.returnedModel,
        durationMs: r.provenance.durationMs,
        attempts: r.provenance.attempts,
      },
      proposals: baseline,
      rejected: r.rejected.length,
      unsupported: r.unsupported,
      disagreement,
    });
  }

  const usable = results.filter((r) => r.ok && r.proposals.length > 0);
  const totals = {
    appsOk: usable.length,
    appsFailed: results.length - usable.length,
    calls: all.calls,
    promptTokens: all.usage ? (all.usage.prompt_tokens ?? 0) : null,
    completionTokens: all.usage ? (all.usage.completion_tokens ?? 0) : null,
    totalTokens: all.usage ? (all.usage.total_tokens ?? 0) : null,
    models: [...all.models],
  };
  const at = now().toISOString();
  const tokens = totals.totalTokens === null ? "the provider reported no token usage" : `${totals.totalTokens} total tokens as reported by the provider`;
  return {
    at,
    requestedModel: opts.model,
    wallMs: now().getTime() - started.getTime(),
    maxCalls,
    results,
    totals,
    note:
      `Live smoke test on ${at.slice(0, 10)} (UTC): ${totals.appsOk} of ${results.length} apps returned valid proposals from the proposal service, requested model "${opts.model}"` +
      `${totals.models.length ? `, returned ${totals.models.map((m) => `"${m}"`).join(", ")}` : ""}, ${totals.calls} calls, ${tokens}. ` +
      "This is the product calling the provider at runtime. It is not coding-agent use, and no cost or savings figure is estimated here.",
  };
}

/** Removes anything that looks like a Fireworks key and refuses a report that contains the one in use. */
export function redactReport(report: SmokeReport, apiKey: string): SmokeReport {
  const scrub = (s: string) => s.replaceAll(apiKey, "[redacted]").replace(/fw_[A-Za-z0-9_-]*/g, "[redacted]");
  const clean = JSON.parse(scrub(JSON.stringify(report))) as SmokeReport;
  if (apiKey.length > 0 && JSON.stringify(clean).includes(apiKey)) throw new Error("refusing to write a report that contains the API key");
  return clean;
}

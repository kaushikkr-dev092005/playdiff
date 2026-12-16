import type { Expr } from "../policies/language.ts";

export type LiveStatus = {
  live: { configured: boolean; model: string; remaining: number; max: number; maxRepairsPerDecision: number };
  version: string;
};

export type LiveProvenance = {
  requestedModel: string;
  returnedModel: string | null;
  durationMs: number;
  usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null;
  attempts: number;
};

export type LiveError = { type: string; message: string };

export type ProposeResponse =
  | {
      ok: true;
      proposals: { assumption: string; observable: string; program: Expr }[];
      rejected: { reason: string }[];
      unsupported: string | null;
      provenance: LiveProvenance;
      payloadPreview: unknown;
    }
  | { ok: false; error: LiveError; provenance?: LiveProvenance };

export type RepairResponse =
  | { ok: true; program: Expr | null; assumption: string; conflict: string | null; unsupported: string | null; provenance: LiveProvenance }
  | { ok: false; error: LiveError; provenance?: LiveProvenance };

export async function fetchStatus(): Promise<LiveStatus | null> {
  try {
    const r = await fetch("/api/status");
    if (!r.ok) return null;
    return (await r.json()) as LiveStatus;
  } catch {
    return null;
  }
}

async function post<T>(path: string, body: unknown, signal: AbortSignal): Promise<T> {
  try {
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
    const j = (await r.json().catch(() => null)) as T | null;
    if (j) return j;
    return { ok: false, error: { type: "http", message: `Server returned ${r.status}` } } as T;
  } catch (e) {
    if ((e as Error).name === "AbortError") return { ok: false, error: { type: "cancelled", message: "Cancelled" } } as T;
    return { ok: false, error: { type: "unreachable", message: "Could not reach the PlayDiff server" } } as T;
  }
}

export const propose = (body: { appId: string; requirement: string; count: number }, signal: AbortSignal) =>
  post<ProposeResponse>("/api/nexus/propose", body, signal);

export const repair = (
  body: {
    appId: string;
    requirement: string;
    previous: { assumption: string; program: Expr }[];
    witness: { initial: unknown; actions: unknown[] };
    assertions: { path: string; expected: unknown }[];
    observed: Record<string, unknown>;
    locked: { actions: unknown[]; assertions: { path: string; expected: unknown }[] }[];
    attempt: number;
  },
  signal: AbortSignal,
) => post<RepairResponse>("/api/nexus/repair", body, signal);

/** Exactly what would leave the browser for a propose call (shown before sending). */
export function proposePreview(appId: string, requirement: string, count: number) {
  return { appId, requirement, count };
}

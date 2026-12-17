import { z } from "zod";
import { contentHash } from "../engine/hash.ts";
import { canonicalJson } from "../engine/canonical.ts";
import type { Assertion } from "./assertions.ts";

const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const shortText = (max: number) => z.string().max(max);

export const ProvenanceSchema = z
  .object({
    mode: z.enum(["local", "live", "recorded"]),
    /** Where the chosen implementation came from. */
    source: z.enum(["authored", "local-search", "nexus", "recorded"]),
    requestedModel: shortText(80).nullable(),
    returnedModel: shortText(120).nullable(),
    generationMs: z.number().nonnegative().nullable(),
    note: shortText(300),
  })
  .strict();

export const DecisionSchema = z
  .object({
    schema: z.literal("playdiff.decision/1"),
    id: hex64,
    revision: z.number().int().min(1).max(1000),
    supersedes: hex64.nullable(),
    adapter: z.object({ id: shortText(40), version: shortText(40) }).strict(),
    requirement: shortText(500),
    initial: z.unknown(),
    actions: z.array(z.unknown()).min(1).max(64),
    assertions: z
      .array(z.object({ path: shortText(120), expected: z.unknown() }).strict())
      .min(1)
      .max(32),
    choice: z.object({ kind: z.enum(["candidate", "neither"]), candidateId: shortText(40).nullable() }).strict(),
    candidates: z.array(z.object({ id: shortText(40), label: shortText(120), hash: hex64, assumption: shortText(400) }).strict()).max(8),
    selected: z
      .object({ id: shortText(40), label: shortText(120), hash: hex64 })
      .strict()
      .nullable(),
    rule: z
      .object({ id: shortText(80), text: shortText(300) })
      .strict()
      .nullable(),
    provenance: ProvenanceSchema,
    baseFiles: z.record(shortText(120), hex64),
    testHash: hex64.nullable(),
    createdAt: shortText(40),
  })
  .strict();

export type Decision = z.infer<typeof DecisionSchema>;
export type DecisionDraft = Omit<Decision, "id" | "schema">;

/** Identity is the canonical hash of the decision's content, excluding time. */
export function decisionId(d: Omit<Decision, "id" | "schema" | "createdAt" | "testHash">): string {
  return contentHash({ schema: "playdiff.decision/1", ...d });
}

export function finalizeDecision(draft: DecisionDraft): Decision {
  const { createdAt, testHash, ...rest } = draft;
  return { schema: "playdiff.decision/1", id: decisionId(rest), createdAt, testHash, ...rest };
}

export type ImportResult = { ok: true; decision: Decision; warnings: string[] } | { ok: false; error: string };

/** Parses untrusted decision JSON. The adapter validates the app-specific parts. */
export function parseDecision(
  text: string,
  expectedAdapter: { id: string; version: string },
  validateInner: (initial: unknown, actions: unknown[], assertions: Assertion[]) => string | null,
): ImportResult {
  if (text.length > 200_000) return { ok: false, error: "File is larger than 200 KB." };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: "Not valid JSON." };
  }
  const parsed = DecisionSchema.safeParse(raw);
  if (!parsed.success)
    return {
      ok: false,
      error:
        "Not a PlayDiff decision: " +
        parsed.error.issues
          .slice(0, 3)
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; "),
    };
  const d = parsed.data;
  if (d.adapter.id !== expectedAdapter.id) return { ok: false, error: `Decision is for adapter "${d.adapter.id}", not "${expectedAdapter.id}".` };
  const inner = validateInner(d.initial, d.actions, d.assertions);
  if (inner) return { ok: false, error: inner };
  const { id, schema: _s, createdAt: _c, testHash: _t, ...rest } = d;
  // A "neither" decision gets its id before any implementation exists; `selected` is attached once a repair passes.
  const matches = decisionId(rest) === id || (d.choice.kind === "neither" && decisionId({ ...rest, selected: null }) === id);
  if (!matches) return { ok: false, error: "Decision content does not match its hash." };
  const warnings: string[] = [];
  if (d.adapter.version !== expectedAdapter.version)
    warnings.push(
      `Adapter version mismatch: decision recorded with ${d.adapter.version}, this build is ${expectedAdapter.version}. Re-verify before trusting it.`,
    );
  return { ok: true, decision: d, warnings };
}

export type Conflict = { path: string; existing: unknown; incoming: unknown; existingId: string };

/** Same starting state and actions with different approved values on an overlapping field. */
export function findConflicts(incoming: { initial: unknown; actions: unknown[]; assertions: Assertion[] }, existing: readonly Decision[]): Conflict[] {
  const key = canonicalJson({ i: incoming.initial, a: incoming.actions });
  const out: Conflict[] = [];
  for (const d of existing) {
    if (canonicalJson({ i: d.initial, a: d.actions }) !== key) continue;
    for (const a of incoming.assertions) {
      const prev = d.assertions.find((x) => x.path === a.path);
      if (prev && canonicalJson(prev.expected ?? null) !== canonicalJson(a.expected ?? null))
        out.push({ path: a.path, existing: prev.expected, incoming: a.expected, existingId: d.id });
    }
  }
  return out;
}

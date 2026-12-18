import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { canonicalJson } from "../engine/canonical.ts";
import type { CaseResult } from "../export/assertions.ts";
import { parseDecision, type Conflict, type Decision } from "../export/decision.ts";
import { renderProgram, validateProgram } from "../policies/language.ts";
import type { StudioCandidate } from "./apps/types.ts";
import {
  assertionsFrom,
  baselineReport,
  buildDecision,
  candidateHash,
  checkCandidate,
  compareAuthoredTrace,
  decisionCase,
  findConflicts,
  replayFrames,
  runDiscovery,
  type AnyApp,
  type SearchSummary,
} from "./flow.ts";
import { Announcer, Badge, CodeBlock, FailureTable, fieldRows, OutcomeList, Section, Timeline, usePrefersReducedMotion } from "./parts.tsx";
import { clearDecisions, clearSession, loadDecisions, loadSession, saveDecision, saveSession } from "./store.ts";
import { buildBundle, downloadBlob, downloadText } from "./download.ts";
import * as live from "./live.ts";
import { GenericBreakPanel } from "./GenericBreakPanel.tsx";
import { AmbiguityPanel, type OpenQuestion } from "./AmbiguityPanel.tsx";
import { restoreSession, SESSION_VERSION } from "./session.ts";
import type { Mode } from "./App.tsx";

type Phase = "ready" | "compare" | "nodiff" | "assert" | "tested";
type Repair = {
  status: "searching" | "found" | "none" | "cancelled" | "error";
  source: "local-search" | "nexus";
  tried?: number;
  ms?: number;
  cutShort?: string | null;
  constraints?: number;
  message?: string;
  attempts?: number;
  provenance?: live.LiveProvenance | null;
};
type NoDiff = {
  explored: number;
  editNodes: number;
  probeNodes: number;
  cutShort: string | null;
  maxDepthReached: number;
  failures: { candidateId: string; reason: string }[];
  config: Record<string, unknown>;
};
type BaselineRow = ReturnType<typeof baselineReport>[number];
type PostCheck = { decision: CaseResult; locked: { id: string; pass: boolean }[]; baselinePass: boolean; baselineFailed: number; baselineTotal: number };

export type Session = {
  requirement: string;
  space: unknown;
  initial: unknown | null;
  maxEdits: number;
  seed: number;
  candidates: StudioCandidate[];
  baseline: BaselineRow[] | null;
  search: SearchSummary | null;
  noDiff: NoDiff | null;
  phase: Phase;
  frame: number;
  choice: Decision["choice"] | null;
  correction: unknown | null;
  selected: string[];
  ruleId: string | null;
  decision: Decision | null;
  test: { path: string; content: string; hash: string } | null;
  preChecks: { candidateId: string; result: CaseResult }[] | null;
  conflicts: Conflict[] | null;
  repair: Repair | null;
  proposal: StudioCandidate | null;
  post: PostCheck | null;
  liveNote: string | null;
  liveProvenance: live.LiveProvenance | null;
};

function freshSession(app: AnyApp): Session {
  return {
    requirement: app.defaultRequirement,
    space: app.defaultSpace,
    initial: null,
    maxEdits: (app.searchConfig.maxEdits as number) ?? 4,
    seed: 1,
    candidates: app.authored,
    baseline: null,
    search: null,
    noDiff: null,
    phase: "ready",
    frame: 0,
    choice: null,
    correction: null,
    selected: [],
    ruleId: null,
    decision: null,
    test: null,
    preChecks: null,
    conflicts: null,
    repair: null,
    proposal: null,
    post: null,
    liveNote: null,
    liveProvenance: null,
  };
}

const nowIso = () => new Date().toISOString();

export function Workbench({ app, mode, liveStatus, onMode }: { app: AnyApp; mode: Mode; liveStatus: live.LiveStatus | null; onMode: (m: Mode) => void }) {
  const [s, setS] = useState<Session>(() => restoreSession(app, loadSession(app.id)) ?? freshSession(app));
  const [playing, setPlaying] = useState(false);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [announce, setAnnounce] = useState("");
  const [inspector, setInspector] = useState<{ open: boolean; tab: string }>({ open: false, tab: "search" });
  const [busy, setBusy] = useState<string | null>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [showChallenge, setShowChallenge] = useState(false);
  const [openDecision, setOpenDecision] = useState<string | null>(null);
  const abortRef = useRef<{ aborted: boolean } | null>(null);
  const liveAbort = useRef<AbortController | null>(null);
  const reduced = usePrefersReducedMotion();
  const update = useCallback((p: Partial<Session>) => setS((prev) => ({ ...prev, ...p })), []);

  useEffect(() => saveSession(app.id, { ...s, v: SESSION_VERSION }), [app.id, s]);
  useEffect(() => {
    void loadDecisions(app.id).then(setDecisions);
  }, [app.id]);

  const adapter = useMemo(() => app.makeAdapter(s.space), [app, s.space]);
  const initial = s.initial ?? adapter.initial(s.seed);

  // ---------- replay ----------
  const shownCandidates = useMemo(() => {
    if (!s.search) return [] as StudioCandidate[];
    const ids = s.search.groups.flatMap((g) => g.candidateIds);
    return s.candidates.filter((c) => ids.includes(c.id));
  }, [s.search, s.candidates]);
  const frames = useMemo(
    () => (s.search ? replayFrames(app, s.space, s.search.initial, s.search.actions, shownCandidates) : []),
    [app, s.space, s.search, shownCandidates],
  );
  const proposalFrames = useMemo(
    () => (s.search && s.proposal ? replayFrames(app, s.space, s.search.initial, s.search.actions, [s.proposal])[0]! : null),
    [app, s.space, s.search, s.proposal],
  );
  const n = s.search?.actions.length ?? 0;

  useEffect(() => {
    if (!playing) return;
    if (s.frame >= n) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => update({ frame: s.frame + 1 }), reduced ? 250 : 800);
    return () => clearTimeout(t);
  }, [playing, s.frame, n, reduced, update]);

  // ---------- step 1: find the disagreement ----------
  const find = async (opts: { initial?: unknown; space?: unknown; maxEdits?: number } = {}) => {
    const space = opts.space ?? s.space;
    const maxEdits = opts.maxEdits ?? s.maxEdits;
    const start = opts.initial ?? s.initial ?? app.makeAdapter(space).initial(s.seed);
    // Rules introduced by a follow-up question belong to that question, not to a new search.
    let candidates = mode === "live" ? s.candidates : s.candidates.filter((c) => c.source !== "local-search");
    let liveNote: string | null = null;
    let liveProvenance: live.LiveProvenance | null = null;
    if (mode === "live") {
      setBusy("Asking Nexus for interpretations…");
      liveAbort.current = new AbortController();
      const r = await live.propose({ appId: app.id, requirement: s.requirement, count: 3 }, liveAbort.current.signal);
      setBusy(null);
      if (!r.ok) {
        update({
          liveNote: `Live proposal failed (${r.error.type}): ${r.error.message}. The local comparison is unchanged.`,
          liveProvenance: r.provenance ?? null,
        });
        setAnnounce("Live proposal failed");
        return;
      }
      liveProvenance = r.provenance;
      const valid = r.proposals.filter((p) => validateProgram(app.language, p.program).ok);
      candidates = valid.map((p, i) => ({
        id: String.fromCharCode(65 + i),
        label: `Version ${String.fromCharCode(65 + i)}`,
        assumption: p.assumption,
        expr: p.program,
        source: "nexus" as const,
      }));
      const distinct = new Set(candidates.map((c) => canonicalJson(c.expr))).size;
      liveNote =
        `Nexus returned ${r.proposals.length} proposal(s), ${valid.length} valid, ${distinct} distinct program(s)` +
        (r.rejected.length ? `; ${r.rejected.length} rejected by the validator` : "") +
        (r.unsupported ? `. Model said: ${r.unsupported}` : "") +
        ".";
      if (candidates.length < 2) {
        update({ candidates, liveNote: liveNote + " Need at least two valid interpretations to compare.", liveProvenance, phase: "ready", search: null });
        return;
      }
    }
    const base = baselineReport(app, space, candidates);
    const passing = candidates.filter((c) => base.find((b) => b.candidateId === c.id)?.pass);
    abortRef.current = { aborted: false };
    const r = runDiscovery(app, space, passing.length >= 2 ? passing : candidates, { initial: start, config: { maxEdits }, signal: abortRef.current });
    const common = {
      candidates,
      baseline: base,
      liveNote,
      liveProvenance,
      space,
      initial: opts.initial ?? s.initial,
      maxEdits,
      frame: 0,
      choice: null,
      correction: null,
      selected: [],
      ruleId: null,
      decision: null,
      test: null,
      preChecks: null,
      conflicts: null,
      repair: null,
      proposal: null,
      post: null,
    };
    if ("none" in r) {
      update({ ...common, search: null, noDiff: r, phase: "nodiff" });
      setAnnounce("No difference found within these bounds");
    } else {
      update({ ...common, search: r, noDiff: null, phase: "compare" });
      setPlaying(true);
      setAnnounce(`Disagreement found after ${r.actions.length} events`);
    }
  };

  // ---------- step 2: choose ----------
  const finalObserved = (id: string) => s.search!.groups.find((g) => g.candidateIds.includes(id))?.observed;
  const preProbeState = frames[0]?.[n - 1];
  const preProbeObserved = preProbeState ? adapter.observe(preProbeState) : null;
  const probeActor = s.search ? ((s.search.actions[n - 1] as { actor?: string }).actor ?? null) : null;

  const keep = (id: string) => {
    const obs = finalObserved(id);
    update({ choice: { kind: "candidate", candidateId: id }, correction: obs, selected: app.observable.paths(obs), phase: "assert", ruleId: null });
    setAnnounce(`Keeping ${id}. Review the assertion.`);
  };
  const neither = () => {
    const start =
      preProbeObserved && app.correctionStart
        ? app.correctionStart(
            preProbeObserved,
            shownCandidates.map((c) => finalObserved(c.id)),
          )
        : preProbeObserved;
    update({
      choice: { kind: "neither", candidateId: null },
      correction: start,
      selected: start ? app.observable.paths(start) : [],
      phase: "assert",
      ruleId: null,
    });
    setAnnounce("Show the expected result on the canvas");
  };

  // ---------- step 3: assertion → test ----------
  const assertions = s.correction ? assertionsFrom(app, s.correction, s.selected) : [];
  const rules = s.search && s.correction && assertions.length ? app.rulesFor(s.search.initial, s.search.actions, assertions) : [];
  const activeDecisions = decisions.filter((d) => !decisions.some((x) => x.supersedes === d.id));

  const turnIntoTest = (supersede: Decision | null = null) => {
    if (!s.search || !s.choice || !assertions.length) return;
    const conflicts = findConflicts(
      { initial: s.search.initial, actions: s.search.actions, assertions },
      supersede ? activeDecisions.filter((d) => d.id !== supersede.id) : activeDecisions,
    );
    if (conflicts.length) {
      update({ conflicts });
      setAnnounce("This answer conflicts with an earlier decision");
      return;
    }
    const chosen = s.choice.kind === "candidate" ? (s.candidates.find((c) => c.id === s.choice!.candidateId) ?? null) : null;
    const rule = rules.find((r) => r.id === s.ruleId) ?? null;
    const d = buildDecision({
      app,
      requirement: s.requirement,
      initial: s.search.initial,
      actions: s.search.actions,
      assertions,
      choice: s.choice,
      candidates: shownCandidates,
      selected: chosen,
      rule,
      provenance: {
        mode,
        source: chosen ? chosen.source : mode === "live" ? "nexus" : "local-search",
        requestedModel: mode === "live" ? (s.liveProvenance?.requestedModel ?? liveStatus?.live.model ?? "auto") : null,
        returnedModel: s.liveProvenance?.returnedModel ?? null,
        generationMs: s.liveProvenance?.durationMs ?? null,
        note:
          mode === "local"
            ? "Local example: authored policies, deterministic discovery, local policy search."
            : mode === "live"
              ? "Live Nexus"
              : "Recorded session; verification rerun locally.",
      },
      revision: supersede ? supersede.revision + 1 : 1,
      supersedes: supersede?.id ?? null,
      now: nowIso(),
    });
    const files = app.exportFiles(app.baseFiles, d, null);
    const c = decisionCase(d);
    const preChecks = shownCandidates.map((cand) => ({ candidateId: cand.id, result: checkCandidate(app, s.space, [c], cand.expr)[0]! }));
    update({
      decision: { ...d, testHash: files.test.hash },
      test: files.test,
      preChecks,
      conflicts: null,
      phase: "tested",
      proposal: chosen,
      repair: null,
      post: null,
    });
    if (chosen) {
      finishWith(d, chosen, files.test.hash);
    } else {
      void runRepair({ ...d, testHash: files.test.hash }, preChecks);
    }
  };

  const postCheck = (d: Decision, cand: StudioCandidate): PostCheck => {
    const mine = checkCandidate(app, s.space, [decisionCase(d)], cand.expr)[0]!;
    const locked = activeDecisions
      .filter((x) => x.id !== d.id && x.id !== d.supersedes)
      .map((x) => ({ id: x.id, pass: checkCandidate(app, s.space, [decisionCase(x)], cand.expr)[0]!.pass }));
    const b = baselineReport(app, s.space, [cand])[0]!;
    return { decision: mine, locked, baselinePass: b.pass, baselineFailed: b.failed, baselineTotal: b.total };
  };

  const finishWith = (d: Decision, cand: StudioCandidate, testHash: string) => {
    const post = postCheck(d, cand);
    const ok = post.decision.pass && post.baselinePass && post.locked.every((l) => l.pass);
    const finalD: Decision = { ...d, testHash, selected: { id: cand.id, label: cand.label, hash: candidateHash(app.language, cand.expr) } };
    update({ post, proposal: cand, decision: finalD });
    if (ok) {
      void saveDecision(finalD).then(() => loadDecisions(app.id).then(setDecisions));
      setAnnounce(`${cand.label} passes. Decision locked.`);
    } else setAnnounce(`${cand.label} does not satisfy every check`);
  };

  const runRepair = async (d: Decision, preChecks: { candidateId: string; result: CaseResult }[]) => {
    const others = activeDecisions.filter((x) => x.id !== d.id && x.id !== d.supersedes);
    if (mode === "live") {
      liveAbort.current = new AbortController();
      update({ repair: { status: "searching", source: "nexus", attempts: 0 } });
      const max = liveStatus?.live.maxRepairsPerDecision ?? 2;
      let lastObserved: Record<string, unknown> = {};
      for (const c of preChecks) lastObserved[c.candidateId] = c.result.failures;
      for (let attempt = 1; attempt <= max; attempt++) {
        setBusy(`Asking Nexus for a repair (attempt ${attempt} of ${max})…`);
        const r = await live.repair(
          {
            appId: app.id,
            requirement: d.requirement,
            previous: shownCandidates.map((c) => ({ assumption: c.assumption, program: c.expr })),
            witness: { initial: d.initial, actions: d.actions },
            assertions: d.assertions,
            observed: lastObserved,
            locked: others.map((x) => ({ actions: x.actions, assertions: x.assertions })),
            attempt,
          },
          liveAbort.current.signal,
        );
        setBusy(null);
        if (!r.ok) {
          update({
            repair: {
              status: r.error.type === "cancelled" ? "cancelled" : "error",
              source: "nexus",
              message: `${r.error.type}: ${r.error.message}`,
              attempts: attempt,
              provenance: r.provenance ?? null,
            },
          });
          return;
        }
        if (!r.program) {
          update({
            repair: {
              status: "none",
              source: "nexus",
              message: r.conflict ?? r.unsupported ?? "The model returned no program.",
              attempts: attempt,
              provenance: r.provenance,
            },
          });
          return;
        }
        const nid = nextId();
        const cand: StudioCandidate = { id: nid, label: `Version ${nid}`, assumption: r.assumption, expr: r.program, source: "nexus" };
        const post = postCheck(d, cand);
        if (post.decision.pass && post.baselinePass && post.locked.every((l) => l.pass)) {
          update({ repair: { status: "found", source: "nexus", attempts: attempt, provenance: r.provenance } });
          finishWith(d, cand, d.testHash!);
          return;
        }
        lastObserved = { [nid]: post.decision.failures };
        update({
          proposal: cand,
          post,
          repair: {
            status: attempt < max ? "searching" : "none",
            source: "nexus",
            attempts: attempt,
            provenance: r.provenance,
            message: "The proposal did not pass every check.",
          },
        });
      }
      return;
    }
    update({ repair: { status: "searching", source: "local-search" } });
    abortRef.current = { aborted: false };
    await new Promise((r) => setTimeout(r, 0)); // let the "searching" state paint; no artificial delay
    const r = app.repair(s.space, [d, ...others], abortRef.current);
    const base: Repair = {
      status: r.expr ? "found" : r.result.cutShort === "cancelled" ? "cancelled" : "none",
      source: "local-search",
      tried: r.result.tried,
      ms: r.result.elapsedMs,
      cutShort: r.result.cutShort,
      constraints: r.constraints,
    };
    if (!r.expr) {
      update({
        repair: {
          ...base,
          message: r.result.exhausted
            ? `No composition of the approved operations up to size ${r.result.maxSizeSearched} satisfies this answer together with the baseline and earlier decisions.`
            : `Search stopped (${r.result.cutShort}) after ${r.result.tried} programs without a solution.`,
        },
      });
      setAnnounce("No implementation found");
      return;
    }
    update({ repair: base });
    const already = preChecks.filter((c) => c.result.pass).map((c) => s.candidates.find((x) => x.id === c.candidateId)?.label ?? c.candidateId);
    const nid = nextId();
    finishWith(
      d,
      {
        id: nid,
        label: `Version ${nid}`,
        assumption:
          "Smallest composition of approved operations that satisfies the baseline and every locked decision." +
          (already.length ? ` ${already.join(" and ")} already satisfied this answer.` : ""),
        expr: r.expr,
        source: "local-search",
      },
      d.testHash!,
    );
  };

  /** Letters a new version must not take: everything on screen, plus the versions a fresh search will bring back. */
  const reservedIds = () => new Set([...shownCandidates, ...s.candidates.filter((c) => c.source !== "local-search")].map((c) => c.id));

  /** First letter not already taken, so a proposal never shares a name with an existing version. */
  const nextId = () => {
    const used = reservedIds();
    for (let i = 0; i < 26; i++) {
      const id = String.fromCharCode(67 + i);
      if (!used.has(id)) return id;
    }
    return "X";
  };

  const cancel = () => {
    if (abortRef.current) abortRef.current.aborted = true;
    liveAbort.current?.abort();
    setBusy(null);
  };

  // ---------- export ----------
  const exportFor = (d: Decision, cand: StudioCandidate | null) => app.exportFiles(app.baseFiles, d, cand?.expr ?? null);
  const downloadPatch = () => {
    if (!s.decision || !s.proposal) return;
    const e = exportFor(s.decision, s.proposal);
    downloadText(`playdiff-${s.decision.id.slice(0, 12)}.patch`, e.patch, "text/x-diff");
  };
  const downloadZip = () => {
    if (!s.decision || !s.proposal) return;
    const e = exportFor(s.decision, s.proposal);
    const fixture = JSON.stringify(s.decision, null, 2) + "\n";
    const zip = buildBundle({
      root: app.baseRoot.split("/").pop()!,
      base: app.baseFiles,
      patch: e.patch,
      fixtureName: `playdiff/decision-${s.decision.id.slice(0, 12)}.json`,
      fixture,
      manifest: { ...e.manifest, searchConfig: s.search?.config ?? null, seed: s.seed },
      testPath: e.test.path,
    });
    downloadBlob(`playdiff-${app.id}-${s.decision.id.slice(0, 12)}.zip`, new Blob([zip as BlobPart], { type: "application/zip" }));
  };
  const downloadDecision = (d: Decision) => downloadText(`decision-${d.id.slice(0, 12)}.json`, JSON.stringify(d, null, 2) + "\n", "application/json");
  const importDecision = async (file: File) => {
    const text = await file.text();
    const r = parseDecision(text, { id: app.id, version: app.adapterVersion }, app.validateInner);
    if (!r.ok) {
      setImportMsg(`Import rejected: ${r.error}`);
      return;
    }
    await saveDecision(r.decision);
    setDecisions(await loadDecisions(app.id));
    setImportMsg(`Imported decision ${r.decision.id.slice(0, 12)}.` + (r.warnings.length ? " " + r.warnings.join(" ") : ""));
  };
  const replayDecision = (d: Decision) => {
    const cands = s.candidates;
    const v = compareAuthoredTrace(app, s.space, cands, d.initial, d.actions as unknown[]);
    const groups = "groups" in v && v.groups ? v.groups : [];
    update({
      search: {
        initial: d.initial,
        actions: d.actions as unknown[],
        groups: (groups as { candidateIds: string[]; observed: unknown }[]).map((g) => ({ candidateIds: g.candidateIds, observed: g.observed })),
        label: "as authored",
        explored: 0,
        editNodes: 0,
        probeNodes: 0,
        depth: null,
        maxDepthReached: 0,
        witnessCount: 1,
        cutShort: null,
        elapsedMs: 0,
        alternatives: [],
        availability: 0,
        failures: [],
        config: {},
      },
      phase: "compare",
      frame: 0,
      choice: null,
      correction: null,
      decision: null,
      test: null,
      preChecks: null,
      repair: null,
      proposal: null,
      post: null,
      conflicts: null,
    });
    setPlaying(true);
  };

  const onNewQuestion = (init: unknown, actions: unknown[]) => {
    const r = compareAuthoredTrace(app, s.space, s.candidates, init, actions);
    if ("error" in r) {
      setAnnounce(String(r.error));
      return;
    }
    if (r.agree) {
      setAnnounce("All candidates agree on this trace.");
      return;
    }
    update({
      search: {
        initial: init,
        actions: r.actions,
        groups: r.groups.map((g) => ({ candidateIds: g.candidateIds, observed: g.observed })),
        label: r.label === "reduced" ? "reduced" : "as authored",
        explored: 0,
        editNodes: 0,
        probeNodes: 0,
        depth: null,
        maxDepthReached: 0,
        witnessCount: 1,
        cutShort: null,
        elapsedMs: 0,
        alternatives: [],
        availability: 0,
        failures: [],
        config: { authored: true, originalLength: r.original },
      },
      phase: "compare",
      frame: 0,
      choice: null,
      correction: null,
      decision: null,
      test: null,
      preChecks: null,
      repair: null,
      proposal: null,
      post: null,
      conflicts: null,
    });
    setPlaying(true);
    window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  };

  /** Puts the chosen rule and a rival that also passes side by side on the trace where they differ. */
  const decideOpenQuestion = (q: OpenQuestion) => {
    if (!s.proposal) return;
    const mine = s.proposal;
    const taken = new Set([...reservedIds(), mine.id]);
    let code = 67;
    while (taken.has(String.fromCharCode(code)) && code < 90) code++;
    const id = String.fromCharCode(code);
    const rival: StudioCandidate = {
      id,
      label: `Version ${id}`,
      assumption: `Also passes every test so far, with a different rule: ${renderProgram(q.rival)}`,
      expr: q.rival,
      source: "local-search",
    };
    const r = compareAuthoredTrace(app, s.space, [mine, rival], q.initial, q.actions);
    if ("error" in r || r.agree) {
      setAnnounce("That case could not be reproduced.");
      return;
    }
    update({
      // Existing versions keep their order: it decides the columns and is part of a decision's identity.
      candidates: [
        ...s.candidates.filter((c) => c.id !== id).map((c) => (c.id === mine.id ? mine : c)),
        ...(s.candidates.some((c) => c.id === mine.id) ? [] : [mine]),
        rival,
      ],
      baseline: null,
      search: {
        initial: q.initial,
        actions: r.actions,
        groups: r.groups.map((g) => ({ candidateIds: g.candidateIds, observed: g.observed })),
        label: "shortest",
        explored: q.stats.explored,
        editNodes: q.stats.editNodes,
        probeNodes: q.stats.probeNodes,
        depth: q.stats.depth,
        maxDepthReached: q.stats.depth,
        witnessCount: 1,
        cutShort: null,
        elapsedMs: q.stats.elapsedMs,
        alternatives: [],
        availability: 0,
        failures: [],
        config: { followUp: true },
      },
      noDiff: null,
      phase: "compare",
      frame: 0,
      choice: null,
      correction: null,
      selected: [],
      ruleId: null,
      decision: null,
      test: null,
      preChecks: null,
      repair: null,
      proposal: null,
      post: null,
      conflicts: null,
    });
    setPlaying(true);
    window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  };

  const reset = async () => {
    cancel();
    clearSession(app.id);
    setS(freshSession(app));
    setPlaying(false);
  };

  // ---------- render helpers ----------
  const Canvas = app.Canvas;
  const Editor = app.Editor;
  const actorOf = (a: unknown) => (a as { actor?: string }).actor ?? "";
  const color = (actor: string) => app.actorColor?.(s.space, actor) ?? "var(--ink)";
  const differingAt = (f: number) => {
    if (frames.length < 2) return [];
    const obs = frames.map((fr) => adapter.observe(fr[Math.min(f, fr.length - 1)]));
    return app.observable.paths(obs[0]).filter((p) => new Set(obs.map((o) => canonicalJson(app.observable.read(o, p) ?? null))).size > 1);
  };
  const atFinal = s.frame >= n;
  const diffPaths = differingAt(s.frame);
  const allFinal = shownCandidates.map((c) => finalObserved(c.id));
  const chosen = s.post && s.proposal ? s.proposal : null;
  const allPass = !!s.post && s.post.decision.pass && s.post.baselinePass && s.post.locked.every((l) => l.pass);

  const modeLabel = mode === "local" ? "Local example" : mode === "live" ? "Live Nexus" : "Recorded session";

  return (
    <div className={"workbench" + (inspector.open ? " with-inspector" : "")}>
      <Announcer text={announce} />
      <main className="main" id="main">
        {/* Requirement */}
        <div className="req">
          <label htmlFor="req" className="req-label">
            Requirement
          </label>
          <div className="req-row">
            <input id="req" className="req-input" value={s.requirement} maxLength={500} onChange={(e) => update({ requirement: e.target.value })} spellCheck />
            <button type="button" className="btn primary" onClick={() => void find()} disabled={!!busy || (mode === "live" && !liveStatus?.live.configured)}>
              Find the disagreement
            </button>
          </div>
          <p className="req-meta">
            <Badge kind="info">{modeLabel}</Badge> {mode === "local" && "Keyless. Two authored interpretations run locally; nothing leaves your browser."}
            {mode === "live" &&
              (liveStatus?.live.configured
                ? `Your requirement and the ${app.name} operation schema are sent to Nexus (model "${liveStatus.live.model}"). ${liveStatus.live.remaining}/${liveStatus.live.max} calls left.`
                : "Live mode needs FIREWORKS_API_KEY on the server. Free-text synthesis is disabled; the local simulation still works.")}
            {mode === "recorded" && "Generation comes from a saved run. Verification is rerun here."}{" "}
            <span className="muted">
              Search: up to {s.maxEdits} edits + 1 {app.probeVerb} probe.
            </span>{" "}
            {app.ChallengePanel && (
              <button type="button" className="link" onClick={() => setShowChallenge((v) => !v)} aria-expanded={showChallenge}>
                {showChallenge ? "Hide challenge" : "Blind challenge"}
              </button>
            )}{" "}
            {s.phase !== "ready" && (
              <button type="button" className="link" onClick={() => void reset()}>
                Start over
              </button>
            )}
          </p>
          {busy && (
            <p className="busy" role="status">
              {busy}{" "}
              <button type="button" className="btn small" onClick={cancel}>
                Cancel
              </button>
            </p>
          )}
          {s.liveNote && <p className="note">{s.liveNote}</p>}
        </div>

        {showChallenge && app.ChallengePanel && (
          <app.ChallengePanel
            space={s.space}
            initial={initial}
            candidates={s.candidates}
            config={{ maxEdits: s.maxEdits, seed: s.seed }}
            onApply={(space, init, cfg) => {
              update({ space, initial: init, maxEdits: cfg.maxEdits, seed: cfg.seed });
              void find({ space, initial: init, maxEdits: cfg.maxEdits });
            }}
            onTrace={(actions) => onNewQuestion(initial, actions)}
          />
        )}

        {/* Stage */}
        {s.phase === "ready" && (
          <div className="stage single">
            <figure className="pane">
              <figcaption className="pane-h">
                <span className="pane-title">Starting state</span>
                <span className="muted small">{app.summary}</span>
              </figcaption>
              <Canvas space={s.space} state={initial} label="Starting state" />
            </figure>
            {app.scopeNote && <p className="small muted">{app.scopeNote}</p>}
            {s.baseline ? (
              <p className="muted small">Baseline: {s.baseline.map((b) => `${b.candidateId} ${b.total - b.failed}/${b.total}`).join(" · ")}</p>
            ) : (
              <ReadyBaseline app={app} space={s.space} candidates={s.candidates} />
            )}
          </div>
        )}

        {s.phase === "nodiff" && s.noDiff && (
          <div className="stage single">
            <div className="empty-state" role="status">
              <h2>No difference found within these bounds.</h2>
              <p>
                Explored {s.noDiff.explored} traces ({s.noDiff.editNodes} edits, {s.noDiff.probeNodes} probes), up to depth {s.noDiff.maxDepthReached}
                {s.noDiff.cutShort ? `; search was cut short (${s.noDiff.cutShort})` : "; the bounded space was exhausted"}. This is not a proof that the
                versions are equivalent.
              </p>
              {s.noDiff.failures.length > 0 && (
                <p className="bad-line">
                  Execution failures (not counted as differences): {s.noDiff.failures.map((f) => `${f.candidateId}: ${f.reason}`).join("; ")}
                </p>
              )}
              <div className="row">
                <button type="button" className="btn" onClick={() => void find({ maxEdits: Math.min(6, s.maxEdits + 1) })} disabled={s.maxEdits >= 6}>
                  Search one edit deeper
                </button>
                {app.ChallengePanel && (
                  <button type="button" className="btn" onClick={() => setShowChallenge(true)}>
                    Write my own trace
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {s.search && s.phase !== "ready" && s.phase !== "nodiff" && (
          <>
            <div className="stage" style={{ gridTemplateColumns: `repeat(${Math.min(shownCandidates.length, 3)}, minmax(0, 1fr))` }}>
              {shownCandidates.map((c, i) => {
                const st = frames[i]?.[Math.min(s.frame, frames[i]!.length - 1)];
                const prev = s.frame > 0 ? frames[i]?.[s.frame - 1] : undefined;
                const obs = st ? adapter.observe(st) : null;
                const others = allFinal.filter((_, j) => j !== i);
                return (
                  <figure className="pane" key={c.id} aria-label={c.label}>
                    <figcaption className="pane-h">
                      <span className="pane-title">{c.label}</span>
                      <span className="assumption">{c.assumption}</span>
                    </figcaption>
                    {st && (
                      <Canvas
                        space={s.space}
                        state={st}
                        prev={prev}
                        action={s.frame > 0 ? s.search!.actions[s.frame - 1] : undefined}
                        differing={atFinal ? diffPaths : []}
                        label={c.label}
                      />
                    )}
                    {obs && preProbeObserved && atFinal && (
                      <OutcomeList rows={fieldRows(app, s.space, obs, preProbeObserved, others, preProbeState, probeActor)} final />
                    )}
                    {!atFinal && <p className="muted small pane-foot">{s.frame === 0 ? "Start" : adapter.describe(s.search!.actions[s.frame - 1])}</p>}
                  </figure>
                );
              })}
            </div>
            <Timeline
              app={app}
              space={s.space}
              actions={s.search.actions}
              frame={s.frame}
              playing={playing}
              onFrame={(f) => {
                setPlaying(false);
                update({ frame: f });
              }}
              onPlay={setPlaying}
              describe={(a) => adapter.describe(a)}
              actorOf={actorOf}
              isProbe={(a) => adapter.kind(a) === "probe"}
              actorColor={color}
            />
            <p className="search-meta mono small">
              {s.search.label === "shortest"
                ? `Shortest disagreement: ${s.search.depth} events (explored ${s.search.explored} traces: ${s.search.editNodes} edits, ${s.search.probeNodes} probes; ${s.search.witnessCount} witnesses at this depth${s.search.cutShort ? `; cut short: ${s.search.cutShort}` : ""}; ${s.search.elapsedMs.toFixed(1)} ms).`
                : s.search.label === "reduced"
                  ? `Your trace, reduced from ${String(s.search.config.originalLength ?? "?")} to ${s.search.actions.length} events (not proven shortest).`
                  : `Replaying a saved trace as authored.`}
              {s.baseline && ` Baseline: ${s.baseline.map((b) => `${b.candidateId} ${b.total - b.failed}/${b.total}`).join(", ")}.`}
            </p>

            {/* Decision bar */}
            {s.phase === "compare" && (
              <div className="decide" role="group" aria-label="Your decision">
                {shownCandidates.map((c) => (
                  <button key={c.id} type="button" className="btn decide-btn" onClick={() => keep(c.id)} disabled={!atFinal}>
                    Keep {c.id}
                  </button>
                ))}
                <button type="button" className="btn decide-btn" onClick={neither} disabled={!atFinal}>
                  Neither — show me
                </button>
                {!atFinal && <span className="muted small">Watch to the end to decide.</span>}
              </div>
            )}
          </>
        )}

        {/* Correction + assertion preview */}
        {s.search && (s.phase === "assert" || s.phase === "tested") && s.correction && preProbeState && (
          <Section
            title={s.choice?.kind === "neither" ? "Show what should happen" : `Lock ${s.choice?.candidateId}’s result`}
            id="correct"
            aside={
              s.phase === "assert" ? (
                <button type="button" className="link" onClick={() => update({ phase: "compare", choice: null, correction: null })}>
                  Back to the comparison
                </button>
              ) : null
            }
          >
            <div className="correct-grid">
              {s.choice?.kind === "neither" && s.phase === "assert" ? (
                <div className="pane">
                  <div className="pane-h">
                    <span className="pane-title">Your expected result</span>
                    <span className="assumption">Starts from just before {app.probeVerb}. Drag, use arrow keys, or tap to place.</span>
                  </div>
                  <Editor space={s.space} start={preProbeState} value={s.correction} onChange={(o: unknown) => update({ correction: o })} />
                </div>
              ) : null}
              <div className="assert-preview">
                <h3>Assertion preview</h3>
                <p className="muted small">After these {n} events, the test will check the fields you tick. Untick fields you do not care about.</p>
                <ul className="assert-list">
                  {app.observable.paths(s.correction).map((p: string) => {
                    const before = preProbeObserved ? app.observable.read(preProbeObserved, p) : undefined;
                    const after = app.observable.read(s.correction, p);
                    const unchanged = canonicalJson(before ?? null) === canonicalJson(after ?? null);
                    const on = s.selected.includes(p);
                    return (
                      <li key={p} className={on ? "on" : ""}>
                        <label>
                          <input
                            type="checkbox"
                            checked={on}
                            disabled={s.phase === "tested"}
                            onChange={(e) => update({ selected: e.target.checked ? [...s.selected, p] : s.selected.filter((x) => x !== p) })}
                          />
                          <span className="o-label">{app.pathLabel(s.space, p)}</span>
                          <span className="mono">
                            {app.formatValue(s.space, p, before)} → <strong>{app.formatValue(s.space, p, after)}</strong>
                          </span>
                          {unchanged && <span className="tag">unchanged</span>}
                        </label>
                      </li>
                    );
                  })}
                </ul>
                {s.phase === "assert" && (
                  <>
                    {rules.length > 0 ? (
                      <fieldset className="rule">
                        <legend>Optional general rule</legend>
                        {rules.map((r) => (
                          <label key={r.id}>
                            <input type="checkbox" checked={s.ruleId === r.id} onChange={(e) => update({ ruleId: e.target.checked ? r.id : null })} /> {r.text}
                          </label>
                        ))}
                        <p className="muted small">Leave unticked to test only this example. A rule is never applied unless you tick it.</p>
                      </fieldset>
                    ) : (
                      assertions.length > 0 && <p className="muted small">No documented general rule matches this answer. Only this example will be tested.</p>
                    )}
                    {s.conflicts && (
                      <div className="conflict" role="alert">
                        <h4>This conflicts with an earlier decision</h4>
                        <table className="fail-table">
                          <thead>
                            <tr>
                              <th scope="col">Field</th>
                              <th scope="col">Earlier decision</th>
                              <th scope="col">Your answer now</th>
                            </tr>
                          </thead>
                          <tbody>
                            {s.conflicts.map((c) => (
                              <tr key={c.path + c.existingId}>
                                <th scope="row">{app.pathLabel(s.space, c.path)}</th>
                                <td className="mono">{app.formatValue(s.space, c.path, c.existing)}</td>
                                <td className="mono">{app.formatValue(s.space, c.path, c.incoming)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        <div className="row">
                          <button
                            type="button"
                            className="btn"
                            onClick={() => turnIntoTest(decisions.find((d) => d.id === s.conflicts![0]!.existingId) ?? null)}
                          >
                            Supersede the earlier decision (keeps its history)
                          </button>
                          <button type="button" className="btn" onClick={() => update({ conflicts: null })}>
                            Change my answer
                          </button>
                        </div>
                      </div>
                    )}
                    <button type="button" className="btn primary" onClick={() => turnIntoTest()} disabled={!assertions.length || !!s.conflicts}>
                      Turn this into a test
                    </button>
                  </>
                )}
              </div>
            </div>
          </Section>
        )}

        {/* Test results and repair */}
        {s.phase === "tested" && s.decision && s.test && s.preChecks && (
          <Section
            title="The new test"
            id="test"
            aside={
              <span className="mono small muted">
                {s.test.path} · sha256 {s.test.hash.slice(0, 12)}
              </span>
            }
          >
            <div className="checks">
              {s.preChecks.map((c) => (
                <div key={c.candidateId} className={"check " + (c.result.pass ? "pass" : "fail")}>
                  <h3>
                    {s.candidates.find((x) => x.id === c.candidateId)?.label ?? c.candidateId} (unchanged){" "}
                    {c.result.pass ? <Badge kind="ok">Local assertion passed</Badge> : <Badge kind="bad">Local assertion failed</Badge>}
                  </h3>
                  <FailureTable app={app} space={s.space} result={c.result} />
                </div>
              ))}
            </div>

            {s.repair && (
              <div className="repair">
                {s.repair.status === "searching" && (
                  <p role="status">
                    {s.repair.source === "nexus" ? "Waiting for Nexus…" : "Searching approved compositions…"}{" "}
                    <button type="button" className="btn small" onClick={cancel}>
                      Cancel
                    </button>
                  </p>
                )}
                {(s.repair.status === "none" || s.repair.status === "error" || s.repair.status === "cancelled") && (
                  <div className="unresolved" role="alert">
                    <h3>{s.repair.status === "cancelled" ? "Repair cancelled" : s.repair.status === "error" ? "Repair failed" : "No implementation found"}</h3>
                    <p>{s.repair.message}</p>
                    <p className="muted small">
                      Smallest unresolved example: the {n} events above, checking {assertions.length || s.decision.assertions.length} field(s). The test stays
                      saved; nothing was changed to make it pass.
                    </p>
                    {s.post && s.proposal && (
                      <>
                        <p className="small">Last proposal: {s.proposal.assumption}</p>
                        <FailureTable app={app} space={s.space} result={s.post.decision} />
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {chosen && s.post && proposalFrames && (
              <div className="result">
                <div className="stage" style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)" }}>
                  <figure className="pane">
                    <figcaption className="pane-h">
                      <span className="pane-title">
                        {chosen.label}{" "}
                        {chosen.source !== "authored" && !shownCandidates.some((c) => c.id === chosen.id && c.expr === chosen.expr) && (
                          <Badge kind="muted">
                            {chosen.source === "nexus" ? "Nexus proposal" : chosen.source === "recorded" ? "Recorded proposal" : "Local policy search"}
                          </Badge>
                        )}
                      </span>
                      <span className="assumption">{chosen.assumption}</span>
                    </figcaption>
                    <Canvas
                      space={s.space}
                      state={proposalFrames[Math.min(s.frame, proposalFrames.length - 1)]}
                      prev={s.frame > 0 ? proposalFrames[s.frame - 1] : undefined}
                      action={s.frame > 0 ? s.search!.actions[s.frame - 1] : undefined}
                      label={chosen.label}
                    />
                    {atFinal && preProbeObserved && (
                      <OutcomeList
                        rows={fieldRows(
                          app,
                          s.space,
                          adapter.observe(proposalFrames[proposalFrames.length - 1]),
                          preProbeObserved,
                          [],
                          preProbeState,
                          probeActor,
                        )}
                        final={false}
                      />
                    )}
                  </figure>
                  <div className="verdict">
                    <h3>{allPass ? <Badge kind="ok">Local assertion passed</Badge> : <Badge kind="bad">Checks failed</Badge>}</h3>
                    <ul className="plain">
                      <li>New test: {s.post.decision.pass ? "pass" : "fail"}</li>
                      <li>
                        Single-user baseline: {s.post.baselineTotal - s.post.baselineFailed}/{s.post.baselineTotal}
                      </li>
                      <li>Earlier decisions: {s.post.locked.length ? `${s.post.locked.filter((l) => l.pass).length}/${s.post.locked.length}` : "none"}</li>
                      {s.repair?.source === "local-search" && s.repair.tried !== undefined && (
                        <li className="muted small">
                          Local policy search: {s.repair.tried} programs tried in {s.repair.ms?.toFixed(0)} ms against {s.repair.constraints} cases.
                        </li>
                      )}
                      {s.repair?.provenance && (
                        <li className="muted small">
                          Nexus: requested {s.repair.provenance.requestedModel}, returned {s.repair.provenance.returnedModel ?? "not reported"},{" "}
                          {s.repair.provenance.durationMs} ms, attempt {s.repair.attempts}.
                        </li>
                      )}
                    </ul>
                    <p className="muted small">
                      “Vitest passed” and “Patch verified” are only claimed by <code>npm run verify:export</code>, which runs the exported files in a fresh
                      copy.
                    </p>
                    {allPass && (
                      <div className="row wrap">
                        <button
                          type="button"
                          className="btn primary"
                          onClick={() => document.getElementById("break")?.scrollIntoView({ behavior: reduced ? "auto" : "smooth" })}
                        >
                          Run again with different inputs
                        </button>
                        <button type="button" className="btn" onClick={() => setInspector({ open: true, tab: "test" })}>
                          Inspect test
                        </button>
                        <button type="button" className="btn" onClick={downloadPatch}>
                          Download patch
                        </button>
                        <button type="button" className="btn" onClick={downloadZip}>
                          Download ZIP
                        </button>
                      </div>
                    )}
                    {s.decision && app.exportFiles(app.baseFiles, s.decision, chosen.expr).staleBase.length > 0 && (
                      <p className="bad-line">Stale patch: the example base changed since this decision was recorded.</p>
                    )}
                  </div>
                </div>
              </div>
            )}
          </Section>
        )}

        {allPass && s.decision && chosen && (
          <AmbiguityPanel
            app={app}
            space={s.space}
            decisions={[s.decision, ...activeDecisions.filter((x) => x.id !== s.decision!.id && x.id !== s.decision!.supersedes)]}
            implementation={chosen}
            onDecide={decideOpenQuestion}
          />
        )}

        {allPass && s.decision && chosen && (app.BreakPanel || app.freshVariants) && (
          <div id="break">
            {app.BreakPanel ? (
              <app.BreakPanel
                space={s.space}
                decision={s.decision}
                implementation={chosen}
                others={shownCandidates.filter((c) => c.id !== chosen.id)}
                ruleConfirmed={!!s.decision.rule}
                onNewQuestion={onNewQuestion}
              />
            ) : (
              <GenericBreakPanel
                app={app}
                space={s.space}
                decision={s.decision}
                implementation={chosen}
                others={shownCandidates.filter((c) => c.id !== chosen.id)}
              />
            )}
          </div>
        )}
        {app.EvidencePanel && <app.EvidencePanel space={s.space} />}

        {/* Decision history */}
        <Section
          title="Decisions"
          id="decisions"
          aside={
            <span className="row">
              <label className="btn small file">
                Import JSON
                <input type="file" accept="application/json,.json" onChange={(e) => e.target.files?.[0] && void importDecision(e.target.files[0])} />
              </label>
              {decisions.length > 0 && (
                <button type="button" className="btn small" onClick={() => void clearDecisions(app.id).then(() => setDecisions([]))}>
                  Clear
                </button>
              )}
            </span>
          }
        >
          {importMsg && <p className="note">{importMsg}</p>}
          {decisions.length === 0 ? (
            <p className="muted small">No locked decisions yet. They are stored in this browser (IndexedDB) and can be exported as JSON.</p>
          ) : (
            <ol className="decisions">
              {decisions.map((d) => {
                const superseded = decisions.some((x) => x.supersedes === d.id);
                const open = openDecision === d.id;
                return (
                  <li key={d.id} className={superseded ? "superseded" : ""}>
                    <button type="button" className="link" aria-expanded={open} onClick={() => setOpenDecision(open ? null : d.id)}>
                      <span className="mono">{d.id.slice(0, 12)}</span> r{d.revision} ·{" "}
                      {d.choice.kind === "neither" ? "Neither → " + (d.selected?.label ?? "unresolved") : `Kept ${d.choice.candidateId}`} ·{" "}
                      {d.assertions.length} field(s){d.rule ? " · rule" : ""}
                      {superseded && " · superseded"}
                    </button>
                    {open && (
                      <DecisionDetail
                        app={app}
                        space={s.space}
                        d={d}
                        onReplay={() => replayDecision(d)}
                        onExport={() => downloadDecision(d)}
                        exportFiles={(cand) => exportFor(d, cand)}
                        candidates={s.candidates}
                      />
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </Section>
      </main>

      <aside className={"inspector" + (inspector.open ? " open" : "")} aria-label="Inspector">
        <button type="button" className="inspector-toggle" aria-expanded={inspector.open} onClick={() => setInspector((v) => ({ ...v, open: !v.open }))}>
          {inspector.open ? "Close inspector" : "Inspector"}
        </button>
        {inspector.open && (
          <div className="inspector-body">
            <div role="tablist" className="tabs">
              {["search", "programs", "test", "patch"].map((t) => (
                <button
                  key={t}
                  role="tab"
                  type="button"
                  aria-selected={inspector.tab === t}
                  className={inspector.tab === t ? "on" : ""}
                  onClick={() => setInspector({ open: true, tab: t })}
                >
                  {t}
                </button>
              ))}
            </div>
            {inspector.tab === "search" && (
              <div className="tabpanel">
                {s.search ? (
                  <>
                    <CodeBlock
                      label="Search summary"
                      code={JSON.stringify(
                        {
                          label: s.search.label,
                          depth: s.search.depth,
                          explored: s.search.explored,
                          editNodes: s.search.editNodes,
                          probeNodes: s.search.probeNodes,
                          witnessesAtDepth: s.search.witnessCount,
                          availabilityDifferences: s.search.availability,
                          cutShort: s.search.cutShort,
                          elapsedMs: Number(s.search.elapsedMs.toFixed(2)),
                          seed: s.seed,
                          config: s.search.config,
                        },
                        null,
                        2,
                      )}
                    />
                    <h4>Featured witness</h4>
                    <ol className="mono small">
                      {s.search.actions.map((a, i) => (
                        <li key={i}>{adapter.describe(a)}</li>
                      ))}
                    </ol>
                    {s.search.alternatives.length > 0 && (
                      <>
                        <h4>Other witnesses at this depth</h4>
                        <ul className="mono small">
                          {s.search.alternatives.map((w, i) => (
                            <li key={i}>{w.map((a) => adapter.describe(a)).join(" → ")}</li>
                          ))}
                        </ul>
                      </>
                    )}
                  </>
                ) : s.noDiff ? (
                  <CodeBlock label="Search summary" code={JSON.stringify(s.noDiff, null, 2)} />
                ) : (
                  <p className="muted small">Run a search first.</p>
                )}
              </div>
            )}
            {inspector.tab === "programs" && (
              <div className="tabpanel">
                {[...s.candidates, ...(s.proposal && !s.candidates.includes(s.proposal) ? [s.proposal] : [])].map((c) => (
                  <div key={c.id + c.source} className="prog">
                    <h4>
                      {c.label} <span className="muted small">({c.source})</span>
                    </h4>
                    <p className="small">{c.assumption}</p>
                    <p className="mono small">{renderProgram(c.expr)}</p>
                    <p className="mono small muted">hash {candidateHash(app.language, c.expr).slice(0, 12)}</p>
                    {s.baseline?.find((b) => b.candidateId === c.id) && (
                      <p className="small">
                        Baseline{" "}
                        {(() => {
                          const b = s.baseline!.find((x) => x.candidateId === c.id)!;
                          return `${b.total - b.failed}/${b.total}`;
                        })()}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
            {inspector.tab === "test" && (
              <div className="tabpanel">
                {s.test ? (
                  <>
                    <p className="mono small">
                      {s.test.path}
                      <br />
                      sha256 {s.test.hash}
                    </p>
                    <CodeBlock label="Generated test" code={s.test.content} />
                  </>
                ) : (
                  <p className="muted small">The generated Vitest file appears here after “Turn this into a test”.</p>
                )}
              </div>
            )}
            {inspector.tab === "patch" && (
              <div className="tabpanel">
                {s.decision && s.proposal ? (
                  <CodeBlock label="Unified patch" code={exportFor(s.decision, s.proposal).patch} />
                ) : (
                  <p className="muted small">The patch appears once an implementation passes.</p>
                )}
              </div>
            )}
          </div>
        )}
      </aside>
      {mode !== "local" && !liveStatus?.live.configured && mode === "live" && (
        <div className="toast" role="status">
          Live Nexus is not configured on this server.{" "}
          <button type="button" className="link" onClick={() => onMode("local")}>
            Switch to the local example
          </button>
        </div>
      )}
    </div>
  );
}

function ReadyBaseline({ app, space, candidates }: { app: AnyApp; space: unknown; candidates: StudioCandidate[] }) {
  const report = useMemo(() => baselineReport(app, space, candidates), [app, space, candidates]);
  const all = report.every((r) => r.pass);
  return (
    <p className="small ready-claim">
      {candidates.map((c) => c.label).join(" and ")} {all ? "both pass" : "were checked against"} the existing single-user tests (
      {report.map((r) => `${r.candidateId} ${r.total - r.failed}/${r.total}`).join(", ")}, measured now). Find out where they disagree.
    </p>
  );
}

function DecisionDetail({
  app,
  space,
  d,
  onReplay,
  onExport,
  exportFiles,
  candidates,
}: {
  app: AnyApp;
  space: unknown;
  d: Decision;
  onReplay: () => void;
  onExport: () => void;
  exportFiles: (c: StudioCandidate | null) => ReturnType<AnyApp["exportFiles"]>;
  candidates: StudioCandidate[];
}) {
  const adapter = app.makeAdapter(space);
  const sel = candidates.find((c) => c.id === d.selected?.id && candidateHash(app.language, c.expr) === d.selected?.hash) ?? null;
  const files = exportFiles(sel);
  return (
    <div className="decision-detail">
      <p className="small">“{d.requirement}”</p>
      <ol className="mono small">
        {(d.actions as unknown[]).map((a, i) => (
          <li key={i}>{adapter.describe(a)}</li>
        ))}
      </ol>
      <p className="small">Expected: {d.assertions.map((a) => `${app.pathLabel(space, a.path)} = ${app.formatValue(space, a.path, a.expected)}`).join(", ")}</p>
      {d.rule && <p className="small">Rule: {d.rule.text}</p>}
      <p className="small muted">
        Candidates: {d.candidates.map((c) => `${c.id} (${c.hash.slice(0, 8)})`).join(", ")} · selected{" "}
        {d.selected ? `${d.selected.label} (${d.selected.hash.slice(0, 8)})` : "none"} · {d.provenance.mode} / {d.provenance.source} · adapter{" "}
        {d.adapter.version}
      </p>
      {files.staleBase.length > 0 && <p className="bad-line">Stale: base files changed ({files.staleBase.join(", ")}).</p>}
      <details>
        <summary>Test</summary>
        <CodeBlock label="Test" code={files.test.content} />
      </details>
      {sel && (
        <details>
          <summary>Implementation diff</summary>
          <CodeBlock label="Diff" code={files.patch} />
        </details>
      )}
      <div className="row">
        <button type="button" className="btn small" onClick={onReplay}>
          Replay / supersede
        </button>
        <button type="button" className="btn small" onClick={onExport}>
          Export JSON
        </button>
      </div>
    </div>
  );
}

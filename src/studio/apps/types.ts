import type { ReactNode } from "react";
import type { Adapter } from "../../engine/types.ts";
import type { SearchConfig } from "../../engine/explore.ts";
import type { Case, Observable } from "../../export/assertions.ts";
import type { Decision } from "../../export/decision.ts";
import type { Expr, Language } from "../../policies/language.ts";
import type { ProgramSearchResult } from "../../policies/search.ts";

export type Program = { kind: "policy"; expr: Expr } | { kind: "native"; name: string; run: (...args: never[]) => unknown };

export type StudioCandidate = { id: string; label: string; assumption: string; expr: Expr; source: "authored" | "local-search" | "nexus" | "recorded" };

export type Rule = { id: string; text: string };

export type CanvasProps<S, A> = {
  state: S;
  prev?: S | undefined;
  action?: A | undefined;
  /** Paths whose values differ between candidates at this frame. */
  differing?: string[];
  label: string;
  compact?: boolean;
};

export type EditorProps<S, O> = {
  /** State immediately before the probe; the correction starts here. */
  start: S;
  value: O;
  onChange: (o: O) => void;
};

export type ExportFiles = {
  patch: string;
  patchHash: string;
  test: { path: string; content: string; hash: string };
  manifest: Record<string, unknown>;
  staleBase: string[];
  policyModule: { path: string; content: string; changed: boolean } | null;
};

export interface StudioApp<S, A, O, Sp> {
  id: string;
  name: string;
  summary: string;
  defaultRequirement: string;
  probeVerb: string;
  adapterVersion: string;
  defaultSpace: Sp;
  makeAdapter(space: Sp): Adapter<S, A, O, Program>;
  language: Language<never> | Language<any>;
  authored: StudioCandidate[];
  observable: Observable<O>;
  searchConfig: Partial<SearchConfig>;
  baseline(space: Sp): Case<S, A>[];
  repair(space: Sp, decisions: readonly Decision[], signal: { aborted: boolean }): { result: ProgramSearchResult; constraints: number; expr: Expr | null };
  rulesFor(initial: S, actions: readonly A[], assertions: { path: string; expected: unknown }[]): Rule[];
  formatValue(space: Sp, path: string, value: unknown): string;
  pathLabel(space: Sp, path: string): string;
  /** Author of the value a field held just before the probe, if known. */
  authorOf?(state: S, path: string): string | null;
  presentationScore?(actions: readonly A[]): number;
  Canvas(props: CanvasProps<S, A> & { space: Sp }): ReactNode;
  Editor(props: EditorProps<S, O> & { space: Sp }): ReactNode;
  baseFiles: Record<string, string>;
  exportFiles(base: Record<string, string>, d: Decision, expr: Expr | null): ExportFiles;
  /** Validates the app-specific parts of an imported decision. Returns an error message, or null if it is safe to use. */
  validateInner(initial: unknown, actions: unknown[], assertions: readonly { path: string; expected?: unknown }[]): string | null;
  baseRoot: string;
  actorColor?(space: Sp, actor: string): string;
  /** Where the "Neither" editor starts. Defaults to the observation just before the probe. */
  correctionStart?(preProbe: O, finals: O[]): O;
  /** Held-out inputs for the generic "Try to break my choice" panel. Never shown to synthesis. */
  freshVariants?(space: Sp, decision: Decision): ({ name: string; space: Sp; case: Case<S, A> } | { name: string; error: string })[];
  /** Labeled negative control for the break panel. */
  impostor?(decision: Decision): { id: string; label: string; program: Program } | null;
  /** Extra panel shown under the comparison (e.g. native evidence). */
  EvidencePanel?(props: { space: Sp }): ReactNode;
  /** Short line under the starting canvas. */
  scopeNote?: string;
  /** "Try to break my choice" panel, shown once a decision is locked. */
  BreakPanel?(props: BreakPanelProps<Sp>): ReactNode;
  /** Blind challenge: edit starting state, bounds, and paste traces. */
  ChallengePanel?(props: ChallengePanelProps<S, A, Sp>): ReactNode;
}

export type BreakPanelProps<Sp> = {
  space: Sp;
  decision: Decision;
  implementation: StudioCandidate;
  others: StudioCandidate[];
  ruleConfirmed: boolean;
  onNewQuestion(initial: unknown, actions: unknown[]): void;
};

export type ChallengePanelProps<S, A, Sp> = {
  space: Sp;
  initial: S;
  candidates: StudioCandidate[];
  onApply(space: Sp, initial: S, config: { maxEdits: number; seed: number }): void;
  onTrace(actions: A[]): void;
  config: { maxEdits: number; seed: number };
};

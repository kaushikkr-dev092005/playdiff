/**
 * Core contract between the generic engine and an application adapter.
 * The engine knows nothing about any particular app: it only replays
 * semantic actions, observes, and compares canonical observations.
 */

export type Trace<S, A> = { initial: S; actions: readonly A[] };

export type Outcome<O> = { status: "ok"; observed: O } | { status: "invalid" | "error" | "timeout"; reason: string; atStep: number };

/** Edits change shared state identically for all candidates. Probes exercise the behavior under test. */
export type ActionKind = "edit" | "probe";

export interface Adapter<S, A, O, P> {
  id: string;
  version: string;
  initial(seed: number): S;
  /** Finite, stably ordered action alphabet available in this state. */
  next(state: Readonly<S>): readonly A[];
  /** Whether an arbitrary (possibly user-authored) action is legal in this state. */
  legal(state: Readonly<S>, action: A): boolean;
  step(state: Readonly<S>, action: A, program: P): S;
  observe(state: Readonly<S>): O;
  canonical(observed: O): string;
  describe(action: A): string;
  kind(action: A): ActionKind;
  /** Stable identity of an action, used to intersect alphabets across candidates. */
  actionKey(action: A): string;
  /**
   * Optional key such that equal keys provably imply identical futures for the
   * same program. Only used for pruning in fast mode.
   */
  futureKey?(state: Readonly<S>): string;
}

export type Candidate<P> = { id: string; label: string; program: P };

export type Clock = () => number;

export const defaultClock: Clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

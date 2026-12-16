/**
 * PlayDiff adapter SDK for a real, trusted local TypeScript project.
 *
 * An integration pairs a PlayDiff Adapter (the model used for search) with
 * hooks that run the real application in disposable copies. The real app is
 * always the source of truth: predictions are compared with native
 * observations before anything is trusted.
 */
import { z } from "zod";
import type { Adapter } from "../engine/types.ts";
import type { Expr, Language } from "../policies/language.ts";

const sha = z.string().regex(/^[0-9a-f]{40}$/);
const relPath = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9_./-]+$/)
  .refine((p) => !p.startsWith("/") && !p.split("/").includes(".."), "must be a relative path inside the project");
/** Commands are an allowlist of package-manager invocations; never free-form shell. */
const command = z
  .array(
    z
      .string()
      .max(80)
      .regex(/^[A-Za-z0-9_.:=@/-]+$/),
  )
  .min(1)
  .max(8)
  .refine((c) => ["pnpm", "npm", "yarn"].includes(c[0]!), "commands must start with pnpm, npm or yarn");

export const IntegrationManifest = z
  .object({
    schema: z.literal("playdiff.integration/1"),
    id: z
      .string()
      .max(60)
      .regex(/^[a-z0-9-]+$/),
    adapter: z.string().max(80),
    upstream: z
      .object({
        name: z.string().max(80),
        url: z.string().url().max(200),
        commit: sha,
        license: z.string().max(40),
        copyright: z.string().max(120),
        packageManager: z
          .string()
          .max(40)
          .regex(/^(pnpm|npm|yarn)@\d+\.\d+\.\d+$/),
        node: z.string().max(40),
      })
      .strict(),
    feature: z.string().max(200),
    supported: z.string().max(400),
    unsupported: z.array(z.string().max(200)).max(20),
    selectors: z.record(z.string().max(40), z.string().max(120)),
    insertionPoints: z.array(z.object({ file: relPath, after: z.string().max(200) }).strict()).max(20),
    editablePaths: z.array(relPath).max(40),
    approvedOperations: z.array(z.string().max(120)).max(40),
    commands: z.object({ install: command, test: command, typecheck: command, suite: command }).strict(),
  })
  .strict();

export type IntegrationManifest = z.infer<typeof IntegrationManifest>;

export type NativeScene = { name: string; rows: Record<string, unknown>[]; reference: string[] };
export type NativeObservation = { name: string; nativeIds: string[]; selectedLabels: string[]; orderUnchanged: boolean; registered: boolean };

export type Workspace = { dir: string; label: string; installMs: number };

/** What an integration must implement. Every method runs locally against a disposable copy. */
export interface Integration<S, A, O, P> {
  manifest: IntegrationManifest;
  adapter: Adapter<S, A, O, P>;
  language: Language<any>;
  /** Create an isolated copy of the pinned upstream revision and install dependencies. */
  launch(label: string): Promise<Workspace>;
  /** Write the files a candidate program needs (fixed paths only). */
  applyCandidate(ws: Workspace, expr: Expr): void;
  /** Reset fixtures and record native results for scenes by dispatching the real action. */
  observe(ws: Workspace, scenes: NativeScene[]): Promise<NativeObservation[]>;
  /** Emit a native test for an approved decision. */
  emitNativeTest(decision: unknown): { path: string; content: string };
  /** Produce a minimal source patch for a candidate (and optionally the test). */
  patch(files: Record<string, string>): Promise<string>;
  /** Run the native test file; classifies failures so infrastructure errors never count as assertion failures. */
  runNativeTest(ws: Workspace, path: string): Promise<NativeTestRun>;
  dispose(ws: Workspace): void;
}

export type NativeTestRun = {
  status: "pass" | "fail-assertion" | "fail-infra" | "timeout";
  passed: number;
  failed: number;
  skipped: number;
  failedNames: string[];
  ms: number;
  excerpt: string;
};

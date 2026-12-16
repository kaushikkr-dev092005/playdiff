import { sha256Hex } from "../engine/hash.ts";
import type { Decision } from "./decision.ts";
import { unifiedPatch, type FileChange } from "./patch.ts";

/** Shared export for example apps: one policy module + one generated test, against a documented clean base. */
export function simpleExport(args: {
  root: string;
  basePaths: readonly string[];
  base: Record<string, string>;
  decision: Decision;
  policy: { path: string; content: string } | null;
  test: { path: string; content: string };
  policyHash: string | null;
  generator?: string;
}) {
  const { base, decision: d, policy, test } = args;
  const changes: FileChange[] = [{ path: test.path, before: base[test.path] ?? null, after: test.content }];
  let policyModule: { path: string; content: string; changed: boolean } | null = null;
  if (policy) {
    const before = base[policy.path] ?? null;
    policyModule = { ...policy, changed: before !== policy.content };
    if (policyModule.changed) changes.push({ path: policy.path, before, after: policy.content });
  }
  const patch = unifiedPatch(changes);
  const testHash = sha256Hex(test.content);
  const baseHashes = Object.fromEntries(args.basePaths.map((p) => [p, base[p] === undefined ? "missing" : sha256Hex(base[p]!)]));
  const staleBase = Object.entries(d.baseFiles)
    .filter(([p, h]) => baseHashes[p] !== h)
    .map(([p]) => p);
  const manifest = {
    schema: "playdiff.manifest/1",
    generator: args.generator ?? "PlayDiff 0.1.0",
    adapter: d.adapter,
    decision: { id: d.id, revision: d.revision, choice: d.choice, rule: d.rule },
    base: { root: args.root, files: baseHashes },
    outputs: { patch: "playdiff.patch", test: test.path, fixture: `playdiff/decision-${d.id.slice(0, 12)}.json`, policyModule: policy?.path ?? null },
    hashes: { test: testHash, patch: sha256Hex(patch), policy: args.policyHash },
    provenance: d.provenance,
    verify: ["npm ci", "git apply --check playdiff.patch", "git apply playdiff.patch", "npm run typecheck", "npm test"],
  };
  return { patch, patchHash: sha256Hex(patch), test: { ...test, hash: testHash }, manifest, staleBase, policyModule };
}

export const lit = (v: unknown) => JSON.stringify(v);

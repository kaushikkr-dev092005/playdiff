import { strToU8, zipSync } from "fflate";

export function downloadText(name: string, text: string, type = "text/plain") {
  downloadBlob(name, new Blob([text], { type }));
}

export function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** ZIP with the runnable base, patch, fixture, manifest and verification instructions. */
export function buildBundle(args: {
  root: string;
  base: Record<string, string>;
  patch: string;
  fixtureName: string;
  fixture: string;
  manifest: Record<string, unknown>;
  testPath: string;
}): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const r = args.root.replace(/[^a-z0-9-]/gi, "") || "app";
  for (const [p, c] of Object.entries(args.base)) files[`${r}/${p}`] = strToU8(c);
  files[`${r}/playdiff.patch`] = strToU8(args.patch);
  files[`${r}/${args.fixtureName}`] = strToU8(args.fixture);
  files[`${r}/playdiff.manifest.json`] = strToU8(JSON.stringify(args.manifest, null, 2) + "\n");
  files[`${r}/VERIFY.md`] = strToU8(`# Verify this PlayDiff export

This folder is the documented clean base plus a patch. Nothing here depends on PlayDiff or a Fireworks key.

\`\`\`sh
cd ${r}
git init -q && git add -A && git commit -qm "clean base"
npm ci
git apply --check playdiff.patch
npm test            # optional: see the new test fail first by applying only ${args.testPath}
git apply playdiff.patch
npm run typecheck
npm test
\`\`\`

To confirm the test protects the decision, revert \`src/\` changes from the patch
(keep \`${args.testPath}\`) and run \`npm test\` again: it should fail on an assertion.
`);
  return zipSync(files, { level: 6, mtime: new Date("2026-12-14T00:00:00Z") });
}

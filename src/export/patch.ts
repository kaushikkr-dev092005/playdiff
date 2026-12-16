/**
 * Minimal unified diff writer producing `git apply`-compatible patches.
 * Files are small, so an O(n*m) LCS is fine and keeps the output stable.
 */
export type FileChange = { path: string; before: string | null; after: string | null };

type Op = { t: " " | "-" | "+"; line: string };

function splitLines(text: string): { lines: string[]; trailingNewline: boolean } {
  if (text === "") return { lines: [], trailingNewline: true };
  const trailingNewline = text.endsWith("\n");
  const body = trailingNewline ? text.slice(0, -1) : text;
  return { lines: body.split("\n"), trailingNewline };
}

function diffLines(a: string[], b: string[]): Op[] {
  const n = a.length;
  const m = b.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ t: " ", line: a[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) ops.push({ t: "-", line: a[i++]! });
    else ops.push({ t: "+", line: b[j++]! });
  }
  while (i < n) ops.push({ t: "-", line: a[i++]! });
  while (j < m) ops.push({ t: "+", line: b[j++]! });
  return ops;
}

function hunks(ops: Op[], context = 3) {
  const out: { aStart: number; aLen: number; bStart: number; bLen: number; ops: Op[] }[] = [];
  const changeIdx = ops.map((o, k) => (o.t !== " " ? k : -1)).filter((k) => k >= 0);
  if (!changeIdx.length) return out;
  let groups: [number, number][] = [];
  for (const k of changeIdx) {
    const last = groups[groups.length - 1];
    if (last && k - last[1] <= context * 2) last[1] = k;
    else groups.push([k, k]);
  }
  // precompute line numbers
  const aLine: number[] = [];
  const bLine: number[] = [];
  let a = 1;
  let b = 1;
  for (const o of ops) {
    aLine.push(a);
    bLine.push(b);
    if (o.t !== "+") a++;
    if (o.t !== "-") b++;
  }
  for (const [s, e] of groups) {
    const from = Math.max(0, s - context);
    const to = Math.min(ops.length - 1, e + context);
    const slice = ops.slice(from, to + 1);
    const aLen = slice.filter((o) => o.t !== "+").length;
    const bLen = slice.filter((o) => o.t !== "-").length;
    out.push({ aStart: aLen ? aLine[from]! : aLine[from]! - 1, aLen, bStart: bLen ? bLine[from]! : bLine[from]! - 1, bLen, ops: slice });
  }
  groups = [];
  return out;
}

export function unifiedFileDiff(change: FileChange): string {
  const { path, before, after } = change;
  const header: string[] = [`diff --git a/${path} b/${path}`];
  if (before === null) header.push("new file mode 100644");
  if (after === null) header.push("deleted file mode 100644");
  header.push(before === null ? "--- /dev/null" : `--- a/${path}`);
  header.push(after === null ? "+++ /dev/null" : `+++ b/${path}`);
  const A = splitLines(before ?? "");
  const B = splitLines(after ?? "");
  const ops = diffLines(A.lines, B.lines);
  const body: string[] = [];
  for (const h of hunks(ops)) {
    body.push(`@@ -${h.aStart},${h.aLen} +${h.bStart},${h.bLen} @@`);
    for (const o of h.ops) body.push(o.t + o.line);
  }
  if (!body.length) return "";
  // Mark missing trailing newlines on the last line of either side.
  const lastA = A.lines.length && !A.trailingNewline;
  const lastB = B.lines.length && !B.trailingNewline;
  if (lastA || lastB) {
    const res: string[] = [];
    for (let k = 0; k < body.length; k++) {
      res.push(body[k]!);
      const line = body[k]!;
      if (lastA && (line.startsWith("-") || line.startsWith(" ")) && line.slice(1) === A.lines[A.lines.length - 1] && isLastOf(body, k, "a"))
        res.push("\\ No newline at end of file");
      else if (lastB && line.startsWith("+") && line.slice(1) === B.lines[B.lines.length - 1] && isLastOf(body, k, "b"))
        res.push("\\ No newline at end of file");
    }
    return header.concat(res).join("\n") + "\n";
  }
  return header.concat(body).join("\n") + "\n";
}

function isLastOf(body: string[], k: number, side: "a" | "b"): boolean {
  for (let j = k + 1; j < body.length; j++) {
    const c = body[j]![0];
    if (side === "a" && (c === "-" || c === " ")) return false;
    if (side === "b" && (c === "+" || c === " ")) return false;
  }
  return true;
}

export function unifiedPatch(changes: readonly FileChange[]): string {
  return changes
    .slice()
    .sort((x, y) => (x.path < y.path ? -1 : 1))
    .map(unifiedFileDiff)
    .filter(Boolean)
    .join("");
}

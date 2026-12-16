/** Shannon entropy (bits) of a partition, weighting each program hypothesis equally. */
export function partitionEntropy(groupSizes: readonly number[]): number {
  const n = groupSizes.reduce((a, b) => a + b, 0);
  if (n === 0) return 0;
  let h = 0;
  for (const size of groupSizes) {
    if (size === 0) continue;
    const p = size / n;
    h -= p * Math.log2(p);
  }
  return h;
}

/** Deduplicate candidates whose program has the same canonical form. Keeps the first. */
export function dedupeBy<T>(items: readonly T[], key: (t: T) => string): { kept: T[]; duplicates: [T, T][] } {
  const seen = new Map<string, T>();
  const kept: T[] = [];
  const duplicates: [T, T][] = [];
  for (const it of items) {
    const k = key(it);
    const prev = seen.get(k);
    if (prev) duplicates.push([it, prev]);
    else {
      seen.set(k, it);
      kept.push(it);
    }
  }
  return { kept, duplicates };
}

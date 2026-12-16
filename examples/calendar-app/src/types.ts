/** Minutes since 1970-01-01T00:00Z. UTC only. */
export type Occurrence = { id: string; seriesStart: number; start: number; durationMin: number };
export type Series = { title: string; occurrences: Occurrence[] };

import type { Series } from "./types";
import { newStart } from "./rule";

/** "Move this and all future meetings": earlier meetings never change. */
export function shiftFromHere(series: Series, fromId: string, deltaMin: number): Series {
  const idx = series.occurrences.findIndex((o) => o.id === fromId);
  if (idx < 0) return series;
  return {
    ...series,
    occurrences: series.occurrences.map((o, i) => (i < idx ? o : { ...o, start: newStart(o, deltaMin), seriesStart: o.seriesStart + deltaMin })),
  };
}

export function reschedule(series: Series, id: string, start: number): Series {
  return { ...series, occurrences: series.occurrences.map((o) => (o.id === id ? { ...o, start } : o)) };
}

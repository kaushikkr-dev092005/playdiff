// Where a future occurrence goes when "this and all future" is moved.
// Emitted by PlayDiff from a checked policy. Rule: retime(to: later(time: currentStart))
import type { Occurrence } from "./types";

export function newStart(occurrence: Occurrence, deltaMin: number): number {
  const rule: (o: Occurrence) => number = (it1) => (it1.start + deltaMin);
  return rule(occurrence);
}

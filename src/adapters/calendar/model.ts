/**
 * Calendar: one rule, "move this and all future meetings one hour later".
 * A small weekly series in UTC with stable occurrence IDs. Times are minutes
 * since 1970-01-01T00:00Z. Limitations (explicit): UTC only, no DST, no
 * time zones, one series, weekly recurrence only, no all-day events.
 */
export type Occurrence = {
  id: string;
  /** Where the series rule puts this occurrence. */
  seriesStart: number;
  /** Where it actually is (differs when someone rescheduled it by hand). */
  start: number;
  durationMin: number;
};

export type CalState = { title: string; occurrences: Occurrence[] };

export type CalAction =
  { type: "reschedule"; actor: string; id: string; start: number } | { type: "shiftFromHere"; actor: string; id: string; deltaMin: number };

export type CalObservation = { occurrences: { id: string; start: number }[] };

export type CalSpace = { actor: string; firstMonday: string; count: number; hour: number; shiftFrom: number; deltaMin: number; rescheduleBy: number[] };

export const DEFAULT_CAL_SPACE: CalSpace = { actor: "You", firstMonday: "2026-12-07", count: 3, hour: 9, shiftFrom: 2, deltaMin: 60, rescheduleBy: [120] };

const WEEK = 7 * 24 * 60;

export function minutesOf(isoDate: string, hour: number): number {
  return Math.floor(Date.parse(`${isoDate}T00:00:00Z`) / 60000) + hour * 60;
}

export function calInitial(space: CalSpace = DEFAULT_CAL_SPACE): CalState {
  const t0 = minutesOf(space.firstMonday, space.hour);
  return {
    title: "Race debrief",
    occurrences: Array.from({ length: space.count }, (_, i) => ({ id: `occ-${i + 1}`, seriesStart: t0 + i * WEEK, start: t0 + i * WEEK, durationMin: 45 })),
  };
}

export function fmtTime(min: number): string {
  const d = new Date(min * 60000);
  return `${d.toISOString().slice(11, 16)}`;
}
export function fmtDate(min: number): string {
  const d = new Date(min * 60000);
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()]} ${d.toISOString().slice(5, 10)}`;
}
export const fmtWhen = (min: number) => `${fmtDate(min)} ${fmtTime(min)} UTC`;

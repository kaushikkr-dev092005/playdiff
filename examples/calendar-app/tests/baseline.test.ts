import { expect, it } from "vitest";
import { shiftFromHere } from "../src/series";

const H = 60;
const series = {
  title: "Race debrief",
  occurrences: [0, 1, 2].map((i) => ({ id: `occ-${i + 1}`, seriesStart: i * 7 * 24 * H + 9 * H, start: i * 7 * 24 * H + 9 * H, durationMin: 45 })),
};

it("moves this and later meetings, never earlier ones", () => {
  const s = shiftFromHere(series, "occ-2", H);
  expect(s.occurrences.map((o) => o.start - series.occurrences.find((x) => x.id === o.id)!.start)).toEqual([0, H, H]);
});

// PlayDiff decision test. Generated from a trusted template.
// The expected values were approved by a person in PlayDiff; they were not
// computed by the code under test. Do not edit: supersede the decision instead.
import { describe, expect, it } from "vitest";
import { observe, run } from "../../src/board";
import type { Action, BoardObject } from "../../src/types";

export const DECISION_ID = "b8983a8ca8e0877359466fdbaf38b4759539731045e08b18525168f9a2a27eed";
export const REQUIREMENT = "Add Undo to my shared design board.";
export const RULE = null;

const START: BoardObject[] = [
  {"id":"car-07","label":"07","position":{"x":180,"y":200},"paint":"blue"},
];

const ACTIONS: Action[] = [
  {"type":"setPosition","actor":"You","objectId":"car-07","value":{"x":540,"y":200}},
  {"type":"setPaint","actor":"Mira","objectId":"car-07","value":"orange"},
  {"type":"undo","actor":"You"},
];

describe("PlayDiff decision b8983a8ca8e0 (revision 1)", () => {
  it("keeps the approved result after Undo", () => {
    const after = observe(run(START, ACTIONS));
    const obj0 = after.objects.find((o) => o.id === "car-07");
    expect(obj0, "object car-07 exists").toBeDefined();
    expect(obj0?.position, "car-07 position").toEqual({"x":180,"y":200});
    expect(obj0?.paint, "car-07 paint").toEqual("orange");
  });
});

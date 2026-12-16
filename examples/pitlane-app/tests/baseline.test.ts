import { describe, expect, it } from "vitest";
import { observe, run } from "../src/board";
import type { Action, BoardObject } from "../src/types";

// Single-user baseline. Every Undo implementation shipped so far passes these.
const car: BoardObject = { id: "car-07", label: "07", position: { x: 180, y: 200 }, paint: "blue" };
const LEFT = { x: 180, y: 200 };
const RIGHT = { x: 540, y: 200 };

describe("single-user undo baseline", () => {
  it("undoes a move", () => {
    const actions: Action[] = [
      { type: "setPosition", actor: "You", objectId: "car-07", value: RIGHT },
      { type: "undo", actor: "You" },
    ];
    expect(observe(run([car], actions)).objects[0]).toEqual({ id: "car-07", position: LEFT, paint: "blue" });
  });

  it("undoes only the latest of two edits", () => {
    const actions: Action[] = [
      { type: "setPosition", actor: "You", objectId: "car-07", value: RIGHT },
      { type: "setPaint", actor: "You", objectId: "car-07", value: "orange" },
      { type: "undo", actor: "You" },
    ];
    expect(observe(run([car], actions)).objects[0]).toEqual({ id: "car-07", position: RIGHT, paint: "blue" });
  });

  it("does nothing when there is nothing to undo", () => {
    expect(observe(run([car], [{ type: "undo", actor: "You" }])).objects[0]).toEqual({
      id: "car-07",
      position: LEFT,
      paint: "blue",
    });
  });
});

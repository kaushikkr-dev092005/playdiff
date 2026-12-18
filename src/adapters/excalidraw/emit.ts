import { emitExpression, renderProgram, validateProgram, type Expr } from "../../policies/language.ts";
import { contentHash } from "../../engine/hash.ts";
import { SIMILAR_LANGUAGE } from "./language.ts";
import type { XShape, XState } from "./model.ts";
import { xBaseline } from "./scenes.ts";

/** Fixed output paths inside the upstream checkout. Never derived from input. */
export const X_PATHS = {
  action: "packages/excalidraw/actions/actionSelectSimilar.ts",
  rule: "packages/excalidraw/actions/selectSimilarRule.ts",
  types: "packages/excalidraw/actions/types.ts",
  index: "packages/excalidraw/actions/index.ts",
  en: "packages/excalidraw/locales/en.json",
  test: "packages/excalidraw/tests/selectSimilar.test.tsx",
  observer: "packages/excalidraw/tests/playdiff-observe.test.tsx",
} as const;

export function similarPolicyHash(expr: Expr) {
  return contentHash({ language: SIMILAR_LANGUAGE.id, version: SIMILAR_LANGUAGE.version, expr });
}

/** The similarity rule module, emitted from a checked program with fixed templates. */
export function emitRuleModule(expr: Expr): string {
  const v = validateProgram(SIMILAR_LANGUAGE, expr);
  if (!v.ok) throw new Error("refusing to emit an invalid policy: " + v.errors.join("; "));
  const fn = emitExpression(SIMILAR_LANGUAGE, expr);
  return `import type { ExcalidrawElement } from "@excalidraw/element/types";

// Which shapes count as "similar" to the selected reference shape.
// Rule: ${renderProgram(expr).replace(/\*\//g, "* /")}
export const isSimilarElement = (
  element: ExcalidrawElement,
  reference: ExcalidrawElement,
): boolean => {
  const matches: (element: ExcalidrawElement) => boolean = ${fn};
  return matches(element) === true;
};
`;
}

/** The action itself. Hand-written once, following actionSelectAll.ts conventions; identical for every candidate. */
export const ACTION_MODULE = `import { getNonDeletedElements } from "@excalidraw/element";

import { CaptureUpdateAction } from "@excalidraw/history";

import type { ExcalidrawElement } from "@excalidraw/element/types";

import { selectGroupsForSelectedElements } from "../components/App.selection";

import { selectAllIcon } from "../components/icons";

import { register } from "./register";
import { isSimilarElement } from "./selectSimilarRule";

/**
 * Shapes this first version of "Select similar" supports: ungrouped,
 * unlocked, non-deleted rectangles with a solid, fully opaque fill.
 */
export const isSelectSimilarCandidate = (element: ExcalidrawElement) =>
  !element.isDeleted &&
  !element.locked &&
  element.type === "rectangle" &&
  element.groupIds.length === 0 &&
  element.fillStyle === "solid" &&
  element.opacity === 100;

const getReference = (
  elements: readonly ExcalidrawElement[],
  selectedElementIds: Readonly<{ [id: string]: true }>,
) => {
  const selected = elements.filter(
    (element) => !element.isDeleted && selectedElementIds[element.id],
  );
  const [reference] = selected;
  return selected.length === 1 && reference && isSelectSimilarCandidate(reference)
    ? reference
    : null;
};

export const actionSelectSimilar = register({
  name: "selectSimilar",
  label: "labels.selectSimilar",
  icon: selectAllIcon,
  trackEvent: { category: "canvas" },
  viewMode: false,
  predicate: (elements, appState) =>
    getReference(elements, appState.selectedElementIds) !== null,
  perform: (elements, appState, value, app) => {
    const reference = getReference(elements, appState.selectedElementIds);
    if (!reference || appState.selectedLinearElement?.isEditing) {
      return false;
    }

    const selectedElementIds = elements
      .filter(
        (element) =>
          isSelectSimilarCandidate(element) &&
          (element.id === reference.id || isSimilarElement(element, reference)),
      )
      .reduce((map: Record<ExcalidrawElement["id"], true>, element) => {
        map[element.id] = true;
        return map;
      }, {});

    return {
      appState: {
        ...appState,
        ...selectGroupsForSelectedElements(
          {
            editingGroupId: null,
            selectedElementIds,
          },
          getNonDeletedElements(elements),
          appState,
          app,
        ),
        selectedLinearElement: null,
      },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    };
  },
});
`;

function insertAfter(text: string, anchor: string, line: string, file: string): string {
  const i = text.indexOf(anchor);
  if (i < 0) throw new Error(`integration anchor not found in ${file}: ${anchor.trim()}`);
  if (text.includes(line)) return text;
  const end = text.indexOf("\n", i) + 1;
  return text.slice(0, end) + line + text.slice(end);
}

/** Registration edits on the pinned upstream files. Throws if the upstream layout changed. */
export function registrationEdits(base: { types: string; index: string; en: string }) {
  return {
    types: insertAfter(base.types, '  | "selectAll"\n', '  | "selectSimilar"\n', X_PATHS.types),
    index: insertAfter(
      base.index,
      'export { actionSelectAll } from "./actionSelectAll";\n',
      'export { actionSelectSimilar } from "./actionSelectSimilar";\n',
      X_PATHS.index,
    ),
    en: insertAfter(base.en, '    "selectAll": "Select all",\n', '    "selectSimilar": "Select similar",\n', X_PATHS.en),
  };
}

export type CandidateFiles = Record<string, string>;

/** All files a candidate implementation changes or adds, relative to the upstream root. */
export function candidateFiles(base: { types: string; index: string; en: string }, expr: Expr): CandidateFiles {
  const r = registrationEdits(base);
  return { [X_PATHS.types]: r.types, [X_PATHS.index]: r.index, [X_PATHS.en]: r.en, [X_PATHS.action]: ACTION_MODULE, [X_PATHS.rule]: emitRuleModule(expr) };
}

const lit = (v: unknown) => JSON.stringify(v);

/**
 * Text for a `//` comment in generated source. JSON.stringify escapes \n and \r
 * but not U+2028 or U+2029, which also end a line in JavaScript.
 */
const commentText = (v: string) =>
  lit(v)
    .slice(1, -1)
    .replace(/[\u2028\u2029]/g, (c) => "\\u" + c.charCodeAt(0).toString(16))
    .replace(/\*\//g, "* /");

function sceneRows(state: XState) {
  return state.elements.map((e: XShape) => ({
    label: e.label,
    type: e.type,
    x: e.x,
    y: e.y,
    width: e.width,
    height: e.height,
    backgroundColor: e.backgroundColor,
    strokeColor: e.strokeColor,
    fillStyle: e.fillStyle,
    opacity: e.opacity,
    strokeWidth: e.strokeWidth,
    locked: e.locked,
    isDeleted: e.isDeleted,
    groupIds: e.groupIds,
  }));
}

function labelsOf(state: XState, ids: string[]) {
  return state.elements.filter((e) => ids.includes(e.id)).map((e) => e.label);
}

/**
 * Native Vitest test for the upstream repo, from a trusted template. The
 * expected selection comes from the approved decision (as shape labels),
 * never from the implementation. Element IDs are generated by the editor.
 */
export function emitNativeTest(d: { id: string; requirement: string; initial: XState; expectedIds: string[]; rule: string | null }): string {
  const cases = [
    {
      name: `approved decision ${d.id.slice(0, 12)}`,
      rows: sceneRows(d.initial),
      reference: labelsOf(d.initial, d.initial.selected),
      expected: labelsOf(d.initial, d.expectedIds),
    },
    ...xBaseline().map((c) => ({
      name: `baseline: ${c.label}`,
      rows: sceneRows(c.initial),
      reference: labelsOf(c.initial, c.initial.selected),
      expected: labelsOf(c.initial, c.assertions[0]!.expected as string[]),
    })),
  ];
  return `import React from "react";

import { reseed } from "@excalidraw/common";

import { actionSelectAll, actionSelectSimilar } from "../actions";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { act, render, unmountComponent } from "./test-utils";

// Decision ${commentText(d.id)}
// Requirement: ${commentText(d.requirement)}
// Rule: ${d.rule ? commentText(d.rule) : "(example only)"}
// Expected selections were approved by a person; they are not computed by the code under test.

unmountComponent();

const { h } = window;

type Row = {
  label: string;
  type: "rectangle" | "ellipse" | "diamond";
  x: number;
  y: number;
  width: number;
  height: number;
  backgroundColor: string;
  strokeColor: string;
  fillStyle: "solid" | "hachure" | "cross-hatch";
  opacity: number;
  strokeWidth: number;
  locked: boolean;
  isDeleted: boolean;
  groupIds: string[];
};

const CASES: { name: string; rows: Row[]; reference: string[]; expected: string[] }[] = ${JSON.stringify(cases, null, 2)};

const selectedIds = () =>
  new Set(
    Object.entries(h.state.selectedElementIds)
      .filter(([, selected]) => selected)
      .map(([id]) => id),
  );

const build = (rows: Row[]) => {
  const elements = rows.map(({ label, ...props }) => API.createElement(props));
  API.setElements(elements);
  const byLabel = new Map(rows.map((row, i) => [row.label, elements[i]!]));
  return { elements, byLabel };
};

const snapshot = () =>
  h.elements.map((el) => [
    el.id,
    el.x,
    el.y,
    el.width,
    el.height,
    el.angle,
    el.backgroundColor,
    el.strokeColor,
    el.fillStyle,
    el.opacity,
  ]);

describe("select similar", () => {
  beforeEach(async () => {
    localStorage.clear();
    reseed(7);
    await render(<Excalidraw />);
  });

  for (const c of CASES) {
    it(c.name, () => {
      const { byLabel } = build(c.rows);
      API.setSelectedElements(c.reference.map((label) => byLabel.get(label)!));
      const before = snapshot();
      act(() => {
        h.app.actionManager.executeAction(actionSelectSimilar);
      });
      expect(selectedIds()).toEqual(
        new Set(c.expected.map((label) => byLabel.get(label)!.id)),
      );
      // Selection only: geometry, colors and document order are unchanged.
      expect(snapshot()).toEqual(before);
    });
  }

  it("keeps Select all and its shortcut", () => {
    const { elements } = build(CASES[0]!.rows.filter((row) => !row.isDeleted && !row.locked));
    API.setSelectedElements([elements[0]!]);
    act(() => {
      h.app.actionManager.executeAction(actionSelectAll);
    });
    expect(selectedIds().size).toBe(elements.length);
    expect(h.app.actionManager.actions.selectAll.keyTest).toBeDefined();
  });
});
`;
}

/** Temporary instrumentation (never part of the final diff): records native selections for given scenes. */
export function emitObserverTest(): string {
  return `import fs from "fs";

import React from "react";

import { reseed } from "@excalidraw/common";

import { actionSelectSimilar } from "../actions";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { act, render, unmountComponent } from "./test-utils";

unmountComponent();

const { h } = window;
const input = JSON.parse(fs.readFileSync(process.env.PLAYDIFF_SCENES!, "utf8"));
const results: unknown[] = [];

describe("playdiff observer", () => {
  beforeEach(async () => {
    localStorage.clear();
    reseed(7);
    await render(<Excalidraw />);
  });
  afterAll(() => {
    fs.writeFileSync(process.env.PLAYDIFF_OUT!, JSON.stringify(results, null, 2));
  });
  for (const scene of input.scenes) {
    it(scene.name, () => {
      const elements = scene.rows.map(({ label, ...props }: any) => API.createElement(props));
      API.setElements(elements);
      const ids = new Map(scene.rows.map((r: any, i: number) => [r.label, elements[i].id]));
      API.setSelectedElements(scene.reference.map((l: string) => elements[scene.rows.findIndex((r: any) => r.label === l)]));
      const order = h.elements.map((e) => e.id);
      act(() => {
        h.app.actionManager.executeAction(actionSelectSimilar);
      });
      const selected = Object.keys(h.state.selectedElementIds).filter((id) => h.state.selectedElementIds[id]);
      const labelOf = new Map([...ids].map(([l, id]) => [id, l]));
      results.push({
        name: scene.name,
        nativeIds: selected.sort(),
        selectedLabels: selected.map((id) => labelOf.get(id)).sort(),
        orderUnchanged: JSON.stringify(order) === JSON.stringify(h.elements.map((e) => e.id)),
        registered: h.app.actionManager.actions.selectSimilar === actionSelectSimilar,
      });
    });
  }
});
`;
}

export { sceneRows, labelsOf };

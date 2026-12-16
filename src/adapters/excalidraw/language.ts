import type { Language, OpSpec } from "../../policies/language.ts";
import type { XShape } from "./model.ts";

/**
 * Approved primitives for "Select similar": typed field equality between a
 * candidate shape and the selected reference, composed with and / or / not.
 * The model may only combine these; it never writes code.
 */
export const SIMILAR_FIELDS = ["backgroundColor", "strokeColor", "fillStyle", "strokeWidth", "opacity", "type"] as const;
export type SimilarField = (typeof SIMILAR_FIELDS)[number];

export type SimilarCtx = { reference: XShape };
export type SimilarResult = { kind: "select"; where: (el: XShape) => unknown };

const ops: OpSpec<SimilarCtx>[] = [
  {
    op: "select",
    result: "Selection",
    doc: "Select every supported shape for which the predicate holds. The reference stays selected.",
    args: { where: { kind: "fn", type: "Bool", itemType: "Shape" } },
    eval: (a) => ({ kind: "select", where: a.where }),
    emit: (a) => a.where!,
  },
  {
    op: "sameAs",
    result: "Bool",
    itemType: "Shape",
    doc: "The shape has the same value as the reference for this field.",
    args: { field: { kind: "enum", values: SIMILAR_FIELDS } },
    eval: (a, env) => (env.item as XShape)[a.field as SimilarField] === env.ctx.reference[a.field as SimilarField],
    emit: (a, s) => `${s.itemVar}[${a.field}] === reference[${a.field}]`,
  },
];

export const SIMILAR_LANGUAGE: Language<SimilarCtx> = {
  id: "excalidraw.selectSimilar",
  version: "1.0.0",
  rootType: "Selection",
  ops,
  limits: { maxDepth: 8, maxNodes: 24, maxOps: 5000 },
};

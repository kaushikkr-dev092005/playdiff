import type { Language } from "../../src/policies/language.ts";
import { UNDO_LANGUAGE } from "../../src/adapters/pitlane/language.ts";
import { CART_LANGUAGE } from "../../src/adapters/cart/language.ts";
import { CAL_LANGUAGE } from "../../src/adapters/calendar/language.ts";
import { SIMILAR_LANGUAGE } from "../../src/adapters/excalidraw/language.ts";

/**
 * Public contract the server may share with the model for each app: the
 * operation language and a plain description of the domain. No reference
 * solutions, hidden cases or private files are included here.
 */
export type ServerApp = {
  id: string;
  language: Language<any>;
  domain: string;
  baselineDescription: string;
  publicExamples: string[];
};

export const SERVER_APPS: Record<string, ServerApp> = {
  pitlane: {
    id: "pitlane",
    language: UNDO_LANGUAGE,
    domain:
      "A shared design board. Several people edit objects. Each edit is an absolute assignment of one field (position or paint) of one object, recorded in history with its author and a stable sequence id. Pressing Undo runs the program; a replay result rebuilds the board from the initial state by applying the returned edits in order, and they become the new history.",
    baselineDescription:
      "Single-user baseline (must keep passing): when one person makes edits alone and presses Undo, the board returns to exactly how it was before that person's last edit.",
    publicExamples: ['A program that does nothing: {"op":"keep"}', 'Conditional syntax: {"op":"if","cond":<Bool>,"then":<Result>,"else":<Result>}'],
  },
  cart: {
    id: "cart",
    language: CART_LANGUAGE,
    domain:
      "A checkout. The cart has line items, one discount (a fixed amount, or a percentage with an optional cap) and a tax rate. All money is integer cents. The program chooses the base amount the discount is computed on and the base amount the tax is computed on.",
    baselineDescription:
      "Must keep passing: with no tax the discount simply comes off the subtotal, with no discount tax is charged on the subtotal, and an empty cart totals zero.",
    publicExamples: ['Receipt syntax: {"op":"bill","discountBase":<Money>,"taxBase":<Money>}', 'Arithmetic syntax: {"op":"plus","a":<Money>,"b":<Money>}'],
  },
  calendar: {
    id: "calendar",
    language: CAL_LANGUAGE,
    domain:
      "A weekly meeting series. The user moves one meeting and all future meetings by a requested amount. Some future meetings may have been rescheduled by hand beforehand. The program computes the new start time of each affected meeting; earlier meetings never move.",
    baselineDescription: "Must keep passing: when no meeting was rescheduled by hand, the chosen meeting and every later one move by the requested amount.",
    publicExamples: ['Rule syntax: {"op":"retime","to":<Time>}', 'Conditional syntax: {"op":"if","cond":<Bool>,"then":<Time>,"else":<Time>}'],
  },
  excalidraw: {
    id: "excalidraw",
    language: SIMILAR_LANGUAGE,
    domain:
      "A drawing canvas. Exactly one shape is selected as the reference. Select similar selects the reference and every supported shape for which the predicate holds.",
    baselineDescription: "Identical shapes are selected; shapes that differ in every style are not.",
    publicExamples: ['{"op":"select","where":{"op":"sameAs","field":"type"}}'],
  },
};

import type { Language } from "../../src/policies/language.ts";
import { UNDO_LANGUAGE } from "../../src/adapters/pitlane/language.ts";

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
};

export function registerServerApp(app: ServerApp) {
  SERVER_APPS[app.id] = app;
}

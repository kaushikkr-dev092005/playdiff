/** Reference decisions for Cart and Calendar used by verify:export. Expected values come from the independent rules. */
import type { Decision } from "../src/export/decision.ts";
import type { Expr } from "../src/policies/language.ts";
import { decisionCase } from "../src/studio/flow.ts";
import { localRepair } from "../src/policies/repair.ts";
import { cartBaseline, cartObservable, CART_ADAPTER_VERSION, createCartAdapter, RECEIPT_FIELDS } from "../src/adapters/cart/adapter.ts";
import { CART_LANGUAGE } from "../src/adapters/cart/language.ts";
import { CART_RULES } from "../src/adapters/cart/policies.ts";
import { cartInitial, DEFAULT_CART_SPACE } from "../src/adapters/cart/model.ts";
import { CART_BASE_PATHS, CART_RULE_PATH, cartExport } from "../src/adapters/cart/export.ts";
import { calBaseline, calObservable, CALENDAR_ADAPTER_VERSION, createCalendarAdapter } from "../src/adapters/calendar/adapter.ts";
import { CAL_LANGUAGE } from "../src/adapters/calendar/language.ts";
import { CAL_RULES, calRuleCase } from "../src/adapters/calendar/policies.ts";
import { calInitial, DEFAULT_CAL_SPACE, type CalAction } from "../src/adapters/calendar/model.ts";
import { CAL_BASE_PATHS, CAL_RULE_PATH, calExport } from "../src/adapters/calendar/export.ts";

type SimpleApp = {
  id: string;
  version: string;
  dir: string;
  paths: readonly string[];
  rulePath: string;
  requirement: string;
  initial: unknown;
  actions: unknown[];
  assertions: { path: string; expected: unknown }[];
  rule: { id: string; text: string } | null;
  repair(d: Decision): Expr | null;
  exportFn(base: Record<string, string>, d: Decision, expr: Expr | null): { patch: string; patchHash: string; test: { path: string; hash: string } };
};

const cartRule = CART_RULES.find((r) => r.id === "discount-on-taxed-total")!;
const cart = { ...cartInitial(), discount: { kind: "percent" as const, basisPoints: 1000, capCents: null } };
const cartReceipt = cartRule.receipt(cart);

const cal = calInitial();
const calActions: CalAction[] = [
  { type: "reschedule", actor: "You", id: "occ-3", start: cal.occurrences[2]!.seriesStart + 120 },
  { type: "shiftFromHere", actor: "You", id: "occ-2", deltaMin: 60 },
];
const calRule = CAL_RULES.find((r) => r.id === "keep-exceptions")!;

export const SIMPLE_APPS: SimpleApp[] = [
  {
    id: "cart",
    version: CART_ADAPTER_VERSION,
    dir: "examples/cart-app",
    paths: CART_BASE_PATHS,
    rulePath: CART_RULE_PATH,
    requirement: "Apply the discount and calculate tax.",
    initial: cart,
    actions: [{ type: "checkout", actor: "You" }],
    assertions: RECEIPT_FIELDS.map((f) => ({ path: `receipt.${f}`, expected: cartReceipt[f] })),
    rule: { id: cartRule.id, text: cartRule.text },
    repair: (d) =>
      localRepair(createCartAdapter(DEFAULT_CART_SPACE) as never, cartObservable, CART_LANGUAGE, [decisionCase(d) as never, ...cartBaseline()], {
        maxSize: 9,
        timeBudgetMs: 10000,
      }).expr,
    exportFn: cartExport,
  },
  {
    id: "calendar",
    version: CALENDAR_ADAPTER_VERSION,
    dir: "examples/calendar-app",
    paths: CAL_BASE_PATHS,
    rulePath: CAL_RULE_PATH,
    requirement: "Move this and all future meetings one hour later.",
    initial: cal,
    actions: calActions,
    assertions: calRuleCase(calRule, "x", "x", cal, calActions)!.assertions,
    rule: { id: calRule.id, text: calRule.text },
    repair: (d) =>
      localRepair(
        createCalendarAdapter(DEFAULT_CAL_SPACE) as never,
        calObservable,
        CAL_LANGUAGE,
        [decisionCase(d) as never, ...calBaseline(DEFAULT_CAL_SPACE)],
        { maxSize: 8, timeBudgetMs: 10000 },
      ).expr,
    exportFn: calExport,
  },
];

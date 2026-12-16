/**
 * A small typed, composable expression language for application behavior.
 * Programs are plain JSON data ({ op, ...args }). Adapters register the
 * primitives they approve; this module owns validation, bounded
 * interpretation and trusted-template TypeScript emission. There is no
 * dynamic evaluation of model-provided text anywhere in this path.
 */

export type Expr = { op: string; [key: string]: unknown };

export type ArgSpec =
  | { kind: "expr"; type: string; optional?: boolean; defaultExpr?: Expr; doc?: string }
  /** A function argument evaluated once per item (e.g. a predicate over events). */
  | { kind: "fn"; type: string; itemType: string; doc?: string }
  | { kind: "enum"; values: readonly string[]; doc?: string }
  | { kind: "int"; min: number; max: number; doc?: string };

export type Scope = { itemType: string | null; itemVar: string | null; depth: number };

export type EvalEnv<Ctx> = {
  ctx: Ctx;
  item: unknown;
  tick: () => void;
};

export interface OpSpec<Ctx> {
  op: string;
  result: string;
  doc: string;
  args: Record<string, ArgSpec>;
  /** When set, the op reads the current item and may only appear inside a fn argument over this type. */
  itemType?: string;
  /** Arguments are already evaluated; fn arguments arrive as (item) => value. */
  eval(args: Record<string, any>, env: EvalEnv<Ctx>): unknown;
  /** Children arrive as emitted TypeScript expressions; fn args arrive as arrow functions. */
  emit(args: Record<string, string>, scope: Scope): string;
}

export type Limits = { maxDepth: number; maxNodes: number; maxOps: number };

export interface Language<Ctx> {
  id: string;
  version: string;
  rootType: string;
  ops: readonly OpSpec<Ctx>[];
  limits: Limits;
}

export class PolicyError extends Error {
  constructor(
    message: string,
    readonly path: string,
  ) {
    super(`${path || "$"}: ${message}`);
  }
}

export class BudgetError extends Error {}

/** Built-in polymorphic and boolean combinators available to every language. */
const BUILTIN = new Set(["if", "and", "or", "not", "true", "false"]);

const TABLES = new WeakMap<object, Map<string, OpSpec<any>>>();

export function opTable<Ctx>(lang: Language<Ctx>): Map<string, OpSpec<Ctx>> {
  const hit = TABLES.get(lang);
  if (hit) return hit as Map<string, OpSpec<Ctx>>;
  const m = new Map<string, OpSpec<Ctx>>();
  for (const o of lang.ops) {
    if (BUILTIN.has(o.op) || m.has(o.op)) throw new Error(`duplicate op ${o.op}`);
    m.set(o.op, o);
  }
  TABLES.set(lang, m);
  return m;
}

export type ValidationResult = { ok: true; nodes: number; depth: number } | { ok: false; errors: string[] };

/** Type-checks a program: known ops only, no unknown keys, literal ranges, scopes, depth and size limits. */
export function validateProgram<Ctx>(lang: Language<Ctx>, program: unknown): ValidationResult {
  const table = opTable(lang);
  const errors: string[] = [];
  let nodes = 0;
  let maxDepth = 0;

  const visit = (value: unknown, expected: string, scope: Scope, path: string): void => {
    if (errors.length > 20) return;
    nodes++;
    maxDepth = Math.max(maxDepth, scope.depth);
    if (nodes > lang.limits.maxNodes) {
      if (nodes === lang.limits.maxNodes + 1) errors.push(`${path}: program exceeds ${lang.limits.maxNodes} nodes`);
      return;
    }
    if (scope.depth > lang.limits.maxDepth) {
      errors.push(`${path}: program exceeds depth ${lang.limits.maxDepth}`);
      return;
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      errors.push(`${path}: expected an expression object of type ${expected}`);
      return;
    }
    const expr = value as Record<string, unknown>;
    const op = expr.op;
    if (typeof op !== "string") {
      errors.push(`${path}: missing string "op"`);
      return;
    }
    const keys = Object.keys(expr).filter((k) => k !== "op");
    const next = (s: Scope): Scope => ({ ...s, depth: s.depth + 1 });

    if (BUILTIN.has(op)) {
      const allowed: Record<string, string[]> = {
        if: ["cond", "then", "else"],
        and: ["args"],
        or: ["args"],
        not: ["arg"],
        true: [],
        false: [],
      };
      for (const k of keys) if (!allowed[op]!.includes(k)) errors.push(`${path}.${k}: unknown key for ${op}`);
      if (op === "if") {
        visit(expr.cond, "Bool", next(scope), `${path}.cond`);
        visit(expr.then, expected, next(scope), `${path}.then`);
        visit(expr.else, expected, next(scope), `${path}.else`);
        return;
      }
      if (expected !== "Bool") {
        errors.push(`${path}: ${op} produces Bool but ${expected} is required`);
        return;
      }
      if (op === "not") visit(expr.arg, "Bool", next(scope), `${path}.arg`);
      if (op === "and" || op === "or") {
        const args = expr.args;
        if (!Array.isArray(args) || args.length < 2 || args.length > 8) {
          errors.push(`${path}.args: ${op} needs 2 to 8 arguments`);
          return;
        }
        args.forEach((a, i) => visit(a, "Bool", next(scope), `${path}.args[${i}]`));
      }
      return;
    }

    const spec = table.get(op);
    if (!spec) {
      errors.push(`${path}: unknown operator "${op.slice(0, 40)}"`);
      return;
    }
    if (spec.result !== expected) {
      errors.push(`${path}: ${op} produces ${spec.result} but ${expected} is required`);
      return;
    }
    if (spec.itemType && scope.itemType !== spec.itemType) {
      errors.push(`${path}: ${op} can only be used inside a predicate over ${spec.itemType}`);
      return;
    }
    for (const k of keys) if (!(k in spec.args)) errors.push(`${path}.${k}: unknown key for ${op}`);
    for (const [name, arg] of Object.entries(spec.args)) {
      const v = expr[name];
      const p = `${path}.${name}`;
      if (v === undefined) {
        if (arg.kind === "expr" && arg.optional) continue;
        errors.push(`${p}: required`);
        continue;
      }
      switch (arg.kind) {
        case "expr":
          visit(v, arg.type, next(scope), p);
          break;
        case "fn":
          visit(v, arg.type, { itemType: arg.itemType, itemVar: `it${scope.depth + 1}`, depth: scope.depth + 1 }, p);
          break;
        case "enum":
          if (typeof v !== "string" || !arg.values.includes(v)) errors.push(`${p}: must be one of ${arg.values.join(", ")}`);
          break;
        case "int":
          if (typeof v !== "number" || !Number.isInteger(v) || v < arg.min || v > arg.max) errors.push(`${p}: must be an integer in [${arg.min}, ${arg.max}]`);
          break;
      }
    }
  };

  visit(program, lang.rootType, { itemType: null, itemVar: null, depth: 0 }, "$");
  return errors.length ? { ok: false, errors } : { ok: true, nodes, depth: maxDepth };
}

/** Evaluates a validated program with an operation budget. */
export function evaluate<Ctx>(lang: Language<Ctx>, program: Expr, ctx: Ctx, maxOps = lang.limits.maxOps): unknown {
  const table = opTable(lang);
  let ops = 0;
  const tick = () => {
    if (++ops > maxOps) throw new BudgetError(`operation budget of ${maxOps} exceeded`);
  };
  const ev = (e: Expr, item: unknown): unknown => {
    tick();
    switch (e.op) {
      case "true":
        return true;
      case "false":
        return false;
      case "not":
        return !ev(e.arg as Expr, item);
      case "and":
        return (e.args as Expr[]).every((a) => ev(a, item) === true);
      case "or":
        return (e.args as Expr[]).some((a) => ev(a, item) === true);
      case "if":
        return ev(e.cond as Expr, item) === true ? ev(e.then as Expr, item) : ev(e.else as Expr, item);
    }
    const spec = table.get(e.op);
    if (!spec) throw new PolicyError(`unknown operator ${e.op}`, "");
    const args: Record<string, unknown> = {};
    for (const [name, arg] of Object.entries(spec.args)) {
      const v = e[name];
      if (arg.kind === "expr") {
        const sub = (v ?? arg.defaultExpr) as Expr | undefined;
        args[name] = sub === undefined ? undefined : ev(sub, item);
      } else if (arg.kind === "fn") {
        args[name] = (it: unknown) => ev(v as Expr, it);
      } else args[name] = v;
    }
    return spec.eval(args, { ctx, item, tick });
  };
  return ev(program, undefined);
}

/** Emits a TypeScript expression for a validated program from fixed per-op templates. */
export function emitExpression<Ctx>(lang: Language<Ctx>, program: Expr): string {
  const table = opTable(lang);
  const em = (e: Expr, scope: Scope): string => {
    const next = { ...scope, depth: scope.depth + 1 };
    switch (e.op) {
      case "true":
        return "true";
      case "false":
        return "false";
      case "not":
        return `!(${em(e.arg as Expr, next)})`;
      case "and":
        return "(" + (e.args as Expr[]).map((a) => em(a, next)).join(" && ") + ")";
      case "or":
        return "(" + (e.args as Expr[]).map((a) => em(a, next)).join(" || ") + ")";
      case "if":
        return `(${em(e.cond as Expr, next)} ? ${em(e.then as Expr, next)} : ${em(e.else as Expr, next)})`;
    }
    const spec = table.get(e.op)!;
    const args: Record<string, string> = {};
    for (const [name, arg] of Object.entries(spec.args)) {
      const v = e[name];
      if (arg.kind === "expr") {
        const sub = (v ?? arg.defaultExpr) as Expr | undefined;
        args[name] = sub === undefined ? "undefined" : em(sub, next);
      } else if (arg.kind === "fn") {
        const itemVar = `it${scope.depth + 1}`;
        args[name] = `(${itemVar}) => ${em(v as Expr, { itemType: arg.itemType, itemVar, depth: scope.depth + 1 })}`;
      } else if (arg.kind === "enum") {
        if (!arg.values.includes(v as string)) throw new Error("emit: unvalidated enum");
        args[name] = JSON.stringify(v);
      } else {
        if (typeof v !== "number" || !Number.isInteger(v)) throw new Error("emit: unvalidated int");
        args[name] = String(v);
      }
    }
    return spec.emit(args, scope);
  };
  return em(program, { itemType: null, itemVar: null, depth: 0 });
}

/** Human-readable one-line rendering of a program. */
export function renderProgram(program: unknown): string {
  const r = (v: unknown): string => {
    if (typeof v !== "object" || v === null) return JSON.stringify(v);
    if (Array.isArray(v)) return v.map(r).join(", ");
    const e = v as Record<string, unknown>;
    const rest = Object.entries(e)
      .filter(([k]) => k !== "op")
      .map(([k, val]) => (k === "args" ? r(val) : `${k}: ${r(val)}`));
    return rest.length ? `${String(e.op)}(${rest.join(", ")})` : String(e.op);
  };
  return r(program);
}

/** Describes the language for prompts and documentation. */
export function describeLanguage<Ctx>(lang: Language<Ctx>) {
  return {
    id: lang.id,
    version: lang.version,
    rootType: lang.rootType,
    limits: lang.limits,
    builtins: {
      if: "{op:'if', cond: Bool, then: T, else: T} -> T",
      and: "{op:'and', args: Bool[2..8]} -> Bool",
      or: "{op:'or', args: Bool[2..8]} -> Bool",
      not: "{op:'not', arg: Bool} -> Bool",
      true: "{op:'true'} -> Bool",
      false: "{op:'false'} -> Bool",
    },
    ops: lang.ops.map((o) => ({
      op: o.op,
      result: o.result,
      doc: o.doc,
      ...(o.itemType ? { onlyInsidePredicateOver: o.itemType } : {}),
      args: Object.fromEntries(
        Object.entries(o.args).map(([k, a]) => [
          k,
          a.kind === "expr"
            ? `${a.type}${a.optional ? " (optional)" : ""}`
            : a.kind === "fn"
              ? `predicate: ${a.type} per ${a.itemType}`
              : a.kind === "enum"
                ? `one of ${a.values.join("|")}`
                : `integer ${a.min}..${a.max}`,
        ]),
      ),
    })),
  };
}

import { useState } from "react";
import type { StudioApp } from "../types.ts";
import { cartBaseline, cartObservable, CART_ADAPTER_VERSION, createCartAdapter, RECEIPT_FIELDS } from "../../../adapters/cart/adapter.ts";
import { CART_LANGUAGE } from "../../../adapters/cart/language.ts";
import { CART_AUTHORED, CART_RULES, cartHeldOut, cartRuleCase } from "../../../adapters/cart/policies.ts";
import {
  DEFAULT_CART_SPACE,
  describeDiscount,
  money,
  pct,
  subtotalOf,
  type CartAction,
  type CartObservation,
  type CartSpace,
  type CartState,
  type Discount,
  type Receipt,
} from "../../../adapters/cart/model.ts";
import { CART_BASE_PATHS, cartExport } from "../../../adapters/cart/export.ts";
import { localRepair } from "../../../policies/repair.ts";
import { decisionCase } from "../../flow.ts";
import { canonicalJson } from "../../../engine/canonical.ts";
import { Section } from "../../parts.tsx";
import { z } from "zod";

const raw = import.meta.glob("/examples/cart-app/**/*.{ts,json}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const baseFiles: Record<string, string> = {};
for (const p of CART_BASE_PATHS) if (typeof raw[`/examples/cart-app/${p}`] === "string") baseFiles[p] = raw[`/examples/cart-app/${p}`]!;

const LABEL: Record<string, string> = { subtotal: "Subtotal", discount: "Discount", tax: "Tax", total: "Total" };

function ReceiptCard({ state, differing = [], label }: { state: CartState; differing?: string[]; label: string }) {
  const r = state.receipt;
  return (
    <div
      className="receipt"
      role="img"
      aria-label={`${label}: ${r ? `total ${money(r.total)}, tax ${money(r.tax)}, discount ${money(r.discount)}` : "not checked out yet"}`}
    >
      <table>
        <tbody>
          {state.lines.map((l) => (
            <tr key={l.sku}>
              <td>
                {l.name} × {l.qty}
              </td>
              <td className="mono num">{money(l.unitCents * l.qty)}</td>
            </tr>
          ))}
          <tr className="muted">
            <td>Discount rule</td>
            <td className="mono num">{describeDiscount(state.discount)}</td>
          </tr>
          <tr className="muted">
            <td>Tax rate</td>
            <td className="mono num">{pct(state.taxBasisPoints)}</td>
          </tr>
        </tbody>
      </table>
      {r ? (
        <table className="receipt-lines">
          <tbody>
            {RECEIPT_FIELDS.map((f) => (
              <tr key={f} className={(differing.includes(`receipt.${f}`) ? "differs " : "") + (f === "total" ? "total" : "")}>
                <td>{LABEL[f]}</td>
                <td className="mono num">
                  {f === "discount" && r.discount ? "−" : ""}
                  {money(r[f])}
                  {differing.includes(`receipt.${f}`) && <span className="tag amber">differs</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted small receipt-pending">Not checked out yet · subtotal {money(subtotalOf(state.lines))}</p>
      )}
    </div>
  );
}

const toCents = (s: string) => {
  const m = /^\s*\$?\s*(\d{1,9})(?:\.(\d{1,2}))?\s*$/.exec(s);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0"));
};

function ReceiptEditor({ value, onChange }: { value: CartObservation; onChange: (o: CartObservation) => void }) {
  const r = value.receipt ?? { subtotal: 0, discount: 0, tax: 0, total: 0 };
  const [text, setText] = useState<Record<string, string>>(() => Object.fromEntries(RECEIPT_FIELDS.map((f) => [f, (r[f] / 100).toFixed(2)])));
  const [err, setErr] = useState<string | null>(null);
  const set = (f: keyof Receipt, s: string) => {
    setText({ ...text, [f]: s });
    const c = toCents(s);
    if (c === null) return setErr(`${LABEL[f]}: enter dollars and cents, like 99.00`);
    setErr(null);
    onChange({ receipt: { ...r, [f]: c } });
  };
  return (
    <div className="receipt-editor">
      <p className="small muted">Type the receipt you expect for this cart.</p>
      {RECEIPT_FIELDS.map((f) => (
        <label key={f} className="field inline">
          <span style={{ width: 70 }}>{LABEL[f]}</span>$
          <input type="text" inputMode="decimal" value={text[f]} onChange={(e) => set(f, e.target.value)} aria-label={`Expected ${LABEL[f]}`} />
        </label>
      ))}
      {err && (
        <p className="bad-line small" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}

const DiscountSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fixed"), cents: z.number().int().min(0).max(1e9) }).strict(),
  z.object({ kind: z.literal("percent"), basisPoints: z.number().int().min(0).max(10000), capCents: z.number().int().min(0).max(1e9).nullable() }).strict(),
]);
const CartSchema = z
  .object({
    lines: z
      .array(
        z
          .object({
            sku: z.string().regex(/^[a-z0-9-]{1,20}$/),
            name: z.string().max(40),
            unitCents: z.number().int().min(0).max(1e9),
            qty: z.number().int().min(0).max(999),
          })
          .strict(),
      )
      .min(1)
      .max(5),
    discount: DiscountSchema,
    taxBasisPoints: z.number().int().min(0).max(5000),
    receipt: z.null(),
  })
  .strict();

function CartChallenge(props: {
  space: CartSpace;
  initial: CartState;
  onApply: (sp: CartSpace, s: CartState, cfg: { maxEdits: number; seed: number }) => void;
  config: { maxEdits: number; seed: number };
}) {
  const s = props.initial;
  const [price, setPrice] = useState((s.lines[0]!.unitCents / 100).toFixed(2));
  const [qty, setQty] = useState(s.lines[0]!.qty);
  const [tax, setTax] = useState((s.taxBasisPoints / 100).toString());
  const [kind, setKind] = useState<Discount["kind"]>(s.discount.kind);
  const [amount, setAmount] = useState(s.discount.kind === "fixed" ? (s.discount.cents / 100).toFixed(2) : (s.discount.basisPoints / 100).toString());
  const [cap, setCap] = useState(s.discount.kind === "percent" && s.discount.capCents !== null ? (s.discount.capCents / 100).toFixed(2) : "");
  const [err, setErr] = useState<string | null>(null);
  const apply = () => {
    const unit = toCents(price);
    const taxBp = Math.round(Number(tax) * 100);
    const amt = kind === "fixed" ? toCents(amount) : Math.round(Number(amount) * 100);
    const capC = cap.trim() ? toCents(cap) : null;
    const cart = {
      lines: [{ ...s.lines[0]!, unitCents: unit ?? -1, qty }],
      discount: kind === "fixed" ? { kind, cents: amt ?? -1 } : { kind, basisPoints: amt ?? -1, capCents: capC },
      taxBasisPoints: taxBp,
      receipt: null,
    };
    const v = CartSchema.safeParse(cart);
    if (!v.success || Number.isNaN(taxBp) || (cap.trim() && capC === null))
      return setErr("Check the values: prices in dollars (99.00), rates in percent (10 or 8.25), quantity 0–999.");
    setErr(null);
    props.onApply(props.space, v.data as CartState, { maxEdits: 0, seed: props.config.seed });
  };
  return (
    <Section title="Change the cart" id="challenge" aside={<span className="small muted">Then compare A and B on your cart.</span>}>
      <div className="break-grid">
        <label className="field">
          Unit price ($)
          <input type="text" value={price} onChange={(e) => setPrice(e.target.value)} />
        </label>
        <label className="field">
          Quantity
          <input type="number" min={0} max={999} value={qty} onChange={(e) => setQty(Number(e.target.value) | 0)} />
        </label>
        <label className="field">
          Tax rate (%)
          <input type="text" value={tax} onChange={(e) => setTax(e.target.value)} />
        </label>
        <label className="field">
          Discount type
          <select value={kind} onChange={(e) => setKind(e.target.value as Discount["kind"])}>
            <option value="fixed">fixed amount</option>
            <option value="percent">percent</option>
          </select>
        </label>
        <label className="field">
          {kind === "fixed" ? "Discount ($)" : "Discount (%)"}
          <input type="text" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        {kind === "percent" && (
          <label className="field">
            Cap ($, optional)
            <input type="text" value={cap} onChange={(e) => setCap(e.target.value)} />
          </label>
        )}
        <div className="row" style={{ gridColumn: "1 / -1" }}>
          <button type="button" className="btn primary" onClick={apply}>
            Compare on this cart
          </button>
        </div>
        {err && (
          <p className="bad-line" role="alert" style={{ gridColumn: "1 / -1", margin: 0 }}>
            {err}
          </p>
        )}
      </div>
    </Section>
  );
}

export const cartApp: StudioApp<CartState, CartAction, CartObservation, CartSpace> = {
  id: "cart",
  name: "Cart",
  summary: "Checkout · discount and tax",
  defaultRequirement: "Apply the discount and calculate tax.",
  probeVerb: "checkout",
  adapterVersion: CART_ADAPTER_VERSION,
  defaultSpace: DEFAULT_CART_SPACE,
  makeAdapter: (space) => createCartAdapter(space) as never,
  language: CART_LANGUAGE,
  authored: CART_AUTHORED.map((c) => ({ ...c, source: "authored" as const })),
  observable: cartObservable,
  searchConfig: { mode: "shortest", maxEdits: 2, maxProbes: 1, probeTerminal: true, nodeCap: 5000, timeBudgetMs: 2000 },
  baseline: () => cartBaseline(),
  repair(_space, decisions, signal) {
    const adapter = createCartAdapter(DEFAULT_CART_SPACE);
    return localRepair(adapter as never, cartObservable, CART_LANGUAGE, [...decisions.map((d) => decisionCase(d) as never), ...cartBaseline()], {
      maxSize: 9,
      signal,
    });
  },
  rulesFor(initial, _actions, assertions) {
    return CART_RULES.filter((r) => {
      const rec = r.receipt(initial);
      return assertions.every((a) => canonicalJson(rec[a.path.slice(8) as keyof Receipt]) === canonicalJson(a.expected));
    }).map((r) => ({ id: r.id, text: r.text }));
  },
  formatValue: (_s, path, v) => (v === null || v === undefined ? "—" : path.startsWith("receipt.") ? money(Number(v)) : String(v)),
  pathLabel: (_s, path) => LABEL[path.slice(8)] ?? path,
  correctionStart: (_pre, finals) => finals[0] ?? { receipt: null },
  Canvas: (p) => <ReceiptCard state={p.state} differing={p.differing ?? []} label={p.label} />,
  Editor: (p) => <ReceiptEditor value={p.value} onChange={p.onChange} />,
  baseFiles,
  exportFiles: (base, d, expr) => cartExport(base, d, expr),
  validateInner: (initial, actions) =>
    CartSchema.safeParse(initial).success && actions.every((a) => typeof a === "object" && a !== null) ? null : "Invalid cart",
  baseRoot: "examples/cart-app",
  ChallengePanel: (p) => <CartChallenge space={p.space} initial={p.initial} onApply={p.onApply} config={p.config} />,
  freshVariants(_space, d) {
    const rule = CART_RULES.find((r) => r.id === d.rule?.id);
    if (!rule) return [{ name: "Held-out carts", error: "Confirm a general rule to score new carts; one receipt does not say what to do with other prices." }];
    return cartHeldOut().map((h) => ({
      name: h.name,
      space: DEFAULT_CART_SPACE,
      case: cartRuleCase(rule, h.name, `${h.cart.lines.length} line(s), ${describeDiscount(h.cart.discount)}, tax ${pct(h.cart.taxBasisPoints)}`, h.cart),
    }));
  },
  scopeNote: "Integer cents. Tax rounds half up. Illustrative product policies, not tax advice.",
};

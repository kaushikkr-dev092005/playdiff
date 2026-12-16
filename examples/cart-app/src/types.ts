export type Line = { sku: string; name: string; unitCents: number; qty: number };
export type Discount = { kind: "fixed"; cents: number } | { kind: "percent"; basisPoints: number; capCents: number | null };
export type Cart = { lines: Line[]; discount: Discount; taxBasisPoints: number };
export type Receipt = { subtotal: number; discount: number; tax: number; total: number };

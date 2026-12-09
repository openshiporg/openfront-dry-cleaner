/**
 * A second, separate calculation of an order's money from the rules of
 * dossier section 4, written for the tests and sharing no code with
 * `features/keystone/utils/pricing.ts`. Amounts are integer minor units.
 */
export type CaseLine = {
  weight: boolean; quantity: number; unitPrice: number; grams: number; minimumGrams: number
  upcharges: Array<{ percentBps?: number; amount?: number }>; lineDiscount: number; taxable: boolean
}
export type Case = {
  lines: CaseLine[]; weightUnit: 'lb' | 'kg'; expressPct: number; minimumAmount: number; deliveryFee: number; deliveryFreeOver: number
  firstOrderPct: number; standingBps: number; manual: { percentBps: number; amount: number } | null
  promo: { percentBps: number; amount: number; minimumSubtotal: number } | null; taxBps: number; inclusive: boolean; taxDeliveryFee: boolean; taxExpressFee: boolean
}

const half = (x: number) => Math.round(x)

export function expectedTotals(c: Case) {
  const tax = (base: number) => (base <= 0 || c.taxBps === 0 ? 0 : c.inclusive ? base - half((base * 10_000) / (10_000 + c.taxBps)) : half((base * c.taxBps) / 10_000))
  const rows = c.lines.map((l) => {
    const base = l.weight ? half((Math.max(l.grams, l.minimumGrams) * l.unitPrice) / (c.weightUnit === 'kg' ? 1000 : 453.59237)) : l.unitPrice * l.quantity
    let extras = 0
    for (const u of l.upcharges) extras += u.percentBps ? half((base * u.percentBps) / 10_000) : (u.amount ?? 0) * l.quantity
    const net = base - l.lineDiscount + extras
    return { base, extras, net, taxableNet: l.taxable ? net : extras, express: half((base * c.expressPct) / 100), share: 0 }
  })
  const goods = rows.reduce((n, r) => n + r.net, 0)
  const minimumFee = rows.length && goods < c.minimumAmount ? c.minimumAmount - goods : 0
  const deliveryFee = rows.length && c.deliveryFee > 0 && (c.deliveryFreeOver === 0 || goods < c.deliveryFreeOver) ? c.deliveryFee : 0
  const expressFee = rows.reduce((n, r) => n + r.express, 0)

  let left = goods
  const take = (amount: number) => { const t = Math.min(Math.max(amount, 0), left); left -= t }
  if (c.firstOrderPct) take(half((left * c.firstOrderPct) / 100))
  if (c.standingBps) take(half((left * c.standingBps) / 10_000))
  if (c.manual) take(c.manual.percentBps ? half((left * c.manual.percentBps) / 10_000) : c.manual.amount)
  if (c.promo && goods >= c.promo.minimumSubtotal) take(c.promo.percentBps ? half((left * c.promo.percentBps) / 10_000) : c.promo.amount)
  const orderDiscount = goods - left

  // The order discount is spread by size: whole cents down, then the odd cents one each from the first line.
  let spread = 0
  for (const r of rows) { r.share = goods > 0 ? Math.floor((orderDiscount * r.net) / goods) : 0; spread += r.share }
  for (const r of rows) { if (spread >= orderDiscount) break; if (r.net > r.share) { r.share++; spread++ } }

  let taxAmount = 0
  for (const r of rows) taxAmount += tax(r.taxableNet - (r.net > 0 ? half((r.share * r.taxableNet) / r.net) : 0))
  if (minimumFee && c.lines.some((l) => l.taxable)) taxAmount += tax(minimumFee)
  if (deliveryFee && c.taxDeliveryFee) taxAmount += tax(deliveryFee)
  if (expressFee && c.taxExpressFee) taxAmount += tax(expressFee)

  const subtotalAmount = rows.reduce((n, r) => n + r.base + r.extras, 0)
  const discountAmount = c.lines.reduce((n, l) => n + l.lineDiscount, 0) + orderDiscount
  const feesAmount = minimumFee + deliveryFee + expressFee
  return { subtotalAmount, discountAmount, feesAmount, taxAmount, totalAmount: subtotalAmount - discountAmount + feesAmount + (c.inclusive ? 0 : taxAmount) }
}

/** A small seeded generator, so a failing case can be run again from its number. */
export function seeded(seed: number) {
  let s = seed >>> 0
  const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296 }
  return { int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)), chance: (p: number) => next() < p, pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] }
}

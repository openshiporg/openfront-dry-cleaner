import assert from 'node:assert/strict'
import { test } from 'node:test'

import { EMPTY_SNAPSHOT, computeTotals, lineBase, paymentStatusOf, type PriceLine } from '../../features/keystone/utils/pricing'
import { code128Values, code128Widths, code128Svg } from '../../features/shared/lib/code128'

const line = (patch: Partial<PriceLine> = {}): PriceLine => ({ kind: 'piece', quantity: 1, unitPrice: 1000, weightGrams: 0, reweighGrams: null, minimumWeightGrams: 0, expressSurchargeBps: 0, upcharges: [], discountAmount: 0, taxable: true, ...patch })
const totals = (lines: PriceLine[], patch: Partial<Parameters<typeof computeTotals>[0]> = {}, snap: Partial<typeof EMPTY_SNAPSHOT> = {}) =>
  computeTotals({ lines, snapshot: { ...EMPTY_SNAPSHOT, ...snap }, manual: [], taxRateBps: 0, pricesIncludeTax: false, taxExempt: false, ...patch })

test('piece lines: unit price times quantity, upcharges by amount per unit and by percent of the base', () => {
  const t = totals([line({ quantity: 3, unitPrice: 415 }), line({ unitPrice: 1800, upcharges: [{ name: 'Silk', kind: 'percent', amount: 0, percentBps: 2500, taxable: true }, { name: 'Pleats', kind: 'amount', amount: 300, percentBps: 0, taxable: true }] })])
  assert.equal(t.lines[0].baseAmount, 1245)
  assert.equal(t.lines[1].upchargeAmount, 450 + 300)
  assert.equal(t.totalAmount, 1245 + 1800 + 750)
})

test('weight lines: priced by the pound or kilo from grams, with the minimum weight and the re-weigh', () => {
  assert.equal(lineBase(line({ kind: 'weight', unitPrice: 200, weightGrams: 4536 }), 'lb'), 2000)
  assert.equal(lineBase(line({ kind: 'weight', unitPrice: 200, weightGrams: 1000, minimumWeightGrams: 4536 }), 'lb'), 2000)
  assert.equal(lineBase(line({ kind: 'weight', unitPrice: 200, weightGrams: 4536, reweighGrams: 5443 }), 'lb'), 2400)
  assert.equal(lineBase(line({ kind: 'weight', unitPrice: 450, weightGrams: 2500 }), 'kg'), 1125)
})

test('tax is worked out per line on the discounted amount and rounded per line', () => {
  const t = totals([line({ unitPrice: 333 }), line({ unitPrice: 333 }), line({ unitPrice: 333, taxable: false })], { taxRateBps: 875 })
  assert.equal(t.lines[0].taxAmount, 29)
  assert.equal(t.lines[2].taxAmount, 0)
  assert.equal(t.taxAmount, 58)
  assert.equal(t.totalAmount, 999 + 58)
  assert.equal(totals([line()], { taxRateBps: 875, taxExempt: true }).taxAmount, 0)
})

test('prices that include tax: the total is the price, the tax is the part inside it', () => {
  const t = totals([line({ unitPrice: 1200 })], { taxRateBps: 2000, pricesIncludeTax: true })
  assert.equal(t.totalAmount, 1200)
  assert.equal(t.taxAmount, 200)
})

test('discounts apply in order, each on what is left, and never take the order below zero', () => {
  const t = computeTotals({ lines: [line({ unitPrice: 10_000 })], snapshot: { ...EMPTY_SNAPSHOT, firstOrderDiscountBps: 1000, standingDiscountBps: 1000, promo: { code: 'SPRING', kind: 'amount', percentBps: 0, amount: 500, minimumSubtotalAmount: 0 } }, manual: [{ kind: 'manual_discount', label: 'Regular', percentBps: 500, baseAmount: 0 }], taxRateBps: 1000, pricesIncludeTax: false, taxExempt: false })
  assert.deepEqual(t.adjustments.map((a) => [a.kind, a.amount]), [['first_order', -1000], ['standing', -900], ['manual_discount', -405], ['promo', -500]])
  assert.equal(t.discountAmount, 2805)
  assert.equal(t.taxAmount, 720)
  assert.equal(t.totalAmount, 10_000 - 2805 + 720)
  const big = totals([line({ unitPrice: 500 })], { manual: [{ kind: 'manual_discount', label: '', percentBps: 0, baseAmount: 9000 }] })
  assert.equal(big.totalAmount, 0)
})

test('the order discount is shared across lines to the cent', () => {
  const t = totals([line({ unitPrice: 333 }), line({ unitPrice: 333 }), line({ unitPrice: 334 })], { manual: [{ kind: 'manual_discount', label: '', percentBps: 0, baseAmount: 100 }] })
  assert.equal(t.lines.reduce((n, l) => n + l.orderDiscountAmount, 0), 100)
  assert.equal(t.totalAmount, 900)
})

test('minimum order, delivery fee with a free-over amount, express fee', () => {
  const small = totals([line({ unitPrice: 1200 })], {}, { minimumAmount: 3000, deliveryFeeAmount: 500, deliveryFeeFreeOverAmount: 5000 })
  assert.deepEqual(small.adjustments.map((a) => [a.kind, a.amount]), [['minimum', 1800], ['delivery_fee', 500]])
  assert.equal(small.totalAmount, 3500)
  const large = totals([line({ unitPrice: 6000 })], {}, { minimumAmount: 3000, deliveryFeeAmount: 500, deliveryFeeFreeOverAmount: 5000 })
  assert.equal(large.totalAmount, 6000)
  const express = totals([line({ unitPrice: 2000, expressSurchargeBps: 5000 })], { taxRateBps: 1000 }, { taxExpressFee: true })
  assert.equal(express.feesAmount, 1000)
  assert.equal(express.taxAmount, 300)
})

test('a claim waiver brings the order to zero, fees included', () => {
  const t = totals([line({ unitPrice: 1200 })], { taxRateBps: 800, manual: [{ kind: 'claim_waiver', label: 'Charges waived', percentBps: 0, baseAmount: 0 }] }, { minimumAmount: 3000, deliveryFeeAmount: 500 })
  assert.equal(t.totalAmount, 0)
  assert.equal(t.taxAmount, 0)
})

test('rounding to the nearest coin when the store rounds every order', () => {
  const t = totals([line({ unitPrice: 1003 })], {}, { roundingStep: 5 })
  assert.equal(t.totalAmount, 1005)
  assert.deepEqual(t.adjustments.at(-1) && [t.adjustments.at(-1)!.kind, t.adjustments.at(-1)!.amount], ['rounding', 2])
})

test('payment status follows what was paid, refunded or posted to an account', () => {
  const s = (o: Partial<Parameters<typeof paymentStatusOf>[0]>) => paymentStatusOf({ totalAmount: 1000, paidAmount: 0, refundedAmount: 0, posted: false, hasLines: true, ...o })
  assert.equal(s({}), 'unpaid')
  assert.equal(s({ paidAmount: 400 }), 'partially_paid')
  assert.equal(s({ paidAmount: 1000 }), 'paid')
  assert.equal(s({ posted: true }), 'on_account')
  assert.equal(s({ paidAmount: 600, refundedAmount: 400 }), 'partially_refunded')
  assert.equal(s({ refundedAmount: 1000 }), 'refunded')
  assert.equal(s({ totalAmount: 0, hasLines: false }), 'unpaid')
})

test('Code 128 set B: the mod-103 check symbol, and 11 modules per symbol plus the 13-module stop', () => {
  // 104 + 48*1 + 42*2 + 42*3 + 17*4 + 18*5 + 19*6 + 35*7 = 879; 879 mod 103 = 55.
  assert.deepEqual(code128Values('PJJ123C'), [104, 48, 42, 42, 17, 18, 19, 35, 55])
  assert.equal(code128Widths('10001-01').reduce((a, b) => a + b, 0), (8 + 2) * 11 + 13)
  assert.match(code128Svg('10001'), /^<svg /)
  assert.throws(() => code128Values('é'))
})

test('200 random orders: the engine equals a separate calculation (pieces, weight, upcharges, discounts, promo, minimum, fees, tax inside and on top)', async () => {
  const { expectedTotals, seeded } = await import('./expected-totals')
  for (let n = 1; n <= 200; n++) {
    const r = seeded(n)
    const c: import('./expected-totals').Case = {
      weightUnit: r.pick(['lb', 'kg'] as const), expressPct: r.chance(0.25) ? r.pick([25, 50, 100]) : 0, minimumAmount: r.chance(0.3) ? r.int(500, 6000) : 0,
      deliveryFee: r.chance(0.3) ? r.int(100, 900) : 0, deliveryFreeOver: r.chance(0.5) ? r.int(2000, 8000) : 0, firstOrderPct: r.chance(0.2) ? r.pick([5, 10, 20]) : 0, standingBps: r.chance(0.25) ? r.pick([500, 750, 1000, 1250]) : 0,
      manual: r.chance(0.3) ? (r.chance(0.5) ? { percentBps: r.int(1, 30) * 100, amount: 0 } : { percentBps: 0, amount: r.int(50, 4000) }) : null,
      promo: r.chance(0.3) ? (r.chance(0.5) ? { percentBps: r.int(1, 40) * 100, amount: 0, minimumSubtotal: r.int(0, 3000) } : { percentBps: 0, amount: r.int(100, 2500), minimumSubtotal: r.int(0, 3000) }) : null,
      taxBps: r.chance(0.15) ? 0 : r.pick([600, 725, 800, 875, 1000, 2000]), inclusive: r.chance(0.35), taxDeliveryFee: r.chance(0.5), taxExpressFee: r.chance(0.5),
      lines: Array.from({ length: r.int(1, 8) }, () => {
        const weight = r.chance(0.2)
        const quantity = weight ? 1 : r.int(1, 6)
        const unitPrice = weight ? r.int(120, 600) : r.int(150, 6000)
        const grams = weight ? r.int(300, 20_000) : 0
        const minimumGrams = weight && r.chance(0.5) ? r.pick([2000, 4536, 5000]) : 0
        const base = weight ? Math.round((Math.max(grams, minimumGrams) * unitPrice) / 400) : unitPrice * quantity
        return { weight, quantity, unitPrice, grams, minimumGrams, taxable: r.chance(0.85), lineDiscount: r.chance(0.2) ? r.int(1, Math.max(1, Math.floor(base / 3))) : 0,
          upcharges: Array.from({ length: r.chance(0.4) ? r.int(1, 2) : 0 }, () => (r.chance(0.5) ? { percentBps: r.pick([1000, 2000, 2500, 5000]) } : { amount: r.int(50, 500) })) }
      }),
    }
    const got = computeTotals({
      lines: c.lines.map((l) => line({ kind: l.weight ? 'weight' : 'piece', quantity: l.quantity, unitPrice: l.unitPrice, weightGrams: l.grams, minimumWeightGrams: l.minimumGrams, expressSurchargeBps: c.expressPct * 100, discountAmount: l.lineDiscount, taxable: l.taxable,
        upcharges: l.upcharges.map((u) => ({ name: 'Extra', kind: u.percentBps ? 'percent' as const : 'amount' as const, amount: u.amount ?? 0, percentBps: u.percentBps ?? 0, taxable: true })) })),
      snapshot: { ...EMPTY_SNAPSHOT, weightUnit: c.weightUnit, minimumAmount: c.minimumAmount, deliveryFeeAmount: c.deliveryFee, deliveryFeeFreeOverAmount: c.deliveryFreeOver, taxDeliveryFee: c.taxDeliveryFee, taxExpressFee: c.taxExpressFee,
        firstOrderDiscountBps: c.firstOrderPct * 100, standingDiscountBps: c.standingBps, promo: c.promo ? { code: 'CODE', kind: c.promo.percentBps ? 'percent' : 'amount', percentBps: c.promo.percentBps, amount: c.promo.amount, minimumSubtotalAmount: c.promo.minimumSubtotal } : null },
      manual: c.manual ? [{ kind: 'manual_discount', label: '', percentBps: c.manual.percentBps, baseAmount: c.manual.amount }] : [], taxRateBps: c.taxBps, pricesIncludeTax: c.inclusive, taxExempt: false,
    })
    const want = expectedTotals(c)
    assert.deepEqual({ subtotalAmount: got.subtotalAmount, discountAmount: got.discountAmount, feesAmount: got.feesAmount, taxAmount: got.taxAmount, totalAmount: got.totalAmount }, want, `case ${n}`)
    assert.ok(got.totalAmount >= 0, `case ${n}`)
    assert.equal(got.lines.reduce((s, l) => s + l.orderDiscountAmount, 0) + c.lines.reduce((s, l) => s + l.lineDiscount, 0), got.discountAmount, `case ${n}`)
  }
})

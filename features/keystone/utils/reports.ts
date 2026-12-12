import type { PrismaClient } from '@prisma/client'

import type { Session } from '../access'
import { CommandError, addDays, businessDay, cleanText, dateToDay, dayKey, dayToDate, getSettings, guarded, requireStaff } from './business'
import { orderScope } from './views'

/**
 * P20 reports. Every figure is read from the records (orders, lines, payments,
 * pieces, stops, invoices) for the dates asked; nothing is stored or estimated.
 * Each report returns rows plus a `csv` text the page offers as a download.
 */

export const REPORTS = ['sales', 'pieces', 'on_time', 'turnaround', 'redo', 'pressers', 'deliveries', 'receivables', 'tax'] as const

const csvCell = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
const toCsv = (rows: Array<Record<string, unknown>>) => {
  if (!rows.length) return ''
  const cols = Object.keys(rows[0])
  return [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n') + '\n'
}
const sum = (rows: Array<{ _sum: Record<string, number | null> }>, key: string) => rows.reduce((n, r) => n + (r._sum[key] ?? 0), 0)

export async function report(prisma: PrismaClient, session: Session | undefined, input: { name: string; from?: string | null; to?: string | null; locationId?: string | null }) {
  requireStaff(session, 'canViewReports')
  const name = cleanText(input.name, 30)
  if (!(REPORTS as readonly string[]).includes(name)) throw new CommandError('Choose a report.')
  const db = guarded(prisma)
  const settings = await getSettings(db)
  const to = input.to ? dayKey(input.to) : businessDay(settings)
  const from = input.from ? dayKey(input.from) : addDays(to, -29)
  if (from > to) throw new CommandError('The start date is after the end date.')
  if ((dayToDate(to).getTime() - dayToDate(from).getTime()) / 86_400_000 > 400) throw new CommandError('Choose a period of at most 400 days.')
  const start = dayToDate(from)
  // The end of the last day, in the shop's own time, is the next day's start in the same zone; whole days are enough for these figures.
  const end = dayToDate(addDays(to, 1))
  const loc = cleanText(input.locationId, 64)
  const scope = orderScope(session)
  const orderWhere = { AND: [scope, ...(loc ? [{ OR: [{ intakeLocationId: loc }, { currentLocationId: loc }] }] : [])], status: { notIn: ['cancelled', 'pickup_requested'] } }
  let rows: Array<Record<string, unknown>> = []
  let totals: Record<string, number> = {}

  if (name === 'sales') {
    const pays = await db.payment.groupBy({ by: ['businessDate', 'tender'], where: { status: { in: ['succeeded', 'partially_refunded', 'refunded'] }, businessDate: { gte: start, lt: end }, ...(loc ? { locationId: loc } : {}) }, _sum: { amount: true, tipAmount: true, refundedAmount: true }, _count: { _all: true }, orderBy: { businessDate: 'asc' }, take: 5000 })
    rows = pays.map((p) => ({ date: dateToDay(p.businessDate), tender: p.tender, payments: p._count._all, received: p._sum.amount ?? 0, tips: p._sum.tipAmount ?? 0, refunded: p._sum.refundedAmount ?? 0, net: (p._sum.amount ?? 0) - (p._sum.refundedAmount ?? 0) }))
    const lines = await db.orderLine.groupBy({ by: ['sectionKind'], where: { order: { ...orderWhere, createdAt: { gte: start, lt: end } } }, _sum: { totalAmount: true, quantity: true }, orderBy: { sectionKind: 'asc' }, take: 100 })
    totals = { received: sum(pays as never, 'amount'), refunded: sum(pays as never, 'refundedAmount'), tips: sum(pays as never, 'tipAmount') }
    return { name, from, to, rows, bySection: lines.map((l) => ({ section: l.sectionKind || 'other', sales: l._sum.totalAmount ?? 0, units: l._sum.quantity ?? 0 })), totals, csv: toCsv(rows), currencyCode: settings.currencyCode }
  }

  if (name === 'pieces') {
    const g = await db.orderLine.groupBy({ by: ['sectionKind'], where: { order: { ...orderWhere, receivedAt: { gte: start, lt: end } } }, _sum: { quantity: true, totalAmount: true }, orderBy: { sectionKind: 'asc' }, take: 100 })
    rows = g.map((l) => ({ section: l.sectionKind || 'other', pieces: l._sum.quantity ?? 0, sales: l._sum.totalAmount ?? 0 }))
    totals = { pieces: rows.reduce((n, r) => n + Number(r.pieces), 0) }
  }

  if (name === 'on_time' || name === 'turnaround') {
    const orders = await db.order.findMany({ where: { ...orderWhere, readyAt: { gte: start, lt: end } }, select: { promisedAt: true, readyAt: true, receivedAt: true, isExpress: true }, take: 20_000 })
    const late = orders.filter((o) => o.promisedAt && o.readyAt && o.readyAt > o.promisedAt).length
    const hours = orders.filter((o) => o.receivedAt && o.readyAt).map((o) => (o.readyAt!.getTime() - o.receivedAt!.getTime()) / 3_600_000)
    const avg = hours.length ? hours.reduce((a, b) => a + b, 0) / hours.length : 0
    const sorted = [...hours].sort((a, b) => a - b)
    rows = name === 'on_time'
      ? [{ ready: orders.length, onTime: orders.length - late, late, onTimePct: orders.length ? Math.round(((orders.length - late) * 1000) / orders.length) / 10 : null }]
      : [{ ready: hours.length, averageHours: Math.round(avg * 10) / 10, medianHours: sorted.length ? Math.round(sorted[Math.floor(sorted.length / 2)] * 10) / 10 : null, slowestHours: sorted.length ? Math.round(sorted[sorted.length - 1] * 10) / 10 : null }]
    totals = { orders: orders.length }
  }

  if (name === 'redo') {
    const [issues, redone, pieces] = await Promise.all([
      db.orderIssue.groupBy({ by: ['kind'], where: { createdAt: { gte: start, lt: end }, order: orderWhere }, _count: { _all: true }, orderBy: { kind: 'asc' } }),
      db.garment.groupBy({ by: ['lastRedoReason'], where: { redoCount: { gt: 0 }, updatedAt: { gte: start, lt: end }, order: orderWhere }, _count: { _all: true }, orderBy: { lastRedoReason: 'asc' }, take: 200 }),
      db.garment.count({ where: { createdAt: { gte: start, lt: end }, order: orderWhere } }),
    ])
    const redoCount = redone.reduce((n, r) => n + r._count._all, 0)
    rows = [...issues.map((i) => ({ kind: 'problem', reason: i.kind.replace(/_/g, ' '), count: i._count._all })), ...redone.map((r) => ({ kind: 'redo', reason: r.lastRedoReason || 'no reason given', count: r._count._all }))]
    totals = { pieces, redone: redoCount, redoPer1000: pieces ? Math.round((redoCount * 10_000) / pieces) / 10 : 0 }
  }

  if (name === 'pressers') {
    const g = await db.garment.groupBy({ by: ['pressedById'], where: { pressedAt: { gte: start, lt: end }, pressedById: { not: null } }, _count: { _all: true }, orderBy: { pressedById: 'asc' }, take: 200 })
    const users = g.length ? await db.user.findMany({ where: { id: { in: g.flatMap((x) => (x.pressedById ? [x.pressedById] : [])) } }, select: { id: true, name: true } }) : []
    rows = g.map((x) => ({ presser: users.find((u) => u.id === x.pressedById)?.name ?? 'Unknown', pieces: x._count._all })).sort((a, b) => b.pieces - a.pieces)
    totals = { pieces: rows.reduce((n, r) => n + Number(r.pieces), 0) }
  }

  if (name === 'deliveries') {
    const g = await db.deliveryStop.groupBy({ by: ['kind', 'status'], where: { date: { gte: start, lt: end } }, _count: { _all: true }, orderBy: [{ kind: 'asc' }, { status: 'asc' }] })
    rows = g.map((x) => ({ kind: x.kind, status: x.status, stops: x._count._all }))
    totals = { stops: rows.reduce((n, r) => n + Number(r.stops), 0) }
  }

  if (name === 'receivables') {
    const today = dayToDate(businessDay(settings))
    const open = await db.invoice.findMany({ where: { status: { in: ['open', 'partially_paid'] } }, select: { balanceAmount: true, dueDate: true, businessAccount: { select: { name: true, accountNumber: true } }, invoiceNumber: true }, take: 5000 })
    const bucket = (d: Date | null) => { const days = d ? Math.floor((today.getTime() - d.getTime()) / 86_400_000) : 0; return days <= 0 ? 'current' : days <= 30 ? '1-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+' }
    const by = new Map<string, Record<string, number | string>>()
    for (const i of open) {
      const key = i.businessAccount.accountNumber ?? ''
      const row = by.get(key) ?? { account: i.businessAccount.name, accountNumber: key, current: 0, '1-30': 0, '31-60': 0, '61-90': 0, '90+': 0, total: 0 }
      const b = bucket(i.dueDate)
      row[b] = Number(row[b]) + i.balanceAmount
      row.total = Number(row.total) + i.balanceAmount
      by.set(key, row)
    }
    rows = [...by.values()].sort((a, b) => Number(b.total) - Number(a.total))
    totals = { owed: open.reduce((n, i) => n + i.balanceAmount, 0), invoices: open.length }
  }

  if (name === 'tax') {
    const t = await db.order.groupBy({ by: ['taxRateBps'], where: { ...orderWhere, createdAt: { gte: start, lt: end } }, _sum: { taxAmount: true, subtotalAmount: true, totalAmount: true }, _count: { _all: true }, orderBy: { taxRateBps: 'asc' } })
    rows = t.map((x) => ({ ratePct: x.taxRateBps / 100, orders: x._count._all, taxable: x._sum.subtotalAmount ?? 0, tax: x._sum.taxAmount ?? 0, total: x._sum.totalAmount ?? 0 }))
    totals = { tax: rows.reduce((n, r) => n + Number(r.tax), 0) }
  }

  return { name, from, to, rows, totals, csv: toCsv(rows), currencyCode: settings.currencyCode }
}

export const reportNames = () => [...REPORTS]

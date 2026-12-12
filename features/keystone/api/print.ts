import type { PrismaClient, StoreSettings } from '@prisma/client'

import { has } from '../access'
import { keystoneContext } from '../context'
import { guarded, getSettings, money } from '../utils/business'
import { TENDER_LABELS } from '../utils/payments'
import { orderScope } from '../utils/views'
import { code128Svg } from '../../shared/lib/code128'
import { siteLink } from '../../shared/site-origin'
import { sessionFor } from './request-session'

const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const notFound = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })

function page(title: string, css: string, body: string) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>
*{box-sizing:border-box}body{margin:0;font-family:Helvetica,Arial,sans-serif;color:#000;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.bar{display:flex;gap:8px;padding:10px;background:#f3f4f6;border-bottom:1px solid #d1d5db}.bar button{font:inherit;padding:8px 14px;border:1px solid #111;background:#111;color:#fff;border-radius:6px;cursor:pointer}
@media print{.bar{display:none}}
${css}</style></head><body><div class="bar"><button type="button" id="print">Print</button></div>${body}<script>document.getElementById('print').addEventListener('click',function(){window.print()});if(new URLSearchParams(location.search).get('print')==='1')window.addEventListener('load',function(){window.print()})</script></body></html>`
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:" } })
}

const date = (value: Date | null, s: StoreSettings, time = false) => (value ? new Intl.DateTimeFormat(s.locale || 'en-US', { timeZone: s.timezone, weekday: 'short', month: 'short', day: 'numeric', ...(time ? { hour: 'numeric', minute: '2-digit' } : {}) }).format(value) : '')
const weight = (grams: number, unit: string) => (unit === 'kg' ? `${(grams / 1000).toFixed(2)} kg` : `${(grams / 453.59237).toFixed(2)} lb`)

const TICKET_CSS = `
.t{width:80mm;max-width:100%;margin:0 auto;padding:4mm 3mm;font-size:12px;line-height:1.35}
.c{text-align:center}.b{font-weight:700}.big{font-size:26px;font-weight:700;letter-spacing:1px}.row{display:flex;justify-content:space-between;gap:8px}.row span:last-child{text-align:right;white-space:nowrap}
.sub{padding-left:10px;color:#222;font-size:11px}hr{border:0;border-top:1px dashed #000;margin:6px 0}.bc svg{width:62mm;height:14mm;display:block;margin:4px auto}.small{font-size:10px}
.flag{border:1.5px solid #000;padding:2px 6px;display:inline-block;font-weight:700;margin:2px 2px 0 0}
@page{size:80mm auto;margin:0}`

/** Staff see orders at their locations; anyone else needs the order's public token. */
async function findOrder(request: Request, id: string) {
  const db = guarded(keystoneContext.prisma as PrismaClient)
  const session = await sessionFor(request).catch(() => undefined)
  const token = new URL(request.url).searchParams.get('token') || ''
  const staff = Boolean(session?.itemId && has(session, 'canAccessDashboard'))
  if (!staff && token.length < 20) return null
  const where = staff ? { AND: [{ id }, orderScope(session)] } : { id, publicToken: token }
  const order = await db.order.findFirst({ where, include: {
    customer: { select: { firstName: true, lastName: true, phone: true } }, businessAccount: { select: { name: true, referenceLabel: true } }, intakeLocation: true,
    lines: { where: { status: 'active' }, orderBy: { sortOrder: 'asc' } }, adjustments: { orderBy: { sortOrder: 'asc' } },
    garments: { where: { stage: { not: 'cancelled' } }, orderBy: { pieceIndex: 'asc' }, include: { line: { select: { name: true, notes: true, itemNotes: true } } } },
    allocations: { where: { payment: { status: { in: ['succeeded', 'partially_refunded', 'refunded'] } } }, include: { payment: { select: { tender: true, number: true, capturedAt: true } } } },
  } })
  return order ? { order, db, staff } : null
}

/** The claim ticket: 80 mm wide, also fine on A4 or Letter (dossier 7.2). */
export async function printTicket(request: Request, id: string) {
  const found = await findOrder(request, id)
  if (!found) return notFound()
  const { order, db } = found
  const s = await getSettings(db)
  const m = (n: number) => money(n, order.currencyCode, s.locale)
  const loc = order.intakeLocation
  const customer = `${order.customer.firstName} ${order.customer.lastName}`.trim()
  const flags = [order.isExpress ? 'EXPRESS' : '', order.isQuickDrop && order.needsDetail ? 'QUICK DROP' : '', order.kind === 'redo' ? 'REDO' : '', order.releasedShort ? 'PIECE OUTSTANDING' : ''].filter(Boolean)
  const lines = order.lines.map((l) => {
    const ups = (Array.isArray(l.upcharges) ? (l.upcharges as Array<{ name: string }>) : []).map((u) => u.name)
    const notes = (Array.isArray(l.itemNotes) ? (l.itemNotes as Array<{ label: string }>) : []).map((n) => n.label)
    const qty = l.kind === 'weight' ? weight(Math.max(l.reweighGrams ?? l.weightGrams, l.minimumWeightGrams), s.weightUnit) : `${l.quantity} x`
    return `<div class="row"><span>${esc(qty)} ${esc(l.name)}</span><span>${esc(m(l.totalAmount))}</span></div>${[...ups, ...notes, l.notes].filter(Boolean).length ? `<div class="sub">${esc([...ups, ...notes, l.notes].filter(Boolean).join(', '))}</div>` : ''}${l.discountAmount ? `<div class="sub">Discount -${esc(m(l.discountAmount))}</div>` : ''}`
  }).join('')
  const adjustments = order.adjustments.map((a) => `<div class="row"><span>${esc(a.label)}</span><span>${esc(m(a.amount))}</span></div>`).join('')
  const payments = order.allocations.map((a) => `<div class="row"><span>Paid, ${esc(TENDER_LABELS[a.payment.tender] ?? a.payment.tender)} ${esc(date(a.payment.capturedAt, s))}</span><span>-${esc(m(a.amount - a.refundedAmount))}</span></div>`).join('')
  const body = `<div class="t">
<div class="c b" style="font-size:16px">${esc(s.name || loc?.name || '')}</div>
<div class="c small">${esc([loc?.address1, loc?.city, loc?.region, loc?.postalCode].filter(Boolean).join(', '))}</div>
<div class="c small">${esc(loc?.phone || s.phone)}</div><hr>
<div class="c big">${esc(order.ticketNumber)}</div>
<div class="bc">${code128Svg(order.ticketNumber)}</div>
${flags.length ? `<div class="c">${flags.map((f) => `<span class="flag">${esc(f)}</span>`).join('')}</div>` : ''}
<div class="row"><span class="b">${esc(customer)}</span><span>${esc(order.customer.phone)}</span></div>
${order.businessAccount ? `<div class="row"><span>${esc(order.businessAccount.name)}</span><span>${esc(order.accountReference ? `${order.businessAccount.referenceLabel}: ${order.accountReference}` : '')}</span></div>` : ''}
<div class="row"><span>Dropped off</span><span>${esc(date(order.receivedAt ?? order.createdAt, s, true))}</span></div>
<div class="row b"><span>Ready by</span><span>${esc(date(order.promisedAt, s, true))}</span></div><hr>
${order.needsDetail ? `<div class="c b">${order.bagsIn} bag(s) received</div><div class="c small">We will itemise your order and send you the total.</div>` : `${lines}<hr>
<div class="row"><span>Pieces</span><span>${order.pieceCount}</span></div>
<div class="row"><span>Subtotal</span><span>${esc(m(order.subtotalAmount - order.lines.reduce((n, l) => n + l.discountAmount, 0)))}</span></div>
${adjustments}
${order.taxAmount ? `<div class="row"><span>${esc(order.taxName || 'Tax')}${order.pricesIncludeTax ? ' (included)' : ''}</span><span>${esc(m(order.taxAmount))}</span></div>` : ''}
<div class="row b"><span>Total</span><span>${esc(m(order.totalAmount))}</span></div>
${payments}
<div class="row b" style="font-size:14px"><span>${order.postedToAccountAt ? 'On account' : 'Balance due'}</span><span>${esc(m(order.balanceAmount))}</span></div>`}
${order.customerNote ? `<hr><div class="small">Note: ${esc(order.customerNote)}</div>` : ''}
<hr>${s.ticketFooterText ? `<div class="small c">${esc(s.ticketFooterText)}</div>` : ''}
<div class="small">${esc(s.unclaimedNoticeText)}</div>
${order.publicToken ? `<div class="small c" style="margin-top:6px">Follow your order: ${esc(siteLink(`/track/${order.publicToken}`))}</div>` : ''}
</div>`
  return page(`Ticket ${order.ticketNumber}`, TICKET_CSS, body)
}

const TAG_SIZES: Record<string, { page: string; css: string }> = {
  '40x60mm': { page: '40mm 60mm', css: '.tag{width:40mm;height:60mm;padding:2mm;page-break-after:always;break-after:page}.code{font-size:20px}.bc svg{width:36mm;height:13mm}' },
  '95x25mm': { page: '95mm 25mm', css: '.tag{width:95mm;height:25mm;padding:1.5mm 2mm;page-break-after:always;break-after:page;display:grid;grid-template-columns:44mm 1fr;column-gap:2mm;align-items:center}.code{font-size:16px}.bc svg{width:44mm;height:14mm}' },
  a4_sheet: { page: 'A4', css: '.sheet{display:grid;grid-template-columns:repeat(3,1fr);gap:4mm;padding:8mm}.tag{border:1px dashed #666;height:62mm;padding:3mm;break-inside:avoid}.code{font-size:20px}.bc svg{width:100%;height:13mm}' },
}

/** One label per piece (or per bag): the piece code as large text and Code 128, customer, "2/5", promised day, key notes. */
export async function printTags(request: Request, id: string) {
  const found = await findOrder(request, id)
  if (!found || !found.staff) return notFound()
  const { order, db } = found
  const s = await getSettings(db)
  const size = TAG_SIZES[s.tagLabelSize] ?? TAG_SIZES['40x60mm']
  const customer = `${order.customer.lastName || order.customer.firstName}${order.customer.lastName && order.customer.firstName ? `, ${order.customer.firstName[0]}.` : ''}`
  const total = order.garments.length
  const only = new URL(request.url).searchParams.get('piece')
  const tags = order.garments.filter((g) => !only || g.id === only || g.code === only).map((g, i) => {
    const notes = [g.color, g.brand, ...(Array.isArray(g.conditionNotes) ? (g.conditionNotes as string[]) : []), g.line.notes].filter(Boolean).join(', ')
    return `<div class="tag"><div><div class="code b">${esc(g.code)}</div><div class="bc">${code128Svg(g.code)}</div></div><div class="meta"><div class="b">${esc(customer)}</div><div>${esc(g.description || g.line.name)}</div><div class="row"><span>${g.kind === 'bag' ? 'Bag' : 'Piece'} ${only ? g.pieceIndex : i + 1}/${total}</span><span class="b">${esc(date(order.promisedAt, s))}${order.isExpress ? ' EXPRESS' : ''}</span></div>${notes ? `<div class="small">${esc(notes.slice(0, 80))}</div>` : ''}</div></div>`
  }).join('')
  if (!tags) return page(`Tags ${order.ticketNumber}`, TICKET_CSS, `<div class="t c">This order has no pieces to tag yet${order.needsDetail ? ': detail it first' : ''}.</div>`)
  const css = `.tag{font-size:10.5px;line-height:1.25;overflow:hidden}.b{font-weight:700}.small{font-size:9px}.row{display:flex;justify-content:space-between;gap:4px}.bc svg{display:block;margin:1mm 0}${size.css}@page{size:${size.page};margin:0}`
  return page(`Tags ${order.ticketNumber}`, css, s.tagLabelSize === 'a4_sheet' ? `<div class="sheet">${tags}</div>` : tags)
}

/** A payment receipt. Staff, or the customer with the public token of one of the orders it paid. */
export async function printReceipt(request: Request, id: string) {
  const db = guarded(keystoneContext.prisma as PrismaClient)
  const session = await sessionFor(request).catch(() => undefined)
  const token = new URL(request.url).searchParams.get('token') || ''
  const staff = Boolean(session?.itemId && (has(session, 'canTakePayments') || has(session, 'canManageOrders')))
  if (!staff && token.length < 20) return notFound()
  const payment = await db.payment.findFirst({
    where: staff ? { id } : { id, allocations: { some: { order: { publicToken: token } } } },
    include: { customer: { select: { firstName: true, lastName: true } }, location: true, takenBy: { select: { name: true } }, allocations: { include: { order: { select: { ticketNumber: true, totalAmount: true, balanceAmount: true } } } } },
  })
  if (!payment || !['succeeded', 'partially_refunded', 'refunded'].includes(payment.status)) return notFound()
  const s = await getSettings(db)
  const m = (n: number) => money(n, payment.currencyCode, s.locale)
  const loc = payment.location
  const body = `<div class="t">
<div class="c b" style="font-size:16px">${esc(s.name || loc?.name || '')}</div>
<div class="c small">${esc([loc?.address1, loc?.city, loc?.region, loc?.postalCode].filter(Boolean).join(', '))}</div><hr>
<div class="c b">Receipt ${esc(payment.number)}</div>
<div class="row"><span>${esc(`${payment.customer?.firstName ?? ''} ${payment.customer?.lastName ?? ''}`.trim())}</span><span>${esc(date(payment.capturedAt, s, true))}</span></div><hr>
${payment.allocations.map((a) => `<div class="row"><span>Order ${esc(a.order.ticketNumber)}</span><span>${esc(m(a.amount))}</span></div>${a.order.balanceAmount > 0 ? `<div class="sub">Still owed ${esc(m(a.order.balanceAmount))}</div>` : ''}`).join('')}
${payment.tipAmount ? `<div class="row"><span>Tip</span><span>${esc(m(payment.tipAmount))}</span></div>` : ''}<hr>
<div class="row b" style="font-size:14px"><span>Paid by ${esc(TENDER_LABELS[payment.tender] ?? payment.tender)}</span><span>${esc(m(payment.amount))}</span></div>
${payment.reference ? `<div class="row"><span>Reference</span><span>${esc(payment.reference)}</span></div>` : ''}
${payment.refundedAmount ? `<div class="row"><span>Refunded</span><span>-${esc(m(payment.refundedAmount))}</span></div>` : ''}
${payment.takenBy ? `<div class="small">Taken by ${esc(payment.takenBy.name)}</div>` : ''}
<hr><div class="c small">Thank you.</div></div>`
  return page(`Receipt ${payment.number}`, TICKET_CSS, body)
}

const INVOICE_CSS = `
.i{max-width:190mm;margin:0 auto;padding:12mm 10mm;font-size:13px;line-height:1.4}
h1{font-size:22px;margin:0 0 2px}.muted{color:#444}.row{display:flex;justify-content:space-between;gap:12px}
table{width:100%;border-collapse:collapse;margin:14px 0}th,td{text-align:left;padding:6px 4px;border-bottom:1px solid #bbb}th:last-child,td:last-child{text-align:right}
.tot{margin-left:auto;width:70mm}.tot .row{padding:2px 0}.tot .b{border-top:2px solid #000;margin-top:4px;padding-top:4px;font-size:15px}
@page{size:A4;margin:0}`

/** The invoice on paper: staff by login, the account by the invoice's public link token. */
export async function printInvoice(request: Request, id: string) {
  const db = guarded(keystoneContext.prisma as PrismaClient)
  const session = await sessionFor(request).catch(() => undefined)
  const token = new URL(request.url).searchParams.get('token') || ''
  const staff = Boolean(session?.itemId && (has(session, 'canManageAccounts') || has(session, 'canTakePayments')))
  if (!staff && token.length < 20) return notFound()
  const invoice = await db.invoice.findFirst({
    where: staff ? { id } : { id, publicToken: token },
    include: { businessAccount: true, orders: { select: { ticketNumber: true, accountReference: true, totalAmount: true, createdAt: true }, orderBy: { createdAt: 'asc' }, take: 1000 } },
  })
  if (!invoice || (invoice.status === 'draft' && !staff)) return notFound()
  const s = await getSettings(db)
  const m = (n: number) => money(n, invoice.currencyCode, s.locale)
  const a = invoice.businessAccount
  const body = `<div class="i">
<div class="row"><div><h1>${esc(s.name)}</h1><div class="muted">${esc([s.email, s.phone].filter(Boolean).join(' · '))}</div></div><div style="text-align:right"><h1>${invoice.status === 'void' ? 'VOID' : 'Invoice'}</h1><div class="b">${esc(invoice.invoiceNumber ?? 'Draft')}</div></div></div>
<div class="row" style="margin-top:14px"><div><div class="b">${esc(a.name)}</div><div>${esc([a.billingAddress1, a.billingAddress2].filter(Boolean).join(', '))}</div><div>${esc([a.billingCity, a.billingRegion, a.billingPostalCode].filter(Boolean).join(' '))}</div><div class="muted">Account ${esc(a.accountNumber ?? '')}</div></div>
<div style="text-align:right"><div>Issued ${esc(date(invoice.issuedAt, s))}</div><div>Due ${esc(date(invoice.dueDate, s))}</div>${invoice.poNumber ? `<div>PO ${esc(invoice.poNumber)}</div>` : ''}</div></div>
<table><thead><tr><th>Order</th><th>${esc(a.referenceLabel || 'Reference')}</th><th>Date</th><th>Amount</th></tr></thead><tbody>
${invoice.orders.map((o) => `<tr><td>${esc(o.ticketNumber)}</td><td>${esc(o.accountReference)}</td><td>${esc(date(o.createdAt, s))}</td><td>${esc(m(o.totalAmount))}</td></tr>`).join('')}</tbody></table>
<div class="tot"><div class="row"><span>Subtotal</span><span>${esc(m(invoice.subtotalAmount))}</span></div>${invoice.discountAmount ? `<div class="row"><span>Discounts</span><span>-${esc(m(invoice.discountAmount))}</span></div>` : ''}<div class="row"><span>Tax</span><span>${esc(m(invoice.taxAmount))}</span></div>
<div class="row"><span>Total</span><span>${esc(m(invoice.totalAmount))}</span></div>${invoice.paidAmount ? `<div class="row"><span>Paid</span><span>-${esc(m(invoice.paidAmount))}</span></div>` : ''}<div class="row b"><span>Balance due</span><span>${esc(m(invoice.balanceAmount))}</span></div></div>
${invoice.note ? `<p class="muted">${esc(invoice.note)}</p>` : ''}</div>`
  return page(`Invoice ${invoice.invoiceNumber ?? ''}`, INVOICE_CSS, body)
}

export async function printPage(request: Request, kind: string, id: string) {
  if (!/^[a-z0-9-]{8,64}$/i.test(id)) return notFound()
  if (kind === 'ticket') return printTicket(request, id)
  if (kind === 'tags') return printTags(request, id)
  if (kind === 'receipt') return printReceipt(request, id)
  if (kind === 'invoice') return printInvoice(request, id)
  return notFound()
}

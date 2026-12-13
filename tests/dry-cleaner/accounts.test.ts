import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { approveWithPin } from '../../features/keystone/utils/approvals'
import { buildInvoice, issueInvoice, recordInvoicePayment, voidInvoice } from '../../features/keystone/utils/accounts'
import { acceptClaimOffer, createRedoOrder, denyClaim, offerClaimSettlement, openClaim, reportIssue, resolveIssue, settleClaim } from '../../features/keystone/utils/issues'
import { runAllJobs } from '../../features/keystone/utils/jobs'
import { amendOrder, createCounterOrder } from '../../features/keystone/utils/orders'
import { confirmDisposalRules, disposeUnclaimedOrder, sendUnclaimedNotice } from '../../features/keystone/utils/unclaimed'
import { report } from '../../features/keystone/utils/reports'
import { markReady, releaseOrder } from '../../features/keystone/utils/workflow'
import { key, makeCustomer, makeStore, prisma, type Store } from './helpers'

/**
 * Dossier 5.10 invariant 8 (an order on an invoice cannot be amended; voiding the
 * invoice frees it) and invariant 4 for invoices and claims (a second press never
 * pays or posts twice), plus issues, redo orders, unclaimed orders and reports.
 */

let store: Store
before(async () => { store = await makeStore({}, { autoChargeOnReady: 'never' }) })
after(async () => { await prisma.$disconnect() })

const pin = async (action: string, subjectId?: string) => ((await approveWithPin(prisma, store.counter.session, { pin: '4821', action, subjectId })) as { approvalToken: string }).approvalToken
type Made = { orderId: string; totalAmount: number }

async function accountCustomer() {
  const account = await prisma.businessAccount.create({ data: { name: `Hotel ${key()}`.slice(0, 40), accountNumber: `A${Math.floor(Math.random() * 1e9)}`, billingEmail: `ap-${key()}@example.com`, termsDays: 15 } })
  const customer = await makeCustomer(store)
  await prisma.customer.update({ where: { id: customer.id }, data: { businessAccountId: account.id } })
  return { account, customer }
}

/** An account order taken, ready and handed back, so it is posted to the account. */
async function postedOrder(customerId: string, quantity = 2) {
  const made = (await createCounterOrder(prisma, store.counter.session, { customerId, locationId: store.locationId, lines: [{ productId: store.product('Dress').id, quantity }], idempotencyKey: key() } as never)) as unknown as Made
  await markReady(prisma, store.counter.session, { orderIds: [made.orderId], rackLabel: 'H1' })
  await releaseOrder(prisma, store.manager.session, { orderIds: [made.orderId] })
  return made
}

test('invariant 8: an order on an invoice cannot be amended; voiding the invoice frees it', async () => {
  const { account, customer } = await accountCustomer()
  const o = await postedOrder(customer.id)
  const posted = await prisma.order.findUniqueOrThrow({ where: { id: o.orderId } })
  assert.ok(posted.postedToAccountAt, 'handing it back posts it to the account')
  assert.equal((await prisma.businessAccount.findUniqueOrThrow({ where: { id: account.id } })).balanceAmount, o.totalAmount)

  const draft = (await buildInvoice(prisma, store.manager.session, { accountId: account.id })) as { invoiceId: string; totalAmount: number; orderCount: number }
  assert.equal(draft.totalAmount, o.totalAmount)
  assert.equal(draft.orderCount, 1)
  await assert.rejects(amendOrder(prisma, store.manager.session, { orderId: o.orderId, lines: [{ productId: store.product('Dress').id, quantity: 5 }] } as never), /invoice/i)
  // The same order is not collected into a second invoice.
  await assert.rejects(buildInvoice(prisma, store.manager.session, { accountId: account.id }), /nothing to invoice/i)

  const issued = (await issueInvoice(prisma, store.manager.session, { invoiceId: draft.invoiceId, send: false })) as { invoiceNumber: string; status: string; replayed: boolean }
  assert.equal(issued.status, 'open')
  assert.match(issued.invoiceNumber, /^INV\d+$/)
  // A second press changes nothing: same number, no new message.
  const again = (await issueInvoice(prisma, store.manager.session, { invoiceId: draft.invoiceId, send: false })) as { invoiceNumber: string; replayed: boolean }
  assert.equal(again.invoiceNumber, issued.invoiceNumber)
  assert.equal(again.replayed, true)
  assert.equal(await prisma.invoice.count({ where: { businessAccountId: account.id } }), 1)

  // An open invoice is voided by a manager (who approves their own action); the approval is written down.
  await voidInvoice(prisma, store.manager.session, { invoiceId: draft.invoiceId, reason: 'billed the wrong account' })
  assert.equal(await prisma.managerApproval.count({ where: { action: 'void_invoice', subjectId: draft.invoiceId } }), 1)
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: o.orderId } })).invoiceId, null)
  // Freed: the order's own state (handed back) is now the only thing that stops a change, not the invoice.
  await assert.rejects(amendOrder(prisma, store.manager.session, { orderId: o.orderId, lines: [{ productId: store.product('Dress').id, quantity: 3 }] } as never), (e: Error) => !/invoice/i.test(e.message))
  // And it can be invoiced again.
  assert.equal(((await buildInvoice(prisma, store.manager.session, { accountId: account.id })) as { orderCount: number }).orderCount, 1)
})

test('invoice payment: partial then full; a repeated payment key records once; the account balance falls', async () => {
  const { account, customer } = await accountCustomer()
  const o = await postedOrder(customer.id, 3)
  const draft = (await buildInvoice(prisma, store.manager.session, { accountId: account.id })) as { invoiceId: string }
  await issueInvoice(prisma, store.manager.session, { invoiceId: draft.invoiceId, send: false })
  const k1 = key()
  const first = (await recordInvoicePayment(prisma, store.manager.session, { invoiceId: draft.invoiceId, tender: 'check', amount: 1000, reference: '1042', idempotencyKey: k1 })) as { invoiceStatus: string; balanceAmount: number; replayed: boolean }
  assert.equal(first.invoiceStatus, 'partially_paid')
  const replay = (await recordInvoicePayment(prisma, store.manager.session, { invoiceId: draft.invoiceId, tender: 'check', amount: 1000, reference: '1042', idempotencyKey: k1 })) as { replayed: boolean }
  assert.equal(replay.replayed, true)
  assert.equal(await prisma.payment.count({ where: { invoiceId: draft.invoiceId } }), 1)
  await assert.rejects(voidInvoice(prisma, store.manager.session, { invoiceId: draft.invoiceId, reason: 'mistake', approvalToken: await pin('void_invoice', draft.invoiceId) }), /paid/i)
  await assert.rejects(recordInvoicePayment(prisma, store.manager.session, { invoiceId: draft.invoiceId, tender: 'check', amount: o.totalAmount, idempotencyKey: key() }), /owed/i)
  const rest = (await recordInvoicePayment(prisma, store.manager.session, { invoiceId: draft.invoiceId, tender: 'bank_transfer', idempotencyKey: key() })) as { invoiceStatus: string; balanceAmount: number }
  assert.equal(rest.invoiceStatus, 'paid')
  assert.equal(rest.balanceAmount, 0)
  assert.equal((await prisma.businessAccount.findUniqueOrThrow({ where: { id: account.id } })).balanceAmount, 0)
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: o.orderId } })).paymentStatus, 'paid')
})

test('issue, redo order and a claim paid once however often settle is pressed', async () => {
  const customer = await makeCustomer(store)
  const made = (await createCounterOrder(prisma, store.counter.session, { customerId: customer.id, locationId: store.locationId, lines: [{ productId: store.product('Dress').id, quantity: 2 }], idempotencyKey: key() } as never)) as unknown as Made
  await markReady(prisma, store.counter.session, { orderIds: [made.orderId], rackLabel: 'X1' })
  const garments = await prisma.garment.findMany({ where: { orderId: made.orderId }, orderBy: { pieceIndex: 'asc' } })

  const issue = (await reportIssue(prisma, store.counter.session, { orderId: made.orderId, kind: 'stain_remains', description: 'wine on the sleeve', garmentIds: [garments[0].id] })) as { issueId: string; replayed: boolean }
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: made.orderId } })).hasOpenIssue, true)
  assert.equal(((await reportIssue(prisma, store.counter.session, { orderId: made.orderId, kind: 'stain_remains', description: 'wine on the sleeve', garmentIds: [garments[0].id] })) as { replayed: boolean }).replayed, true)

  const redoKey = key()
  const redo = (await createRedoOrder(prisma, store.counter.session, { orderId: made.orderId, garmentIds: [garments[0].id], reason: 'stain remains', issueId: issue.issueId, idempotencyKey: redoKey })) as { orderId: string; replayed: boolean }
  const again = (await createRedoOrder(prisma, store.counter.session, { orderId: made.orderId, garmentIds: [garments[0].id], reason: 'stain remains', issueId: issue.issueId, idempotencyKey: redoKey })) as { orderId: string; replayed: boolean }
  assert.equal(again.orderId, redo.orderId)
  assert.equal(again.replayed, true)
  const redoOrder = await prisma.order.findUniqueOrThrow({ where: { id: redo.orderId } })
  assert.equal(redoOrder.kind, 'redo')
  assert.equal(redoOrder.redoOfId, made.orderId)
  assert.equal(redoOrder.totalAmount, 0)
  assert.equal((await prisma.garment.findUniqueOrThrow({ where: { id: garments[0].id } })).redoCount, 1)
  await resolveIssue(prisma, store.counter.session, { issueId: issue.issueId, resolution: 'redone' })
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: made.orderId } })).hasOpenIssue, false)

  const claim = (await openClaim(prisma, store.manager.session, { orderId: made.orderId, kind: 'damaged', statement: 'button torn off', garmentIds: [garments[1].id] })) as { claimId: string }
  await assert.rejects(settleClaim(prisma, store.manager.session, { claimId: claim.claimId, approvalToken: await pin('credit_adjust', claim.claimId) }), /accepted/i)
  await assert.rejects(offerClaimSettlement(prisma, store.counter.session, { claimId: claim.claimId, lines: [{ garmentId: garments[1].id, replacementCostAmount: 5000 }] }), /role|manager/i)
  const offer = (await offerClaimSettlement(prisma, store.manager.session, { claimId: claim.claimId, lines: [{ garmentId: garments[1].id, replacementCostAmount: 5000, ageMonths: 24, lifeExpectancyYears: 4, adjustmentPct: 60 }], method: 'account_credit' })) as { offeredAmount: number }
  assert.equal(offer.offeredAmount, 3000)
  const row = await prisma.claim.findUniqueOrThrow({ where: { id: claim.claimId } })
  const accepted = (await acceptClaimOffer(prisma, { token: row.publicToken! })) as { status: string; replayed: boolean }
  assert.equal(accepted.status, 'accepted')
  assert.equal(((await acceptClaimOffer(prisma, { token: row.publicToken! })) as { replayed: boolean }).replayed, true)

  const before = (await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } })).creditBalanceAmount
  const results = await Promise.allSettled([
    settleClaim(prisma, store.manager.session, { claimId: claim.claimId, approvalToken: await pin('credit_adjust', claim.claimId) }),
    settleClaim(prisma, store.manager.session, { claimId: claim.claimId, approvalToken: await pin('credit_adjust', claim.claimId) }),
  ])
  assert.ok(results.some((r) => r.status === 'fulfilled'))
  assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } })).creditBalanceAmount, before + 3000, 'paid exactly once')
  assert.equal(await prisma.creditEntry.count({ where: { claimId: claim.claimId } }), 1)
  assert.equal((await prisma.claim.findUniqueOrThrow({ where: { id: claim.claimId } })).status, 'settled')
  await assert.rejects(denyClaim(prisma, store.manager.session, { claimId: claim.claimId, reason: 'changed my mind' }), /settled/i)
})

test('unclaimed: the final notice goes once, disposal needs the notice, the waiting period and a manager approval', async () => {
  const customer = await makeCustomer(store)
  const made = (await createCounterOrder(prisma, store.counter.session, { customerId: customer.id, locationId: store.locationId, lines: [{ productId: store.product('Dress').id, quantity: 1 }], idempotencyKey: key() } as never)) as unknown as Made
  await markReady(prisma, store.counter.session, { orderIds: [made.orderId], rackLabel: 'U1' })
  // Nothing goes out and nothing is disposed of until a manager has confirmed the merchant's own rules.
  await assert.rejects(sendUnclaimedNotice(prisma, store.manager.session, { orderIds: [made.orderId] }), /Confirm your unclaimed garment rules/)
  await assert.rejects(confirmDisposalRules(prisma, store.counter.session, { waitingDays: 90, noticeMethod: 'text_and_email' }), /manager/i)
  await confirmDisposalRules(prisma, store.manager.session, { waitingDays: 90, noticeMethod: 'text_and_email', stateOrRegionNote: 'Test rule' })
  await assert.rejects(disposeUnclaimedOrder(prisma, store.manager.session, { orderId: made.orderId, disposition: 'donated' }), /notice/i)
  const first = (await sendUnclaimedNotice(prisma, store.manager.session, { orderIds: [made.orderId] })) as { notices: Array<{ sent: boolean }> }
  const second = (await sendUnclaimedNotice(prisma, store.manager.session, { orderIds: [made.orderId] })) as { notices: Array<{ sent: boolean }> }
  assert.equal(first.notices[0].sent, true)
  assert.equal(second.notices[0].sent, false)
  await assert.rejects(disposeUnclaimedOrder(prisma, store.manager.session, { orderId: made.orderId, disposition: 'donated', approvalToken: await pin('dispose_unclaimed', made.orderId) }), /waiting period|waited/i)

  // Ninety-one days on: the job moves it to unclaimed and reminds, but never disposes of it.
  await prisma.order.update({ where: { id: made.orderId }, data: { readyAt: new Date(Date.now() - 91 * 86_400_000) } })
  const ran = await runAllJobs(prisma, ['unclaimed_orders'])
  assert.equal(ran.jobs[0].ran, true)
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: made.orderId } })).status, 'unclaimed')
  await runAllJobs(prisma, ['unclaimed_orders'])
  const sent = await prisma.order.findUniqueOrThrow({ where: { id: made.orderId } })
  assert.ok(sent.pickupRemindersSent >= 1)
  const done = (await disposeUnclaimedOrder(prisma, store.manager.session, { orderId: made.orderId, disposition: 'donated', note: 'collected by the charity', approvalToken: await pin('dispose_unclaimed', made.orderId) })) as { status: string }
  assert.equal(done.status, 'disposed')
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: made.orderId } })).disposition, 'donated')
})

test('reports read the records and need the reports permission', async () => {
  const sales = (await report(prisma, store.manager.session, { name: 'sales' })) as unknown as { rows: unknown[] }
  assert.ok(Array.isArray(sales.rows))
  const rec = (await report(prisma, store.manager.session, { name: 'receivables' })) as unknown as { totals: { owed: number } }
  assert.ok(rec.totals.owed >= 0)
  for (const name of ['pieces', 'on_time', 'turnaround', 'redo', 'pressers', 'deliveries', 'tax']) await report(prisma, store.manager.session, { name })
  await assert.rejects(report(prisma, store.counter.session, { name: 'sales' }), Error)
  await assert.rejects(report(prisma, store.manager.session, { name: 'nonsense' }), /Choose a report/)
})

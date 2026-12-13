import type { PrismaClient } from '@prisma/client'

import { has, type Session } from '../access'
import { CommandError, guarded } from './business'
import { cardsOn } from './cards'
import { generateRecurringPickups } from './delivery'
import { settleRefundsOf } from './refunds'
import { retryCharge, settlePaymentById } from './settlement'

/**
 * Housekeeping that has to happen without anyone pressing a button. Called by
 * `POST /api/jobs/run` (a host cron) and by an Owner from the dashboard. Each
 * job is safe to run at any time and any number of times.
 */

type JobResult = Record<string, number>
import { remindOverdueInvoices, runStatementsFor } from './accounts'
import { runUnclaimedJob } from './unclaimed'
const JOBS: Record<string, (prisma: PrismaClient) => Promise<JobResult>> = {
  /** Card payments and refunds with no clear answer yet: read back from the processor. Never charges. */
  async settle_payments(prisma): Promise<JobResult> {
    const db = guarded(prisma)
    if (!(await cardsOn(db))) return { checked: 0 }
    const stale = new Date(Date.now() - 2 * 60_000)
    const open = await db.payment.findMany({ where: { status: { in: ['pending', 'unknown'] }, tender: { in: ['card_online', 'card_on_file'] }, updatedAt: { lt: stale } }, select: { id: true }, orderBy: { updatedAt: 'asc' }, take: 50 })
    let decided = 0
    for (const p of open) { const s = await settlePaymentById(prisma, p.id).catch(() => null); if (s && !['pending', 'unknown'].includes(s.status)) decided++ }
    const refunds = await db.refund.findMany({ where: { method: 'provider', status: { in: ['pending', 'unknown'] }, updatedAt: { lt: stale } }, select: { paymentId: true }, distinct: ['paymentId'], take: 50 })
    for (const r of refunds) await settleRefundsOf(prisma, r.paymentId).catch(() => null)
    return { checked: open.length, decided, refundsChecked: refunds.length }
  },
  /** Failed saved-card charges whose retry day has come (store setting, default days 1, 4 and 9). */
  async retry_charges(prisma): Promise<JobResult> {
    const db = guarded(prisma)
    if (!(await cardsOn(db))) return { retried: 0 }
    const due = await db.payment.findMany({ where: { status: 'failed', tender: 'card_on_file', nextRetryAt: { lte: new Date() } }, select: { id: true }, orderBy: { nextRetryAt: 'asc' }, take: 50 })
    let paid = 0, skipped = 0
    for (const p of due) {
      // A later try is an automatic charge: it needs the customer's agreement, like a charge on ready. Without it the payment stays failed and the customer pays by link.
      const who = await db.payment.findUnique({ where: { id: p.id }, select: { customer: { select: { autoChargeScope: true } } } })
      if (!who?.customer || who.customer.autoChargeScope === 'none') { await db.payment.updateMany({ where: { id: p.id }, data: { nextRetryAt: null } }); skipped++; continue }
      const s = await retryCharge(prisma, p.id).catch(() => null)
      if (s?.status === 'succeeded') paid++
    }
    return { retried: due.length - skipped, paid, skippedNoConsent: skipped }
  },
  /** Account invoices: each active account whose billing cycle has come round is invoiced and told. */
  async account_statements(prisma): Promise<JobResult> {
    const { invoiced, skipped } = await runStatementsFor(prisma, null)
    return { invoiced, skipped }
  },
  /** One reminder a week for each overdue invoice. */
  async overdue_invoices(prisma): Promise<JobResult> {
    return remindOverdueInvoices(prisma)
  },
  /** Reminders for orders waiting to be collected, and ready to unclaimed after the waiting period. Never disposes of anything. */
  async unclaimed_orders(prisma): Promise<JobResult> {
    return runUnclaimedJob(prisma)
  },
  /** Repeat pickups: books tomorrow's and tells the customer, with a link to skip. */
  async recurring_pickups(prisma): Promise<JobResult> {
    return generateRecurringPickups(prisma)
  },
}

export const JOB_NAMES = Object.keys(JOBS)

/** Runs every job (or the ones named). One run of a job at a time: a `JobRun` row holds a ten-minute lease. */
export async function runAllJobs(prisma: PrismaClient, only?: string[] | null) {
  const db = guarded(prisma)
  const out: Array<{ name: string; ran: boolean; result?: JobResult; error?: string }> = []
  for (const name of JOB_NAMES.filter((n) => !only?.length || only.includes(n))) {
    const now = new Date()
    const lease = new Date(now.getTime() + 10 * 60_000)
    await db.jobRun.createMany({ data: [{ name }], skipDuplicates: true })
    const claimed = await db.jobRun.updateMany({ where: { name, OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] }, data: { leaseUntil: lease, startedAt: now } })
    if (!claimed.count) { out.push({ name, ran: false }); continue }
    try {
      const result = await JOBS[name](prisma)
      await db.jobRun.updateMany({ where: { name }, data: { leaseUntil: null, finishedAt: new Date(), result } })
      out.push({ name, ran: true, result })
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 300) : 'unknown'
      await db.jobRun.updateMany({ where: { name }, data: { leaseUntil: null, finishedAt: new Date(), result: { error: message } } }).catch(() => null)
      console.error('[dry-cleaner] job failed', name, message)
      out.push({ name, ran: true, error: message })
    }
  }
  return { jobs: out }
}

export async function runJobs(prisma: PrismaClient, session: Session | undefined, input: { names?: string[] | null } = {}) {
  if (!session || session.data.isActive === false || !has(session, 'canManageSettings')) throw new CommandError('Only an owner can run the jobs.')
  return runAllJobs(prisma, input.names)
}

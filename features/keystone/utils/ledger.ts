import { CommandError, locks, type Tx } from './business'

export type CreditWrite = { customerId: string; amount: number; kind: string; key: string; note?: string; orderId?: string | null; paymentId?: string | null; claimId?: string | null; actorId?: string | null }

/**
 * The only writer of the prepaid credit ledger (donor: Tutor `utils/ledger.ts`).
 * Append-only and keyed: the same key writes once. Taken under the customer
 * lock, so two spends cannot both see the same balance; the balance can never
 * go below zero.
 */
export async function writeCredit(tx: Tx, entry: CreditWrite) {
  if (!Number.isSafeInteger(entry.amount) || entry.amount === 0) throw new CommandError('Enter a credit amount.')
  await locks.customer(tx, entry.customerId)
  const existing = await tx.creditEntry.findUnique({ where: { key: entry.key } })
  if (existing) return { entry: existing, written: false }
  const sum = await tx.creditEntry.aggregate({ where: { customerId: entry.customerId }, _sum: { amount: true } })
  const balance = sum._sum.amount ?? 0
  const after = balance + entry.amount
  if (after < 0) throw new CommandError('There is not enough credit on the account for that.')
  const created = await tx.creditEntry.create({ data: {
    customerId: entry.customerId, amount: entry.amount, kind: entry.kind, key: entry.key, note: (entry.note ?? '').slice(0, 300),
    orderId: entry.orderId ?? null, paymentId: entry.paymentId ?? null, claimId: entry.claimId ?? null, actorId: entry.actorId ?? null, balanceAfterAmount: after,
  } })
  await tx.customer.update({ where: { id: entry.customerId }, data: { creditBalanceAmount: after } })
  return { entry: created, written: true }
}

export async function creditBalance(tx: Tx, customerId: string) {
  const sum = await tx.creditEntry.aggregate({ where: { customerId }, _sum: { amount: true } })
  return sum._sum.amount ?? 0
}

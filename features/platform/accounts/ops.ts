import { keystoneClient } from '@/features/dashboard/lib/keystoneClient'
import { cache } from 'react'
import { documentFor, type Command } from './run'

const failed = (error: string): Command => ({ success: false, error, data: null })

const cachedRead = cache(async (op: string, serialized: string): Promise<Command> => {
  const r = await keystoneClient<Record<string, Command>>(documentFor(op), JSON.parse(serialized))
  return r.success ? r.data[op] : failed(r.error)
})
export const readOp = (op: string, variables: Record<string, unknown> = {}) => cachedRead(op, JSON.stringify(variables))

export type AccountRow = { id: string; name: string; accountNumber: string; kind: string; status: string; balanceAmount: number; billingCycle: string; termsDays: number }
/** The list of accounts is the generated read-only list query; there is no named command for it. */
export async function readAccounts(query: string) {
  const where = query ? { OR: [{ name: { contains: query, mode: 'insensitive' } }, { accountNumber: { contains: query, mode: 'insensitive' } }] } : {}
  const r = await keystoneClient<{ businessAccounts: AccountRow[]; businessAccountsCount: number }>(
    'query($where: BusinessAccountWhereInput!) { businessAccounts(where: $where, orderBy: [{ name: asc }], take: 200) { id name accountNumber kind status balanceAmount billingCycle termsDays } businessAccountsCount(where: $where) }',
    { where },
  )
  return r.success ? { success: true as const, rows: r.data.businessAccounts || [], total: r.data.businessAccountsCount } : { success: false as const, error: r.error }
}

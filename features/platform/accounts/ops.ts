import { keystoneClient } from '@/features/dashboard/lib/keystoneClient'
import { cache } from 'react'

export type Command = { success: boolean; error?: string | null; data: any }

/** Named commands used by the accounts, issues and reports screens: [kind, 'name: Type, ...']. */
const specs: Record<string, [string, string]> = {
  accountSummary: ['query', 'accountId: ID!'],
  issueList: ['query', 'status: String, orderId: ID, take: Int'],
  claimDetail: ['query', 'claimId: ID!'],
  report: ['query', 'name: String!, from: String, to: String, locationId: ID'],
  orderDetail: ['query', 'id: ID, ticketNumber: String'],
  setupStatus: ['query', ''],
  buildInvoice: ['mutation', 'accountId: ID!, through: String, orderIds: [ID!], poNumber: String, note: String'],
  issueInvoice: ['mutation', 'invoiceId: ID!, send: Boolean'],
  sendInvoice: ['mutation', 'invoiceId: ID!'],
  voidInvoice: ['mutation', 'invoiceId: ID!, reason: String!, approvalToken: String'],
  recordInvoicePayment: ['mutation', 'invoiceId: ID!, tender: String!, amount: Int, reference: String, idempotencyKey: String!'],
  runStatements: ['mutation', 'accountIds: [ID!]'],
  reportIssue: ['mutation', 'orderId: ID!, kind: String!, description: String, garmentIds: [ID!], openClaim: Boolean'],
  resolveIssue: ['mutation', 'issueId: ID!, resolution: String!'],
  createRedoOrder: ['mutation', 'orderId: ID!, garmentIds: [ID!]!, reason: String!, issueId: ID, idempotencyKey: String!'],
  openClaim: ['mutation', 'orderId: ID!, kind: String!, statement: String, garmentIds: [ID!], issueId: ID'],
  investigateClaim: ['mutation', 'claimId: ID!, notes: String, responsibility: String'],
  offerClaimSettlement: ['mutation', 'claimId: ID!, lines: [OfferLineInput!]!, method: String, waiveOrderCharges: Boolean'],
  recordClaimAcceptance: ['mutation', 'claimId: ID!, via: String!, note: String'],
  denyClaim: ['mutation', 'claimId: ID!, reason: String!'],
  withdrawClaim: ['mutation', 'claimId: ID!, reason: String'],
  settleClaim: ['mutation', 'claimId: ID!, paymentId: ID, reference: String, approvalToken: String'],
  approveWithPin: ['mutation', 'pin: String!, action: String!, subjectId: ID, amount: Int, reason: String'],
}

export function documentFor(op: string) {
  const spec = specs[op]
  if (!spec) throw new Error('Unknown operation.')
  const fields = spec[1].split(', ').filter(Boolean).map((a) => a.split(': '))
  const head = fields.length ? `(${fields.map(([n, t]) => `$${n}: ${t}`).join(', ')})` : ''
  const args = fields.length ? `(${fields.map(([n]) => `${n}: $${n}`).join(', ')})` : ''
  return `${spec[0]}${head} { ${op}${args} { success error data } }`
}

const failed = (error: string): Command => ({ success: false, error, data: null })

export async function runOp(op: string, variables: Record<string, unknown> = {}): Promise<Command> {
  try {
    const response = await fetch('/api/graphql', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: documentFor(op), variables }),
    })
    if (!response.ok) return failed('Connection problem. Check the record before trying again.')
    const body = await response.json()
    return body.data?.[op] ?? failed('The operation could not be completed. Refresh and try again.')
  } catch {
    return failed('Connection problem. Check the record before trying again.')
  }
}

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

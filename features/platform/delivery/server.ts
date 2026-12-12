import { keystoneClient } from '@/features/dashboard/lib/keystoneClient'
import { documentFor, type Command } from './ops'

/** Server-side read of one delivery query. */
export async function readOp(op: string, variables: Record<string, unknown> = {}): Promise<Command> {
  const r = await keystoneClient<Record<string, Command>>(documentFor(op), variables)
  return r.success ? r.data[op] : { success: false, error: r.error, data: null }
}

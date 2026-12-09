import { keystoneClient } from '@/features/dashboard/lib/keystoneClient'
import { documentFor, type Command } from './request'
export async function read(op: string, variables: Record<string, unknown> = {}): Promise<Command> {
  const r = await keystoneClient<Record<string, Command>>(documentFor(op), variables)
  return r.success ? r.data[op] : { success: false, error: r.error, data: null }
}

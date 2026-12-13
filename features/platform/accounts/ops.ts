import { keystoneClient } from '@/features/dashboard/lib/keystoneClient'
import { cache } from 'react'
import { documentFor, type Command } from './run'

const failed = (error: string): Command => ({ success: false, error, data: null })

const cachedRead = cache(async (op: string, serialized: string): Promise<Command> => {
  const r = await keystoneClient<Record<string, Command>>(documentFor(op), JSON.parse(serialized))
  return r.success ? r.data[op] : failed(r.error)
})
export const readOp = (op: string, variables: Record<string, unknown> = {}) => cachedRead(op, JSON.stringify(variables))

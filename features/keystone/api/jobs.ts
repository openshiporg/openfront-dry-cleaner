import { timingSafeEqual } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'

import { has } from '../access'
import { keystoneContext } from '../context'
import { runAllJobs } from '../utils/jobs'
import { sessionFor } from './request-session'

const same = (a: string, b: string) => { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y) }

/** `POST /api/jobs/run`: a host cron with `Authorization: Bearer <JOBS_SECRET>`, or an Owner's own session. */
export async function handleJobsRequest(request: Request) {
  const secret = String(process.env.JOBS_SECRET || '')
  const given = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  let allowed = secret.length >= 16 && given.length > 0 && same(given, secret)
  if (!allowed) {
    const session = await sessionFor(request).catch(() => undefined)
    allowed = Boolean(session && session.data.isActive !== false && has(session, 'canManageSettings'))
  }
  if (!allowed) return Response.json({ success: false, error: 'Not allowed.' }, { status: 401 })
  return Response.json({ success: true, ...(await runAllJobs(keystoneContext.prisma as PrismaClient)) })
}

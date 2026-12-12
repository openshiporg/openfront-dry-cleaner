import { createHash, randomBytes } from 'node:crypto'
import type { Location, Prisma, PrismaClient, StoreSettings } from '@prisma/client'

import { has, type RoleFlag, type Session } from '../access'
import { businessDateKey, businessMinute, businessWallTime } from '../../shared/business-time'
import { guardKeystonePrismaResults } from './prisma-result'

export type Db = PrismaClient | Prisma.TransactionClient
export type Tx = Prisma.TransactionClient
export type Json = Prisma.InputJsonValue

/** A refusal the person can act on. Any other error is reported as a generic failure. */
export class CommandError extends Error {}

export type CommandResult<T = unknown> = { success: boolean; error: string | null; data: T | null }

export const ok = <T>(data: T): CommandResult<T> => ({ success: true, error: null, data })
export const fail = (error: unknown): CommandResult<never> => ({
  success: false,
  error: error instanceof CommandError ? error.message : 'This could not be completed. Try again.',
  data: null,
})

/**
 * Keystone 6.5 resolves Prisma failures as returned GraphQLError values instead
 * of throwing them (see `prisma-result.ts`, from Gym by way of Tutor). Every
 * command works on a guarded client so a failed write throws and rolls its
 * transaction back.
 */
export function guarded(prisma: PrismaClient): PrismaClient {
  return guardKeystonePrismaResults(prisma)
}

/**
 * One short READ COMMITTED transaction. A command that reads then writes takes
 * an advisory lock as its first statement; each later statement then sees
 * everything committed before the lock was granted.
 *
 * Commands write with Prisma here, not `context.db`: the state, money and
 * history lists deny every generic write (dossier 5.1), and a command needs
 * the lock, the checks and the writes in one transaction.
 */
/** Tunable for a database that is far from the server; the defaults suit one next to it. */
const limit = (name: string, fallback: number) => { const n = Number(process.env[name]); return Number.isInteger(n) && n >= 1000 ? n : fallback }

export function transaction<T>(prisma: PrismaClient, work: (tx: Tx) => Promise<T>): Promise<T> {
  return guarded(prisma).$transaction(async (tx) => work(guardKeystonePrismaResults(tx)), { maxWait: limit('TRANSACTION_MAX_WAIT_MS', 30_000), timeout: limit('TRANSACTION_TIMEOUT_MS', 60_000) })
}

/**
 * Raw SQL: Prisma has no advisory-lock call. Parameters are bound, never interpolated.
 * The same statement tells the server to end this transaction by itself if the
 * app goes away in the middle of it (a crashed or frozen server otherwise keeps
 * its locks until the connection dies, hours later, and every payment waits
 * behind it), and to stop waiting for a lock once the app has given up.
 */
const lock = (tx: Tx, scope: string, id: string) => lockAll(tx, [[scope, id]])

/** Several locks in one statement, taken in the order given. */
async function lockAll(tx: Tx, pairs: Array<[scope: string, id: string]>) {
  if (!pairs.length) return
  const ms = limit('TRANSACTION_TIMEOUT_MS', 60_000)
  await tx.$queryRawUnsafe(
    `WITH limits AS MATERIALIZED (SELECT set_config('idle_in_transaction_session_timeout', $3, true), set_config('lock_timeout', $4, true)),
          wanted AS MATERIALIZED (SELECT s, i, n FROM limits, unnest($1::text[], $2::text[]) WITH ORDINALITY AS u(s, i, n) ORDER BY n)
     SELECT count(pg_advisory_xact_lock(hashtext(s), hashtext(i))::text) AS taken FROM (SELECT s, i FROM wanted ORDER BY n) AS ordered`,
    pairs.map((p) => p[0]), pairs.map((p) => p[1]), String(ms + 15_000), String(ms))
}

/** Locks are always taken in this order when a command needs several: key, order, customer, account, slot, ..., counter last. */
export const locks = {
  /** Serialises two submissions carrying the same idempotency key. Always first. */
  key: (tx: Tx, key: string) => lock(tx, 'dc-key', key),
  /** Several orders are locked in id order, so two commands can never wait on each other. */
  orders: (tx: Tx, ids: string[]) => lockAll(tx, [...new Set(ids)].sort().map((id) => ['dc-order', id])),
  /** The idempotency key and then the orders, in one statement. */
  keyAndOrders: (tx: Tx, key: string, ids: string[]) => lockAll(tx, [['dc-key', key], ...[...new Set(ids)].sort().map((id): [string, string] => ['dc-order', id])]),
  order: (tx: Tx, id: string) => lock(tx, 'dc-order', id),
  customer: (tx: Tx, id: string) => lock(tx, 'dc-customer', id),
  account: (tx: Tx, id: string) => lock(tx, 'dc-account', id),
  slot: (tx: Tx, slotId: string, date: string) => lock(tx, 'dc-slot', `${slotId}:${date}`),
  /** Several route windows at once (a pickup and its delivery), sorted, so two bookings can never wait on each other. */
  slots: (tx: Tx, pairs: Array<[slotId: string, date: string]>) => lockAll(tx, [...new Set(pairs.map((p) => `${p[0]}:${p[1]}`))].sort().map((id): [string, string] => ['dc-slot', id])),
  assembly: (tx: Tx, locationId: string) => lock(tx, 'dc-assembly', locationId),
  payment: (tx: Tx, id: string) => lock(tx, 'dc-payment', id),
  claim: (tx: Tx, id: string) => lock(tx, 'dc-claim', id),
  day: (tx: Tx, locationId: string, date: string) => lock(tx, 'dc-day', `${locationId}:${date}`),
  counter: (tx: Tx, name: string) => lock(tx, 'dc-counter', name),
}

/** The next number of a series, gapless: the counter moves in the caller's transaction, under its lock. */
export async function nextNumber(tx: Tx, name: string, start = 1): Promise<number> {
  // Raw SQL: one statement that creates or advances the row and returns the number. The row stays locked
  // until the caller commits, so two callers get consecutive numbers and a rollback gives the number back.
  const rows = await tx.$queryRawUnsafe<Array<{ value: number }>>(
    `INSERT INTO "Counter" ("id", "name", "value", "createdAt", "updatedAt") VALUES ($1, $2, $3, now(), now())
     ON CONFLICT ("name") DO UPDATE SET "value" = GREATEST("Counter"."value" + 1, $3), "updatedAt" = now() RETURNING "value"`,
    `ctr_${randomBytes(12).toString('hex')}`, name, start)
  return Number(rows[0].value)
}

/** The one settings row. A new deployment gets it with the dossier's defaults, so nothing depends on setup having run. */
export async function getSettings(db: Db): Promise<StoreSettings> {
  return (await db.storeSettings.findUnique({ where: { id: 1 } })) ?? db.storeSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} })
}

export type Actor = { session: Session; userId: string }

/** A signed-in, active staff member holding at least one of the flags. */
export function requireStaff(session: Session | undefined, ...anyOf: RoleFlag[]): Actor {
  if (!session || session.data.isActive === false) throw new CommandError('Sign in first.')
  if (!has(session, 'canAccessDashboard')) throw new CommandError('Your role does not allow this.')
  if (anyOf.length && !anyOf.some((flag) => has(session, flag))) throw new CommandError('Your role does not allow this.')
  return { session, userId: session.itemId }
}

export const isManager = (session: Session | undefined) => has(session, 'canApproveMoney')

/** The location a staff command acts at: the one named, else the user's default, else the only one. */
export async function resolveLocation(db: Db, session: Session | undefined, locationId?: string | null): Promise<Location> {
  const allowed = session && !has(session, 'canManageSettings') ? (session.data.locations ?? []).map((l) => l.id) : []
  const id = locationId || session?.data.defaultLocation?.id || (allowed.length === 1 ? allowed[0] : null)
  if (id) {
    const found = await db.location.findUnique({ where: { id } })
    if (!found || !found.isActive) throw new CommandError('That location is not available.')
    if (allowed.length && !allowed.includes(found.id)) throw new CommandError('You do not work at that location.')
    return found
  }
  const active = await db.location.findMany({ where: { isActive: true, ...(allowed.length ? { id: { in: allowed } } : {}) }, orderBy: { createdAt: 'asc' }, take: 2 })
  if (!active.length) throw new CommandError('Add a location in Setup first.')
  if (active.length > 1) throw new CommandError('Choose a location.')
  return active[0]
}

/** Refuses when a location-limited staff member acts on an order that is somewhere else. */
export function assertAtLocation(session: Session | undefined, ...locationIds: Array<string | null | undefined>) {
  if (!session || has(session, 'canManageSettings')) return
  const allowed = (session.data.locations ?? []).map((l) => l.id)
  if (allowed.length && !locationIds.some((id) => id && allowed.includes(id))) throw new CommandError('That order is at another location.')
}

export const newToken = () => randomBytes(24).toString('base64url')
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

export function money(amount: number, currency = 'USD', locale = 'en-US') {
  try { return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount / 100) } catch { return `${(amount / 100).toFixed(2)} ${currency}` }
}

export function cleanText(value: unknown, max: number) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

export function cleanEmail(value: unknown) {
  const email = cleanText(value, 200).toLowerCase()
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new CommandError('Enter a valid email.')
  return email
}

export function wholeAmount(value: unknown, label: string, opts: { min?: number; max?: number } = {}) {
  const n = Number(value)
  const min = opts.min ?? 0
  if (!Number.isSafeInteger(n) || n < min || n > (opts.max ?? 100_000_000)) throw new CommandError(`${label} is not a valid amount.`)
  return n
}

export function wholeNumber(value: unknown, label: string, min = 0, max = 100_000) {
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new CommandError(`${label} must be a whole number from ${min} to ${max}.`)
  return n
}

export function requireKey(value: unknown) {
  const key = cleanText(value, 120)
  if (key.length < 8) throw new CommandError('This request is missing its idempotency key.')
  return key
}

export function idList(value: unknown, label = 'Choose at least one order.', max = 100): string[] {
  const ids = [...new Set((Array.isArray(value) ? value : [value]).map((v) => cleanText(v, 64)).filter(Boolean))]
  if (!ids.length) throw new CommandError(label)
  if (ids.length > max) throw new CommandError(`Choose at most ${max} at a time.`)
  return ids
}

export const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/
export function dayKey(value: unknown, label = 'Choose a date.') {
  const key = cleanText(value, 10)
  if (!DAY_KEY.test(key) || Number.isNaN(new Date(`${key}T12:00:00Z`).getTime())) throw new CommandError(label)
  return key
}
export const dayToDate = (key: string) => new Date(`${key}T00:00:00.000Z`)
export const dateToDay = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString().slice(0, 10) : null)
export function addDays(key: string, days: number) {
  const d = new Date(`${key}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
export const weekdayOf = (key: string) => new Date(`${key}T12:00:00Z`).getUTCDay()
export const minutesOf = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m }

/** Today's business date in the store's timezone. */
export const businessDay = (settings: { timezone: string }, at: Date = new Date()) => businessDateKey(at, settings.timezone)

/** Dates on which a location does no work. */
export async function closedDays(db: Db, locationId: string | null, from: string, to: string): Promise<Set<string>> {
  const rows = await db.closedDate.findMany({ where: { date: { gte: dayToDate(from), lte: dayToDate(to) }, OR: [{ locationId: null }, ...(locationId ? [{ locationId }] : [])] }, select: { date: true }, take: 400 })
  return new Set(rows.map((r) => dateToDay(r.date)!))
}

/**
 * The promised (ready-by) time for work taken in now (dossier 5.3 Turnaround).
 * Standard: after the cutoff the clock starts tomorrow; then count working days,
 * skipping the store's off weekdays and closed dates, plus any plant push-out.
 * Express: the express hours from now, moved to the next working day if needed.
 */
export async function promisedTime(db: Db, settings: StoreSettings, locationId: string | null, opts: { express?: boolean; extraDays?: number; now?: Date } = {}): Promise<Date> {
  const now = opts.now ?? new Date()
  const tz = settings.timezone
  const skip = new Set((Array.isArray(settings.turnaroundSkipWeekdays) ? settings.turnaroundSkipWeekdays : []).map(Number))
  const today = businessDateKey(now, tz)
  const closed = await closedDays(db, locationId, today, addDays(today, 120))
  const working = (day: string) => (skip.size >= 7 || !skip.has(weekdayOf(day))) && !closed.has(day)
  const nextWorking = (day: string) => { let d = day; for (let i = 0; i < 120 && !working(d); i++) d = addDays(d, 1); return d }
  if (opts.express) {
    const due = new Date(now.getTime() + settings.expressTurnaroundHours * 3_600_000)
    const day = businessDateKey(due, tz)
    const open = nextWorking(day)
    return open === day ? due : businessWallTime(open, 12 * 60, tz)
  }
  let day = today
  if (businessMinute(now, tz) > minutesOf(settings.cutoffTime) || !working(day)) day = nextWorking(addDays(day, 1))
  let left = Math.max(0, settings.standardTurnaroundDays + settings.capacityExtraDays + (opts.extraDays ?? 0))
  while (left > 0) { day = nextWorking(addDays(day, 1)); left-- }
  return businessWallTime(day, 17 * 60, tz)
}

/**
 * Idempotent command wrapper for effects that have no natural unique row.
 * The first caller inserts the key inside its own transaction; a replay finds
 * it (after waiting on the same lock) and gets the stored result back.
 */
export async function once<T>(tx: Tx, scope: string, key: string, work: () => Promise<T>): Promise<T> {
  const id = `${scope}:${key}`
  await locks.key(tx, id)
  const found = await tx.idempotencyKey.findUnique({ where: { key: id } })
  if (found) return found.result as T
  const result = await work()
  await tx.idempotencyKey.create({ data: { key: id, scope, status: 'done', result: (result ?? null) as Json } })
  return result
}

type EventInput = { orderId: string; kind: string; from?: string | null; to?: string | null; summary: string; data?: Record<string, unknown>; actorId?: string | null; actorKind?: 'staff' | 'customer' | 'driver' | 'system' }

/** One row on the order timeline. */
export function orderEvent(tx: Tx, e: EventInput) {
  return tx.orderEvent.create({ data: { orderId: e.orderId, kind: e.kind, fromStatus: e.from ?? '', toStatus: e.to ?? '', summary: e.summary.slice(0, 300), data: (e.data ?? {}) as Json, actorId: e.actorId ?? null, actorKind: e.actorKind ?? (e.actorId ? 'staff' : 'system') } })
}

/** Moves an order's status and writes the one event row for it. */
export async function moveOrder(tx: Tx, order: { id: string; status: string }, to: string, e: Omit<EventInput, 'orderId' | 'kind' | 'from' | 'to'>, data: Prisma.OrderUncheckedUpdateInput = {}) {
  await tx.order.update({ where: { id: order.id }, data: { ...data, status: to } })
  await orderEvent(tx, { ...e, orderId: order.id, kind: 'status', from: order.status, to })
}

export function audit(tx: Db, input: { actorId?: string | null; action: string; subjectKind: string; subjectId: string; before?: unknown; after?: unknown }) {
  return tx.auditEvent.create({ data: { actorId: input.actorId ?? null, action: input.action, subjectKind: input.subjectKind, subjectId: input.subjectId, before: (input.before ?? null) as Json, after: (input.after ?? null) as Json } })
}

/** Half-up rounding of a ratio of integers. */
export const roundDiv = (numerator: number, denominator: number) => Math.floor((2 * numerator + denominator) / (2 * denominator))

/**
 * The business date money is booked on at a location: today, or the next day
 * once today has been closed there (a closed day never changes; dossier 4.5).
 * Takes the day's lock, which `closeDay` also takes, so a payment is either
 * counted in the close or lands on the next day, never in between.
 */
export async function moneyDate(tx: Tx, settings: { timezone: string }, locationId: string | null | undefined, at: Date = new Date()) {
  let day = businessDay(settings, at)
  if (!locationId) return dayToDate(day)
  for (let i = 0; i < 30; i++) {
    await locks.day(tx, locationId, day)
    const closed = await tx.dayClose.findUnique({ where: { locationId_businessDate: { locationId, businessDate: dayToDate(day) } }, select: { status: true } })
    if (closed?.status !== 'closed') break
    day = addDays(day, 1)
  }
  return dayToDate(day)
}

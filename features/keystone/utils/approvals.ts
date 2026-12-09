import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { PrismaClient } from '@prisma/client'

import type { Session } from '../access'
import { CommandError, cleanText, guarded, isManager, newToken, requireStaff, sha256, type Tx } from './business'

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>

/** The money actions a manager can approve for someone else (dossier section 3, "Manager"). */
export const APPROVAL_ACTIONS = ['price_override', 'release_unpaid', 'release_short', 'refund', 'credit_adjust', 'reopen_order', 'reassign_customer', 'drawer_payout', 'reopen_day', 'void_invoice', 'dispose_unclaimed'] as const
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number]

const TOKEN_MINUTES = 5
const MAX_WRONG_PINS = 5

async function hashPin(pin: string) {
  const salt = randomBytes(16)
  return `s1$${salt.toString('base64')}$${(await scrypt(pin, salt, 32)).toString('base64')}`
}

async function pinMatches(pin: string, stored: string) {
  const [version, salt, hash] = stored.split('$')
  if (version !== 's1' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64')
  const given = await scrypt(pin, Buffer.from(salt, 'base64'), expected.length)
  return timingSafeEqual(given, expected)
}

const validPin = (value: unknown) => {
  const pin = cleanText(value, 12)
  if (!/^\d{4,8}$/.test(pin)) throw new CommandError('A PIN is 4 to 8 digits.')
  return pin
}

const managersWithPin = (db: PrismaClient | Tx) => db.user.findMany({ where: { isActive: true, pin: { not: '' }, role: { canApproveMoney: true } }, select: { id: true, name: true, pin: true }, take: 200 })

/** Sets a PIN. Two managers may not share one: the PIN alone says who approved. */
async function storePin(prisma: PrismaClient, userId: string, pin: string) {
  const db = guarded(prisma)
  for (const other of await managersWithPin(db)) {
    if (other.id !== userId && (await pinMatches(pin, other.pin))) throw new CommandError('Choose a different PIN.')
  }
  await db.user.update({ where: { id: userId }, data: { pin: await hashPin(pin) } })
}

export async function setMyPin(prisma: PrismaClient, session: Session | undefined, input: { pin: string }) {
  const actor = requireStaff(session)
  await storePin(prisma, actor.userId, validPin(input.pin))
  return { saved: true }
}

export async function setStaffPin(prisma: PrismaClient, session: Session | undefined, input: { userId: string; pin?: string | null }) {
  requireStaff(session, 'canManageUsers', 'canManagePeople')
  const db = guarded(prisma)
  const user = await db.user.findUnique({ where: { id: cleanText(input.userId, 64) }, select: { id: true } })
  if (!user) throw new CommandError('That person was not found.')
  if (!input.pin) { await db.user.update({ where: { id: user.id }, data: { pin: '' } }); return { saved: true, cleared: true } }
  await storePin(prisma, user.id, validPin(input.pin))
  return { saved: true, cleared: false }
}

/**
 * A manager types their PIN on the station of the person asking. The answer is
 * a short-lived, single-use token bound to the action (and the subject when
 * given) that the next command consumes. Wrong PINs are counted per station user.
 */
export async function approveWithPin(prisma: PrismaClient, session: Session | undefined, input: { pin: string; action: string; subjectId?: string | null; amount?: number | null; reason?: string | null }) {
  const actor = requireStaff(session)
  const action = cleanText(input.action, 40) as ApprovalAction
  if (!APPROVAL_ACTIONS.includes(action)) throw new CommandError('That action cannot be approved with a PIN.')
  const db = guarded(prisma)
  const since = new Date(Date.now() - 10 * 60_000)
  const wrong = await db.auditEvent.count({ where: { actorId: actor.userId, action: 'pin_rejected', at: { gt: since } } })
  if (wrong >= MAX_WRONG_PINS) throw new CommandError('Too many wrong PINs. Wait ten minutes and try again.')
  const pin = cleanText(input.pin, 12)
  let manager: { id: string; name: string } | null = null
  for (const candidate of await managersWithPin(db)) {
    if (await pinMatches(pin, candidate.pin)) { manager = candidate; break }
  }
  if (!manager) {
    await db.auditEvent.create({ data: { actorId: actor.userId, action: 'pin_rejected', subjectKind: 'approval', subjectId: action } })
    throw new CommandError('That PIN is not a manager PIN.')
  }
  const token = newToken()
  const approval = await db.managerApproval.create({ data: {
    action, subjectKind: '', subjectId: cleanText(input.subjectId, 64), requestedById: actor.userId, approvedById: manager.id, reason: cleanText(input.reason, 500),
    amount: input.amount == null ? null : Math.floor(Number(input.amount)) || 0, status: 'approved', tokenHash: sha256(token), expiresAt: new Date(Date.now() + TOKEN_MINUTES * 60_000),
  } })
  return { approvalToken: token, approvalId: approval.id, approvedBy: manager.name, expiresInSeconds: TOKEN_MINUTES * 60 }
}

export type ApprovalUse = { action: ApprovalAction; subjectKind: string; subjectId: string; amount?: number; reason?: string }

/**
 * Inside a command's transaction: a manager's own session is its own approval
 * (still written as a row); anyone else must hand over a live token for this
 * action. Returns the approving user's id.
 */
export async function requireApproval(tx: Tx, session: Session, token: string | null | undefined, use: ApprovalUse): Promise<string> {
  if (isManager(session)) {
    await tx.managerApproval.create({ data: { action: use.action, subjectKind: use.subjectKind, subjectId: use.subjectId, requestedById: session.itemId, approvedById: session.itemId, reason: use.reason ?? '', amount: use.amount ?? null, status: 'consumed', consumedAt: new Date() } })
    return session.itemId
  }
  const given = cleanText(token, 200)
  if (!given) throw new ApprovalRequired(use.action)
  const claimed = await tx.managerApproval.updateMany({
    where: { tokenHash: sha256(given), action: use.action, status: 'approved', expiresAt: { gt: new Date() }, requestedById: session.itemId, OR: [{ subjectId: '' }, { subjectId: use.subjectId }] },
    data: { status: 'consumed', consumedAt: new Date(), subjectKind: use.subjectKind, subjectId: use.subjectId, ...(use.amount == null ? {} : { amount: use.amount }), ...(use.reason ? { reason: use.reason } : {}) },
  })
  if (!claimed.count) throw new CommandError('That approval has expired or was already used. Ask the manager to enter the PIN again.')
  const row = await tx.managerApproval.findUniqueOrThrow({ where: { tokenHash: sha256(given) }, select: { approvedById: true } })
  return row.approvedById ?? session.itemId
}

/** Refusal that tells the screen to show the manager PIN pad for this action. */
export class ApprovalRequired extends CommandError {
  constructor(public action: ApprovalAction) { super(`A manager must approve this (${LABELS[action]}). Ask a manager to enter their PIN.`) }
}

const LABELS: Record<ApprovalAction, string> = {
  price_override: 'price change or discount', release_unpaid: 'release without payment', release_short: 'release with a piece outstanding', refund: 'refund', credit_adjust: 'credit adjustment',
  reopen_order: 'reopen order', reassign_customer: 'change of customer', drawer_payout: 'drawer payout', reopen_day: 'reopen day', void_invoice: 'void invoice', dispose_unclaimed: 'disposal',
}

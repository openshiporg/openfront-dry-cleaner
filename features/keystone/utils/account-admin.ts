import type { Prisma, PrismaClient } from '@prisma/client'

import type { Session } from '../access'
import { normalisePhone } from '../models/people'
import { CommandError, audit, cleanEmail, cleanText, guarded, locks, newToken, requireStaff, transaction, wholeAmount, wholeNumber } from './business'
import { findByContact } from './customers'

/**
 * Business accounts from the dashboard (P16): the list, the terms, and the
 * people who act for an account. A contact may be given a login; that login
 * is a customer login linked to the account, so the account page (`myAccount`)
 * shows it that one account and nothing else.
 */

const KINDS = ['hotel', 'restaurant', 'office', 'drop_store', 'other']
const CYCLES = ['per_order', 'weekly', 'biweekly', 'monthly']
const BASES = ['ready', 'created', 'completed']
const STATUSES = ['active', 'on_hold', 'closed']

const ACCOUNT_CARD = {
  id: true, name: true, accountNumber: true, kind: true, billingEmail: true, billingAddress1: true, billingAddress2: true, billingCity: true, billingRegion: true, billingPostalCode: true,
  priceListId: true, discountBps: true, taxExempt: true, taxExemptNote: true, billingCycle: true, termsDays: true, invoiceDateBasis: true, creditLimitAmount: true, autoChargeCard: true,
  requireReference: true, referenceLabel: true, status: true, balanceAmount: true, notes: true, _count: { select: { contacts: true, customers: true } },
} satisfies Prisma.BusinessAccountSelect

/** The accounts, for the accounts screen and pickers. */
export async function listBusinessAccounts(prisma: PrismaClient, session: Session | undefined, input: { query?: string | null; status?: string | null; take?: number | null } = {}) {
  requireStaff(session, 'canManageAccounts', 'canTakePayments', 'canManageOrders')
  const q = cleanText(input.query, 80)
  const status = cleanText(input.status, 20)
  const rows = await guarded(prisma).businessAccount.findMany({
    where: { ...(status && STATUSES.includes(status) ? { status } : {}), ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { accountNumber: { contains: q, mode: 'insensitive' } }, { billingEmail: { contains: q, mode: 'insensitive' } }] } : {}) },
    select: ACCOUNT_CARD, orderBy: { name: 'asc' }, take: Math.min(Math.max(Number(input.take) || 100, 1), 300),
  })
  return { accounts: rows.map(({ _count, ...a }) => ({ accountId: a.id, ...a, contactCount: _count.contacts, customerCount: _count.customers })) }
}

export type SaveAccountInput = {
  id?: string | null; name?: string | null; kind?: string | null; billingEmail?: string | null; billingAddress1?: string | null; billingAddress2?: string | null; billingCity?: string | null
  billingRegion?: string | null; billingPostalCode?: string | null; priceListId?: string | null; discountBps?: number | null; taxExempt?: boolean | null; taxExemptNote?: string | null
  billingCycle?: string | null; termsDays?: number | null; invoiceDateBasis?: string | null; creditLimitAmount?: number | null; autoChargeCard?: boolean | null
  requireReference?: boolean | null; referenceLabel?: string | null; status?: string | null; notes?: string | null
}

const pick = (value: string | null | undefined, allowed: string[], label: string) => {
  if (value == null) return undefined
  const v = cleanText(value, 30)
  if (!allowed.includes(v)) throw new CommandError(`Choose a valid ${label}.`)
  return v
}

/** Creates an account (no id) or edits the terms of one. Only what is sent changes. */
export async function saveBusinessAccount(prisma: PrismaClient, session: Session | undefined, input: SaveAccountInput) {
  const actor = requireStaff(session, 'canManageAccounts')
  const id = cleanText(input.id, 64) || null
  const data: Prisma.BusinessAccountUncheckedUpdateInput = {}
  if (input.name != null) { data.name = cleanText(input.name, 120); if (!data.name) throw new CommandError('Enter the name of the account.') }
  const kind = pick(input.kind, KINDS, 'kind of account'); if (kind) data.kind = kind
  if (input.billingEmail != null) data.billingEmail = cleanEmail(input.billingEmail)
  for (const k of ['billingAddress1', 'billingAddress2', 'billingCity', 'billingRegion', 'billingPostalCode'] as const) if (input[k] != null) data[k] = cleanText(input[k], 200)
  if (input.priceListId !== undefined) data.priceListId = cleanText(input.priceListId, 64) || null
  if (input.discountBps != null) data.discountBps = wholeNumber(input.discountBps, 'The discount', 0, 10_000)
  if (input.taxExempt != null) data.taxExempt = Boolean(input.taxExempt)
  if (input.taxExemptNote != null) data.taxExemptNote = cleanText(input.taxExemptNote, 300)
  const cycle = pick(input.billingCycle, CYCLES, 'billing cycle'); if (cycle) data.billingCycle = cycle
  if (input.termsDays != null) data.termsDays = wholeNumber(input.termsDays, 'The payment terms', 0, 365)
  const basis = pick(input.invoiceDateBasis, BASES, 'invoice date'); if (basis) data.invoiceDateBasis = basis
  if (input.creditLimitAmount != null) data.creditLimitAmount = wholeAmount(input.creditLimitAmount, 'The credit limit', { min: 0, max: 1_000_000_000 })
  if (input.autoChargeCard != null) data.autoChargeCard = Boolean(input.autoChargeCard)
  if (input.requireReference != null) data.requireReference = Boolean(input.requireReference)
  if (input.referenceLabel != null) data.referenceLabel = cleanText(input.referenceLabel, 40) || 'Room'
  const status = pick(input.status, STATUSES, 'status'); if (status) data.status = status
  if (input.notes != null) data.notes = cleanText(input.notes, 4000)
  return transaction(prisma, async (tx) => {
    if (!id) {
      if (!data.name) throw new CommandError('Enter the name of the account.')
      const { nextNumber } = await import('./business')
      const created = await tx.businessAccount.create({ data: { ...(data as Prisma.BusinessAccountUncheckedCreateInput), name: data.name as string, accountNumber: `A${await nextNumber(tx, 'account', 1001)}` } })
      await audit(tx, { actorId: actor.userId, action: 'account_created', subjectKind: 'BusinessAccount', subjectId: created.id, after: { name: created.name } })
      return { accountId: created.id, accountNumber: created.accountNumber, created: true }
    }
    await locks.account(tx, id)
    const before = await tx.businessAccount.findUnique({ where: { id } })
    if (!before) throw new CommandError('That account was not found.')
    if (data.priceListId && !(await tx.priceList.count({ where: { id: data.priceListId as string } }))) throw new CommandError('That price list was not found.')
    const after = await tx.businessAccount.update({ where: { id }, data })
    await audit(tx, { actorId: actor.userId, action: 'account_terms', subjectKind: 'BusinessAccount', subjectId: id,
      before: { termsDays: before.termsDays, billingCycle: before.billingCycle, creditLimitAmount: before.creditLimitAmount, discountBps: before.discountBps, status: before.status, taxExempt: before.taxExempt },
      after: { termsDays: after.termsDays, billingCycle: after.billingCycle, creditLimitAmount: after.creditLimitAmount, discountBps: after.discountBps, status: after.status, taxExempt: after.taxExempt } })
    return { accountId: id, accountNumber: after.accountNumber, created: false }
  })
}

export type SaveContactInput = {
  id?: string | null; accountId?: string | null; name?: string | null; email?: string | null; phone?: string | null
  canPlaceOrders?: boolean | null; canViewInvoices?: boolean | null; canPay?: boolean | null
  /** Gives the contact a login with this first password (the contact changes it after signing in). `false` takes the login away. */
  login?: { password: string } | false | null
}
export type CreateLogin = (data: { name: string; email: string; password: string }) => Promise<{ id: string }>

/**
 * Adds or edits a person who acts for an account. With `login`, the contact also gets a customer login linked to
 * the account: the login sees only that account (`myAccount`). Whether it may place orders, read invoices or pay
 * is the three flags on the contact. Taking the login away stops it at once (the account page needs the contact row's account).
 */
export async function saveAccountContact(prisma: PrismaClient, session: Session | undefined, input: SaveContactInput, createLogin?: CreateLogin, loginExists?: (email: string) => Promise<boolean>) {
  const actor = requireStaff(session, 'canManageAccounts')
  const db = guarded(prisma)
  const id = cleanText(input.id, 64) || null
  const existing = id ? await db.accountContact.findUnique({ where: { id } }) : null
  if (id && !existing) throw new CommandError('That contact was not found.')
  const accountId = existing?.accountId ?? cleanText(input.accountId, 64)
  const account = accountId ? await db.businessAccount.findUnique({ where: { id: accountId }, select: { id: true, name: true } }) : null
  if (!account) throw new CommandError('Choose the account.')
  const name = input.name == null ? existing?.name ?? '' : cleanText(input.name, 120)
  const email = input.email == null ? existing?.email ?? '' : cleanEmail(input.email)
  const phone = input.phone == null ? existing?.phone ?? '' : normalisePhone(input.phone)
  if (!name) throw new CommandError('Enter the contact\'s name.')
  if (!email && !phone) throw new CommandError('Enter an email or a mobile number.')
  const wantsLogin = input.login && typeof input.login === 'object'
  if (wantsLogin) {
    if (existing?.userId) throw new CommandError('This contact already has a login.')
    if (!email) throw new CommandError('A login needs the contact\'s email: it is the sign-in.')
    if (!createLogin || !loginExists) throw new CommandError('A login cannot be made here.')
    const password = String(input.login && typeof input.login === 'object' ? input.login.password ?? '' : '')
    if (password.length < 8 || password.length > 200) throw new CommandError('Choose a first password of at least 8 characters.')
    if (await loginExists(email)) throw new CommandError('That email already has a login.')
  }
  const flags = {
    ...(input.canPlaceOrders != null ? { canPlaceOrders: Boolean(input.canPlaceOrders) } : {}),
    ...(input.canViewInvoices != null ? { canViewInvoices: Boolean(input.canViewInvoices) } : {}),
    ...(input.canPay != null ? { canPay: Boolean(input.canPay) } : {}),
  }
  // The login is made first (through Keystone, so the password is hashed); the contact and the customer profile follow in one transaction.
  const userId = wantsLogin ? (await createLogin!({ name, email, password: String((input.login as { password: string }).password) })).id : null
  try {
    return await transaction(prisma, async (tx) => {
      await locks.account(tx, account.id)
      let customerId: string | null = null
      if (userId) {
        const found = await findByContact(tx, phone, phone ? '' : email)
        const byEmail = found ?? (email ? await tx.customer.findFirst({ where: { email, mergedIntoId: null }, select: { id: true, firstName: true, lastName: true } }) : null)
        if (byEmail) {
          const c = await tx.customer.findUniqueOrThrow({ where: { id: byEmail.id }, select: { userId: true, businessAccountId: true } })
          if (c.userId) throw new CommandError('That person already has a customer login. Use their own sign-in.')
          if (c.businessAccountId && c.businessAccountId !== account.id) throw new CommandError('That person is a customer of another account.')
          await tx.customer.update({ where: { id: byEmail.id }, data: { userId, businessAccountId: account.id } })
          customerId = byEmail.id
        } else {
          const [first, ...rest] = name.split(' ')
          customerId = (await tx.customer.create({ data: { firstName: first, lastName: rest.join(' '), phone, phoneLast4: phone.replace(/\D/g, '').slice(-4), email, userId, businessAccountId: account.id, publicToken: newToken() }, select: { id: true } })).id
        }
      }
      if (input.login === false && existing?.userId) {
        await tx.customer.updateMany({ where: { userId: existing.userId }, data: { userId: null } })
      }
      const data = { name, email, phone, ...flags, ...(userId ? { userId } : input.login === false ? { userId: null } : {}) }
      const row = existing
        ? await tx.accountContact.update({ where: { id: existing.id }, data })
        : await tx.accountContact.create({ data: { ...data, accountId: account.id, publicToken: newToken() } })
      await audit(tx, { actorId: actor.userId, action: existing ? 'account_contact_saved' : 'account_contact_added', subjectKind: 'AccountContact', subjectId: row.id, after: { accountId: account.id, canPlaceOrders: row.canPlaceOrders, canViewInvoices: row.canViewInvoices, canPay: row.canPay, login: Boolean(row.userId) } })
      return { contactId: row.id, accountId: account.id, hasLogin: Boolean(row.userId), customerId, created: !existing, canPlaceOrders: row.canPlaceOrders, canViewInvoices: row.canViewInvoices, canPay: row.canPay }
    })
  } catch (error) {
    // The contact was not saved, so the login made for it must not be left behind.
    if (userId) await db.user.update({ where: { id: userId }, data: { isActive: false } }).catch(() => null)
    throw error
  }
}

/** Takes a contact off an account. A login it had is unlinked from the account's customer profile; the sign-in itself stays. */
export async function removeAccountContact(prisma: PrismaClient, session: Session | undefined, input: { contactId: string }) {
  const actor = requireStaff(session, 'canManageAccounts')
  const id = cleanText(input.contactId, 64)
  return transaction(prisma, async (tx) => {
    const contact = await tx.accountContact.findUnique({ where: { id } })
    if (!contact) throw new CommandError('That contact was not found.')
    if (contact.userId) await tx.customer.updateMany({ where: { userId: contact.userId, businessAccountId: contact.accountId }, data: { businessAccountId: null } })
    await tx.accountContact.delete({ where: { id } })
    await audit(tx, { actorId: actor.userId, action: 'account_contact_removed', subjectKind: 'AccountContact', subjectId: id, before: { accountId: contact.accountId, login: Boolean(contact.userId) } })
    return { contactId: id, removed: true }
  })
}

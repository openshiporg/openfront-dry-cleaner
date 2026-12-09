/**
 * Fixtures for the dossier 5.10 tests. Every test runs the product's own
 * commands against a real Postgres whose name ends in `_test` (`npm test`
 * sets it). One business per deployment (D1), so each test file starts from
 * an empty database and runs first-run setup like an owner would.
 */
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'

import { keystoneContext } from '../../features/keystone/context'
import { COUNTER_ROLE, MANAGER_ROLE, OWNER_ROLE, type Session } from '../../features/keystone/access'
import { ensureBasics, runOnboarding, type OnboardingInput } from '../../features/keystone/utils/setup'
import { setStaffPin } from '../../features/keystone/utils/approvals'
import { saveCustomer } from '../../features/keystone/utils/customers'
import { guarded, transaction } from '../../features/keystone/utils/business'

// Keystone's client hands a failed statement back as a value; the guard turns it into a thrown error, so a test can never pass over one.
export const prisma = guarded(keystoneContext.prisma as PrismaClient)
export const uid = () => randomUUID().slice(0, 8)
export const key = () => randomUUID()

export function assertTestDatabase() {
  const name = (process.env.DATABASE_URL || '').split('/').pop()?.split('?')[0]
  if (!name || !name.endsWith('_test')) throw new Error('Tests run only against a database whose name ends in _test (npm test sets it).')
}

/** Empties every table of the test database. Refuses any database not named `*_test`. */
export async function emptyDatabase() {
  assertTestDatabase()
  // The first statement opens the connection to a server a network hop away; give that three tries.
  for (let attempt = 1; ; attempt++) {
    try {
      const tables = await prisma.$queryRawUnsafe<Array<{ tablename: string }>>(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`)
      if (!Array.isArray(tables) || !tables.length) throw new Error('The test database has no tables: run the migrations first.')
      await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`)
      return
    } catch (error) {
      if (attempt === 3) throw error
      await new Promise((r) => setTimeout(r, 3000))
    }
  }
}

type RoleDef = typeof OWNER_ROLE
export function sessionOf(user: { id: string; name: string; email: string }, role: RoleDef, locationIds: string[] = []): Session {
  const { name: _n, ...flags } = role as RoleDef & { name: string }
  return { itemId: user.id, listKey: 'User', data: { name: user.name, email: user.email, isActive: true, role: flags as never, locations: locationIds.map((id) => ({ id })), defaultLocation: locationIds[0] ? { id: locationIds[0] } : null } }
}

export async function makeStaff(role: RoleDef, locationIds: string[] = []) {
  const id = uid()
  const row = await prisma.role.findFirst({ where: { name: role.name } })
  if (!row) throw new Error(`No role ${role.name}`)
  const user = await prisma.user.create({ data: { name: `${role.name} ${id}`, email: `${role.name.toLowerCase()}-${id}@tests.invalid`, password: 'x'.repeat(60), roleId: row.id, locations: { connect: locationIds.map((l) => ({ id: l })) }, defaultLocationId: locationIds[0] ?? null } })
  return { user, session: sessionOf(user, role, locationIds) }
}

export const BASE_SETUP: OnboardingInput = {
  business: { name: 'Harbor Cleaners', phone: '212-555-0142', email: 'hello@harborcleaners.invalid', timezone: 'America/New_York', currencyCode: 'USD', countryCode: 'US' },
  location: { name: 'Main Street', code: 'MS', address1: '12 Main Street', city: 'New York', region: 'NY', postalCode: '10001' },
  tax: { rateBps: 800, name: 'Sales tax' },
  turnaround: { standardDays: 3, cutoffTime: '10:00', closedWeekdays: [0] },
}

/** An empty database, then the owner's first-run setup. Returns the people a test needs. */
export async function makeStore(patch: Partial<OnboardingInput> = {}, settings: Record<string, unknown> = {}) {
  await emptyDatabase()
  await transaction(prisma, (tx) => ensureBasics(tx))
  const owner = await makeStaff(OWNER_ROLE)
  const done = await runOnboarding(prisma, owner.session, { ...BASE_SETUP, ...patch })
  if (Object.keys(settings).length) await prisma.storeSettings.update({ where: { id: 1 }, data: settings })
  const manager = await makeStaff(MANAGER_ROLE)
  const counter = await makeStaff(COUNTER_ROLE)
  await setStaffPin(prisma, owner.session, { userId: manager.user.id, pin: '4821' })
  const products = await prisma.product.findMany({ include: { section: true } })
  const product = (name: string) => { const p = products.find((x) => x.name === name); if (!p) throw new Error(`No product ${name}`); return p }
  return { owner, manager, counter, locationId: done.locationId, priceListId: done.priceListId!, product }
}
export type Store = Awaited<ReturnType<typeof makeStore>>

export async function makeCustomer(store: Store, patch: Record<string, unknown> = {}) {
  const id = uid()
  const digits = String(parseInt(id, 16) % 10_000_000).padStart(7, '0')
  const saved = await saveCustomer(prisma, store.counter.session, { firstName: 'Dana', lastName: `Reyes ${id}`, phone: `212${digits}`, email: `dana-${id}@tests.invalid`, ...patch })
  return (saved as { customer: { id: string } }).customer
}

export const order = (id: string) => prisma.order.findUniqueOrThrow({ where: { id }, include: { lines: true, garments: true, adjustments: true, events: true, allocations: true } })

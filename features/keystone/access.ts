/** Role flags of dossier 5.2. One person often holds several jobs; the Owner role has every flag. */
export const ROLE_FLAGS = [
  'canSeeOtherPeople',
  'canEditOtherPeople',
  'canManagePeople',
  'canManageRoles',
  'canAccessDashboard',
  'canManageOrders',
  'canTakePayments',
  'canApproveMoney',
  'canWorkPlant',
  'canDrive',
  'canManageDelivery',
  'canManageCatalog',
  'canManageCustomers',
  'canManageAccounts',
  'canManageIssues',
  'canCloseDay',
  'canViewReports',
  'canManageSettings',
  'canManageUsers',
] as const

export type RoleFlag = (typeof ROLE_FLAGS)[number]
export type RoleFlags = { id: string; name: string } & Record<RoleFlag, boolean>

export type Session = {
  itemId: string
  listKey: string
  data: {
    name: string
    email?: string | null
    isActive?: boolean | null
    role: RoleFlags | null
    locations?: Array<{ id: string }> | null
    defaultLocation?: { id: string } | null
  }
}

type AccessArgs = { session?: Session }
type Perm = (args: AccessArgs) => boolean

export function isSignedIn({ session }: AccessArgs) {
  return Boolean(session) && session?.data.isActive !== false
}

/** A switched-off account keeps no permission, whatever its role says. */
export function has(session: Session | undefined, key: RoleFlag) {
  return Boolean(session && session.data.isActive !== false && session.data.role?.[key])
}

const flag = (key: RoleFlag): Perm => ({ session }) => has(session, key)
const any = (...keys: RoleFlag[]): Perm => ({ session }) => keys.some((key) => has(session, key))

/**
 * The Customer role has every flag off, so a customer gets nothing from any
 * generic list query or mutation. Customers act only through the `my*`
 * commands, which resolve the customer from the session.
 */
export const permissions = {
  ...(Object.fromEntries(ROLE_FLAGS.map((key) => [key, flag(key)])) as Record<RoleFlag, Perm>),
  /** Staff accounts and their roles. */
  canManageStaff: any('canManageUsers', 'canManagePeople'),
  /** Money lists: whoever takes payments or reads the numbers. */
  canReadMoney: any('canTakePayments', 'canViewReports'),
  canEditCustomers: any('canManageCustomers', 'canManageOrders'),
  canEditPlant: any('canWorkPlant', 'canManageOrders'),
  canSeeDelivery: any('canManageDelivery', 'canDrive', 'canManageOrders'),
  canSeeAccounts: any('canManageAccounts', 'canTakePayments', 'canViewReports'),
  canSeeIssues: any('canManageIssues', 'canManageOrders', 'canWorkPlant'),
}

export const rules = {
  canReadPeople: ({ session }: AccessArgs) => {
    if (!isSignedIn({ session })) return false
    if (has(session, 'canSeeOtherPeople') || has(session, 'canManageUsers')) return true
    return { id: { equals: session!.itemId } }
  },
  canUpdatePeople: ({ session }: AccessArgs) => {
    if (!isSignedIn({ session })) return false
    if (has(session, 'canEditOtherPeople') || has(session, 'canManageUsers')) return true
    return { id: { equals: session!.itemId } }
  },
}

/** Locations a staff user is limited to. Empty means every location (dossier 5.2). */
export function sessionLocationIds(session: Session | undefined): string[] {
  if (!session || has(session, 'canManageSettings')) return []
  return (session.data.locations ?? []).map((l) => l.id)
}

const role = (name: string, on: RoleFlag[]) =>
  ({ name, ...(Object.fromEntries(ROLE_FLAGS.map((key) => [key, on.includes(key)])) as Record<RoleFlag, boolean>) })

export const OWNER_ROLE = role('Owner', [...ROLE_FLAGS])
export const MANAGER_ROLE = role('Manager', ROLE_FLAGS.filter((key) => key !== 'canManageRoles'))
export const COUNTER_ROLE = role('Counter', ['canAccessDashboard', 'canManageOrders', 'canTakePayments', 'canManageCustomers', 'canWorkPlant'])
export const PLANT_ROLE = role('Plant', ['canAccessDashboard', 'canWorkPlant'])
export const DRIVER_ROLE = role('Driver', ['canAccessDashboard', 'canDrive'])
/** A customer or account contact. No dashboard, no generic CRUD. */
export const CUSTOMER_ROLE = role('Customer', [])

export const SEEDED_ROLES = [OWNER_ROLE, MANAGER_ROLE, COUNTER_ROLE, PLANT_ROLE, DRIVER_ROLE, CUSTOMER_ROLE]

export const ROLE_SESSION_FIELDS = `
      id
      name
${ROLE_FLAGS.map((key) => `      ${key}`).join('\n')}`

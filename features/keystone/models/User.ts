import { list } from '@keystone-6/core'
import { allOperations, denyAll } from '@keystone-6/core/access'
import { checkbox, password, relationship, text } from '@keystone-6/core/fields'

import { CUSTOMER_ROLE, isSignedIn, permissions, rules } from '../access'
import type { Session } from '../access'

const staffOnly = { create: permissions.canManageStaff, update: permissions.canManageStaff }
const commandOnly = { access: { create: () => false, update: () => false }, ui: { itemView: { fieldMode: 'read' as const }, createView: { fieldMode: 'hidden' as const } } }

/**
 * Accounts. The first user is created by `createInitialUser` with the Owner
 * role. Every later sign-up gets the Customer role (no dashboard, no generic
 * CRUD); `role` can never be chosen by the caller.
 */
export const User = list({
  access: {
    operation: {
      ...allOperations(isSignedIn),
      // Customers get accounts through `claimCustomerAccount`; open sign-up is the starter's opt-in.
      create: (args) => process.env.PUBLIC_SIGNUPS_ALLOWED === 'true' || permissions.canManageStaff(args),
      delete: permissions.canManageStaff,
    },
    filter: {
      query: rules.canReadPeople,
      update: rules.canUpdatePeople,
    },
  },
  ui: {
    hideCreate: args => !permissions.canManageStaff(args),
    hideDelete: args => !permissions.canManageStaff(args),
    listView: { initialColumns: ['name', 'email', 'role', 'isActive'] },
    itemView: {
      defaultFieldMode: ({ session, item }) => {
        if (session?.data.role?.canEditOtherPeople || session?.data.role?.canManageUsers) return 'edit'
        if (session?.itemId === item?.id) return 'edit'
        return 'read'
      },
    },
  },
  hooks: {
    resolveInput: async ({ operation, resolvedData, context }) => {
      const session = context.session as Session | undefined
      if (operation !== 'create' || permissions.canManageStaff({ session })) return resolvedData
      // Sudo: a signed-out caller cannot read users or roles, and must not choose a role.
      const sudo = context.sudo()
      // The very first account is the owner (`createInitialUser` checks there is none yet).
      if ((await sudo.db.User.count({})) === 0) return resolvedData
      const found = (await sudo.db.Role.findMany({ where: { name: { equals: CUSTOMER_ROLE.name } }, take: 1 }))[0]
      const role = found ?? (await sudo.db.Role.createOne({ data: { ...CUSTOMER_ROLE } }))
      return { ...resolvedData, role: { connect: { id: role.id } } }
    },
  },
  fields: {
    name: text({ validation: { isRequired: true } }),
    email: text({
      isFilterable: false,
      isOrderable: false,
      isIndexed: 'unique',
      validation: { isRequired: true },
    }),
    password: password({
      access: {
        read: denyAll,
        update: ({ session, item }) => permissions.canManageStaff({ session }) || session?.itemId === item.id,
      },
      validation: { isRequired: true },
    }),
    role: relationship({
      ref: 'Role.assignedTo',
      access: staffOnly,
      ui: { itemView: { fieldMode: args => (permissions.canManageStaff(args) ? 'edit' : 'read') } },
    }),
    phone: text(),
    // A hash of the 4 to 6 digit PIN, set by `setMyPin` / `setStaffPin`. Never readable.
    pin: text({ access: { read: denyAll, create: denyAll, update: denyAll }, ui: { itemView: { fieldMode: 'hidden' }, createView: { fieldMode: 'hidden' }, listView: { fieldMode: 'hidden' } } }),
    locations: relationship({ ref: 'Location.staff', many: true, access: staffOnly, ui: { description: 'Where this person works. Empty = every location.' } }),
    defaultLocation: relationship({ ref: 'Location', access: { create: permissions.canManageStaff, update: ({ session, item }) => permissions.canManageStaff({ session }) || session?.itemId === item.id } }),
    customer: relationship({ ref: 'Customer.user', ...commandOnly }),
    accountContacts: relationship({ ref: 'AccountContact.user', many: true, ...commandOnly }),
    isActive: checkbox({ defaultValue: true, access: staffOnly }),
  },
})

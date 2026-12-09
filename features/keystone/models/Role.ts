import { list } from '@keystone-6/core'
import { allOperations } from '@keystone-6/core/access'
import { checkbox, relationship, text } from '@keystone-6/core/fields'

import { isSignedIn, permissions } from '../access'

const can = (description?: string) => checkbox({ defaultValue: false, ...(description ? { ui: { description } } : {}) })

export const Role = list({
  access: {
    operation: {
      ...allOperations(permissions.canManageRoles),
      // Session data reads the caller's own role with sudo, so a customer needs no read access here.
      query: (args) => isSignedIn(args) && (permissions.canAccessDashboard(args) || permissions.canManageRoles(args)),
    },
  },
  ui: {
    hideCreate: args => !permissions.canManageRoles(args),
    hideDelete: args => !permissions.canManageRoles(args),
    listView: { initialColumns: ['name', 'assignedTo'] },
    itemView: { defaultFieldMode: args => (permissions.canManageRoles(args) ? 'edit' : 'read') },
  },
  fields: {
    name: text({ validation: { isRequired: true } }),
    canSeeOtherPeople: can(),
    canEditOtherPeople: can(),
    canManagePeople: can(),
    canManageRoles: can(),
    canAccessDashboard: can(),
    canManageOrders: can('Take in, amend, detail, mark ready, release.'),
    canTakePayments: can(),
    canApproveMoney: can('Overrides, discounts above the limit, voids, refunds, release unpaid, claim settlement, credit adjustments.'),
    canWorkPlant: can('Scan, assemble, send back, transfers, outsource.'),
    canDrive: can('Driver pages and stop commands.'),
    canManageDelivery: can('Routes, slots, dispatch.'),
    canManageCatalog: can('Products, prices, upcharges, promo codes.'),
    canManageCustomers: can(),
    canManageAccounts: can('Business accounts and invoices.'),
    canManageIssues: can('Claims.'),
    canCloseDay: can(),
    canViewReports: can(),
    canManageSettings: can(),
    canManageUsers: can(),
    assignedTo: relationship({ ref: 'User.role', many: true, ui: { itemView: { fieldMode: 'read' } } }),
  },
})

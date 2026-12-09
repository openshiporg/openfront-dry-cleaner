import { checkbox, integer, relationship, select, text, timestamp } from '@keystone-6/core/fields'

import { permissions, sessionLocationIds } from '../access'
import type { Session } from '../access'

type Perm = (args: { session?: Session }) => boolean

export const no = () => false

/**
 * Field kits are getters because Keystone writes into field config objects:
 * a shared object would leak one field's settings into the next.
 */
export const fieldKit = {
  /** Written only by the named commands; shown read-only in the dashboard. */
  get commandOnly() {
    return {
      access: { create: no, update: no },
      ui: { createView: { fieldMode: 'hidden' as const }, itemView: { fieldMode: 'read' as const } },
    }
  },
  /** Never readable or writable through the generic API. */
  get secret() {
    return {
      access: { read: no, create: no, update: no },
      ui: { itemView: { fieldMode: 'hidden' as const }, createView: { fieldMode: 'hidden' as const }, listView: { fieldMode: 'hidden' as const } },
    }
  },
}

const label = (value: string) => value.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
export const options = (values: readonly string[]) => values.map((value) => ({ label: label(value), value }))

type Extra = Record<string, unknown>

/** Enum as a string column with lower_snake values (dossier 5.1). */
export const choice = (values: readonly string[], defaultValue: string, extra: Extra = {}) =>
  select({ type: 'string', options: options(values), defaultValue, validation: { isRequired: true }, ...extra } as never)

/** Money in integer minor units. */
export const amount = (extra: Extra = {}) => integer({ defaultValue: 0, validation: { isRequired: true }, ...extra } as never)
export const count = (defaultValue = 0, extra: Extra = {}) => integer({ defaultValue, validation: { isRequired: true, min: 0 }, ...extra } as never)
export const flag = (defaultValue = false, extra: Extra = {}) => checkbox({ defaultValue, ...extra } as never)
export const at = (extra: Extra = {}) => timestamp({ defaultValue: { kind: 'now' }, validation: { isRequired: true }, isIndexed: true, ...extra } as never)
export const name = (extra: Extra = {}) => text({ validation: { isRequired: true }, ...extra } as never)
export const longText = (extra: Extra = {}) => text({ ui: { displayMode: 'textarea' }, ...extra } as never)

/** A relationship that must be set: a real NOT NULL foreign key (Barber, Tutor). */
export function requiredRelation(ref: string, extra: Extra = {}) {
  return relationship({
    ref,
    db: { foreignKey: true, extendPrismaSchema: (schema: string) => schema.replaceAll('?', '') },
    ...extra,
  } as never)
}

/** Composite uniques and indexes, appended to the model block. */
export const prismaExtras = (...lines: string[]) => ({
  extendPrismaSchema: (schema: string) => schema.replace(/\n}\s*$/, `\n${lines.map((line) => `  ${line}`).join('\n')}\n}`),
})

const readOnlyUi = { hideCreate: true, hideDelete: true, itemView: { defaultFieldMode: 'read' as const } }

/** Configuration lists: any staff member reads, `perm` writes. */
export function configList(perm: Perm, opts: { delete?: boolean; query?: Perm } = {}) {
  return {
    operation: { query: opts.query ?? permissions.canAccessDashboard, create: perm, update: perm, delete: opts.delete === false ? no : perm },
  }
}

/** State, money and history: read by staff with `perm`; every write is a named command. */
export function commandList(perm: Perm = permissions.canAccessDashboard, filter?: (args: { session?: Session }) => boolean | Record<string, unknown>) {
  return {
    operation: { query: perm, create: no, update: no, delete: no },
    ...(filter ? { filter: { query: filter } } : {}),
  }
}

export const commandUi = (extra: Extra = {}) => ({ ...readOnlyUi, ...extra })

/** Never reachable through GraphQL. */
export const serverOnly = { access: { operation: { query: no, create: no, update: no, delete: no } }, ui: { isHidden: true } }

/**
 * Staff limited to some locations see only rows at those locations. A user
 * with no locations set, or one who manages settings, sees every location.
 */
export function atMyLocations(...fields: string[]) {
  return ({ session }: { session?: Session }) => {
    const ids = sessionLocationIds(session)
    if (!ids.length) return true
    return { OR: fields.map((field) => ({ [field]: { id: { in: ids } } })) }
  }
}

export const userRef = (extra: Extra = {}) => relationship({ ref: 'User', ...extra } as never)

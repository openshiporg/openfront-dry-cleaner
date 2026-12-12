export type Command = { success: boolean; error?: string | null; data: any }

// Operation name -> [kind, variable declarations]. Every operation answers CommandResult.
const operations: Record<string, [string, string]> = {
  deliveryBoard: ['query', 'date: String, routeId: ID'],
  myRun: ['query', 'date: String'],
  recurringSchedules: ['query', 'status: String, take: Int'],
  availableSlots: [
    'query',
    'postalCode: String, routeId: ID, kind: String, fromDate: String, days: Int, orderId: ID',
  ],
  unclaimedAging: ['query', 'locationId: ID, minDays: Int'],
  customerDetail: ['query', 'id: ID!'],
  createPickupForCustomer: ['mutation', 'input: PickupForCustomerInput!'],
  scheduleDelivery: [
    'mutation',
    'orderId: ID!, slotId: ID, date: String, addressId: ID, lockerSiteId: ID',
  ],
  assignStops: ['mutation', 'stopIds: [ID!]!, runId: ID, routeId: ID, date: String, driverId: ID'],
  unassignStops: ['mutation', 'stopIds: [ID!]!'],
  reorderRun: ['mutation', 'runId: ID!, stopIds: [ID!]!'],
  startRun: ['mutation', 'runId: ID!'],
  startStop: ['mutation', 'stopId: ID!, notify: Boolean'],
  completeStop: ['mutation', 'input: CompleteStopInput!'],
  failStop: ['mutation', 'stopId: ID!, reason: String!, note: String'],
  rescheduleStop: ['mutation', 'stopId: ID!, slotId: ID!, date: String!'],
  cancelStop: ['mutation', 'stopId: ID!, reason: String'],
  receiveAtLocation: ['mutation', 'orderIds: [ID!]!, locationId: ID'],
  saveRecurringPickup: ['mutation', 'input: RecurringPickupInput!'],
  sendUnclaimedNotice: ['mutation', 'orderIds: [ID!]!'],
  disposeUnclaimedOrder: [
    'mutation',
    'orderId: ID!, disposition: String!, note: String, approvalToken: String',
  ],
  approveWithPin: [
    'mutation',
    'pin: String!, action: String!, subjectId: ID, amount: Int, reason: String',
  ],
}

export function documentFor(op: string) {
  const spec = operations[op]
  if (!spec) throw new Error('Unknown operation.')
  const fields = spec[1].split(', ').map((a) => a.split(': '))
  const decl = fields.map(([n, t]) => `$${n}: ${t}`).join(', ')
  const args = fields.map(([n]) => `${n}: $${n}`).join(', ')
  return `${spec[0]}(${decl}) { ${op}(${args}) { success error data } }`
}


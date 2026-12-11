export type Command = { success: boolean; error?: string | null; data: any }

const operations: Record<string, [string, string, string]> = {
  setupStatus: ['query', '', ''],
  starterCatalog: ['query', '', ''],
  posCatalog: [
    'query',
    '$priceListId: ID, $customerId: ID',
    'priceListId: $priceListId, customerId: $customerId',
  ],
  findCustomers: ['query', '$query: String', 'query: $query'],
  customerDetail: ['query', '$id: ID!', 'id: $id'],
  priceQuote: ['query', '$input: OrderDraftInput!', 'input: $input'],
  findOrders: [
    'query',
    '$query: String, $tab: String, $locationId: ID, $customerId: ID, $skip: Int',
    'query: $query, tab: $tab, locationId: $locationId, customerId: $customerId, skip: $skip',
  ],
  orderDetail: ['query', '$id: ID, $ticketNumber: String', 'id: $id, ticketNumber: $ticketNumber'],
  readyOrdersForCustomer: ['query', '$customerId: ID!', 'customerId: $customerId'],
  runOnboarding: ['mutation', '$input: OnboardingInput!', 'input: $input'],
  saveCustomer: ['mutation', '$input: CustomerInput!', 'input: $input'],
  mergeCustomers: [
    'mutation',
    '$keepId: ID!, $mergeId: ID!, $approvalToken: String',
    'keepId: $keepId, mergeId: $mergeId, approvalToken: $approvalToken',
  ],
  createCounterOrder: ['mutation', '$input: OrderDraftInput!', 'input: $input'],
  detailOrder: [
    'mutation',
    '$orderId: ID!, $lines: [OrderLineInput!]!, $promisedAt: String, $staffNote: String, $approvalToken: String',
    'orderId: $orderId, lines: $lines, promisedAt: $promisedAt, staffNote: $staffNote, approvalToken: $approvalToken',
  ],
  amendOrder: ['mutation', '$input: AmendOrderInput!', 'input: $input'],
  startProcessing: ['mutation', '$orderIds: [ID!]!', 'orderIds: $orderIds'],
  markReady: [
    'mutation',
    '$orderIds: [ID!]!, $rackLabel: String, $bagsOut: Int, $hangingCount: Int, $confirmedPieceCount: Int, $releaseShort: Boolean, $approvalToken: String',
    'orderIds: $orderIds, rackLabel: $rackLabel, bagsOut: $bagsOut, hangingCount: $hangingCount, confirmedPieceCount: $confirmedPieceCount, releaseShort: $releaseShort, approvalToken: $approvalToken',
  ],
  setRack: [
    'mutation',
    '$orderIds: [ID!]!, $rackLabel: String!',
    'orderIds: $orderIds, rackLabel: $rackLabel',
  ],
  setOrderHold: [
    'mutation',
    '$orderId: ID!, $onHold: Boolean!, $reason: String, $note: String',
    'orderId: $orderId, onHold: $onHold, reason: $reason, note: $note',
  ],
  cancelOrder: [
    'mutation',
    '$orderId: ID!, $reason: String!, $goodsReturned: Boolean',
    'orderId: $orderId, reason: $reason, goodsReturned: $goodsReturned',
  ],
  reopenOrder: [
    'mutation',
    '$orderId: ID!, $reason: String!, $approvalToken: String',
    'orderId: $orderId, reason: $reason, approvalToken: $approvalToken',
  ],
  reassignOrderCustomer: [
    'mutation',
    '$orderId: ID!, $customerId: ID!, $reason: String!, $approvalToken: String',
    'orderId: $orderId, customerId: $customerId, reason: $reason, approvalToken: $approvalToken',
  ],
  recordPayment: [
    'mutation',
    '$orderIds: [ID!]!, $tender: String!, $amount: Int, $tenderedAmount: Int, $reference: String, $idempotencyKey: String!',
    'orderIds: $orderIds, tender: $tender, amount: $amount, tenderedAmount: $tenderedAmount, reference: $reference, idempotencyKey: $idempotencyKey',
  ],
  releaseOrder: [
    'mutation',
    '$orderIds: [ID!]!, $releaseUnpaid: Boolean, $overrideReason: String, $approvalToken: String',
    'orderIds: $orderIds, releaseUnpaid: $releaseUnpaid, overrideReason: $overrideReason, approvalToken: $approvalToken',
  ],
  reprint: ['mutation', '$orderId: ID!, $what: String!', 'orderId: $orderId, what: $what'],
  approveWithPin: [
    'mutation',
    '$pin: String!, $action: String!, $subjectId: ID, $amount: Int, $reason: String',
    'pin: $pin, action: $action, subjectId: $subjectId, amount: $amount, reason: $reason',
  ],
}
const extra: Record<string, [string, string]> = {
  plantBoard: ['query', 'locationId: ID'],
  assemblyBoard: ['query', 'locationId: ID'],
  transferBoard: ['query', 'locationId: ID'],
  outsourceBoard: ['query', 'includeReturned: Boolean'],
  alterationQueue: ['query', 'status: String, mine: Boolean, locationId: ID'],
  scanGarments: ['mutation', 'stage: String!, mode: String, codes: [String!]!, locationId: ID'],
  sendBackGarment: ['mutation', 'code: String!, reason: String!, note: String'],
  assembleGarment: ['mutation', 'code: String!, locationId: ID'],
  emptyAssemblySlot: ['mutation', 'slotId: ID'],
  createTransfer: ['mutation', 'orderIds: [ID!]!, toLocationId: ID!, fromLocationId: ID'],
  departTransfer: ['mutation', 'transferId: ID!, pieceCount: Int, bagCount: Int'],
  receiveTransfer: [
    'mutation',
    'transferId: ID!, pieceCount: Int!, bagCount: Int, orders: [TransferCountInput!], note: String',
  ],
  cancelTransfer: ['mutation', 'transferId: ID!, orderIds: [ID!]'],
  sendOut: [
    'mutation',
    'codes: [String!]!, vendorId: ID!, dueBackAt: String, vendorReference: String, note: String',
  ],
  receiveBack: ['mutation', 'jobId: ID!, codes: [String!], costAmount: Int, note: String'],
  setAlterationTask: ['mutation', 'taskId: ID!, status: String, detail: String, dueAt: String'],
  startCounterCheckout: ['mutation', 'orderIds: [ID!]!'],
  chargeCardOnFile: ['mutation', 'orderIds: [ID!]!, cardId: ID, idempotencyKey: String!'],
  retryCardCharge: ['mutation', 'paymentId: ID!'],
  settlePayment: ['mutation', 'paymentId: ID!'],
  paymentDetail: ['query', 'id: ID!'],
  refundPayment: [
    'mutation',
    'paymentId: ID!, amount: Int!, reason: String!, method: String, orderId: ID, idempotencyKey: String!, approvalToken: String',
  ],
  settleRefund: ['mutation', 'refundId: ID!'],
  removeOrderPhoto: ['mutation', 'photoId: ID!'],
  startCardSetup: ['mutation', 'customerId: ID, returnPath: String'],
  confirmCardSetup: ['mutation', 'setupId: String!, customerId: ID'],
  removeSavedCard: ['mutation', 'cardId: ID!, customerId: ID!'],
  customerCredit: ['query', 'customerId: ID!'],
  sellCredit: [
    'mutation',
    'customerId: ID!, amount: Int!, tender: String!, reference: String, idempotencyKey: String!',
  ],
  adjustCredit: [
    'mutation',
    'customerId: ID!, amount: Int!, kind: String, reason: String!, idempotencyKey: String!, approvalToken: String',
  ],
  dayCloseSummary: ['query', 'locationId: ID, businessDate: String'],
  closeDay: [
    'mutation',
    'locationId: ID, businessDate: String, countedCashAmount: Int!, note: String',
  ],
  reopenDay: ['mutation', 'dayCloseId: ID!, reason: String!, approvalToken: String'],
  recordDrawerPayout: [
    'mutation',
    'locationId: ID, amount: Int!, reason: String!, idempotencyKey: String!, approvalToken: String',
  ],
}
for (const [name, [kind, args]] of Object.entries(extra)) {
  const fields = args
    .split(', ')
    .filter(Boolean)
    .map((a) => a.split(': '))
  operations[name] = [
    kind,
    fields.map(([n, t]) => `$${n}: ${t}`).join(', '),
    fields.map(([n]) => `${n}: $${n}`).join(', '),
  ]
}
export function documentFor(op: string) {
  const spec = operations[op]
  if (!spec) throw new Error('Unknown operation.')
  return `${spec[0]}${spec[1] ? `(${spec[1]})` : ''} { ${op}${spec[2] ? `(${spec[2]})` : ''} { success error data } }`
}
export async function runOperation(
  op: string,
  variables: Record<string, unknown> = {},
): Promise<Command> {
  try {
    const response = await fetch('/api/graphql', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: documentFor(op), variables }),
    })
    if (!response.ok)
      return {
        success: false,
        error: 'Connection problem. Check the order before trying again.',
        data: null,
      }
    const body = await response.json()
    return (
      body.data?.[op] ?? {
        success: false,
        error: 'The operation could not be completed. Refresh and try again.',
        data: null,
      }
    )
  } catch {
    return {
      success: false,
      error: 'Connection problem. Check the order before trying again.',
      data: null,
    }
  }
}

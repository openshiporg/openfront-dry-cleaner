export type Result<T> = { success: boolean; error?: string | null; data: T }
export async function gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch('/api/graphql', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }) })
  const result = await response.json()
  if (result.errors?.length) throw new Error(result.errors.map((e: { message: string }) => e.message).join('\n'))
  if (!response.ok) throw new Error(`The server returned ${response.status}.`)
  return result.data
}
export async function command<T>(field: string, declaration = '', args = '', variables: Record<string, unknown> = {}, mutation = false): Promise<T> {
  const result = await gql<Record<string, Result<T>>>(`${mutation ? 'mutation' : 'query'}${declaration ? `(${declaration})` : ''}{${field}${args ? `(${args})` : ''}{success error data}}`, variables)
  if (!result[field].success) throw new Error(result[field].error || 'The server did not complete this request.')
  return result[field].data
}
export const money = (amount: number, currency = 'USD') => new Intl.NumberFormat('en', { style: 'currency', currency }).format(amount / 100)
export type Location = { id: string; name: string; address1: string; address2: string; city: string; region: string; postalCode: string; phone: string; hours: unknown }
export type Store = { customerCancelCutoffHours: number; logoUrl: string | null; heroImageUrl?: string | null; name: string; tagline: string; phone: string; email: string; heroHeadline: string; heroSubhead: string; servicesBlurb: string; hours: unknown; termsText: string; privacyPolicyText: string; termsUrl: string; privacyPolicyUrl: string; claimPolicyText: string; smsConsentText: string; autoChargeConsentText: string; autoChargeConsentTextId: string; currencyCode: string; deliveryEnabled: boolean; lockersEnabled: boolean; cardPayments: boolean; services: { name: string; slug: string; kind: string }[]; locations: Location[] }
export type Address = { id: string; label: string; address1: string; address2: string; city: string; region: string; postalCode: string; instructions: string; isDefault: boolean }
export type Slot = { slotId: string; startTime: string; endTime: string; full: boolean; left: number }
export type Slots = { served: boolean; days: { date: string; slots: Slot[] }[] }
export type Booking = { orderId: string; ticketNumber: string; trackPath: string; publicToken: string }
export type Order = { orderId: string; ticketNumber: string; status: string; statusLabel: string; paymentStatus: string; currencyCode: string; detailed: boolean; onHold: boolean; owes: boolean; canPay: boolean; canCancel: boolean; canBookDelivery: boolean; payPath: string; customerNote: string; promisedAt: string | null; timeline: { key: string; label: string; done: boolean; current: boolean; at: string | null }[]; lines: { name: string; quantity: number; totalAmount: number }[]; adjustments: { label: string; amount: number }[]; totals: { estimateAmount?: number; subtotalAmount?: number; totalAmount?: number; paidAmount?: number; balanceAmount?: number; taxAmount?: number; feesAmount?: number }; stops: { stopId: string; kind: string; date: string; windowStart: string; windowEnd: string; address: string; status: string; canChange: boolean }[]; locker: { site: string; numberOut: string; code: string | null; codeAfterPayment: boolean } | null; photos: { photoId: string; url: string; kind: string }[] }
export type Profile = { customerId: string; firstName: string; lastName: string; phone: string; email: string; smsOptIn: boolean; autoChargeScope: 'none' | 'always' | 'delivery_only'; emailOptIn: boolean; marketingOptIn: boolean; addresses: Address[]; cards: { id: string; brand: string; last4: string; expMonth: number; expYear: number }[]; cardPayments: boolean }

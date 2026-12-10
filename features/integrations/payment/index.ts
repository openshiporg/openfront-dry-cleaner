import type { PaymentAdapter } from './types'

export type PaymentAdapterRegistration = {
  load: () => Promise<PaymentAdapter>
  /** `offline`: money is handed over in the shop and recorded by staff; no processor is ever called. */
  settlement: 'offline' | 'processor'
}

// Provider code is owned by this repository. A `PaymentProvider` row may select
// one of these keys; it can never supply an import path, a URL or a secret.
export const paymentAdapters = {
  manual: { load: () => import('./manual') as Promise<PaymentAdapter>, settlement: 'offline' },
  // Cards through Stripe. Secret key: STRIPE_SECRET_KEY. Webhook secret: STRIPE_WEBHOOK_SECRET.
  stripe: { load: () => import('./stripe') as Promise<PaymentAdapter>, settlement: 'processor' },
} as const satisfies Record<string, PaymentAdapterRegistration>

export type PaymentAdapterCode = keyof typeof paymentAdapters

export const isPaymentAdapterCode = (value: string): value is PaymentAdapterCode => Object.prototype.hasOwnProperty.call(paymentAdapters, value)

export function getPaymentAdapter(code: string): PaymentAdapterRegistration | null {
  return isPaymentAdapterCode(code) ? paymentAdapters[code] : null
}

export { ProviderError } from './types'
export type * from './types'

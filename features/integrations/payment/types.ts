/** The per-operation selectors a `PaymentProvider` row carries (dossier 5.8). */
export type PaymentAdapterFunctionName = 'createPaymentFunction' | 'getPaymentStatusFunction' | 'capturePaymentFunction' | 'refundPaymentFunction' | 'handleWebhookFunction'

/** What the provider says about one payment. `pending` means "not decided yet"; nothing else is ever assumed. */
export type ProviderPaymentState = {
  status: 'succeeded' | 'pending' | 'failed' | 'cancelled' | 'not_found'
  amount: number | null
  currency: string | null
  /** The provider's own payment id (Stripe PaymentIntent), once there is one. */
  paymentId: string
  failureCode: string
  failureMessage: string
}

export type CreatePaymentArgs = { amount: number; currency: string; description: string; successUrl: string; cancelUrl: string; metadata: Record<string, string>; customerEmail?: string; providerCustomerId?: string; idempotencyKey: string }
export type CreatePaymentResult = { id: string; url: string }
export type PaymentStatusArgs = { sessionId?: string; paymentId?: string; lookup?: { providerCustomerId: string; ourPaymentId: string; attempt: number; since: Date } }
export type CapturePaymentArgs = { amount: number; currency: string; providerCustomerId: string; paymentMethodId: string; description: string; metadata: Record<string, string>; idempotencyKey: string }
export type RefundPaymentArgs = { sessionId?: string; paymentId?: string; amount: number; refundKey: string; lookupOnly?: boolean }
export type RefundResult = { status: 'succeeded' | 'pending' | 'failed' | 'not_found'; id: string; failureMessage: string }
export type WebhookArgs = { rawBody: Uint8Array; signature: string }
export type WebhookEvent = { id: string; type: string; object: string; objectId: string; mode: string; metadata: Record<string, string> }

export interface PaymentAdapter {
  createPaymentFunction(args: CreatePaymentArgs): Promise<CreatePaymentResult>
  getPaymentStatusFunction(args: PaymentStatusArgs): Promise<ProviderPaymentState>
  capturePaymentFunction(args: CapturePaymentArgs): Promise<ProviderPaymentState>
  refundPaymentFunction(args: RefundPaymentArgs): Promise<RefundResult>
  handleWebhookFunction(args: WebhookArgs): Promise<WebhookEvent>
}

/**
 * A provider call that did not go through. `definite` is true only when the
 * provider itself answered that nothing happened (a refused request). A
 * timeout, a dropped connection or a server error is not definite: the money
 * may have moved, so the caller records the outcome as unknown and reads the
 * provider back later instead of trying again.
 */
export class ProviderError extends Error {
  constructor(message: string, public readonly definite: boolean, public readonly code = '') { super(message) }
}

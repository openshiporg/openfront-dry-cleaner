import { ProviderError } from './types'

// Cash, check, the shop's own card terminal and bank transfer. There is no
// processor behind these: staff record the money at the counter
// (`recordPayment`) and hand refunds back by hand (`refundPayment`). Nothing
// here ever reports money as moved.

const refuse = (message: string) => async (): Promise<never> => { throw new ProviderError(message, true) }

export const createPaymentFunction = refuse('Money taken in the shop is recorded at the counter, not through a payment page.')
export const getPaymentStatusFunction = refuse('Money taken in the shop has no processor to ask.')
export const capturePaymentFunction = refuse('Money taken in the shop is recorded at the counter.')
export const refundPaymentFunction = refuse('Money taken in the shop is handed back in the shop and recorded as a refund.')
export const handleWebhookFunction = refuse('Money taken in the shop sends no webhooks.')

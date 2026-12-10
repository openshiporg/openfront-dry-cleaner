import type { PrismaClient } from '@prisma/client'

import { getPaymentAdapter, type WebhookEvent } from '../../integrations/payment'
import { keystoneContext } from '../context'
import { BoundedBodyError, boundedRequestBytes } from '../utils/bounded-body'
import { guarded, type Json } from '../utils/business'
import { saveCardFromSetup } from '../utils/cards'
import { settlePaymentById } from '../utils/settlement'

const MAX_WEBHOOK_BYTES = 1_000_000
const refuse = (status = 400) => Response.json({ success: false, error: 'Webhook was not accepted.' }, { status })

/**
 * `POST /api/payment-webhooks/<providerCode>` (donor: Tutor). The signature is
 * checked over the exact bytes received. A signed event only says which
 * payment to look at: the money is still confirmed by reading it back from
 * the processor, through the same settle function as the browser return, so
 * the two can never both record it. Each event id is handled once.
 */
export async function handlePaymentWebhook(request: Request, providerCode: string, prisma: PrismaClient = keystoneContext.prisma as PrismaClient) {
  const db = guarded(prisma)
  // `/api/payment-webhooks/stripe` and `/api/payment-webhooks/pp_stripe` are the same provider.
  const provider = /^[a-z0-9_]{2,40}$/.test(providerCode) ? await db.paymentProvider.findFirst({ where: { code: { in: [providerCode, `pp_${providerCode}`] } } }) : null
  const registration = provider?.isInstalled ? getPaymentAdapter(provider.handleWebhookFunction) : null
  if (!provider || !registration || registration.settlement !== 'processor') return refuse(404)
  if (Number(request.headers.get('content-length') || 0) > MAX_WEBHOOK_BYTES) return refuse(413)
  let raw: Uint8Array
  try { raw = await boundedRequestBytes(request, MAX_WEBHOOK_BYTES) } catch (error) { return refuse(error instanceof BoundedBodyError ? error.status : 400) }
  let event: WebhookEvent
  try { event = await (await registration.load()).handleWebhookFunction({ rawBody: raw, signature: request.headers.get('stripe-signature') || '' }) } catch { return refuse(400) }

  const eventId = `${provider.code}:${event.id}`.slice(0, 190)
  // The inbox row is the claim. A repeat of a handled event answers at once; a repeat of one that failed is handled again.
  const claimed = await db.paymentWebhookEvent.createMany({ data: [{ provider: provider.code, eventId, type: event.type.slice(0, 80), payload: { object: event.object, objectId: event.objectId, mode: event.mode } as Json, status: 'received' }], skipDuplicates: true })
  if (!claimed.count) {
    const again = await db.paymentWebhookEvent.updateMany({ where: { eventId, status: 'failed' }, data: { status: 'received', error: '' } })
    if (!again.count) return Response.json({ success: true, duplicate: true })
  }
  try {
    const handled = await handle(prisma, event)
    await db.paymentWebhookEvent.updateMany({ where: { eventId }, data: { status: handled ? 'processed' : 'ignored', processedAt: new Date() } })
    return Response.json({ success: true })
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : 'unknown'
    await db.paymentWebhookEvent.updateMany({ where: { eventId }, data: { status: 'failed', error: message } }).catch(() => null)
    console.error('[dry-cleaner] webhook handling failed', event.type, message)
    // The processor sends it again later.
    return refuse(500)
  }
}

async function handle(prisma: PrismaClient, event: WebhookEvent): Promise<boolean> {
  const db = guarded(prisma)
  if (event.object === 'checkout.session' && event.type.startsWith('checkout.session.')) {
    if (event.mode === 'setup') {
      if (event.type !== 'checkout.session.completed') return false
      return Boolean(await saveCardFromSetup(prisma, event.objectId))
    }
    const payment = await db.payment.findFirst({ where: { providerSessionId: event.objectId }, select: { id: true } })
    if (!payment) return false
    await settlePaymentById(prisma, payment.id)
    return true
  }
  if (event.object === 'payment_intent' && ['payment_intent.succeeded', 'payment_intent.payment_failed', 'payment_intent.canceled'].includes(event.type)) {
    // Our own payment id travels in the metadata; it only selects which payment to read back.
    const ours = event.metadata.paymentId
    const payment = await db.payment.findFirst({ where: { OR: [{ providerPaymentId: event.objectId }, ...(ours ? [{ id: ours }] : [])] }, select: { id: true } })
    if (!payment) return false
    await settlePaymentById(prisma, payment.id)
    return true
  }
  if (event.object === 'refund' || event.type.startsWith('charge.refund')) {
    const refund = await db.refund.findFirst({ where: { OR: [{ providerRefundId: event.objectId }, ...(event.metadata.refundKey ? [{ id: event.metadata.refundKey }] : [])] }, select: { paymentId: true } })
    if (!refund) return false
    await settlePaymentById(prisma, refund.paymentId)
    const { settleRefundsOf } = await import('../utils/refunds')
    await settleRefundsOf(prisma, refund.paymentId)
    return true
  }
  return false
}

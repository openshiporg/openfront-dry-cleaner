import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { stripeSecretKey } from '../../features/integrations/payment/stripe'
import { createCounterOrder } from '../../features/keystone/utils/orders'
import { confirmPaymentReturn, startCounterCheckout } from '../../features/keystone/utils/settlement'
import { startCardSetup } from '../../features/keystone/utils/cards'
import { key, makeCustomer, makeStore, order, prisma, type Store } from './helpers'

/**
 * The same commands against Stripe itself. Runs only with a Stripe test key
 * (`sk_test_…` or `rk_test_…`) in STRIPE_SECRET_KEY; never with a live key.
 * What cannot be done from a test is typing a card into Stripe's page, so
 * this proves the page opens for the right amount and reads back as unpaid.
 */
const stripeKey = stripeSecretKey()
const skip = !stripeKey ? 'STRIPE_SECRET_KEY is not set in .env: the tests that call Stripe itself did not run. Set a Stripe test key (sk_test_…) to run them.'
  : !/^(sk|rk)_test_/.test(stripeKey) ? 'STRIPE_SECRET_KEY is a live key: the tests that call Stripe run only with a test key (sk_test_…).' : false

let store: Store
before(async () => { if (skip) return; process.env.APP_URL ||= 'https://harborcleaners.invalid'; store = await makeStore() })
after(async () => { await prisma.$disconnect() })

test('Stripe: a pay page opens for the order total and reads back as not yet paid', { skip }, async () => {
  const c = await makeCustomer(store)
  const o = (await createCounterOrder(prisma, store.counter.session, { customerId: c.id, locationId: store.locationId, lines: [{ productId: store.product('Dress').id, quantity: 1 }], idempotencyKey: key() })) as { orderId: string; totalAmount: number }
  const link = (await startCounterCheckout(prisma, store.counter.session, { orderIds: [o.orderId] })) as { paymentId: string; url: string; amount: number }
  assert.match(link.url, /^https:\/\/checkout\.stripe\.com\//)
  assert.equal(link.amount, o.totalAmount)
  const row = await prisma.payment.findUniqueOrThrow({ where: { id: link.paymentId } })
  assert.match(row.providerSessionId, /^cs_test_/)
  assert.equal((await confirmPaymentReturn(prisma, { sessionId: row.providerSessionId })).status, 'pending')
  assert.equal((await order(o.orderId)).paymentStatus, 'unpaid')
})

test('Stripe: a card setup page opens for the customer', { skip }, async () => {
  const c = await makeCustomer(store)
  const setup = (await startCardSetup(prisma, store.counter.session, { customerId: c.id })) as { url: string; setupId: string }
  assert.match(setup.url, /^https:\/\/checkout\.stripe\.com\//)
  assert.match((await prisma.customer.findUniqueOrThrow({ where: { id: c.id } })).stripeCustomerId, /^cus_/)
})

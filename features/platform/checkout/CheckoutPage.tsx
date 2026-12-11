import { read } from '../lib/data'
import { Page } from '../shell/Page'
import { Checkout } from './Checkout'
export default async function CheckoutPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>
}) {
  const p = await searchParams
  const [r, order, settings] = await Promise.all([
    p.customerId ? read('readyOrdersForCustomer', { customerId: p.customerId }) : null,
    p.orderId ? read('orderDetail', { id: p.orderId }) : null,
    read('setupStatus'),
  ])
  return (
    <Page title="Pickup / checkout" settings={settings.data || {}} error={r?.error || order?.error}>
      <Checkout
        connected={Boolean(settings.data?.cardPayments)}
        initial={r?.data}
        prepay={order?.data?.actions.takePayment ? order.data.order : null}
      />
    </Page>
  )
}

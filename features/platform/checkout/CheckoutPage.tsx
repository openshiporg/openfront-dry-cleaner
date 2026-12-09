import { read } from '../lib/data'
import { Page } from '../shell/Page'
import { Checkout } from './Checkout'
export default async function CheckoutPage({searchParams}:{searchParams:Promise<Record<string,string>>}) {
  const p=await searchParams
  const r=p.customerId?await read('readyOrdersForCustomer',{customerId:p.customerId}):null
  const order=p.orderId?await read('orderDetail',{id:p.orderId}):null
  return <Page title="Pickup / checkout" error={r?.error||order?.error}><Checkout initial={r?.data} prepay={order?.data?.actions.takePayment?order.data.order:null}/></Page>
}

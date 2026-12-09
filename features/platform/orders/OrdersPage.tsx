import { read } from '../lib/data'
import { Page } from '../shell/Page'
import { Orders } from './Orders'
export default async function OrdersPage({searchParams}:{searchParams:Promise<Record<string,string>>}) {
  const params=await searchParams
  const [r,status]=await Promise.all([read('findOrders',{tab:params.tab||'open',query:params.query||'',locationId:params.locationId||undefined,skip:Number(params.skip)||0}),read('setupStatus')])
  return <Page title="Orders" settings={status.data||{}} error={r.error}>{r.success&&<Orders result={r.data} params={params} locations={status.data?.locations||[]}/>}</Page>
}

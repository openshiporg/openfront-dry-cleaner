import { read } from '../lib/data'
import { Page } from '../shell/Page'
import { Pos } from '../pos/Pos'
import { AmendForm } from '../orders/AmendForm'
export default async function DetailPage({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<Record<string,string>>}) {
  const {id}=await params;const amend=(await searchParams).amend==='1'
  const r=await read('orderDetail',{id})
  if(!r.success)return <Page title="Detail order" error={r.error}/>
  if(!(amend?r.data.actions.amend:r.data.actions.detail))return <Page title="Detail order" error="This order cannot be edited in its current state."/>
  const [status,catalog]=await Promise.all([read('setupStatus'),read('posCatalog',{customerId:r.data.order.customer.id})])
  return <Page title={(amend?'Amend ticket ':'Detail ticket ')+r.data.order.ticketNumber} settings={status.data||{}} error={status.error||catalog.error}>{amend&&<AmendForm order={r.data.order}/>} {status.success&&catalog.success&&<Pos status={status.data} initialCatalog={catalog.data} {...(amend?{amendOrder:r.data.order}:{detailOrder:r.data.order})}/>}</Page>
}

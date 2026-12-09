import Link from 'next/link'
import { read } from '../lib/data'
import { Page } from '../shell/Page'
import { Section, money, label } from '../lib/ui'
import { CustomerForm } from './CustomerForm'
export default async function CustomerPage({params}:{params:Promise<{id:string}>}) {
 const {id}=await params;const r=await read('customerDetail',{id})
 if(!r.success)return <Page title="Customer" error={r.error}/>
 const d=r.data,c=d.customer
 return <Page title={c.firstName+' '+c.lastName}><div className="flex flex-wrap gap-4"><Link className="underline" href={'/dashboard/platform/checkout?customerId='+id}>Pickup / take payment</Link><Link className="underline" href={'/dashboard/platform/orders?customerId='+id}>All orders</Link></div><CustomerForm customer={c}/><Section title="Orders">{d.orders.map((o:any)=><p key={o.id}><Link className="underline" href={'/dashboard/platform/orders/'+o.id}>Ticket {o.ticketNumber}</Link> · {label(o.status)} · {money(o.totalAmount)} · Due {money(o.balanceAmount)}</p>)}</Section><Section title={'Credit ledger · '+money(c.creditBalanceAmount)}>{d.credit.length?d.credit.map((e:any)=><p key={e.id}>{new Date(e.createdAt).toLocaleDateString()} · {e.kind} · {money(e.amount)} · {e.note}</p>):<p>No credit entries.</p>}</Section><Section title="Addresses">{d.addresses.map((a:any)=><p key={a.id}>{a.address1}, {a.city} {a.postalCode} · {a.instructions}</p>)}</Section><Section title="Issues">{d.issues.length?d.issues.map((i:any)=><p key={i.id}>{i.kind} · {i.status} · {i.description}</p>):<p>No issues.</p>}</Section></Page>
}

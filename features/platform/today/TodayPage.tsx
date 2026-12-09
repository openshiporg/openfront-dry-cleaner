import Link from 'next/link'
import { read } from '../lib/data'
import { Page } from '../shell/Page'
import { Section } from '../lib/ui'
import { money } from '../lib/format'
export default async function TodayPage({searchParams}:{searchParams:Promise<Record<string,string>>}) {
 const p=await searchParams
 const status=await read('setupStatus')
 if(!status.success)return <Page title="Today" error={status.error}/>
 if(!status.data.setupDone)return <Page title="Today"><Link className="underline" href="/dashboard/platform/setup">Set up your business to take the first order</Link></Page>
 const queues=[['awaiting_detail','Awaiting detail'],['received','Received'],['in_process','In process'],['ready','Ready for pickup'],['unpaid_ready','Unpaid ready'],['late','Late'],['on_hold','On hold'],['issues','Open issues']]
 const rows=await Promise.all(queues.map(([tab])=>read('findOrders',{tab,locationId:p.locationId||undefined})))
 return <Page title="Today"><p className="text-sm">{status.data.storeName} · {new Intl.DateTimeFormat(status.data.locale||'en-US',{timeZone:status.data.timezone,dateStyle:'full'}).format(new Date())}</p><nav className="flex flex-wrap gap-3 text-sm"><Link className="underline" href="/dashboard/platform/today">All locations</Link>{status.data.locations.map((l:any)=><Link className="underline" key={l.id} href={'/dashboard/platform/today?locationId='+l.id}>{l.name}</Link>)}</nav><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{queues.map(([tab,title],i)=><Section title={title} key={tab}>{rows[i].success?<Link className="text-3xl font-semibold" href={'/dashboard/platform/orders?tab='+tab+(p.locationId?'&locationId='+p.locationId:'')}>{rows[i].data.total}</Link>:<p role="alert">{rows[i].error}</p>}</Section>)}</div><Section title="Oldest ready tickets">{rows[3].success?rows[3].data.orders.slice(0,10).map((o:any)=><p key={o.id}><Link className="underline" href={'/dashboard/platform/orders/'+o.id}>Ticket {o.ticketNumber}</Link> · {o.customer.firstName} {o.customer.lastName} · Rack {o.rackLabel||'not set'} · Due {money(o.balanceAmount,o.currencyCode,status.data.locale||'en-US')}</p>):<p>{rows[3].error}</p>}</Section></Page>
}

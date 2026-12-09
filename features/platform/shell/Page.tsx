import Link from 'next/link'
import type { ReactNode } from 'react'
import { PageContainer } from '@/features/dashboard/components/PageContainer'
import { Retry } from './Retry'
export function Page({ title, children, error }: { title: string; children?: ReactNode; error?: string | null }) {
  return <PageContainer title={title} breadcrumbs={[{type:'link', label:'Dashboard', href:'/dashboard'}, {type:'page', label:title}]}><div className="flex min-w-0 flex-col gap-4 px-4 pb-24 md:px-6"><h1 className="text-xl font-semibold tracking-tight">{title}</h1><nav className="flex flex-wrap gap-x-4 gap-y-2 text-sm">{[['today','Today'],['pos','New order'],['orders','Orders'],['checkout','Pickup'],['customers','Customers'],['setup','Setup']].map(([path,name]) => <Link className="underline" key={path} href={'/dashboard/platform/'+path}>{name}</Link>)}</nav>{error ? <div className="grid gap-3 rounded border p-3"><p role="alert">{error}</p><Retry /></div> : children}</div></PageContainer>
}

import type { ReactNode } from 'react'
import { PageContainer } from '@/features/dashboard/components/PageContainer'
import { Retry } from './Retry'
import { FormatProvider } from '../lib/ui'
export function Page({title,children,error,settings={}}:{title:string;children?:ReactNode;error?:string|null;settings?:{locale?:string;currencyCode?:string;timezone?:string}}){
 return <PageContainer title={title} breadcrumbs={[{type:'link',label:'Dashboard',href:'/dashboard'},{type:'page',label:title}]}><FormatProvider settings={settings}><div className="mx-auto flex w-full min-w-0 max-w-[1600px] flex-col gap-6 px-4 pb-24 md:px-6"><header><h1 className="text-2xl font-semibold tracking-tight">{title}</h1></header>{error?<div className="grid gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-4"><p role="alert" className="text-sm">{error}</p><Retry/></div>:children}</div></FormatProvider></PageContainer>
}

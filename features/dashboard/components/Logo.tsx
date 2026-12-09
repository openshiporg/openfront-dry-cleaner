'use client'
import { useEffect, useState } from 'react'
import { Shirt } from 'lucide-react'
import { cn } from '@/lib/utils'
let businessName:Promise<string>|undefined
function loadName(){
 if(!businessName)businessName=fetch('/api/graphql',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({query:'query { storeSettings { name } }'})}).then(r=>r.json()).then(r=>r.data?.storeSettings?.name||'Openfront Dry Cleaner').catch(()=>'Openfront Dry Cleaner')
 return businessName
}
export function LogoIcon({className}:{className?:string;suffix?:string}){return <Shirt aria-hidden="true" className={cn('size-6 text-primary',className)}/>}
export function Logo({className}:{className?:string}){
 const [name,setName]=useState('Openfront Dry Cleaner')
 useEffect(()=>{let active=true;loadName().then(n=>{if(active)setName(n)});return()=>{active=false}},[])
 return <div className={cn('flex min-w-0 items-center gap-2.5',className)}><span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10"><LogoIcon className="size-5"/></span><span className="truncate text-base font-semibold tracking-tight" title={name}>{name}</span></div>
}

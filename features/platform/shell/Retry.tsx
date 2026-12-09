'use client'
import { useRouter } from 'next/navigation'
import { useTransition } from 'react'
import { Btn } from '../lib/ui'
export function Retry() {
 const router=useRouter();const [pending,start]=useTransition()
 return <Btn disabled={pending} onClick={()=>start(()=>router.refresh())}>{pending?'Retrying…':'Retry'}</Btn>
}

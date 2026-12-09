'use client'
import { Input } from '../lib/ui'
import { useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { runOperation } from './request'
import { Btn, Field, inputClass, Notice } from './ui'

export function ActionForm({ op, vars, children, label, toVars, approval, after }: { op:string; vars?:Record<string,unknown>; children?:ReactNode; label:string; toVars?:(f:FormData)=>Record<string,unknown>; approval?:{action:string;subjectId?:string;amount?:number}; after?:(data:any)=>void }) {
  const router=useRouter()
  const [pending,setPending]=useState(false)
  const [error,setError]=useState('')
  const [info,setInfo]=useState('')
  return <form className="grid gap-3" onSubmit={async e=>{
    e.preventDefault();const f=new FormData(e.currentTarget);setPending(true);setError('');setInfo('')
    try {
      let approvalToken:string|undefined
      if(approval){const a=await runOperation('approveWithPin',{...approval,pin:String(f.get('managerPin')||''),reason:String(f.get('reason')||'')});if(!a.success)throw new Error(a.error||'Approval failed.');approvalToken=a.data.approvalToken}
      const payload={...vars,...toVars?.(f)}
      if(approvalToken){if(payload.input&&typeof payload.input==='object')payload.input={...payload.input,approvalToken};else payload.approvalToken=approvalToken}
      const r=await runOperation(op,payload)
      if(!r.success)throw new Error(r.error||'Could not complete this action.')
      setInfo('Saved.');after?.(r.data);router.refresh()
    }catch(err){setError(err instanceof Error?err.message:'Could not complete this action.')}finally{setPending(false)}
  }}>{children}{approval&&<Field label="Manager PIN"><Input className={inputClass} name="managerPin" type="password" inputMode="numeric" autoComplete="off" required /></Field>}<Btn type="submit" disabled={pending}>{pending?'Saving…':label}</Btn>{error&&<p role="alert">{error}</p>}{info&&<Notice>{info}</Notice>}</form>
}

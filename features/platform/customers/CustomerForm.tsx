'use client'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '../lib/ui'
import { useState } from 'react'
import { ActionForm } from '../lib/ActionForm'
import { Field, inputClass, Section, Btn } from '../lib/ui'
import { CustomerPicker } from './CustomerPicker'
export function CustomerForm({customer:c}:{customer:any}) {
 const [merge,setMerge]=useState(false)
 const [duplicate,setDuplicate]=useState<any>(null)
 return <><Section title="Profile"><ActionForm op="saveCustomer" label="Save customer" toVars={f=>({input:{id:c.id,...Object.fromEntries(['firstName','lastName','phone','email','alertNote','notes'].map(k=>[k,String(f.get(k)||'')])),preferences:JSON.parse(String(f.get('preferences')||'{}')),smsOptIn:f.get('smsOptIn')==='on',emailOptIn:f.get('emailOptIn')==='on'}})}>{[['firstName','First name'],['lastName','Last name'],['phone','Phone'],['email','Email'],['alertNote','Alert note']].map(([key,name])=><Field key={key} label={name}><Input className={inputClass} name={key} defaultValue={c[key]||''}/></Field>)}<Field label="Notes"><Textarea className={inputClass} name="notes" defaultValue={c.notes||''}/></Field><Field label="Preferences (JSON)"><Textarea className={inputClass} name="preferences" defaultValue={JSON.stringify(c.preferences||{},null,2)}/></Field><label><Input type="checkbox" name="smsOptIn" defaultChecked={c.smsOptIn}/> Service text messages permitted</label><label><Input type="checkbox" name="emailOptIn" defaultChecked={c.emailOptIn}/> Service email permitted</label></ActionForm></Section><Btn onClick={()=>setMerge(!merge)}>Merge a duplicate customer</Btn>{merge&&<Section title="Merge duplicate into this profile"><p>Orders and credit move to this customer. The duplicate profile is retained inactive. Manager approval required.</p><CustomerPicker selected={duplicate} onSelect={setDuplicate} allowAdd={false}/>{duplicate&&duplicate.id!==c.id&&<ActionForm op="mergeCustomers" vars={{keepId:c.id,mergeId:duplicate.id}} label="Confirm merge" approval={{action:'reassign_customer',subjectId:c.id}}/>}</Section>}</>
}

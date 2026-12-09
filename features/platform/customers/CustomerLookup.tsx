'use client'
import {useState} from 'react'
import Link from 'next/link'
import {Button} from '@/components/ui/button'
import {CustomerPicker} from './CustomerPicker'
export function CustomerLookup(){const [customer,setCustomer]=useState<any>(null);return <div className="grid max-w-2xl gap-4"><CustomerPicker selected={customer} onSelect={setCustomer}/>{customer&&<Button asChild><Link href={'/dashboard/platform/customers/'+customer.id}>Open customer profile</Link></Button>}</div>}

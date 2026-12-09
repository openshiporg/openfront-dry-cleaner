'use client'
import { useState } from 'react'
import Link from 'next/link'
import { Page } from '../shell/Page'
import { CustomerPicker } from './CustomerPicker'
export default function CustomersPage() {
 const [customer,setCustomer]=useState<any>(null)
 return <Page title="Customers"><CustomerPicker selected={customer} onSelect={setCustomer}/>{customer&&<Link className="underline" href={'/dashboard/platform/customers/'+customer.id}>Open customer profile</Link>}</Page>
}

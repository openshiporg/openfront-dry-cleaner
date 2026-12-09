import { keystoneClient } from '@/features/dashboard/lib/keystoneClient'
import { documentFor, type Command } from './request'
import { cache } from 'react'
const cachedRead=cache(async(op:string,serialized:string):Promise<Command>=>{
 const r=await keystoneClient<Record<string,Command>>(documentFor(op),JSON.parse(serialized))
 return r.success?r.data[op]:{success:false,error:r.error,data:null}
})
export async function read(op:string,variables:Record<string,unknown>={}):Promise<Command>{return cachedRead(op,JSON.stringify(variables))}

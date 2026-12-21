const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const React = require('react')
const {renderToStaticMarkup} = require('react-dom/server')
const page = 'app/(storefront)/repeat-pickup/[token]/page.tsx'
const screen = 'features/storefront/screens/RepeatPickupPage.tsx'
const token = 'X'.repeat(32), date = '2031-03-10'
const midnight = d => new Date(d + 'T00:00:00Z')
const cutoff = Date.parse('2031-03-10T11:00:00Z') // 09:00 New York after DST, minus 2h
let now = cutoff
class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [now])) }
  static now() { return now }
}
function load(file, ports = {}) {
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file, reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } })
  assert.equal(compiled.diagnostics.length, 0)
  const out = {}
  Function('exports','require','Date',compiled.outputText)(out, id => ports[id] ?? (['react','react/jsx-runtime','node:crypto'].includes(id) ? require(id) : {}), Clock)
  return out
}
const time = load('features/shared/business-time.ts')
const business = load('features/keystone/utils/business.ts', {'../../shared/business-time':time,'./prisma-result':load('features/keystone/utils/prisma-result.ts')})
const deps = {'../../shared/business-time':time,'./business':business,'./notify':{flush:async(_,list)=>assert.equal(list.length,0)}}
const delivery = load('features/keystone/utils/delivery.ts',deps)
const portal = load('features/keystone/utils/customer-portal.ts',{...deps,'./delivery':delivery})
const run = load('features/keystone/mutations/run.ts',{'../utils/business':business})
const mutation = load('features/keystone/mutations/customer.ts',{'./run':run,'../utils/customer-portal':portal}).customerResolvers.Mutation.skipRecurringPickup
function fixture(booked=true) {
  now = cutoff
  const r = {id:'r',customerId:'c',publicToken:token,status:'active',frequency:'weekly',slotId:'s',slot:{startTime:'09:00'},nextDate:midnight(booked?'2031-03-17':date),skipDates:[]}
  const order = {id:'o',customerId:'c',status:'pickup_requested',paidAmount:0,idempotencyKey:'recurring:r:'+date}
  const stop = {id:'p',orderId:'o',customerId:'c',recurringId:'r',kind:'pickup',date:midnight(date),windowStart:'09:00',status:'assigned',runId:null}
  const rows = booked?[stop]:[], writes=[], locks=[]
  const settings = {customerCancelCutoffHours:2,timezone:'America/New_York',deliveryEnabled:true}
  const find = ({where})=> rows.filter(s=>(!where.orderId||where.orderId===s.orderId)&&(!where.kind||where.kind===s.kind)&&(!where.date||+where.date===+s.date)&&(!where.recurringId||where.recurringId===s.recurringId)&&(!where.status||where.status.in.includes(s.status)))
  const tx = {
    $transaction: fn=>fn(tx), $queryRawUnsafe:async(_,scopes,keys)=>{locks.push(...scopes.map((s,i)=>s+':'+keys[i]))},
    storeSettings:{findUnique:()=>settings},
    recurringPickup:{findMany:()=>[r],findUnique:({where})=>where.publicToken===token||where.id==='r'?structuredClone(r):null,
      findUniqueOrThrow:()=>structuredClone(r), update:({data})=>{writes.push('schedule');Object.assign(r,data)}},
    deliveryStop:{findFirst:q=>find(q)[0],findMany:find,updateMany:({data})=>{writes.push('stops');Object.assign(stop,data);return {count:1}}},
    order:{findUnique:({where})=>booked&&(where.id==='o'||where.idempotencyKey===order.idempotencyKey)?{...order,stops:rows}:null,
      findUniqueOrThrow:()=>order,update:({data})=>{writes.push('order');Object.assign(order,data)}},
    customer:{updateMany:()=>{writes.push('count');return {count:1}}},stopEvent:{createMany:()=>{writes.push('stopEvent');return {count:1}}},orderEvent:{create:()=>writes.push('orderEvent')},
  }
  return {r,order,stop,rows,writes,locks,tx,settings,skip:(d=date,t=token)=>mutation(null,{token:t,date:d},{prisma:tx})}
}
test('emitted reminder destination renders only an explicit confirmation, no command on GET', async()=>{
  const src=fs.readFileSync('features/keystone/utils/delivery.ts','utf8')
  assert.ok(src.includes('/repeat-pickup/${r.publicToken}?skip=${date}'))
  assert.ok(fs.existsSync(page),'missing /repeat-pickup/[token] page')
  let calls=0
  const ui=load(screen,{'../lib/api':{command:()=>calls++},'@/components/ui/button':{Button:'button'},'../components/Shell':{Page:({children})=>children,Notice:({children})=>children,useStore:()=>({customerCancelCutoffHours:2})}})
  const route=load(page,{'@/features/storefront/screens/RepeatPickupPage':ui})
  for(const [t,d,ok] of [[token,date,true],[token,undefined,false],[token,[date,date],false],[token,'2031-02-30',false],['short',date,false]]){
    const html=renderToStaticMarkup(await route.default({params:Promise.resolve({token:t}),searchParams:Promise.resolve({skip:d})}))
    assert.equal(html.includes('<button'),ok);assert.ok(!html.includes(token));if(ok){assert.match(html,/March 10, 2031/);assert.match(html,/2 hours/);assert.match(html,/Skip this pickup/)}
  }
  assert.equal(calls,0)
})
test('exact local cutoff allowed, single cancellation and no writes on replay',async()=>{
  const f=fixture();const result=await f.skip();assert.equal(result.success,true,result.error);assert.equal(result.data.skipped,date)
  assert.equal(f.stop.status,'cancelled');assert.equal(f.order.status,'cancelled');assert.deepEqual(f.r.nextDate,midnight('2031-03-17'))
  const first=[...f.writes];assert.equal(first.filter(x=>x==='orderEvent').length,1)
  now++;assert.equal((await f.skip()).success,true);assert.deepEqual(f.writes,first)
})
test('cutoff enforced for both generated and not-yet-generated dates',async()=>{
  for(const booked of [true,false]){const f=fixture(booked);now++;const result=await f.skip();assert.equal(result.success,false);assert.match(result.error,/close|cutoff/i);assert.deepEqual(f.writes,[])}
})
test('wrong date, malformed, stale, moved, paid, in progress or unrelated never cancel',async()=>{
  for(const change of [f=>f.order.paidAmount=1,f=>f.order.status='received',f=>f.stop.status='en_route',f=>f.stop.status='completed',f=>f.stop.date=midnight('2031-03-11'),f=>f.stop.windowStart='',f=>f.order.customerId='other',f=>f.r.status='ended',f=>f.rows.push({...f.stop,id:'another'})]){
    const f=fixture();change(f);assert.equal((await f.skip()).success,false);assert.deepEqual(f.writes,[])
  }
  for(const [d,t] of [['2031-03-12',token],['2031-02-30',token],[date+'x',token],[date,'Y'.repeat(32)],[date,'short']]){
    const f=fixture();assert.equal((await f.skip(d,t)).success,false);assert.deepEqual(f.writes,[])
  }
})
test('existing next-date API advances exactly once and a stale due scan cannot generate it',async()=>{
  const f=fixture(false);const result=await f.skip();assert.equal(result.success,true,result.error);assert.equal(result.data.nextDate,'2031-03-17')
  assert.equal((await f.skip()).success,true);assert.deepEqual(f.writes,['schedule'])
  await delivery.generateRecurringPickups(f.tx);assert.deepEqual(f.writes,['schedule'])
})
test('generation waiting on the occurrence lock observes a committed skip before booking',async()=>{
  const f=fixture(false);let winner,attempts=0
  const original=f.tx.$queryRawUnsafe
  f.tx.$queryRawUnsafe=async(sql,scopes,ids)=>{
    if (!winner && scopes[0]==='dc-key') {
      f.tx.$queryRawUnsafe=original
      winner=await f.skip()
    }
    await original(sql,scopes,ids)
  }
  f.tx.customer.findUnique=()=>{attempts++;throw new Error('stale generation entered booking')}
  await delivery.generateRecurringPickups(f.tx)
  assert.equal(winner.success,true);assert.equal(attempts,0);assert.deepEqual(f.writes,['schedule']);assert.equal(f.r.nextDate.toISOString(),'2031-03-17T00:00:00.000Z')
  assert.equal(f.locks.filter(k=>k==='dc-key:order:recurring:r:'+date).length,2)
})
test('booking committed while skip waits is re-read; repeat confirmation does not re-cancel',async()=>{
  const f=fixture();let committed=false
  const original=f.tx.$queryRawUnsafe
  f.tx.$queryRawUnsafe=async(sql,scopes,ids)=>{if(scopes[0]==='dc-key')committed=true;await original(sql,scopes,ids)}
  const read=f.tx.order.findUnique
  f.tx.order.findUnique=q=>{assert.ok(committed);return read(q)}
  assert.equal((await f.skip()).success,true);assert.equal(f.order.status,'cancelled')
  assert.deepEqual(f.locks.slice(0,3),['dc-key:order:recurring:r:'+date,'dc-order:o','dc-customer:c'])
  assert.equal((await f.skip()).success,true);assert.equal(f.writes.filter(x=>x==='count').length,1)
})
test('cutoff, token and schedule are checked after lock waits',async()=>{
  for(const change of [f=>now++,f=>f.r.publicToken='Z'.repeat(32),f=>f.r.customerId='new',f=>f.stop.status='arrived',f=>f.r.status='ended']){
    const f=fixture();const original=f.tx.$queryRawUnsafe
    f.tx.$queryRawUnsafe=async(sql,scopes,ids)=>{await original(sql,scopes,ids);if(scopes[0]==='dc-customer')change(f)}
    assert.equal((await f.skip()).success,false);assert.deepEqual(f.writes,[])
  }
})
test('no silent skip list eviction; preserve other dates and actual frequency',async()=>{
  for(const [frequency,days] of [['weekly',7],['biweekly',14],['every_4_weeks',28]]){
    const f=fixture(false);f.r.frequency=frequency;f.r.skipDates=['2031-07-14']
    const result=await f.skip();assert.equal(result.data.nextDate,business.addDays(date,days));assert.deepEqual(f.r.skipDates,[date,'2031-07-14'])
  }
  const f=fixture(false);f.r.skipDates=Array.from({length:60},(_,i)=>business.addDays(date,i+1))
  assert.equal((await f.skip()).success,false);assert.deepEqual(f.writes,[])
})

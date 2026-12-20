// Run from repository root with React 19, TypeScript and jsdom available to the offline runner.
const test = require('node:test')
const assert = require('node:assert/strict')
const ts = require('typescript')
const fs = require('node:fs')
const dom = new (require('jsdom').JSDOM)('<main></main>')
global.window = dom.window
global.document = window.document
if (typeof global.navigator === 'undefined') global.navigator = window.navigator
global.FormData = window.FormData
global.IS_REACT_ACT_ENVIRONMENT = true
const React = require('react')
const {act, createElement:h} = React
const root = require('react-dom/client').createRoot(document.querySelector('main'))
test.after(() => { act(() => root.unmount()); window.close() })
function load(file, imports = {}) {
  const source = fs.readFileSync(file, 'utf8')
  const js = ts.transpileModule(source, {fileName:file, compilerOptions:{
    target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX,
  }}).outputText
  const allowed = {'react/jsx-runtime':require('react/jsx-runtime'),react:React,...imports}, out = {}
  Function('exports','require',js)(out, name => { assert.ok(Object.hasOwn(allowed,name),name); return allowed[name] })
  return out
}
const input = load('components/ui/input.tsx', {'@/lib/utils':{cn:()=>''}})
const guard = load('features/storefront/lib/selected-window.ts')
let reply, checks, served, instance = 0
const {SlotPicker} = load('features/storefront/components/Forms.tsx', {
  '@/components/ui/input':input, '@/components/ui/button':{Button:'button'},
  './Shell':{useStore:()=>null,Notice:({children})=>h('div',null,children)},
  '../lib/selected-window':guard,
  '../lib/api':{command:async (name,_,__,args) => {
    checks.push([name,args.postalCode])
    if (name==='checkServiceArea') return {served}
    assert.equal(name,'availableSlots')
    return reply
  }},
})
const date = '2030-01-01', other = '2030-01-02'
const slot = (slotId,full=false) => ({slotId,full,startTime:'09:00',endTime:'10:00',left:full?0:1})
const list = (...days) => ({served:true,days})
const first = {date,slots:[slot('A'),slot('B')]}
const reordered = list({date:other,slots:[slot('A')]},{date,slots:[slot('B'),slot('A')]})
async function fixture() {
  served=true; checks=[]; reply=list(first)
  const picks=[]
  act(()=>root.render(h('form',{key:++instance},h(SlotPicker,{postalCode:'ZIP-A',onSelect:(...p)=>picks.push(p)}))))
  const form=document.querySelector('form'), button=form.querySelector('button'), postal=form.elements.namedItem('slotPostalCode')
  assert.equal(button.type,'button')
  const check=async()=>act(async()=>{button.click()})
  const selected=()=>new FormData(form).getAll('window')
  const status=()=>form.querySelector('[role=status]')
  const choose=value=>act(()=>form.querySelector(`input[value="${value}"]`).click())
  const edit=value=>act(()=>{
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set.call(postal,value)
    postal.dispatchEvent(new window.Event('input',{bubbles:true}))
  })
  const cleared=()=>{
    assert.deepEqual(selected(),[])
    assert.equal(form.querySelector('input:checked'),null)
    assert.throws(()=>guard.requireSelectedWindow(new FormData(form)),/select an available time/)
  }
  await check(); choose(date+'|A'); assert.deepEqual(selected(),[date+'|A'])
  const refresh=async result=>{
    const gate = {}
    gate.promise = new Promise(resolve => { gate.resolve = resolve })
    reply = gate.promise
    await check(); assert.equal(button.disabled,true); cleared()
    await act(async()=>{gate.resolve(result);await gate.promise})
    assert.equal(button.disabled,false)
  }
  return {check,selected,status,choose,edit,cleared,refresh,picks,form,button,postal}
}
test('same postal restores exactly one enabled date and ID after reorder, never while pending',async()=>{
  const f=await fixture(); await f.refresh(reordered)
  assert.deepEqual(f.selected(),[date+'|A']); assert.equal(f.status(),null)
  guard.requireSelectedWindow(new FormData(f.form))
  assert.deepEqual(f.picks,[['A',date]])
  assert.deepEqual(checks.map(c=>c[1]),Array(4).fill('ZIP-A'))
})
for (const [name,result] of Object.entries({
  removed:list({date,slots:[slot('B')]}),full:list({date,slots:[slot('A',true),slot('B')]}),
  'same ID different day':list({date:other,slots:[slot('A')]}),empty:list(),
})) test(name+': no substitute, prompt until explicit choice',async()=>{
  const f=await fixture(); await f.refresh(result); f.cleared()
  assert.match(f.status()?.textContent??'',/Choose an available time/)
  await f.refresh(reordered);f.cleared();f.choose(date+'|B')
  assert.deepEqual(f.selected(),[date+'|B']);assert.equal(f.status(),null)
})
for (const revert of [false,true]) test('postal edit clears choice even if reverted: '+revert,async()=>{
  const f=await fixture(); f.edit('ZIP-B');f.cleared()
  if(revert) f.edit('ZIP-A')
  await f.refresh(reordered);f.cleared();assert.ok(f.status())
  assert.equal(checks.at(-1)[1],revert?'ZIP-A':'ZIP-B')
})
test('second identical recheck keeps the selection; native reset does not resurrect it',async()=>{
  const f=await fixture(); await f.refresh(reordered); await f.refresh(list(first))
  assert.deepEqual(f.selected(),[date+'|A'])
  act(()=>f.form.reset());f.cleared();await f.refresh(list(first));f.cleared()
})
test('failed recheck or unserved area never revives a previous choice',async()=>{
  const f=await fixture();served=false;await f.check();f.cleared();assert.ok(f.status())
  served=true;reply=list(first);await f.check();f.choose(date+'|B')
  reply={then(_,reject){reject(new Error('offline fixture'))}};await f.check();f.cleared();assert.ok(f.status())
})
for (const reset of [false,true]) test((reset?'reset':'postal edit')+' releases a pending check; an older reply cannot unlock or replace the next one',async()=>{
  const f=await fixture()
  let finishOld,finishNew
  reply=new Promise(resolve=>{finishOld=resolve})
  await f.check();assert.equal(f.button.disabled,true);f.cleared()
  if(reset) act(()=>f.form.reset())
  else {assert.equal(f.postal.readOnly,false);f.edit('ZIP-B')}
  assert.equal(f.button.disabled,false);f.cleared()
  reply=new Promise(resolve=>{finishNew=resolve})
  await f.check();assert.equal(f.button.disabled,true)
  await act(async()=>{finishOld(list(first))})
  assert.equal(f.button.disabled,true);f.cleared()
  assert.equal(f.form.querySelector('input[type=radio]'),null)
  await act(async()=>{finishNew(list({date:other,slots:[slot('C')]}))})
  assert.equal(f.button.disabled,false);f.choose(other+'|C')
  assert.deepEqual(f.selected(),[other+'|C'])
  assert.equal(checks.at(-1)[1],reset?'ZIP-A':'ZIP-B')
})

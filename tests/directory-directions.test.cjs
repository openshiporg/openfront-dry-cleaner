// Run from the repository root: node --test tests/directory-directions.test.cjs
const test = require('node:test')
const assert = require('node:assert/strict')
const ts = require('typescript')
const fileName = 'features/storefront/screens/PublicPages.tsx'
const source = require('node:fs').readFileSync(fileName, 'utf8')
const result = ts.transpileModule(source, {fileName, reportDiagnostics:true, compilerOptions:{
  target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX,
}})
assert.deepEqual(result.diagnostics, [])
const jsx = (type,props) => ({type,props})
const nodes = n => Array.isArray(n) ? n.flatMap(nodes) : n?.props ? [n,...nodes(n.props.children)] : []
function directory(about,...addresses) {
  const locations = addresses.map((address,id) => ({id:String(id),name:'Counter '+id,phone:'5550100',...address}))
  const ports = {
    'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},react:{},'next/link':{},'next/image':{},
    'lucide-react':{},'../components/Icons':{},'../lib/api':{},
    '../components/Shell':{useStore:()=>({locations,services:[]}),Page:'main'},
  }
  const out = {}
  Function('exports','require',result.outputText)(out, name=>{
    assert.ok(Object.hasOwn(ports,name),name)
    return ports[name]
  })
  return nodes(out.ContactPage({about})).filter(n=>n.type==='section').map(section=>{
    const children = nodes(section)
    const link = children.find(n=>n.type==='a' && n.props.children==='Get directions')
    assert.ok(children.some(n=>n.props.href==='tel:5550100'))
    const address = children.find(n=>n.type==='address')?.props.children
    if (!link) return {address}
    assert.equal(link.props.target,'_blank')
    assert.equal(link.props.rel,'noreferrer')
    const url = new URL(link.props.href)
    assert.equal(url.origin+url.pathname,'https://www.google.com/maps/search/')
    assert.deepEqual([...url.searchParams.keys()],['api','query'])
    assert.equal(url.searchParams.get('api'),'1')
    assert.equal(url.hash,'')
    return {address,query:url.searchParams.get('query')}
  })
}
for (const about of [false,true]) {
  const route = about ? '/about' : '/contact'
  test(route+' keeps distinct counters in the same building separate',()=>{
    const street = {address1:'10 Main',city:'Portland',region:'ME',postalCode:'04101'}
    const [a,b] = directory(about,{...street,address2:'Unit 1'},{...street,address2:'Unit 2'})
    assert.notEqual(a.query,b.query)
    assert.equal(a.query,'10 Main, Unit 1, Portland, ME, 04101')
    assert.equal(b.query,b.address)
  })
  test(route+' retains region without postal code',()=>{
    const [a,b] = directory(about,{city:'Portland',region:'ME'},{city:'Portland',region:'OR'})
    assert.equal(a.query,'Portland, ME'); assert.equal(b.query,'Portland, OR')
  })
  test(route+' keeps reserved characters inside a single search parameter',()=>{
    const [a] = directory(about,{address1:'A & B + C',address2:'Étage #3 ?a=1'})
    assert.equal(a.query,'A & B + C, Étage #3 ?a=1')
    assert.equal(a.address,a.query)
  })
  test(route+' omits blank directions without removing the counter',()=>{
    const rows = directory(about,{address1:'  ',city:null},{})
    assert.deepEqual(rows,[{address:undefined},{address:undefined}])
  })
  test(route+' preserves the complete normal street without adding an office name',()=>{
    assert.deepEqual(directory(about,{address1:'10 Main',city:'Salem'}),[{address:'10 Main, Salem',query:'10 Main, Salem'}])
  })
  test(route+' empty directory adds no destinations',()=>assert.deepEqual(directory(about),[]))
}

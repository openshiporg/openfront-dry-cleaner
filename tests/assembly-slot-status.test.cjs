// Assembly screen: the big slot number must always belong to the piece just scanned. After any failed scan the earlier
// piece's slot leaves the screen, so a garment is not hung in another order's slot.
// Real screen, scan queue, scan input and operation client. Replaced: fetch, Next, the slot form and UI primitives.
// No network or database. Run from the repository root: node --test tests/assembly-slot-status.test.cjs
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const { JSDOM } = require('jsdom')
const { window } = new JSDOM('<main></main>')
Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
if (typeof global.navigator === 'undefined') global.navigator = window.navigator
const React = require('react')
const { act, createElement: h } = React
const root = require('react-dom/client').createRoot(document.querySelector('main'))
test.after(() => { act(() => root.unmount()); window.close() })

function load(file, imports = {}) {
  const allowed = { react: React, 'react/jsx-runtime': require('react/jsx-runtime'), ...imports }
  const { outputText, diagnostics } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    fileName: file, reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  })
  assert.equal(diagnostics.length, 0)
  const out = {}
  Function('exports', 'require', outputText)(out, name => {
    assert.ok(Object.hasOwn(allowed, name), name)
    return allowed[name]
  })
  return out
}
const PLANT = 'features/platform/plant/', LIB = 'features/platform/lib/'
const ui = { Btn: props => h('button', { type: 'button', ...props }), Input: 'input', Section: ({ children }) => h('section', null, children) }
let refreshed = 0
const router = { refresh() { refreshed++ } }
const { AssemblyScreen } = load(PLANT + 'AssemblyScreen.tsx', {
  'next/link': { default: 'a' }, 'next/navigation': { useRouter: () => router },
  '../lib/ActionForm': { ActionForm: () => null }, '../lib/format': load(LIB + 'format.ts'),
  '../lib/request': load(LIB + 'request.ts'), '../lib/ui': ui,
  './ScanInput': load(PLANT + 'ScanInput.tsx', { '../lib/ui': ui }), './useScanQueue': load(PLANT + 'useScanQueue.ts'),
})

const answer = result => ({ ok: true, json: async () => ({ data: { assembleGarment: result } }) })
const slot = (slotLabel, extra) => () => answer({ success: true, error: null, data: { slotLabel, assembledCount: 1, pieceCount: 3, waiting: [], ...extra } })
const refuse = error => () => answer({ success: false, error, data: null })
let mounted = 0
async function open(replies) {
  const sent = []
  refreshed = 0
  global.fetch = async (url, { body }) => {
    const { query, variables } = JSON.parse(body)
    assert.equal(url, '/api/graphql')
    assert.match(query, /^mutation\b.*\bassembleGarment\(/)
    sent.push(variables.code)
    return replies[variables.code]()
  }
  await act(async () => root.render(h(AssemblyScreen, { key: ++mounted, data: { inUse: 0, slotCount: 9, waitingAtInspection: 0, slots: [] } })))
  const input = document.querySelector('input')
  const read = role => [...document.querySelectorAll(`[role=${role}]`)].map(node => node.textContent)
  return {
    sent, status: () => read('status').join(' | '), alerts: () => read('alert'),
    scan: code => act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, code)
      input.dispatchEvent(new window.Event('input', { bubbles: true }))
      await Promise.resolve()
      input.form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
    }),
    clearErrors: () => act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === 'Clear errors').click()),
  }
}

for (const [reason, failed, message] of [
  ['a refusal', refuse('This piece is reported damaged. See the issue on its order.'), /reported damaged/],
  ['a server error', () => ({ ok: false }), /Connection problem/],
  ['a dropped connection', () => { throw new TypeError('Failed to fetch') }, /Connection problem/],
  ['an unreadable reply', () => ({ ok: true, json: async () => { throw new SyntaxError('Unexpected end') } }), /Connection problem/],
  ['a reply without a result', () => ({ ok: true, json: async () => ({ data: null, errors: [{}] }) }), /could not be completed/],
]) test(`after ${reason}, the previous piece's slot leaves the screen`, async () => {
  const screen = await open({ 'P-1': slot('S-07'), 'P-2': failed })
  await screen.scan('P-1')
  assert.match(screen.status(), /S-07/)
  await screen.scan('P-2')
  assert.equal(screen.status(), 'No slot confirmed for P-2')
  assert.equal(screen.alerts().length, 1)
  assert.match(screen.alerts()[0], /^P-2 · /)
  assert.match(screen.alerts()[0], message)
})

test('scanning a piece again after a dropped connection shows its recorded slot', async () => {
  const replies = { 'P-2': () => { throw new TypeError('Failed to fetch') } }
  const screen = await open(replies)
  await screen.scan('P-2')
  replies['P-2'] = slot('S-08', { warning: 'This piece is already in its slot.' })
  await screen.scan('P-2')
  assert.match(screen.status(), /^Slot for P-2S-08.*already in its slot/)
})

test('while the next scan is on its way, the slot on screen names the piece it belongs to', async () => {
  let arrive
  const screen = await open({ 'P-1': slot('S-07'), 'P-2': () => new Promise(resolve => { arrive = () => resolve(slot('S-08')()) }) })
  await screen.scan('P-1')
  await screen.scan('P-2')
  assert.match(screen.status(), /^Slot for P-1S-07/)
  await act(async () => arrive())
  assert.match(screen.status(), /^Slot for P-2S-08/)
})

test('a piece recorded without a slot says so', async () => {
  const screen = await open({ 'P-3': slot(null) })
  await screen.scan('P-3')
  assert.match(screen.status(), /^Slot for P-3No slot/)
})

test('clearing errors removes a failed piece but keeps a confirmed slot', async () => {
  const screen = await open({ 'P-1': slot('S-07'), 'P-2': refuse('No piece has this code.') })
  await screen.scan('P-2')
  await screen.clearErrors()
  assert.equal(screen.status(), '')
  assert.deepEqual(screen.alerts(), [])
  await screen.scan('P-2')
  await screen.scan('P-1')
  await screen.clearErrors()
  assert.match(screen.status(), /S-07/)
  assert.deepEqual(screen.alerts(), [])
})

test('a good scan after a refused one shows its slot and order progress, and keeps the error listed', async () => {
  const screen = await open({ 'P-2': refuse('No piece has this code.'), 'P-1': slot('S-07', { assembledCount: 3, orderComplete: true, readyError: 'Order is on hold.' }) })
  await screen.scan('P-2')
  await screen.scan('P-1')
  assert.deepEqual(screen.sent, ['P-2', 'P-1'])
  assert.match(screen.status(), /S-07.*3 of 3.*Order complete: bag and rack.*Order is on hold/)
  assert.deepEqual(screen.alerts(), ['P-2 · No piece has this code.'])
  assert.equal(refreshed, 1)
})

// Order page, Hold: staff pick a reason the server accepts and type details in their own words. Typed details are recorded,
// survive a refusal, and are not carried over into lifting the hold.
// Real controls, form, operation client and setOrderHold. Replaced: fetch, Next, UI primitives and the order row.
// No network or database. Run from the repository root: node --test tests/order-hold-reason.test.cjs
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const { JSDOM } = require('jsdom')
const { window } = new JSDOM('<main></main>')
Object.assign(global, { window, document: window.document, FormData: window.FormData, IS_REACT_ACT_ENVIRONMENT: true })
if (typeof global.navigator === 'undefined') global.navigator = window.navigator
const React = require('react')
const { act, createElement: h } = React
const root = require('react-dom/client').createRoot(document.querySelector('main'))
test.after(() => { act(() => root.unmount()); window.close() })

function load(file, imports = {}) {
  const allowed = { react: React, 'react/jsx-runtime': require('react/jsx-runtime'), ...imports }
  const { outputText, diagnostics } = ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file, reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } })
  assert.equal(diagnostics.length, 0, `${file} does not parse`)
  const out = {}
  Function('exports', 'require', outputText)(out, name => { assert.ok(Object.hasOwn(allowed, name), name); return allowed[name] })
  return out
}
class CommandError extends Error {}
const row = {}, events = []
const tx = { order: { update: async ({ data }) => Object.assign(row, data) }, orderLine: { count: async () => row.waitingForms ?? 0 } }
const { setOrderHold, HOLD_REASONS } = load('features/keystone/utils/orders.ts', {
  './approvals': {}, './notify': {}, './pricing': {},
  './business': {
    CommandError, requireStaff: () => ({ userId: 'staff' }), transaction: (_prisma, work) => work({ ...tx, order: { ...tx.order, findUnique: async () => row } }),
    cleanText: (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '', orderEvent: async (_tx, event) => { events.push(event.summary) },
    locks: { order: async () => {} }, assertAtLocation() {}, assertOrderAccess() {},
  },
})
const LIB = 'features/platform/lib/', format = load(LIB + 'format.ts')
const ui = {
  ...format, inputClass: '', Input: 'input', Btn: props => h('button', { type: 'button', ...props }), Notice: ({ children }) => h('p', { role: 'status' }, children),
  Field: ({ label, children }) => h('label', null, h('span', null, label), children), Choice: props => h('select', props),
}
let refresh = () => {}
const navigation = { useRouter: () => ({ refresh: () => refresh() }) }
const { OrderControls } = load('features/platform/orders/OrderControls.tsx', {
  'next/link': { default: 'a' }, '../lib/ui': ui, '../customers/CustomerPicker': { CustomerPicker: () => null },
  '../lib/ActionForm': load(LIB + 'ActionForm.tsx', { 'next/navigation': navigation, './request': load(LIB + 'request.ts'), './ui': ui, '../lib/ui': ui }),
})

let mounted = 0
const find = selector => document.querySelector(selector)
const press = name => act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === name).click())
async function open(start = {}) {
  for (const key of Object.keys(row)) delete row[key]
  Object.assign(row, { id: 'order', status: 'in_process', onHold: false, holdReason: '', balanceAmount: 0, customer: { id: 'customer' }, ...start })
  events.length = 0
  const page = { sent: [], offline: false }
  global.fetch = async (_url, { body }) => {
    const { query, variables } = JSON.parse(body)
    assert.match(query, /\bsetOrderHold\(/)
    page.sent.push(variables)
    if (page.offline) throw new TypeError('Failed to fetch')
    const result = await setOrderHold({}, {}, variables).then(data => ({ success: true, data }), error => { if (!(error instanceof CommandError)) throw error; return { success: false, error: error.message } })
    return { ok: true, json: async () => ({ data: { setOrderHold: result } }) }
  }
  const key = ++mounted
  const show = () => root.render(h(OrderControls, { key, data: { order: { ...row }, actions: { hold: true, cancel: true, needsManager: {} } } }))
  refresh = show
  await act(async () => show())
  return page
}
const problem = () => find('[role=alert]')?.textContent ?? ''
const typed = value => { find('form input[type=text], form input:not([type])').value = value }

test('Hold offers exactly the reasons the server accepts', async () => {
  await open()
  await press('Hold')
  assert.deepEqual([...document.querySelectorAll('select[name=reason] option')].map(option => option.value).sort(), [...HOLD_REASONS].sort())
})

test('a reason typed in plain words puts the order on hold and is recorded', async () => {
  const page = await open()
  await press('Hold')
  typed('Asked about the silk lining')
  await press('Put on hold')
  assert.equal(problem(), '')
  assert.deepEqual([row.onHold, row.holdReason], [true, 'other'])
  assert.deepEqual(events, ['On hold: other. Asked about the silk lining'])
  assert.equal(page.sent.length, 1)
})

test('a chosen reason is saved as its own code', async () => {
  await open()
  await press('Hold')
  find('select[name=reason]').value = 'awaiting_customer'
  await press('Put on hold')
  assert.equal(row.holdReason, 'awaiting_customer')
  assert.deepEqual(events, ['On hold: awaiting customer'])
})

test('a refusal or lost connection keeps the reason and details, and trying again saves them once', async () => {
  const page = await open()
  await press('Hold')
  find('select[name=reason]').value = 'awaiting_customer'
  typed('Asked about the silk lining')
  for (const [fail, message] of [[() => { row.status = 'completed' }, /This order is closed/], [() => { row.status = 'in_process'; page.offline = true }, /Connection problem/]]) {
    fail()
    await press('Put on hold')
    assert.match(problem(), message)
    assert.deepEqual([find('select[name=reason]').value, find('input[name=note]').value, row.onHold], ['awaiting_customer', 'Asked about the silk lining', false])
  }
  page.offline = false
  await press('Put on hold')
  assert.equal(problem(), '')
  assert.deepEqual(events, ['On hold: awaiting customer. Asked about the silk lining'])
})

test('lifting the hold starts empty, still asks why, and records the answer', async () => {
  await open()
  await press('Hold')
  typed('Asked about the silk lining')
  await press('Put on hold')
  assert.equal(Boolean(find('select')), false)
  assert.deepEqual([find('form input').value, find('form input').required], ['', true])
  typed('Customer said yes')
  await act(async () => find('form button[type=submit]').click())
  assert.deepEqual([row.onHold, row.holdReason], [false, ''])
  assert.equal(events.at(-1), 'Hold lifted. Customer said yes')
})

test('a hold waiting for a release form still cannot be lifted, and the typed reason stays', async () => {
  await open({ onHold: true, holdReason: 'awaiting_release_form', waitingForms: 1 })
  await press('Remove hold')
  typed('Ready to go')
  await act(async () => find('form button[type=submit]').click())
  assert.match(problem(), /has not accepted the release form/)
  assert.deepEqual([row.onHold, find('form input').value], [true, 'Ready to go'])
})

test('cancelling an order still needs a typed reason', async () => {
  await open()
  await press('Cancel order')
  assert.equal(Boolean(find('select')), false)
  assert.equal(find('input[name=reason]').required, true)
})

// Exercise BookingPage, ActionForm and SlotPicker together; no network or database.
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
const find = selector => document.querySelector(selector)
let mounted = 0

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
const receipt = { orderId: 'order', ticketNumber: '123', publicToken: 'aB_9-'.repeat(6) }
receipt.trackPath = `/track/${receipt.publicToken}`
const shell = {
  Page: ({ title, children }) => h('section', null, h('h1', null, title), children),
  Notice: ({ error, children }) => h('p', { role: error ? 'alert' : 'status' }, children),
  useStore: () => null,
}
async function mount(signedIn, first) {
  const calls = []
  const api = { command: async (name, declaration, args, variables) => {
    if (name === 'myProfile') return signedIn ? { id: 'customer' } : null
    if (name === 'checkServiceArea') return { served: true }
    if (name === 'availableSlots') return { served: true, days: [{ date: '2030-01-02', slots: [{ slotId: 'slot', full: false }] }] }
    assert.equal(name, signedIn ? 'requestPickup' : 'startGuestPickup')
    calls.push(variables.input)
    if (calls.length === 1 && first instanceof Error) throw first
    return calls.length === 1 ? first : receipt
  } }
  const forms = load('features/storefront/components/Forms.tsx', {
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/input': load('components/ui/input.tsx', { '@/lib/utils': { cn: () => '' } }),
    './Shell': shell, '../lib/api': api,
    '../lib/selected-window': load('features/storefront/lib/selected-window.ts'),
  })
  const { BookingPage } = load('features/storefront/screens/BookingPage.tsx', {
    'next/link': { default: 'a' }, '../components/Consent': { SmsAgreement: () => null },
    '../components/Shell': shell, '../lib/api': api, '../components/Forms': forms,
  })
  await act(async () => root.render(h(BookingPage, { key: ++mounted })))
  for (const field of document.querySelectorAll('input[required], input[name=slotPostalCode]')) field.value = 'entry'
  find('[name=customerNote]').value = 'Side entrance'
  await act(async () => find('button[type=button]').click())
  await act(async () => find('[name=window]').click())
  return { calls, submit: () => act(async () => find('button[type=submit]').click()) }
}

for (const signedIn of [false, true]) {
  for (const [reason, first] of Object.entries({
    absent: null, incomplete: {}, blankOrder: { ...receipt, orderId: ' ' },
    blankTicket: { ...receipt, ticketNumber: ' ' }, wrongPath: { ...receipt, trackPath: '/track/other' },
    shortToken: { ...receipt, publicToken: 'short', trackPath: '/track/short' },
    truncatedByLookup: { ...receipt, publicToken: 'a'.repeat(201), trackPath: '/track/' + 'a'.repeat(201) },
    rejected: new Error('Connection interrupted'),
  })) test(`${signedIn ? 'Account' : 'Guest'}: recover ${reason} pickup receipt without a fresh key`, async () => {
    const { calls, submit } = await mount(signedIn, first)
    await submit()
    assert.equal(calls.length, 1)
    assert.ok(calls[0].idempotencyKey)
    assert.equal(find('h1').textContent, 'Pickup & delivery')
    assert.match(find('[role=alert]')?.textContent || '', /could not confirm|Connection interrupted/)
    assert.equal(find('[name=customerNote]').value, 'Side entrance')
    assert.equal(find('[name=window]').checked, true)
    assert.equal(find('button[type=submit]').disabled, false)
    await submit()
    assert.equal(calls.length, 2)
    assert.deepEqual(calls[1], calls[0])
    assert.equal(find('h1').textContent, 'Your pickup is booked')
    assert.equal(find('a').getAttribute('href'), receipt.trackPath)
    assert.match(find('a').textContent, /#123/)
  })
}
test.after(() => { act(() => root.unmount()); window.close() })

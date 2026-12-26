// Plant pages: the store selector always names the store the board and scans use, also when the store list cannot be loaded.
// Real page, shell, retry, reads, assembly screen and scan queue on React and jsdom. Replaced: the GraphQL client, fetch, Next and UI
// primitives. No network or database. Run from the repository root: node --test tests/plant-store-list.test.cjs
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
const { createRoot } = require('react-dom/client')
test.after(() => window.close())

function load(file, imports = {}) {
  const allowed = { react: React, 'react/jsx-runtime': require('react/jsx-runtime'), ...imports }
  const { outputText, diagnostics } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    fileName: file, reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  })
  assert.equal(diagnostics.length, 0, file)
  const out = {}
  Function('exports', 'require', outputText)(out, (name) => { assert.ok(Object.hasOwn(allowed, name), name); return allowed[name] })
  return out
}
const PLANT = 'features/platform/plant/', LIB = 'features/platform/lib/', SHELL = 'features/platform/shell/'
const STORES = [{ id: 's1', name: 'Main Street' }, { id: 's2', name: 'Harbor' }]
let server, refresh
const format = load(LIB + 'format.ts'), request = load(LIB + 'request.ts')
const ui = {
  Btn: (props) => h('button', { type: 'button', ...props }), Input: 'input', Section: ({ title, children }) => h('section', null, h('h2', null, title), children),
  FormatProvider: ({ children }) => children,
}
const navigation = { useRouter: () => ({ refresh: () => refresh() }) }, link = { default: 'a' }
const data = load(LIB + 'data.ts', { './request': request, '@/features/dashboard/lib/keystoneClient': { keystoneClient: async (query, { locationId }) => {
  const op = /\{ (\w+)/.exec(query)[1]
  server.reads.push([op, locationId])
  if (server.down.includes(op)) return { success: false, error: 'internal diagnostic' }
  const at = STORES.find((s) => s.id === (locationId || 's1'))
  return { success: true, data: { [op]: { success: true, error: null, data: {
    setupStatus: () => ({ locations: server.stores, locale: 'en-US', timezone: 'UTC' }),
    assemblyBoard: () => ({ locationId: at.id, locationName: at.name, inUse: 0, slotCount: 9, waitingAtInspection: 0, slots: [] }),
    plantBoard: () => ({ locationId: locationId || null, stages: [{ stage: 'tagged', pieces: 7, orders: 2, latePieces: 0, lateOrders: 0 }], late: [], dueToday: [], dueTomorrow: [] }),
  }[op]() } } }
} } })
const Retry = load(SHELL + 'Retry.tsx', { 'next/navigation': navigation, '../lib/ui': ui })
const { default: PlantPage } = load(PLANT + 'PlantPage.tsx', {
  'next/link': link, '../lib/data': data, '../lib/ui': ui, '../lib/format': format, '../shell/Retry': Retry,
  '../shell/Page': load(SHELL + 'Page.tsx', { '@/features/dashboard/components/PageContainer': { PageContainer: 'div' }, './Retry': Retry, '../lib/ui': ui }),
  './AssemblyScreen': load(PLANT + 'AssemblyScreen.tsx', {
    'next/link': link, 'next/navigation': navigation, '../lib/ActionForm': { ActionForm: () => null }, '../lib/format': format, '../lib/request': request, '../lib/ui': ui,
    './ScanInput': load(PLANT + 'ScanInput.tsx', { '../lib/ui': ui }), './useScanQueue': load(PLANT + 'useScanQueue.ts'),
  }),
  './AlterationsScreen': {}, './RackScreen': {}, './ScanScreen': {}, './TransfersScreen': {},
})

async function open(t, area, locationId, options = {}) {
  server = { down: [], stores: STORES, reads: [], scans: [], ...options }
  const root = createRoot(document.querySelector('main'))
  t.after(() => act(() => root.unmount()))
  const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((done) => setImmediate(done)) }
  // A refresh runs the server page again and reconciles it into the open one, as Next does.
  const render = async () => root.render(await PlantPage({ area, searchParams: Promise.resolve(locationId === undefined ? {} : { locationId }) }))
  refresh = () => { render() }
  global.fetch = async (_url, { body }) => {
    server.scans.push(JSON.parse(body).variables)
    return { ok: true, json: async () => ({ data: { assembleGarment: { success: true, data: { slotLabel: 'S-07', assembledCount: 1, pieceCount: 2, waiting: [] } } } }) }
  }
  await act(async () => { await render(); await settle() })
  const select = () => document.querySelector('select')
  return {
    text: () => document.body.textContent, alert: () => document.querySelector('[role=alert]')?.textContent ?? '',
    shown: () => select().selectedOptions[0].textContent,
    applied: () => new window.FormData(select().form).get('locationId'),
    options: () => [...select().options].map((o) => o.value),
    choose: (value) => act(async () => { select().value = value }),
    press: (label) => act(async () => { [...document.querySelectorAll('button')].find((b) => b.textContent === label).click(); await settle() }),
    scan: (code) => act(async () => {
      const input = document.querySelector('input')
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, code)
      input.dispatchEvent(new window.Event('input', { bubbles: true }))
      await settle()
      input.form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
      await settle()
    }),
  }
}
const LOST = /store list could not be loaded/

test('assembly without a store list still shows, applies and scans at the chosen store', async (t) => {
  const page = await open(t, 'assembly', 's2', { down: ['setupStatus'] })
  assert.equal(page.shown(), 'Harbor')
  assert.equal(page.applied(), 's2')
  assert.match(page.alert(), LOST)
  assert.doesNotMatch(page.text(), /internal diagnostic/)
  assert.match(page.text(), /Slots in use/, 'the board stays usable')
  await page.scan('P-1')
  assert.deepEqual(server.scans, [{ locationId: 's2', code: 'P-1' }])
})

test('retry brings the list back with the same store selected', async (t) => {
  const page = await open(t, 'assembly', 's2', { down: ['setupStatus'] })
  server.down = []
  await page.press('Retry')
  assert.equal(page.alert(), '')
  assert.deepEqual(page.options(), ['', 's1', 's2'])
  assert.equal(page.shown(), 'Harbor')
  assert.equal(page.applied(), 's2')
})

test('a list lost during the refresh after a scan does not move the selector, and the slot stays on screen', async (t) => {
  const page = await open(t, 'assembly', 's2')
  server.down = ['setupStatus']
  await page.scan('P-1')
  assert.match(page.alert(), LOST)
  assert.equal(page.applied(), 's2')
  assert.match(page.text(), /S-07/)
})

test('a board that does not name its store says the name is missing instead of All stores', async (t) => {
  const page = await open(t, 'plant', 's2', { down: ['setupStatus'] })
  assert.equal(page.shown(), 'Current store (name unavailable)')
  assert.equal(page.applied(), 's2')
  assert.match(page.text(), /7/)
})

test('a store missing from a loaded list stays selected, without a loading error', async (t) => {
  const page = await open(t, 'plant', 's2', { stores: [STORES[0]] })
  assert.equal(page.applied(), 's2')
  assert.deepEqual(page.options(), ['', 's2', 's1'])
  assert.equal(page.alert(), '')
})

test('no store chosen stays that way when the list fails', async (t) => {
  for (const [area, name] of [['plant', 'All stores'], ['assembly', 'Default location']]) await t.test(area, async (s) => {
    const page = await open(s, area, undefined, { down: ['setupStatus'] })
    assert.deepEqual(page.options(), [''])
    assert.equal(page.shown(), name)
    assert.match(page.alert(), LOST)
    assert.equal(server.reads.at(-1)[1], undefined)
  })
})

test('a failed board still shows its own error with Retry, not a stale board', async (t) => {
  const page = await open(t, 'assembly', 's2', { down: ['assemblyBoard'] })
  assert.equal(page.alert(), 'internal diagnostic')
  assert.doesNotMatch(page.text(), /Slots in use/)
  server.down = []
  await page.press('Retry')
  assert.match(page.text(), /Slots in use/)
  assert.equal(page.applied(), 's2')
})

test('with the list loaded nothing changes: each store once, and an unapplied choice survives a scan refresh', async (t) => {
  const page = await open(t, 'assembly', 's2')
  assert.deepEqual(page.options(), ['', 's1', 's2'])
  assert.equal(page.shown(), 'Harbor')
  assert.equal(page.alert(), '')
  await page.choose('s1')
  await page.scan('P-1')
  assert.equal(page.applied(), 's1')
  assert.deepEqual(server.scans, [{ locationId: 's2', code: 'P-1' }])
})

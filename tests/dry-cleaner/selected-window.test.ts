import assert from 'node:assert/strict'
import { test } from 'node:test'
import { requireSelectedWindow } from '../../features/storefront/lib/selected-window'

test('only forms with a slot picker need a selected time', () => {
  const form = new FormData()
  assert.doesNotThrow(() => requireSelectedWindow(form))
  form.set('slotPostalCode', '')
  assert.throws(() => requireSelectedWindow(form), /select an available time/)
  form.set('slotPostalCode', 'A1')
  form.set('window', '2030-01-01|slot-a')
  assert.doesNotThrow(() => requireSelectedWindow(form))
  form.set('slotPostalCode', 'B2')
  form.delete('window')
  assert.throws(() => requireSelectedWindow(form), /select an available time/)
  for (const value of ['', 'null', '|slot-a', '2030-01-01|', 'a|b|c']) {
    form.set('window', value)
    assert.throws(() => requireSelectedWindow(form), /select an available time/)
  }
  form.set('window', '2030-01-02|slot-b')
  assert.doesNotThrow(() => requireSelectedWindow(form))
})

test('picker needs one string with two nonblank parts; route checks stay server-side', () => {
  const form = new FormData()
  const first = '2030-01-01|slot-a'
  form.append('window', first)
  form.append('window', first)
  assert.doesNotThrow(() => requireSelectedWindow(form)) // not a picker
  form.set('slotPostalCode', 'A1')
  assert.throws(() => requireSelectedWindow(form), /select an available time/)
  form.set('window', first)
  form.append('window', '2030-01-02|slot-b')
  assert.throws(() => requireSelectedWindow(form), /select an available time/)
  for (const value of ['   |slot-a', '2030-01-01|\t ', '\n|\u00a0']) {
    form.set('window', value)
    assert.throws(() => requireSelectedWindow(form), /select an available time/)
  }
  form.set('window', new Blob(['2030-01-01|slot-a']))
  assert.throws(() => requireSelectedWindow(form), /select an available time/)
  form.set('window', first)
  form.set('slotPostalCode', 'B2')
  assert.doesNotThrow(() => requireSelectedWindow(form))
  assert.deepEqual(form.getAll('window'), [first])
})

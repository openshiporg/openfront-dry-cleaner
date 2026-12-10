import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { after, before, test } from 'node:test'

import Iron from '@hapi/iron'
// @ts-ignore: the package ships no types for this file
import Upload from 'graphql-upload/Upload.js'

import { CUSTOMER_ROLE, PLANT_ROLE } from '../../features/keystone/access'
import { serveFile } from '../../features/keystone/api/files'
import { printPage } from '../../features/keystone/api/print'
import { keystoneContext } from '../../features/keystone/context'
import { uploadDir } from '../../features/keystone/lib/storage'
import { adjustCredit } from '../../features/keystone/utils/credit'
import { mergeCustomers } from '../../features/keystone/utils/customers'
import { createCounterOrder, reassignOrderCustomer, setOrderHold } from '../../features/keystone/utils/orders'
import { recordPayment } from '../../features/keystone/utils/payments'
import { addOrderPhoto, removeOrderPhoto, type FileStore } from '../../features/keystone/utils/photos'
import { alterationQueue, assembleGarment, assemblyBoard, createTransfer, departTransfer, emptyAssemblySlot, outsourceBoard, plantBoard, receiveBack, receiveTransfer, scanGarments, sendBackGarment, sendOut, setAlterationTask, transferBoard } from '../../features/keystone/utils/plant'
import { markReady, startProcessing } from '../../features/keystone/utils/workflow'
import { key, makeCustomer, makeStaff, makeStore, order, prisma, type Store } from './helpers'

/**
 * Milestone 4: pieces through the plant in garment-tracking mode, assembly
 * slots, transfers between a store and its plant, outside vendors, the
 * alteration queue; and the counter commands and routes that had no test yet
 * (hold, reassign, merge, tag and receipt pages, order photos).
 */

let store: Store
let plant: Awaited<ReturnType<typeof makeStaff>>
before(async () => { store = await makeStore({}, { trackingLevel: 'garment', autoChargeOnReady: 'never' }); plant = await makeStaff(PLANT_ROLE, [store.locationId]) })
after(async () => { await prisma.$disconnect() })

type Created = { orderId: string; ticketNumber: string; totalAmount: number }
const newOrder = async (customerId: string, lines: Array<Record<string, unknown>>) => (await createCounterOrder(prisma, store.counter.session, { customerId, locationId: store.locationId, lines: lines as never, idempotencyKey: key() })) as Created
const piece = (name: string, quantity = 1) => ({ productId: store.product(name).id, quantity })
const code = (o: Created, n: number) => `${o.ticketNumber}-${String(n).padStart(2, '0')}`
const stages = async (orderId: string) => Object.fromEntries((await prisma.garment.findMany({ where: { orderId } })).map((g) => [g.code.slice(-2), g.stage]))
const cookieFor = async (userId: string) => `keystonejs-session=${await Iron.seal({ listKey: 'User', itemId: userId }, process.env.SESSION_SECRET!, Iron.defaults)}`

test('garment mode: pieces are scanned through the stages, sent back, assembled into a slot, and the last piece makes the order ready', async () => {
  const c = await makeCustomer(store)
  const o = await newOrder(c.id, [piece('Dress', 2), piece('Tie')])
  const all = [1, 2, 3].map((n) => code(o, n))

  const first = await scanGarments(prisma, plant.session, { stage: 'cleaning', codes: [...all, 'NO-SUCH-PIECE', all[0].toLowerCase()] })
  assert.equal(first.moved, 3)
  assert.equal(first.refused, 1)
  assert.equal(first.results.find((r) => r.code === 'NO-SUCH-PIECE')!.error, 'No piece has this code.')
  let now = await order(o.orderId)
  assert.equal(now.status, 'in_process', 'the first scan starts the order')
  assert.deepEqual(now.events.filter((e) => e.kind === 'status').map((e) => e.toStatus).sort(), ['in_process', 'received'], 'three scans start the order once')
  await assert.rejects(markReady(prisma, store.counter.session, { orderIds: [o.orderId] }), /not assembled yet/)

  const pressed = await scanGarments(prisma, plant.session, { stage: 'pressing', mode: 'complete', codes: [all[0]] })
  assert.equal(pressed.toStage, 'inspection')
  assert.equal((await prisma.garment.findUniqueOrThrow({ where: { code: all[0] } })).pressedById, plant.user.id)
  const backwards = await scanGarments(prisma, plant.session, { stage: 'cleaning', codes: [all[0]] })
  assert.match(backwards.results[0].error!, /already at inspection/)
  // A customer login cannot scan.
  const login = await makeStaff(CUSTOMER_ROLE)
  await assert.rejects(scanGarments(prisma, login.session, { stage: 'cleaning', codes: all }), /does not allow/)

  const back = await sendBackGarment(prisma, plant.session, { code: all[0], reason: 'press' })
  assert.equal(back.stage, 'redo')
  assert.equal(back.redoCount, 1)
  await assert.rejects(sendBackGarment(prisma, plant.session, { code: all[0], reason: 'press' }), /already been sent back/)
  await assert.rejects(sendBackGarment(prisma, plant.session, { code: all[1], reason: 'because' }), /Choose why/)
  await assert.rejects(assembleGarment(prisma, plant.session, { code: all[0] }), /sent back/)
  await scanGarments(prisma, plant.session, { stage: 'pressing', mode: 'complete', codes: [all[0]] })

  const a1 = await assembleGarment(prisma, plant.session, { code: all[0] })
  assert.deepEqual([a1.slotNumber, a1.assembledCount, a1.pieceCount, a1.orderComplete], [1, 1, 3, false])
  // The same piece scanned twice at the same moment is in the slot once.
  const twice = await Promise.all([1, 2].map(() => assembleGarment(prisma, plant.session, { code: all[1] })))
  assert.equal(twice.filter((t) => t.replayed).length, 1)
  assert.equal(twice.find((t) => !t.replayed)!.warning, 'Skipped from cleaning.')
  assert.equal((await prisma.assemblySlot.findFirstOrThrow({ where: { orderId: o.orderId } })).pieceCount, 2)
  const board = await assemblyBoard(prisma, plant.session, {})
  assert.deepEqual([board.slots.length, board.slots[0].assembledCount, board.slots[0].waiting.length], [1, 2, 1])

  const last = await assembleGarment(prisma, plant.session, { code: all[2] })
  assert.equal(last.orderComplete, true)
  assert.equal(last.ready, true)
  now = await order(o.orderId)
  assert.equal(now.status, 'ready')
  assert.deepEqual(await stages(o.orderId), { '01': 'racked', '02': 'racked', '03': 'racked' })
  assert.equal(await prisma.assemblySlot.count({ where: { orderId: o.orderId } }), 0, 'the slot is free again')
  await assert.rejects(sendBackGarment(prisma, plant.session, { code: all[0], reason: 'press' }), /marked ready/)

  // Invariant 11 for pieces: every stage change is one event with who did it.
  const events = await prisma.garmentEvent.findMany({ where: { orderId: o.orderId }, orderBy: { at: 'asc' } })
  assert.ok(events.every((e) => e.actorId))
  for (const g of now.garments) {
    const mine = events.filter((e) => e.garmentId === g.id && e.mode !== 'create')
    assert.equal(mine.at(-1)!.toStage, 'racked')
    for (let i = 1; i < mine.length; i++) assert.equal(mine[i].fromStage, mine[i - 1].toStage)
  }
  assert.equal(events.filter((e) => e.mode === 'send_back').length, 1)
})

test('assembly slots: one order per slot, overflow to a second slot, no slot is handed out twice, a slot can be emptied', async () => {
  await prisma.storeSettings.update({ where: { id: 1 }, data: { autoReadyWhenAssembled: false } })
  await prisma.location.update({ where: { id: store.locationId }, data: { assemblySlotCount: 2, assemblyPiecesPerSlot: 2 } })
  const c = await makeCustomer(store)
  const [a, b] = [await newOrder(c.id, [piece('Tie', 3)]), await newOrder(c.id, [piece('Tie')])]
  const [a1, b1] = await Promise.all([assembleGarment(prisma, plant.session, { code: code(a, 1) }), assembleGarment(prisma, plant.session, { code: code(b, 1) })])
  assert.deepEqual([a1.slotNumber, b1.slotNumber].sort(), [1, 2])
  assert.equal(b1.orderComplete, true)
  assert.equal(b1.ready, false, 'the store setting is off, so ready stays a separate step')
  assert.equal((await assembleGarment(prisma, plant.session, { code: code(a, 2) })).slotNumber, a1.slotNumber)
  await assert.rejects(assembleGarment(prisma, plant.session, { code: code(a, 3) }), /Every assembly slot is in use/)
  assert.equal((await stages(a.orderId))['03'], 'tagged')

  // Order B is bagged and its slot emptied: its piece stays assembled.
  const emptied = await emptyAssemblySlot(prisma, plant.session, { number: b1.slotNumber })
  assert.equal(emptied.piecesReturned, 0)
  assert.equal((await stages(b.orderId))['01'], 'assembled')
  const a3 = await assembleGarment(prisma, plant.session, { code: code(a, 3) })
  assert.equal(a3.slotNumber, b1.slotNumber)
  assert.equal(a3.orderComplete, true)
  assert.deepEqual(a3.slots.map((s) => s.pieceCount).sort(), [1, 2])
  // Emptying a slot of an order still gathering sends its pieces back to inspection.
  const d = await newOrder(c.id, [piece('Tie', 2)])
  await markReady(prisma, store.counter.session, { orderIds: [a.orderId, b.orderId] })
  const d1 = await assembleGarment(prisma, plant.session, { code: code(d, 1) })
  assert.equal((await emptyAssemblySlot(prisma, plant.session, { slotId: d1.slotId })).piecesReturned, 1)
  assert.equal((await stages(d.orderId))['01'], 'inspection')
  assert.equal(await prisma.assemblySlot.count({ where: { OR: [{ orderId: { not: null } }, { pieceCount: { gt: 0 } }] } }), 0)

  const pb = await plantBoard(prisma, plant.session, {})
  assert.equal(pb.stages.find((s) => s.stage === 'inspection')!.pieces, 1)
  assert.equal(pb.stages.find((s) => s.stage === 'tagged')!.pieces, 1)
  await prisma.storeSettings.update({ where: { id: 1 }, data: { autoReadyWhenAssembled: true } })
  await prisma.location.update({ where: { id: store.locationId }, data: { assemblySlotCount: 60, assemblyPiecesPerSlot: 5 } })
})

test('transfers: a batch leaves for the plant and is counted in; a short count needs a note; the order is ready only back at its store', async () => {
  const plantSite = await prisma.location.create({ data: { name: 'Canal Street Plant', code: 'CP', kind: 'plant' } })
  await prisma.location.update({ where: { id: store.locationId }, data: { processingLocationId: plantSite.id } })
  const plantStaff = await makeStaff(PLANT_ROLE, [plantSite.id])
  const c = await makeCustomer(store)
  const o = await newOrder(c.id, [piece('Dress', 2)])
  assert.equal((await order(o.orderId)).processingLocationId, plantSite.id)
  const waiting = await transferBoard(prisma, store.counter.session, { locationId: store.locationId })
  assert.ok(waiting.waitingForPlant.some((w) => w.orderId === o.orderId))

  const out = await createTransfer(prisma, store.counter.session, { orderIds: [o.orderId], toLocationId: plantSite.id, fromLocationId: store.locationId })
  assert.deepEqual([out.direction, out.pieceCount, out.status], ['to_plant', 2, 'open'])
  await assert.rejects(createTransfer(prisma, store.counter.session, { orderIds: [o.orderId], toLocationId: plantSite.id, fromLocationId: store.locationId }), /already on transfer/)
  await assert.rejects(receiveTransfer(prisma, plantStaff.session, { transferId: out.transferId, pieceCount: 2 }), /has not left yet/)
  const left = await Promise.allSettled([1, 2].map(() => departTransfer(prisma, store.counter.session, { transferId: out.transferId })))
  assert.equal(left.filter((l) => l.status === 'fulfilled').length, 1)
  assert.deepEqual(await stages(o.orderId), { '01': 'to_plant', '02': 'to_plant' })

  await assert.rejects(receiveTransfer(prisma, plantStaff.session, { transferId: out.transferId, pieceCount: 1 }), /does not match/)
  const got = await receiveTransfer(prisma, plantStaff.session, { transferId: out.transferId, pieceCount: 1, orders: [{ orderId: o.orderId, pieceCount: 1 }], note: 'One dress not in the bag' })
  assert.equal(got.discrepancies.length, 2)
  await assert.rejects(receiveTransfer(prisma, plantStaff.session, { transferId: out.transferId, pieceCount: 2 }), /already been received/)
  let now = await order(o.orderId)
  assert.equal(now.currentLocationId, plantSite.id)
  assert.ok(now.garments.every((g) => g.stage === 'at_plant' && g.locationId === plantSite.id))
  assert.ok(now.events.some((e) => /counted 1 of 2/.test(e.summary)))

  await scanGarments(prisma, plantStaff.session, { stage: 'inspection', codes: [code(o, 1), code(o, 2)], locationId: plantSite.id })
  await assembleGarment(prisma, plantStaff.session, { code: code(o, 1), locationId: plantSite.id })
  const done = await assembleGarment(prisma, plantStaff.session, { code: code(o, 2), locationId: plantSite.id })
  assert.equal(done.orderComplete, true)
  assert.equal(done.ready, false, 'assembled at the plant: ready happens at the store')
  await assert.rejects(markReady(prisma, store.counter.session, { orderIds: [o.orderId] }), /not back at its store/)
  assert.ok((await transferBoard(prisma, plantStaff.session, { locationId: plantSite.id })).waitingForStore.some((w) => w.orderId === o.orderId))

  const home = await createTransfer(prisma, plantStaff.session, { orderIds: [o.orderId], toLocationId: store.locationId, fromLocationId: plantSite.id })
  assert.equal(home.direction, 'to_store')
  await departTransfer(prisma, plantStaff.session, { transferId: home.transferId })
  assert.equal(await prisma.assemblySlot.count({ where: { orderId: o.orderId } }), 0, 'pieces on the road hold no slot')
  await receiveTransfer(prisma, store.counter.session, { transferId: home.transferId, pieceCount: 2 })
  assert.deepEqual(await stages(o.orderId), { '01': 'at_store', '02': 'at_store' })
  await markReady(prisma, store.counter.session, { orderIds: [o.orderId], rackLabel: 'B4' })
  now = await order(o.orderId)
  assert.equal(now.status, 'ready')
  assert.equal(now.currentLocationId, store.locationId)
  assert.notEqual(out.number, home.number)
  await prisma.location.update({ where: { id: store.locationId }, data: { processingLocationId: null } })
})

test('outside vendors and alterations: a piece out with a vendor blocks ready until it is back; the tailor works a queue', async () => {
  const vendor = await prisma.outsourceVendor.create({ data: { name: 'Northside Leather Care', typicalDays: 10 } })
  const c = await makeCustomer(store)
  const o = await newOrder(c.id, [piece('Dress'), { productId: store.product('Hem pants').id, quantity: 1, tasks: [{ name: 'Hem', detail: 'Take up 2 cm, keep the original hem' }] }])
  const sent = await sendOut(prisma, plant.session, { codes: [code(o, 1)], vendorId: vendor.id, vendorReference: 'NL-2291' })
  assert.equal(sent.status, 'out')
  assert.equal(Math.round((sent.dueBackAt!.getTime() - Date.now()) / 86_400_000), 10)
  await assert.rejects(sendOut(prisma, plant.session, { codes: [code(o, 1)], vendorId: vendor.id }), /already with a vendor/)
  assert.match((await scanGarments(prisma, plant.session, { stage: 'pressing', codes: [code(o, 1)] })).results[0].error!, /outside vendor/)
  await assembleGarment(prisma, plant.session, { code: code(o, 2) })
  await assert.rejects(markReady(prisma, store.counter.session, { orderIds: [o.orderId] }), /outside vendor/)
  const board = await outsourceBoard(prisma, plant.session, {})
  assert.deepEqual([board.jobs.length, board.jobs[0].overdue, board.jobs[0].pieces[0].ticketNumber], [1, false, o.ticketNumber])

  const back = await receiveBack(prisma, plant.session, { jobId: sent.jobId, costAmount: 1800 })
  assert.deepEqual([back.status, back.received, back.stillOut], ['returned', 1, 0])
  await assert.rejects(receiveBack(prisma, plant.session, { jobId: sent.jobId }), /already closed/)
  assert.equal((await stages(o.orderId))['01'], 'inspection')
  assert.equal((await outsourceBoard(prisma, plant.session, {})).jobs.length, 0)

  const queue = await alterationQueue(prisma, plant.session, {})
  const task = queue.tasks.find((t) => t.orderId === o.orderId)!
  assert.deepEqual([task.name, task.status, task.ticketNumber], ['Hem', 'todo', o.ticketNumber])
  const started = await setAlterationTask(prisma, plant.session, { taskId: task.id, status: 'in_progress' })
  assert.equal(started.assignedToId, plant.user.id)
  assert.equal((await alterationQueue(prisma, plant.session, { mine: true })).tasks.length, 1)
  await assert.rejects(setAlterationTask(prisma, plant.session, { taskId: task.id, status: 'cancelled' }), /Take the alteration off the order/)
  const finished = await setAlterationTask(prisma, plant.session, { taskId: task.id, status: 'done' })
  assert.ok(finished.doneAt)
  assert.equal(finished.openTasksOnOrder, 0)
  assert.equal((await alterationQueue(prisma, plant.session, {})).tasks.some((t) => t.id === task.id), false)
})

test('hold, reassign and merge: a held order does not move; the customer on a ticket changes only with a manager and before any payment', async () => {
  const [c1, c2] = [await makeCustomer(store), await makeCustomer(store)]
  const o = await newOrder(c1.id, [piece('Dress')])
  await assert.rejects(setOrderHold(prisma, store.counter.session, { orderId: o.orderId, onHold: true, reason: 'no_reason' }), /Choose why/)
  assert.equal((await setOrderHold(prisma, store.counter.session, { orderId: o.orderId, onHold: true, reason: 'awaiting_customer', note: 'Asked about the silk lining' })).onHold, true)
  await assert.rejects(startProcessing(prisma, store.counter.session, { orderIds: [o.orderId] }), /on hold \(awaiting customer\)/)
  assert.match((await scanGarments(prisma, plant.session, { stage: 'cleaning', codes: [code(o, 1)] })).results[0].error!, /on hold/)
  await setOrderHold(prisma, store.counter.session, { orderId: o.orderId, onHold: false })
  let now = await order(o.orderId)
  assert.equal(now.onHold, false)
  assert.equal(now.status, 'received')
  assert.equal(now.events.filter((e) => e.kind === 'hold').length, 2)

  await assert.rejects(reassignOrderCustomer(prisma, store.counter.session, { orderId: o.orderId, customerId: c2.id, reason: 'Wrong Reyes picked at the counter' }), /manager must approve/)
  await assert.rejects(reassignOrderCustomer(prisma, store.manager.session, { orderId: o.orderId, customerId: c2.id, reason: '' }), /Say why/)
  await reassignOrderCustomer(prisma, store.manager.session, { orderId: o.orderId, customerId: c2.id, reason: 'Wrong Reyes picked at the counter' })
  now = await order(o.orderId)
  assert.equal(now.customerId, c2.id)
  assert.equal(now.totalAmount, o.totalAmount)
  assert.equal(now.events.filter((e) => e.kind === 'customer').length, 1)
  assert.deepEqual((await prisma.customer.findMany({ where: { id: { in: [c1.id, c2.id] } }, orderBy: { orderCount: 'asc' } })).map((c) => [c.id, c.orderCount]), [[c1.id, 0], [c2.id, 1]])
  await recordPayment(prisma, store.counter.session, { orderIds: [o.orderId], tender: 'cash', amount: 500, idempotencyKey: key() })
  await assert.rejects(reassignOrderCustomer(prisma, store.manager.session, { orderId: o.orderId, customerId: c1.id, reason: 'Back again' }), /has a payment/)

  // Merge: c2 (with the order and a payment) is the duplicate of c1.
  await adjustCredit(prisma, store.manager.session, { customerId: c2.id, amount: 700, kind: 'goodwill', reason: 'Late order last month', idempotencyKey: key() })
  await assert.rejects(mergeCustomers(prisma, store.counter.session, { keepId: c1.id, mergeId: c2.id }), /manager must approve/)
  await assert.rejects(mergeCustomers(prisma, store.manager.session, { keepId: c1.id, mergeId: c1.id }), /two different customers/)
  await mergeCustomers(prisma, store.manager.session, { keepId: c1.id, mergeId: c2.id })
  const [kept, gone] = [await prisma.customer.findUniqueOrThrow({ where: { id: c1.id } }), await prisma.customer.findUniqueOrThrow({ where: { id: c2.id } })]
  assert.deepEqual([kept.creditBalanceAmount, kept.orderCount, gone.isActive, gone.mergedIntoId, gone.creditBalanceAmount, gone.phone], [700, 1, false, c1.id, 0, ''])
  assert.equal((await order(o.orderId)).customerId, c1.id)
  assert.equal((await prisma.creditEntry.aggregate({ where: { customerId: c1.id }, _sum: { amount: true } }))._sum.amount, 700)
  assert.equal(await prisma.payment.count({ where: { customerId: c2.id } }), 0)
  assert.equal(await prisma.auditEvent.count({ where: { action: 'customer_merge', subjectId: c1.id } }), 1)
  await assert.rejects(mergeCustomers(prisma, store.manager.session, { keepId: c1.id, mergeId: c2.id }), /not found/)
})

test('tag and receipt pages, and order photos: staff by sign-in, the customer by the order link, nobody else', async () => {
  const c = await makeCustomer(store)
  const o = await newOrder(c.id, [piece('Dress', 2)])
  const other = await newOrder((await makeCustomer(store)).id, [piece('Tie')])
  const [mine, theirs] = [await order(o.orderId), await order(other.orderId)]
  const paid = await recordPayment(prisma, store.counter.session, { orderIds: [o.orderId], tender: 'cash', idempotencyKey: key() })
  const staff = { cookie: await cookieFor(store.counter.user.id) }
  const login = await makeStaff(CUSTOMER_ROLE)
  const visitor = { cookie: await cookieFor(login.user.id) }
  const at = 'https://harborcleaners.invalid/api'
  const get = (fn: typeof printPage, kind: string, id: string, query = '', headers: Record<string, string> = {}) => fn(new Request(`${at}/${kind}/${id}${query}`, { headers }), kind, id)

  const tags = await get(printPage, 'tags', o.orderId, '', staff)
  assert.equal(tags.status, 200)
  const html = await tags.text()
  assert.ok(html.includes(code(o, 1)) && html.includes(code(o, 2)))
  assert.equal(html.match(/<svg/g)?.length, 2, 'one barcode per piece')
  assert.match(tags.headers.get('content-security-policy') || '', /default-src 'none'/)
  const one = await (await get(printPage, 'tags', o.orderId, `?piece=${code(o, 2)}`, staff)).text()
  assert.ok(one.includes(code(o, 2)) && !one.includes(code(o, 1)))
  assert.equal((await get(printPage, 'tags', o.orderId)).status, 404)
  assert.equal((await get(printPage, 'tags', o.orderId, '', visitor)).status, 404)
  assert.equal((await get(printPage, 'tags', o.orderId, `?token=${mine.publicToken}`)).status, 404)

  const receipt = await get(printPage, 'receipt', paid.paymentId, '', staff)
  assert.equal(receipt.status, 200)
  const text = await receipt.text()
  assert.ok(text.includes(paid.number) && text.includes(o.ticketNumber) && text.includes('Paid by cash'))
  assert.equal((await get(printPage, 'receipt', paid.paymentId, `?token=${mine.publicToken}`)).status, 200)
  assert.equal((await get(printPage, 'receipt', paid.paymentId, `?token=${theirs.publicToken}`)).status, 404)
  assert.equal((await get(printPage, 'receipt', paid.paymentId)).status, 404)
  assert.equal((await get(printPage, 'receipt', paid.paymentId, '', visitor)).status, 404)

  // Photos. A real 1x1 PNG; the file store is the one the server uses.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
  const files = keystoneContext.sudo().files('dc_files') as FileStore
  const stored = () => readdirSync(uploadDir()).length
  const before = (() => { try { return stored() } catch { return 0 } })()
  await assert.rejects(addOrderPhoto(prisma, login.session, { orderId: o.orderId, image: png }, files), /does not allow/)
  await assert.rejects(addOrderPhoto(prisma, store.counter.session, { orderId: o.orderId, image: Buffer.from('<script>alert(1)</script>') }, files), /not a photo/)
  await assert.rejects(addOrderPhoto(prisma, store.counter.session, { orderId: o.orderId, garmentId: theirs.garments[0].id, image: png }, files), /not on this order/)
  assert.equal((() => { try { return stored() } catch { return 0 } })(), before, 'a refused photo leaves no file behind')
  const photo = await addOrderPhoto(prisma, store.counter.session, { orderId: o.orderId, kind: 'intake', garmentId: mine.garments[0].id, image: png }, files)
  assert.deepEqual([photo.contentType, photo.size, photo.url], ['image/png', png.length, `/api/files/order-photo/${photo.photoId}`])

  const seen = await get(serveFile, 'order-photo', photo.photoId, '', staff)
  assert.equal(seen.status, 200)
  assert.equal(seen.headers.get('content-type'), 'image/png')
  assert.ok(Buffer.from(await seen.arrayBuffer()).equals(png))
  assert.equal((await get(serveFile, 'order-photo', photo.photoId, `?token=${mine.publicToken}`)).status, 200)
  assert.equal((await get(serveFile, 'order-photo', photo.photoId, `?token=${theirs.publicToken}`)).status, 404)
  assert.equal((await get(serveFile, 'order-photo', photo.photoId)).status, 404)
  assert.equal((await get(serveFile, 'order-photo', photo.photoId, '', visitor)).status, 404)

  // The same command through GraphQL with an uploaded file.
  const upload = new Upload()
  const { Readable } = await import('node:stream')
  upload.resolve({ createReadStream: () => Readable.from([png]), filename: 'IMG_0412.png', mimetype: 'image/png', encoding: '7bit' })
  const sent = (await keystoneContext.withSession(store.counter.session).graphql.raw({ query: `mutation($orderId: ID!, $image: Upload!) { addOrderPhoto(orderId: $orderId, kind: "damage", image: $image) { success error data } }`, variables: { orderId: o.orderId, image: upload } })) as { errors?: unknown; data: { addOrderPhoto: { success: boolean; error: string | null; data: { photoId: string } } } }
  assert.equal(sent.errors, undefined)
  assert.equal(sent.data.addOrderPhoto.error, null)
  assert.equal(await prisma.orderPhoto.count({ where: { orderId: o.orderId } }), 2)
  // No generic read of the stored file name, even for the owner.
  const generic = await keystoneContext.withSession(store.owner.session).graphql.raw({ query: `query($id: ID!) { orderPhoto(where: { id: $id }) { id image { url } } }`, variables: { id: photo.photoId } })
  assert.ok(generic.errors?.length || (generic.data as { orderPhoto: { image: unknown } | null }).orderPhoto?.image == null)

  assert.deepEqual(await removeOrderPhoto(prisma, store.counter.session, { photoId: photo.photoId }, files), { photoId: photo.photoId, removed: true })
  assert.equal((await get(serveFile, 'order-photo', photo.photoId, '', staff)).status, 404)
  assert.equal(stored(), before + 1, 'the removed photo is gone from storage; the second one remains')
})

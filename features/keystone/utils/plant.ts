import type { Garment, Order, Prisma, PrismaClient } from '@prisma/client'

import { sessionLocationIds, type Session } from '../access'
import { CommandError, addDays, assertAtLocation, businessDay, cleanText, getSettings, guarded, idList, locks, moveOrder, nextNumber, orderEvent, requireStaff, resolveLocation, transaction, wholeAmount, wholeNumber, type Actor, type Json, type Tx } from './business'
import { assertAtOrderLocation } from './orders'
import { DONE_STAGES, markReady } from './workflow'

/**
 * Plant work (dossier 3.2): scanning pieces through the stages, sending a
 * piece back, assembling orders into slots, moving work between a store and
 * its plant, work sent to outside vendors, and the alteration queue. Every
 * stage change writes one `GarmentEvent` with who did it.
 */

/** The line a piece travels, in order. */
export const STAGE_LINE = ['tagged', 'to_plant', 'at_plant', 'cleaning', 'pressing', 'inspection', 'assembled', 'racked', 'to_store', 'at_store', 'released'] as const
/** Stages a person picks on the scan screen. Assembly has its own screen; transfers move the travel stages. */
export const SCAN_STAGES = ['at_plant', 'cleaning', 'pressing', 'inspection', 'racked', 'at_store'] as const
export const SEND_BACK_REASONS = ['stain_remains', 'press', 'crease', 'button', 'other'] as const
const WORK_ROLES = ['canWorkPlant', 'canManageOrders'] as const
const say = (value: string) => value.replace(/_/g, ' ')
const rank = (stage: string) => (STAGE_LINE as readonly string[]).indexOf(stage)
const codeOf = (value: unknown) => cleanText(value, 40).toUpperCase()

function codeList(value: unknown, max = 200) {
  const codes = [...new Set((Array.isArray(value) ? value : [value]).map(codeOf).filter(Boolean))]
  if (!codes.length) throw new CommandError('Scan or type a piece code.')
  if (codes.length > max) throw new CommandError(`Scan at most ${max} pieces at a time.`)
  return codes
}

const byCodes = (codes: string[]): Prisma.GarmentWhereInput => ({ OR: [{ code: { in: codes } }, { labelCode: { in: codes } }] })
const pick = (garments: Garment[], code: string) => garments.find((g) => g.code.toUpperCase() === code) ?? garments.find((g) => g.labelCode && g.labelCode.toUpperCase() === code)

/** Work on a piece means its order is being processed: the first scan starts it. */
async function ensureInProcess(tx: Tx, order: Order, actor: Actor) {
  if (order.status === 'in_process') return
  if (order.status !== 'received') throw new CommandError(`Order ${order.ticketNumber} is ${say(order.status)}.`)
  if (order.needsDetail) throw new CommandError(`Order ${order.ticketNumber} must be detailed first.`)
  if (order.onHold) throw new CommandError(`Order ${order.ticketNumber} is on hold (${say(order.holdReason)}).`)
  await moveOrder(tx, order, 'in_process', { summary: 'Processing started', actorId: actor.userId })
  order.status = 'in_process'
}

/** Takes pieces out of their assembly slots and keeps the slot counts true. */
async function leaveSlots(tx: Tx, garments: Array<Pick<Garment, 'id' | 'assemblySlotId'>>) {
  const perSlot = new Map<string, number>()
  for (const g of garments) if (g.assemblySlotId) perSlot.set(g.assemblySlotId, (perSlot.get(g.assemblySlotId) ?? 0) + 1)
  for (const [slotId, n] of perSlot) {
    const slot = await tx.assemblySlot.findUnique({ where: { id: slotId } })
    if (!slot) continue
    const left = Math.max(0, slot.pieceCount - n)
    await tx.assemblySlot.update({ where: { id: slotId }, data: left ? { pieceCount: left, status: 'filling' } : { pieceCount: 0, status: 'empty', orderId: null } })
  }
}

type Move = { garment: Garment; to: string; mode: string; reason?: string; locationId?: string | null; data?: Prisma.GarmentUncheckedUpdateManyInput }

/** The one writer of garment stages in this file: the row and its event together. */
async function moveGarments(tx: Tx, actor: Actor, moves: Move[]) {
  if (!moves.length) return
  const now = new Date()
  await leaveSlots(tx, moves.filter((m) => m.to !== 'assembled').map((m) => m.garment))
  for (const m of moves) {
    await tx.garment.update({ where: { id: m.garment.id }, data: { stage: m.to, lastScannedAt: now, lastScannedById: actor.userId, ...(m.locationId ? { locationId: m.locationId } : {}), ...(m.to !== 'assembled' ? { assemblySlotId: null } : {}), ...(m.data ?? {}) } })
  }
  await tx.garmentEvent.createMany({ data: moves.map((m) => ({ garmentId: m.garment.id, orderId: m.garment.orderId, fromStage: m.garment.stage, toStage: m.to, mode: m.mode, locationId: m.locationId ?? m.garment.locationId, actorId: actor.userId, reason: (m.reason ?? '').slice(0, 300), at: now })) })
}

async function lockByCodes(tx: Tx, session: Session | undefined, codes: string[]) {
  const seen = await tx.garment.findMany({ where: byCodes(codes), select: { orderId: true }, take: 1000 })
  const orderIds = [...new Set(seen.map((g) => g.orderId))]
  await locks.orders(tx, orderIds)
  const [garments, orders] = await Promise.all([tx.garment.findMany({ where: byCodes(codes), take: 1000 }), tx.order.findMany({ where: { id: { in: orderIds } } })])
  const order = (g: Garment) => {
    const o = orders.find((x) => x.id === g.orderId)!
    assertAtOrderLocation(session, o)
    return o
  }
  return { garments, order }
}

export type ScanResult = { code: string; ok: boolean; error: string | null; warning: string | null; garmentId: string | null; orderId: string | null; ticketNumber: string | null; description: string; fromStage: string | null; toStage: string | null; piece: string | null }

/**
 * Scan pieces at a stage. "begin" puts the piece in the stage; "complete"
 * finishes it there and moves it on (cleaning to pressing, pressing to
 * inspection). Skipping stages is allowed and shows in the piece's history.
 * Each code is answered on its own, so one bad scan does not lose the others.
 */
export async function scanGarments(prisma: PrismaClient, session: Session | undefined, input: { stage: string; mode?: string | null; codes: string[]; locationId?: string | null }) {
  const actor = requireStaff(session, ...WORK_ROLES, 'canDrive')
  const stage = cleanText(input.stage, 20)
  if (!(SCAN_STAGES as readonly string[]).includes(stage)) throw new CommandError('Choose a stage to scan at.')
  const mode = input.mode === 'complete' ? 'complete' : 'begin'
  const codes = codeList(input.codes)
  return transaction(prisma, async (tx) => {
    const location = await resolveLocation(tx, session, input.locationId)
    const { garments, order } = await lockByCodes(tx, session, codes)
    const to = mode === 'complete' && stage === 'cleaning' ? 'pressing' : mode === 'complete' && stage === 'pressing' ? 'inspection' : stage
    const results: ScanResult[] = []
    const moves: Move[] = []
    const done = new Set<string>()
    for (const code of codes) {
      const g = pick(garments, code)
      const base = { code, garmentId: g?.id ?? null, orderId: g?.orderId ?? null, ticketNumber: null as string | null, description: g?.description ?? '', fromStage: g?.stage ?? null, toStage: null as string | null, piece: g ? g.code : null, warning: null as string | null }
      const refuse = (error: string) => results.push({ ...base, ok: false, error })
      if (!g) { refuse('No piece has this code.'); continue }
      if (done.has(g.id)) { refuse('Scanned twice in this batch.'); continue }
      try {
        const o = order(g)
        base.ticketNumber = o.ticketNumber
        if (['released', 'cancelled'].includes(g.stage)) throw new CommandError(g.stage === 'released' ? 'This piece has been handed back to the customer.' : 'This piece was taken off its order.')
        if (g.stage === 'outsourced') throw new CommandError('This piece is with an outside vendor. Receive it back first.')
        if (g.stage === 'damaged') throw new CommandError('This piece is reported damaged. See the issue on its order.')
        if (stage === 'pressing' || stage === 'cleaning' || stage === 'inspection' || stage === 'at_plant') {
          if (g.stage === 'assembled' || rank(g.stage) > rank('assembled')) throw new CommandError(`This piece is already ${say(g.stage)}. Send it back if it needs redoing.`)
        }
        await ensureInProcess(tx, o, actor)
        if (g.stage === to) { results.push({ ...base, ok: true, error: null, toStage: to, warning: `Already at ${say(to)}.` }); done.add(g.id); continue }
        const from = rank(g.stage)
        if (from >= 0 && rank(to) < from && g.stage !== 'assembled') throw new CommandError(`This piece is already at ${say(g.stage)}. Send it back if it needs redoing.`)
        if (g.stage === 'missing') base.warning = 'This piece was reported missing. It is found: close the issue on its order.'
        else if (from >= 0 && rank(to) - from > 1 && !(g.stage === 'tagged' && rank(to) <= rank('cleaning'))) base.warning = `Skipped from ${say(g.stage)}.`
        moves.push({ garment: g, to, mode, locationId: location.id, data: mode === 'complete' && stage === 'pressing' ? { pressedById: actor.userId, pressedAt: new Date() } : undefined })
        done.add(g.id)
        results.push({ ...base, ok: true, error: null, toStage: to })
      } catch (error) {
        if (!(error instanceof CommandError)) throw error
        refuse(error.message)
      }
    }
    await moveGarments(tx, actor, moves)
    return { stage, mode, toStage: to, locationId: location.id, moved: moves.length, refused: results.filter((r) => !r.ok).length, results }
  })
}

/** A piece fails inspection or pressing: it goes back to be redone, with the reason. */
export async function sendBackGarment(prisma: PrismaClient, session: Session | undefined, input: { code: string; reason: string; note?: string | null }) {
  const actor = requireStaff(session, ...WORK_ROLES)
  const code = codeList(input.code, 1)[0]
  const reason = cleanText(input.reason, 30)
  if (!(SEND_BACK_REASONS as readonly string[]).includes(reason)) throw new CommandError('Choose why the piece is going back.')
  const note = cleanText(input.note, 200)
  if (reason === 'other' && !note) throw new CommandError('Say what is wrong with the piece.')
  return transaction(prisma, async (tx) => {
    const { garments, order } = await lockByCodes(tx, session, [code])
    const g = pick(garments, code)
    if (!g) throw new CommandError('No piece has this code.')
    const o = order(g)
    if (o.status !== 'in_process') throw new CommandError(o.status === 'ready' ? `Order ${o.ticketNumber} is marked ready. Reopen it before sending a piece back.` : `Order ${o.ticketNumber} is ${say(o.status)}.`)
    if (g.stage === 'redo') throw new CommandError('This piece has already been sent back.')
    if (!['cleaning', 'pressing', 'inspection', 'assembled', 'racked'].includes(g.stage)) throw new CommandError(`This piece is ${say(g.stage)}, so it cannot be sent back.`)
    await moveGarments(tx, actor, [{ garment: g, to: 'redo', mode: 'send_back', reason: note ? `${say(reason)}: ${note}` : say(reason), data: { stageBeforeSide: g.stage, redoCount: { increment: 1 }, lastRedoReason: reason } }])
    return { garmentId: g.id, code: g.code, orderId: o.id, ticketNumber: o.ticketNumber, fromStage: g.stage, stage: 'redo', redoCount: g.redoCount + 1, reason }
  })
}

const present = (stage: string) => !['cancelled', 'missing'].includes(stage)
const slotLabel = (number: number) => String(number)

/** The lowest free slot number at a location. Slot rows are made the first time a number is used. */
async function freeSlot(tx: Tx, location: { id: string; assemblySlotCount: number }, orderId: string) {
  const slots = await tx.assemblySlot.findMany({ where: { locationId: location.id }, select: { id: true, number: true, orderId: true, pieceCount: true }, orderBy: { number: 'asc' }, take: 1000 })
  const empty = slots.find((s) => !s.orderId && s.pieceCount === 0 && s.number <= location.assemblySlotCount)
  if (empty) return tx.assemblySlot.update({ where: { id: empty.id }, data: { orderId, status: 'filling', pieceCount: 0 } })
  const used = new Set(slots.map((s) => s.number))
  for (let number = 1; number <= location.assemblySlotCount; number++) if (!used.has(number)) return tx.assemblySlot.create({ data: { locationId: location.id, number, orderId, status: 'filling' } })
  throw new CommandError('Every assembly slot is in use. Empty one first.')
}

/**
 * Assisted assembly: scan a finished piece, get the slot its order is
 * gathering in and "n of m". The last piece completes the order and, when the
 * store setting says so, marks it ready.
 */
export async function assembleGarment(prisma: PrismaClient, session: Session | undefined, input: { code: string; locationId?: string | null }) {
  const actor = requireStaff(session, ...WORK_ROLES)
  const code = codeList(input.code, 1)[0]
  const result = await transaction(prisma, async (tx) => {
    const location = await resolveLocation(tx, session, input.locationId)
    const { garments, order } = await lockByCodes(tx, session, [code])
    const g = pick(garments, code)
    if (!g) throw new CommandError('No piece has this code.')
    const o = order(g)
    await locks.assembly(tx, location.id)
    const settings = await getSettings(tx)
    const answer = async (slotId: string | null, replayed: boolean, warning: string | null) => {
      const slots = await tx.assemblySlot.findMany({ where: { orderId: o.id }, orderBy: { number: 'asc' }, select: { id: true, number: true, pieceCount: true, locationId: true } })
      const now = (await tx.garment.findMany({ where: { orderId: o.id }, select: { stage: true, code: true } })).filter((x) => present(x.stage))
      const assembled = now.filter((x) => DONE_STAGES.includes(x.stage)).length
      const slot = slots.find((s) => s.id === slotId) ?? slots[0] ?? null
      const orderComplete = assembled === now.length
      if (orderComplete && !replayed) await tx.assemblySlot.updateMany({ where: { orderId: o.id }, data: { status: 'complete' } })
      return {
        garmentId: g.id, code: g.code, description: g.description, orderId: o.id, ticketNumber: o.ticketNumber, slotId: slot?.id ?? null, slotNumber: slot?.number ?? null, slotLabel: slot ? slotLabel(slot.number) : null,
        slots: slots.map((s) => ({ slotId: s.id, number: s.number, pieceCount: s.pieceCount })), assembledCount: assembled, pieceCount: now.length, waiting: now.filter((x) => !DONE_STAGES.includes(x.stage)).map((x) => ({ code: x.code, stage: x.stage })),
        orderComplete, replayed, warning, // An order assembled at the plant goes ready at its store, after the transfer back.
        autoReady: orderComplete && !replayed && settings.autoReadyWhenAssembled && !(o.channel === 'counter' && o.intakeLocationId && o.currentLocationId && o.intakeLocationId !== o.currentLocationId), ready: false, readyError: null as string | null,
      }
    }
    if (g.stage === 'assembled') return answer(g.assemblySlotId, true, 'This piece is already in its slot.')
    if (['released', 'cancelled'].includes(g.stage)) throw new CommandError(g.stage === 'released' ? 'This piece has been handed back to the customer.' : 'This piece was taken off its order.')
    if (g.stage === 'outsourced') throw new CommandError('This piece is with an outside vendor. Receive it back first.')
    if (g.stage === 'redo') throw new CommandError('This piece was sent back. Scan it at cleaning or pressing when it has been redone.')
    if (g.stage === 'damaged') throw new CommandError('This piece is reported damaged. See the issue on its order.')
    if (rank(g.stage) > rank('assembled')) throw new CommandError(`This piece is already ${say(g.stage)}.`)
    await ensureInProcess(tx, o, actor)
    const mine = await tx.assemblySlot.findMany({ where: { orderId: o.id, locationId: location.id }, orderBy: { number: 'asc' } })
    const slot = mine.find((s) => s.pieceCount < Math.max(1, location.assemblyPiecesPerSlot)) ?? (await freeSlot(tx, location, o.id))
    await moveGarments(tx, actor, [{ garment: g, to: 'assembled', mode: 'assemble', locationId: location.id, data: { assemblySlotId: slot.id } }])
    await tx.assemblySlot.update({ where: { id: slot.id }, data: { pieceCount: { increment: 1 }, status: 'filling' } })
    const skipped = rank(g.stage) < rank('inspection') ? `Skipped from ${say(g.stage)}.` : g.stage === 'missing' ? 'This piece was reported missing. It is found: close the issue on its order.' : null
    return answer(slot.id, false, skipped)
  })
  if (!result.autoReady) return result
  // Ready is its own command with its own checks (hold, store, missing pieces); when it refuses, the order stays assembled and the reason is shown.
  try {
    await markReady(prisma, session, { orderIds: [result.orderId] })
    return { ...result, ready: true }
  } catch (error) {
    if (!(error instanceof CommandError)) throw error
    return { ...result, readyError: error.message }
  }
}

/** Free a slot. A finished order's pieces stay assembled (they were bagged); an unfinished one's go back to inspection. */
export async function emptyAssemblySlot(prisma: PrismaClient, session: Session | undefined, input: { slotId?: string | null; number?: number | null; locationId?: string | null }) {
  const actor = requireStaff(session, ...WORK_ROLES)
  return transaction(prisma, async (tx) => {
    const seen = input.slotId ? await tx.assemblySlot.findUnique({ where: { id: cleanText(input.slotId, 64) } }) : await tx.assemblySlot.findUnique({ where: { locationId_number: { locationId: (await resolveLocation(tx, session, input.locationId)).id, number: wholeNumber(input.number, 'Slot number', 1, 10_000) } } })
    if (!seen) throw new CommandError('That slot was not found.')
    assertAtLocation(session, seen.locationId)
    if (seen.orderId) await locks.order(tx, seen.orderId)
    await locks.assembly(tx, seen.locationId)
    const slot = await tx.assemblySlot.findUniqueOrThrow({ where: { id: seen.id } })
    const inside = await tx.garment.findMany({ where: { assemblySlotId: slot.id } })
    const complete = slot.status === 'complete'
    if (complete) await tx.garment.updateMany({ where: { id: { in: inside.map((g) => g.id) } }, data: { assemblySlotId: null } })
    else await moveGarments(tx, actor, inside.filter((g) => g.stage === 'assembled').map((g) => ({ garment: g, to: 'inspection', mode: 'move', reason: `Slot ${slot.number} emptied` })))
    await tx.assemblySlot.update({ where: { id: slot.id }, data: { orderId: null, pieceCount: 0, status: 'empty' } })
    return { slotId: slot.id, number: slot.number, status: 'empty', piecesReturned: complete ? 0 : inside.length }
  })
}

const customerName = (c: { firstName: string; lastName: string } | null | undefined) => `${c?.firstName ?? ''} ${c?.lastName ?? ''}`.trim()

export async function assemblyBoard(prisma: PrismaClient, session: Session | undefined, input: { locationId?: string | null }) {
  requireStaff(session, ...WORK_ROLES)
  const db = guarded(prisma)
  const location = await resolveLocation(db, session, input.locationId)
  const [slots, waiting] = await Promise.all([
    db.assemblySlot.findMany({ where: { locationId: location.id, OR: [{ orderId: { not: null } }, { pieceCount: { gt: 0 } }] }, orderBy: { number: 'asc' }, take: 500, select: { id: true, number: true, status: true, pieceCount: true, order: { select: { id: true, ticketNumber: true, promisedAt: true, isExpress: true, customer: { select: { firstName: true, lastName: true } }, garments: { select: { code: true, stage: true, description: true } } } } } }),
    db.garment.count({ where: { stage: 'inspection', order: { status: 'in_process', OR: [{ processingLocationId: location.id }, { currentLocationId: location.id }] } } }),
  ])
  return {
    locationId: location.id, locationName: location.name, slotCount: location.assemblySlotCount, piecesPerSlot: location.assemblyPiecesPerSlot, inUse: slots.length, waitingAtInspection: waiting,
    slots: slots.map((s) => {
      const pieces = (s.order?.garments ?? []).filter((g) => present(g.stage))
      return { slotId: s.id, number: s.number, label: slotLabel(s.number), status: s.status, pieceCount: s.pieceCount, orderId: s.order?.id ?? null, ticketNumber: s.order?.ticketNumber ?? null, customerName: customerName(s.order?.customer), promisedAt: s.order?.promisedAt ?? null, isExpress: s.order?.isExpress ?? false, orderPieceCount: pieces.length, assembledCount: pieces.filter((g) => DONE_STAGES.includes(g.stage)).length, waiting: pieces.filter((g) => !DONE_STAGES.includes(g.stage)).map((g) => ({ code: g.code, stage: g.stage, description: g.description })) }
    }),
  }
}

const BOARD_STAGES = ['tagged', 'to_plant', 'at_plant', 'cleaning', 'pressing', 'inspection', 'redo', 'outsourced', 'assembled', 'to_store', 'missing'] as const

/** Stage columns with piece, order and late counts, and what is due today, tomorrow and late (P8). */
export async function plantBoard(prisma: PrismaClient, session: Session | undefined, input: { locationId?: string | null }) {
  requireStaff(session, ...WORK_ROLES, 'canViewReports')
  const db = guarded(prisma)
  const settings = await getSettings(db)
  const mine = sessionLocationIds(session)
  const locationId = cleanText(input.locationId, 64)
  if (locationId && mine.length && !mine.includes(locationId)) throw new CommandError('You do not work at that location.')
  const at = locationId ? [locationId] : mine
  const where: Prisma.OrderWhereInput = { status: { in: ['received', 'in_process'] }, ...(at.length ? { OR: [{ processingLocationId: { in: at } }, { currentLocationId: { in: at } }, { intakeLocationId: { in: at } }] } : {}) }
  const orders = await db.order.findMany({ where, take: 3000, orderBy: [{ promisedAt: 'asc' }], select: { id: true, ticketNumber: true, status: true, promisedAt: true, plantDueAt: true, isExpress: true, onHold: true, needsDetail: true, pieceCount: true, bagsIn: true, hasOpenIssue: true, customer: { select: { firstName: true, lastName: true } }, currentLocation: { select: { id: true, name: true, code: true } } } })
  const ids = orders.map((o) => o.id)
  const groups = ids.length ? await db.garment.groupBy({ by: ['stage', 'orderId'], where: { orderId: { in: ids }, stage: { in: [...BOARD_STAGES] } }, _count: { _all: true } }) : []
  const now = new Date()
  const due = (o: (typeof orders)[number]) => o.plantDueAt ?? o.promisedAt
  const late = new Set(orders.filter((o) => { const d = due(o); return d && d < now }).map((o) => o.id))
  const today = businessDay(settings, now), tomorrow = addDays(today, 1)
  const dayOf = (o: (typeof orders)[number]) => { const d = due(o); return d ? businessDay(settings, d) : null }
  const columns = BOARD_STAGES.map((stage) => {
    const rows = groups.filter((g) => g.stage === stage)
    return { stage, pieces: rows.reduce((n, g) => n + g._count._all, 0), orders: rows.length, lateOrders: rows.filter((g) => late.has(g.orderId)).length, latePieces: rows.filter((g) => late.has(g.orderId)).reduce((n, g) => n + g._count._all, 0) }
  })
  const row = (o: (typeof orders)[number]) => ({ orderId: o.id, ticketNumber: o.ticketNumber, status: o.status, customerName: customerName(o.customer), dueAt: due(o), isExpress: o.isExpress, onHold: o.onHold, needsDetail: o.needsDetail, hasOpenIssue: o.hasOpenIssue, pieceCount: o.pieceCount, bagsIn: o.bagsIn, location: o.currentLocation, stages: Object.fromEntries(groups.filter((g) => g.orderId === o.id).map((g) => [g.stage, g._count._all])) })
  const list = (rows: typeof orders) => rows.slice(0, 200).map(row)
  return {
    trackingLevel: settings.trackingLevel, locationId: locationId || null, stages: columns, scanStages: SCAN_STAGES, sendBackReasons: SEND_BACK_REASONS,
    totals: { orders: orders.length, pieces: columns.reduce((n, c) => n + c.pieces, 0), lateOrders: late.size },
    late: list(orders.filter((o) => late.has(o.id))), dueToday: list(orders.filter((o) => !late.has(o.id) && dayOf(o) === today)), dueTomorrow: list(orders.filter((o) => dayOf(o) === tomorrow)),
  }
}

/* ---------- Transfers between a store and its plant (dossier 3.3) ---------- */

const TRANSFER_ROLES = ['canWorkPlant', 'canManageOrders', 'canDrive'] as const
const OPEN_TRANSFER = ['open', 'in_transit']
const transferView = { id: true, number: true, direction: true, status: true, bagCountOut: true, pieceCountOut: true, bagCountIn: true, pieceCountIn: true, discrepancyNote: true, discrepancies: true, departedAt: true, receivedAt: true, createdAt: true, fromLocation: { select: { id: true, name: true, code: true } }, toLocation: { select: { id: true, name: true, code: true } }, driver: { select: { id: true, name: true } }, receivedBy: { select: { id: true, name: true } } } satisfies Prisma.TransferBatchSelect

async function expectedCounts(tx: Tx | PrismaClient, orderIds: string[]) {
  const rows = orderIds.length ? await tx.garment.groupBy({ by: ['orderId', 'kind'], where: { orderId: { in: orderIds }, stage: { notIn: ['cancelled', 'missing', 'released'] } }, _count: { _all: true } }) : []
  const per = new Map<string, { pieces: number; bags: number }>()
  for (const id of orderIds) per.set(id, { pieces: 0, bags: 0 })
  for (const r of rows) { const p = per.get(r.orderId)!; if (r.kind === 'bag') p.bags += r._count._all; else p.pieces += r._count._all }
  return per
}

/** Build a batch of orders to move from one location to another. Nothing moves until it departs. */
export async function createTransfer(prisma: PrismaClient, session: Session | undefined, input: { orderIds: string[]; toLocationId: string; fromLocationId?: string | null }) {
  const actor = requireStaff(session, ...TRANSFER_ROLES)
  const orderIds = idList(input.orderIds)
  return transaction(prisma, async (tx) => {
    const from = await resolveLocation(tx, session, input.fromLocationId)
    const to = await tx.location.findUnique({ where: { id: cleanText(input.toLocationId, 64) } })
    if (!to || !to.isActive) throw new CommandError('That location is not available.')
    if (to.id === from.id) throw new CommandError('Choose a different location to send the work to.')
    await locks.orders(tx, orderIds)
    const orders = await tx.order.findMany({ where: { id: { in: orderIds } }, include: { transfers: { where: { status: { in: OPEN_TRANSFER } }, select: { number: true } } } })
    if (orders.length !== orderIds.length) throw new CommandError('One of those orders was not found.')
    for (const o of orders) {
      if (!['received', 'in_process', 'picked_up'].includes(o.status)) throw new CommandError(`Order ${o.ticketNumber} is ${say(o.status)}, so it cannot be transferred.`)
      if (o.currentLocationId !== from.id) throw new CommandError(`Order ${o.ticketNumber} is not at ${from.name}.`)
      if (o.transfers.length) throw new CommandError(`Order ${o.ticketNumber} is already on transfer ${o.transfers[0].number}.`)
    }
    const counts = await expectedCounts(tx, orderIds)
    const direction = ['plant', 'store_and_plant'].includes(to.kind) && orders.every((o) => o.processingLocationId === to.id || o.intakeLocationId === from.id) ? 'to_plant' : 'to_store'
    const number = `T${await nextNumber(tx, 'transfer', 1001)}`
    const batch = await tx.transferBatch.create({ data: { number, fromLocationId: from.id, toLocationId: to.id, direction, status: 'open', orders: { connect: orderIds.map((id) => ({ id })) }, pieceCountOut: [...counts.values()].reduce((n, c) => n + c.pieces, 0), bagCountOut: [...counts.values()].reduce((n, c) => n + c.bags, 0), createdById: actor.userId } })
    return { transferId: batch.id, number, direction, status: 'open', orderCount: orderIds.length, pieceCount: batch.pieceCountOut, bagCount: batch.bagCountOut }
  })
}

/** Count out and leave. The pieces are now on the road, and the orders say so. */
export async function departTransfer(prisma: PrismaClient, session: Session | undefined, input: { transferId: string; pieceCount?: number | null; bagCount?: number | null; driverId?: string | null }) {
  const actor = requireStaff(session, ...TRANSFER_ROLES)
  return transaction(prisma, async (tx) => {
    const seen = await tx.transferBatch.findUnique({ where: { id: cleanText(input.transferId, 64) }, include: { orders: { select: { id: true } } } })
    if (!seen) throw new CommandError('That transfer was not found.')
    assertAtLocation(session, seen.fromLocationId, seen.toLocationId)
    await locks.orders(tx, seen.orders.map((o) => o.id))
    const batch = await tx.transferBatch.findUniqueOrThrow({ where: { id: seen.id }, include: { orders: true, toLocation: true } })
    if (batch.status !== 'open') throw new CommandError(`Transfer ${batch.number} has already left.`)
    if (!batch.orders.length) throw new CommandError('This transfer has no orders.')
    const stage = batch.direction === 'to_plant' ? 'to_plant' : 'to_store'
    const garments = await tx.garment.findMany({ where: { orderId: { in: batch.orders.map((o) => o.id) }, stage: { notIn: ['cancelled', 'missing', 'released', 'outsourced'] } } })
    await moveGarments(tx, actor, garments.map((g) => ({ garment: g, to: stage, mode: 'move', reason: `Transfer ${batch.number}` })))
    const driverId = cleanText(input.driverId, 64) || (session && actor.session.data.role?.canDrive ? actor.userId : null)
    await tx.transferBatch.update({ where: { id: batch.id }, data: { status: 'in_transit', departedAt: new Date(), driverId, pieceCountOut: input.pieceCount == null ? batch.pieceCountOut : wholeNumber(input.pieceCount, 'Piece count', 0, 100_000), bagCountOut: input.bagCount == null ? batch.bagCountOut : wholeNumber(input.bagCount, 'Bag count', 0, 10_000) } })
    for (const o of batch.orders) await orderEvent(tx, { orderId: o.id, kind: 'note', summary: `Left for ${batch.toLocation.name} on transfer ${batch.number}`, actorId: actor.userId, data: { transferId: batch.id } })
    return { transferId: batch.id, number: batch.number, status: 'in_transit', pieceCount: garments.filter((g) => g.kind !== 'bag').length, bagCount: garments.filter((g) => g.kind === 'bag').length }
  })
}

/** Count in at the other end. The orders are now at that location; any count that differs is listed on the batch and on the order. */
export async function receiveTransfer(prisma: PrismaClient, session: Session | undefined, input: { transferId: string; pieceCount: number; bagCount?: number | null; orders?: Array<{ orderId: string; pieceCount: number }> | null; note?: string | null }) {
  const actor = requireStaff(session, ...TRANSFER_ROLES)
  const note = cleanText(input.note, 500)
  return transaction(prisma, async (tx) => {
    const seen = await tx.transferBatch.findUnique({ where: { id: cleanText(input.transferId, 64) }, include: { orders: { select: { id: true } } } })
    if (!seen) throw new CommandError('That transfer was not found.')
    assertAtLocation(session, seen.toLocationId)
    await locks.orders(tx, seen.orders.map((o) => o.id))
    const batch = await tx.transferBatch.findUniqueOrThrow({ where: { id: seen.id }, include: { orders: true, toLocation: true } })
    if (batch.status === 'received') throw new CommandError(`Transfer ${batch.number} has already been received.`)
    if (batch.status !== 'in_transit') throw new CommandError(`Transfer ${batch.number} has not left yet.`)
    const pieceCountIn = wholeNumber(input.pieceCount, 'Piece count', 0, 100_000)
    const bagCountIn = input.bagCount == null ? batch.bagCountOut : wholeNumber(input.bagCount, 'Bag count', 0, 10_000)
    const orderIds = batch.orders.map((o) => o.id)
    const expected = await expectedCounts(tx, orderIds)
    const discrepancies: Array<{ orderId?: string; ticketNumber?: string; what: string; expected: number; counted: number }> = []
    if (pieceCountIn !== batch.pieceCountOut) discrepancies.push({ what: 'pieces', expected: batch.pieceCountOut, counted: pieceCountIn })
    if (bagCountIn !== batch.bagCountOut) discrepancies.push({ what: 'bags', expected: batch.bagCountOut, counted: bagCountIn })
    for (const line of input.orders ?? []) {
      const o = batch.orders.find((x) => x.id === line.orderId)
      if (!o) throw new CommandError('One of the counted orders is not on this transfer.')
      const want = expected.get(o.id)!
      const counted = wholeNumber(line.pieceCount, 'Piece count', 0, 10_000)
      if (counted !== want.pieces + want.bags) discrepancies.push({ orderId: o.id, ticketNumber: o.ticketNumber, what: 'order', expected: want.pieces + want.bags, counted })
    }
    if (discrepancies.length && !note) throw new CommandError('The count does not match what was sent. Add a note saying what is different.')
    const stage = batch.direction === 'to_plant' ? 'at_plant' : 'at_store'
    const garments = await tx.garment.findMany({ where: { orderId: { in: orderIds }, stage: { in: ['to_plant', 'to_store'] } } })
    await moveGarments(tx, actor, garments.map((g) => ({ garment: g, to: stage, mode: 'move', locationId: batch.toLocationId, reason: `Transfer ${batch.number}` })))
    await tx.order.updateMany({ where: { id: { in: orderIds } }, data: { currentLocationId: batch.toLocationId } })
    await tx.transferBatch.update({ where: { id: batch.id }, data: { status: 'received', receivedAt: new Date(), receivedById: actor.userId, pieceCountIn, bagCountIn, discrepancyNote: note, discrepancies: discrepancies as unknown as Json } })
    for (const o of batch.orders) {
      const off = discrepancies.find((d) => d.orderId === o.id)
      await orderEvent(tx, { orderId: o.id, kind: 'note', summary: `Received at ${batch.toLocation.name} on transfer ${batch.number}${off ? `: counted ${off.counted} of ${off.expected}` : ''}`, actorId: actor.userId, data: { transferId: batch.id, ...(off ? { expected: off.expected, counted: off.counted } : {}) } })
    }
    return { transferId: batch.id, number: batch.number, status: 'received', pieceCountIn, bagCountIn, discrepancies }
  })
}

/** Take an order off a batch that has not left, or drop the whole batch. */
export async function cancelTransfer(prisma: PrismaClient, session: Session | undefined, input: { transferId: string; orderIds?: string[] | null }) {
  requireStaff(session, ...TRANSFER_ROLES)
  return transaction(prisma, async (tx) => {
    const batch = await tx.transferBatch.findUnique({ where: { id: cleanText(input.transferId, 64) }, include: { orders: { select: { id: true } } } })
    if (!batch) throw new CommandError('That transfer was not found.')
    assertAtLocation(session, batch.fromLocationId)
    await locks.orders(tx, batch.orders.map((o) => o.id))
    const now = await tx.transferBatch.findUniqueOrThrow({ where: { id: batch.id }, include: { orders: { select: { id: true } } } })
    if (now.status !== 'open') throw new CommandError(`Transfer ${now.number} has already left.`)
    const drop = input.orderIds?.length ? idList(input.orderIds).filter((id) => now.orders.some((o) => o.id === id)) : now.orders.map((o) => o.id)
    const left = now.orders.filter((o) => !drop.includes(o.id)).map((o) => o.id)
    if (!left.length) {
      // An open batch has moved nothing and no history hangs on it, so the row can go.
      await tx.transferBatch.delete({ where: { id: now.id } })
      return { transferId: now.id, number: now.number, removed: true, orderCount: 0 }
    }
    const counts = await expectedCounts(tx, left)
    await tx.transferBatch.update({ where: { id: now.id }, data: { orders: { disconnect: drop.map((id) => ({ id })) }, pieceCountOut: [...counts.values()].reduce((n, c) => n + c.pieces, 0), bagCountOut: [...counts.values()].reduce((n, c) => n + c.bags, 0) } })
    return { transferId: now.id, number: now.number, removed: false, orderCount: left.length }
  })
}

/** Batches in hand and the orders waiting to travel, for one location (P12). */
export async function transferBoard(prisma: PrismaClient, session: Session | undefined, input: { locationId?: string | null }) {
  requireStaff(session, ...TRANSFER_ROLES)
  const db = guarded(prisma)
  const location = await resolveLocation(db, session, input.locationId)
  const here = { OR: [{ fromLocationId: location.id }, { toLocationId: location.id }] }
  const orderRow = { id: true, ticketNumber: true, status: true, pieceCount: true, bagsIn: true, promisedAt: true, isExpress: true, customer: { select: { firstName: true, lastName: true } }, processingLocation: { select: { id: true, name: true } }, intakeLocation: { select: { id: true, name: true } } } satisfies Prisma.OrderSelect
  const free = { transfers: { none: { status: { in: OPEN_TRANSFER } } }, currentLocationId: location.id }
  const [batches, recent, toPlant, toStore, locations] = await Promise.all([
    db.transferBatch.findMany({ where: { ...here, status: { in: OPEN_TRANSFER } }, orderBy: { createdAt: 'asc' }, take: 100, select: { ...transferView, orders: { select: { id: true, ticketNumber: true, pieceCount: true, bagsIn: true } } } }),
    db.transferBatch.findMany({ where: { ...here, status: 'received' }, orderBy: { receivedAt: 'desc' }, take: 20, select: transferView }),
    db.order.findMany({ where: { ...free, status: { in: ['received', 'picked_up'] }, needsDetail: false, processingLocationId: { not: null }, NOT: { processingLocationId: location.id } }, orderBy: { promisedAt: 'asc' }, take: 300, select: orderRow }),
    db.order.findMany({ where: { ...free, status: 'in_process', intakeLocationId: { not: null }, NOT: { intakeLocationId: location.id }, garments: { none: { stage: { in: ['tagged', 'at_plant', 'cleaning', 'pressing', 'inspection', 'redo', 'outsourced'] } } } }, orderBy: { promisedAt: 'asc' }, take: 300, select: orderRow }),
    db.location.findMany({ where: { isActive: true, id: { not: location.id } }, select: { id: true, name: true, code: true, kind: true }, take: 50 }),
  ])
  const row = (o: (typeof toPlant)[number]) => ({ orderId: o.id, ticketNumber: o.ticketNumber, status: o.status, pieceCount: o.pieceCount, bagsIn: o.bagsIn, promisedAt: o.promisedAt, isExpress: o.isExpress, customerName: customerName(o.customer), toLocation: o.status === 'in_process' ? o.intakeLocation : o.processingLocation })
  return { locationId: location.id, locationName: location.name, destinations: locations, batches: batches.map((b) => ({ ...b, incoming: b.toLocation.id === location.id })), recent, waitingForPlant: toPlant.map(row), waitingForStore: toStore.map(row) }
}

/* ---------- Work sent to an outside vendor ---------- */

/** Send pieces to a vendor (leather, wedding gowns, rugs). They leave the line until received back. */
export async function sendOut(prisma: PrismaClient, session: Session | undefined, input: { codes: string[]; vendorId: string; dueBackAt?: string | null; vendorReference?: string | null; note?: string | null }) {
  const actor = requireStaff(session, ...WORK_ROLES)
  const codes = codeList(input.codes, 100)
  const dueIn = input.dueBackAt ? new Date(input.dueBackAt) : null
  if (dueIn && Number.isNaN(dueIn.getTime())) throw new CommandError('That due date is not valid.')
  return transaction(prisma, async (tx) => {
    const vendor = await tx.outsourceVendor.findUnique({ where: { id: cleanText(input.vendorId, 64) } })
    if (!vendor || !vendor.isActive) throw new CommandError('Choose a vendor.')
    const { garments, order } = await lockByCodes(tx, session, codes)
    const moves: Move[] = []
    for (const code of codes) {
      const g = pick(garments, code)
      if (!g) throw new CommandError(`No piece has the code ${code}.`)
      const o = order(g)
      if (g.stage === 'outsourced') throw new CommandError(`Piece ${g.code} is already with a vendor.`)
      if (!['tagged', 'at_plant', 'cleaning', 'pressing', 'inspection', 'redo'].includes(g.stage)) throw new CommandError(`Piece ${g.code} is ${say(g.stage)}, so it cannot be sent out.`)
      await ensureInProcess(tx, o, actor)
      moves.push({ garment: g, to: 'outsourced', mode: 'move', reason: `Sent to ${vendor.name}`, data: { stageBeforeSide: g.stage } })
    }
    const now = new Date()
    const job = await tx.outsourceJob.create({ data: { vendorId: vendor.id, sentAt: now, dueBackAt: dueIn ?? new Date(now.getTime() + Math.max(1, vendor.typicalDays) * 86_400_000), vendorReference: cleanText(input.vendorReference, 80), note: cleanText(input.note, 500), status: 'out', sentById: actor.userId } })
    for (const m of moves) m.data = { ...m.data, outsourceJobId: job.id }
    await moveGarments(tx, actor, moves)
    for (const orderId of new Set(moves.map((m) => m.garment.orderId))) await orderEvent(tx, { orderId, kind: 'note', summary: `${moves.filter((m) => m.garment.orderId === orderId).length} piece(s) sent to ${vendor.name}`, actorId: actor.userId, data: { outsourceJobId: job.id } })
    return { jobId: job.id, vendorId: vendor.id, vendorName: vendor.name, status: 'out', dueBackAt: job.dueBackAt, pieces: moves.map((m) => ({ garmentId: m.garment.id, code: m.garment.code, orderId: m.garment.orderId })) }
  })
}

/** Pieces come back from the vendor and go to inspection. The job closes when the last one is back. */
export async function receiveBack(prisma: PrismaClient, session: Session | undefined, input: { jobId: string; codes?: string[] | null; costAmount?: number | null; note?: string | null }) {
  const actor = requireStaff(session, ...WORK_ROLES)
  return transaction(prisma, async (tx) => {
    const seen = await tx.outsourceJob.findUnique({ where: { id: cleanText(input.jobId, 64) }, include: { garments: { select: { orderId: true } } } })
    if (!seen) throw new CommandError('That vendor job was not found.')
    await locks.orders(tx, seen.garments.map((g) => g.orderId))
    const job = await tx.outsourceJob.findUniqueOrThrow({ where: { id: seen.id }, include: { garments: true, vendor: true } })
    if (job.status !== 'out') throw new CommandError('This vendor job is already closed.')
    const out = job.garments.filter((g) => g.stage === 'outsourced')
    const back = input.codes?.length ? codeList(input.codes, 100).map((code) => { const g = pick(out, code); if (!g) throw new CommandError(`Piece ${code} is not out on this job.`); return g }) : out
    const orders = await tx.order.findMany({ where: { id: { in: [...new Set(back.map((g) => g.orderId))] } } })
    for (const o of orders) assertAtOrderLocation(session, o)
    await moveGarments(tx, actor, back.map((g) => ({ garment: g, to: 'inspection', mode: 'move', reason: `Back from ${job.vendor.name}`, data: { stageBeforeSide: '' } })))
    const stillOut = out.length - back.length
    const note = cleanText(input.note, 500)
    await tx.outsourceJob.update({ where: { id: job.id }, data: { ...(stillOut ? {} : { status: 'returned', returnedAt: new Date(), receivedById: actor.userId }), ...(input.costAmount == null ? {} : { costAmount: wholeAmount(input.costAmount, 'Cost', { min: 0 }) }), ...(note ? { note: [job.note, note].filter(Boolean).join('\n').slice(0, 1000) } : {}) } })
    for (const o of orders) await orderEvent(tx, { orderId: o.id, kind: 'note', summary: `${back.filter((g) => g.orderId === o.id).length} piece(s) back from ${job.vendor.name}`, actorId: actor.userId, data: { outsourceJobId: job.id } })
    return { jobId: job.id, status: stillOut ? 'out' : 'returned', received: back.length, stillOut }
  })
}

/** What is out with vendors and what is overdue, and the vendors to choose from (P13). */
export async function outsourceBoard(prisma: PrismaClient, session: Session | undefined, input: { includeReturned?: boolean | null }) {
  requireStaff(session, ...WORK_ROLES)
  const db = guarded(prisma)
  const scope = sessionLocationIds(session)
  const [jobs, vendors] = await Promise.all([
    db.outsourceJob.findMany({ where: input.includeReturned ? {} : { status: 'out' }, orderBy: [{ status: 'asc' }, { dueBackAt: 'asc' }], take: 200, select: { id: true, status: true, sentAt: true, dueBackAt: true, returnedAt: true, costAmount: true, vendorReference: true, note: true, vendor: { select: { id: true, name: true, phone: true } }, garments: { select: { id: true, code: true, stage: true, description: true, order: { select: { id: true, ticketNumber: true, promisedAt: true, intakeLocationId: true, currentLocationId: true, processingLocationId: true } } } } } }),
    db.outsourceVendor.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, take: 100, select: { id: true, name: true, phone: true, email: true, services: true, typicalDays: true } }),
  ])
  const now = new Date()
  const visible = jobs.filter((j) => !scope.length || j.garments.some((g) => [g.order.intakeLocationId, g.order.currentLocationId, g.order.processingLocationId].some((id) => id && scope.includes(id))))
  return { vendors, jobs: visible.map((j) => ({ jobId: j.id, status: j.status, vendor: j.vendor, sentAt: j.sentAt, dueBackAt: j.dueBackAt, returnedAt: j.returnedAt, overdue: j.status === 'out' && Boolean(j.dueBackAt && j.dueBackAt < now), costAmount: j.costAmount, vendorReference: j.vendorReference, note: j.note, pieces: j.garments.map((g) => ({ garmentId: g.id, code: g.code, description: g.description, out: g.stage === 'outsourced', orderId: g.order.id, ticketNumber: g.order.ticketNumber, promisedAt: g.order.promisedAt })) })) }
}

/* ---------- Alterations ---------- */

export const TASK_STATES = ['todo', 'in_progress', 'done', 'cancelled'] as const

/** The tailor's queue by due date (P13). */
export async function alterationQueue(prisma: PrismaClient, session: Session | undefined, input: { status?: string | null; mine?: boolean | null; locationId?: string | null; take?: number | null }) {
  const actor = requireStaff(session, ...WORK_ROLES)
  const db = guarded(prisma)
  const status = cleanText(input.status, 20) || 'open'
  if (status !== 'open' && status !== 'all' && !(TASK_STATES as readonly string[]).includes(status)) throw new CommandError('Choose which tasks to show.')
  const scope = sessionLocationIds(session)
  const locationId = cleanText(input.locationId, 64)
  if (locationId && scope.length && !scope.includes(locationId)) throw new CommandError('You do not work at that location.')
  const at = locationId ? [locationId] : scope
  const where: Prisma.AlterationTaskWhereInput = {
    ...(status === 'open' ? { status: { in: ['todo', 'in_progress'] } } : status === 'all' ? {} : { status }),
    ...(input.mine ? { assignedToId: actor.userId } : {}),
    order: { status: { notIn: ['cancelled', 'disposed'] }, ...(at.length ? { OR: [{ intakeLocationId: { in: at } }, { currentLocationId: { in: at } }, { processingLocationId: { in: at } }] } : {}) },
  }
  const take = Math.min(Math.max(Number(input.take) || 100, 1), 200)
  const [tasks, total] = await Promise.all([
    db.alterationTask.findMany({ where, orderBy: [{ dueAt: 'asc' }, { createdAt: 'asc' }], take, select: { id: true, name: true, detail: true, priceAmount: true, status: true, dueAt: true, doneAt: true, assignedTo: { select: { id: true, name: true } }, doneBy: { select: { id: true, name: true } }, vendor: { select: { id: true, name: true } }, line: { select: { id: true, name: true, notes: true } }, order: { select: { id: true, ticketNumber: true, status: true, promisedAt: true, isExpress: true, customer: { select: { firstName: true, lastName: true, phone: true } } } } } }),
    db.alterationTask.count({ where }),
  ])
  const now = new Date()
  return { total, tasks: tasks.map(({ order, ...t }) => { const due = t.dueAt ?? order.promisedAt; return { ...t, dueAt: due, overdue: ['todo', 'in_progress'].includes(t.status) && Boolean(due && due < now), orderId: order.id, ticketNumber: order.ticketNumber, orderStatus: order.status, isExpress: order.isExpress, customerName: customerName(order.customer), customerPhone: order.customer.phone } }) }
}

/** Start, finish, hand over or re-date an alteration. The price is the order's business and changes only through `amendOrder`. */
export async function setAlterationTask(prisma: PrismaClient, session: Session | undefined, input: { taskId: string; status?: string | null; assignedToId?: string | null; vendorId?: string | null; detail?: string | null; dueAt?: string | null }) {
  const actor = requireStaff(session, ...WORK_ROLES)
  return transaction(prisma, async (tx) => {
    const seen = await tx.alterationTask.findUnique({ where: { id: cleanText(input.taskId, 64) }, select: { orderId: true } })
    if (!seen) throw new CommandError('That task was not found.')
    await locks.order(tx, seen.orderId)
    const task = await tx.alterationTask.findUniqueOrThrow({ where: { id: cleanText(input.taskId, 64) }, include: { order: true } })
    assertAtOrderLocation(session, task.order)
    const data: Prisma.AlterationTaskUncheckedUpdateInput = {}
    const status = input.status == null ? task.status : cleanText(input.status, 20)
    if (!(TASK_STATES as readonly string[]).includes(status)) throw new CommandError('Choose a task status.')
    if (status !== task.status) {
      if (['completed', 'cancelled', 'disposed'].includes(task.order.status)) throw new CommandError(`Order ${task.order.ticketNumber} is ${say(task.order.status)}.`)
      if (task.status === 'cancelled') throw new CommandError('This task was cancelled with its item.')
      if (status === 'cancelled') throw new CommandError('Take the alteration off the order to cancel it.')
      if (status !== 'todo') await ensureInProcess(tx, task.order, actor)
      data.status = status
      data.doneAt = status === 'done' ? new Date() : null
      data.doneById = status === 'done' ? actor.userId : null
      if (status === 'in_progress' && !task.assignedToId && input.assignedToId === undefined) data.assignedToId = actor.userId
      await orderEvent(tx, { orderId: task.orderId, kind: 'note', summary: `Alteration "${task.name}" ${status === 'done' ? 'finished' : status === 'in_progress' ? 'started' : 'put back in the queue'}`, actorId: actor.userId, data: { taskId: task.id, from: task.status, to: status } })
    }
    if (input.assignedToId !== undefined) {
      const id = cleanText(input.assignedToId, 64)
      if (id) { const user = await tx.user.findUnique({ where: { id }, select: { id: true, isActive: true, role: { select: { canAccessDashboard: true } } } }); if (!user || user.isActive === false || !user.role?.canAccessDashboard) throw new CommandError('Choose a member of staff.') }
      data.assignedToId = id || null
    }
    if (input.vendorId !== undefined) {
      const id = cleanText(input.vendorId, 64)
      if (id && !(await tx.outsourceVendor.findUnique({ where: { id }, select: { id: true } }))) throw new CommandError('Choose a vendor.')
      data.vendorId = id || null
    }
    if (input.detail != null) data.detail = cleanText(input.detail, 1000)
    if (input.dueAt !== undefined) {
      const due = input.dueAt ? new Date(input.dueAt) : null
      if (due && Number.isNaN(due.getTime())) throw new CommandError('That due date is not valid.')
      data.dueAt = due
    }
    const saved = await tx.alterationTask.update({ where: { id: task.id }, data, select: { id: true, status: true, assignedToId: true, vendorId: true, detail: true, dueAt: true, doneAt: true } })
    const open = await tx.alterationTask.count({ where: { orderId: task.orderId, status: { in: ['todo', 'in_progress'] } } })
    return { taskId: saved.id, status: saved.status, assignedToId: saved.assignedToId, vendorId: saved.vendorId, detail: saved.detail, dueAt: saved.dueAt, doneAt: saved.doneAt, orderId: task.orderId, ticketNumber: task.order.ticketNumber, openTasksOnOrder: open }
  })
}

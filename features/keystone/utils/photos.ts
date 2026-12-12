import { mkdir } from 'node:fs/promises'
import { Readable } from 'node:stream'
import type { PrismaClient } from '@prisma/client'

import type { Session } from '../access'
import { fileStorage, uploadDir } from '../lib/storage'
import { CommandError, cleanText, orderEvent, requireStaff, transaction } from './business'
import { lockedOrder } from './orders'

/**
 * Photos on an order: a stain or tear seen at intake, damage, proof of a
 * pickup or delivery. The bytes go to the store's file storage and are read
 * back only through `/api/files/order-photo/<id>`, which checks who is asking.
 */

export const STAFF_PHOTO_KINDS = ['intake', 'damage', 'pickup_proof', 'delivery_proof', 'signature', 'claim'] as const
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024
const MAX_PHOTOS_PER_ORDER = 60

/** What the upload scalar hands a resolver. */
export type IncomingFile = { createReadStream(): NodeJS.ReadableStream; filename?: string; mimetype?: string }
/** Keystone's file storage for one configured store (`context.files(name)`). */
export type FileStore = { getDataFromStream(stream: Readable, filename: string): Promise<{ filename: string; filesize: number }>; deleteAtSource(filename: string): Promise<void> }

/** The picture type is read from the bytes, never from the name or the browser's word. */
export function imageTypeOf(bytes: Buffer): { extension: string; contentType: string } | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { extension: 'jpg', contentType: 'image/jpeg' }
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { extension: 'png', contentType: 'image/png' }
  if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return { extension: 'webp', contentType: 'image/webp' }
  if (bytes.length >= 12 && bytes.toString('latin1', 4, 8) === 'ftyp' && ['heic', 'heix', 'mif1', 'hevc'].includes(bytes.toString('latin1', 8, 12))) return { extension: 'heic', contentType: 'image/heic' }
  return null
}

/** Reads an upload fully, stopping as soon as it is over the limit. */
export async function readUpload(file: IncomingFile | Promise<IncomingFile> | null | undefined, maxBytes = MAX_PHOTO_BYTES): Promise<Buffer> {
  const upload = await file
  if (!upload || typeof upload.createReadStream !== 'function') throw new CommandError('Choose a photo.')
  const stream = upload.createReadStream()
  const chunks: Buffer[] = []
  let size = 0
  try {
    for await (const chunk of stream) {
      const part = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk)
      size += part.length
      if (size > maxBytes) throw new CommandError(`That photo is too large. The limit is ${Math.round(maxBytes / 1024 / 1024)} MB.`)
      chunks.push(part)
    }
  } catch (error) {
    ;(stream as NodeJS.ReadableStream & { destroy?: () => void }).destroy?.()
    if (error instanceof CommandError) throw error
    throw new CommandError('The photo did not upload. Try again.')
  }
  if (!size) throw new CommandError('Choose a photo.')
  return Buffer.concat(chunks)
}

export type PhotoInput = { orderId: string; kind?: string | null; garmentId?: string | null; issueId?: string | null; stopId?: string | null; image: IncomingFile | Promise<IncomingFile> | Buffer }

/** Add a photo to an order, optionally to one of its pieces or issues. */
export async function addOrderPhoto(prisma: PrismaClient, session: Session | undefined, input: PhotoInput, files: FileStore) {
  const actor = requireStaff(session, 'canManageOrders', 'canWorkPlant', 'canDrive', 'canManageIssues')
  const kind = cleanText(input.kind, 20) || 'intake'
  if (!(STAFF_PHOTO_KINDS as readonly string[]).includes(kind)) throw new CommandError('Choose what the photo shows.')
  const orderId = cleanText(input.orderId, 64)
  // Who may add to this order is checked before a single byte is read or stored.
  const before = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } })
  if (!before) throw new CommandError('That order was not found.')
  await transaction(prisma, (tx) => lockedOrder(tx, session, orderId))
  const bytes = Buffer.isBuffer(input.image) ? input.image : await readUpload(input.image)
  if (bytes.length > MAX_PHOTO_BYTES) throw new CommandError(`That photo is too large. The limit is ${Math.round(MAX_PHOTO_BYTES / 1024 / 1024)} MB.`)
  const type = imageTypeOf(bytes)
  if (!type) throw new CommandError('That file is not a photo. Use a JPEG, PNG, WebP or HEIC picture.')
  // Disk storage does not make its own folder; a new server has none until the first photo.
  if (fileStorage().kind === 'local') await mkdir(uploadDir(), { recursive: true })
  const stored = await files.getDataFromStream(Readable.from(bytes), `photo.${type.extension}`)
  try {
    return await transaction(prisma, async (tx) => {
      const order = await lockedOrder(tx, session, orderId)
      if (await tx.orderPhoto.count({ where: { orderId: order.id } }) >= MAX_PHOTOS_PER_ORDER) throw new CommandError(`An order holds at most ${MAX_PHOTOS_PER_ORDER} photos.`)
      const garmentId = cleanText(input.garmentId, 64) || null
      if (garmentId && !(await tx.garment.count({ where: { id: garmentId, orderId: order.id } }))) throw new CommandError('That piece is not on this order.')
      const issueId = cleanText(input.issueId, 64) || null
      if (issueId && !(await tx.orderIssue.count({ where: { id: issueId, orderId: order.id } }))) throw new CommandError('That issue is not on this order.')
      const stopId = cleanText(input.stopId, 64) || null
      if (stopId && !(await tx.deliveryStop.count({ where: { id: stopId, orderId: order.id } }))) throw new CommandError('That stop is not for this order.')
      const photo = await tx.orderPhoto.create({ data: { orderId: order.id, garmentId, issueId, stopId, kind, image_filename: stored.filename, image_filesize: stored.filesize, contentType: type.contentType, takenById: actor.userId, byCustomer: false } })
      await orderEvent(tx, { orderId: order.id, kind: 'note', summary: `Photo added (${kind.replace(/_/g, ' ')})`, actorId: actor.userId, data: { photoId: photo.id, garmentId } })
      return { photoId: photo.id, orderId: order.id, kind, garmentId, issueId, stopId, contentType: type.contentType, size: stored.filesize, url: `/api/files/order-photo/${photo.id}`, at: photo.at }
    })
  } catch (error) {
    // The row was not written, so the stored bytes belong to nothing: take them away again.
    await files.deleteAtSource(stored.filename).catch(() => undefined)
    throw error
  }
}

/** Remove a photo added by mistake. Proof photos and claim evidence stay. */
export async function removeOrderPhoto(prisma: PrismaClient, session: Session | undefined, input: { photoId: string }, files: FileStore) {
  const actor = requireStaff(session, 'canManageOrders', 'canManageIssues')
  const seen = await prisma.orderPhoto.findUnique({ where: { id: cleanText(input.photoId, 64) }, select: { orderId: true } })
  if (!seen) throw new CommandError('That photo was not found.')
  const removed = await transaction(prisma, async (tx) => {
    const order = await lockedOrder(tx, session, seen.orderId)
    const photo = await tx.orderPhoto.findUnique({ where: { id: cleanText(input.photoId, 64) } })
    if (!photo) throw new CommandError('That photo was not found.')
    if (['pickup_proof', 'delivery_proof', 'signature'].includes(photo.kind)) throw new CommandError('Proof of a pickup or delivery is kept with the order.')
    if (photo.claimId || photo.kind === 'claim') throw new CommandError('This photo is evidence on a claim, so it is kept.')
    if (photo.byCustomer) throw new CommandError('The customer sent this photo, so it is kept.')
    // The photo list takes no generic deletes; this is the one place a row goes, with the order's history keeping the trace.
    await tx.orderPhoto.delete({ where: { id: photo.id } })
    await orderEvent(tx, { orderId: order.id, kind: 'note', summary: `Photo removed (${photo.kind.replace(/_/g, ' ')})`, actorId: actor.userId, data: { photoId: photo.id } })
    return photo
  })
  if (removed.image_filename) await files.deleteAtSource(removed.image_filename).catch(() => undefined)
  return { photoId: removed.id, removed: true }
}

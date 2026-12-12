import { Readable } from 'node:stream'
import { mkdir } from 'node:fs/promises'
import type { PrismaClient } from '@prisma/client'

import type { Session } from '../access'
import { fileStorage, uploadDir } from '../lib/storage'
import { CommandError, audit, cleanText, requireStaff } from './business'
import { imageTypeOf, readUpload, type IncomingFile } from './photos'

/**
 * The store logo and hero picture (settings permission only). The bytes go to
 * the same storage as every other picture (`dc_images`: UPLOAD_DIR or S3) and
 * are read back, by anyone, only through `/api/files/store-logo|store-hero/<x>`.
 */

export const STORE_IMAGES = { logo: { maxBytes: 2 * 1024 * 1024, label: 'logo' }, hero: { maxBytes: 8 * 1024 * 1024, label: 'hero picture' } } as const
export type StoreImageKind = keyof typeof STORE_IMAGES
export type ImageStore = { getDataFromStream(stream: Readable, filename: string): Promise<{ id: string; extension: string; filesize: number; width: number; height: number }>; deleteAtSource(id: string, extension: string): Promise<void> }

const kindOf = (value: unknown): StoreImageKind => {
  const k = cleanText(value, 10)
  if (k !== 'logo' && k !== 'hero') throw new CommandError('Choose the logo or the hero picture.')
  return k
}
const columns = (k: StoreImageKind) => { const f = k === 'hero' ? 'heroImage' : 'logo'; return { id: `${f}_id`, extension: `${f}_extension`, filesize: `${f}_filesize`, width: `${f}_width`, height: `${f}_height` } }

/** Upload or replace. The old file is removed after the new one is in place. */
export async function setStoreImage(prisma: PrismaClient, session: Session | undefined, input: { kind: string; image: IncomingFile | Promise<IncomingFile> | Buffer }, images: ImageStore) {
  const actor = requireStaff(session, 'canManageSettings')
  const kind = kindOf(input.kind)
  const { maxBytes, label } = STORE_IMAGES[kind]
  const bytes = Buffer.isBuffer(input.image) ? input.image : await readUpload(input.image, maxBytes)
  if (bytes.length > maxBytes) throw new CommandError(`That ${label} is too large. The limit is ${Math.round(maxBytes / 1024 / 1024)} MB.`)
  const type = imageTypeOf(bytes)
  if (!type || !['jpg', 'png', 'webp'].includes(type.extension)) throw new CommandError(`The ${label} must be a JPEG, PNG or WebP picture.`)
  if (fileStorage('image').kind === 'local') await mkdir(uploadDir('image'), { recursive: true })
  const stored = await images.getDataFromStream(Readable.from(bytes), `${kind}.${type.extension}`)
  const c = columns(kind)
  const before = (await prisma.storeSettings.findUnique({ where: { id: 1 } })) as Record<string, unknown> | null
  try {
    await prisma.storeSettings.update({ where: { id: 1 }, data: { [c.id]: stored.id, [c.extension]: stored.extension, [c.filesize]: stored.filesize, [c.width]: stored.width, [c.height]: stored.height } })
  } catch (error) {
    await images.deleteAtSource(stored.id, stored.extension).catch(() => undefined)
    throw error
  }
  const oldId = before?.[c.id] as string | null, oldExt = before?.[c.extension] as string | null
  if (oldId && oldExt) await images.deleteAtSource(oldId, oldExt).catch(() => undefined)
  await audit(prisma as never, { actorId: actor.userId, action: `store_${kind}_set`, subjectKind: 'StoreSettings', subjectId: '1', after: { contentType: type.contentType, size: stored.filesize } })
  return { kind, url: `/api/files/store-${kind}/${kind}`, contentType: type.contentType, size: stored.filesize, width: stored.width, height: stored.height }
}

/** Remove the uploaded picture. The hero falls back to the shipped default; the logo to none. */
export async function removeStoreImage(prisma: PrismaClient, session: Session | undefined, input: { kind: string }, images: ImageStore) {
  const actor = requireStaff(session, 'canManageSettings')
  const kind = kindOf(input.kind)
  const c = columns(kind)
  const before = (await prisma.storeSettings.findUnique({ where: { id: 1 } })) as Record<string, unknown> | null
  const id = before?.[c.id] as string | null, ext = before?.[c.extension] as string | null
  if (!id || !ext) return { kind, removed: false, url: kind === 'hero' && before?.heroDefaultFile ? '/api/files/store-hero/hero' : null }
  await prisma.storeSettings.update({ where: { id: 1 }, data: { [c.id]: null, [c.extension]: null, [c.filesize]: null, [c.width]: null, [c.height]: null } })
  await images.deleteAtSource(id, ext).catch(() => undefined)
  await audit(prisma as never, { actorId: actor.userId, action: `store_${kind}_removed`, subjectKind: 'StoreSettings', subjectId: '1' })
  return { kind, removed: true, url: kind === 'hero' && before?.heroDefaultFile ? '/api/files/store-hero/hero' : null }
}

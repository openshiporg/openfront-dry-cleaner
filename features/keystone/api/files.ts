import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { PrismaClient } from '@prisma/client'

import { has } from '../access'
import { keystoneContext } from '../context'
import { fileStorage, uploadDir } from '../lib/storage'
import { guarded } from '../utils/business'
import { orderScope } from '../utils/views'
import { sessionFor } from './request-session'

const notFound = () => new Response('Not found', { status: 404 })
const TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic' }

/**
 * Order photos (intake, damage, proof, claim): to staff at the order's
 * location, to the signed-in customer who owns the order, or with the order's
 * public token. Local storage streams from disk; S3 redirects to a signed URL.
 */
/** The business logo: public by design (it is on the storefront), served from the image storage. */
async function serveLogo() {
  const db = guarded(keystoneContext.prisma as PrismaClient)
  const settings = await db.storeSettings.findUnique({ where: { id: 1 }, select: { logo_id: true, logo_extension: true } })
  if (!settings?.logo_id || !settings.logo_extension) return notFound()
  const filename = `${settings.logo_id}.${settings.logo_extension}`
  if (fileStorage('image').kind === 's3') return Response.redirect(await keystoneContext.sudo().images('dc_images').getUrl(settings.logo_id, settings.logo_extension as never), 302)
  const file = path.join(uploadDir('image'), filename)
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) return notFound()
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, { headers: { 'content-type': TYPES[settings.logo_extension.toLowerCase()] ?? 'application/octet-stream', 'content-length': String(info.size), 'cache-control': 'public, max-age=300' } })
}

export async function serveFile(request: Request, kind: string, id: string) {
  if (kind === 'store-logo') return serveLogo()
  if (kind !== 'order-photo' || !/^[a-z0-9-]{8,64}$/i.test(id)) return notFound()
  const session = await sessionFor(request).catch(() => undefined)
  const token = new URL(request.url).searchParams.get('token') || ''
  const db = guarded(keystoneContext.prisma as PrismaClient)
  const staff = Boolean(session?.itemId && has(session, 'canAccessDashboard'))
  const who = staff ? orderScope(session) : session?.itemId ? { customer: { userId: session.itemId } } : token.length >= 20 ? { publicToken: token } : null
  if (!who) return notFound()
  const photo = await db.orderPhoto.findFirst({ where: { id, order: who }, select: { image_filename: true, contentType: true } })
  const filename = photo?.image_filename
  if (!filename || filename.includes('/') || filename.includes('..')) return notFound()
  const type = TYPES[filename.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream'
  if (fileStorage().kind === 's3') {
    // sudo: the file field denies every GraphQL read; this route has already checked who is asking.
    return Response.redirect(await keystoneContext.sudo().files('dc_files').getUrl(filename), 302)
  }
  const file = path.join(uploadDir(), filename)
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) return notFound()
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, { headers: { 'content-type': type, 'content-length': String(info.size), 'content-disposition': 'inline', 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff' } })
}

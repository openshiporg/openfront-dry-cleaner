import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'

import { CUSTOMER_ROLE } from '../../features/keystone/access'
import { keystoneContext } from '../../features/keystone/context'
import { fileStorage, uploadDir } from '../../features/keystone/lib/storage'
import { serveFile } from '../../features/keystone/api/files'
import { publicStore } from '../../features/keystone/utils/customer-portal'
import { removeStoreImage, setStoreImage, type ImageStore } from '../../features/keystone/utils/store-images'
import { makeStaff, makeStore, prisma, type Store } from './helpers'

/** The store logo and hero picture: set by settings permission only, read by anyone at one URL each. */

let store: Store
before(async () => { store = await makeStore() })
after(async () => { await prisma.$disconnect() })

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
// A real JPEG: the image store reads its size.
const JPG = readFileSync(path.join(process.cwd(), 'public', 'dry-cleaner-hero.jpg'))
const images = () => keystoneContext.sudo().images('dc_images') as unknown as ImageStore
const read = (kind: string) => serveFile(new Request(`http://x.invalid/api/files/store-${kind}/${kind}`), `store-${kind}`, kind)
const urls = async () => (await publicStore(prisma)) as { logoUrl: string | null; heroImageUrl: string | null }

test('onboarding points the hero at the shipped default; the logo starts empty', async () => {
  const settings = await prisma.storeSettings.findUniqueOrThrow({ where: { id: 1 } })
  assert.equal(settings.heroDefaultFile, 'dry-cleaner-hero.jpg')
  assert.ok(existsSync(path.join(process.cwd(), 'public', settings.heroDefaultFile)))
  const seen = await urls()
  assert.equal(seen.heroImageUrl, '/api/files/store-hero/hero')
  assert.equal(seen.logoUrl, null)
  assert.equal((await read('logo')).status, 404)
  const hero = await read('hero')
  assert.equal(hero.status, 200)
  assert.equal(hero.headers.get('content-type'), 'image/jpeg')
  assert.match(hero.headers.get('cache-control') ?? '', /public/)
})

test('upload, public read, replace, remove (hero falls back to the default)', async () => {
  const set = await setStoreImage(prisma, store.owner.session, { kind: 'hero', image: PNG }, images())
  assert.equal(set.contentType, 'image/png')
  const mine = await read('hero')
  assert.equal(mine.status, 200)
  assert.equal(mine.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await mine.arrayBuffer()), PNG)
  const first = await prisma.storeSettings.findUniqueOrThrow({ where: { id: 1 } })

  await setStoreImage(prisma, store.owner.session, { kind: 'hero', image: JPG }, images())
  const second = await prisma.storeSettings.findUniqueOrThrow({ where: { id: 1 } })
  assert.notEqual(second.heroImage_id, first.heroImage_id)
  assert.equal((await read('hero')).headers.get('content-type'), 'image/jpeg')
  if (fileStorage('image').kind === 'local') assert.equal(existsSync(path.join(uploadDir('image'), `${first.heroImage_id}.${first.heroImage_extension}`)), false, 'the replaced file is gone')

  await setStoreImage(prisma, store.owner.session, { kind: 'logo', image: PNG }, images())
  assert.equal((await urls()).logoUrl, '/api/files/store-logo/logo')
  assert.equal((await read('logo')).status, 200)
  assert.deepEqual(await removeStoreImage(prisma, store.owner.session, { kind: 'logo' }, images()), { kind: 'logo', removed: true, url: null })
  assert.equal((await read('logo')).status, 404)
  assert.equal((await urls()).logoUrl, null)

  const gone = await removeStoreImage(prisma, store.owner.session, { kind: 'hero' }, images())
  assert.equal(gone.removed, true)
  assert.equal(gone.url, '/api/files/store-hero/hero')
  const back = await read('hero')
  assert.equal(back.status, 200)
  assert.equal(back.headers.get('content-type'), 'image/jpeg')
  assert.ok((await prisma.storeSettings.findUniqueOrThrow({ where: { id: 1 } })).heroImage_id === null)
})

test('type and size limits', async () => {
  await assert.rejects(setStoreImage(prisma, store.owner.session, { kind: 'hero', image: Buffer.from('<svg onload="x()"></svg>') }, images()), /JPEG, PNG or WebP/)
  await assert.rejects(setStoreImage(prisma, store.owner.session, { kind: 'logo', image: Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)]) }, images()), /too large/)
  await assert.rejects(setStoreImage(prisma, store.owner.session, { kind: 'banner', image: PNG }, images()), /logo or the hero/)
})

test('a customer login cannot change either picture, by command or by the generic list', async () => {
  const login = await makeStaff(CUSTOMER_ROLE)
  await assert.rejects(setStoreImage(prisma, login.session, { kind: 'hero', image: PNG }, images()), /does not allow/)
  await assert.rejects(removeStoreImage(prisma, login.session, { kind: 'logo' }, images()), /does not allow/)
  const ctx = keystoneContext.withSession(login.session as never)
  const res = (await ctx.graphql.raw({ query: `mutation { removeStoreImage(kind: "hero") { success error } }` })) as { data?: { removeStoreImage: { success: boolean; error: string } } }
  assert.equal(res.data?.removeStoreImage.success, false)
  const generic = (await ctx.graphql.raw({ query: `mutation { updateStoreSettings(where: { id: 1 }, data: { heroDefaultFile: "x.jpg", name: "Hacked" }) { id } }` })) as { errors?: unknown[] }
  assert.ok(generic.errors?.length, 'the generic update is refused')
  assert.notEqual((await prisma.storeSettings.findUniqueOrThrow({ where: { id: 1 } })).name, 'Hacked')
})

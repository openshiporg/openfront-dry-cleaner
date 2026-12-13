import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { sessionOf, key, makeCustomer, makeStore, prisma, type Store } from './helpers'
import { keystoneContext } from '../../features/keystone/context'
import { CUSTOMER_ROLE } from '../../features/keystone/access'
import { saveAccountContact, saveBusinessAccount } from '../../features/keystone/utils/account-admin'
import { setAutoChargeConsent, setCustomerAutoChargeConsent, setCustomerSmsConsent, setMySmsConsent, textId, mayChargeAutomatically } from '../../features/keystone/utils/consent'
import { notify } from '../../features/keystone/utils/notify'
import { policyTexts, reseedPolicyTexts, resetPolicyText, savePolicyTexts } from '../../features/keystone/utils/policies'
import { publicStore } from '../../features/keystone/utils/customer-portal'
import { confirmDisposalRules } from '../../features/keystone/utils/unclaimed'

/** Consent and policy wording (pass 2, section B): opt-in texts, agreed automatic charges, seeded wording that is never consent. */

let store: Store
before(async () => { store = await makeStore() })
after(async () => { await prisma.$disconnect() })

test('onboarding seeds the wording with the business details; edits are kept; default wording is not consent', async () => {
  const s = await prisma.storeSettings.findUniqueOrThrow({ where: { id: 1 } })
  for (const k of ['termsText', 'privacyPolicyText', 'claimPolicyText', 'unclaimedNoticeText', 'smsConsentText', 'autoChargeConsentText'] as const) assert.ok(s[k].length > 20, k)
  assert.match(s.termsText, /Harbor Cleaners/)
  assert.equal(s.disposalConfirmedAt, null, 'disposal stays unconfirmed')
  assert.equal(s.autoChargeOnReady, 'never')
  const view = (await policyTexts(prisma as never, store.owner.session)) as { texts: Record<string, { isShippedWording: boolean; edited: boolean }> }
  assert.equal(view.texts.termsText.isShippedWording, true)

  await savePolicyTexts(prisma as never, store.owner.session, { termsText: 'Our own terms.', termsUrl: 'https://harbor.invalid/terms' })
  await reseedPolicyTexts(prisma as never, store.owner.session)
  const after = await prisma.storeSettings.findUniqueOrThrow({ where: { id: 1 } })
  assert.equal(after.termsText, 'Our own terms.', 'a reseed never overwrites an edit')
  assert.equal(after.termsUrl, 'https://harbor.invalid/terms')
  assert.ok(after.policyTextsUpdatedById)
  await assert.rejects(savePolicyTexts(prisma as never, store.owner.session, { privacyPolicyUrl: 'javascript:alert(1)' }), /web address/)
  await assert.rejects(savePolicyTexts(prisma as never, store.counter.session, { termsText: 'x' }))
  await resetPolicyText(prisma as never, store.owner.session, { key: 'termsText' })
  assert.match((await prisma.storeSettings.findUniqueOrThrow({ where: { id: 1 } })).termsText, /Harbor Cleaners/)

  const pub = (await publicStore(prisma as never)) as Record<string, unknown>
  assert.equal(typeof pub.smsConsentText, 'string')
  assert.equal(pub.smsConsentTextId, textId(String(pub.smsConsentText)))
})

test('texts are opt-in: no consent means skipped with a reason; staff and the customer can record a yes and a stop', async () => {
  const c = await makeCustomer(store)
  const fresh = await prisma.customer.findUniqueOrThrow({ where: { id: c.id } })
  assert.equal(fresh.smsOptIn, false)
  assert.equal(fresh.smsConsentSource, 'none')

  const text = async () => prisma.notificationLog.findFirst({ where: { customerId: c.id, channel: 'sms' }, orderBy: { createdAt: 'desc' } })
  await notify(prisma as never, { kind: 'ready', key: `t-${key()}`, customerId: c.id })
  const skipped = await text()
  assert.ok(skipped, 'the skipped text is logged')
  assert.equal(skipped!.status, 'skipped')
  assert.match(skipped!.error ?? '', /no_sms_consent/)

  await setCustomerSmsConsent(prisma as never, store.counter.session, { customerId: c.id, optIn: true, source: 'counter', note: 'said yes at the desk' })
  const yes = await prisma.customer.findUniqueOrThrow({ where: { id: c.id } })
  assert.equal(yes.smsOptIn, true)
  assert.equal(yes.smsConsentSource, 'counter')
  assert.ok(yes.smsConsentAt)
  assert.match(yes.smsConsentText, /text me/i)
  assert.equal(await prisma.auditEvent.count({ where: { action: 'sms_consent_given', subjectId: c.id } }), 1)

  await setCustomerSmsConsent(prisma as never, store.counter.session, { customerId: c.id, optIn: false })
  const stopped = await prisma.customer.findUniqueOrThrow({ where: { id: c.id } })
  assert.equal(stopped.smsOptIn, false)
  assert.ok(stopped.smsOptOutAt)
})

test('automatic charges need the customer\'s own agreement to the words shown; saving a card is not it', async () => {
  const c = await makeCustomer(store)
  const staffNote = { customerId: c.id, scope: 'always' }
  // no card, no agreement
  await assert.rejects(setCustomerAutoChargeConsent(prisma as never, store.counter.session, { ...staffNote, textId: textId((await prisma.storeSettings.findUniqueOrThrow({ where: { id: 1 } })).autoChargeConsentText), note: 'in person' }), /Save a card first/)
  await prisma.savedCard.create({ data: { customerId: c.id, providerPaymentMethodId: `pm_${key()}`.slice(0, 40), brand: 'visa', last4: '4242', expMonth: 12, expYear: 2040, status: 'active', consentText: 'kept on file', consentAt: new Date() } as never })
  const words = (await prisma.storeSettings.findUniqueOrThrow({ where: { id: 1 } })).autoChargeConsentText
  await assert.rejects(setCustomerAutoChargeConsent(prisma as never, store.counter.session, { ...staffNote, textId: 'stale', note: 'in person' }), /changed/)
  await assert.rejects(setCustomerAutoChargeConsent(prisma as never, store.counter.session, { ...staffNote, textId: textId(words) }), /note/i)
  assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: c.id } })).autoChargeScope, 'none')

  await setCustomerAutoChargeConsent(prisma as never, store.counter.session, { ...staffNote, textId: textId(words), note: 'signed form in person' })
  const given = await prisma.customer.findUniqueOrThrow({ where: { id: c.id } })
  assert.equal(given.autoChargeScope, 'always')
  assert.equal(given.autoChargeConsentSource, 'staff')
  assert.equal(given.autoChargeConsentText, words)
  assert.ok(given.autoChargeConsentAt && given.autoChargeConsentById)

  assert.equal(mayChargeAutomatically({ autoChargeScope: 'delivery_only' }, 'counter', 'all'), false)
  assert.equal(mayChargeAutomatically({ autoChargeScope: 'delivery_only' }, 'pickup_delivery', 'delivery_only'), true)
  assert.equal(mayChargeAutomatically({ autoChargeScope: 'none' }, 'pickup_delivery', 'all'), false)
  assert.equal(mayChargeAutomatically({ autoChargeScope: 'always' }, 'pickup_delivery', 'never'), false)

  await setCustomerAutoChargeConsent(prisma as never, store.counter.session, { customerId: c.id, scope: 'none' })
  assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: c.id } })).autoChargeScope, 'none')
})

test('a customer with a login can say yes or no to texts from their account; editing the rules clears the confirmation', async () => {
  const c = await makeCustomer(store)
  const user = await prisma.user.create({ data: { name: 'Dana', email: `d-${key()}@tests.invalid`, password: 'x'.repeat(60), role: { connect: { id: (await prisma.role.findFirstOrThrow({ where: { name: CUSTOMER_ROLE.name } })).id } } } as never })
  await prisma.customer.update({ where: { id: c.id }, data: { userId: user.id } })
  const session = sessionOf(user as never, CUSTOMER_ROLE as never)
  await setMySmsConsent(prisma as never, session, { optIn: true })
  const on = await prisma.customer.findUniqueOrThrow({ where: { id: c.id } })
  assert.equal(on.smsOptIn, true)
  assert.equal(on.smsConsentSource, 'account')
  await setMySmsConsent(prisma as never, session, { optIn: false })
  assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: c.id } })).smsOptIn, false)

  await assert.rejects(confirmDisposalRules(prisma as never, store.counter.session, { waitingDays: 60, noticeMethod: 'letter' }), /manager/i)
  await confirmDisposalRules(prisma as never, store.manager.session, { waitingDays: 60, noticeMethod: 'letter', stateOrRegionNote: 'Check your state' })
  const confirmed = await prisma.storeSettings.findUniqueOrThrow({ where: { id: 1 } })
  assert.ok(confirmed.disposalConfirmedAt)
  // Changing a rule through the dashboard (Keystone's own update) takes the confirmation away; changing wording marks it edited.
  await keystoneContext.sudo().db.StoreSettings.updateOne({ where: { id: '1' }, data: { disposalWaitingDays: 30, termsText: 'Edited in the dashboard.' } })
  const edited = await prisma.storeSettings.findUniqueOrThrow({ where: { id: 1 } })
  assert.equal(edited.disposalConfirmedAt, null)
  assert.equal(edited.disposalConfirmedById, null)
  assert.equal((edited.policyTextState as Record<string, string>).termsText, 'edited')
  void setAutoChargeConsent
})

test('a manager gives an account contact a login and pay rights; the login sees only that account', async () => {
  const made = (await saveBusinessAccount(prisma as never, store.manager.session, { name: `Hotel ${key()}`.slice(0, 40), billingEmail: 'ap@hotel.invalid' })) as { accountId?: string; id?: string }
  const accountId = (made.accountId ?? made.id)!
  const created: string[] = []
  const login = async (data: { name: string; email: string; password: string }) => { const u = await prisma.user.create({ data: { name: data.name, email: data.email, password: 'x'.repeat(60), role: { connect: { id: (await prisma.role.findFirstOrThrow({ where: { name: CUSTOMER_ROLE.name } })).id } } } as never }); created.push(u.id); return { id: u.id } }
  const exists = async (email: string) => (await prisma.user.count({ where: { email } })) > 0
  await assert.rejects(saveAccountContact(prisma as never, store.counter.session, { accountId, name: 'Pat', email: 'pat@hotel.invalid' }, login, exists))
  const saved = (await saveAccountContact(prisma as never, store.manager.session, { accountId, name: 'Pat Lee', email: `pat-${key()}@hotel.invalid`, canPay: true, canViewInvoices: true, login: { password: 'a-first-password' } }, login, exists)) as { contactId?: string; id?: string }
  assert.equal(created.length, 1)
  const contact = await prisma.accountContact.findFirstOrThrow({ where: { accountId } })
  assert.equal(contact.userId, created[0])
  assert.equal(contact.canPay, true)
  const customer = await prisma.customer.findFirstOrThrow({ where: { userId: created[0] } })
  assert.equal(customer.businessAccountId, accountId)
  void saved
})

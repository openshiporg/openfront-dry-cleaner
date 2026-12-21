import { RepeatPickupPage } from '@/features/storefront/screens/RepeatPickupPage'

export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const

export default async function RepeatPickup({ params, searchParams }: {
  params: Promise<{ token: string }>
  searchParams: Promise<{ skip?: string | string[] }>
}) {
  const { token } = await params
  const { skip } = await searchParams
  const date = typeof skip === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(skip) ? skip : ''
  const day = new Date(date + 'T00:00:00Z')
  if (!/^[A-Za-z0-9_-]{32}$/.test(token) || !Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) {
    return <RepeatPickupPage />
  }
  return <RepeatPickupPage key={token + ':' + date} pickup={{ token, date }} />
}

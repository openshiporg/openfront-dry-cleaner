import Link from 'next/link'
import { keystoneClient } from '@/features/dashboard/lib/keystoneClient'
export default async function HomePage() {
  const r = await keystoneClient<{ storeSettings: { name: string } | null }>('query { storeSettings { name } }')
  return <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-6 p-6"><h1 className="text-2xl font-semibold">{r.success ? r.data.storeSettings?.name || 'Dry cleaner' : 'Dry cleaner'}</h1><Link className="w-fit rounded-md border px-4 py-2" href="/dashboard/platform/today">Open dashboard</Link></main>
}

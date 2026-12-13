import Link from 'next/link'
import { read } from '../lib/data'
import { Page } from '../shell/Page'
import { SetupForm } from './SetupForm'
import { PolicyStep } from '../settings/PolicyStep'
export default async function SetupPage() {
  const status = await read('setupStatus')
  if (!status.success) return <Page title="Setup" error={status.error} />
  if (status.data.setupDone)
    return (
      <Page title="Setup" settings={status.data}>
        <p>{status.data.storeName} is set up.</p>
        <PolicyStep />
        <Link className="underline" href="/dashboard/platform/pos">Take a new order</Link>
      </Page>
    )
  const catalog = await read('starterCatalog')
  return <Page title="Set up your business" error={catalog.error}>{catalog.success && <SetupForm catalog={catalog.data} />}</Page>
}

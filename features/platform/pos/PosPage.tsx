import Link from 'next/link'
import { read } from '../lib/data'
import { Page } from '../shell/Page'
import { Pos } from './Pos'
export default async function PosPage() {
  const status = await read('setupStatus')
  if (!status.success) return <Page title="New order" error={status.error} />
  if (!status.data.setupDone) return <Page title="New order"><Link href="/dashboard/platform/setup" className="underline">Set up your business first</Link></Page>
  const catalog = await read('posCatalog')
  return <Page title="New order" settings={status.data} error={catalog.error}>{catalog.success && <Pos status={status.data} initialCatalog={catalog.data} />}</Page>
}

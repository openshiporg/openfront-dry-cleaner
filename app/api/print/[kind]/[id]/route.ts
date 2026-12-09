import { printPage } from '@/features/keystone/api/print'

export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await params
  return printPage(request, kind, id)
}

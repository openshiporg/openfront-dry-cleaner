'use client'
import { Act } from './Act'

export function StatementsButton({ accountIds }: { accountIds?: string[] }) {
  return (
    <Act
      op="runStatements"
      vars={accountIds ? { accountIds } : {}}
      label={accountIds ? 'Run statement for this account' : 'Run statements'}
      say={(d) => `${d.invoiced} invoice${d.invoiced === 1 ? '' : 's'} issued, ${d.skipped} account${d.skipped === 1 ? '' : 's'} skipped (nothing to bill or not due).`}
    />
  )
}

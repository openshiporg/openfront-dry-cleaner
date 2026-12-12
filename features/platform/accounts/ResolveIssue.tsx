'use client'
import { Field, Input, inputClass } from '../lib/ui'
import { Act } from './Act'

export function ResolveIssue({ issueId }: { issueId: string }) {
  return (
    <Act compact op="resolveIssue" vars={{ issueId }} label="Mark settled" values={(f) => ({ resolution: String(f.get('resolution') || '') })}>
      <Field label="How it was settled"><Input className={inputClass} name="resolution" required minLength={3} /></Field>
    </Act>
  )
}

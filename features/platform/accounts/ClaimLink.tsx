'use client'
import { useEffect, useState } from 'react'
import { Btn, Field, Input, inputClass } from '../lib/ui'

/** The customer's own page for this claim: read the offer, accept or decline. Staff copy it into a message. */
export function ClaimLink({ path }: { path: string }) {
  const [url, setUrl] = useState(path)
  const [copied, setCopied] = useState('')
  useEffect(() => setUrl(window.location.origin + path), [path])
  return (
    <div className="grid gap-2" data-testid="claim-link">
      <Field label="Link for the customer">
        <Input className={inputClass + ' font-mono text-sm'} value={url} readOnly onFocus={(e) => e.currentTarget.select()} />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Btn
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url)
              setCopied('Link copied.')
            } catch {
              setCopied('Copying is blocked in this browser. Select the link above and copy it.')
            }
          }}
        >
          Copy link
        </Btn>
        <a className="inline-flex min-h-11 items-center rounded-md border px-3 text-sm underline" href={path} target="_blank" rel="noreferrer">Open</a>
        {copied && <span role="status" className="text-sm">{copied}</span>}
      </div>
    </div>
  )
}

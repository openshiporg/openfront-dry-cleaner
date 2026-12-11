'use client'
import type { RefObject } from 'react'
import { Btn, Input } from '../lib/ui'

export function ScanInput({
  input,
  code,
  setCode,
  pending,
  submit,
  ariaLabel,
}: {
  input: RefObject<HTMLInputElement | null>
  code: string
  setCode: (value: string) => void
  pending: boolean
  submit: () => void
  ariaLabel: string
}) {
  return (
    <form
      className="flex gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <Input
        ref={input}
        aria-label={ariaLabel}
        autoFocus
        autoComplete="off"
        value={code}
        onChange={(event) => setCode(event.target.value)}
      />
      <Btn type="submit">{pending ? 'Reading…' : 'Scan'}</Btn>
    </form>
  )
}

'use client'
import { useState } from 'react'
import { ActionForm } from '../lib/ActionForm'
import { label } from '../lib/format'
import { runOperation } from '../lib/request'
import { Btn, Choice, Field, Input, Section } from '../lib/ui'
import { ScanInput } from './ScanInput'
import { useScanQueue } from './useScanQueue'

type Row = {
  code: string
  error?: string | null
  warning?: string | null
  description?: string
  toStage?: string
}

export function ScanScreen({ data, locationId }: { data: any; locationId?: string }) {
  const [stage, setStage] = useState<string>(data.scanStages[0])
  const [mode, setMode] = useState('begin')
  const [rows, setRows] = useState<Row[]>([])
  const scanner = useScanQueue(async (code) => {
    const result = await runOperation('scanGarments', { locationId, stage, mode, codes: [code] })
    if (!result.success) {
      setRows((previous) => [{ code, error: result.error }, ...previous])
      return
    }
    setRows((previous) => [...result.data.results, ...previous].slice(0, 200))
  })
  const refocus = () => setTimeout(() => scanner.input.current?.focus(), 150)
  const refused = rows.filter((row) => row.error).length

  return (
    <div className="grid min-w-0 gap-4">
      <Section title="Scan pieces">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Stage">
            <Choice
              value={stage}
              onChange={(event) => {
                setStage(event.target.value)
                refocus()
              }}
            >
              {data.scanStages.map((value: string) => (
                <option key={value} value={value}>
                  {label(value)}
                </option>
              ))}
            </Choice>
          </Field>
          <Field label="Mode">
            <Choice
              value={mode}
              onChange={(event) => {
                setMode(event.target.value)
                refocus()
              }}
            >
              <option value="begin">Begin</option>
              <option value="complete">Complete</option>
            </Choice>
          </Field>
        </div>
        <ScanInput {...scanner} ariaLabel="Piece code" />
        {rows.length > 0 && (
          <>
            <p>
              {rows.length - refused} accepted · {refused} refused
            </p>
            <Btn onClick={() => setRows([])}>Clear scan list</Btn>
            <ol className="grid gap-2">
              {rows.map((row, index) => (
                <li
                  key={index}
                  className={
                    'rounded border p-3 text-sm ' + (row.error ? 'border-destructive' : '')
                  }
                >
                  <b>{row.code}</b> ·{' '}
                  {row.error || label(row.toStage || '') + ' · ' + (row.description || '')}
                  {row.warning && <p>{row.warning}</p>}
                </li>
              ))}
            </ol>
          </>
        )}
      </Section>
      <Section title="Send a piece back to the line">
        <ActionForm
          op="sendBackGarment"
          label="Send piece back"
          toVars={(form) => ({
            code: String(form.get('code')),
            reason: String(form.get('reason')),
            note: String(form.get('note')),
          })}
        >
          <Field label="Piece to send back">
            <Input name="code" required autoComplete="off" />
          </Field>
          <Field label="Reason">
            <Choice name="reason">
              {data.sendBackReasons.map((value: string) => (
                <option key={value} value={value}>
                  {label(value)}
                </option>
              ))}
            </Choice>
          </Field>
          <Field label="Note (required for other)">
            <Input name="note" />
          </Field>
        </ActionForm>
      </Section>
    </div>
  )
}

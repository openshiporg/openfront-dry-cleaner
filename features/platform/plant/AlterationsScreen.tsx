'use client'
import Link from 'next/link'
import { ActionForm } from '../lib/ActionForm'
import { label } from '../lib/format'
import { Choice, Field, Input, Section, useFormat } from '../lib/ui'

export function AlterationsScreen({ data, outsourced }: { data: any; outsourced: any }) {
  const { date, money } = useFormat()

  return (
    <div className="grid min-w-0 gap-4">
      <Section title="Alteration queue by due date">
        {!data.tasks.length && <p>No open alterations.</p>}
        {data.tasks.map((task: any) => (
          <Section key={task.id} title={task.name}>
            <Link href={'/dashboard/platform/orders/' + task.orderId}>
              Ticket {task.ticketNumber} · {task.customerName}
            </Link>
            <p className={task.overdue ? 'text-destructive' : ''}>
              {task.dueAt ? date(task.dueAt) : 'No due date'} · {label(task.status)}
            </p>
            <p>{task.detail}</p>
            <ActionForm
              op="setAlterationTask"
              vars={{ taskId: task.id }}
              label="Update task"
              toVars={(form) => ({
                status: String(form.get('status')),
                detail: String(form.get('detail')),
                ...(form.get('due')
                  ? { dueAt: new Date(String(form.get('due'))).toISOString() }
                  : {}),
              })}
            >
              <Field label="Status">
                <Choice name="status" defaultValue={task.status}>
                  {['todo', 'in_progress', 'done'].map((value) => (
                    <option key={value} value={value}>
                      {label(value)}
                    </option>
                  ))}
                </Choice>
              </Field>
              <Field label="Detail">
                <Input name="detail" defaultValue={task.detail} />
              </Field>
              <Field label="Due date">
                <Input name="due" type="datetime-local" />
              </Field>
            </ActionForm>
          </Section>
        ))}
      </Section>
      <Section title="Send out">
        {!outsourced.vendors.length ? (
          <p>
            Add a vendor in{' '}
            <Link className="underline" href="/dashboard/outsource-vendors">
              Outsource vendors
            </Link>{' '}
            first.
          </p>
        ) : (
          <ActionForm
            op="sendOut"
            label="Send pieces out"
            toVars={(form) => ({
              codes: String(form.get('codes'))
                .split(/[\s,]+/)
                .filter(Boolean),
              vendorId: String(form.get('vendor')),
              ...(form.get('due')
                ? { dueBackAt: new Date(String(form.get('due'))).toISOString() }
                : {}),
              vendorReference: String(form.get('reference')),
              note: String(form.get('note')),
            })}
          >
            <Field label="Piece codes (space or comma separated)">
              <Input name="codes" required />
            </Field>
            <Field label="Vendor">
              <Choice name="vendor">
                {outsourced.vendors.map((vendor: any) => (
                  <option key={vendor.id} value={vendor.id}>
                    {vendor.name}
                  </option>
                ))}
              </Choice>
            </Field>
            <Field label="Due back">
              <Input name="due" type="datetime-local" />
            </Field>
            <Field label="Vendor reference">
              <Input name="reference" />
            </Field>
            <Field label="Note">
              <Input name="note" />
            </Field>
          </ActionForm>
        )}
      </Section>
      <Section title="Outsourced work">
        {!outsourced.jobs.length && <p>No work out.</p>}
        {outsourced.jobs.map((job: any) => (
          <Section key={job.jobId} title={job.vendor.name}>
            <p className={job.overdue ? 'text-destructive' : ''}>
              {job.dueBackAt ? date(job.dueBackAt) : 'No due date'} · {label(job.status)}
            </p>
            {job.pieces.map((piece: any) => (
              <p key={piece.garmentId}>
                {piece.code} · {piece.description}
              </p>
            ))}
            {job.status !== 'returned' && (
              <ActionForm
                op="receiveBack"
                vars={{ jobId: job.jobId }}
                label="Receive back"
                toVars={(form) => ({
                  codes: String(form.get('codes') || '')
                    .split(/[\s,]+/)
                    .filter(Boolean),
                  ...(form.get('cost')
                    ? { costAmount: Math.round(Number(form.get('cost')) * 100) }
                    : {}),
                  note: String(form.get('note')),
                })}
              >
                <Field label="Piece codes back (leave empty for all pieces)">
                  <Input name="codes" />
                </Field>
                <Field label="Vendor cost">
                  <Input name="cost" type="number" step="0.01" min="0" />
                </Field>
                <Field label="Note">
                  <Input name="note" />
                </Field>
              </ActionForm>
            )}
            <p>{money(job.costAmount || 0)}</p>
          </Section>
        ))}
      </Section>
    </div>
  )
}

import { z } from 'zod'
import { adminAuth, AuthError } from '../auth/auth'
import { count, date, nonempty, orderedRange, range, weekday } from '../validation'
import { civilDate } from '../weekly/calendar'
import { weekCellSchema } from '../weekly/data'
import type { AdminPanelProps } from './useAdminPanel'

const sortOrder = count.max(2_147_483_647)
export const taskFields = z.object({
  label: z.string().trim().min(1), icon: z.string().refine((icon) => Boolean(icon.trim())),
  order: sortOrder, weekdays: z.array(weekday), active: z.boolean(),
})
export type TaskFields = z.infer<typeof taskFields>
const taskSchema = z.object({
  id: nonempty, label: z.string().nullable(), icon: z.string().nullable(), order: sortOrder.nullable(),
  weekdays: z.array(weekday), active: z.boolean().nullable(), archived: z.boolean().nullable(),
  applicable: z.boolean(), deletedOn: date.nullable(), effectiveFrom: date.nullable(), effectiveUntil: date.nullable(),
})
export type Task = z.infer<typeof taskSchema>
export const tasksSchema = z.object({ revision: count, today: date, tasks: z.array(taskSchema) })
export type Range = z.infer<typeof range>
const historyCell = weekCellSchema.extend({ label: z.string().nullable(), icon: z.string().nullable() })
export type HistoryCell = z.infer<typeof historyCell>
export const calendarRangeSchema = z.object({
  revision: count, today: date, maskedDates: z.array(date), history: z.array(historyCell),
})

const changeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('create'), payload: taskFields.extend({ effectiveDate: date }) }),
  z.object({ kind: z.literal('edit'), payload: taskFields.partial().extend({ taskId: nonempty, effectiveDate: date }) }),
  z.object({ kind: z.enum(['archive', 'restore', 'delete']), payload: z.object({ taskId: nonempty, effectiveDate: date }) }),
  z.object({ kind: z.literal('reorder'), payload: z.object({ taskIds: z.array(nonempty), effectiveDate: date }) }),
  z.object({ kind: z.literal('setDayStatus'), payload: orderedRange.safeExtend({ status: z.literal('kod_oca').nullable() }) }),
])
export type CalendarChange = z.infer<typeof changeSchema>
const writeReceipt = z.object({ revision: count, taskIds: z.array(nonempty), firstDate: date, lastDate: date.nullable() })

export function calendarWrite(
  { sessionId, householdId }: AdminPanelProps['access'], revision: number, change: CalendarChange,
) {
  const command = changeSchema.safeParse(change)
  const args = {
    p_household_id: householdId, p_expected_revision: revision, p_operation_id: crypto.randomUUID(),
    p_kind: command.data?.kind, p_payload: command.data?.payload,
  }
  return {
    run: async () => {
      if (!command.success) throw new AuthError('invalid_input')
      writeReceipt.parse(await adminAuth.calendarRpc(sessionId, 'mutate_calendar', args))
    },
    success: 'Promena je sačuvana.',
    retryable: true,
  }
}

const dateFormat = new Intl.DateTimeFormat('sr-Latn', { dateStyle: 'medium', timeZone: 'UTC' })

export function CalendarDate({ value }: { value: string }) {
  return dateFormat.format(civilDate(value))
}

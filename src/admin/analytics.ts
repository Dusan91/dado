import { z } from 'zod'
import { adminAuth, AuthError } from '../auth/auth'
import { count, date, nonempty, orderedRange } from '../validation'
import { addDays, mondayOf } from '../weekly/calendar'
import { countsSchema, type Counts } from '../weekly/data'
import type { Range } from './calendar'
import type { AdminPanelProps } from './useAdminPanel'

export const periods = {
  day: 'Dan',
  week: 'Nedelja',
  month: 'Mesec',
  year: 'Godina',
} as const

export const analyticsSelection = z.object({
  period: z.enum(Object.keys(periods) as [keyof typeof periods, ...Array<keyof typeof periods>]),
  date, compareDate: z.union([date, z.literal('')]),
})
export type Selection = z.infer<typeof analyticsSelection>
type Period = Selection['period']
export type { Counts }
const coverage = orderedRange.safeExtend({ ...countsSchema.shape, elapsedThrough: date.nullable(), partial: z.boolean() })
  .refine(({ done, due }) => done <= due)
export type Coverage = z.infer<typeof coverage>
const day = countsSchema.safeExtend({ date, masked: z.boolean(), status: z.enum(['future', 'masked', 'zero_due', 'due']) })
export type Day = z.infer<typeof day>
const datedTask = { label: z.string().nullable(), icon: z.string().nullable() }
const taskResult = countsSchema.safeExtend({ taskId: nonempty, ...datedTask })
export type TaskResult = z.infer<typeof taskResult>
const analytics = z.object({
  today: date, totals: countsSchema, buckets: z.array(coverage),
  comparison: coverage.safeExtend({ percentagePointChange: z.number().nullable() }).nullable(),
  byTask: z.array(taskResult), days: z.array(day),
  history: z.array(z.object({ ...datedTask, date, masked: z.boolean(), scheduled: z.boolean(), completed: z.boolean().nullable() })),
  successfulDays: count, currentStreak: count, longestStreak: count,
})
export type Analytics = z.infer<typeof analytics>

const groups: Record<Period, Period> = { day: 'day', week: 'week', month: 'week', year: 'month' }

export function periodRange(period: Period, date: string): Range {
  switch (period) {
    case 'day': return { firstDate: date, lastDate: date }
    case 'week': {
      const firstDate = mondayOf(date)
      const sunday = addDays(firstDate, 6)
      return { firstDate, lastDate: sunday < firstDate ? '9999-12-31' : sunday }
    }
    case 'month': {
      const firstDate = `${date.slice(0, 7)}-01`
      const dayAfterMonth = addDays(firstDate, 31)
      const lastDate = dayAfterMonth < firstDate ? '9999-12-31' : addDays(`${dayAfterMonth.slice(0, 7)}-01`, -1)
      return { firstDate, lastDate }
    }
    case 'year': return { firstDate: `${date.slice(0, 4)}-01-01`, lastDate: `${date.slice(0, 4)}-12-31` }
  }
}

export async function readAnalytics(
  { sessionId, householdId }: Pick<AdminPanelProps['access'], 'sessionId' | 'householdId'>,
  selection: Selection,
  taskId?: string,
  signal?: AbortSignal,
) {
  const parsed = analyticsSelection.safeParse(selection)
  if (!parsed.success) throw new AuthError('invalid_input')
  const { period, date, compareDate } = parsed.data
  const { firstDate, lastDate } = periodRange(period, date)
  const reference = compareDate || (firstDate > '0001-01-01' ? addDays(firstDate, -1) : '')
  return analytics.parse(await adminAuth.calendarRpc(sessionId, 'read_analytics', {
    p_household_id: householdId,
    p_first_date: firstDate,
    p_last_date: lastDate,
    p_group: groups[period],
    ...(period === 'week' && reference && !taskId && { p_compare: periodRange('week', reference) }),
    ...(taskId && { p_task_id: taskId }),
  }, signal))
}

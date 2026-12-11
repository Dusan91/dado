import { z } from 'zod'
import { count, date, nonempty } from '../validation'
import { addDays, mondayOf } from './calendar'

export const countsSchema = z.object({ done: count, due: count })
  .refine(({ done, due }) => done <= due)
export type Counts = z.infer<typeof countsSchema>

export const weekCellSchema = z.object({
  date, label: z.string(),
  // Snapshots cached before dated icons were returned may omit this.
  icon: z.string().optional(),
  scheduled: z.boolean(), masked: z.boolean(), completed: z.boolean().nullable(),
  canEdit: z.boolean(), token: z.string(),
})
export type WeekCell = z.infer<typeof weekCellSchema>

export const weekSchema = z.object({
  monday: date, today: date, timeZone: nonempty,
  columns: z.array(z.object({ date, masked: z.boolean(), counts: countsSchema })).length(7),
  rows: z.array(z.object({ id: nonempty, label: z.string(), icon: z.string(), cells: z.array(weekCellSchema).length(7) })),
  counts: countsSchema,
  rewards: z.object({ available: z.boolean().optional(), starDates: z.array(date), weeklyAchievement: z.boolean() }),
  revision: count,
}).refine(({ monday, columns, rows }) =>
  date.safeParse(monday).success && mondayOf(monday) === monday
  && columns.every((column, index) => column.date === addDays(monday, index))
  && rows.every(({ cells }) => cells.every((cell, index) => cell.date === columns[index]?.date)))
export type WeekSnapshot = z.infer<typeof weekSchema>

export const completionRequestSchema = z.object({
  householdId: nonempty, taskId: nonempty, date, desired: z.boolean(),
  observedToken: z.string(), operationId: nonempty,
})
export type CompletionRequest = z.infer<typeof completionRequestSchema>

const committed = z.object({
  status: z.literal('committed'), value: z.boolean(), token: z.string(), revision: count,
  completedDay: z.boolean().optional(),
})
export type CompletionReceipt = z.infer<typeof committed>
export const replayResultSchema = z.discriminatedUnion('status', [
  committed, z.object({ status: z.enum(['conflict', 'ineligible']) }),
])

export const dayCelebrationSchema = z.object({ operationId: nonempty, date, revision: count })
export type DayCelebration = z.infer<typeof dayCelebrationSchema>

const milestone = z.enum(['first_day', 'three_days', 'streak_7', 'streak_14', 'streak_30', 'tasks_100'])
export type Milestone = z.infer<typeof milestone>

export const rewardTotalsSchema = z.object({
  revision: count, today: date, currentStreak: count, longestStreak: count,
  successfulDays: count, milestones: z.array(milestone),
})
export type RewardTotals = z.infer<typeof rewardTotalsSchema>

export type CompletionResult = CompletionReceipt | {
  status: 'queued' | 'cancelled' | 'conflict' | 'ineligible'
}

export interface WeekState {
  week: WeekSnapshot | null
  today?: string
  provisionalDates?: readonly string[]
  rewardTotals?: RewardTotals
  online: boolean
  pending: Readonly<Record<string, boolean | undefined>>
  pendingCount: number
  rejected: 'conflict' | 'ineligible' | null
  temporaryFailure?: boolean
}

export interface WeeklyData {
  householdId: string
  queryScope: readonly ['paired' | 'demo', string]
  readWeek(householdId: string, anchor: string): Promise<WeekState>
  setCompletion(request: CompletionRequest): Promise<CompletionResult>
  subscribe(onInvalidate: (celebration?: DayCelebration, checkingAccess?: boolean) => void): () => void
}

export function cellKey(taskId: string, date: string) {
  return `${taskId}/${date}`
}

export function percentage({ done, due }: Counts) {
  return due > 0 ? Math.round(100 * done / due) : null
}

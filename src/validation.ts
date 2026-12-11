import { z } from 'zod'

export const nonempty = z.string().min(1)
export const count = z.number().int().nonnegative()
export const instant = z.string().refine((value) => Number.isFinite(Date.parse(value)))
export const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  if (value.startsWith('0000')) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
})
export const range = z.object({ firstDate: date, lastDate: date })
export const orderedRange = range.refine(({ firstDate, lastDate }) => firstDate <= lastDate)
export const weekday = z.number().int().min(1).max(7)

import { date } from './validation.ts'

export const resetPath = '/admin/reset-password'

export const appPaths = ['/', '/daily', '/admin', '/admin/login', resetPath, '/demo', '/demo/daily']

export function dailyLinkDate(search: string) {
  const dates = new URLSearchParams(search).getAll('date')
  if (dates.length !== 1) return null
  const parsed = date.safeParse(dates[0])
  return parsed.success ? parsed.data : null
}

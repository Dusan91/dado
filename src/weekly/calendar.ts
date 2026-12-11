export const householdZone = 'Europe/Belgrade'

const householdCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: householdZone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function householdToday(timeZone = householdZone) {
  const calendar = timeZone === householdZone ? householdCalendar : new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  })
  const parts = calendar.formatToParts(new Date())
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value
  return `${value('year')}-${value('month')}-${value('day')}`
}

export function civilDate(date: string) {
  return new Date(`${date}T00:00:00Z`)
}

export function addDays(date: string, days: number) {
  const next = civilDate(date)
  next.setUTCDate(next.getUTCDate() + days)
  return next.toISOString().slice(0, 10)
}

export function mondayOf(date: string) {
  return addDays(date, -((civilDate(date).getUTCDay() + 6) % 7))
}

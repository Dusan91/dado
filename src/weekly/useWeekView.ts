import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { beginAppChange } from '../pwa/pendingChanges'
import { householdToday, mondayOf } from './calendar'
import { cellKey, type DayCelebration, type WeekCell, type WeeklyData, type WeekState } from './data'

function canCelebrate(state: WeekState, { date, revision }: DayCelebration) {
  const { week, online, pending } = state
  return online && week?.today === date && week.revision >= revision
    && week.columns.some((column) => column.date === date && !column.masked)
    && week.rewards.starDates.includes(date)
    && !Object.keys(pending).some((key) => key.endsWith(`/${date}`))
}

export function useWeekView(data: WeeklyData, anchor: string | null) {
  const client = useQueryClient()
  const [view, setView] = useState<{ data: WeeklyData; anchor: string | null; state: WeekState | null; celebration?: DayCelebration }>()
  const [save, setSave] = useState<{ data: WeeklyData; saving: boolean; issue: WeekState['rejected'] | 'failed' }>()
  const session = useRef<{
    refresh: () => Promise<void>
    saving: boolean
    data: WeeklyData
    anchor: string | null
    intents: Map<string, string>
  } | null>(null)

  useEffect(() => {
    let active = true
    let requestVersion = 0
    let today = householdToday()
    const intents = new Map<string, string>()
    let received: DayCelebration | undefined
    let celebration: DayCelebration | undefined
    let timer: number | undefined
    let checkingAccess = false
    const current = { refresh, saving: false, data, anchor, intents }
    session.current = current

    function read(date: string) {
      const monday = mondayOf(date)
      const queryKey = ['week', ...data.queryScope, monday]
      return client.fetchQuery({
        queryKey,
        queryFn: async ({ signal }) => {
          const result = await data.readWeek(data.householdId, monday)
          signal.throwIfAborted()
          return result
        },
      })
    }

    async function refresh() {
      if (!active || checkingAccess) return
      const version = ++requestVersion
      try {
        const requestedDate = anchor ?? today
        let state = await read(requestedDate)
        if (!active || version !== requestVersion) return
        if (anchor === null) {
          today = state.today ?? state.week?.today ?? householdToday()
          if (mondayOf(requestedDate) !== mondayOf(today)) {
            state = await read(today)
            if (!active || version !== requestVersion) return
          }
        }
        if (state.week) {
          for (const key of intents.keys()) {
            if (!key.endsWith(`/${state.week.today}`)) intents.delete(key)
          }
        }
        if (celebration && !canCelebrate(state, celebration)) celebration = undefined
        if (received && canCelebrate(state, received)) {
          celebration = received
          window.clearTimeout(timer)
          timer = window.setTimeout(() => {
            celebration = undefined
            setView((previous) => previous && { ...previous, celebration: undefined })
          }, 2500)
        }
        received = undefined
        setView({ data, anchor, state, celebration })
      } catch {
        if (active && version === requestVersion) {
          received = undefined
          celebration = undefined
          setView({ data, anchor, state: null })
        }
      }
    }

    const unsubscribe = data.subscribe((event, checking = false) => {
      checkingAccess = checking
      if (checking) {
        ++requestVersion
        received = undefined
        celebration = undefined
        window.clearTimeout(timer)
        setView(undefined)
        return
      }
      if (event) {
        for (const [key, operationId] of intents) {
          if (operationId !== event.operationId) continue
          intents.delete(key)
          received = event
          break
        }
      }
      void refresh()
    })
    queueMicrotask(() => void refresh())
    return () => {
      active = false
      window.clearTimeout(timer)
      session.current = null
      unsubscribe()
    }
  }, [anchor, client, data])

  async function changeCompletion(taskId: string, cell: WeekCell, desired: boolean) {
    const current = session.current
    if (!current || current.data !== data || current.anchor !== anchor
      || current.saving || !cell.canEdit || cell.masked || !cell.scheduled) return
    current.saving = true
    const endChange = beginAppChange()
    setSave({ data, saving: true, issue: null })
    let issue: WeekState['rejected'] | 'failed' = null
    const key = cellKey(taskId, cell.date)
    const operationId = crypto.randomUUID()
    if (desired && cell.completed !== true) current.intents.set(key, operationId)
    else current.intents.delete(key)
    try {
      const result = await data.setCompletion({
        householdId: data.householdId,
        taskId,
        date: cell.date,
        desired,
        observedToken: cell.token,
        operationId,
      })
      if (result.status === 'conflict' || result.status === 'ineligible') {
        issue = result.status
      }
      await current.refresh()
    } catch {
      issue = 'failed'
      await current.refresh()
    } finally {
      if (issue) current.intents.delete(key)
      current.saving = false
      endChange()
      if (session.current === current) setSave({ data, saving: false, issue })
    }
  }

  const current = view?.data === data && view.anchor === anchor ? view : undefined
  return {
    state: current?.state,
    celebration: current?.celebration,
    saving: save?.data === data && save.saving,
    saveIssue: save?.data === data ? save.issue : null,
    refresh: () => session.current?.refresh(),
    changeCompletion,
  }
}

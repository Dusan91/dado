import { z } from 'zod'
import { AuthError } from '../auth/auth'
import type { AdminPanelProps } from '../admin/useAdminPanel'
import { count, date, instant, nonempty, weekday } from '../validation'

export type NotificationAdminRpc = <T>(sessionId: string, name:
  | 'read_notification_config' | 'read_notification_overview' | 'mutate_notification_config'
  | 'preview_notification_draft' | 'request_notification_test' | 'read_delivery_history', args: object
, signal?: AbortSignal) => Promise<T>

export const allDevices = 'authorized_devices_with_active_push'
export const conditions = {
  always: 'Uvek u zakazano vreme',
  incomplete_scheduled_tasks: 'Postoje nezavršene obaveze',
  no_tasks_completed: 'Nijedna obaveza nije završena',
  all_tasks_completed: 'Sve obaveze su završene',
}
export const weekdays = ['Ponedeljak', 'Utorak', 'Sreda', 'Četvrtak', 'Petak', 'Subota', 'Nedelja']
export const statuses = {
  scheduled: 'Zakazana', processing: 'Obrada u toku', sent: 'Prihvaćena od push servisa',
  skipped: 'Preskočena', failed: 'Neuspešna', cancelled: 'Otkazana',
}
export const deliveryTypes = { clock: 'Zakazana', celebration: 'Čestitka', test: 'Probna' }
export const permissions = { granted: 'Dozvoljeno', denied: 'Odbijeno', default: 'Nije odlučeno', unknown: 'Nepoznato' }
export const variables = {
  name: 'Ime', total_tasks: 'Ukupno obaveza', completed_tasks: 'Završene obaveze',
  remaining_tasks: 'Preostale obaveze', completion_percentage: 'Procenat završenih obaveza',
  streak: 'Niz uspešnih dana', date: 'Datum', day_name: 'Dan u nedelji',
}

const reasons: Record<string, string> = {
  expired: 'Obaveštenje više nije vremenski relevantno.',
  schedule_disabled: 'Pravilo je deaktivirano.',
  schedule_deleted: 'Pravilo je obrisano.',
  schedule_changed: 'Pravilo je izmenjeno, obrisano ili deaktivirano.',
  invalid_time_zone: 'Vremenska zona pravila nije važeća.',
  outside_schedule: 'Nema termina za izabrani datum.',
  device_not_targeted: 'Uređaj više nije među primaocima.',
  missing_child: 'Profil deteta nije podešen.',
  masked_day: 'Dan ima status „Kod Oca”.',
  no_tasks_due: 'Nema planiranih obaveza.',
  all_tasks_completed: 'Sve obaveze su završene.',
  condition_not_met: 'Uslov za slanje nije ispunjen.',
  future_day: 'Stanje obaveza za budući dan još nije potvrđeno.',
  device_unauthorized: 'Uređaj više nema autorizovan pristup.',
  push_unavailable: 'Uređaj nema aktivnu push pretplatu ili su obaveštenja isključena.',
  invalid_subscription: 'Push pretplata više ne važi.',
  provider_rejected: 'Push servis je odbio obaveštenje.',
  delivery_uncertain: 'Push servis nije potvrdio prijem zahteva.',
  destination_not_allowed: 'Odredište push servisa nije dozvoljeno.',
  invalid_payload: 'Sadržaj obaveštenja nije prihvaćen.',
  retry_scheduled: 'Zakazan je novi pokušaj.',
  retry_exhausted: 'Iscrpljeni su pokušaji slanja.',
  already_sent: 'Obaveštenje je već poslato za ovaj termin.',
}

export function reasonLabel(reason: string) {
  return Object.hasOwn(reasons, reason) ? reasons[reason] : `Nepoznat razlog (${reason}).`
}

function keys<T extends Record<string, string>>(labels: T) {
  return z.custom<keyof T & string>((value) => typeof value === 'string' && Object.hasOwn(labels, value))
}

const name = z.string().trim().min(1)
const ruleFields = z.object({
  id: nonempty.optional(), name: z.string(), enabled: z.boolean(), templateId: nonempty,
  target: z.enum([allDevices, 'selected_devices']), deviceIds: z.array(nonempty),
})
const completionRule = ruleFields.extend({ trigger: z.literal('completion'), condition: z.literal('all_tasks_completed') })
const clockRule = ruleFields.extend({
  trigger: z.literal('clock'), condition: keys(conditions), localTime: nonempty, timeZone: nonempty,
  recurrence: z.enum(['daily', 'once']), startsOn: date.nullable(), endsOn: date.nullable(), weekdays: z.array(weekday),
})
const ruleDraft = z.discriminatedUnion('trigger', [completionRule, clockRule])
export type RuleDraft = z.infer<typeof ruleDraft>
const savedRule = { id: nonempty, presetKey: z.enum(['morning', 'afternoon', 'evening', 'celebration']).nullable() }
// Read legacy dates so the rule can be repaired without blocking the rest of the dashboard.
const rule = z.discriminatedUnion('trigger', [
  completionRule.extend(savedRule),
  clockRule.extend({ ...savedRule, startsOn: nonempty.nullable(), endsOn: nonempty.nullable() }),
])
export type Rule = z.infer<typeof rule>
const localTime = /^(?:(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?|24:00(?::00(?:\.0+)?)?)$/
export const ruleCommand = ruleDraft.refine((value) => {
  if (!value.name.trim() || (value.target === 'selected_devices') !== (value.deviceIds.length > 0)) return false
  if (value.trigger === 'completion') return true
  if (!localTime.test(value.localTime) || !value.timeZone.trim()) return false
  return value.recurrence === 'once' ? value.startsOn !== null && value.endsOn === null
    : value.weekdays.length > 0 && (!value.startsOn || !value.endsOn || value.startsOn <= value.endsOn)
})
const templateDraft = z.object({ id: nonempty.optional(), name: z.string(), title: z.string(), body: z.string() })
export type TemplateDraft = z.infer<typeof templateDraft>
const template = templateDraft.extend({ id: nonempty, legacy_literal: z.boolean() })
export type Template = z.infer<typeof template>
const validTokens = Object.keys(variables).map((key) => `{{${key}}}`)
const notificationCopy = z.string().refine((value) =>
  Boolean(value.trim()) && !/\{\{|\}\}/.test(validTokens.reduce((copy, token) => copy.replaceAll(token, ''), value)))
export const templateCommand = templateDraft.extend({ name, title: notificationCopy, body: notificationCopy })
export const previewTemplate = templateCommand.pick({ title: true, body: true })
export const notificationSelection = z.object({ deviceId: nonempty, templateId: nonempty })

const deviceLabel = z.object({ id: nonempty, name: z.string() })
export type DeviceLabel = z.infer<typeof deviceLabel>
const device = deviceLabel.extend({
  enabled: z.boolean(), subscribed: z.boolean(), permission: keys(permissions), lastAccepted: instant.nullable(),
})
const config = z.object({
  revision: count, rules: z.array(rule), templates: z.array(template), devices: z.array(device),
  needsEveningReconciliation: z.boolean(),
})
export type Config = z.infer<typeof config>
const overview = z.object({
  activeSchedules: count, activeDevices: count, sent: count, failed: count, skipped: count,
  nextSend: z.object({ name: z.string(), instant }).nullable(), nextByRule: z.record(nonempty, instant.nullable()),
})
export type Overview = z.infer<typeof overview>
const preview = z.object({ title: z.string(), body: z.string(), reason: z.string().nullable(), nextOccurrence: instant.nullable() })
export type Preview = z.infer<typeof preview>
export const historyFilters = z.object({
  p_first_date: date.nullish(), p_last_date: date.nullish(), p_status: keys(statuses).nullish(),
  p_device_id: nonempty.nullish(), p_type: keys(deliveryTypes).nullish(), p_cursor: nonempty.nullish(),
}).refine(({ p_first_date, p_last_date }) => !p_first_date || !p_last_date || p_first_date <= p_last_date)
const historyPage = z.object({
  rows: z.array(z.object({
    id: nonempty, name: z.string(), type: keys(deliveryTypes), deviceName: z.string(), scheduledAt: instant,
    title: z.string().nullable(), body: z.string().nullable(), executedAt: instant.nullable(),
    status: keys(statuses), reason: z.string().nullable(), attempts: count,
  })),
  nextCursor: nonempty.nullable(), devices: z.array(deviceLabel),
})
export type Change =
  | { kind: 'saveRule'; payload: RuleDraft }
  | { kind: 'saveTemplate'; payload: TemplateDraft }
  | { kind: 'deleteRule' | 'disableDevicePush'; payload: { id: string } }

export type NotificationAdminProps = AdminPanelProps & { rpc: NotificationAdminRpc }

const responseSchemas = {
  read_notification_config: config, read_notification_overview: overview,
  mutate_notification_config: z.object({ id: nonempty, revision: count }),
  preview_notification_draft: preview, request_notification_test: z.object({ id: nonempty }),
  read_delivery_history: historyPage,
}

export function notificationCaller(sessionId: string, householdId: string, rpc: NotificationAdminRpc) {
  return async <T extends keyof typeof responseSchemas>(name: T, args: object = {}, signal?: AbortSignal) => {
    const schema: (typeof responseSchemas)[T] = responseSchemas[name]
    return schema.parse(await rpc(sessionId, name, { ...args, p_household_id: householdId }, signal)) as z.output<typeof schema>
  }
}

export function notificationWrite(call: ReturnType<typeof notificationCaller>, revision: number, change: Change) {
  const payload = change.kind === 'saveRule' ? ruleCommand.safeParse(change.payload)
    : change.kind === 'saveTemplate' ? templateCommand.safeParse(change.payload)
    : z.object({ id: nonempty }).safeParse(change.payload)
  const args = {
    p_operation_id: crypto.randomUUID(), p_expected_revision: revision,
    p_kind: change.kind, p_payload: payload.data,
  }
  let message = 'Promena je sačuvana.'
  return {
    run: async () => {
      if (!payload.success) throw new AuthError('invalid_input')
      try {
        await call('mutate_notification_config', args)
      } catch (error) {
        if (!(change.kind === 'disableDevicePush' && error instanceof AuthError && error.code === 'device_unauthorized')) throw error
        message = reasonLabel(error.code)
      }
    },
    get success() { return message },
    retryable: true,
  }
}

export function testWrite(call: ReturnType<typeof notificationCaller>, deviceId: string, templateId: string) {
  const args = { p_operation_id: crypto.randomUUID(), p_device_id: deviceId, p_template_id: templateId }
  let result = ''
  return {
    run: async () => {
      try {
        if (!notificationSelection.safeParse({ deviceId, templateId }).success) throw new AuthError('invalid_input')
        await call('request_notification_test', args)
        result = 'Probno obaveštenje je stavljeno u red za slanje. Ishod proverite u istoriji.'
      } catch (error) {
        if (error instanceof AuthError && error.code === 'rate_limited') {
          result = 'Dostignuto je ograničenje za probna slanja. Pokušajte ponovo kasnije.'
        } else if (error instanceof AuthError && (error.code === 'push_unavailable' || error.code === 'device_unauthorized')) {
          result = reasonLabel(error.code)
        } else {
          throw error
        }
      }
    },
    get success() { return result },
    uncertain: 'Nije potvrđeno da je probno obaveštenje stavljeno u red.',
    retryable: true,
  }
}

export function formatInstant(value: string | null | undefined, timeZone: string) {
  if (!value) return '—'
  const options = { dateStyle: 'medium', timeStyle: 'short' } as const
  try {
    return new Intl.DateTimeFormat('sr-Latn', { ...options, timeZone }).format(new Date(value))
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
    return `${new Intl.DateTimeFormat('sr-Latn', { ...options, timeZone: 'UTC' }).format(new Date(value))} (UTC)`
  }
}

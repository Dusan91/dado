import { z } from 'zod'
import { deviceAuth } from '../auth/auth'
import { count } from '../validation'

const change = { event: 'UPDATE', schema: 'public', table: 'household_revisions' }

const envelope = z.object({ topic: z.string() }).passthrough()
const messageSchema = z.object({
  event: z.string(), ref: z.string().nullish(), payload: z.unknown(),
})
const statusSchema = z.object({ status: z.string(), extension: z.string().optional() })
const replySchema = statusSchema.extend({
  response: z.object({ postgres_changes: z.array(z.object({ id: z.number().int(), filter: z.string() })).min(1) }),
})
const revisionSchema = z.union([z.number(), z.string().regex(/^\d+$/).transform(Number)]).pipe(count)
const updateSchema = z.object({
  ids: z.array(z.number().int()),
  data: z.object({
    schema: z.literal(change.schema), table: z.literal(change.table), type: z.literal(change.event),
    errors: z.unknown(),
    record: z.object({ household_id: z.string(), revision: revisionSchema }),
  }),
})

export function openRevisionFeed(sessionId: string, householdId: string, handlers: {
  ready: () => void
  notice: (revision: number) => void
  gap: () => void
}) {
  const topic = `realtime:household-revisions:${householdId}`
  const filter = `household_id=eq.${householdId}`
  const joinRef = '1'
  let socket: WebSocket | undefined
  let stopped = false
  let subscriptionId: number | undefined
  let serial = 1
  let heartbeat: number | undefined
  let pendingHeartbeat: string | undefined
  let token: string
  const joinTimeout = window.setTimeout(gap, 15_000)

  function stop() {
    if (stopped) return
    stopped = true
    window.clearTimeout(joinTimeout)
    window.clearInterval(heartbeat)
    socket?.close()
  }

  function gap() {
    if (stopped) return
    stop()
    handlers.gap()
  }

  function send(event: string, payload: object, ref = String(++serial), destination = topic) {
    if (stopped || socket?.readyState !== WebSocket.OPEN) return
    socket.send(JSON.stringify({
      event, topic: destination, payload, ref, join_ref: destination === topic ? joinRef : null,
    }))
  }

  async function refreshToken() {
    const credentials = await deviceAuth.revisionCredentials(sessionId)
    if (stopped || credentials.token === token) return
    token = credentials.token
    send('access_token', { access_token: token })
  }

  function receive({ data }: MessageEvent<string>) {
    if (stopped) return
    if (!deviceAuth.isCurrent(sessionId)) return gap()
    let value: unknown
    try {
      value = JSON.parse(data)
    } catch {
      return gap()
    }
    const { data: frame } = envelope.safeParse(value)
    if (!frame) return gap()
    if (frame.topic !== topic && frame.topic !== 'phoenix') return
    const { data: message } = messageSchema.safeParse(frame)
    if (!message) {
      if (frame.topic === topic) gap()
      return
    }
    const { event, ref, payload } = message
    const status = statusSchema.safeParse(payload).data
    if (frame.topic === 'phoenix' && event === 'phx_reply' && ref === pendingHeartbeat) {
      if (status?.status !== 'ok') return gap()
      pendingHeartbeat = undefined
    }
    if (frame.topic !== topic) return
    if (event === 'phx_error' || event === 'phx_close' || (event === 'system' && status?.status !== 'ok')) return gap()

    if (event === 'phx_reply' && ref === joinRef) {
      const reply = replySchema.safeParse(payload).data
      const subscription = reply?.response.postgres_changes[0]
      if (reply?.status !== 'ok' || subscription?.filter !== filter) return gap()
      subscriptionId = subscription.id
    }
    if (event === 'system' && status?.extension === 'postgres_changes' && subscriptionId !== undefined) {
      window.clearTimeout(joinTimeout)
      handlers.ready()
    }
    if (event === 'postgres_changes') {
      const update = updateSchema.safeParse(payload).data
      if (subscriptionId === undefined || !update?.ids.includes(subscriptionId)
        || update.data.errors || update.data.record.household_id !== householdId) return gap()
      handlers.notice(update.data.record.revision)
    }
  }

  async function connect() {
    const credentials = await deviceAuth.revisionCredentials(sessionId)
    if (stopped) return
    token = credentials.token
    socket = new WebSocket(credentials.socketUrl)
    socket.addEventListener('open', () => {
      if (!deviceAuth.isCurrent(sessionId)) return gap()
      send('phx_join', {
        config: { private: true, postgres_changes: [{ ...change, filter }] },
        access_token: token,
      }, joinRef)
      heartbeat = window.setInterval(() => {
        if (pendingHeartbeat) return gap()
        pendingHeartbeat = String(++serial)
        send('heartbeat', {}, pendingHeartbeat, 'phoenix')
        void refreshToken().catch(gap)
      }, 25_000)
    })
    socket.addEventListener('message', receive)
    socket.addEventListener('error', gap)
    socket.addEventListener('close', gap)
  }

  void connect().catch(gap)
  return stop
}

import { z } from 'zod'
import { resetPath } from '../routes'
import { beginAppChange } from '../pwa/pendingChanges'
import { nonempty } from '../validation'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

export const authConfigured = Boolean(url && key)
export const turnstileSiteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY

const factorsSchema = z.object({
  factors: z.array(z.object({ id: nonempty, factor_type: nonempty, status: nonempty })).optional(),
})
const tokenSchema = z.object({
  access_token: nonempty, refresh_token: nonempty, expires_in: z.number(),
  user: factorsSchema.extend({ id: nonempty, is_anonymous: z.boolean() }),
})
const sessionSchema = z.object({ id: nonempty, tokens: tokenSchema, expiresAt: z.number(), recovery: z.boolean() })
type Session = z.infer<typeof sessionSchema>

export type AdminAccess =
  | { step: 'signedOut' }
  | { step: 'denied' | 'reset'; sessionId: string }
  | { step: 'enroll'; sessionId: string; pendingFactorIds: string[] }
  | { step: 'authorized'; sessionId: string; householdId: string; timeZone: string; expiresAt: number }
  | { step: 'verify'; sessionId: string; factorId: string }

const bindingSchema = z.object({ householdId: nonempty, deviceId: nonempty, timeZone: nonempty })
export type DeviceBinding = z.infer<typeof bindingSchema>
export type DeviceAccess =
  | { status: 'captcha' }
  | { status: 'unpaired'; sessionId: string }
  | ({ status: 'paired'; expiresAt: number } & PairedIdentity)

const identitySchema = z.object({ sessionId: nonempty, principalId: nonempty })
export const pairedIdentitySchema = bindingSchema.extend(identitySchema.shape)
export type DeviceIdentity = z.infer<typeof identitySchema>
export type PairedIdentity = z.infer<typeof pairedIdentitySchema>

const selfAccessSchema = z.discriminatedUnion('status', [
  z.object({ status: z.enum(['unpaired', 'revoked']) }),
  bindingSchema.extend({ status: z.literal('paired') }),
  bindingSchema.omit({ deviceId: true }).extend({ status: z.literal('admin') }),
])
const adminAccessSchema = z.enum(['session_ended', 'denied', 'authorized', 'mfa_required'])
const authProblem = z.object({ error_code: nonempty })
const rpcProblem = z.object({ error: nonempty })
const pairingProblem = rpcProblem.extend({ retryAfterSeconds: z.number().nonnegative().optional() })

export const pairingChallenge = z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i)
const oneTimeCode = z.string().regex(/^\d{6}$/)
const pairingRequest = z.object({
  challengeId: pairingChallenge, code: oneTimeCode, deviceName: z.string().trim().min(1).max(80),
  requestId: pairingChallenge,
})
export type PairingRequest = z.infer<typeof pairingRequest>

export class AuthError extends Error {
  constructor(readonly code: string, readonly retryAfterSeconds?: number) {
    super(code)
  }
}

export function isAccessDenied(error: unknown) {
  return error instanceof AuthError && ['forbidden', 'unauthenticated', 'identity_mismatch'].includes(error.code)
}

async function request(path: string, method: string, body?: object, token?: string, signal?: AbortSignal): Promise<unknown> {
  if (!url || !key) throw new AuthError('configuration')

  const timeout = AbortSignal.timeout(15_000)
  const response = await fetch(`${url.replace(/\/$/, '')}${path}`, {
    method,
    headers: {
      apikey: key,
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    ...(body && { body: JSON.stringify(body) }),
    cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  if (!response.ok) {
    const problem = authProblem.safeParse(await response.json().catch(() => null))
    const fallback = {
      401: 'unauthenticated', 403: 'forbidden', 429: 'rate_limit',
      502: 'temporary_failure', 503: 'temporary_failure', 504: 'temporary_failure',
    }[response.status]
    throw new AuthError(problem.data?.error_code ?? fallback ?? 'request_failed')
  }
  return response.status === 204 ? undefined : response.json()
}

async function rpc<T>(name: string, body: object, token: string, signal?: AbortSignal): Promise<T> {
  const result = await request(`/rest/v1/rpc/${name}`, 'POST', body, token, signal)
  if (result && typeof result === 'object' && 'error' in result) {
    throw new AuthError(rpcProblem.safeParse(result).data?.error ?? 'request_failed')
  }
  return result as T
}

function captcha(captchaToken?: string) {
  return captchaToken ? { gotrue_meta_security: { captcha_token: captchaToken } } : {}
}

function sessionEnded(error: unknown) {
  return error instanceof AuthError && [
    'refresh_token_not_found', 'refresh_token_already_used', 'session_not_found',
    'session_expired', 'user_not_found',
  ].includes(error.code)
}

class SessionStore {
  readonly storageKey: string

  constructor(private readonly anonymous: boolean) {
    this.storageKey = `dado.auth.${url}.${anonymous ? 'device' : 'admin'}`
  }

  async run<T>(operation: () => Promise<T>) {
    // Refresh rotation and first-time signup must be serialized across tabs.
    const endChange = beginAppChange()
    try {
      return await navigator.locks.request(this.storageKey, operation)
    } finally {
      endChange()
    }
  }

  read(): Session | null {
    const stored = localStorage.getItem(this.storageKey)
    try {
      const { data: value } = sessionSchema.safeParse(JSON.parse(stored ?? 'null'))
      return value?.tokens.user.is_anonymous === this.anonymous ? value : null
    } catch {
      return null
    }
  }

  save(value: unknown, previous?: Session, recovery = false) {
    const { data: tokens } = tokenSchema.safeParse(value)
    if (!tokens || tokens.user.is_anonymous !== this.anonymous || (previous && previous.tokens.user.id !== tokens.user.id)) {
      throw new AuthError('identity_mismatch')
    }
    const session = {
      id: previous?.id ?? crypto.randomUUID(),
      tokens,
      expiresAt: Date.now() + tokens.expires_in * 1000,
      recovery: previous?.recovery ?? recovery,
    }
    localStorage.setItem(this.storageKey, JSON.stringify(session))
    return session
  }

  clear() {
    localStorage.removeItem(this.storageKey)
  }

  async current(forceRefresh = false) {
    const session = this.read()
    if (!session || (!forceRefresh && session.expiresAt > Date.now() + 60_000)) return session
    try {
      const tokens = await request('/auth/v1/token?grant_type=refresh_token', 'POST', {
        refresh_token: session.tokens.refresh_token,
      })
      return this.save(tokens, session)
    } catch (error) {
      if (!sessionEnded(error)) throw error
      this.clear()
      return null
    }
  }

  async require(id: string) {
    const session = await this.current()
    if (!session || session.id !== id) throw new AuthError('session_changed')
    return session
  }

  async logout(session: Session) {
    try {
      await request('/auth/v1/logout?scope=local', 'POST', undefined, session.tokens.access_token)
    } catch (error) {
      if (!sessionEnded(error)) throw error
    } finally {
      localStorage.removeItem(this.storageKey)
    }
  }
}

async function withSession<T>(store: SessionStore, session: Session, call: (token: string) => Promise<T>) {
  try {
    return await call(session.tokens.access_token)
  } catch (error) {
    if (!(error instanceof AuthError) || error.code !== 'unauthenticated') throw error
  }
  const refreshed = await store.current(true)
  if (!refreshed || refreshed.id !== session.id) throw new AuthError('session_changed')
  return call(refreshed.tokens.access_token)
}

const device = new SessionStore(true)
const admin = new SessionStore(false)
const verifierKey = `${admin.storageKey}.recovery`
const captchaRequired = Boolean(turnstileSiteKey)

export const deviceAuth = {
  storageKey: device.storageKey,
  localIdentity(): DeviceIdentity | null | undefined {
    const session = device.read()
    if (session?.id && session.tokens.user.id) {
      return { sessionId: session.id, principalId: session.tokens.user.id }
    }
    // A malformed record cannot unlock a partition or establish a logout.
    return localStorage.getItem(device.storageKey) === null ? null : undefined
  },
  isCurrent(id: string) {
    return device.read()?.id === id
  },
  async revisionCredentials(id: string) {
    if (!url || !key) throw new AuthError('configuration')
    const socketUrl = new URL(`${url.replace(/\/$/, '')}/realtime/v1/websocket`)
    socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:'
    socketUrl.search = new URLSearchParams({ apikey: key, vsn: '1.0.0' }).toString()
    const session = await device.run(() => device.require(id))
    return { socketUrl, token: session.tokens.access_token }
  },
  access(captchaToken?: string, lifecycle?: {
    paired: (access: Extract<DeviceAccess, { status: 'paired' }>) => Promise<void>
    revoked: (identity: DeviceIdentity) => Promise<void>
  }): Promise<DeviceAccess> {
    return device.run(async () => {
      const session = await device.current()
      if (session) {
        let access: z.infer<typeof selfAccessSchema> | undefined
        try {
          access = selfAccessSchema.parse(await withSession(device, session, (token) => rpc('get_access', {}, token)))
        } catch (error) {
          // Temporary denial (including a ban) does not invalidate the stored identity.
          if (!(error instanceof AuthError) || error.code !== 'session_changed') throw error
        }
        if (access?.status === 'paired') {
          const validated = device.read()
          if (!validated || validated.id !== session.id) throw new AuthError('session_changed')
          const grant = {
            ...access, sessionId: validated.id, principalId: validated.tokens.user.id,
            expiresAt: validated.expiresAt,
          }
          // Apply the grant before another tab can observe a private RPC denial.
          await lifecycle?.paired(grant)
          return grant
        }
        if (access?.status === 'unpaired') return { status: 'unpaired', sessionId: session.id }
        if (access) {
          if (access.status !== 'revoked') throw new AuthError('identity_mismatch')
          await lifecycle?.revoked({ sessionId: session.id, principalId: session.tokens.user.id })
        }
        device.clear()
      }
      if (captchaRequired && !captchaToken) return { status: 'captcha' }
      const tokens = await request('/auth/v1/signup', 'POST', captcha(captchaToken))
      return { status: 'unpaired', sessionId: device.save(tokens).id }
    })
  },
  pair(id: string, body: PairingRequest) {
    return device.run(async () => {
      if (!pairingRequest.safeParse(body).success) throw new AuthError('invalid_input')
      const session = await device.require(id)
      return withSession(device, session, async (token) => {
        const endpoint = import.meta.env.VITE_PAIRING_URL || (import.meta.env.DEV ? 'http://127.0.0.1:8787/pair' : '/pair')
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(15_000),
        })
        const result: unknown = await response.json()
        if (!response.ok) {
          const { data: problem } = pairingProblem.safeParse(result)
          throw new AuthError(problem?.error ?? 'request_failed', problem?.retryAfterSeconds)
        }
        return bindingSchema.parse(result)
      })
    })
  },
  rpc<T>(id: string, name: 'read_week' | 'read_rewards' | 'set_completion_with_reward'
    | 'read_push_state' | 'register_push' | 'report_push_permission' | 'set_push_preference',
    body: object, signal: AbortSignal, lifecycle?: {
      checkBinding: () => Promise<void>
      readDenied: () => Promise<void>
    }) {
    return device.run(async () => {
      signal.throwIfAborted()
      const session = device.read()
      if (!session || session.id !== id) throw new AuthError('session_changed')
      if (session.expiresAt <= Date.now()) throw new AuthError('unauthenticated')
      await lifecycle?.checkBinding()
      signal.throwIfAborted()
      try {
        return await rpc<T>(name, body, session.tokens.access_token, signal)
      } catch (error) {
        if ((name === 'read_week' || name === 'read_rewards') && isAccessDenied(error)) {
          // Record the denial under the same lock as grants and other private requests.
          await lifecycle?.readDenied()
        }
        throw error
      }
    })
  },
}

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function accessExpiresAt(session: Session) {
  const payload = session.tokens.access_token.split('.')[1]
  if (!payload) throw new AuthError('request_failed')
  const { data } = z.object({ exp: z.number() }).safeParse(JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))))
  if (!data) throw new AuthError('request_failed')
  const { exp } = data
  return Math.min(session.expiresAt, exp * 1000)
}

function adminRpc<T>(id: string, name: string, body: object, signal?: AbortSignal) {
  return admin.run(async () => {
    signal?.throwIfAborted()
    const session = await admin.require(id)
    if (session.recovery) throw new AuthError('forbidden')
    return withSession(admin, session, (token) => rpc<T>(name, body, token, signal))
  })
}

export const adminAuth = {
  storageKey: admin.storageKey,
  isCurrent(id: string) {
    return admin.read()?.id === id
  },
  access(): Promise<AdminAccess> {
    return admin.run(async () => {
      const session = await admin.current()
      if (!session) return { step: 'signedOut' }
      const sessionId = session.id
      const access = adminAccessSchema.parse(await withSession(admin, session, (token) => rpc('admin_access', {}, token)))
      if (access === 'session_ended') {
        admin.clear()
        return { step: 'signedOut' }
      }
      if (access === 'denied') return { step: 'denied', sessionId }
      if (access === 'authorized') {
        if (session.recovery) return { step: 'reset', sessionId }
        try {
          const current = await admin.require(sessionId)
          const household = selfAccessSchema.parse(await withSession(admin, current, (token) => rpc('get_access', {}, token)))
          if (household.status !== 'admin') return { step: 'denied', sessionId }
          const validated = admin.read()
          if (!validated || validated.id !== sessionId) return { step: 'signedOut' }
          return {
            step: 'authorized', sessionId, householdId: household.householdId, timeZone: household.timeZone,
            expiresAt: accessExpiresAt(validated),
          }
        } catch (error) {
          if (error instanceof AuthError && error.code === 'forbidden') return { step: 'denied', sessionId }
          throw error
        }
      }
      const user = factorsSchema.parse(await withSession(admin, session, (token) => request('/auth/v1/user', 'GET', undefined, token)))
      const factor = user.factors?.find(({ factor_type, status }) => factor_type === 'totp' && status === 'verified')
      if (factor) return { step: 'verify', sessionId, factorId: factor.id }
      if (session.recovery) return { step: 'reset', sessionId }
      const pendingFactorIds = (user.factors ?? [])
        .filter(({ factor_type, status }) => factor_type === 'totp' && status === 'unverified')
        .map(({ id }) => id)
      return { step: 'enroll', sessionId, pendingFactorIds }
    })
  },
  deviceRpc<T>(id: string, name: 'list_devices' | 'issue_code' | 'rename_device' | 'revoke_device', body: object, signal?: AbortSignal) {
    return adminRpc<T>(id, name, body, signal)
  },
  calendarRpc<T>(id: string, name: 'read_tasks' | 'read_admin_calendar_range' | 'mutate_calendar' | 'set_completion' | 'read_analytics', body: object, signal?: AbortSignal) {
    return adminRpc<T>(id, name, body, signal)
  },
  notificationRpc<T>(id: string, name: 'read_notification_config' | 'read_notification_overview'
    | 'mutate_notification_config' | 'preview_notification_draft' | 'request_notification_test' | 'read_delivery_history', body: object, signal?: AbortSignal) {
    return adminRpc<T>(id, name, body, signal)
  },
  signIn(email: string, password: string, captchaToken?: string) {
    return admin.run(async () => {
      const tokens = await request('/auth/v1/token?grant_type=password', 'POST', {
        email, password, ...captcha(captchaToken),
      })
      admin.save(tokens)
    })
  },
  requestRecovery(email: string, captchaToken?: string) {
    return admin.run(async () => {
      const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
      const challenge = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
      const redirect = encodeURIComponent(`${location.origin}${resetPath}`)
      await request(`/auth/v1/recover?redirect_to=${redirect}`, 'POST', {
        email, code_challenge: base64url(new Uint8Array(challenge)), code_challenge_method: 's256',
        ...captcha(captchaToken),
      })
      localStorage.setItem(verifierKey, verifier)
    })
  },
  recover(code: string) {
    return admin.run(async () => {
      const verifier = localStorage.getItem(verifierKey)
      if (!verifier) throw new AuthError('recovery_link')
      const tokens = await request('/auth/v1/token?grant_type=pkce', 'POST', {
        auth_code: code, code_verifier: verifier,
      })
      admin.save(tokens, undefined, true)
      localStorage.removeItem(verifierKey)
    })
  },
  enroll(id: string) {
    return admin.run(async () => {
      const { tokens } = await admin.require(id)
      // A reload cannot recover the secret for a previous unverified enrollment.
      const user = factorsSchema.parse(await request('/auth/v1/user', 'GET', undefined, tokens.access_token))
      for (const factor of user.factors ?? []) {
        if (factor.factor_type === 'totp' && factor.status === 'unverified') {
          await request(`/auth/v1/factors/${encodeURIComponent(factor.id)}`, 'DELETE', undefined, tokens.access_token)
        }
      }
      const result = await request('/auth/v1/factors', 'POST', {
        factor_type: 'totp', issuer: 'DADO',
      }, tokens.access_token)
      return z.object({ id: nonempty, totp: z.object({ secret: nonempty }) }).parse(result)
    })
  },
  verify(id: string, factorId: string, code: string) {
    return admin.run(async () => {
      if (!oneTimeCode.safeParse(code).success) throw new AuthError('invalid_input')
      const session = await admin.require(id)
      const token = session.tokens.access_token
      const path = `/auth/v1/factors/${encodeURIComponent(factorId)}`
      const challenge = z.object({ id: nonempty }).parse(await request(`${path}/challenge`, 'POST', {}, token))
      const tokens = await request(`${path}/verify`, 'POST', { challenge_id: challenge.id, code }, token)
      admin.save(tokens, session)
    })
  },
  changePassword(id: string, password: string) {
    return admin.run(async () => {
      const session = await admin.require(id)
      if (!session.recovery) throw new AuthError('recovery_link')
      await request('/auth/v1/user', 'PUT', { password }, session.tokens.access_token)
      try {
        await admin.logout(session)
        return true
      } catch {
        return false
      }
    })
  },
  signOut() {
    return admin.run(async () => {
      try {
        const session = await admin.current()
        if (session) await admin.logout(session)
      } finally {
        localStorage.removeItem(admin.storageKey)
        localStorage.removeItem(verifierKey)
      }
    })
  },
}

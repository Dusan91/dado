// Disposable target only. Creates an isolated household and exact-cleanup fixtures.
// No stack reset, production secrets, or push delivery.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID, randomBytes, createHash } from 'node:crypto'

const exec = promisify(execFile)
const container = 'supabase_db_dado-accept-current'
const api = 'http://127.0.0.1:58321'
const build = '/private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode/dado-accept-current/app-build/assets'
const sql = async text => {
  // Query text (including fixture identifiers) goes to stdin, never command logs.
  const child = execFile('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-X', '-At', '-v', 'ON_ERROR_STOP=1'])
  child.stdin.end(text)
  return await new Promise((resolve, reject) => {
    let out = '', err = ''
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { err += d })
    child.on('exit', code => code ? reject(new Error(`Fixture SQL failed (${code}): ${err.split('\n').find(line => line.startsWith('ERROR:')) || 'investigate privately'}`)) : resolve(out.trim()))
  })
}
const home = randomUUID(), task = randomUUID()
const users = [], streams = [], passes = [], failures = []
const transport = []
const mailIds = []
const check = (name, ok) => (ok ? passes : failures).push(name)
let key
for (const file of await readdir(build)) {
  if (!file.endsWith('.js')) continue
  key ??= (await readFile(`${build}/${file}`, 'utf8')).match(/sb_publishable_[A-Za-z0-9_-]+/)?.[0]
}
if (!key) throw new Error('Disposable public key not found')
const http = async (path, token, body, method = 'POST') => {
  const response = await fetch(`${api}${path}`, {
    method, headers: { apikey: key, ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { status: response.status, data: await response.json().catch(() => null) }
}
const rpc = async (user, name, args = {}) => {
  const response = await http(`/rest/v1/rpc/${name}`, user.access_token, args)
  transport.push({ fixture: user.label ?? 'recovery', rpc: name, status: response.status })
  return response.data
}
const until = async condition => {
  for (let i = 0; i < 100; i++) {
    if (condition()) return true
    await delay(100)
  }
  return false
}
async function subscribe(user) {
  const frames = []
  const topic = `realtime:household-revisions:${home}`
  const socket = new WebSocket(`ws://127.0.0.1:58321/realtime/v1/websocket?apikey=${key}&vsn=1.0.0`)
  streams.push(socket)
  socket.onmessage = ({ data }) => frames.push(JSON.parse(data))
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  socket.send(JSON.stringify({
    topic, event: 'phx_join', ref: '1', join_ref: '1',
    payload: { config: { private: true, postgres_changes: [{ event: 'UPDATE', schema: 'public', table: 'household_revisions', filter: `household_id=eq.${home}` }] }, access_token: user.access_token },
  }))
  const ready = await until(() => frames.some(f => f.event === 'system' && f.payload.status === 'ok'))
  check(`signed ${user.label} revision subscription ready`, ready)
  return { frames, socket, changes: () => frames.filter(f => f.event === 'postgres_changes') }
}
try {
  const identity = await exec('docker', ['inspect', '--format', '{{index .Config.Labels "com.supabase.cli.project"}}', container])
  if (identity.stdout.trim() !== 'dado-accept-current') throw new Error('Disposable container identity mismatch')
  check('verified disposable target identity', true)
  for (const label of ['logout', 'expiry', 'live control']) {
    const response = await http('/auth/v1/signup', null, {})
    if (response.status !== 200 || !response.data?.access_token) throw new Error(`Anonymous fixture signup failed (${response.status})`)
    users.push({ ...response.data, label })
  }
  const today = await sql(`select (clock_timestamp() at time zone 'Europe/Belgrade')::date;`)
  await sql(`begin;
    insert into public.households(id,name) values ('${home}','Isolated authentication QA');
    insert into public.child_profiles(household_id,display_name) values ('${home}','QA child');
    insert into public.tasks(id,household_id) values ('${task}','${home}');
    insert into public.task_versions(household_id,task_id,effective_from,label,icon,sort_order,weekday_mask,is_active,is_archived)
      values ('${home}','${task}','${today}','Isolated QA task','book',0,127,true,false);
    ${users.map(u => `
      insert into public.profiles(user_id,display_name) values ('${u.user.id}','QA ${u.label}') on conflict do nothing;
      insert into public.household_members(household_id,user_id,role) values ('${home}','${u.user.id}','device');
      insert into public.devices(household_id,user_id,name) values ('${home}','${u.user.id}','QA ${u.label}');
    `).join('')}
    commit;`)
  const subscriptions = []
  for (const u of users) {
    check(`signed ${u.label} paired`, (await rpc(u, 'get_access'))?.status === 'paired')
    subscriptions.push(await subscribe(u))
  }
  const bump = () => sql(`update public.households set revision=revision+1 where id='${home}';`)
  await bump()
  const receivedInitial = []
  for (let i = 0; i < users.length; i++) {
    const received = await until(() => subscriptions[i].changes().length > 0)
    receivedInitial.push(received)
    check(`signed ${users[i].label} positive revision delivery`, received)
  }
  const before = subscriptions.map(s => s.changes().length)
  const logout = await http('/auth/v1/logout?scope=local', users[0].access_token)
  check('signed local logout accepted', logout.status === 204)
  const expiryId = JSON.parse(Buffer.from(users[1].access_token.split('.')[1], 'base64url')).session_id
  await sql(`update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id='${expiryId}';`)
  await bump()
  const receivedControl = await until(() => subscriptions[2].changes().length > before[2])
  check('still-authorized live subscriber receives post-termination revision', receivedControl)
  // Allow the same WAL update time to reach all subscribers.
  await delay(1500)
  if (receivedInitial[0] && receivedInitial[1] && receivedInitial[2] && receivedControl) {
    check('open logged-out subscriber receives no further private revisions', subscriptions[0].changes().length === before[0])
    check('open expired subscriber receives no further private revisions', subscriptions[1].changes().length === before[1])
  }
  for (const u of users.slice(0, 2)) {
    check(`signed ${u.label} get_access denied`, (await rpc(u, 'get_access'))?.error === 'forbidden')
    check(`signed ${u.label} read_week denied`, (await rpc(u, 'read_week', { p_household_id: home, p_anchor: today }))?.error === 'forbidden')
    check(`signed ${u.label} read_rewards denied`, (await rpc(u, 'read_rewards', { p_household_id: home, p_first_date: today, p_last_date: today }))?.error === 'forbidden')
    const direct = await http(`/rest/v1/household_revisions?household_id=eq.${home}&select=*`, u.access_token, undefined, 'GET')
    check(`signed ${u.label} direct revisions hidden`, direct.status === 200 && Array.isArray(direct.data) && direct.data.length === 0)
  }
  check('signed live control retains read access', (await rpc(users[2], 'read_week', { p_household_id: home, p_anchor: today }))?.rows?.length === 1)
  const rotated = await http('/auth/v1/token?grant_type=refresh_token', null, { refresh_token: users[2].refresh_token })
  transport.push({ fixture: 'live control', rpc: 'refresh_token', status: rotated.status })
  check('live control refresh rotates tokens without replacing principal', rotated.status === 200 && rotated.data.user?.id === users[2].user.id)
  if (rotated.data?.access_token) {
    const priorSession = JSON.parse(Buffer.from(users[2].access_token.split('.')[1], 'base64url')).session_id
    const nextSession = JSON.parse(Buffer.from(rotated.data.access_token.split('.')[1], 'base64url')).session_id
    check('live control refresh preserves signed session binding', priorSession === nextSession && (await rpc(rotated.data, 'get_access'))?.status === 'paired')
  }
  // Concurrent fifth-failure budget with real independent database connections.
  const principal = randomUUID(), session = randomUUID()
  const ip = `2001:db8:${principal.replaceAll('-', '').match(/.{4}/g).slice(0, 6).join(':')}`
  users.push({ user: { id: principal }, label: 'concurrency fixture' })
  await sql(`insert into auth.users(id,is_anonymous) values('${principal}',true);
    insert into auth.sessions(id,user_id) values('${session}','${principal}');`)
  const attempt = () => sql(`set role service_role;
    select public.redeem_pairing_code('${principal}','${session}','${ip}','${randomUUID()}','000000','QA throttle','${randomUUID()}');`)
  for (let i = 0; i < 4; i++) await attempt()
  const outcomes = await Promise.all([attempt(), attempt()])
  const errors = outcomes.map(o => JSON.parse(o.split('\n').at(-1))).sort((a, b) => a.error.localeCompare(b.error))
  check('concurrent fifth failure: one invalid_code, one throttled', errors[0].error === 'invalid_code' && errors[1].error === 'throttled')
  check('concurrent throttle includes bounded retry delay', errors[1].retryAfterSeconds >= 1 && errors[1].retryAfterSeconds <= 900)
  check('concurrent session budget contains exactly five failures', await sql(`select count(*) from dado_private.pairing_failures where session_id='${session}';`) === '5')
  // A separate disposable verified account avoids changing either QA stream's admin.
  const recoveryUser = randomUUID(), mailbox = `qa-recovery-${randomUUID()}`
  const email = `${mailbox}@example.test`
  users.push({ user: { id: recoveryUser }, label: 'recovery fixture' })
  await sql(`insert into auth.users(
    instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,
    raw_user_meta_data,created_at,updated_at,is_anonymous,confirmation_token,recovery_token,email_change,email_change_token_new)
    values('00000000-0000-0000-0000-000000000000','${recoveryUser}','authenticated','authenticated','${email}',
    extensions.crypt('Dado-Local-Only-2026!',extensions.gen_salt('bf')),now(),
    '{"provider":"email","providers":["email"]}','{}',now(),now(),false,'','','','');
    insert into auth.identities(provider_id,user_id,identity_data,provider,created_at,updated_at)
    values('${recoveryUser}','${recoveryUser}',jsonb_build_object('sub','${recoveryUser}','email','${email}','email_verified',true),'email',now(),now());`)
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const recovery = await http('/auth/v1/recover?redirect_to=http%3A%2F%2Flocalhost%3A5173%2Fadmin%2Freset-password', null, {
    email, code_challenge: challenge, code_challenge_method: 's256',
  })
  check('PKCE password recovery request accepted', recovery.status === 200)
  let messages = []
  for (let i = 0; i < 50; i++) {
    messages = (await fetch(`http://127.0.0.1:58324/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`).then(r => r.json())).messages
    if (messages.length) break
    await delay(100)
  }
  if (!messages.length) throw new Error('Recovery email not received in disposable mail catcher')
  mailIds.push(...messages.map(m => m.ID))
  const message = await fetch(`http://127.0.0.1:58324/api/v1/message/${messages[0].ID}`).then(r => r.json())
  const text = `${message.Text || ''} ${message.HTML || ''}`.replaceAll('&amp;', '&')
  const link = text.match(/https?:\/\/[^\s"<>]+\/auth\/v1\/verify\?[^\s"<>]+/)?.[0]
  if (!link) throw new Error('Recovery verification link missing')
  const verified = await fetch(link, { redirect: 'manual' })
  const callback = new URL(verified.headers.get('location'))
  check('recovery callback uses allowlisted application path', callback.origin === 'http://localhost:5173' && callback.pathname === '/admin/reset-password')
  const exchange = await http('/auth/v1/token?grant_type=pkce', null, { auth_code: callback.searchParams.get('code'), code_verifier: verifier })
  check('recovery code exchanged with original PKCE verifier', exchange.status === 200 && exchange.data.user?.id === recoveryUser)
  if (!exchange.data?.access_token) throw new Error('Recovery token exchange failed')
  const weak = await http('/auth/v1/user', exchange.data.access_token, { password: 'short' }, 'PUT')
  check('recovery rejects weak password', weak.status === 422)
  const password = `Dado-QA-${randomBytes(24).toString('base64url')}!a1`
  const changed = await http('/auth/v1/user', exchange.data.access_token, { password }, 'PUT')
  check('recovery accepts strong replacement password', changed.status === 200)
  await http('/auth/v1/logout?scope=local', exchange.data.access_token)
  const signin = await http('/auth/v1/token?grant_type=password', null, { email, password })
  check('recovered account signs in with replacement password', signin.status === 200 && signin.data.user?.id === recoveryUser)
  const deniedAdmin = await rpc(signin.data, 'admin_access')
  check('recovery alone does not provision administrator access', deniedAdmin === 'denied')
  const enrollment = await http('/auth/v1/factors', signin.data.access_token, { factor_type: 'totp', issuer: 'DADO QA' })
  const profile = await http('/auth/v1/user', signin.data.access_token, undefined, 'GET')
  check('Auth user endpoint returns the matching pending TOTP factor',
    Boolean(enrollment.data?.id) && profile.data?.factors?.some(
      ({ id, factor_type, status }) => id === enrollment.data.id && factor_type === 'totp' && status === 'unverified'))
} catch (error) {
  // No response bodies, tokens, SQL parameter logs or credentials in evidence.
  failures.push(error.message)
} finally {
  streams.forEach(s => s.close())
  if (mailIds.length) await fetch('http://127.0.0.1:58324/api/v1/messages', {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ IDs: mailIds }),
  })
  if (users.length) {
    const ids = users.map(u => `'${u.user.id}'`).join(',')
    try { await sql(`begin;
      delete from dado_private.pairing_failures where session_id in (select id from auth.sessions where user_id in (${ids}));
      delete from public.task_versions where household_id='${home}';
      delete from dado_private.schedule_eligibility_changes where household_id='${home}';
      delete from public.tasks where household_id='${home}';
      delete from public.devices where household_id='${home}';
      delete from public.household_members where household_id='${home}';
      delete from public.child_profiles where household_id='${home}';
      -- The revision retention trigger deliberately rejects deletes. Bypass only
      -- this exact fixture-row deletion, then restore triggers before FK cleanup.
      set local session_replication_role=replica;
      delete from public.household_revisions where household_id='${home}';
      set local session_replication_role=origin;
      delete from public.households where id='${home}';
      delete from auth.users where id in (${ids});
      commit;`) } catch (error) { failures.push(`Cleanup: ${error.message}`) }
    check('exact fixture cleanup', await sql(`select (select count(*) from public.households where id='${home}')+(select count(*) from auth.users where id in (${ids}));`) === '0')
  }
  const evidence = { testedAt: new Date().toISOString(), target: container, passes, failures, transport }
  await writeFile(process.env.DADO_QA_EVIDENCE ?? 'docs/auth-lifecycle-integration-evidence.json', JSON.stringify(evidence, null, 2) + '\n')
  console.log(JSON.stringify(evidence, null, 2))
  process.exitCode = failures.length ? 1 : 0
}

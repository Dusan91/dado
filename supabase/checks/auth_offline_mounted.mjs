// Current-source mounted QA; isolated Chrome, exact-ID disposable fixtures only.
import { spawn, execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { randomUUID, createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

const container = 'supabase_db_dado-accept-current'
const api = 'http://127.0.0.1:58321'
const origin = process.env.DADO_QA_ORIGIN || 'http://localhost:5881'
const root = '/private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode'
const profile = await mkdtemp(`${root}/dado-mounted-auth-`)
const home = randomUUID(), task = randomUUID(), users = [], browserUsers = []
const passes = [], failures = []
const check = (name, ok) => (ok ? passes : failures).push(name)
const sql = text => new Promise((resolve, reject) => {
  const child = execFile('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-X', '-At', '-v', 'ON_ERROR_STOP=1'], (error, out) => error ? reject(new Error('Disposable fixture SQL failed')) : resolve(out.trim()))
  child.stdin.end(text)
})
let chrome, socket, serial = 0, key
const pending = new Map()
const call = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++serial
  pending.set(id, { resolve, reject })
  socket.send(JSON.stringify({ id, method, params }))
})
const evaluate = async expression => {
  const wrapped = `(async () => { ${expression.includes('\n') || expression.includes(';') ? expression : `return (${expression})`} })()`
  const result = await call('Runtime.evaluate', { expression: wrapped, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) throw new Error('Browser evaluation failed: ' + (result.exceptionDetails.exception?.description ?? result.exceptionDetails.text))
  return result.result.value
}
const until = async expression => {
  for (let i = 0; i < 120; i++) {
    if (await evaluate(expression)) return true
    await delay(100)
  }
  return false
}
const rpc = async (path, token, body) => {
  const response = await fetch(`${api}${path}`, { method: 'POST', headers: { apikey: key, ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { status: response.status, data: await response.json().catch(() => null) }
}
const fingerprints = {}
for (const file of ['src/auth/auth.ts', 'src/auth/AdminAuth.tsx', 'src/auth/DeviceSession.tsx', 'src/weekly/liveData.ts', 'src/weekly/privateStorage.ts']) {
  fingerprints[file] = createHash('sha256').update(await readFile(file)).digest('hex')
}
try {
  const identity = await new Promise((resolve, reject) => execFile('docker', ['inspect', '--format', '{{index .Config.Labels "com.supabase.cli.project"}}', container], (error, out) => error ? reject(error) : resolve(out.trim())))
  if (identity !== 'dado-accept-current') throw new Error('Target identity mismatch')
  check('target identity and migrations 00-23 verified', await sql('select count(*) from supabase_migrations.schema_migrations;') === '24')
  const assets = `${root}/dado-accept-current/app-build/assets`
  for (const file of await readdir(assets)) {
    if (file.endsWith('.js')) key ??= (await readFile(`${assets}/${file}`, 'utf8')).match(/sb_publishable_[A-Za-z0-9_-]+/)?.[0]
  }
  if (!key) throw new Error('Disposable public key missing')
  for (let i = 0; i < (process.env.DADO_QA_ADMIN_ONLY ? 0 : 2); i++) {
    const response = await rpc('/auth/v1/signup', null, {})
    if (!response.data?.access_token) throw new Error('Anonymous fixture signup failed')
    users.push(response.data)
  }
  const today = await sql("select (clock_timestamp() at time zone 'Europe/Belgrade')::date;")
  if (users.length) await sql(`begin;
    insert into public.households(id,name) values('${home}','Mounted auth QA');
    insert into public.child_profiles(household_id,display_name) values('${home}','QA child');
    insert into public.tasks(id,household_id) values('${task}','${home}');
    insert into public.task_versions(household_id,task_id,effective_from,label,icon,sort_order,weekday_mask,is_active,is_archived)
      values('${home}','${task}','${today}','Mounted private QA task','book',0,127,true,false);
    ${users.map(u => `insert into public.profiles(user_id,display_name) values('${u.user.id}','Mounted QA') on conflict do nothing;
      insert into public.household_members(household_id,user_id,role) values('${home}','${u.user.id}','device');
      insert into public.devices(household_id,user_id,name) values('${home}','${u.user.id}','Mounted QA');`).join('')}
    commit;`)
  chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' })
  let port
  for (let i = 0; i < 100; i++) {
    try { port = (await readFile(`${profile}/DevToolsActivePort`, 'utf8')).split('\n')[0]; break } catch { await delay(100) }
  }
  if (!port) throw new Error('Chrome startup failed')
  const target = await fetch(`http://127.0.0.1:${port}/json/new?${origin}`, { method: 'PUT' }).then(r => r.json())
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  socket.onmessage = ({ data }) => {
    const value = JSON.parse(data), callback = pending.get(value.id)
    if (!callback) return
    pending.delete(value.id)
    if (value.error) callback.reject(new Error(value.error.message))
    else callback.resolve(value.result)
  }
  await call('Page.enable')
  if (!await until(`location.origin === ${JSON.stringify(origin)} && document.readyState === 'complete'`)) throw new Error('App did not mount')
  check('mounted source configured for verified disposable API', await evaluate(`(await import('/src/auth/auth.ts')).deviceAuth.storageKey.includes(${JSON.stringify(api)})`))
  if (!await until(`!!localStorage.getItem((await import('/src/auth/auth.ts')).deviceAuth.storageKey)`)) throw new Error('Initial browser anonymous signup unavailable')
  browserUsers.push(await evaluate(`JSON.parse(localStorage.getItem((await import('/src/auth/auth.ts')).deviceAuth.storageKey)).tokens.user.id`))
  for (let i = 0; i < users.length; i++) {
    const session = { id: randomUUID(), tokens: users[i], expiresAt: Date.now() + 3600000, recovery: false }
    await evaluate(`localStorage.setItem((await import('/src/auth/auth.ts')).deviceAuth.storageKey, ${JSON.stringify(JSON.stringify(session))})`)
    await call('Page.reload')
    if (!await until(`document.body.innerText.includes('Mounted private QA task')`)) {
      const discovery = await rpc('/rest/v1/rpc/get_access', users[i].access_token, {})
      failures.push(`Live private fixture did not render; get_access HTTP ${discovery.status}, status ${discovery.data?.status ?? discovery.data?.error ?? 'unavailable'}`)
      break
    }
    check(`signed ${i ? 'expiry' : 'logout'} mounted positive control`, true)
    const priorToken = await evaluate(`JSON.parse(localStorage.getItem((await import('/src/auth/auth.ts')).deviceAuth.storageKey)).tokens.access_token`)
    await evaluate(`const key = (await import('/src/auth/auth.ts')).deviceAuth.storageKey;
      const session = JSON.parse(localStorage.getItem(key)); session.expiresAt = Date.now()-1;
      localStorage.setItem(key,JSON.stringify(session));
      window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
      window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));`)
    check(`mounted ${i ? 'expiry' : 'logout'} resume refresh rotates token`, await until(`JSON.parse(localStorage.getItem((await import('/src/auth/auth.ts')).deviceAuth.storageKey))?.tokens.access_token !== ${JSON.stringify(priorToken)}`))
    check(`mounted ${i ? 'expiry' : 'logout'} resume refresh preserves identity`, await evaluate(`JSON.parse(localStorage.getItem((await import('/src/auth/auth.ts')).deviceAuth.storageKey))?.tokens.user.id === ${JSON.stringify(users[i].user.id)}`))
    check(`mounted ${i ? 'expiry' : 'logout'} same-session resume restores task`, await until(`document.body.innerText.includes('Mounted private QA task')`))
    // Dispatch the app's persisted-page lifecycle events without physical suspension.
    await evaluate(`window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}))`)
    if (i === 0) {
      check('signed mounted local logout accepted', (await rpc('/auth/v1/logout?scope=local', users[i].access_token)).status === 204)
    } else {
      const sessionId = JSON.parse(Buffer.from(users[i].access_token.split('.')[1], 'base64url')).session_id
      await sql(`update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id='${sessionId}';`)
    }
    await evaluate(`window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}))`)
    check(`mounted ${i ? 'database deadline' : 'signed logout'} resume conceals private task`, await until(`!document.body.innerText.includes('Mounted private QA task')`))
    await call('Page.reload')
    check(`mounted ${i ? 'database deadline' : 'signed logout'} reload remains concealed`, await until(`document.readyState === 'complete' && !document.body.innerText.includes('Mounted private QA task') && !!document.querySelector('#pairing-heading')`))
  }
  // Mounted AdminAuth with controlled access/enrollment: no real secret or admin modified.
  await call('Page.navigate', { url: `${origin}/admin` })
  if (!await until(`document.readyState === 'complete' && location.pathname === '/admin'`)) throw new Error('Admin route did not mount')
  await evaluate(`window.qaAuth = (await import('/src/auth/auth.ts')).adminAuth;
    window.qaAccess = 'enroll';
    window.qaSession = 'mounted-enrollment';
    window.qaMatching = () => ({step:'enroll', sessionId:qaSession, pendingFactorIds:['qa-factor']});
    qaAuth.isCurrent = id => id === qaSession;
    qaAuth.access = async () => {
      if (qaAccess === 'delay') return new Promise((resolve,reject) => {
        window.qaResolve = value => { window.qaResolve = null; resolve(value) };
        window.qaReject = () => { window.qaResolve = null; reject(Error('Temporary validation failure')) };
      });
      return qaMatching();
    };
    qaAuth.enroll = async () => ({id:'qa-factor',totp:{secret:'QA-NOT-A-REAL-SECRET'}});
    window.dispatchEvent(new StorageEvent('storage',{key:qaAuth.storageKey}));`)
  if (!await until(`!!document.querySelector('.auth-panel .page-action')`)) throw new Error('Enrollment control unavailable')
  await evaluate(`document.querySelector('.auth-panel .page-action').click()`)
  check('controlled enrollment secret rendered in mounted AdminAuth', await until(`document.querySelector('code')?.textContent === 'QA-NOT-A-REAL-SECRET'`))
  await evaluate(`Object.defineProperty(document,'hidden',{configurable:true,value:true}); document.dispatchEvent(new Event('visibilitychange'))`)
  await delay(100)
  check('enrollment secret concealed immediately on hidden visibility', await evaluate(`!document.querySelector('code')`))
  await evaluate(`window.qaAccess='delay'; Object.defineProperty(document,'hidden',{configurable:true,value:false}); document.dispatchEvent(new Event('visibilitychange'))`)
  await delay(100)
  check('enrollment secret concealed during delayed resume validation', await evaluate(`!document.querySelector('code')`))
  await evaluate(`window.qaResolve(qaMatching())`)
  check('enrollment secret restored after matching factor and session validation', await until(`!!document.querySelector('code')`))
  await evaluate(`window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))`)
  check('persisted pagehide conceals enrollment secret', await until(`!document.querySelector('code')`))
  await evaluate(`window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))`)
  check('persisted pageshow validates before showing enrollment', await until(`!!window.qaResolve && !document.querySelector('code')`))
  await evaluate(`window.qaReject()`)
  check('temporary validation failure keeps secret concealed', await until(`!!document.querySelector('.auth-panel button') && !document.querySelector('code')`))
  await evaluate(`Object.defineProperty(navigator,'onLine',{configurable:true,value:false}); window.dispatchEvent(new Event('offline'))`)
  check('offline keeps enrollment secret concealed', await evaluate(`!document.querySelector('code')`))
  await evaluate(`Object.defineProperty(navigator,'onLine',{configurable:true,value:true}); window.dispatchEvent(new Event('online'))`)
  check('reconnect keeps secret concealed during validation', await until(`!!window.qaResolve && !document.querySelector('code')`))
  await evaluate(`window.qaResolve({step:'denied',sessionId:qaSession})`)
  check('denied resume keeps enrollment secret concealed', await until(`!!document.querySelector('.auth-panel output') && !document.querySelector('code')`))
  await evaluate(`window.qaAccess='enroll'; window.dispatchEvent(new StorageEvent('storage',{key:qaAuth.storageKey}))`)
  if (!await until(`!!document.querySelector('.auth-panel .page-action')`)) throw new Error('Enrollment restart unavailable')
  await evaluate(`document.querySelector('.auth-panel .page-action').click()`)
  if (!await until(`!!document.querySelector('code')`)) throw new Error('Enrollment restart did not render')
  await evaluate(`window.qaSession='replacement'; window.dispatchEvent(new StorageEvent('storage',{key:qaAuth.storageKey}))`)
  check('replacement session cannot render old enrollment', await until(`!!document.querySelector('.auth-panel .page-action') && !document.querySelector('code')`))
  await evaluate(`document.querySelector('.auth-panel .page-action').click()`)
  if (!await until(`!!document.querySelector('code')`)) throw new Error('Replacement enrollment did not render')
  await evaluate(`window.qaMatching = () => ({step:'enroll',sessionId:qaSession,pendingFactorIds:['different-factor']});
    window.dispatchEvent(new StorageEvent('storage',{key:qaAuth.storageKey}));`)
  check('same session with a replaced factor cannot render the stale key', await until(`!!document.querySelector('.auth-panel .page-action') && !document.querySelector('code')`))
} catch (error) {
  failures.push(error.message)
} finally {
  socket?.close()
  chrome?.kill('SIGTERM')
  if (users.length || browserUsers.length) {
    const ids = [...users.map(u => u.user.id), ...browserUsers].map(id => `'${id}'`).join(',')
    try {
      await sql(`begin;
        delete from public.task_versions where household_id='${home}';
        delete from dado_private.schedule_eligibility_changes where household_id='${home}';
        delete from public.tasks where household_id='${home}';
        delete from public.devices where household_id='${home}';
        delete from public.household_members where household_id='${home}';
        delete from public.child_profiles where household_id='${home}';
        set local session_replication_role=replica;
        delete from public.household_revisions where household_id='${home}';
        set local session_replication_role=origin;
        delete from public.households where id='${home}';
        delete from auth.users where id in (${ids}); commit;`)
      check('exact mounted fixture cleanup', await sql(`select (select count(*) from public.households where id='${home}')+(select count(*) from auth.users where id in (${ids}));`) === '0')
    } catch (error) { failures.push(`Cleanup: ${error.message}`) }
  }
  const evidence = {
    testedAt: new Date().toISOString(), target: container, api, origin, fingerprints,
    scope: process.env.DADO_QA_ADMIN_ONLY ? 'Mounted current-source AdminAuth with controlled enrollment responses; live device scenarios not run' : 'Mounted current-source app; live signed device sessions; controlled admin enrollment responses',
    passes, failures,
    limitations: ['Synthetic persisted-page and visibility events, not physical sleep/BFCache.', 'Database-session deadline, not natural JWT expiry.', 'Admin enrollment responses controlled; no enrolled-admin recovery/TOTP acceptance.', 'No real in-flight HTTP crash or server wall-clock rollover.'],
  }
  await writeFile(process.env.DADO_QA_EVIDENCE ?? 'docs/auth-offline-mounted-evidence.json', JSON.stringify(evidence, null, 2) + '\n')
  console.log(JSON.stringify(evidence, null, 2))
  process.exitCode = failures.length ? 1 : 0
}

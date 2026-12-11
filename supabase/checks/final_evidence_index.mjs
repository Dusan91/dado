// Revalidate the exact final evidence set; never promote partial QA to READY.
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve, relative, join } from 'node:path'

const root = resolve('.')
const out = join(root, 'docs/final-retest-evidence')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const manifest = JSON.parse(await readFile(join(out, 'current-migrations/manifest.json'), 'utf8'))
for (const result of manifest.results) {
  const bytes = await readFile(join(out, 'current-migrations', result.evidence))
  if (sha(bytes) !== result.evidence_sha256) throw Error('Changed result evidence: ' + result.evidence)
}
const mismatches = []
for (const [name, digest] of Object.entries(manifest.application_files)) {
  if (sha(await readFile(join(root, name))) !== digest) mismatches.push(name)
}
async function inventory(directory) {
  const files = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) files.push(...await inventory(path))
    else if (entry.isFile() && entry.name !== 'final-index.json') {
      files.push({ path: relative(root, path), sha256: sha(await readFile(path)) })
    }
  }
  return files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
}
const evidence = await inventory(out)
const now = new Date()
const packet = {
  packet_hash_scheme: 'jcs-sha256-v1',
  run_id: process.env.OPENCODE_SESSION_ID || 'task-final-retest-local',
  target_agent: 'Tester',
  repository: root,
  task: 'task-final-retest',
  scope: 'Bounded local retest; not integrated release or security acceptance',
  constraints: ['No persistent migrations, grants, worker credentials or real push',
    'No credential/grant row closed without fresh defensive verification',
    'Earlier aggregate acceptance not carried forward'],
  status: 'PARTIAL_NOT_ACCEPTED',
  application_fingerprint: manifest.application_fingerprint,
  source_mismatches: mismatches,
  validated_at: now.toISOString(),
  expires_at: new Date(now.getTime() + 86400000).toISOString(),
  evidence,
}
// RFC 8785: UTF-16 key sorting and ECMAScript primitive serialization.
// Reject all non-JSON values, nonfinite numbers and ill-formed Unicode.
function jcs(value) {
  if (value === null) return 'null'
  if (typeof value === 'string') {
    if (!value.isWellFormed()) throw Error('Invalid Unicode')
    return JSON.stringify(value)
  }
  if (typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw Error('Nonfinite number')
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return '[' + value.map(jcs).join(',') + ']'
  if (typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) {
    throw Error('Non-JSON value')
  }
  return '{' + Object.keys(value).sort().map(key => jcs(key) + ':' + jcs(value[key])).join(',') + '}'
}
packet.packet_hash = 'sha256:' + sha(jcs(packet))
const path = join(out, 'final-index.json')
await writeFile(path, JSON.stringify(packet, null, 2) + '\n')
const saved = JSON.parse(await readFile(path, 'utf8'))
const expected = saved.packet_hash
delete saved.packet_hash
if ('sha256:' + sha(jcs(saved)) !== expected) throw Error('Saved evidence hash mismatch')
if (mismatches.length) throw Error('Changed source evidence: ' + mismatches.join(', '))
console.log(JSON.stringify({ status: packet.status, validated_at: packet.validated_at,
  expires_at: packet.expires_at, packet_hash: expected, evidence_files: evidence.length }))

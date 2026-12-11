// Reuse the repository's isolated Chrome transport without touching old evidence.
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const frozen = process.argv[2]?.endsWith('final_frozen.js')
const transport = (await readFile('supabase/checks/auth_offline_browser.mjs', 'utf8')).split('\ntry {')[0]
  .replace('/qa-auth-blank', '/demo/daily')
  .replace(
    "document.open(); document.write('<title>Isolated auth/offline QA</title>'); document.close()",
    frozen ? "void 0" : "const css = [...document.querySelectorAll('style,link[rel=stylesheet]')].map(el => el.cloneNode(true)); document.open(); document.write('<title>Isolated current-source QA</title>'); document.close(); document.head.append(...css)",
  )
const sourcePath = process.argv[2] || 'supabase/checks/integrated_browser.js'
const evidencePath = process.argv[3] || 'docs/final-retest-evidence/admin-notifications-mounted.json'
const source = await readFile(sourcePath, 'utf8')
const body = `
try {
  const evaluate = await start()
  ${frozen ? 'await delay(500)' : ''}
  ${frozen ? '' : 'await evaluate("document.body.innerHTML = \'<div id=root></div>\'")'}
  const result = await evaluate(${JSON.stringify(`(${source})()`)})
  result.harness_sha256 = ${JSON.stringify(createHash('sha256').update(source).digest('hex'))}
  await writeFile(${JSON.stringify(evidencePath)}, JSON.stringify(result, null, 2) + '\\n')
  console.log(JSON.stringify({passed:result.results.filter(r=>r.passed).length,failed:result.results.filter(r=>!r.passed)},null,2))
  process.exitCode = result.results.some(r => !r.passed) ? 1 : 0
} finally {
  if (chrome) await terminate(true)
}
`
// A data URL keeps this wrapper independent of application dependencies.
try {
  await import(`data:text/javascript;base64,${Buffer.from(transport + body).toString('base64')}`)
} catch (error) {
  await writeFile(evidencePath, JSON.stringify({ harness_error: error.message }, null, 2) + '\n')
  console.error(error.message)
  process.exitCode = 1
}

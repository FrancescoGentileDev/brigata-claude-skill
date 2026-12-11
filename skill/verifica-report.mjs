#!/usr/bin/env node
// Brigata: deterministic test-report check for the commis.
// Decides whether the station's surefire reports can be reused, runs the verify command when they
// cannot, and prints one compact JSON object: no console logs to read, no interpretation left.
//
// Usage:
//   node verifica-report.mjs --worktree <dir> [--branch <name>] [--tests A,B] [--all] [--reports <dir>] [--log <file>] [-- <verify command...>]
//   --branch   branch the worktree must be on: a mismatch stops with an error, nothing runs. Catches an
//              agent that pointed --worktree at another worktree (e.g. the task's instead of the group's).
//   --tests    group test classes (simple names; "Foo#method" is reduced to Foo). Reports are reused
//              only if every listed class has a fresh report and the worktree is clean.
//   --all      aggregate every report (full suite) instead of the listed tests.
//   --reports  report dir relative to the worktree, default target/surefire-reports.
//   --log      exact file the command output goes to (folder created, no suffix added), default <worktree>/target/brigata-verify.log.
//   -- cmd     verify command, run in the worktree when reports cannot be reused (or always with --all).
// Output: JSON with `cause` (null if green; else infra, compile, test, missing-report, unknown) and `report`,
// the exact object the commis returns. Exit code: 0 passed, 1 failed, 2 usage error.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const argv = process.argv.slice(2)
const sep = argv.indexOf('--')
const opts = sep >= 0 ? argv.slice(0, sep) : argv
const command = sep >= 0 ? argv.slice(sep + 1) : []
const opt = (name) => {
  const i = opts.indexOf(name)
  return i >= 0 ? opts[i + 1] : undefined
}
const usage = (msg) => {
  process.stdout.write(JSON.stringify({ error: msg }) + '\n')
  process.exit(2)
}

const worktree = opt('--worktree')
if (!worktree || !fs.existsSync(worktree)) usage(`--worktree missing or not found: ${worktree}`)
const all = opts.includes('--all')
const tests = (opt('--tests') || '').split(',').map((t) => t.trim().split('#')[0]).filter(Boolean)
const reportsDir = path.join(worktree, opt('--reports') || 'target/surefire-reports')
const logFile = opt('--log') || path.join(worktree, 'target', 'brigata-verify.log')

const git = (...args) => {
  const r = spawnSync('git', ['-C', worktree, ...args], { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : null
}

const branch = opt('--branch')
if (branch) {
  const head = git('rev-parse', '--abbrev-ref', 'HEAD')
  if (head !== branch) {
    process.stdout.write(JSON.stringify({
      error: `wrong worktree: ${worktree} is on branch ${head}, expected ${branch}. Use the worktree of the prompt, unchanged.`,
      passed: false, wrongWorktree: true,
    }) + '\n')
    process.exit(2)
  }
}

const decode = (s) => s
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#10;/g, ' ').replace(/&#13;/g, '').replace(/&amp;/g, '&')
const attr = (attrs, name) => {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)
  return m ? decode(m[1]) : undefined
}

// One surefire XML file → counts and failed cases.
const parseReport = (file) => {
  const xml = fs.readFileSync(file, 'utf8')
  const suite = /<testsuite\b([^>]*)>/.exec(xml)
  const sa = suite ? suite[1] : ''
  const num = (n) => Number(attr(sa, n) || 0)
  const failed = []
  const caseRe = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g
  for (let m; (m = caseRe.exec(xml));) {
    const body = m[2] || ''
    const bad = /<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/.exec(body)
    if (!bad) continue
    const message = attr(bad[2], 'message') || (bad[3] || '').trim().split('\n')[0] || ''
    failed.push({
      case: `${attr(m[1], 'classname') || ''}#${attr(m[1], 'name') || ''}`,
      kind: bad[1],
      message: decode(message).slice(0, 300),
    })
  }
  return { tests: num('tests'), failures: num('failures'), errors: num('errors'), skipped: num('skipped'), failed }
}

const listReports = () => (fs.existsSync(reportsDir)
  ? fs.readdirSync(reportsDir).filter((f) => /^TEST-.*\.xml$/.test(f)).map((f) => {
    const full = path.join(reportsDir, f)
    return { file: full, cls: f.slice(5, -4), mtime: fs.statSync(full).mtimeMs / 1000 }
  })
  : [])
// Environment problems, not code problems. Checked only when the exit code is not zero.
const INFRA = new RegExp([
  'Could not resolve dependencies', 'Could not transfer artifact', 'Cannot access .* in offline mode',
  'Non-resolvable (parent POM|import POM)', 'Connection (refused|reset|timed out)', 'UnknownHostException',
  'being used by another process', 'Unable to delete (directory|file)', 'EBUSY', 'EPERM', 'ENOSPC',
  'No space left on device', 'OutOfMemoryError', 'Cannot allocate memory', 'ETIMEDOUT',
  'Address already in use', 'is not recognized as an internal or external command', 'command not found', 'ENOENT',
].join('|'), 'i')
const COMPILE = /COMPILATION ERROR|Compilation failure|cannot find symbol/i
const simple = (cls) => cls.split('.').pop()

// Reports to use: fresh (newer than `since`), restricted to the group tests unless --all.
const evaluate = (since) => {
  const reports = listReports()
  const fresh = reports.filter((r) => r.mtime >= since)
  const missing = []
  const stale = []
  let chosen = fresh
  if (!all) {
    chosen = []
    for (const t of tests) {
      const hit = fresh.find((r) => simple(r.cls) === t || r.cls === t)
      if (hit) chosen.push(hit)
      else if (reports.some((r) => simple(r.cls) === t || r.cls === t)) stale.push(t)
      else missing.push(t)
    }
  }
  const totals = { tests: 0, failures: 0, errors: 0, skipped: 0 }
  const failed = []
  for (const r of chosen) {
    const p = parseReport(r.file)
    for (const k of Object.keys(totals)) totals[k] += p[k]
    failed.push(...p.failed)
  }
  return { reportFiles: chosen.length, missing, stale, totals, failed }
}

// The object the commis returns unchanged: keys are a subset of TEST_SCHEMA in servizio.js.
const buildReport = (o) => {
  const rep = {
    passed: o.passed,
    tests: o.totals.tests,
    failures: o.totals.failures,
    errors: o.totals.errors,
    compileError: o.compileError,
    source: o.source,
    details: [...o.failed.map((f) => `${f.case}: ${f.message}`), ...(o.errorLines || [])].slice(0, 30),
  }
  if (o.cause) rep.cause = o.cause
  if (o.log) rep.log = o.log
  return rep
}

// git failing (not a repo, locked index) = cleanliness unknown: never reuse reports then.
const status = git('status', '--porcelain')
const dirty = status === null ? ['(git status failed)'] : status.split('\n').filter(Boolean)
const lastCommit = Number(git('log', '-1', '--format=%ct') || 0)

const out = {
  worktree,
  mode: all ? 'all' : 'group',
  clean: dirty.length === 0,
  dirty: dirty.slice(0, 10),
  source: null,
  exitCode: null,
  compileError: false,
  cause: null,
  passed: false,
}
let outputText = ''

let result = null
// Reuse is allowed only for group mode with listed tests, a clean tree and fresh reports for each.
if (!all && tests.length && out.clean) {
  const r = evaluate(lastCommit)
  if (!r.missing.length && !r.stale.length && r.reportFiles) {
    result = r
    out.source = 'reports'
  }
}

if (!result) {
  if (!command.length) {
    const r = evaluate(all ? 0 : lastCommit)
    // Fresh reports with failed cases still count: 'test' comes before 'unknown'.
    const failedCases = r.totals.failures > 0 || r.totals.errors > 0
    Object.assign(out, r, { source: 'none', cause: failedCases ? 'test' : 'unknown', reason: 'reports not reusable and no command after --' })
    out.report = buildReport(out)
    process.stdout.write(JSON.stringify(out) + '\n')
    process.exit(1)
  }
  // Quote args for the shell (Windows needs a shell for mvn.cmd).
  const q = (a) => (/[\s"&|<>^,;=]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)
  const started = Date.now() / 1000
  const run = spawnSync(command.map(q).join(' '), { cwd: worktree, shell: true, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  const text = `${run.stdout || ''}\n${run.stderr || ''}`
  // Un comando che non arriva in fondo (spawn fallito, segnale, ENOBUFS) non lascia output utile: il motivo
  // va nel log e in testa ai details, così chef e tournant vedono perché. Resta fuori da outputText, che
  // serve solo alle regex delle cause: la causa infra per exit code null non deve dipendere dal messaggio.
  const abort = run.error ? `command not completed: ${run.error.message}`
    : run.signal ? `command killed by signal ${run.signal}` : null
  fs.mkdirSync(path.dirname(logFile), { recursive: true })
  fs.writeFileSync(logFile, abort ? `${text}\n${abort}\n` : text)
  out.exitCode = run.status
  out.minutes = Math.round((Date.now() / 1000 - started) / 6) / 10
  out.log = logFile
  // 1 s slack: some filesystems round mtimes down.
  result = evaluate(started - 1)
  out.source = 'run'
  outputText = text
  if (run.status !== 0) {
    // Only the decisive lines: errors and test summaries, capped.
    const decisive = text.split(/\r?\n/)
      .filter((l) => /\[ERROR\]|BUILD FAILURE|Tests run:.*(Failures: [1-9]|Errors: [1-9])|Exception/.test(l))
    out.errorLines = (abort ? [abort, ...decisive] : decisive)
      .filter((l, i, a) => a.indexOf(l) === i)
      .slice(0, 25)
      .map((l) => l.slice(0, 300))
  }
}

Object.assign(out, result)
out.failed = out.failed.slice(0, 30)
// Exit code null vale come successo solo senza run (riuso dei report): con un run vuol dire segnale,
// spawn fallito o ENOBUFS, cioè un comando che non è arrivato in fondo.
out.passed = (out.exitCode === 0 || (out.exitCode === null && out.source !== 'run'))
  && out.totals.failures === 0 && out.totals.errors === 0
  && !out.missing.length && !out.stale.length
  && (all || !tests.length || out.reportFiles > 0)
if (!out.passed) {
  const hasFailed = out.totals.failures > 0 || out.totals.errors > 0
  // Exit non zero conta solo con un run: col riuso dei report o senza comando l'exit code è null e non dice nulla.
  const nonZero = out.source === 'run' && out.exitCode !== 0
  // Precedenza: exit code null (segnale o spawn fallito) è sempre infra. Con exit code non zero e casi
  // falliti nei report la causa è 'test': un messaggio di test che contiene "ENOENT" o "Connection refused"
  // non è un problema d'ambiente. Poi infra, compile, test, missing-report, unknown.
  if (nonZero && out.exitCode === null) out.cause = 'infra'
  else if (nonZero && hasFailed) out.cause = COMPILE.test(outputText) ? 'compile' : 'test'
  else if (nonZero && INFRA.test(outputText)) out.cause = 'infra'
  else if (nonZero && COMPILE.test(outputText)) out.cause = 'compile'
  else if (hasFailed) out.cause = 'test'
  else if (!nonZero && (out.missing.length || out.stale.length || (!all && tests.length && out.reportFiles === 0))) out.cause = 'missing-report'
  else out.cause = 'unknown'
}
out.compileError = out.cause === 'compile'
out.report = buildReport(out)
process.stdout.write(JSON.stringify(out) + '\n')
process.exit(out.passed ? 0 : 1)

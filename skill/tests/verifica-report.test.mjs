import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ROOT } from './_harness.mjs'

const SCRIPT = path.join(ROOT, 'verifica-report.mjs')

const report = (cls, { failures = 0, errors = 0 } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="${cls}" tests="2" errors="${errors}" skipped="0" failures="${failures}">
  <testcase name="ok" classname="${cls}" time="0.01"/>
  <testcase name="bad" classname="${cls}" time="0.01">${failures ? '<failure message="expected: &lt;1&gt; but was: &lt;2&gt;" type="AssertionError">stack</failure>' : ''}${errors ? '<error type="NPE">java.lang.NullPointerException: x\n at y</error>' : ''}</testcase>
</testsuite>`

// A git worktree with one commit; reports can be written fresh or dated before the commit.
const repo = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brigata-vr-'))
  const git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' })
  git('init', '-q')
  git('config', 'user.email', 't@t')
  git('config', 'user.name', 't')
  fs.writeFileSync(path.join(dir, '.gitignore'), 'target/\n')
  fs.writeFileSync(path.join(dir, 'A.java'), 'class A {}\n')
  git('add', '.')
  git('commit', '-q', '-m', 'init')
  const reports = path.join(dir, 'target', 'surefire-reports')
  fs.mkdirSync(reports, { recursive: true })
  const write = (cls, opts = {}) => {
    const f = path.join(reports, `TEST-${cls}.xml`)
    fs.writeFileSync(f, report(cls, opts))
    if (opts.old) fs.utimesSync(f, new Date(2000, 0, 1), new Date(2000, 0, 1))
    if (opts.ageSec) { const t = new Date(Date.now() - opts.ageSec * 1000); fs.utimesSync(f, t, t) }
    return f
  }
  return { dir, write }
}

const runEnv = (env, ...args) => {
  // Su Windows i nomi delle variabili non distinguono maiuscole: si tolgono le varianti prima di sovrascrivere.
  const over = new Set(Object.keys(env).map((k) => k.toLowerCase()))
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !over.has(k.toLowerCase())))
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { ...base, ...env } })
  return { code: r.status, out: JSON.parse(r.stdout) }
}
const run = (...args) => runEnv({}, ...args)

// Un comando che finisce con exit code null. Su Windows la shell (ComSpec) non esiste e lo spawn fallisce;
// su POSIX la shell si uccide da sola con SIGKILL.
const nullExit = process.platform === 'win32'
  ? { env: { ComSpec: path.join(os.tmpdir(), 'non-esiste-brigata', 'cmd.exe') }, cmd: ['node', '-e', '0'] }
  : { env: {}, cmd: ['kill', '-9', '$$'] }

// Un report con mtime nel futuro: fresco per qualunque run, anche se scritto prima. Verde salvo opts.
const writeFuture = (dir, cls, opts = {}) => {
  const f = path.join(dir, 'target', 'surefire-reports', `TEST-${cls}.xml`)
  fs.writeFileSync(f, report(cls, opts))
  const t = new Date(Date.now() + 60 * 1000)
  fs.utimesSync(f, t, t)
}

test('report freschi e albero pulito: riuso, nessuna build', () => {
  const { dir, write } = repo()
  write('com.x.ATest')
  write('com.x.BTest')
  const r = run('--worktree', dir, '--tests', 'ATest,BTest#one', '--', 'node', '-e', 'process.exit(9)')
  assert.equal(r.code, 0)
  assert.equal(r.out.source, 'reports')
  assert.equal(r.out.exitCode, null)
  assert.equal(r.out.totals.tests, 4)
})

test('albero sporco: niente riuso', () => {
  const { dir, write } = repo()
  write('com.x.ATest')
  fs.writeFileSync(path.join(dir, 'A.java'), 'class A { int x; }\n')
  const r = run('--worktree', dir, '--tests', 'ATest')
  assert.equal(r.code, 1)
  assert.equal(r.out.clean, false)
  assert.equal(r.out.source, 'none')
})

test('report più vecchio del commit: stale', () => {
  const { dir, write } = repo()
  write('com.x.ATest', { old: true })
  const r = run('--worktree', dir, '--tests', 'ATest,ZTest')
  assert.equal(r.code, 1)
  assert.deepEqual(r.out.stale, ['ATest'])
  assert.deepEqual(r.out.missing, ['ZTest'])
})

test('failure ed error: casi e messaggi', () => {
  const { dir, write } = repo()
  write('com.x.ATest', { failures: 1 })
  write('com.x.BTest', { errors: 1 })
  const r = run('--worktree', dir, '--tests', 'ATest,BTest')
  assert.equal(r.code, 1)
  assert.equal(r.out.passed, false)
  assert.deepEqual(r.out.failed.map((f) => [f.case, f.kind, f.message]), [
    ['com.x.ATest#bad', 'failure', 'expected: <1> but was: <2>'],
    ['com.x.BTest#bad', 'error', 'java.lang.NullPointerException: x'],
  ])
})

test('report non riusabili: lancia il comando e legge i report nuovi', () => {
  const { dir } = repo()
  const maker = path.join(dir, 'target', 'make.mjs')
  fs.writeFileSync(maker, `import fs from 'node:fs'
fs.writeFileSync('target/surefire-reports/TEST-com.x.ATest.xml', ${JSON.stringify(report('com.x.ATest'))})`)
  const r = run('--worktree', dir, '--tests', 'ATest', '--', 'node', maker)
  assert.equal(r.code, 0, JSON.stringify(r.out))
  assert.equal(r.out.source, 'run')
  assert.equal(r.out.exitCode, 0)
  assert.ok(fs.existsSync(r.out.log))
})

test('comando che fallisce con pattern di compilazione: cause compile', () => {
  const { dir } = repo()
  const r = run('--worktree', dir, '--tests', 'ATest', '--', 'node', '-e', 'console.log("[ERROR] COMPILATION ERROR"); process.exit(3)')
  assert.equal(r.code, 1)
  assert.equal(r.out.exitCode, 3)
  assert.equal(r.out.cause, 'compile')
  assert.equal(r.out.compileError, true)
  assert.equal(r.out.report.cause, 'compile')
  assert.ok(r.out.errorLines.some((l) => l.includes('COMPILATION ERROR')))
})

test('exit 1 senza segnali e zero report: unknown, non più compile', () => {
  const { dir } = repo()
  const r = run('--worktree', dir, '--tests', 'ATest', '--', 'node', '-e', 'process.exit(1)')
  assert.equal(r.out.cause, 'unknown')
  assert.equal(r.out.compileError, false)
})

test('Could not resolve dependencies con exit 1: infra, compileError false', () => {
  const { dir } = repo()
  const r = run('--worktree', dir, '--tests', 'ATest', '--', 'node', '-e', 'console.log("[ERROR] Could not resolve dependencies for project"); process.exit(1)')
  assert.equal(r.out.cause, 'infra')
  assert.equal(r.out.compileError, false)
})

test('infra vince su compile quando compaiono entrambi', () => {
  const { dir } = repo()
  const r = run('--worktree', dir, '--tests', 'ATest', '--', 'node', '-e', 'console.log("COMPILATION ERROR\\nUnknownHostException"); process.exit(1)')
  assert.equal(r.out.cause, 'infra')
  assert.equal(r.out.compileError, false)
})

test('pattern infra senza distinzione di maiuscole', () => {
  const { dir } = repo()
  const r = run('--worktree', dir, '--tests', 'ATest', '--', 'node', '-e', 'console.log("connection REFUSED"); process.exit(1)')
  assert.equal(r.out.exitCode, 1)
  assert.equal(r.out.cause, 'infra')
})

test('exit 0 con testo infra e un report mancante: missing-report, non infra', () => {
  const { dir } = repo()
  const r = run('--worktree', dir, '--tests', 'ATest', '--', 'node', '-e', 'console.log("Connection refused: ENOENT")')
  assert.equal(r.out.source, 'run')
  assert.equal(r.out.exitCode, 0)
  assert.deepEqual(r.out.missing, ['ATest'])
  assert.equal(r.out.cause, 'missing-report')
  assert.equal(r.code, 1)
})

test('compile vince su test: exit non zero, COMPILATION ERROR e report fresco con failure', () => {
  const { dir } = repo()
  writeFuture(dir, 'com.x.ATest', { failures: 1 })
  // Albero sporco: niente riuso dei report, il comando gira.
  fs.writeFileSync(path.join(dir, 'B.java'), 'class B {}\n')
  const r = run('--worktree', dir, '--tests', 'ATest', '--', 'node', '-e', 'console.log("[ERROR] COMPILATION ERROR"); process.exit(1)')
  assert.equal(r.out.source, 'run')
  assert.equal(r.out.exitCode, 1)
  assert.equal(r.out.totals.failures, 1)
  assert.equal(r.out.cause, 'compile')
  assert.equal(r.out.compileError, true)
})

test('test vince su missing-report: exit 0, una classe fallisce e un\'altra non ha report', () => {
  const { dir } = repo()
  writeFuture(dir, 'com.x.ATest', { failures: 1 })
  const r = run('--worktree', dir, '--tests', 'ATest,ZTest', '--', 'node', '-e', '0')
  assert.equal(r.out.source, 'run')
  assert.equal(r.out.exitCode, 0)
  assert.deepEqual(r.out.missing, ['ZTest'])
  assert.equal(r.out.totals.failures, 1)
  assert.equal(r.out.cause, 'test')
})

test('exit code null: il motivo nel log e in testa ai details', () => {
  const { dir } = repo()
  const r = runEnv(nullExit.env, '--worktree', dir, '--tests', 'ATest', '--', ...nullExit.cmd)
  assert.equal(r.out.source, 'run')
  assert.equal(r.out.exitCode, null)
  assert.equal(r.out.cause, 'infra')
  assert.match(r.out.report.details[0], /^command (not completed: .*ENOENT|killed by signal SIGKILL)$/)
  assert.match(fs.readFileSync(r.out.log, 'utf8'), /command (not completed: .*ENOENT|killed by signal SIGKILL)/)
})

// Su Windows exit code null arriva solo da uno spawn fallito, che non produce output: il caso gira su POSIX.
test('exit code null con testo di compilazione: infra prima di compile',
  { skip: process.platform === 'win32' && 'su Windows exit code null non ha output' }, () => {
    const { dir } = repo()
    const r = run('--worktree', dir, '--tests', 'ATest', '--', 'sh', '-c', 'echo COMPILATION ERROR; kill -9 $$')
    assert.equal(r.out.exitCode, null)
    assert.match(fs.readFileSync(r.out.log, 'utf8'), /COMPILATION ERROR/)
    assert.equal(r.out.cause, 'infra')
    assert.equal(r.out.compileError, false)
  })

test('exit code null con --all e zero report: infra, non verde', () => {
  const { dir } = repo()
  const r = runEnv(nullExit.env, '--worktree', dir, '--all', '--', ...nullExit.cmd)
  assert.equal(r.out.source, 'run')
  assert.equal(r.out.exitCode, null)
  assert.equal(r.out.passed, false)
  assert.equal(r.out.cause, 'infra')
  assert.equal(r.out.report.passed, false)
  assert.equal(r.out.report.cause, 'infra')
  assert.equal(r.code, 1)
})

test('exit code null con report freschi e verdi: infra, non verde', () => {
  const { dir } = repo()
  writeFuture(dir, 'com.x.ATest')
  const all = runEnv(nullExit.env, '--worktree', dir, '--all', '--', ...nullExit.cmd)
  assert.equal(all.out.reportFiles, 1)
  assert.equal(all.out.passed, false)
  assert.equal(all.out.cause, 'infra')
  // Albero sporco: niente riuso, il comando gira anche in modalità gruppo.
  fs.writeFileSync(path.join(dir, 'B.java'), 'class B {}\n')
  const group = runEnv(nullExit.env, '--worktree', dir, '--tests', 'ATest', '--', ...nullExit.cmd)
  assert.equal(group.out.source, 'run')
  assert.equal(group.out.reportFiles, 1)
  assert.equal(group.out.passed, false)
  assert.equal(group.out.cause, 'infra')
  assert.equal(group.code, 1)
})

test('report.details: casi falliti poi errorLines, al massimo 30 voci', () => {
  const { dir } = repo()
  const cases = Array.from({ length: 10 }, (_, i) =>
    `<testcase name="t${i}" classname="com.x.ATest"><failure message="m${i}">s</failure></testcase>`).join('')
  const f = path.join(dir, 'target', 'surefire-reports', 'TEST-com.x.ATest.xml')
  fs.writeFileSync(f, `<testsuite name="com.x.ATest" tests="10" errors="0" skipped="0" failures="10">${cases}</testsuite>`)
  const t = new Date(Date.now() + 60 * 1000)
  fs.utimesSync(f, t, t)
  fs.writeFileSync(path.join(dir, 'B.java'), 'class B {}\n')
  const r = run('--worktree', dir, '--tests', 'ATest', '--', 'node', '-e', "for(let i=0;i<40;i++)console.log('[ERROR] riga '+i);process.exit(1)")
  assert.equal(r.out.cause, 'test')
  assert.equal(r.out.errorLines.length, 25)
  assert.equal(r.out.report.details.length, 30)
  assert.equal(r.out.report.details[0], 'com.x.ATest#t0: m0')
  assert.equal(r.out.report.details[9], 'com.x.ATest#t9: m9')
  assert.equal(r.out.report.details[10], '[ERROR] riga 0')
  assert.equal(r.out.report.details[29], '[ERROR] riga 19')
})

test('casi falliti: cause test, report con details', () => {
  const { dir, write } = repo()
  write('com.x.ATest', { failures: 1 })
  const r = run('--worktree', dir, '--tests', 'ATest')
  assert.equal(r.out.cause, 'test')
  assert.equal(r.out.compileError, false)
  assert.equal(r.out.report.failures, 1)
  assert.deepEqual(r.out.report.details, ['com.x.ATest#bad: expected: <1> but was: <2>'])
  assert.equal(r.out.failed[0].case, 'com.x.ATest#bad')
})

test('exit 0 con un report mancante: missing-report', () => {
  const { dir } = repo()
  const r = run('--worktree', dir, '--tests', 'ATest', '--', 'node', '-e', '0')
  assert.equal(r.code, 1)
  assert.equal(r.out.cause, 'missing-report')
})

test('verde: cause null e report senza cause né log col riuso', () => {
  const { dir, write } = repo()
  write('com.x.ATest')
  const r = run('--worktree', dir, '--tests', 'ATest')
  assert.equal(r.code, 0)
  assert.equal(r.out.cause, null)
  assert.equal('cause' in r.out.report, false)
  assert.equal('log' in r.out.report, false)
  assert.equal(r.out.report.passed, true)
  assert.equal(r.out.report.source, 'reports')
})

test('senza comando e report non riusabili: unknown, source none', () => {
  const { dir } = repo()
  const r = run('--worktree', dir, '--tests', 'ATest')
  assert.equal(r.out.cause, 'unknown')
  assert.equal(r.out.source, 'none')
  assert.equal(r.out.report.source, 'none')
})

test('senza comando, report non riusabili ma con casi falliti: test, non unknown', () => {
  const { dir, write } = repo()
  write('com.x.ATest', { failures: 1 })
  // BTest has no report: not reusable, source none.
  const r = run('--worktree', dir, '--tests', 'ATest,BTest')
  assert.equal(r.out.source, 'none')
  assert.equal(r.out.cause, 'test')
  assert.equal(r.out.compileError, false)
})

test('report: tests e errors vengono dai totali', () => {
  const { dir, write } = repo()
  write('com.x.BTest', { errors: 1 })
  const r = run('--worktree', dir, '--tests', 'BTest')
  assert.equal(r.out.report.errors, 1)
  assert.equal(r.out.report.tests, 2)
  assert.equal(r.out.report.failures, 0)
})

test('--log in una cartella nuova: file esatto, senza suffissi', () => {
  const { dir } = repo()
  const log = path.join(dir, 'nuova', 'sotto', 'verifica-g1-1.log')
  const r = run('--worktree', dir, '--tests', 'ATest', '--log', log, '--', 'node', '-e', 'console.log("ciao"); process.exit(1)')
  assert.equal(r.out.log, log)
  assert.equal(r.out.report.log, log)
  assert.ok(fs.readFileSync(log, 'utf8').includes('ciao'))
  assert.deepEqual(fs.readdirSync(path.dirname(log)), ['verifica-g1-1.log'])
})

test('chiavi di report incluse nelle proprietà di TEST_SCHEMA di servizio.js', () => {
  const src = fs.readFileSync(path.join(ROOT, 'servizio.js'), 'utf8')
  const start = src.indexOf('const TEST_SCHEMA = ') + 'const TEST_SCHEMA = '.length
  let depth = 0
  let end = start
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}' && --depth === 0) { end = i + 1; break }
  }
  const schema = new Function('return ' + src.slice(start, end))()
  const { dir } = repo()
  const reports = [
    run('--worktree', dir, '--tests', 'ATest', '--log', path.join(dir, 'l.log'), '--', 'node', '-e', 'process.exit(1)').out.report,
    run('--worktree', dir, '--tests', 'ATest').out.report,
  ]
  for (const rep of reports) {
    for (const k of Object.keys(rep)) assert.ok(k in schema.properties, `chiave fuori schema: ${k}`)
    if ('cause' in rep) assert.ok(schema.properties.cause.enum.includes(rep.cause), `cause fuori enum: ${rep.cause}`)
    assert.ok(schema.properties.source.enum.includes(rep.source), `source fuori enum: ${rep.source}`)
    for (const k of schema.required) assert.ok(k in rep, `chiave obbligatoria mancante: ${k}`)
  }
})

test('--all: somma tutti i report freschi', () => {
  const { dir, write } = repo()
  write('com.x.ATest', { ageSec: 10 })
  write('com.x.BTest', { ageSec: 10 })
  write('com.x.OldTest', { old: true })
  const r = run('--worktree', dir, '--all', '--', 'node', '-e', '0')
  assert.equal(r.out.mode, 'all')
  assert.equal(r.out.reportFiles, 0) // reports written before the run are not fresh for --all
  const r2 = run('--worktree', dir, '--all') // no command: every report counts, old ones too
  assert.equal(r2.out.reportFiles, 3)
})

test('argomenti sbagliati: exit 2', () => {
  const r = run('--worktree', path.join(os.tmpdir(), 'non-esiste-brigata'))
  assert.equal(r.code, 2)
  assert.match(r.out.error, /--worktree/)
})

test('--branch: worktree sul branch sbagliato, errore esplicito e nessuna build', () => {
  const { dir, write } = repo()
  write('ATest')
  spawnSync('git', ['-C', dir, 'checkout', '-q', '-b', 'task'])
  const marker = path.join(dir, 'ran.txt')
  const r = run('--worktree', dir, '--branch', 'task-g1', '--tests', 'ATest', '--', process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x')`)
  assert.equal(r.code, 2)
  assert.equal(r.out.wrongWorktree, true)
  assert.match(r.out.error, /is on branch task, expected task-g1/)
  assert.equal(fs.existsSync(marker), false)
  const ok = run('--worktree', dir, '--branch', 'task', '--tests', 'ATest')
  assert.equal(ok.code, 0)
  assert.equal(ok.out.source, 'reports')
})

// Failed case whose message looks like an infra problem, exit code 1: the tests failed, not the environment.
test('caso fallito con messaggio ENOENT o Connection refused ed exit 1: causa test, non infra', () => {
  for (const msg of ['ENOENT: no such file', 'Connection refused']) {
    const { dir } = repo()
    const cls = 'com.x.ATest'
    const f = path.join(dir, 'target', 'surefire-reports', `TEST-${cls}.xml`)
    fs.writeFileSync(f, `<testsuite name="${cls}" tests="1" errors="0" skipped="0" failures="1"><testcase name="bad" classname="${cls}"><failure message="${msg}" type="E">x</failure></testcase></testsuite>`)
    const t = new Date(Date.now() + 60 * 1000)
    fs.utimesSync(f, t, t)
    fs.writeFileSync(path.join(dir, 'B.java'), 'class B {}\n') // dirty tree: the command runs
    const r = run('--worktree', dir, '--tests', 'ATest', '--', 'node', '-e', `console.log(${JSON.stringify(msg)}); process.exit(1)`)
    assert.equal(r.out.source, 'run')
    assert.equal(r.out.exitCode, 1)
    assert.equal(r.out.cause, 'test', msg)
    assert.equal(r.out.report.cause, 'test')
  }
})

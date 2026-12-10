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

const run = (...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' })
  return { code: r.status, out: JSON.parse(r.stdout) }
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

test('comando che fallisce: exit code e righe d\'errore', () => {
  const { dir } = repo()
  const r = run('--worktree', dir, '--tests', 'ATest', '--', 'node', '-e', 'console.log("[ERROR] COMPILATION ERROR"); process.exit(3)')
  assert.equal(r.code, 1)
  assert.equal(r.out.exitCode, 3)
  assert.equal(r.out.compileError, true)
  assert.ok(r.out.errorLines.some((l) => l.includes('COMPILATION ERROR')))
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

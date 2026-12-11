import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findRunJson, loadRun, normRepo, extractCheckPlan, loadCheckPlan } from '../comune.mjs'

// Fake ~/.claude/projects tree: <root>/<project>/<session>/workflows/<id>.json.
const fakeRoot = (id, run) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'brigata-comune-'))
  fs.mkdirSync(path.join(root, 'progetto-a', 'sessione-1'), { recursive: true })
  const dir = path.join(root, 'progetto-b', 'sessione-2', 'workflows')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(root, 'file-sciolto.txt'), 'x')
  const file = path.join(dir, `${id}.json`)
  fs.writeFileSync(file, JSON.stringify(run))
  return { root, file }
}

test('findRunJson: trova il run per id sotto la root', () => {
  const { root, file } = fakeRoot('wf_abc', { runId: 'wf_abc' })
  assert.equal(findRunJson('wf_abc', root), file)
})

test('findRunJson: un percorso di file esistente torna risolto', () => {
  const { file } = fakeRoot('wf_abc', { runId: 'wf_abc' })
  const rel = path.relative(process.cwd(), file)
  assert.equal(findRunJson(rel, '/root/inesistente'), path.resolve(file))
})

test('findRunJson: null con run assente o root assente', () => {
  const { root } = fakeRoot('wf_abc', {})
  assert.equal(findRunJson('wf_zzz', root), null)
  assert.equal(findRunJson('wf_abc', path.join(root, 'non-esiste')), null)
})

test('loadRun: runId dal run, agentsDir accanto a workflows', () => {
  const { root, file } = fakeRoot('wf_abc', { runId: 'wf_xyz', args: { repo: 'r' } })
  const r = loadRun('wf_abc', root)
  assert.equal(r.file, file)
  assert.equal(r.runId, 'wf_xyz')
  assert.deepEqual(r.run.args, { repo: 'r' })
  assert.equal(r.agentsDir, path.join(path.dirname(path.dirname(file)), 'subagents', 'workflows', 'wf_xyz'))
})

test('loadRun: senza runId usa il nome del file, anche da percorso', () => {
  const { file } = fakeRoot('wf_nome', { result: {} })
  const r = loadRun(file)
  assert.equal(r.runId, 'wf_nome')
  assert.equal(r.file, path.resolve(file))
})

test('loadRun: run assente lancia un errore', () => {
  const { root } = fakeRoot('wf_abc', {})
  assert.throws(() => loadRun('wf_zzz', root), { message: 'run non trovato: wf_zzz' })
})

test('normRepo: win32 e posix', () => {
  assert.equal(normRepo('C:\\X\\Repo\\', 'win32'), 'c:/x/repo')
  assert.equal(normRepo('/c/X/Repo', 'win32'), 'c:/x/repo')
  assert.equal(normRepo('C:/X/Repo/', 'win32'), 'c:/x/repo')
  assert.equal(normRepo('/Home/Repo/', 'linux'), '/Home/Repo')
  assert.equal(normRepo('/c/X/Repo', 'linux'), '/c/X/Repo')
  assert.equal(normRepo('', 'win32'), null)
  assert.equal(normRepo(undefined, 'linux'), null)
})

test('extractCheckPlan: righe tra i marcatori, CRLF portato a LF', () => {
  const src = 'a\r\n// <check-plan>\r\nfunction checkPlan() { return 1 }\r\nx\r\n// </check-plan>\r\nb\r\n'
  assert.equal(extractCheckPlan(src), 'function checkPlan() { return 1 }\nx')
})

test('extractCheckPlan: marcatori mancanti o invertiti', () => {
  const msg = { message: 'marcatori check-plan mancanti' }
  assert.throws(() => extractCheckPlan('niente'), msg)
  assert.throws(() => extractCheckPlan('// <check-plan>\nx\n'), msg)
  assert.throws(() => extractCheckPlan('x\n// </check-plan>\n'), msg)
  assert.throws(() => extractCheckPlan('// </check-plan>\nx\n// <check-plan>\n'), msg)
})

test('loadCheckPlan: restituisce la funzione del blocco', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brigata-comune-'))
  const f = path.join(dir, 'script.js')
  fs.writeFileSync(f, 'const A = 1\n// <check-plan>\nfunction checkPlan(plan, opts = {}) { return { errors: [plan.x], warnings: [] } }\n// </check-plan>\n')
  const checkPlan = loadCheckPlan(f)
  assert.deepEqual(checkPlan({ x: 'e' }), { errors: ['e'], warnings: [] })
})

test('loadRun: file non JSON valido -> "run non leggibile: <file>: <msg>"', () => {
  const { root, file } = fakeRoot('wf_bad', {})
  fs.writeFileSync(file, '{ rotto')
  assert.throws(() => loadRun('wf_bad', root), (e) => e.message.startsWith(`run non leggibile: ${file}: `) && e.message.length > `run non leggibile: ${file}: `.length)
})

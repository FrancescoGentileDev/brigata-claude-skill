import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ROOT } from './_harness.mjs'
import { normRepo } from '../comune.mjs'

const SCRIPT = path.join(ROOT, 'analisi-run.mjs')
const at = (sec) => new Date(Date.UTC(2026, 11, 9, 15, 0, sec)).toISOString()

// A fake run: one group chain (station → commis + passe) with one mvn build of 120 s.
const fakeRun = (extra = {}) => {
  const sess = fs.mkdtempSync(path.join(os.tmpdir(), 'brigata-ar-'))
  const runId = 'wf_test-1'
  fs.mkdirSync(path.join(sess, 'workflows'))
  fs.writeFileSync(path.join(sess, 'workflows', `${runId}.json`), JSON.stringify({
    runId, workflowName: 'brigata-servizio', status: 'completed', durationMs: 600000, totalTokens: 123, timestamp: '2026-12-09T15:10:00Z',
    args: { taskName: 'task', ...(extra.args || {}), plan: { groups: [{ id: 'g1', station: 'partie', complexity: 'standard', files: ['A', 'B'], tests: ['T'] }, { id: 'g9', station: 'saucier', files: ['C'], tests: [] }] } },
    result: { groups: [{ id: 'g1', status: 'servibile' }], ...(extra.result || {}) },
  }))
  const dir = path.join(sess, 'subagents', 'workflows', runId)
  fs.mkdirSync(dir, { recursive: true })
  const agent = (id, label, phase, lines) => {
    fs.writeFileSync(path.join(dir, `agent-${id}.meta.json`), JSON.stringify({ description: label, workflowPhase: phase, model: 'sonnet' }))
    fs.writeFileSync(path.join(dir, `agent-${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'))
  }
  const msg = (sec, id, content, usage = { input_tokens: 1, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: 5 }) =>
    ({ type: 'assistant', timestamp: at(sec), message: { id, model: 'claude-sonnet-5-5', usage, content } })
  agent('a1', 'partie:g1', 'Linea', [
    msg(0, 'm1', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'cd w && mvn -q -o test' } }]),
    msg(0, 'm1', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'cd w && mvn -q -o test' } }]), // streamed duplicate
    { type: 'user', timestamp: at(120), message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
    msg(130, 'm2', [{ type: 'text', text: 'done' }]),
  ])
  agent('a2', 'commis:test:g1:1', 'Linea', [msg(140, 'm3', []), msg(170, 'm4', [])])
  agent('a3', 'passe:g1:2', 'Linea', [msg(140, 'm5', []), msg(200, 'm6', [])])
  agent('a4', 'sous-chef:integrazione', 'Integrazione', [msg(210, 'm7', []), msg(300, 'm8', [])])
  // Commis checker that reused reports: not a build. Menu lens label: not a group.
  agent('a5', 'commis:test:g1:2', 'Linea', [
    msg(140, 'm9', [{ type: 'tool_use', id: 't9', name: 'Bash', input: { command: 'node "x/verifica-report.mjs" --worktree "w" -- mvn -q -o test' } }]),
    { type: 'user', timestamp: at(150), message: { content: [{ type: 'tool_result', tool_use_id: 't9', content: '{"source":"reports","passed":true}' }] } },
  ])
  agent('a6', 'passe:dominio:r1', 'Assaggio', [msg(140, 'm10', []), msg(150, 'm11', [])])
  return path.join(sess, 'workflows', `${runId}.json`)
}

test('--json: build, catena del gruppo, fasi, token senza duplicati', () => {
  const r = spawnSync(process.execPath, [SCRIPT, fakeRun(), '--json'], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  const o = JSON.parse(r.stdout)
  assert.equal(o.totals.builds, 1)
  assert.equal(o.totals.buildAgentMinutes, 2)
  assert.equal(o.totals.agents, 6)
  assert.equal(o.totals.tokens.output, 5 * 11) // 12 assistant lines, 11 distinct message ids
  assert.equal(o.chains.length, 1)
  assert.equal(o.chains[0].group, 'g1')
  assert.equal(o.chains[0].agents, 4) // station, commis 1, passe, commis 2 (reuse); the menu lens is excluded
  assert.deepEqual(o.phases.map((p) => p.phase), ['Linea', 'Assaggio', 'Integrazione'])
})

test('tabelle: righe principali presenti', () => {
  const r = spawnSync(process.execPath, [SCRIPT, fakeRun()], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /Run wf_test-1 \(brigata-servizio, completed\): 10 min, 6 agenti/)
  assert.match(r.stdout, /Gruppi della Linea/)
  assert.match(r.stdout, /Durata media delle build per contesa/)
})

test('run inesistente: exit 2', () => {
  const r = spawnSync(process.execPath, [SCRIPT, 'wf_non_esiste_xyz'], { encoding: 'utf8' })
  assert.equal(r.status, 2)
})

test('--save: un record per run, sostituito se il run è già nello storico', () => {
  const runJson = fakeRun()
  const storico = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'brigata-st-')), 'runs.jsonl')
  fs.writeFileSync(storico, JSON.stringify({ runId: 'altro', groups: [] }) + '\n')
  for (let i = 0; i < 2; i++) {
    const r = spawnSync(process.execPath, [SCRIPT, runJson, '--save', '--storico', storico, '--json'], { encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
  }
  const lines = fs.readFileSync(storico, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.deepEqual(lines.map((l) => l.runId), ['altro', 'wf_test-1'])
  const rec = lines[1]
  assert.equal(rec.task, 'task')
  const g1 = rec.groups.find((g) => g.id === 'g1')
  assert.deepEqual([g1.station, g1.files, g1.tests, g1.status, g1.stationMinutes, g1.commisMinutes, g1.passeMinutes, g1.fixes],
    ['partie', 2, 1, 'servibile', 2.2, 0.7, 1, 0]) // commis 30 s + 10 s
  assert.equal(g1.chainMinutes, 3.3)
  const g9 = rec.groups.find((g) => g.id === 'g9')
  assert.equal(g9.chainMinutes, null) // planned but never ran
})

const saveOf = (runJson) => {
  const storico = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'brigata-st-')), 'runs.jsonl')
  const r = spawnSync(process.execPath, [SCRIPT, runJson, '--save', '--storico', storico, '--json'], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(fs.readFileSync(storico, 'utf8').trim().split('\n').at(-1))
}

test('--save: repo normalizzato con normRepo e flowVersion dal risultato', () => {
  const rec = saveOf(fakeRun({ args: { repo: 'C:\\X\\Repo\\' }, result: { flowVersion: 2 } }))
  assert.equal(rec.repo, normRepo('C:\\X\\Repo\\'))
  assert.equal(rec.flowVersion, 2)
  assert.equal(normRepo('C:\\X\\Repo', 'win32'), 'c:/x/repo')
})

test('--save: flowVersion mancante vale 1, repo mancante null', () => {
  const rec = saveOf(fakeRun())
  assert.equal(rec.flowVersion, 1)
  assert.equal(rec.repo, null)
})

test('--save: run senza risultato (è andato in eccezione): flowVersion null', () => {
  const runJson = fakeRun()
  const o = JSON.parse(fs.readFileSync(runJson, 'utf8'))
  delete o.result
  fs.writeFileSync(runJson, JSON.stringify(o))
  assert.equal(saveOf(runJson).flowVersion, null)
})

test('run non JSON valido: "run non leggibile", exit 2', () => {
  const sess = fs.mkdtempSync(path.join(os.tmpdir(), 'brigata-ar-'))
  const bad = path.join(sess, 'wf_bad.json')
  fs.writeFileSync(bad, '{ non json')
  const e = spawnSync(process.execPath, [SCRIPT, bad], { encoding: 'utf8' })
  assert.equal(e.status, 2)
  assert.match(e.stderr, /run non leggibile: .*wf_bad\.json: /)
})

test('etichetta passe:<lente>:r<n>:retry: lente del menu, nessuna catena', () => {
  const runJson = fakeRun()
  const dir = path.join(path.dirname(path.dirname(runJson)), 'subagents', 'workflows', 'wf_test-1')
  fs.writeFileSync(path.join(dir, 'agent-a7.meta.json'), JSON.stringify({ description: 'passe:confini:r1:retry', workflowPhase: 'Assaggio' }))
  fs.writeFileSync(path.join(dir, 'agent-a7.jsonl'), JSON.stringify({ type: 'assistant', timestamp: at(160), message: { id: 'm20', model: 'claude-sonnet-5-5', usage: {}, content: [] } }))
  const o = JSON.parse(spawnSync(process.execPath, [SCRIPT, runJson, '--json'], { encoding: 'utf8' }).stdout)
  assert.deepEqual(o.chains.map((c) => c.group), ['g1'])
  assert.equal(o.chains[0].agents, 4)
  assert.equal(o.totals.agents, 7)
})

test('run da percorso: stesso output con --json; cartella agenti assente: exit 2', () => {
  const runJson = fakeRun()
  const r = spawnSync(process.execPath, [SCRIPT, runJson, '--json'], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(JSON.parse(r.stdout).totals.runId, 'wf_test-1')
  const sess = fs.mkdtempSync(path.join(os.tmpdir(), 'brigata-ar-'))
  fs.mkdirSync(path.join(sess, 'workflows'))
  const lone = path.join(sess, 'workflows', 'wf_x.json')
  fs.writeFileSync(lone, JSON.stringify({ runId: 'wf_x' }))
  const e = spawnSync(process.execPath, [SCRIPT, lone], { encoding: 'utf8' })
  assert.equal(e.status, 2)
  assert.match(e.stderr, /cartella agenti non trovata/)
  assert.match(spawnSync(process.execPath, [SCRIPT, 'wf_non_esiste_xyz'], { encoding: 'utf8' }).stderr, /run non trovato: wf_non_esiste_xyz/)
})

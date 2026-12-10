import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ROOT } from './_harness.mjs'

const SCRIPT = path.join(ROOT, 'analisi-run.mjs')
const at = (sec) => new Date(Date.UTC(2026, 11, 9, 15, 0, sec)).toISOString()

// A fake run: one group chain (station → commis + passe) with one mvn build of 120 s.
const fakeRun = () => {
  const sess = fs.mkdtempSync(path.join(os.tmpdir(), 'brigata-ar-'))
  const runId = 'wf_test-1'
  fs.mkdirSync(path.join(sess, 'workflows'))
  fs.writeFileSync(path.join(sess, 'workflows', `${runId}.json`), JSON.stringify({ runId, workflowName: 'brigata-servizio', status: 'completed', durationMs: 600000, totalTokens: 123 }))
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
  return path.join(sess, 'workflows', `${runId}.json`)
}

test('--json: build, catena del gruppo, fasi, token senza duplicati', () => {
  const r = spawnSync(process.execPath, [SCRIPT, fakeRun(), '--json'], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  const o = JSON.parse(r.stdout)
  assert.equal(o.totals.builds, 1)
  assert.equal(o.totals.buildAgentMinutes, 2)
  assert.equal(o.totals.agents, 4)
  assert.equal(o.totals.tokens.output, 5 * 8) // 9 assistant lines, 8 distinct message ids
  assert.equal(o.chains.length, 1)
  assert.equal(o.chains[0].group, 'g1')
  assert.equal(o.chains[0].agents, 3)
  assert.deepEqual(o.phases.map((p) => p.phase), ['Linea', 'Integrazione'])
})

test('tabelle: righe principali presenti', () => {
  const r = spawnSync(process.execPath, [SCRIPT, fakeRun()], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /Run wf_test-1 \(brigata-servizio, completed\): 10 min, 4 agenti/)
  assert.match(r.stdout, /Gruppi della Linea/)
  assert.match(r.stdout, /Durata media delle build per contesa/)
})

test('run inesistente: exit 2', () => {
  const r = spawnSync(process.execPath, [SCRIPT, 'wf_non_esiste_xyz'], { encoding: 'utf8' })
  assert.equal(r.status, 2)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { runWorkflow, readMeta } from './_harness.mjs'

const ARGS = () => ({
  task: 'add X', repo: 'REPO', taskDir: 'DIR', taskName: 'task',
  areas: [{ name: 'api', hint: 'src/api' }, { name: 'db', hint: 'src/db' }],
})
const PLAN = {
  summary: 's',
  foundations: { files: [], description: '', complexity: 'standard' },
  groups: [{ id: 'g1', title: 'G1', files: ['A.java'], tests: ['ATest'], complexity: 'standard', station: 'partie', rationale: 'r' }],
  integration: { reservedFiles: [], description: '' },
  openQuestions: [],
}
const CLEAR = { verdict: 'CLEAR', guesses: [], understanding: 'u', breaks: [] }
const NOT_CLEAR = { verdict: 'NOT CLEAR', guesses: ['g'], understanding: 'u', breaks: [{ issue: 'i', severity: 'importante', fix: 'f' }] }

const kitchen = (verdict = () => CLEAR, over = () => undefined) => (label, prompt, opts) => {
  const o = over(label, prompt, opts)
  if (o !== undefined) return o
  if (label === 'communard') return 'DIR/contesto.md'
  if (label.startsWith('commis:')) return { area: label.slice(7), files: [], facts: [], risks: [] }
  if (label.startsWith('sous-chef:')) return PLAN
  if (label.startsWith('passe:')) return verdict(label)
  return null
}

test('meta: every phase used by the script is declared', async () => {
  const titles = new Set(readMeta('menu.js').phases.map((p) => p.title))
  const r = await runWorkflow('menu.js', ARGS(), kitchen())
  for (const p of r.phases) assert.ok(titles.has(p), p)
  for (const c of r.calls) assert.ok(titles.has(c.opts.phase), `${c.label} → ${c.opts.phase}`)
})

test('CLEAR al primo giro: communard, un commis per area, piano, 3 lenti', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen())
  assert.equal(r.result.clear, true)
  assert.equal(r.result.rounds.length, 1)
  assert.deepEqual(r.labels.filter((l) => l.startsWith('commis:')).sort(), ['commis:api', 'commis:db'])
  assert.deepEqual(r.labels.filter((l) => l.startsWith('passe:')).sort(), ['passe:confini:r1', 'passe:dominio:r1', 'passe:sicurezza:r1'])
  assert.equal(r.byLabel('sous-chef:piano')[0].opts.effort, 'xhigh')
})

test('NOT CLEAR poi CLEAR: una revisione del sous-chef e un secondo giro', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen((l) => (l === 'passe:dominio:r1' ? NOT_CLEAR : CLEAR)))
  assert.equal(r.result.clear, true)
  assert.equal(r.result.rounds.length, 2)
  assert.equal(r.byLabel('sous-chef:revisione:r1').length, 1)
  assert.match(r.byLabel('sous-chef:revisione:r1')[0].prompt, /"verdict":"NOT CLEAR"/)
})

test('mai CLEAR: si ferma a maxRounds con clear = false', async () => {
  const a = { ...ARGS(), maxRounds: 2 }
  const r = await runWorkflow('menu.js', a, kitchen(() => NOT_CLEAR))
  assert.equal(r.result.clear, false)
  assert.equal(r.result.rounds.length, 2)
  assert.equal(r.byLabel('sous-chef:revisione:r2').length, 0)
})

test('sous-chef senza piano: errore esplicito', async () => {
  await assert.rejects(runWorkflow('menu.js', ARGS(), kitchen(undefined, (l) => (l === 'sous-chef:piano' ? null : undefined))), /non ha prodotto il piano/)
})

test('regole del piano: gruppi piccoli e tier per gruppo', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen())
  const p = r.byLabel('sous-chef:piano')[0].prompt
  assert.match(p, /Max ~6 files per group, tests included/)
  assert.match(p, /Judge each group by its own files, not by the task/)
})

test('communard: false salta il communard', async () => {
  const r = await runWorkflow('menu.js', { ...ARGS(), communard: false }, kitchen())
  assert.equal(r.byLabel('communard').length, 0)
  assert.equal(r.result.contextMd, null)
})

test('calibration: la riga dello storico entra nelle regole del piano e della revisione', async () => {
  const r = await runWorkflow('menu.js', { ...ARGS(), calibration: 'Calibration from 2 past run(s). Max files per group: partie 4.' },
    kitchen((l) => (l === 'passe:dominio:r1' ? NOT_CLEAR : CLEAR)))
  assert.match(r.byLabel('sous-chef:piano')[0].prompt, /- Calibration from 2 past run\(s\)\. Max files per group: partie 4\./)
  assert.match(r.byLabel('sous-chef:revisione:r1')[0].prompt, /Calibration from 2 past run/)
})

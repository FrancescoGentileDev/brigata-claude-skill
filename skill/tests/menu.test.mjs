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
  assert.deepEqual(r.labels.filter((l) => l.startsWith('commis:')).sort(), ['commis:api', 'commis:db', 'commis:task-md', 'commis:walkthrough'])
  assert.deepEqual(r.labels.filter((l) => l.startsWith('passe:')).sort(), ['passe:confini:r1', 'passe:dominio:r1', 'passe:sicurezza:r1'])
  assert.equal(r.byLabel('sous-chef:piano')[0].opts.effort, 'high')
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

test('advisor: una chiamata solo al sous-chef:piano, e non per le task piccole', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen((l) => (l === 'passe:dominio:r1' ? NOT_CLEAR : CLEAR)))
  for (const c of r.calls) {
    if (c.label === 'sous-chef:piano') assert.match(c.prompt, /Advisor tool: at most one call/)
    else assert.match(c.prompt, /Do not call the advisor tool/, c.label)
    assert.equal(c.opts.advisor, undefined, c.label)
  }
  const small = await runWorkflow('menu.js', { ...ARGS(), size: 'piccola' }, kitchen())
  assert.match(small.byLabel('sous-chef:piano')[0].prompt, /Do not call the advisor tool/)
})

test('taglia: effort del sous-chef e righe del walkthrough', async () => {
  for (const [size, effort, lines] of [['piccola', 'medium', 80], ['media', 'high', 160], ['grande', 'xhigh', 300]]) {
    const r = await runWorkflow('menu.js', { ...ARGS(), size }, kitchen((l) => (l === 'passe:dominio:r1' ? NOT_CLEAR : CLEAR)))
    assert.equal(r.byLabel('sous-chef:piano')[0].opts.effort, effort, size)
    assert.equal(r.byLabel('sous-chef:revisione:r1')[0].opts.effort, effort, size)
    assert.match(r.byLabel('sous-chef:piano')[0].prompt, new RegExp(`walkthrough.md max ~${lines} lines`), size)
    assert.equal(r.result.size, size)
  }
  const bad = await runWorkflow('menu.js', { ...ARGS(), size: 'enorme' }, kitchen())
  assert.equal(bad.result.size, 'media')
})

test('scrivani: il sous-chef non scrive, due commis scrivono in parallelo dopo il piano', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen())
  const chef = r.byLabel('sous-chef:piano')[0]
  assert.match(chef.prompt, /Write no file/)
  assert.ok(chef.opts.schema.required.includes('facts'))
  const t = r.byLabel('commis:task-md')[0]
  const w = r.byLabel('commis:walkthrough')[0]
  for (const s of [t, w]) {
    assert.equal(s.opts.model, 'sonnet')
    assert.equal(s.opts.effort, 'medium')
    assert.equal(s.opts.phase, 'Scrittura')
    assert.match(s.prompt, /"summary":"s"/)
    assert.match(s.prompt, /Add no fact, decision or file/)
  }
  assert.match(t.prompt, /Write DIR\/task\.md/)
  assert.match(w.prompt, /Write DIR\/walkthrough\.md/)
  const i = (l) => r.labels.indexOf(l)
  assert.ok(i('sous-chef:piano') < i('commis:task-md') && i('commis:walkthrough') < i('passe:confini:r1'))
})

test('scrivani: uno scrivano fallisce, errore esplicito', async () => {
  await assert.rejects(runWorkflow('menu.js', ARGS(), kitchen(undefined, (l) => (l === 'commis:walkthrough' ? null : undefined))), /scrivano/)
})

test('scribes: false riporta al sous-chef che scrive i documenti', async () => {
  const r = await runWorkflow('menu.js', { ...ARGS(), scribes: false }, kitchen())
  assert.equal(r.byLabel('commis:task-md').length, 0)
  assert.equal(r.byLabel('commis:walkthrough').length, 0)
  const chef = r.byLabel('sous-chef:piano')[0]
  assert.match(chef.prompt, /then write DIR\/task\.md and DIR\/walkthrough\.md/)
  assert.ok(!chef.opts.schema.required.includes('facts'))
  assert.equal(r.result.scribes, false)
})

test('revisione con gli scrivani: piano ricco, nessun file del sous-chef, documenti riscritti prima del giro dopo', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen((l) => (l === 'passe:dominio:r1' ? NOT_CLEAR : CLEAR)))
  const rev = r.byLabel('sous-chef:revisione:r1')[0]
  assert.ok(rev.opts.schema.required.includes('alternatives'), 'la revisione deve restituire il piano ricco')
  assert.match(rev.prompt, /Current plan \(JSON\): \{"summary"/)
  assert.match(rev.prompt, /Write no file/)
  const i = (l) => r.labels.indexOf(l)
  assert.ok(i('sous-chef:revisione:r1') < i('commis:task-md:r1'))
  assert.ok(i('commis:walkthrough:r1') < i('passe:confini:r2'))
  assert.match(r.byLabel('commis:task-md:r1')[0].prompt, /rewrite it to match this plan/)
})

test('revisione con scribes: false: il sous-chef corregge i file, schema semplice, nessuno scrivano', async () => {
  const r = await runWorkflow('menu.js', { ...ARGS(), scribes: false }, kitchen((l) => (l === 'passe:dominio:r1' ? NOT_CLEAR : CLEAR)))
  const rev = r.byLabel('sous-chef:revisione:r1')[0]
  assert.ok(!rev.opts.schema.required.includes('alternatives'))
  assert.match(rev.prompt, /Fix DIR\/task\.md and DIR\/walkthrough\.md/)
  assert.equal(r.labels.filter((l) => /^commis:(task-md|walkthrough)/.test(l)).length, 0)
})

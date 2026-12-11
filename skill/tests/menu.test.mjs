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

// --- Controllo del piano, lenti null, guesses, scribi tipizzati (spec 2.2, 3.1, 3.2, 3.6-3.8, 4.4) ---

const TWO_GROUPS = (shared) => ({
  ...PLAN,
  groups: [
    { id: 'g1', title: 'G1', files: ['A.java', ...(shared ? ['S.java'] : [])], tests: ['ATest'], complexity: 'standard', station: 'partie', rationale: 'r' },
    { id: 'g2', title: 'G2', files: ['B.java', ...(shared ? ['S.java'] : [])], tests: ['BTest'], complexity: 'standard', station: 'partie', rationale: 'r' },
  ],
})
const BAD = TWO_GROUPS(true)
const GOOD = TWO_GROUPS(false)
const SHARED_ERR = 'file in più gruppi: S.java (g1, g2)'
// Lenti senza agentType: una risposta null non passa dal ripiego sul subagente di default (stessa etichetta).
const PLAIN = () => ({ ...ARGS(), agents: { revisioneConfini: null, revisioneDominio: null, revisioneSicurezza: null } })

test('checkPlan: file in due gruppi → correzione-piano:1, poi scrivani, planCheck pulito', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen(undefined, (l) => {
    if (l === 'sous-chef:piano') return BAD
    if (l === 'sous-chef:correzione-piano:1') return GOOD
  }))
  const fix = r.byLabel('sous-chef:correzione-piano:1')
  assert.equal(fix.length, 1)
  assert.equal(fix[0].opts.model, 'opus')
  assert.equal(fix[0].opts.effort, 'high')
  assert.equal(fix[0].opts.phase, 'Menu')
  assert.ok(fix[0].opts.schema.required.includes('alternatives'), 'stesso schema della revisione')
  assert.ok(fix[0].prompt.includes(`- ${SHARED_ERR}`))
  assert.match(fix[0].prompt, /Current plan \(JSON\): \{"summary"/)
  assert.equal(r.byLabel('sous-chef:correzione-piano:2').length, 0)
  const i = (l) => r.labels.indexOf(l)
  assert.ok(i('sous-chef:correzione-piano:1') < i('commis:task-md'))
  assert.match(r.byLabel('commis:task-md')[0].prompt, /"id":"g2","title":"G2","files":\["B\.java"\]/)
  assert.deepEqual(r.result.planCheck, { errors: [], warnings: [] })
  assert.deepEqual(r.result.plan, GOOD)
})

test('checkPlan: correzione che non risolve → :1 e :2, poi si prosegue; mai una terza', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen(
    (l) => (l === 'passe:dominio:r1' ? NOT_CLEAR : CLEAR),
    (l) => (l.startsWith('sous-chef:') ? BAD : undefined),
  ))
  assert.deepEqual(r.labels.filter((l) => l.startsWith('sous-chef:correzione-piano')),
    ['sous-chef:correzione-piano:1', 'sous-chef:correzione-piano:2'])
  // La revisione r1 restituisce ancora errori: nessuna terza correzione, si va agli scrivani.
  assert.equal(r.byLabel('sous-chef:revisione:r1').length, 1)
  assert.equal(r.byLabel('commis:task-md:r1').length, 1)
  assert.deepEqual(r.result.planCheck.errors, [SHARED_ERR])
  assert.ok(r.logs.some((m) => m.includes(SHARED_ERR)))
})

test('checkPlan: correzione null → piano invariato, log, conta tra le 2', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen(undefined, (l) => {
    if (l === 'sous-chef:piano') return BAD
    if (l.startsWith('sous-chef:correzione-piano')) return null
  }))
  assert.equal(r.byLabel('sous-chef:correzione-piano:1').length, 1)
  assert.equal(r.byLabel('sous-chef:correzione-piano:2').length, 1)
  assert.equal(r.byLabel('sous-chef:correzione-piano:3').length, 0)
  assert.ok(r.logs.includes('correzione-piano:1 senza risposta, piano invariato'))
  assert.ok(r.logs.includes('correzione-piano:2 senza risposta, piano invariato'))
  assert.deepEqual(r.result.plan, BAD)
  assert.deepEqual(r.result.planCheck.errors, [SHARED_ERR])
})

test('checkPlan: dopo una revisione con errori la correzione gira in Assaggio, prima degli scrivani', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen(
    (l) => (l === 'passe:dominio:r1' ? NOT_CLEAR : CLEAR),
    (l) => (l === 'sous-chef:revisione:r1' ? BAD : l === 'sous-chef:piano' ? GOOD : undefined),
  ))
  const fix = r.byLabel('sous-chef:correzione-piano:1')
  assert.equal(fix.length, 1)
  assert.equal(fix[0].opts.phase, 'Assaggio')
  const i = (l) => r.labels.indexOf(l)
  assert.ok(i('sous-chef:revisione:r1') < i('sous-chef:correzione-piano:1'))
  assert.ok(i('sous-chef:correzione-piano:1') < i('commis:task-md:r1'))
  assert.deepEqual(r.result.planCheck.errors, [])
})

test('checkPlan: reservedFiles degli args è un errore e finisce nelle regole del piano', async () => {
  const r = await runWorkflow('menu.js', { ...ARGS(), reservedFiles: ['**/pom.xml'] }, kitchen(undefined, (l) => {
    if (l === 'sous-chef:piano') return { ...PLAN, groups: [{ ...PLAN.groups[0], files: ['A.java', 'app/pom.xml'] }] }
  }))
  assert.match(r.byLabel('sous-chef:piano')[0].prompt, /Reserved files of this project \(globs\): \*\*\/pom\.xml/)
  assert.ok(r.byLabel('sous-chef:correzione-piano:1')[0].prompt.includes('- file riservato: app/pom.xml in g1 (**/pom.xml)'))
  assert.deepEqual(r.result.planCheck.errors, [])
})

test('checkPlan: scribes false, la correzione aggiorna anche i documenti con lo schema semplice', async () => {
  const r = await runWorkflow('menu.js', { ...ARGS(), scribes: false }, kitchen(undefined, (l) => {
    if (l === 'sous-chef:piano') return BAD
    if (l === 'sous-chef:correzione-piano:1') return GOOD
  }))
  const fix = r.byLabel('sous-chef:correzione-piano:1')[0]
  assert.match(fix.prompt, /update DIR\/task\.md and DIR\/walkthrough\.md to match/)
  assert.ok(!fix.opts.schema.required.includes('alternatives'))
})

test('checkPlan: solo warning (oltre maxFiles) → nessuna correzione, testo nel prompt di passe:confini', async () => {
  const r = await runWorkflow('menu.js', { ...ARGS(), maxFiles: { partie: 2, default: 6 } }, kitchen(undefined, (l) => {
    if (l === 'sous-chef:piano') return { ...PLAN, groups: [{ ...PLAN.groups[0], files: ['A.java', 'B.java', 'C.java'] }] }
  }))
  const w = 'gruppo g1 oltre il limite: 3 file, massimo 2 (partie)'
  assert.equal(r.labels.filter((l) => l.startsWith('sous-chef:correzione-piano')).length, 0)
  assert.deepEqual(r.result.planCheck, { errors: [], warnings: [w] })
  assert.ok(r.byLabel('passe:confini:r1')[0].prompt.includes(`mechanical checks already done: ${w}; focus on hidden dependencies`))
  assert.ok(!r.byLabel('passe:dominio:r1')[0].prompt.includes('mechanical checks already done'))
  const plain = await runWorkflow('menu.js', ARGS(), kitchen())
  assert.ok(!plain.byLabel('passe:confini:r1')[0].prompt.includes('mechanical checks already done'))
})

test('lenti: una null e nessuna NOT CLEAR → retry nello stesso giro, nessuna revisione', async () => {
  const r = await runWorkflow('menu.js', PLAIN(), kitchen((l) => {
    if (l === 'passe:sicurezza:r1') return null
    return CLEAR
  }))
  assert.deepEqual(r.labels.filter((l) => l.startsWith('passe:')).sort(),
    ['passe:confini:r1', 'passe:dominio:r1', 'passe:sicurezza:r1', 'passe:sicurezza:r1:retry'])
  const retry = r.byLabel('passe:sicurezza:r1:retry')[0]
  assert.equal(retry.opts.phase, 'Assaggio')
  assert.equal(retry.opts.model, 'opus')
  assert.equal(r.labels.filter((l) => l.startsWith('sous-chef:revisione')).length, 0)
  assert.equal(r.result.clear, true)
  assert.equal(r.result.rounds.length, 1)
  assert.deepEqual(r.result.missingLenses, [])
})

test('lenti: retry ancora null → log, clear false, missingLenses, nessuna revisione', async () => {
  const r = await runWorkflow('menu.js', PLAIN(), kitchen((l) => (l.startsWith('passe:dominio') ? null : CLEAR)))
  assert.equal(r.byLabel('passe:dominio:r1:retry').length, 1)
  assert.equal(r.labels.filter((l) => l.startsWith('sous-chef:revisione')).length, 0)
  assert.equal(r.byLabel('passe:confini:r2').length, 0)
  assert.ok(r.logs.includes('lente dominio senza verdetto'))
  assert.equal(r.result.clear, false)
  assert.deepEqual(r.result.missingLenses, ['dominio'])
})

test('lenti: retry che dà NOT CLEAR → revisione con quel verdetto', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen((l) => {
    if (l === 'passe:dominio:r1') return null
    if (l === 'passe:dominio:r1:retry') return NOT_CLEAR
    return CLEAR
  }))
  const rev = r.byLabel('sous-chef:revisione:r1')
  assert.equal(rev.length, 1)
  assert.match(rev[0].prompt, /"lens":"dominio","verdict":"NOT CLEAR"/)
  assert.equal(r.result.clear, true)
  assert.equal(r.result.rounds.length, 2)
})

test('lenti: NOT CLEAR e null nello stesso giro → revisione con le sole NOT CLEAR, nessun retry', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen((l) => {
    if (l === 'passe:confini:r1') return NOT_CLEAR
    if (l === 'passe:sicurezza:r1') return null
    return CLEAR
  }))
  assert.equal(r.labels.filter((l) => l.endsWith(':retry')).length, 0)
  const rev = r.byLabel('sous-chef:revisione:r1')[0].prompt
  const verdicts = JSON.parse(rev.match(/Verdicts \(JSON\): (.*)/)[1])
  assert.deepEqual(verdicts.map((v) => v.lens), ['confini'])
  // La lente null rigira al giro dopo con le altre.
  assert.equal(r.byLabel('passe:sicurezza:r2').length, 1)
  assert.equal(r.result.clear, true)
  assert.deepEqual(r.result.missingLenses, [])
})

test('lenti: nessun verdetto riportato da un giro precedente', async () => {
  // r1: sicurezza CLEAR, dominio NOT CLEAR. r2 (ultimo): sicurezza null anche al retry.
  const r = await runWorkflow('menu.js', { ...PLAIN(), maxRounds: 2 }, kitchen((l) => {
    if (l === 'passe:dominio:r1') return NOT_CLEAR
    if (l.startsWith('passe:sicurezza:r2')) return null
    return { ...CLEAR, guesses: [l] }
  }))
  assert.equal(r.byLabel('passe:sicurezza:r2:retry').length, 1)
  assert.equal(r.result.clear, false)
  assert.deepEqual(r.result.missingLenses, ['sicurezza'])
  assert.deepEqual(r.result.guesses, [
    { lens: 'confini', guess: 'passe:confini:r2' },
    { lens: 'dominio', guess: 'passe:dominio:r2' },
  ])
})

test('lenti: NOT CLEAR e null all\'ultimo giro → nessun retry, clear false, la lente null in missingLenses', async () => {
  const r = await runWorkflow('menu.js', { ...PLAIN(), maxRounds: 2 }, kitchen((l) => {
    if (l === 'passe:dominio:r1') return NOT_CLEAR
    if (l === 'passe:confini:r2') return NOT_CLEAR
    if (l === 'passe:sicurezza:r2') return null
    return CLEAR
  }))
  assert.equal(r.labels.filter((l) => l.endsWith(':retry')).length, 0)
  assert.equal(r.byLabel('sous-chef:revisione:r1').length, 1)
  assert.equal(r.byLabel('sous-chef:revisione:r2').length, 0)
  assert.equal(r.result.rounds.length, 2)
  assert.equal(r.result.clear, false)
  assert.deepEqual(r.result.missingLenses, ['sicurezza'])
})

test('guesses: dalle lenti CLEAR dell\'ultimo giro, con la lente, senza duplicati', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen((l) => {
    if (l === 'passe:confini:r1') return { ...CLEAR, guesses: ['nome della tabella', 'formato data'] }
    if (l === 'passe:dominio:r1') return { ...CLEAR, guesses: ['formato data', 'fuso orario'] }
    if (l === 'passe:sicurezza:r1') return { ...CLEAR, guesses: ['nome della tabella'] }
  }))
  assert.equal(r.result.clear, true)
  assert.deepEqual(r.result.guesses, [
    { lens: 'confini', guess: 'nome della tabella' },
    { lens: 'confini', guess: 'formato data' },
    { lens: 'dominio', guess: 'fuso orario' },
  ])
  const nc = await runWorkflow('menu.js', { ...ARGS(), maxRounds: 1 }, kitchen((l) => (l === 'passe:dominio:r1' ? NOT_CLEAR : CLEAR)))
  assert.deepEqual(nc.result.guesses, [], 'le guesses di una lente NOT CLEAR non contano')
})

test('scrivani: schema tipizzato, log su righe oltre il 115% e su dropped, nessun retry', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen(undefined, (l) => {
    if (l === 'commis:walkthrough') return { path: 'DIR/walkthrough.md', lines: 185, dropped: [] }
    if (l === 'commis:task-md') return { path: 'DIR/task.md', lines: 40, dropped: ['caso g1: vuoto', 'firma X'] }
  }))
  for (const l of ['commis:task-md', 'commis:walkthrough']) {
    assert.deepEqual(r.byLabel(l)[0].opts.schema.required, ['path', 'lines', 'dropped'])
    assert.equal(r.byLabel(l).length, 1, 'nessun retry')
  }
  assert.ok(r.logs.includes('walkthrough.md: 185 righe, oltre il limite di 160 (+15%)'))
  assert.ok(r.logs.some((m) => m.startsWith('task.md:') && m.includes('caso g1: vuoto; firma X')))
  const ok = await runWorkflow('menu.js', ARGS(), kitchen(undefined, (l) => {
    if (l === 'commis:walkthrough') return { path: 'DIR/walkthrough.md', lines: 184, dropped: [] }
    if (l === 'commis:task-md') return { path: 'DIR/task.md', lines: 40, dropped: [] }
  }))
  assert.ok(!ok.logs.some((m) => /^(task|walkthrough)\.md:/.test(m)))
})

test('scrivani: formato C4, righe del piano alla lettera, "none", sovrascrittura al giro 0, contesto tra le fonti', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen((l) => (l === 'passe:dominio:r1' ? NOT_CLEAR : CLEAR)))
  const t = r.byLabel('commis:task-md')[0].prompt
  assert.ok(t.includes('heading exactly "## Parallelizzazione" (level 2, this literal text in every doc language)'))
  assert.ok(t.includes('- **<id>** — <title>. Station: <station>. Complexity: <complexity>.'))
  assert.ok(t.includes('  File: `<file>`, `<file>`. Test: `<test>`, `<test>`.'))
  assert.ok(t.includes('Literal tokens, never translated: "- **<id>** — ", "  File: " and "Test:"'))
  assert.match(t, /Bold bullets \("- \*\*"\) only for phase B group ids inside the Parallelization section/)
  assert.match(t, /phase A and C items, cases, signatures and skeletons are plain "- " bullets, never bold/)
  assert.match(t, /Copy verbatim, one line each: groups\[\]\.cases under their group entry, foundations\.signatures and\nfoundations\.skeletons/)
  assert.match(t, /do not count toward the line cap and are exempt from\n"each fact once"/)
  for (const s of [t, r.byLabel('commis:walkthrough')[0].prompt]) {
    assert.match(s, /Overwrite the file if it exists: do not read the old one/)
    assert.match(s, /A section whose plan field is missing or empty: one line "none"/)
    assert.match(s, /Task context: DIR\/contesto\.md/)
  }
  assert.doesNotMatch(r.byLabel('commis:task-md:r1')[0].prompt, /Overwrite the file/)
  const noCtx = await runWorkflow('menu.js', { ...ARGS(), communard: false }, kitchen())
  assert.doesNotMatch(noCtx.byLabel('commis:task-md')[0].prompt, /contesto\.md/)
})

test('communard tipizzato { path, summary }; contextMd invariato', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen(undefined, (l) => (l === 'communard' ? { path: 'DIR/contesto.md', summary: 's' } : undefined)))
  assert.deepEqual(r.byLabel('communard')[0].opts.schema.required, ['path', 'summary'])
  assert.equal(r.result.contextMd, 'DIR/contesto.md')
})

test('sous-chef:piano: non legge i documenti vecchi; schema e regole con i campi nuovi', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen())
  const p = r.byLabel('sous-chef:piano')[0]
  assert.match(p.prompt, /Files already in DIR \(task\.md, walkthrough\.md, conoscenza-bozze\.md\) are from earlier runs: never read them/)
  assert.match(p.prompt, /a group calls only existing code and foundations\.signatures,\n  never code another group adds/)
  assert.match(p.prompt, /done\n  by the boucher in phase A/)
  const s = p.opts.schema
  assert.deepEqual(Object.keys(s.properties.foundations.properties).filter((k) => ['newFiles', 'signatures', 'skeletons'].includes(k)), ['newFiles', 'signatures', 'skeletons'])
  assert.deepEqual(s.properties.foundations.properties.skeletons.items.required, ['file', 'group'])
  assert.ok(s.properties.groups.items.properties.cases && s.properties.groups.items.properties.newFiles)
  assert.ok(s.properties.risks, 'risks nello schema ricco')
  for (const k of ['cases', 'newFiles']) assert.ok(!s.properties.groups.items.required.includes(k), k)
  assert.ok(!s.required.includes('risks'))
  const simple = await runWorkflow('menu.js', { ...ARGS(), scribes: false }, kitchen())
  const ss = simple.byLabel('sous-chef:piano')[0].opts.schema
  assert.ok(ss.properties.foundations.properties.signatures && ss.properties.groups.items.properties.cases)
  assert.equal(ss.properties.risks, undefined, 'risks solo nello schema ricco')
})

test('ritorno: flowVersion 2 e le chiavi nuove', async () => {
  const r = await runWorkflow('menu.js', ARGS(), kitchen())
  assert.equal(r.result.flowVersion, 2)
  for (const k of ['taskName', 'size', 'scribes', 'taskMd', 'walkthroughMd', 'contextMd', 'clear', 'plan', 'rounds', 'planCheck', 'guesses', 'missingLenses']) {
    assert.ok(k in r.result, k)
  }
  assert.deepEqual(r.result.planCheck, { errors: [], warnings: [] })
  assert.deepEqual(r.result.missingLenses, [])
  assert.deepEqual(r.result.guesses, [])
})

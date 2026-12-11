import test from 'node:test'
import assert from 'node:assert/strict'
import { runWorkflow, readMeta, overlapped } from './_harness.mjs'

const ARGS = () => ({
  repo: 'REPO', taskName: 'task', taskDir: 'DIR', baseBranch: 'main',
  taskWorktree: 'TW', taskBranch: 'feat-task', worktreeRoot: 'WR', worktreePrefix: 'P',
  stack: 'java', skillDir: '/SKILL',
  verifyGroup: 'GROUP_CMD -Dtest={tests}', verifyFull: 'FULL_CMD', verifyCompile: 'COMPILE_CMD',
  plan: {
    foundations: { files: ['F.java'], description: 'entities', complexity: 'standard' },
    groups: [
      { id: 'g1', title: 'G1', files: ['A.java'], tests: ['ATest'], complexity: 'standard', station: 'partie', rationale: 'r' },
      { id: 'g2', title: 'G2', files: ['B.java'], tests: ['BTest', 'CTest'], complexity: 'meccanico', station: 'saucier', rationale: 'r' },
    ],
    integration: { description: 'phase C' },
  },
})

const GREEN = { passed: true, tests: 3, failures: 0, errors: 0, compileError: false, details: [], source: 'reports' }
const RED = { passed: false, tests: 3, failures: 1, errors: 0, compileError: false, details: ['ATest#x: boom'], source: 'run' }
const OK = { verdict: 'ok', findings: [] }
const REPORT = { blocked: false, worktree: 'w', branch: 'b', commit: 'c', files: [], doubts: [], reservedRequests: [] }

// Default kitchen: everything green. `over` returns a value for a label, or undefined to fall through.
const kitchen = (over = () => undefined) => (label, prompt, opts) => {
  const o = over(label, prompt, opts)
  if (o !== undefined) return o
  if (label.startsWith('commis:')) return GREEN
  if (label.startsWith('passe')) return OK
  if (label === 'sous-chef:integrazione') {
    const m = /Merge, one at a time: ([^\n]*)\./.exec(prompt)
    const merged = m && m[1] !== '(none)' ? m[1].split(', ') : []
    return { mergedBranches: merged, conflicts: [], reservedChanged: [], compilePassed: true, compileDetails: '', deferredChecks: [], commit: 'c' }
  }
  if (opts.schema) return REPORT
  return 'done'
}

test('meta: every phase used by the script is declared', async () => {
  const meta = readMeta('servizio.js')
  const titles = new Set(meta.phases.map((p) => p.title))
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'commis:suite:1' ? RED : undefined)))
  for (const p of r.phases) assert.ok(titles.has(p), `phase() senza meta: ${p}`)
  for (const c of r.calls) assert.ok(titles.has(c.opts.phase), `agent con phase non dichiarata: ${c.label} → ${c.opts.phase}`)
})

test('arg mancante: errore esplicito', async () => {
  const a = ARGS()
  delete a.plan
  await assert.rejects(runWorkflow('servizio.js', a, kitchen()), /arg mancante: plan/)
})

test('tutto verde: gruppi servibili, suite in parallelo alla passe finale, plongeur dopo la suite', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen())
  assert.deepEqual(r.result.groups.map((g) => g.status), ['servibile', 'servibile'])
  assert.deepEqual(r.result.notIntegrated, [])
  assert.equal(r.result.suite.passed, true)
  assert.equal(r.result.suiteFix, null)
  assert.equal(r.result.finalReview.length, 4)
  const suite = r.byLabel('commis:suite:1')[0]
  for (const l of ['passe-finale:piano', 'passe-finale:sicurezza', 'passe-finale:test', 'passe-finale:errori', 'garde-manger']) {
    assert.ok(overlapped(suite, r.byLabel(l)[0]), `${l} non in parallelo alla suite`)
  }
  const plongeur = r.byLabel('plongeur')[0]
  assert.ok(plongeur.start > suite.end, 'il plongeur deve partire dopo la suite')
})

test('punto 3: commis e passe di ogni gruppo girano in parallelo', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen())
  for (const g of ['g1', 'g2']) {
    const commis = r.byLabel(`commis:test:${g}:1`)[0]
    const passe = r.byLabel(`passe:${g}`)[0]
    assert.ok(commis && passe, `mancano commis o passe di ${g}`)
    assert.ok(overlapped(commis, passe), `commis e passe di ${g} in serie`)
    assert.match(passe.prompt, /running the tests in parallel with you/)
  }
})

test('modelli ed effort per ruolo', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen())
  const m = (l) => `${r.byLabel(l)[0].opts.model}/${r.byLabel(l)[0].opts.effort}`
  assert.equal(m('partie:g1'), 'sonnet/medium')
  assert.equal(m('saucier:g2'), 'opus/high') // saucier floor = delicato
  assert.equal(m('commis:test:g1:1'), 'haiku/low')
  assert.equal(m('passe:g1'), 'opus/high')
  assert.equal(m('sous-chef:integrazione'), 'opus/high')
  assert.equal(m('commis:suite:1'), 'haiku/low')
  assert.equal(m('plongeur'), 'haiku/low')
  assert.equal(m('garde-manger'), 'sonnet/medium')
  assert.equal(r.byLabel('passe:g1')[0].opts.agentType, 'java-reviewer')
})

test('prompt: commis via verifica-report, reviewer senza build, sous-chef solo compilazione', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen())
  const commis = r.byLabel('commis:test:g2:1')[0].prompt
  assert.match(commis, /verifica-report\.mjs" --worktree "WR\/P-g2" --branch feat-task-g2 --tests "BTest,CTest" -- GROUP_CMD -Dtest=BTest,CTest/)
  assert.match(r.byLabel('commis:suite:1')[0].prompt, /verifica-report\.mjs" --worktree "TW" --all -- FULL_CMD/)
  for (const c of r.calls.filter((x) => x.label.startsWith('passe'))) assert.match(c.prompt, /Never run build or test commands/)
  const sous = r.byLabel('sous-chef:integrazione')[0].prompt
  assert.match(sous, /Run only COMPILE_CMD/)
  assert.doesNotMatch(sous, /FULL_CMD/)
  assert.match(r.byLabel('partie:g1')[0].prompt, /then run the verify\s+command above as your very last command/)
})

test('verify senza comando esplicito: il commis riceve le istruzioni in prosa', async () => {
  const a = ARGS()
  delete a.verifyGroup
  delete a.verifyFull
  const r = await runWorkflow('servizio.js', a, kitchen())
  assert.doesNotMatch(r.byLabel('commis:test:g1:1')[0].prompt, /verifica-report/)
  assert.doesNotMatch(r.byLabel('commis:suite:1')[0].prompt, /verifica-report/)
})

test('test rossi una volta: correzione della stazione, poi i test e solo da verdi la passe', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'commis:test:g1:1' ? RED : undefined)))
  const g1 = r.result.groups.find((g) => g.id === 'g1')
  assert.equal(g1.status, 'servibile')
  assert.equal(r.byLabel('partie:g1').length, 2)
  assert.match(r.byLabel('partie:g1')[1].prompt, /Tests fail/)
  const passe = r.byLabel('passe:g1:2')[0]
  assert.ok(passe.start > r.byLabel('commis:test:g1:2')[0].end, 'la passe deve aspettare i test verdi')
  assert.match(passe.prompt, /Commis test result: \{"passed":true/)
})

test('test rossi tre volte: tier alzato alla seconda correzione, poi tournant che salva il gruppo', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (/^commis:test:g1:\d$/.test(l) ? RED : undefined)))
  const fixes = r.byLabel('partie:g1')
  assert.equal(fixes.length, 3)
  assert.equal(fixes[1].opts.model, 'sonnet')
  assert.equal(fixes[2].opts.model, 'opus') // standard → delicato
  assert.equal(r.byLabel('tournant:g1')[0].opts.effort, 'xhigh')
  assert.deepEqual(r.labels.filter((l) => /^passe:g1/.test(l)), ['passe:g1', 'passe:g1:tournant'], 'nessuna review sui tentativi rossi')
  assert.match(r.byLabel('tournant:g1')[0].prompt, /made before the last fixes/)
  assert.ok(overlapped(r.byLabel('commis:test:g1:tournant')[0], r.byLabel('passe:g1:tournant')[0]))
  assert.equal(r.result.groups.find((g) => g.id === 'g1').status, 'servibile')
})

test('tournant che fallisce: gruppo non integrato e non pulito dal plongeur', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (/^commis:test:g1:/.test(l) ? RED : undefined)))
  assert.deepEqual(r.result.notIntegrated, ['g1'])
  assert.doesNotMatch(r.byLabel('sous-chef:integrazione')[0].prompt, /Merge, one at a time: [^\n]*feat-task-g1/)
  assert.doesNotMatch(r.byLabel('plongeur')[0].prompt, /P-g1/)
})

test('review da correggere: una correzione, poi verifica post-review', async () => {
  let n = 0
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => {
    if (l === 'passe:g2' && n++ === 0) return { verdict: 'da-correggere', findings: [{ file: 'B.java', line: 3, issue: 'npe', severity: 'importante' }] }
    return undefined
  }))
  const fix = r.byLabel('saucier:g2')[1]
  assert.match(fix.prompt, /Review found/)
  assert.ok(overlapped(r.byLabel('commis:test:g2:post-review')[0], r.byLabel('passe:g2:post-review')[0]))
  assert.equal(r.result.groups.find((g) => g.id === 'g2').status, 'servibile')
})

test('suite rossa: correzione del sous-chef, seconda suite, avviso nel log', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'commis:suite:1' ? RED : undefined)))
  assert.ok(r.result.suiteFix)
  assert.equal(r.result.suite.passed, true)
  assert.ok(r.byLabel('commis:suite:2')[0].start > r.byLabel('sous-chef:correzione-suite')[0].end)
  assert.ok(r.logs.some((l) => /la passe finale non ha visto la correzione/.test(l)))
})

test('controlli rimandati allo chef: compaiono nel log', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'sous-chef:integrazione'
    ? { mergedBranches: [], conflicts: [], reservedChanged: [], compilePassed: true, compileDetails: '', deferredChecks: ['mvn package'], commit: 'c' }
    : undefined)))
  assert.ok(r.logs.some((l) => /controlli di fase C lasciati allo chef: 1/.test(l)))
})

test('sous-chef senza risposta: la suite parte comunque, plongeur non pulisce', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'sous-chef:integrazione' ? null : undefined)))
  assert.ok(r.logs.some((l) => /non ha restituito il report di integrazione/.test(l)))
  assert.ok(r.byLabel('commis:suite:1').length)
  assert.equal(r.result.cleanup, null)
})

test('fondamenta bloccate: il servizio si ferma prima della Linea', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'boucher:fondamenta' ? { ...REPORT, blocked: true } : undefined)))
  assert.equal(r.result.stoppedAt, 'Fondamenta')
  assert.equal(r.labels.length, 1)
})

test('agent specializzato che fallisce: ripiego sul subagente di default', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l, p, o) => {
    if (l === 'passe:g1' && o.agentType) throw new Error('agent non installato')
    return undefined
  }))
  const passes = r.byLabel('passe:g1')
  assert.equal(passes.length, 2)
  assert.equal(passes[1].opts.agentType, undefined)
  assert.equal(r.result.groups.find((g) => g.id === 'g1').status, 'servibile')
})

test('reportsDir: passato al verificatore per i test di gruppo e per la suite', async () => {
  const r = await runWorkflow('servizio.js', { ...ARGS(), reportsDir: 'sandbox/target/surefire-reports' }, kitchen())
  assert.match(r.byLabel('commis:test:g1:1')[0].prompt, /--worktree "WR\/P-g1" --branch feat-task-g1 --reports "sandbox\/target\/surefire-reports" --tests "ATest"/)
  assert.match(r.byLabel('commis:suite:1')[0].prompt, /--worktree "TW" --reports "sandbox\/target\/surefire-reports" --all/)
})

test('advisor: ogni prompt del servizio dice di non chiamarlo', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'commis:suite:1' ? RED : undefined)))
  for (const c of r.calls) assert.match(c.prompt, /Do not call the advisor tool/, c.label)
})

test('advisor: il tournant può chiamarlo una volta', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l.startsWith('commis:test:') ? RED : undefined)))
  const t = r.calls.filter((c) => c.label.startsWith('tournant:'))
  assert.ok(t.length > 0)
  for (const c of t) assert.match(c.prompt, /Advisor tool: at most one call/)
})

test('perimetro del gruppo: stazione, commis e tournant sanno che il worktree della task non è il loro', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l.startsWith('commis:test:') ? RED : undefined)))
  const group = r.calls.filter((c) => /^(partie|commis:test|tournant):/.test(c.label))
  assert.ok(group.length > 0)
  for (const c of group) assert.match(c.prompt, /Group scope: your worktree is .*-g\d* ?|Group scope: your worktree is/, c.label)
  for (const c of r.calls.filter((c) => c.label.startsWith('commis:test:'))) {
    const id = c.label.split(':')[2]
    assert.match(c.prompt, new RegExp(`--branch \\S+-${id}\\b`), c.label)
  }
})

test('boucher: comando di compilazione, test esistenti ed exit code', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen())
  const p = r.byLabel('boucher:fondamenta')[0].prompt
  assert.match(p, /check its exit code/)
  assert.match(p, /1\. COMPILE_CMD/)
  assert.match(p, /with \{tests\} = the existing test classes/)
})

test('severità: una scala sola per passe di gruppo e passe finale', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen())
  const passes = r.calls.filter((c) => /^passe(-finale)?:/.test(c.label))
  assert.ok(passes.length > 0)
  for (const c of passes) {
    assert.match(c.prompt, /Severity, one scale:/, c.label)
    assert.match(c.prompt, /Never report: style, formatting, import order/, c.label)
  }
})

test('minori: lista unica senza doppioni, importanti della passe finale a parte', async () => {
  const minor = (file, line, issue) => ({ file, line, issue, severity: 'minore' })
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => {
    if (l === 'passe:g1') return { verdict: 'ok', findings: [minor('sandbox/src/test/java/ATest.java', 10, 'Total not asserted')] }
    if (l === 'passe-finale:test') return { verdict: 'ok', findings: [minor('C:\\repo\\sandbox\\src\\test\\java\\ATest.java', 10, 'total not asserted'), minor('src/main/java/B.java', 3, 'edge case')] }
    if (l === 'passe-finale:errori') return { verdict: 'ok', findings: [{ file: 'src/main/java/A.java', line: 5, issue: 'silent discard', severity: 'importante' }] }
    return undefined
  }))
  const m = r.result.minors
  assert.equal(m.length, 2)
  const dup = m.find((x) => x.line === 10)
  assert.deepEqual(dup.from, ['passe:g1', 'passe-finale:test'])
  assert.deepEqual(r.result.finalIssues.map((x) => [x.lens, x.issue]), [['errori', 'silent discard']])
  assert.ok(r.logs.some((l) => /1 finding bloccanti\/importanti, 2 minori/.test(l)))
})

test('skillDir mancante: errore esplicito; backslash normalizzati nel comando del commis', async () => {
  const a = ARGS()
  delete a.skillDir
  await assert.rejects(runWorkflow('servizio.js', a, kitchen()), /arg mancante: skillDir/)
  const r = await runWorkflow('servizio.js', { ...ARGS(), skillDir: 'C:\\skills\\brigata\\' }, kitchen())
  assert.match(r.byLabel('commis:test:g1:1')[0].prompt, /node "C:\/skills\/brigata\/verifica-report\.mjs"/)
})

test('skillDir relativo e maxParallel non valido: errore prima di lanciare agenti', async () => {
  await assert.rejects(runWorkflow('servizio.js', { ...ARGS(), skillDir: '~/.claude/skills/brigata' }, kitchen()), /skillDir deve essere un percorso assoluto/)
  await assert.rejects(runWorkflow('servizio.js', { ...ARGS(), maxParallel: 'due' }, kitchen()), /maxParallel deve essere un intero/)
  const r = await runWorkflow('servizio.js', { ...ARGS(), maxParallel: '1' }, kitchen())
  assert.ok(r.logs.some((l) => /al massimo 1 agenti con build/.test(l)))
})

test('verdi dopo la correzione ma review mancante: da rivedere, il tournant sa che la review è vecchia', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => {
    if (l === 'commis:test:g1:1') return RED
    if (l === 'passe:g1:2') return null
    return undefined
  }))
  const t = r.byLabel('tournant:g1')
  assert.equal(t.length, 1)
  assert.match(t[0].prompt, /made before the last fixes/)
  assert.equal(r.result.groups.find((g) => g.id === 'g1').status, 'servibile')
})

test('correzione dopo la review: dubbi e richieste sui file riservati di ogni giro arrivano all\'integrazione', async () => {
  let n = 0
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => {
    if (l === 'passe:g2' && n++ === 0) return { verdict: 'da-correggere', findings: [{ file: 'B.java', line: 3, issue: 'npe', severity: 'importante' }] }
    if (l === 'saucier:g2') return { ...REPORT, doubts: [`d${n}`], reservedRequests: [`pom${n}`] }
    return undefined
  }))
  const g2 = r.result.groups.find((g) => g.id === 'g2')
  assert.deepEqual(g2.doubts, ['d0', 'd1'])
  assert.match(r.byLabel('sous-chef:integrazione')[0].prompt, /"pom0","pom1"/)
})

test('da-correggere con soli minori: nessuna correzione, gruppo servibile, avviso nel log', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'passe:g1'
    ? { verdict: 'da-correggere', findings: [{ file: 'A.java', line: 1, issue: 'nit', severity: 'minore' }] }
    : undefined)))
  assert.equal(r.byLabel('partie:g1').length, 1)
  assert.equal(r.byLabel('tournant:g1').length, 0)
  assert.equal(r.result.groups.find((g) => g.id === 'g1').status, 'servibile')
  assert.ok(r.logs.some((l) => /passe:g1: "da-correggere" con soli minori/.test(l)))
  assert.equal(r.result.minors.length, 1)
})

test('verify senza comando esplicito: il commis cerca i report in reportsDir', async () => {
  const a = { ...ARGS(), reportsDir: 'sandbox/target/surefire-reports' }
  delete a.verifyGroup
  delete a.verifyFull
  const r = await runWorkflow('servizio.js', a, kitchen())
  assert.match(r.byLabel('commis:test:g1:1')[0].prompt, /find "sandbox\/target\/surefire-reports" -name/)
  assert.match(r.byLabel('commis:suite:1')[0].prompt, /XML reports \(sandbox\/target\/surefire-reports\)/)
  const d = await runWorkflow('servizio.js', (() => { const x = ARGS(); delete x.verifyGroup; return x })(), kitchen())
  assert.match(d.byLabel('commis:test:g1:1')[0].prompt, /find "target\/surefire-reports" -name/)
})

test('maxParallel 1: stazioni, commis e tournant con build mai sovrapposti; le passe sì', async () => {
  const r = await runWorkflow('servizio.js', { ...ARGS(), maxParallel: 1 }, kitchen((l) => (l === 'commis:test:g1:1' ? RED : undefined)))
  const builders = r.calls.filter((c) => /^(partie|saucier|commis:test|tournant):/.test(c.label))
  for (const a of builders) for (const b of builders) if (a !== b) assert.ok(!overlapped(a, b), `${a.label} e ${b.label} sovrapposti`)
  assert.ok(r.calls.some((c) => c.label.startsWith('passe:') && builders.some((b) => overlapped(b, c))), 'la passe deve poter girare accanto a una build')
  assert.deepEqual(r.result.groups.map((g) => g.status), ['servibile', 'servibile'])
  assert.ok(r.logs.some((l) => /al massimo 1 agenti con build/.test(l)))
})

test('maxParallel: un agente che fallisce rilascia il posto', async () => {
  const r = await runWorkflow('servizio.js', { ...ARGS(), maxParallel: 1 }, kitchen((l) => {
    if (l === 'partie:g1') throw new Error('crash')
    return undefined
  }))
  assert.deepEqual(r.result.notIntegrated, ['g1'])
  assert.equal(r.result.groups.find((g) => g.id === 'g2').status, 'servibile')
})

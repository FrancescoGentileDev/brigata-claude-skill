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
    return { mergedBranches: merged, conflicts: [], reservedChanged: [], compilePassed: true, compileDetails: '', reservedOutcomes: [], deviations: [], deferredChecks: [], commit: 'c' }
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
  assert.match(commis, /verifica-report\.mjs" --worktree "WR\/P-g2" --branch feat-task-g2 --tests "BTest,CTest" --log "DIR\/log\/verifica-g2-1\.log" -- GROUP_CMD -Dtest=BTest,CTest/)
  assert.match(r.byLabel('commis:suite:1')[0].prompt, /verifica-report\.mjs" --worktree "TW" --all --log "DIR\/log\/verifica-suite-1\.log" -- FULL_CMD/)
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
  assert.equal(r.result.flowVersion, 2)
  assert.deepEqual(r.result.planCheck, { errors: [], warnings: [] })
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
  const r = await runWorkflow('servizio.js', { ...ARGS(), reportsDir: 'app/target/surefire-reports' }, kitchen())
  assert.match(r.byLabel('commis:test:g1:1')[0].prompt, /--worktree "WR\/P-g1" --branch feat-task-g1 --reports "app\/target\/surefire-reports" --tests "ATest"/)
  assert.match(r.byLabel('commis:suite:1')[0].prompt, /--worktree "TW" --reports "app\/target\/surefire-reports" --all/)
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
    if (l === 'passe:g1') return { verdict: 'ok', findings: [minor('app/src/test/java/ATest.java', 10, 'Total not asserted')] }
    if (l === 'passe-finale:test') return { verdict: 'ok', findings: [minor('C:\\repo\\app\\src\\test\\java\\ATest.java', 10, 'total not asserted'), minor('src/main/java/B.java', 3, 'edge case')] }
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
  const a = { ...ARGS(), reportsDir: 'app/target/surefire-reports' }
  delete a.verifyGroup
  delete a.verifyFull
  const r = await runWorkflow('servizio.js', a, kitchen())
  assert.match(r.byLabel('commis:test:g1:1')[0].prompt, /find "app\/target\/surefire-reports" -name/)
  assert.match(r.byLabel('commis:suite:1')[0].prompt, /XML reports \(app\/target\/surefire-reports\)/)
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

// ---------- skill-maxxing: gate del piano, ripresa, fuori gruppo, cause, schemi ----------

const INFRA = { ...RED, cause: 'infra', details: ['Could not resolve dependencies'] }
const finding = (file, issue, severity = 'importante') => ({ file, line: 1, issue, severity })

test('piano con errori: throw prima di ogni agente, con la lista degli errori', async () => {
  const a = ARGS()
  a.plan.groups[1].files = ['A.java']
  a.plan.groups[1].tests = ['ATest']
  let n = 0
  await assert.rejects(
    runWorkflow('servizio.js', a, () => { n++; return null }),
    /piano non valido: file in più gruppi: A\.java \(g1, g2\); test in più gruppi: ATest \(g1, g2\)/,
  )
  assert.equal(n, 0)
  await assert.rejects(
    runWorkflow('servizio.js', { ...ARGS(), reservedFiles: ['**/F.java'] }, () => { n++; return null }),
    /piano non valido: file riservato: F\.java in fondamenta \(\*\*\/F\.java\)/,
  )
  assert.equal(n, 0)
})

test('piano senza campi nuovi: gira; warning nel log e in planCheck', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen())
  assert.deepEqual(r.result.planCheck, { errors: [], warnings: [] })
  assert.equal(r.result.flowVersion, 2)
  assert.deepEqual(r.result.groups.map((g) => g.status), ['servibile', 'servibile'])
  const w = await runWorkflow('servizio.js', { ...ARGS(), maxFiles: { partie: 0, default: 6 } }, kitchen())
  assert.deepEqual(w.result.planCheck.warnings, ['gruppo g1 oltre il limite: 1 file, massimo 0 (partie)'])
  assert.ok(w.logs.some((l) => /avviso del piano: gruppo g1 oltre il limite/.test(l)))
})

test('C2: piano senza fondamenta e agenti null, nessuna eccezione, worktree add in ogni stazione', async () => {
  const a = ARGS()
  delete a.plan.foundations
  const r = await runWorkflow('servizio.js', a, () => null)
  assert.equal(r.result.flowVersion, 2)
  assert.deepEqual(r.result.groups.map((g) => g.status), ['bloccato', 'bloccato'])
  assert.equal(r.byLabel('boucher:fondamenta').length, 0)
  assert.match(r.byLabel('partie:g1')[0].prompt, /^Create your worktree: git -C "REPO" worktree add "WR\/P-g1" -b feat-task-g1 feat-task$/m)
  assert.match(r.byLabel('saucier:g2')[0].prompt, /^Create your worktree: git -C "REPO" worktree add "WR\/P-g2" -b feat-task-g2 feat-task$/m)
})

test('prompt: boucher con firme e skeleton, stazione con API, Create e Cases, review con file, test, casi e razionale', async () => {
  const a = ARGS()
  a.plan.foundations.signatures = ['public record Sconto(String nome, BigDecimal importo)']
  a.plan.foundations.skeletons = [{ file: 'F.java', group: 'g1' }]
  a.plan.groups[0].newFiles = ['A.java']
  a.plan.groups[0].cases = ['happy hour: 2 BEVANDA → 20% off']
  a.plan.groups[0].rationale = 'RAZIONALE-G1'
  const r = await runWorkflow('servizio.js', a, kitchen())
  const bo = r.byLabel('boucher:fondamenta')[0].prompt
  assert.match(bo, /Signatures[^\n]*:\n- public record Sconto\(String nome, BigDecimal importo\)/)
  assert.match(bo, /Skeletons[^\n]*:\n- F\.java → group g1/)
  const st = r.byLabel('partie:g1')[0].prompt
  assert.match(st, /Phase A API on your base[^\n]*:\n- public record Sconto/)
  assert.match(st, /Create \(new files\): A\.java/)
  assert.match(st, /Cases[^\n]*:\n- happy hour: 2 BEVANDA → 20% off/)
  const g2 = r.byLabel('saucier:g2')[0].prompt
  assert.doesNotMatch(g2, /Create \(new files\)|Cases \(/)
  const rv = r.byLabel('passe:g1')[0].prompt
  assert.match(rv, /Group files \(only these may change\): A\.java/)
  assert.match(rv, /Group tests: ATest/)
  assert.match(rv, /- happy hour: 2 BEVANDA → 20% off/)
  assert.match(rv, /Group rationale: RAZIONALE-G1/)
  assert.match(r.byLabel('passe:g2')[0].prompt, /Cases: none listed/)
})

test('contextMd: letto per primo solo con l\'arg, senza "if it exists"', async () => {
  const r = await runWorkflow('servizio.js', { ...ARGS(), contextMd: 'DIR/contesto.md' }, kitchen())
  assert.match(r.byLabel('partie:g1')[0].prompt, /Read DIR\/contesto\.md first/)
  const d = await runWorkflow('servizio.js', ARGS(), kitchen())
  for (const c of d.calls) {
    assert.doesNotMatch(c.prompt, /contesto\.md/, c.label)
    assert.doesNotMatch(c.prompt, /exists, read it first/, c.label)
  }
})

test('ripresa: la stazione riusa solo il proprio worktree; worktree estraneo = bloccato con motivo', async () => {
  const reason = 'WR/P-g1 on branch other, not feat-task-g1'
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'partie:g1' ? { ...REPORT, blocked: true, doubts: [reason] } : undefined)))
  const p = r.byLabel('partie:g1')[0].prompt
  assert.match(p, /worktree add "WR\/P-g1" -b feat-task-g1 feat-task/)
  assert.match(p, /already exists, do not run worktree add; never delete or recreate/)
  assert.match(p, /git diff --name-only feat-task\.\.\.feat-task-g1 plus uncommitted/)
  assert.match(p, /blocked=true, reason in doubts/)
  const g1 = r.result.groups.find((g) => g.id === 'g1')
  assert.equal(g1.status, 'bloccato')
  assert.deepEqual(g1.doubts, [reason])
  assert.equal(r.byLabel('commis:test:g1:1').length, 0)
  assert.deepEqual(r.result.notIntegrated, ['g1'])
})

test('ripresa del boucher: decide dal contenuto delle fondamenta, mai dal numero di commit', async () => {
  const a = ARGS()
  a.plan.foundations.files = ['F.java', 'G.java']
  a.plan.foundations.newFiles = ['G.java']
  a.plan.foundations.signatures = ['public record Sconto(String nome)']
  a.plan.foundations.skeletons = [{ file: 'F.java', group: 'g1' }]
  const r = await runWorkflow('servizio.js', a, kitchen())
  const p = r.byLabel('boucher:fondamenta')[0].prompt
  assert.match(p, /^Create \(new files\): G\.java$/m)
  assert.match(p, /git log main\.\.feat-task is not empty/)
  assert.match(p, /never decide from\s+the commit count/)
  assert.match(p, /check by content that every planned foundation item is present: each Signatures entry,\s+each Skeletons file, each Create file/)
  // Partial lists: an assigned file no list covers is still checked against the What line.
  assert.match(p, /for each assigned file none of those covers, what the What line\s+above asks of it/)
  assert.match(p, /All present: return HEAD as commit, redo nothing/)
  assert.match(p, /Some missing: implement only the\s+missing ones/)
  assert.match(p, /worktree dirty[^\n]*:\s+blocked=true/i)
  assert.doesNotMatch(p, /check that every assigned file exists/)
  // Old plan with no signatures, skeletons or new files: the description is the checklist, never "nothing to check".
  const old = await runWorkflow('servizio.js', ARGS(), kitchen())
  const q = old.byLabel('boucher:fondamenta')[0].prompt
  assert.match(q, /for each assigned file none of those covers, what the What line\s+above asks of it/)
  assert.doesNotMatch(q, /Create \(new files\)/)
})

test('fuori gruppo: nessuna correzione, in reservedRequests e in outOfGroup', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'passe:g1'
    ? { verdict: 'da-correggere', findings: [finding('skill/other/Z.java', 'npe in Z'), finding('A.java', '[fuori gruppo] pom needs junit', 'bloccante'), finding('pkg/ATest.java', 'minor nit', 'minore')] }
    : undefined)))
  assert.equal(r.byLabel('partie:g1').length, 1, 'nessuna correzione della stazione')
  assert.equal(r.byLabel('tournant:g1').length, 0)
  const g1 = r.result.groups.find((g) => g.id === 'g1')
  assert.equal(g1.status, 'servibile')
  assert.deepEqual(g1.outOfGroup.map((f) => f.request), ['[passe:g1] skill/other/Z.java: npe in Z', '[passe:g1] A.java: [fuori gruppo] pom needs junit'])
  const sous = r.byLabel('sous-chef:integrazione')[0].prompt
  assert.match(sous, /"\[passe:g1\] skill\/other\/Z\.java: npe in Z"/)
  assert.match(sous, /"\[passe:g1\] A\.java: \[fuori gruppo\] pom needs junit"/)
  assert.match(r.byLabel('passe:g1')[0].prompt, /starts with "\[fuori gruppo\]"/)
})

test('fuori gruppo: il tournant non riceve i finding fuori gruppo nella Last review, quelli del gruppo sì', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => {
    if (/^commis:test:g1:\d$/.test(l)) return RED
    if (l === 'passe:g1') return { verdict: 'da-correggere', findings: [finding('A.java', 'npe in A'), finding('skill/other/Z.java', '[fuori gruppo] pom needs junit', 'bloccante')] }
    return undefined
  }))
  const t = r.byLabel('tournant:g1')
  assert.equal(t.length, 1, 'test rossi: il tournant deve girare')
  const m = /^Last review[^\n{]*?: (\{.*)$/m.exec(t[0].prompt)
  assert.ok(m, 'riga Last review assente')
  const last = JSON.parse(m[1])
  assert.deepEqual(last.findings.map((f) => f.issue), ['npe in A'])
  assert.ok(!t[0].prompt.includes('pom needs junit'), 'il finding fuori gruppo non entra nel prompt del tournant')
  const g1 = r.result.groups.find((g) => g.id === 'g1')
  assert.deepEqual(g1.outOfGroup.map((f) => f.request), ['[passe:g1] skill/other/Z.java: [fuori gruppo] pom needs junit'])
})

test('fuori gruppo: percorso vuoto, basename di un file del gruppo, suffisso comune, riga in coda o test del gruppo restano nel gruppo', async () => {
  const cases = ['', '  ', 'A.java', 'A.java:42', 'A.java (42)', 'src/main/java/A.java', 'src/main/java/A.java:42:7', 'C:\\repo\\other\\A.java', 'C:\\repo\\app\\tests\\a.test.mjs']
  for (const file of cases) {
    const a = ARGS()
    // A test path listed only in tests, not in files: still a group file.
    a.plan.groups[0].tests = ['app/tests/a.test.mjs']
    let n = 0
    const r = await runWorkflow('servizio.js', a, kitchen((l) => (l === 'passe:g1' && n++ === 0
      ? { verdict: 'da-correggere', findings: [finding(file, 'npe')] }
      : undefined)))
    assert.equal(r.byLabel('partie:g1').length, 2, `correzione attesa per "${file}"`)
    assert.match(r.byLabel('partie:g1')[1].prompt, /Review found/)
    assert.deepEqual(r.result.groups.find((g) => g.id === 'g1').outOfGroup, [], file)
  }
})

test('fuori gruppo: basename nudo che non è un file del gruppo (pom.xml in radice), anche con la riga', async () => {
  for (const file of ['pom.xml', 'pom.xml:3']) {
    const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'passe:g1'
      ? { verdict: 'da-correggere', findings: [finding(file, 'junit missing')] }
      : undefined)))
    assert.equal(r.byLabel('partie:g1').length, 1, `nessuna correzione della stazione per "${file}"`)
    assert.equal(r.byLabel('tournant:g1').length, 0)
    const g1 = r.result.groups.find((g) => g.id === 'g1')
    assert.equal(g1.status, 'servibile')
    const request = `[passe:g1] ${file}: junit missing`
    assert.deepEqual(g1.outOfGroup.map((f) => f.request), [request])
    assert.ok(r.byLabel('sous-chef:integrazione')[0].prompt.includes(JSON.stringify(request)), file)
  }
})

test('fuori gruppo, prudente: nome senza estensione, classe di test Maven, #L/line, più file in un campo restano nel gruppo', async () => {
  // ARGS: g1 files ['A.java'], tests ['ATest'] (Maven class name, no path).
  const cases = ['ContoTest', 'plan', 'src/main/java/Conto', 'src/test/java/it/x/ATest.java', 'C:\\repo\\src\\test\\java\\ATest.java:12',
    'A.java#L42', 'A.java#L42-L50', 'A.java line 42', 'src/main/java/A.java lines 3-9', 'A.java, other/Z.java', 'A.java; B.java', 'other/*.java',
    'it.x.ATest', 'it.x.ContoService', 'A.java#metodo', 'src/test/java/ATest.java#shouldApply']
  for (const file of cases) {
    let n = 0
    const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'passe:g1' && n++ === 0
      ? { verdict: 'da-correggere', findings: [finding(file, 'npe')] }
      : undefined)))
    assert.equal(r.byLabel('partie:g1').length, 2, `correzione attesa per "${file}"`)
    assert.match(r.byLabel('partie:g1')[1].prompt, /Review found/)
    assert.deepEqual(r.result.groups.find((g) => g.id === 'g1').outOfGroup, [], file)
  }
  // Fully qualified Maven test class in g.tests: the file basename matches its last segment.
  const fq = ARGS()
  fq.plan.groups[0].tests = ['it.x.ContoTest']
  let m = 0
  const q = await runWorkflow('servizio.js', fq, kitchen((l) => (l === 'passe:g1' && m++ === 0
    ? { verdict: 'da-correggere', findings: [finding('src/test/java/it/x/ContoTest.java', 'weak assert')] }
    : undefined)))
  assert.equal(q.byLabel('partie:g1').length, 2)
})

test('fuori gruppo: solo il prefisso o un percorso singolo con estensione che non è del gruppo, anche con #L o line', async () => {
  for (const file of ['other/Z.java#L3', 'other/Z.java line 3', 'src/main/java/BTest.java', 'docs/plan.md']) {
    const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'passe:g1'
      ? { verdict: 'da-correggere', findings: [finding(file, 'outside')] }
      : undefined)))
    assert.equal(r.byLabel('partie:g1').length, 1, `nessuna correzione per "${file}"`)
    assert.deepEqual(r.result.groups.find((g) => g.id === 'g1').outOfGroup.map((f) => f.file), [file])
  }
})

test('richieste senza esito: confronto con reservedOutcomes, log e unhandledRequests', async () => {
  const req = '[passe:g1] other/Z.java: npe in Z'
  const over = (outcomes) => (l) => {
    if (l === 'passe:g1') return { verdict: 'da-correggere', findings: [finding('other/Z.java', 'npe in Z')] }
    if (l === 'partie:g2') return { ...REPORT, reservedRequests: ['pom: add junit'] }
    if (l === 'sous-chef:integrazione') {
      return { mergedBranches: ['feat-task-g1', 'feat-task-g2'], conflicts: [], reservedChanged: [], compilePassed: true, compileDetails: '', reservedOutcomes: outcomes, deviations: [], deferredChecks: [], commit: 'c' }
    }
    return undefined
  }
  const a = ARGS()
  a.plan.groups[1].station = 'partie'
  const r = await runWorkflow('servizio.js', a, kitchen(over([{ request: 'pom: add junit', status: 'applied', reason: '' }])))
  assert.deepEqual(r.result.unhandledRequests, [req])
  assert.ok(r.logs.includes('richieste senza esito: 1'))
  assert.match(r.byLabel('sous-chef:integrazione')[0].prompt, /copy each request string unchanged into reservedOutcomes\[\]\.request/)
  // Every request answered (trailing spaces ignored): empty list, no log.
  const ok = await runWorkflow('servizio.js', a, kitchen(over([{ request: `${req} `, status: 'deferred', reason: 'x' }, { request: 'pom: add junit', status: 'applied', reason: '' }])))
  assert.deepEqual(ok.result.unhandledRequests, [])
  assert.ok(!ok.logs.some((l) => /richieste senza esito/.test(l)))
  // No integration report: every request is without outcome.
  const none = await runWorkflow('servizio.js', a, kitchen((l, p, o) => (l === 'sous-chef:integrazione' ? null : over([])(l, p, o))))
  assert.deepEqual(none.result.unhandledRequests, ['pom: add junit', req])
  const green = await runWorkflow('servizio.js', ARGS(), kitchen())
  assert.deepEqual(green.result.unhandledRequests, [])
})

test('fuori gruppo di un gruppo rosso: resta in outOfGroup, mai tra le richieste dell\'integrazione', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => {
    if (/^commis:test:g1:/.test(l)) return RED
    if (l === 'passe:g1') return { verdict: 'da-correggere', findings: [finding('other/Z.java', 'npe in Z')] }
    return undefined
  }))
  const g1 = r.result.groups.find((g) => g.id === 'g1')
  assert.equal(g1.status, 'rosso')
  assert.deepEqual(g1.outOfGroup.map((f) => f.request), ['[passe:g1] other/Z.java: npe in Z'])
  assert.ok(!r.byLabel('sous-chef:integrazione')[0].prompt.includes('npe in Z'))
  assert.deepEqual(r.result.unhandledRequests, [])
})

test('tournant: log del test solo se scritto (log o source run), altrimenti report riusati', async () => {
  const REUSED = { ...RED, source: 'reports' }
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (/^commis:test:g1:\d$/.test(l) ? REUSED : undefined)))
  assert.match(r.byLabel('tournant:g1')[0].prompt, /^Last test log: none \(reports reused\)$/m)
  const withLog = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (/^commis:test:g1:\d$/.test(l) ? { ...REUSED, log: 'L/x.log' } : undefined)))
  assert.match(withLog.byLabel('tournant:g1')[0].prompt, /^Last test log: L\/x\.log$/m)
  const prose = ARGS()
  delete prose.verifyGroup
  const p = await runWorkflow('servizio.js', prose, kitchen((l) => (/^commis:test:g1:\d$/.test(l) ? RED : undefined)))
  assert.match(p.byLabel('tournant:g1')[0].prompt, /^Last test log: none \(prose verify\)$/m)
})

test('firme senza file di fondamenta: nessuna "Phase A API" alle stazioni', async () => {
  const a = ARGS()
  a.plan.foundations = { files: [], description: '', complexity: 'standard', signatures: ['public record Sconto(String nome)'] }
  const r = await runWorkflow('servizio.js', a, kitchen())
  assert.equal(r.byLabel('boucher:fondamenta').length, 0)
  assert.doesNotMatch(r.byLabel('partie:g1')[0].prompt, /Phase A API|Sconto/)
  assert.ok(r.logs.some((l) => /firme delle fondamenta senza file di fase A/.test(l)))
})

test('cause infra al secondo tentativo: nessuna seconda correzione, nessun tournant', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => {
    if (l === 'commis:test:g1:1') return RED
    if (l === 'commis:test:g1:2') return INFRA
    return undefined
  }))
  assert.equal(r.byLabel('partie:g1').length, 2, 'una sola correzione della stazione')
  assert.equal(r.byLabel('commis:test:g1:3').length, 0)
  assert.equal(r.byLabel('tournant:g1').length, 0)
  const g1 = r.result.groups.find((g) => g.id === 'g1')
  assert.equal(g1.status, 'rosso')
  assert.equal(g1.tests.cause, 'infra')
})

test('più giri di review: reviews[] completo, review = ultima, minori da ogni giro', async () => {
  let n = 0
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => {
    if (l === 'passe:g2' && n++ === 0) return { verdict: 'da-correggere', findings: [finding('B.java', 'npe'), finding('B.java', 'first-round minor', 'minore')] }
    if (l === 'passe:g2:post-review') return { verdict: 'ok', findings: [finding('B.java', 'second-round minor', 'minore')] }
    return undefined
  }))
  const g2 = r.result.groups.find((g) => g.id === 'g2')
  assert.deepEqual(g2.reviews.map((x) => [x.attempt, x.verdict]), [[1, 'da-correggere'], ['post-review', 'ok']])
  assert.equal(g2.review.findings[0].issue, 'second-round minor')
  assert.deepEqual(r.result.minors.map((m) => m.issue).sort(), ['first-round minor', 'second-round minor'])
})

test('cause infra: nessuna correzione della stazione, nessun tournant, gruppo rosso con la causa', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'commis:test:g1:1' ? INFRA : undefined)))
  assert.equal(r.byLabel('partie:g1').length, 1)
  assert.equal(r.byLabel('tournant:g1').length, 0)
  const g1 = r.result.groups.find((g) => g.id === 'g1')
  assert.equal(g1.status, 'rosso')
  assert.equal(g1.tests.cause, 'infra')
  assert.ok(r.logs.includes('infra: g1, nessun tournant (non è un problema di codice)'))
  // Infra after the review fix: same rule, no tournant.
  let n = 0
  const p = await runWorkflow('servizio.js', ARGS(), kitchen((l) => {
    if (l === 'passe:g2' && n++ === 0) return { verdict: 'da-correggere', findings: [finding('B.java', 'npe')] }
    if (l === 'commis:test:g2:post-review') return INFRA
    return undefined
  }))
  assert.equal(p.byLabel('tournant:g2').length, 0)
  assert.equal(p.result.groups.find((g) => g.id === 'g2').status, 'rosso')
})

test('cause infra nella suite: nessuna correzione-suite', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'commis:suite:1' ? INFRA : undefined)))
  assert.equal(r.byLabel('sous-chef:correzione-suite').length, 0)
  assert.equal(r.byLabel('commis:suite:2').length, 0)
  assert.equal(r.result.suite.cause, 'infra')
  assert.ok(r.logs.some((l) => /infra: suite/.test(l)))
})

test('log per tentativo: --log nel comando del commis, report copiato, percorso al tournant', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (/^commis:test:g1:\d$/.test(l) ? RED : undefined)))
  for (const at of ['1', '2', '3', 'tournant']) {
    const c = r.byLabel(`commis:test:g1:${at}`)[0].prompt
    assert.ok(c.includes(`--log "DIR/log/verifica-g1-${at}.log" -- GROUP_CMD`), at)
    assert.match(c, /copy the `report` key unchanged/)
  }
  assert.match(r.byLabel('tournant:g1')[0].prompt, /Last test log: DIR\/log\/verifica-g1-3\.log/)
  const s = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'commis:suite:1' ? RED : undefined)))
  assert.ok(s.byLabel('commis:suite:2')[0].prompt.includes('--log "DIR/log/verifica-suite-2.log" -- FULL_CMD'))
})

test('integrazione: merge --no-ff uno alla volta, un solo commit, richieste non applicate nel log', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l, p) => (l === 'sous-chef:integrazione'
    ? {
      mergedBranches: ['feat-task-g1', 'feat-task-g2'], conflicts: [], reservedChanged: [], compilePassed: true, compileDetails: '',
      reservedOutcomes: [
        { request: 'pom', status: 'rejected', reason: 'not in plan' },
        { request: 'x', status: 'applied', reason: '' },
        { request: 'y', status: 'deferred', reason: 'needs chef' },
      ],
      deviations: ['g2 renamed helper'], deferredChecks: [], commit: 'c',
    }
    : undefined)))
  const p = r.byLabel('sous-chef:integrazione')[0].prompt
  assert.match(p, /git merge --no-ff --no-edit <branch>, never fast-forward/)
  assert.match(p, /One commit, only if steps 2-3 changed something/)
  assert.match(p, /commit = HEAD after step 4/)
  assert.ok(r.logs.includes('richieste sui file riservati non applicate: 2 (rifiutate 1, rinviate 1)'))
  const schema = r.byLabel('sous-chef:integrazione')[0].opts.schema
  for (const k of ['reservedOutcomes', 'deviations']) assert.ok(schema.required.includes(k), k)
  assert.deepEqual(schema.properties.reservedOutcomes.items.properties.status.enum, ['applied', 'modified', 'rejected', 'deferred'])
  const gm = r.byLabel('garde-manger')[0].prompt
  assert.match(gm, /"deviations":\["g2 renamed helper"\]/)
  assert.match(gm, /Every integration deviation becomes a "decision" draft/)
  const ok = await runWorkflow('servizio.js', ARGS(), kitchen())
  assert.ok(!ok.logs.some((l) => /non applicate/.test(l)))
})

test('passe finali con FINAL_REVIEW_SCHEMA, passe di gruppo con REVIEW_SCHEMA; preesistenti a parte', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'passe-finale:piano'
    ? { verdict: 'da-correggere', findings: [{ ...finding('src/X.java', 'old bug'), preexisting: true }, { ...finding('src/Y.java', 'new bug'), preexisting: false }] }
    : undefined)))
  for (const c of r.calls.filter((x) => x.label.startsWith('passe-finale:'))) {
    assert.ok(c.opts.schema.properties.findings.items.required.includes('preexisting'), c.label)
    assert.match(c.prompt, /preexisting = true when the issue already exists on main/)
  }
  for (const c of r.calls.filter((x) => /^passe:/.test(x.label))) {
    const items = c.opts.schema.properties.findings.items
    assert.deepEqual(items.required, ['file', 'issue', 'severity'], c.label)
    assert.equal(items.properties.preexisting, undefined, c.label)
  }
  assert.deepEqual(r.result.finalIssues.map((x) => x.issue), ['new bug'])
  assert.deepEqual(r.result.preexistingIssues.map((x) => [x.lens, x.issue]), [['piano', 'old bug']])
})

test('garde manger e plongeur tipizzati; garde manger con .prev.md e i dubbi dei gruppi', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (l === 'partie:g1' ? { ...REPORT, doubts: ['DUBBIO-G1'] } : undefined)))
  const gm = r.byLabel('garde-manger')[0]
  assert.match(gm.prompt, /If DIR\/conoscenza-bozze\.md exists \(earlier run\), first rename it to DIR\/conoscenza-bozze\.prev\.md/)
  assert.match(gm.prompt, /"group":"g1","doubts":\["DUBBIO-G1"\]/)
  assert.deepEqual(gm.opts.schema.required, ['path', 'drafts'])
  assert.deepEqual(gm.opts.schema.properties.drafts.items.required, ['type', 'title', 'targetFile', 'source'])
  const pl = r.byLabel('plongeur')[0]
  assert.deepEqual(pl.opts.schema.required, ['removed', 'left'])
  assert.deepEqual(pl.opts.schema.properties.left.items.required, ['item', 'reason'])
})

test('commis in prosa con test verdi e cause: gruppi e suite senza cause', async () => {
  const a = ARGS()
  delete a.verifyGroup
  delete a.verifyFull
  const r = await runWorkflow('servizio.js', a, kitchen((l) => (l.startsWith('commis:') ? { ...GREEN, cause: 'unknown' } : undefined)))
  assert.match(r.byLabel('commis:test:g1:1')[0].prompt, /omit cause when passed/)
  assert.match(r.byLabel('commis:suite:1')[0].prompt, /omit cause when passed/)
  for (const g of r.result.groups) {
    assert.equal(g.tests.passed, true)
    assert.ok(!('cause' in g.tests), `cause nel risultato verde di ${g.id}`)
  }
  assert.equal(r.result.suite.passed, true)
  assert.ok(!('cause' in r.result.suite), 'cause nella suite verde')
  // A red result keeps its cause.
  const red = await runWorkflow('servizio.js', a, kitchen((l) => (l === 'commis:suite:1' || l === 'commis:suite:2' ? { ...RED, cause: 'test' } : undefined)))
  assert.equal(red.result.suite.cause, 'test')
})

test('correzione dopo la review: il prompt della stazione ha i soli finding del gruppo', async () => {
  let n = 0
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => {
    if (l === 'passe:g1' && n++ === 0) return { verdict: 'da-correggere', findings: [finding('A.java', 'npe in A'), finding('skill/other/Z.java', 'npe in Z', 'bloccante')] }
    return undefined
  }))
  const fix = r.byLabel('partie:g1')[1]
  assert.ok(fix, 'la stazione deve correggere il finding del gruppo')
  assert.match(fix.prompt, /Review found/)
  assert.match(fix.prompt, /npe in A/)
  assert.ok(!fix.prompt.includes('npe in Z'), 'il finding fuori gruppo non va alla stazione')
  const g1 = r.result.groups.find((g) => g.id === 'g1')
  assert.deepEqual(g1.outOfGroup.map((f) => f.request), ['[passe:g1] skill/other/Z.java: npe in Z'])
})

test('tournant senza risultato dei test: Last test log non parla di report riusati', async () => {
  const r = await runWorkflow('servizio.js', ARGS(), kitchen((l) => (/^commis:test:g1:\d$/.test(l) ? null : undefined)))
  assert.match(r.byLabel('tournant:g1')[0].prompt, /^Last test log: none \(no test result\)$/m)
})

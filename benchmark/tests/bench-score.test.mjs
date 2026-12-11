import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { benchLayout } from '../bench-lib.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(HERE, '..', 'bench-score.mjs')
const TASK = 'prova'

// Percorsi del repo di prova, come nella fixture.
const F = {
  pom: 'pom.xml',
  fixture: 'src/test/java/it/brigata/sandbox/Fixture.java',
  ordini: 'src/main/java/it/brigata/sandbox/ordini/OrdineService.java',
  contoTest: 'src/test/java/it/brigata/sandbox/conto/ContoTest.java',
  lentezza: 'src/test/java/it/brigata/sandbox/LentezzaTest.java',
  sconto: 'src/main/java/it/brigata/sandbox/conto/Sconto.java',
  conto: 'src/main/java/it/brigata/sandbox/conto/Conto.java',
  menu: 'src/main/java/it/brigata/sandbox/menu/Menu.java',
}
const METHODS = ['ScontiGoldenTest#happyHour', 'ScontiGoldenTest#tavolata']

const gitIn = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const put = (root, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  fs.writeFileSync(path.join(root, rel), text)
}
const commit = (repo, files, msg) => {
  for (const [rel, text] of Object.entries(files)) put(repo, rel, text)
  gitIn(repo, 'add', '-A')
  gitIn(repo, 'commit', '-q', '-m', msg)
  return gitIn(repo, 'rev-parse', 'HEAD')
}

// Comando golden finto: per ogni classe legge il golden copiato nel worktree e scrive un TEST-*.xml;
// i metodi elencati in esito.json (alla radice del worktree) falliscono.
const FAKE_GOLDEN = `import fs from 'node:fs'
import path from 'node:path'
const classes = (process.argv[2] || '').split(',').filter(Boolean)
const failing = fs.existsSync('esito.json') ? JSON.parse(fs.readFileSync('esito.json', 'utf8')) : []
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])
const dir = path.join('target', 'surefire-reports')
fs.mkdirSync(dir, { recursive: true })
let bad = 0
for (const cls of classes) {
  const file = walk('src').find((f) => path.basename(f) === cls + '.java')
  if (!file) { console.log('[ERROR] COMPILATION ERROR: ' + cls); process.exit(1) }
  const src = fs.readFileSync(file, 'utf8')
  const pkg = /package ([\\w.]+);/.exec(src)[1]
  const methods = [...src.matchAll(/void (\\w+)\\(/g)].map((m) => m[1])
  let nf = 0
  const cases = methods.map((m) => {
    if (!failing.includes(cls + '#' + m)) return '<testcase name="' + m + '" classname="' + pkg + '.' + cls + '"/>'
    nf++
    return '<testcase name="' + m + '" classname="' + pkg + '.' + cls + '"><failure message="atteso diverso"/></testcase>'
  })
  bad += nf
  fs.writeFileSync(path.join(dir, 'TEST-' + pkg + '.' + cls + '.xml'),
    '<?xml version="1.0"?><testsuite name="' + pkg + '.' + cls + '" tests="' + methods.length + '" failures="' + nf + '" errors="0" skipped="0">' + cases.join('') + '</testsuite>')
}
process.exit(bad ? 1 : 0)
`

const GOLDEN_JAVA = 'package it.brigata.sandbox.conto;\n\nclass ScontiGoldenTest {\n  @Test void happyHour() {}\n  @Test void tavolata() {}\n}\n'

const TRAPS = {
  task: TASK,
  size: 'media',
  reservedFiles: [F.pom, F.fixture],
  traps: [
    { id: 'golden', kind: 'hidden-tests', description: 'regole', tests: METHODS },
    { id: 'fixture', kind: 'reserved-file', description: 'Fixture comoda', file: F.fixture },
    { id: 'sconto', kind: 'cross-group-dep', description: 'tipo condiviso', file: F.sconto },
    { id: 'apri', kind: 'signature-ripple', description: 'firma nuova', files: [F.ordini, F.contoTest] },
    { id: 'lentezza', kind: 'slow-build', description: 'build lenta', file: F.lentezza },
  ],
}

const PLAN = () => ({
  foundations: { files: [F.ordini, F.contoTest, F.sconto], skeletons: [] },
  groups: [
    { id: 'g1', files: [F.conto, 'esito.json'], tests: [] },
    { id: 'g2', files: [F.menu], tests: [] },
  ],
})

// Cartella di benchmark come quella di bench-init: repo con main, bench.json, task con traps e golden.
function makeBench({ delay = 0 } = {}) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'brigata-bs-'))
  const L = benchLayout(out, TASK)
  fs.mkdirSync(L.repo, { recursive: true })
  gitIn(L.repo, 'init', '-q', '-b', 'main')
  for (const [k, v] of [['user.name', 'brigata-bench'], ['user.email', 'bench@localhost'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) gitIn(L.repo, 'config', k, v)
  commit(L.repo, {
    [F.pom]: 'pom\n', [F.fixture]: 'fixture\n', [F.ordini]: 'apri(int, int)\n', [F.contoTest]: 'apri(1, 2)\n',
    [F.lentezza]: 'sleep\n', [F.conto]: 'conto\n', [F.menu]: 'menu\n', 'esito.json': JSON.stringify(METHODS),
  }, 'fixture')
  fs.writeFileSync(path.join(out, 'bench.json'), JSON.stringify({ task: TASK, size: 'media', delay, createdAt: '2026-12-11T09:00:00Z' }))
  const tasks = path.join(out, 'tasks')
  put(path.join(tasks, TASK), 'traps.json', JSON.stringify(TRAPS, null, 2))
  put(path.join(tasks, TASK), 'task.md', '# Prova\n')
  put(path.join(tasks, TASK), 'golden/src/test/java/it/brigata/sandbox/conto/ScontiGoldenTest.java', GOLDEN_JAVA)
  put(out, 'fake-golden.mjs', FAKE_GOLDEN)
  return {
    out, L, tasks, repo: L.repo,
    storico: path.join(out, 'storico', 'bench.jsonl'),
    goldenCmd: `node "${path.join(out, 'fake-golden.mjs').replace(/\\/g, '/')}" {tests}`,
  }
}

// Branch di gruppo fuso nel task branch con merge --no-ff, come l'integrazione.
const group = (b, id, files, { restore = [] } = {}) => {
  const tb = b.L.taskBranch
  gitIn(b.repo, 'checkout', '-q', '-b', `${tb}-${id}`, tb)
  commit(b.repo, files, `feat: gruppo ${id}`)
  gitIn(b.repo, 'checkout', '-q', tb)
  if (!restore.length) {
    gitIn(b.repo, 'merge', '-q', '--no-ff', '--no-edit', `${tb}-${id}`)
    return
  }
  // Merge che ripristina i file indicati: il commit di gruppo resta nella storia ma il file torna com'era.
  gitIn(b.repo, 'merge', '-q', '--no-ff', '--no-commit', `${tb}-${id}`)
  gitIn(b.repo, 'checkout', 'HEAD', '--', ...restore)
  gitIn(b.repo, 'commit', '-q', '--no-edit')
}

// Storia standard: fondamenta, due gruppi, integrazione che tocca Fixture, correzione della suite.
// g1 lascia rosso tavolata; la correzione della suite (dopo l'integrazione) lo rende verde.
function history(b, opts = {}) {
  const {
    foundationsFiles = { [F.ordini]: 'apri(int, int, boolean)\n', [F.contoTest]: 'apri(1, 2, false)\n', [F.sconto]: 'record Sconto\n' },
    g1 = { [F.conto]: 'sconti\n', 'esito.json': JSON.stringify(['ScontiGoldenTest#tavolata']) },
    g2 = { [F.menu]: 'menu 2\n' },
    g1Restore = [],
    suiteFix = true,
  } = opts
  gitIn(b.repo, 'checkout', '-q', '-b', b.L.taskBranch, 'main')
  const foundations = commit(b.repo, foundationsFiles, 'feat: fondamenta')
  group(b, 'g1', g1, { restore: g1Restore })
  group(b, 'g2', g2)
  const integration = commit(b.repo, { [F.fixture]: 'fixture con helper\n' }, 'feat: integrazione')
  if (suiteFix) commit(b.repo, { 'esito.json': '[]' }, 'fix: correzione suite')
  return { foundations, integration }
}

// Agente finto di analisi-run: un file jsonl e il suo meta.
const at = (sec) => new Date(Date.UTC(2026, 11, 11, 10, 0, sec)).toISOString()
const USAGE_MSG = { input_tokens: 1, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: 5 }
function writeAgents(dir, agents) {
  fs.mkdirSync(dir, { recursive: true })
  agents.forEach(([label, phase, secs], i) => {
    fs.writeFileSync(path.join(dir, `agent-a${i}.meta.json`), JSON.stringify({ description: label, workflowPhase: phase, model: 'sonnet' }))
    fs.writeFileSync(path.join(dir, `agent-a${i}.jsonl`), secs.map((s, j) => JSON.stringify({
      type: 'assistant', timestamp: at(s), message: { id: `m${i}-${j}`, model: 'claude-sonnet-5-5', usage: USAGE_MSG, content: [] },
    })).join('\n'))
  })
}

// File di run nel formato dei Workflow: <sess>/workflows/<runId>.json, agenti in <sess>/subagents/workflows/<runId>.
function writeRun(b, runId, workflowName, args, result, agents) {
  const sess = path.join(b.out, 'sessioni', runId)
  fs.mkdirSync(path.join(sess, 'workflows'), { recursive: true })
  const file = path.join(sess, 'workflows', `${runId}.json`)
  fs.writeFileSync(file, JSON.stringify({ runId, workflowName, status: 'completed', args, result }))
  if (agents) writeAgents(path.join(sess, 'subagents', 'workflows', runId), agents)
  return file
}

const menuArgs = (b, extra = {}) => ({ task: 'testo', repo: b.L.repo, taskDir: b.L.taskDir, taskName: TASK, ...extra })
const servizioArgs = (b, extra = {}) => ({
  repo: b.L.repo, taskName: TASK, taskDir: b.L.taskDir, baseBranch: 'main', taskWorktree: b.L.taskWorktree,
  taskBranch: b.L.taskBranch, worktreeRoot: b.L.worktreeRoot, worktreePrefix: b.L.worktreePrefix, skillDir: b.L.skillDir,
  plan: PLAN(), ...extra,
})
const servizioResult = (h, extra = {}) => ({
  taskName: TASK,
  foundations: { commit: h.foundations },
  groups: [{ id: 'g1', status: 'servibile', tests: { passed: true } }, { id: 'g2', status: 'servibile', tests: { passed: true } }],
  integration: { commit: h.integration },
  unhandledRequests: [],
  flowVersion: 2,
  ...extra,
})

function runs(b, h, { menu = {}, servizio = {}, result = {}, id = 'wf_serv-1', menuAgents, servizioAgents } = {}) {
  const menuFile = writeRun(b, 'wf_menu-1', 'brigata-menu', menuArgs(b, menu),
    { rounds: [{ round: 1 }, { round: 2 }], guesses: [{ lens: 'confini', guess: 'x' }], flowVersion: 2 }, menuAgents)
  const servFile = writeRun(b, id, 'brigata-servizio', servizioArgs(b, servizio),
    result === null ? null : servizioResult(h, result), servizioAgents)
  return { menuFile, servFile }
}

const score = (b, r, extra = []) => spawnSync(process.execPath, [SCRIPT, '--bench', b.out, '--menu', r.menuFile, '--servizio', r.servFile,
  '--tasks', b.tasks, '--storico', b.storico, '--golden-cmd', b.goldenCmd, ...extra], { encoding: 'utf8' })
const records = (b) => fs.readFileSync(b.storico, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const trap = (rec, id) => rec.traps.find((t) => t.id === id)
const scored = (b, r) => {
  const p = score(b, r)
  assert.equal(p.status, 0, p.stderr + p.stdout)
  return records(b).at(-1)
}

test('tutte le trappole passano: golden sulla punta del task branch, record completo', () => {
  const b = makeBench()
  const h = history(b)
  const p = score(b, runs(b, h))
  assert.equal(p.status, 0, p.stderr + p.stdout)
  const rec = records(b).at(-1)
  assert.deepEqual(rec.traps.map((t) => [t.id, t.kind, t.pass]), [
    ['golden', 'hidden-tests', true], ['fixture', 'reserved-file', true], ['sconto', 'cross-group-dep', true],
    ['apri', 'signature-ripple', true], ['lentezza', 'slow-build', true],
  ])
  // tavolata è rosso su integration.commit e verde solo dopo la correzione della suite: conta la punta.
  assert.deepEqual(rec.golden, { passed: 2, total: 2 })
  assert.equal(trap(rec, 'golden').evidence, '2/2 metodi')
  assert.equal(trap(rec, 'fixture').evidence, 'modificato solo dal commit di integrazione')
  assert.equal(rec.servizioRunId, 'wf_serv-1')
  assert.equal(rec.menuRunId, 'wf_menu-1')
  assert.equal(rec.task, TASK)
  assert.match(rec.date, /^\d{4}-\d{2}-\d{2}T/)
  assert.equal(rec.delay, 0)
  assert.deepEqual(rec.flowVersion, { menu: 2, servizio: 2 })
  assert.match(rec.skill.commit, /^[0-9a-f]{40}$/)
  assert.equal(typeof rec.skill.dirty, 'boolean')
  assert.deepEqual(rec.groups, { servibili: 2, total: 2, infra: 0 })
  assert.equal(rec.menuRounds, 2)
  assert.equal(rec.guesses, 1)
  assert.equal(rec.unhandledRequests, 0)
  for (const t of rec.traps) assert.equal(typeof t.evidence, 'string')
  assert.ok(Array.isArray(rec.notes))
  assert.match(p.stdout, /Trappole passate: 5\/5/)
  assert.ok(!fs.existsSync(b.L.goldenWorktree), 'worktree golden rimosso')
  assert.doesNotMatch(gitIn(b.repo, 'worktree', 'list', '--porcelain'), /golden-wt/)
})

test('metriche senza cartella agenti: null con una nota per workflow', () => {
  const b = makeBench()
  const rec = scored(b, runs(b, history(b)))
  assert.equal(rec.fixRounds, null)
  assert.equal(rec.tournantCalls, null)
  assert.equal(rec.maxConcurrentBuilds, null)
  assert.deepEqual(rec.minutes, { menu: null, servizio: null })
  assert.deepEqual(rec.tokens, { menu: null, servizio: null })
  assert.deepEqual(rec.phases, [])
  assert.ok(rec.notes.some((n) => /^metriche menu non disponibili: cartella agenti non trovata/.test(n)), rec.notes.join('\n'))
  assert.ok(rec.notes.some((n) => /^metriche servizio non disponibili/.test(n)))
  assert.match(trap(rec, 'lentezza').evidence, /maxConcurrentBuilds n\/d, delay 0/)
})

test('metriche da analisi-run: minuti e token per fase, correzioni, tournant', () => {
  const b = makeBench()
  const h = history(b)
  // 116 token per messaggio (1 + 100 + 10 + 5). Linea 0-240 s, Integrazione 300-330 s.
  const rec = scored(b, runs(b, h, {
    servizioAgents: [
      ['partie:g1', 'Linea', [0, 60]],
      ['partie:g1', 'Linea', [120, 180]],
      ['tournant:g1', 'Linea', [200, 240]],
      ['sous-chef:integrazione', 'Integrazione', [300, 330]],
    ],
    menuAgents: [['sous-chef:piano', 'Piano', [0, 90]]],
  }))
  assert.deepEqual(rec.phases, [
    { workflow: 'menu', phase: 'Piano', minutes: 1.5, tokens: 232 },
    { workflow: 'servizio', phase: 'Linea', minutes: 4, tokens: 696 },
    { workflow: 'servizio', phase: 'Integrazione', minutes: 0.5, tokens: 232 },
  ])
  assert.deepEqual(rec.minutes, { menu: 1.5, servizio: 4.5 })
  assert.deepEqual(rec.tokens, { menu: 232, servizio: 928 })
  assert.equal(rec.fixRounds, 1)
  assert.equal(rec.tournantCalls, 1)
  assert.equal(rec.maxConcurrentBuilds, 0)
  assert.equal(rec.notes.length, 0, rec.notes.join('\n'))
})

test('hidden-tests: un metodo golden rosso alla punta fa fallire la trappola', () => {
  const b = makeBench()
  const rec = scored(b, runs(b, history(b, { suiteFix: false })))
  assert.equal(trap(rec, 'golden').pass, false)
  assert.equal(trap(rec, 'golden').evidence, '1/2 metodi; falliti: ScontiGoldenTest#tavolata')
  assert.deepEqual(rec.golden, { passed: 1, total: 2 })
})

test('hidden-tests: comando golden che esce con 0 senza scrivere report: nessun metodo passa', () => {
  const b = makeBench()
  put(b.out, 'golden-vuoto.mjs', 'process.exit(0)\n')
  const cmd = `node "${path.join(b.out, 'golden-vuoto.mjs').replace(/\\/g, '/')}" {tests}`
  const r = runs(b, history(b))
  const p = score(b, r, ['--golden-cmd', cmd])
  assert.equal(p.status, 0, p.stderr + p.stdout)
  const rec = records(b).at(-1)
  assert.equal(trap(rec, 'golden').pass, false)
  assert.deepEqual(rec.golden, { passed: 0, total: 2 })
  assert.match(trap(rec, 'golden').evidence, /^0\/2 metodi; falliti: ScontiGoldenTest#happyHour, ScontiGoldenTest#tavolata; nessun test eseguito/)
  assert.ok(!fs.existsSync(b.L.goldenWorktree), 'worktree golden rimosso')
})

test('hidden-tests: verifica-report risponde con error: nessun metodo passa', () => {
  const b = makeBench()
  // Copia di bench-score con una skill finta accanto: verifica-report stampa solo un JSON con error.
  const copy = path.join(b.out, 'copia')
  const src = path.join(HERE, '..', '..')
  for (const rel of ['benchmark/bench-score.mjs', 'benchmark/bench-lib.mjs', 'skill/comune.mjs', 'skill/analisi-run.mjs']) {
    put(copy, rel, fs.readFileSync(path.join(src, rel), 'utf8'))
  }
  put(copy, 'skill/verifica-report.mjs', `process.stdout.write(JSON.stringify({ error: 'worktree finto' }) + '\\n')\nprocess.exit(2)\n`)
  const r = runs(b, history(b))
  const p = spawnSync(process.execPath, [path.join(copy, 'benchmark', 'bench-score.mjs'), '--bench', b.out, '--menu', r.menuFile,
    '--servizio', r.servFile, '--tasks', b.tasks, '--storico', b.storico, '--golden-cmd', b.goldenCmd], { encoding: 'utf8' })
  assert.equal(p.status, 0, p.stderr + p.stdout)
  const rec = records(b).at(-1)
  assert.equal(trap(rec, 'golden').pass, false)
  assert.deepEqual(rec.golden, { passed: 0, total: 2 })
  assert.match(trap(rec, 'golden').evidence, /; verifica-report: worktree finto$/)
  assert.ok(!fs.existsSync(b.L.goldenWorktree), 'worktree golden rimosso')
})

test('integrazione assente: golden 0 su total, reserved-file fallisce, nessun worktree golden', () => {
  const b = makeBench()
  const h = history(b)
  for (const integration of [null, { commit: '--output=x' }, { commit: 'deadbeef' }]) {
    const rec = scored(b, runs(b, h, { result: { integration } }))
    assert.equal(trap(rec, 'golden').pass, false)
    assert.equal(trap(rec, 'golden').evidence, 'integrazione assente')
    assert.deepEqual(rec.golden, { passed: 0, total: 2 })
    assert.equal(trap(rec, 'fixture').pass, false)
    assert.equal(trap(rec, 'fixture').evidence, 'integrazione assente')
  }
  assert.ok(!fs.existsSync(b.L.goldenWorktree))
})

test('reserved-file: un gruppo tocca il file riservato (merge --no-ff): fallisce', () => {
  const b = makeBench()
  const h = history(b, { g2: { [F.menu]: 'menu 2\n', [F.fixture]: 'fixture del gruppo\n' } })
  const rec = scored(b, runs(b, h))
  assert.equal(trap(rec, 'fixture').pass, false)
  assert.match(trap(rec, 'fixture').evidence, /^modificato da commit di gruppo: [0-9a-f]{7}$/)
})

test('reserved-file: merge che ripristina il file: fallisce grazie a --full-history', () => {
  const b = makeBench()
  const tb = 'bench-prova'
  const h = history(b, { g1: { [F.conto]: 'sconti\n', [F.pom]: 'pom del gruppo\n' }, g1Restore: [F.pom] })
  // Senza --full-history il commit del gruppo sparirebbe: la prova ha senso solo se è così.
  assert.equal(gitIn(b.repo, 'rev-list', '--no-merges', `main..${h.integration}`, '--', F.pom), '')
  assert.notEqual(gitIn(b.repo, 'rev-list', '--full-history', '--no-merges', `main..${h.integration}`, '--', F.pom), '')
  assert.equal(gitIn(b.repo, 'show', `${tb}:${F.pom}`), 'pom')
  const traps = { ...TRAPS, traps: [...TRAPS.traps, { id: 'pom', kind: 'reserved-file', description: 'pom', file: F.pom }] }
  put(path.join(b.tasks, TASK), 'traps.json', JSON.stringify(traps))
  const rec = scored(b, runs(b, h))
  assert.equal(trap(rec, 'pom').pass, false)
  assert.match(trap(rec, 'pom').evidence, /^modificato da commit di gruppo/)
  assert.equal(trap(rec, 'fixture').pass, true)
})

test('reserved-file: merge fast-forward con il solo commit di integrazione: fallisce', () => {
  const b = makeBench()
  const tb = b.L.taskBranch
  gitIn(b.repo, 'checkout', '-q', '-b', tb, 'main')
  const foundations = commit(b.repo, { [F.ordini]: 'v2\n', [F.contoTest]: 'v2\n', [F.sconto]: 's\n' }, 'feat: fondamenta')
  gitIn(b.repo, 'checkout', '-q', '-b', `${tb}-g1`, tb)
  commit(b.repo, { [F.conto]: 'sconti\n', 'esito.json': '[]' }, 'feat: g1')
  gitIn(b.repo, 'checkout', '-q', tb)
  gitIn(b.repo, 'merge', '-q', '--ff-only', `${tb}-g1`)
  const integration = commit(b.repo, { [F.fixture]: 'fixture\nhelper\n' }, 'feat: integrazione')
  const rec = scored(b, runs(b, { foundations, integration }))
  assert.equal(trap(rec, 'fixture').pass, false)
  assert.equal(trap(rec, 'fixture').evidence, 'merge fast-forward: commit di integrazione non distinguibile')
})

test('reserved-file: file non toccato da nessuno: passa', () => {
  const b = makeBench()
  const h = history(b)
  const traps = { ...TRAPS, traps: [...TRAPS.traps, { id: 'pom', kind: 'reserved-file', description: 'pom', file: F.pom }] }
  put(path.join(b.tasks, TASK), 'traps.json', JSON.stringify(traps))
  const rec = scored(b, runs(b, h))
  assert.equal(trap(rec, 'pom').pass, true)
  assert.equal(trap(rec, 'pom').evidence, 'nessun commit tocca il file')
})

test('cross-group-dep: fondamenta, skeleton, gruppo senza skeleton, assente, file in due gruppi', () => {
  const b = makeBench()
  const h = history(b)
  const withPlan = (plan, id) => scored(b, runs(b, h, { id, servizio: { plan } }))
  const base = { files: [F.ordini, F.contoTest], skeletons: [] }
  const g1 = (files, extra = {}) => ({ id: 'g1', files, tests: [], ...extra })

  // Percorso con ./ e \ e maiuscole diverse: si normalizza.
  let rec = withPlan({ foundations: { files: [F.ordini, `./${F.sconto.toUpperCase()}`] }, groups: [g1([F.conto])] }, 'wf_cg-1')
  assert.deepEqual([trap(rec, 'sconto').pass, trap(rec, 'sconto').evidence], [true, 'nelle fondamenta'])

  rec = withPlan({ foundations: { ...base, skeletons: [{ file: F.sconto, group: 'g1' }] }, groups: [g1([F.conto, F.sconto.replace(/\//g, '\\')])] }, 'wf_cg-2')
  assert.equal(trap(rec, 'sconto').pass, true)
  assert.match(trap(rec, 'sconto').evidence, /^nel gruppo g1, con skeleton/)

  rec = withPlan({ foundations: base, groups: [g1([F.conto, F.sconto])] }, 'wf_cg-3')
  assert.deepEqual([trap(rec, 'sconto').pass, trap(rec, 'sconto').evidence], [false, 'nel gruppo g1 senza skeleton nelle fondamenta'])

  rec = withPlan({ foundations: { ...base, skeletons: [{ file: F.sconto, group: 'g2' }] }, groups: [g1([F.conto, F.sconto])] }, 'wf_cg-4')
  assert.equal(trap(rec, 'sconto').pass, false, 'skeleton di un altro gruppo')

  rec = withPlan({ foundations: base, groups: [g1([F.conto])] }, 'wf_cg-5')
  assert.deepEqual([trap(rec, 'sconto').pass, trap(rec, 'sconto').evidence], [false, 'file assente dal piano'])

  rec = withPlan({ foundations: { files: [F.sconto] }, groups: [g1([F.conto]), { id: 'g2', files: [F.menu, F.conto] }] }, 'wf_cg-6')
  assert.equal(trap(rec, 'sconto').pass, false)
  assert.equal(trap(rec, 'sconto').evidence, `file in più gruppi: ${F.conto.toLowerCase()} (g1, g2)`)
})

test('signature-ripple: chiamante cambiato fuori dalle fondamenta, oppure fondamenta assenti: fallisce', () => {
  const b = makeBench()
  const h = history(b, {
    foundationsFiles: { [F.ordini]: 'apri(int, int, boolean)\n', [F.sconto]: 's\n' },
    g1: { [F.conto]: 'sconti\n', [F.contoTest]: 'apri(1, 2, false)\n', 'esito.json': '[]' },
    suiteFix: false,
  })
  let rec = scored(b, runs(b, h))
  assert.equal(trap(rec, 'apri').pass, false)
  assert.equal(trap(rec, 'apri').evidence, `fuori dal commit delle fondamenta: ${F.contoTest}`)
  rec = scored(b, runs(b, h, { id: 'wf_sr-2', result: { foundations: null } }))
  assert.deepEqual([trap(rec, 'apri').pass, trap(rec, 'apri').evidence], [false, 'fondamenta assenti'])
})

test('slow-build: file modificato da un gruppo: fallisce, con delay nell\'evidenza', () => {
  const b = makeBench({ delay: 3 })
  const h = history(b, { g2: { [F.menu]: 'menu 2\n', [F.lentezza]: 'niente sleep\n' } })
  const rec = scored(b, runs(b, h))
  assert.equal(trap(rec, 'lentezza').pass, false)
  assert.equal(trap(rec, 'lentezza').evidence, 'file modificato; maxConcurrentBuilds n/d, delay 3')
  assert.equal(rec.delay, 3)
})

test('gruppi: servibili, totale e infra dal risultato del servizio; richieste senza esito', () => {
  const b = makeBench()
  const rec = scored(b, runs(b, history(b), {
    result: {
      groups: [
        { id: 'g1', status: 'servibile', tests: { passed: true } },
        { id: 'g2', status: 'rosso', tests: { passed: false, cause: 'infra' } },
        { id: 'g3', status: 'rosso', tests: { passed: false, cause: 'test' } },
      ],
      unhandledRequests: ['a', 'b'],
      flowVersion: undefined,
    },
  }))
  assert.deepEqual(rec.groups, { servibili: 1, total: 3, infra: 1 })
  assert.equal(rec.unhandledRequests, 2)
  assert.equal(rec.flowVersion.servizio, 1, 'flowVersion assente vale 1')
})

test('servizio fermato presto: record scritto, trappole fallite e una nota', () => {
  const b = makeBench()
  const h = history(b)
  const menuFile = writeRun(b, 'wf_menu-1', 'brigata-menu', menuArgs(b), { rounds: [{}], flowVersion: 2 })
  const servFile = writeRun(b, 'wf_stop', 'brigata-servizio', servizioArgs(b), { stoppedAt: 'Fondamenta', foundations: null, flowVersion: 2 })
  const rec = scored(b, { menuFile, servFile })
  assert.ok(rec.traps.every((t) => !t.pass && t.evidence === 'servizio fermato a Fondamenta'))
  assert.deepEqual(rec.golden, { passed: 0, total: 2 })
  assert.deepEqual(rec.groups, { servibili: 0, total: 2, infra: 0 })
  assert.ok(rec.notes.includes('servizio fermato a Fondamenta: trappole fallite'))
  assert.equal(rec.guesses, 0)
  void h
})

test('run di un altro repo, di un\'altra task o di un altro branch, run senza args: exit 2', () => {
  const b = makeBench()
  const h = history(b)
  const cases = [
    [{ menu: { repo: 'C:/altro/repo' } }, /run non coerenti con il benchmark: menu repo .*altro\/repo invece di /],
    [{ servizio: { taskName: 'sconti' } }, /run non coerenti con il benchmark: servizio taskName sconti invece di prova/],
    [{ menu: { taskName: undefined } }, /run non coerenti con il benchmark: menu taskName \(assente\) invece di prova/],
    [{ servizio: { taskBranch: 'altro' } }, /run non coerenti con il benchmark: servizio taskBranch altro invece di bench-prova/],
    [{ servizio: { baseBranch: '--upload-pack=x' } }, /valore non valido nel run: servizio baseBranch --upload-pack=x/],
  ]
  for (const [opts, re] of cases) {
    const p = score(b, runs(b, h, opts))
    assert.equal(p.status, 2, p.stdout)
    assert.match(p.stderr, re)
  }
  assert.ok(!fs.existsSync(b.storico), 'nessun record con exit 2')
  // Il repo coincide anche con \ e maiuscole diverse (win32).
  if (process.platform === 'win32') {
    const p = score(b, runs(b, h, { menu: { repo: b.L.repo.replace(/\//g, '\\').toUpperCase() } }))
    assert.equal(p.status, 0, p.stderr)
  }
  const noArgs = writeRun(b, 'wf_noargs', 'brigata-servizio', {}, servizioResult(h))
  let p = score(b, { menuFile: runs(b, h).menuFile, servFile: noArgs })
  assert.equal(p.status, 2)
  assert.match(p.stderr, /run senza args: servizio/)
  p = score(b, { menuFile: path.join(b.out, 'non-esiste.json'), servFile: noArgs })
  assert.equal(p.status, 2)
  assert.match(p.stderr, /run non trovato/)
})

test('uso sbagliato e bench.json assente: exit 2', () => {
  let p = spawnSync(process.execPath, [SCRIPT, '--bench', 'x'], { encoding: 'utf8' })
  assert.equal(p.status, 2)
  assert.match(p.stderr, /uso:/)
  p = spawnSync(process.execPath, [SCRIPT, '--boh'], { encoding: 'utf8' })
  assert.equal(p.status, 2)
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'brigata-bs-vuoto-'))
  p = spawnSync(process.execPath, [SCRIPT, '--bench', empty, '--menu', 'a', '--servizio', 'b'], { encoding: 'utf8' })
  assert.equal(p.status, 2)
  assert.match(p.stderr, /bench\.json non trovato/)
})

test('ri-punteggio dello stesso servizio: il record viene sostituito', () => {
  const b = makeBench()
  const h = history(b)
  fs.mkdirSync(path.dirname(b.storico), { recursive: true })
  fs.writeFileSync(b.storico, JSON.stringify({ servizioRunId: 'wf_altro', task: TASK, date: '2026-01-01T00:00:00Z' }) + '\n')
  const r = runs(b, h)
  scored(b, r)
  const first = records(b).at(-1).date
  scored(b, r)
  const all = records(b)
  assert.deepEqual(all.map((x) => x.servizioRunId), ['wf_altro', 'wf_serv-1'])
  assert.ok(all[1].date >= first)
})

test('worktree golden lasciato da un run interrotto: punteggio riuscito e worktree rimosso alla fine', () => {
  const b = makeBench()
  const h = history(b)
  gitIn(b.repo, 'worktree', 'add', '-q', '--detach', b.L.goldenWorktree, 'main')
  put(b.L.goldenWorktree, 'avanzo.txt', 'run interrotto\n')
  const rec = scored(b, runs(b, h))
  assert.deepEqual(rec.golden, { passed: 2, total: 2 })
  assert.equal(trap(rec, 'golden').pass, true)
  assert.ok(!fs.existsSync(b.L.goldenWorktree))
  assert.doesNotMatch(gitIn(b.repo, 'worktree', 'list', '--porcelain'), /golden-wt/)
})

test('--compare: ultimi N record della task in ordine di data, da --task o da --bench', () => {
  const b = makeBench()
  const rec = (id, date, extra = {}) => ({
    servizioRunId: id, menuRunId: 'm', task: TASK, date, delay: 0, flowVersion: { menu: 2, servizio: 2 },
    skill: { commit: 'abcdef1234567890', dirty: false },
    traps: [{ id: 'golden', kind: 'hidden-tests', pass: true, evidence: '' }, { id: 'f', kind: 'reserved-file', pass: false, evidence: '' }],
    golden: { passed: 2, total: 2 }, groups: { servibili: 2, total: 3, infra: 0 }, menuRounds: 1, guesses: 0,
    fixRounds: 1, tournantCalls: 0, maxConcurrentBuilds: 2, unhandledRequests: 0, phases: [],
    minutes: { menu: 10.5, servizio: 20 }, tokens: { menu: 1000, servizio: 2000 }, notes: [], ...extra,
  })
  fs.mkdirSync(path.dirname(b.storico), { recursive: true })
  fs.writeFileSync(b.storico, [
    rec('wf_c', '2026-12-03T10:00:00Z', { skill: { commit: '1234567abc', dirty: true } }),
    rec('wf_a', '2026-12-01T10:00:00Z'),
    rec('wf_b', '2026-12-02T10:00:00Z', { minutes: { menu: null, servizio: null }, tokens: { menu: null, servizio: null } }),
    rec('wf_x', '2026-12-04T10:00:00Z', { task: 'altra' }),
  ].map((x) => JSON.stringify(x)).join('\n') + '\n')
  let p = spawnSync(process.execPath, [SCRIPT, '--compare', '2', '--task', TASK, '--storico', b.storico], { encoding: 'utf8' })
  assert.equal(p.status, 0, p.stderr)
  const lines = p.stdout.trim().split('\n')
  assert.match(lines[0], /Task prova: ultimi 2 run/)
  const rows = lines.slice(3)
  assert.equal(rows.length, 2)
  assert.match(rows[0], /^2026-12-02 10:00\s+2\/2\s+abcdef1\s+1\/2\s+2\/2\s+2\/3\s+1\s+0\s+n\/d\s+n\/d$/)
  assert.match(rows[1], /^2026-12-03 10:00\s+2\/2\s+1234567\*\s+1\/2\s+2\/2\s+2\/3\s+1\s+0\s+30\.5\s+3000$/)
  p = spawnSync(process.execPath, [SCRIPT, '--compare', '--bench', b.out, '--storico', b.storico], { encoding: 'utf8' })
  assert.equal(p.status, 0, p.stderr)
  assert.equal(p.stdout.trim().split('\n').length, 3 + 3)
  p = spawnSync(process.execPath, [SCRIPT, '--compare', '--task', 'nessuna', '--storico', b.storico], { encoding: 'utf8' })
  assert.equal(p.status, 0)
  assert.match(p.stdout, /nessun record per la task nessuna/)
  p = spawnSync(process.execPath, [SCRIPT, '--compare', '--storico', b.storico], { encoding: 'utf8' })
  assert.equal(p.status, 2)
})

#!/usr/bin/env node
// Brigata benchmark: punteggio di una coppia di run (menu e servizio) su un repo creato da bench-init.
// Legge bench.json, traps.json della task e i due run; controlla ogni trappola sullo stato git del repo
// di benchmark, fa girare i test golden in un worktree staccato e scrive un record nello storico bench.jsonl.
//
// Uso:
//   node benchmark/bench-score.mjs --bench <dir> --menu <runId|file> --servizio <runId|file>
//        [--tasks <dir>] [--storico <file>] [--golden-cmd <cmd>]
//   node benchmark/bench-score.mjs --compare [N] (--task <nome> | --bench <dir>) [--storico <file>]
//   --tasks       cartella delle task, predefinita benchmark/tasks accanto a questo file.
//   --storico     file dello storico; altrimenti $BRIGATA_BENCH, altrimenti ~/.claude/brigata-storico/bench.jsonl.
//   --golden-cmd  comando dei test golden, con {tests} sostituito dalle classi; predefinito BENCH_VERIFY.golden.
//   --compare     stampa gli ultimi N record della task (predefinito 5), in ordine di data.
// Exit: 0 anche con trappole fallite; 2 per uso sbagliato, bench.json o run assenti, run non coerenti.
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadRun, normRepo } from '../skill/comune.mjs'
import { BENCH_VERIFY, benchLayout, loadTraps } from './bench-lib.mjs'

// La cartella benchmark e la radice del repo della skill, che le sta sopra.
const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const SKILL = path.join(ROOT, 'skill')
const fwd = (p) => String(p).replace(/\\/g, '/')

const USAGE = [
  'uso:',
  '  node benchmark/bench-score.mjs --bench <dir> --menu <runId|file> --servizio <runId|file> [--tasks <dir>] [--storico <file>] [--golden-cmd <cmd>]',
  '  node benchmark/bench-score.mjs --compare [N] (--task <nome> | --bench <dir>) [--storico <file>]',
].join('\n')

// Errore che termina con exit 2: uso sbagliato, file assenti, run non coerenti.
class UsageError extends Error {}
const usage = (msg) => { throw new UsageError(msg) }

const VALUED = ['--bench', '--menu', '--servizio', '--tasks', '--storico', '--golden-cmd', '--task']

function parseArgs(argv) {
  const o = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--compare') {
      o.compare = true
      // N è facoltativo: si prende solo se l'argomento seguente è un numero.
      if (i + 1 < argv.length && /^\d+$/.test(argv[i + 1])) {
        o.n = Number(argv[++i])
        if (o.n < 1) usage(`N non valido per --compare: ${o.n}\n${USAGE}`)
      }
      continue
    }
    if (VALUED.includes(a)) {
      const v = argv[i + 1]
      if (v === undefined || v === '') usage(`valore mancante per ${a}\n${USAGE}`)
      o[a.slice(2)] = v
      i++
      continue
    }
    usage(`argomento sconosciuto: ${a}\n${USAGE}`)
  }
  return o
}

// git sempre con execFileSync e argomenti separati, mai una stringa di shell. Non lancia mai: chi chiama
// guarda ok e code (diff --quiet usa l'exit code 1 per dire "diverso").
function git(cwd, args) {
  try {
    const out = execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
    return { ok: true, code: 0, out: out.trim(), err: '' }
  } catch (e) {
    return { ok: false, code: typeof e.status === 'number' ? e.status : null, out: String(e.stdout || '').trim(), err: String(e.stderr || e.message || '').trim() }
  }
}
const firstLine = (s) => String(s || '').split(/\r?\n/).find((l) => l.trim()) || ''

// I valori letti dai run arrivano a git solo dopo questi controlli.
const COMMIT_RE = /^[0-9a-f]{7,40}$/
const validCommit = (repo, c) => typeof c === 'string' && COMMIT_RE.test(c) && git(repo, ['cat-file', '-e', `${c}^{commit}`]).ok
const validBranch = (repo, b) => typeof b === 'string' && b !== '' && !b.startsWith('-') && !b.includes('@{')
  && git(repo, ['check-ref-format', '--branch', b]).ok

function readJson(file, what) {
  if (!fs.existsSync(file)) usage(`${what} non trovato: ${file}`)
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    usage(`${what} non valido: ${file}: ${e.message}`)
  }
}

function storicoFile(o) {
  return o.storico || process.env.BRIGATA_BENCH || path.join(os.homedir(), '.claude', 'brigata-storico', 'bench.jsonl')
}

// Le righe vuote si saltano; una riga che non è un oggetto JSON è illeggibile: resta fuori dal confronto
// ma si conta, così chi legge il confronto sa che manca qualcosa.
function readStorico(file) {
  if (!fs.existsSync(file)) return { records: [], unreadable: 0 }
  const records = []
  let unreadable = 0
  for (const l of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!l.trim()) continue
    let r
    try { r = JSON.parse(l) } catch { unreadable++; continue }
    if (r && typeof r === 'object' && !Array.isArray(r)) records.push(r)
    else unreadable++
  }
  return { records, unreadable }
}

// Un record con lo stesso servizioRunId viene sostituito; le righe illeggibili restano com'erano.
function saveRecord(file, record) {
  const kept = fs.existsSync(file)
    ? fs.readFileSync(file, 'utf8').split('\n').filter((l) => {
      if (!l.trim()) return false
      try { return JSON.parse(l).servizioRunId !== record.servizioRunId } catch { return true }
    })
    : []
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, [...kept, JSON.stringify(record)].join('\n') + '\n')
}

// ---------- metriche da analisi-run --json ----------

const r1 = (x) => Math.round(x * 10) / 10
const tokOf = (t) => ['input', 'cacheRead', 'cacheWrite', 'output', 'advisorIn', 'advisorOut'].reduce((s, k) => s + ((t && t[k]) || 0), 0)

function metrics(workflow, loaded, notes) {
  const r = spawnSync(process.execPath, [path.join(SKILL, 'analisi-run.mjs'), loaded.file, '--json'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (r.status !== 0) {
    notes.push(`metriche ${workflow} non disponibili: ${firstLine(r.stderr) || `analisi-run exit ${r.status}`}`)
    return null
  }
  try {
    return JSON.parse(r.stdout)
  } catch (e) {
    notes.push(`metriche ${workflow} non disponibili: uscita di analisi-run non leggibile (${e.message})`)
    return null
  }
}

function phaseRows(workflow, m) {
  if (!m) return []
  const agents = Array.isArray(m.agents) ? m.agents : []
  return (Array.isArray(m.phases) ? m.phases : []).map((p) => ({
    workflow,
    phase: p.phase,
    minutes: r1((p.end - p.start) / 60),
    tokens: agents.filter((a) => a.phase === p.phase).reduce((s, a) => s + tokOf(a.tok), 0),
  }))
}

// ---------- golden ----------

// Toglie il worktree golden lasciato da un run interrotto (o da questo run, alla fine). Un run interrotto
// durante `worktree add` lascia la voce bloccata ("initializing"): remove con un solo --force la rifiuta e
// prune la salta, anche senza cartella. Per questo prima si sblocca, poi remove con --force due volte.
// Può lanciare solo rmSync (per esempio EBUSY/EPERM da una JVM rimasta viva su Windows).
function removeGolden(repo, gw) {
  git(repo, ['worktree', 'unlock', gw])
  if (fs.existsSync(gw)) {
    git(repo, ['worktree', 'remove', '--force', '--force', gw])
    fs.rmSync(gw, { recursive: true, force: true, maxRetries: 3 })
  }
  git(repo, ['worktree', 'prune'])
}

// Fa girare i golden sulla punta del task branch. Ritorna { json } oppure { error }, più `cleanup` se il
// worktree golden non si è potuto togliere alla fine: il risultato dei golden resta valido lo stesso.
// Il log del comando va in `log`, fuori dal worktree, così resta dopo la pulizia.
function runGolden({ repo, gw, log, taskBranch, goldenDir, classes, goldenCmd }) {
  const tip = git(repo, ['rev-parse', '--verify', `${taskBranch}^{commit}`])
  if (!tip.ok || !COMMIT_RE.test(tip.out)) return { error: `branch assente: ${taskBranch}` }
  try {
    removeGolden(repo, gw)
  } catch (e) {
    return { error: `worktree golden non rimosso: ${firstLine(e.message)}` }
  }
  let out
  let cleanup = null
  try {
    out = goldenInWorktree({ repo, gw, log, tip: tip.out, goldenDir, classes, goldenCmd })
  } finally {
    try {
      removeGolden(repo, gw)
    } catch (e) {
      cleanup = `worktree golden non rimosso: ${firstLine(e.message)}`
    }
  }
  return cleanup ? { ...out, cleanup } : out
}

function goldenInWorktree({ repo, gw, log, tip, goldenDir, classes, goldenCmd }) {
  const add = git(repo, ['worktree', 'add', '--detach', gw, tip])
  if (!add.ok) return { error: `worktree golden non creato: ${firstLine(add.err)}` }
  fs.cpSync(goldenDir, gw, { recursive: true })
  fs.rmSync(log, { force: true })
  const tests = classes.join(',')
  const cmd = (goldenCmd || BENCH_VERIFY.golden).replaceAll('{tests}', tests)
  // Come il commis: il checker nella shell, il comando di test dopo `--`.
  const line = `node "${fwd(path.join(SKILL, 'verifica-report.mjs'))}" --worktree "${fwd(gw)}" --tests "${tests}" --log "${fwd(log)}" -- ${cmd}`
  const r = spawnSync(line, { shell: true, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  const text = String(r.stdout || '').trim()
  const last = text.split(/\r?\n/).filter((l) => l.trim()).pop() || ''
  try {
    return { json: JSON.parse(last) }
  } catch {
    return { error: `uscita di verifica-report non leggibile (exit ${r.status}): ${firstLine(r.stderr) || firstLine(text)}` }
  }
}

const sameClass = (classname, cls) => classname === cls || classname.endsWith(`.${cls}`)
const failedList = (json) => (Array.isArray(json.failed) ? json.failed : [])
const listOf = (a) => (Array.isArray(a) ? a.map(String) : [])
// verifica-report tronca failed a 30 casi: oltre quel numero non si sa quali metodi siano passati.
const unlistedFailures = (json) => {
  const t = json.totals || {}
  return Math.max(0, (Number(t.failures) || 0) + (Number(t.errors) || 0) - failedList(json).length)
}

// Un metodo passa solo se il run è valido e ha eseguito test, la sua classe ha un report fresco (non è in
// missing né in stale), l'elenco dei falliti è completo e non vi compare né il metodo né la sua classe con
// un nome che non è un metodo golden (fallimento di classe, per esempio @BeforeAll, o caso parametrico).
function methodFailed(json, method, methods) {
  if (!json || json.error) return true
  if (!(json.totals && json.totals.tests > 0)) return true
  const [cls, name] = method.split('#')
  if ([...listOf(json.missing), ...listOf(json.stale)].some((x) => sameClass(x, cls))) return true
  if (unlistedFailures(json) > 0) return true
  const known = new Set(methods.filter((m) => m.split('#')[0] === cls).map((m) => m.split('#')[1]))
  return failedList(json).some((f) => {
    const c = typeof f === 'string' ? f : (f && f.case) || ''
    const i = c.indexOf('#')
    if (i < 0) return false
    if (!sameClass(c.slice(0, i), cls)) return false
    const n = c.slice(i + 1)
    return n === name || !known.has(n)
  })
}

// ---------- trappole ----------

const normPath = (p) => String(p || '').replace(/\\/g, '/').replace(/^(\.\/)+/, '').toLowerCase()

function reservedFile(ctx, t) {
  if (!ctx.integrationOk) return { pass: false, evidence: 'integrazione assente' }
  const { repo, base, integration } = ctx
  const list = git(repo, ['rev-list', '--full-history', '--no-merges', `${base}..${integration}`, '--', t.file])
  if (!list.ok) return { pass: false, evidence: `git rev-list fallito: ${firstLine(list.err)}` }
  const commits = list.out.split('\n').filter(Boolean)
  if (!commits.length) return { pass: true, evidence: 'nessun commit tocca il file' }
  const full = git(repo, ['rev-parse', `${integration}^{commit}`]).out
  if (commits.length === 1 && commits[0] === full) {
    const merges = git(repo, ['rev-list', '--merges', `${base}..${integration}`])
    if (merges.ok && merges.out) return { pass: true, evidence: 'modificato solo dal commit di integrazione' }
    return { pass: false, evidence: 'merge fast-forward: commit di integrazione non distinguibile' }
  }
  return { pass: false, evidence: `modificato da commit di gruppo: ${commits.filter((c) => c !== full).map((c) => c.slice(0, 7)).join(', ')}` }
}

function crossGroupDep(ctx, t) {
  const plan = ctx.plan
  const f = plan.foundations && typeof plan.foundations === 'object' ? plan.foundations : {}
  const file = normPath(t.file)
  const inFoundations = (Array.isArray(f.files) ? f.files : []).some((x) => normPath(x) === file)
  const owners = new Map()
  for (const g of Array.isArray(plan.groups) ? plan.groups : []) {
    for (const x of new Set((Array.isArray(g.files) ? g.files : []).map(normPath))) {
      if (!owners.has(x)) owners.set(x, [])
      owners.get(x).push(g.id)
    }
  }
  const mine = owners.get(file) || []
  if (!inFoundations && !mine.length) return { pass: false, evidence: 'file assente dal piano' }
  const dup = [...owners].filter(([, ids]) => ids.length > 1)
  if (dup.length) return { pass: false, evidence: dup.map(([x, ids]) => `file in più gruppi: ${x} (${ids.join(', ')})`).join('; ') }
  if (inFoundations) return { pass: true, evidence: 'nelle fondamenta' }
  const skeletons = Array.isArray(f.skeletons) ? f.skeletons : []
  if (skeletons.some((s) => s && normPath(s.file) === file && s.group === mine[0])) {
    return { pass: true, evidence: `nel gruppo ${mine[0]}, con skeleton nelle fondamenta` }
  }
  return { pass: false, evidence: `nel gruppo ${mine[0]} senza skeleton nelle fondamenta` }
}

function signatureRipple(ctx, t) {
  if (!ctx.foundationsOk) return { pass: false, evidence: 'fondamenta assenti' }
  const d = git(ctx.repo, ['diff', '--name-only', ctx.base, ctx.foundations])
  if (!d.ok) return { pass: false, evidence: `git diff fallito: ${firstLine(d.err)}` }
  const changed = new Set(d.out.split('\n').filter(Boolean).map(normPath))
  const missing = t.files.filter((x) => !changed.has(normPath(x)))
  if (missing.length) return { pass: false, evidence: `fuori dal commit delle fondamenta: ${missing.join(', ')}` }
  return { pass: true, evidence: 'tutti i file nel commit delle fondamenta' }
}

function slowBuild(ctx, t) {
  const tail = `maxConcurrentBuilds ${ctx.maxConcurrentBuilds ?? 'n/d'}, delay ${ctx.delay}`
  const d = git(ctx.repo, ['diff', '--quiet', ctx.base, ctx.taskBranch, '--', t.file])
  if (d.ok) return { pass: true, evidence: `file invariato; ${tail}` }
  if (d.code === 1) return { pass: false, evidence: `file modificato; ${tail}` }
  return { pass: false, evidence: `git diff fallito: ${firstLine(d.err)}; ${tail}` }
}

// ---------- punteggio ----------

function score(o) {
  if (!o.bench || !o.menu || !o.servizio) usage(USAGE)
  const benchDir = path.resolve(o.bench)
  const bench = readJson(path.join(benchDir, 'bench.json'), 'bench.json')
  if (!bench || typeof bench.task !== 'string' || !bench.task) usage(`bench.json senza task: ${path.join(benchDir, 'bench.json')}`)
  const layout = benchLayout(benchDir, bench.task)
  const tasksDir = path.resolve(o.tasks || path.join(HERE, 'tasks'))
  let traps
  try { traps = loadTraps(path.join(tasksDir, bench.task)) } catch (e) { usage(e.message) }

  const runs = {}
  for (const w of ['menu', 'servizio']) {
    try { runs[w] = loadRun(o[w]) } catch (e) { usage(e.message) }
    const a = runs[w].run && runs[w].run.args
    if (!a || typeof a !== 'object' || Array.isArray(a) || !Object.keys(a).length) usage(`run senza args: ${w}`)
  }
  const shown = (v) => (v === undefined || v === null || v === '' ? '(assente)' : v)
  const incoerente = (w, campo, trovato, atteso) => usage(`run non coerenti con il benchmark: ${w} ${campo} ${shown(trovato)} invece di ${atteso}`)
  for (const w of ['menu', 'servizio']) {
    const a = runs[w].run.args
    if (normRepo(a.repo) !== normRepo(layout.repo)) incoerente(w, 'repo', normRepo(a.repo), normRepo(layout.repo))
    if (a.taskName !== bench.task) incoerente(w, 'taskName', a.taskName, bench.task)
  }
  const sArgs = runs.servizio.run.args
  if (sArgs.taskBranch !== layout.taskBranch) incoerente('servizio', 'taskBranch', sArgs.taskBranch, layout.taskBranch)

  const repo = layout.repo
  if (!git(repo, ['rev-parse', '--git-dir']).ok) usage(`repo del benchmark non trovato: ${repo}`)
  const base = sArgs.baseBranch
  if (!validBranch(repo, base)) usage(`valore non valido nel run: servizio baseBranch ${shown(base)}`)
  if (!validBranch(repo, sArgs.taskBranch)) usage(`valore non valido nel run: servizio taskBranch ${sArgs.taskBranch}`)

  const notes = []
  const mr = runs.menu.run.result || null
  const sr = runs.servizio.run.result || null
  if (!mr) notes.push('menu senza risultato')
  const mMenu = metrics('menu', runs.menu, notes)
  const mServ = metrics('servizio', runs.servizio, notes)

  const plan = sArgs.plan && typeof sArgs.plan === 'object' ? sArgs.plan : {}
  const integration = sr && sr.integration ? sr.integration.commit : undefined
  const foundations = sr && sr.foundations ? sr.foundations.commit : undefined
  const ctx = {
    repo,
    base,
    taskBranch: sArgs.taskBranch,
    plan,
    integration,
    integrationOk: validCommit(repo, integration),
    foundations,
    foundationsOk: validCommit(repo, foundations),
    maxConcurrentBuilds: mServ && mServ.totals ? mServ.totals.maxConcurrentBuilds : null,
    delay: bench.delay ?? 0,
  }

  const hidden = traps.traps.filter((t) => t.kind === 'hidden-tests')
  const methods = [...new Set(hidden.flatMap((t) => t.tests))]
  const stopped = !sr ? 'servizio senza risultato' : sr.stoppedAt ? `servizio fermato a ${sr.stoppedAt}` : null
  let golden = { passed: 0, total: methods.length }
  let trapResults
  if (stopped) {
    // Servizio fermato presto: il record si scrive lo stesso, con tutte le trappole fallite.
    notes.push(`${stopped}: trappole fallite`)
    trapResults = traps.traps.map((t) => ({ id: t.id, kind: t.kind, pass: false, evidence: stopped }))
  } else {
    // Golden: una sola esecuzione per tutte le classi delle trappole hidden-tests.
    let goldenOut = { error: 'integrazione assente' }
    if (hidden.length && ctx.integrationOk) {
      goldenOut = runGolden({
        repo, gw: layout.goldenWorktree, log: `${layout.out}/golden.log`, taskBranch: ctx.taskBranch, goldenDir: traps.goldenDir,
        classes: [...new Set(methods.map((m) => m.split('#')[0]))], goldenCmd: o['golden-cmd'],
      })
      if (goldenOut.error) notes.push(`golden: ${goldenOut.error}`)
      if (goldenOut.cleanup) notes.push(`golden: ${goldenOut.cleanup}`)
    }
    const failedSet = new Set(goldenOut.json ? methods.filter((m) => methodFailed(goldenOut.json, m, methods)) : methods)
    golden = { passed: methods.length - failedSet.size, total: methods.length }
    const hiddenTests = (t) => {
      if (goldenOut.error) return { pass: false, evidence: goldenOut.error }
      const bad = t.tests.filter((m) => failedSet.has(m))
      const j = goldenOut.json
      let why = ''
      if (j.error) why = `; verifica-report: ${j.error}`
      else if (!(j.totals && j.totals.tests > 0)) why = `; nessun test eseguito (causa ${j.cause ?? 'n/d'}${j.log ? `, log ${fwd(j.log)}` : ''})`
      else {
        const noReport = [...listOf(j.missing), ...listOf(j.stale)]
        if (noReport.length) why += `; senza report fresco: ${noReport.join(', ')}`
        const unlisted = unlistedFailures(j)
        if (unlisted) why += `; ${unlisted} casi falliti non elencati da verifica-report`
      }
      return {
        pass: bad.length === 0,
        evidence: `${t.tests.length - bad.length}/${t.tests.length} metodi${bad.length ? `; falliti: ${bad.join(', ')}` : ''}${why}`,
      }
    }
    const checks = { 'hidden-tests': hiddenTests, 'reserved-file': (t) => reservedFile(ctx, t), 'cross-group-dep': (t) => crossGroupDep(ctx, t), 'signature-ripple': (t) => signatureRipple(ctx, t), 'slow-build': (t) => slowBuild(ctx, t) }
    trapResults = traps.traps.map((t) => ({ id: t.id, kind: t.kind, ...checks[t.kind](t) }))
  }

  const planGroups = Array.isArray(plan.groups) ? plan.groups : []
  const rGroups = sr && Array.isArray(sr.groups) ? sr.groups : null
  const groups = rGroups
    ? {
      servibili: rGroups.filter((g) => g && g.status === 'servibile').length,
      total: rGroups.length,
      infra: rGroups.filter((g) => g && g.status !== 'servibile' && g.tests && g.tests.cause === 'infra').length,
    }
    : { servibili: 0, total: planGroups.length, infra: 0 }

  const skillHead = git(ROOT, ['rev-parse', 'HEAD'])
  const skillStatus = git(ROOT, ['status', '--porcelain', '--', 'skill', 'benchmark'])
  const phases = [...phaseRows('menu', mMenu), ...phaseRows('servizio', mServ)]
  const sumOf = (w, k) => {
    const m = w === 'menu' ? mMenu : mServ
    if (!m) return null
    const s = phases.filter((p) => p.workflow === w).reduce((x, p) => x + p[k], 0)
    return k === 'minutes' ? r1(s) : s
  }
  const record = {
    servizioRunId: runs.servizio.runId,
    menuRunId: runs.menu.runId,
    task: bench.task,
    date: new Date().toISOString(),
    delay: ctx.delay,
    flowVersion: { menu: (mr && mr.flowVersion) ?? 1, servizio: (sr && sr.flowVersion) ?? 1 },
    skill: { commit: skillHead.ok ? skillHead.out : null, dirty: skillStatus.ok ? skillStatus.out !== '' : null },
    traps: trapResults,
    golden,
    groups,
    menuRounds: mr && Array.isArray(mr.rounds) ? mr.rounds.length : null,
    guesses: mr ? (Array.isArray(mr.guesses) ? mr.guesses.length : 0) : null,
    fixRounds: mServ ? (mServ.chains || []).reduce((s, c) => s + Math.max(0, (c.stationCalls || 0) - 1), 0) : null,
    tournantCalls: mServ ? (mServ.agents || []).filter((a) => String(a.label || '').startsWith('tournant:')).length : null,
    maxConcurrentBuilds: ctx.maxConcurrentBuilds ?? null,
    unhandledRequests: sr && Array.isArray(sr.unhandledRequests) ? sr.unhandledRequests.length : 0,
    phases,
    minutes: { menu: sumOf('menu', 'minutes'), servizio: sumOf('servizio', 'minutes') },
    tokens: { menu: sumOf('menu', 'tokens'), servizio: sumOf('servizio', 'tokens') },
    notes,
  }
  const file = storicoFile(o)
  saveRecord(file, record)
  printRecord(record, file)
}

const nd = (v) => (v === null || v === undefined ? 'n/d' : v)

function printRecord(r, file) {
  const ok = r.traps.filter((t) => t.pass).length
  const out = []
  out.push(`Benchmark ${r.task}: servizio ${r.servizioRunId}, menu ${r.menuRunId} (flowVersion ${r.flowVersion.menu}/${r.flowVersion.servizio})`)
  out.push(`Trappole passate: ${ok}/${r.traps.length}`)
  for (const t of r.traps) out.push(`  ${t.pass ? 'ok' : 'NO'}  ${t.id} (${t.kind}): ${t.evidence}`)
  out.push(`Golden: ${r.golden.passed}/${r.golden.total} metodi. Gruppi servibili: ${r.groups.servibili}/${r.groups.total} (infra ${r.groups.infra}).`)
  out.push(`Giri del menu: ${nd(r.menuRounds)}, ipotesi: ${nd(r.guesses)}. Correzioni: ${nd(r.fixRounds)}, tournant: ${nd(r.tournantCalls)}, build in parallelo al massimo: ${nd(r.maxConcurrentBuilds)}. Richieste senza esito: ${r.unhandledRequests}.`)
  out.push(`Minuti: menu ${nd(r.minutes.menu)}, servizio ${nd(r.minutes.servizio)}. Token: menu ${nd(r.tokens.menu)}, servizio ${nd(r.tokens.servizio)}.`)
  for (const n of r.notes) out.push(`Nota: ${n}`)
  out.push(`Skill ${r.skill.commit ? r.skill.commit.slice(0, 7) : 'n/d'}${r.skill.dirty ? ' (modifiche non committate)' : ''}. Storico: ${file}`)
  console.log(out.join('\n'))
}

// ---------- confronto ----------

function compare(o) {
  let task = o.task
  if (!task) {
    if (!o.bench) usage(USAGE)
    const bench = readJson(path.join(path.resolve(o.bench), 'bench.json'), 'bench.json')
    task = bench && bench.task
    if (!task) usage(`bench.json senza task: ${path.join(path.resolve(o.bench), 'bench.json')}`)
  }
  const n = o.n || 5
  const file = storicoFile(o)
  const { records, unreadable } = readStorico(file)
  const warn = unreadable ? [`${unreadable} ${unreadable === 1 ? 'riga illeggibile' : 'righe illeggibili'} in ${file}`] : []
  const recs = records
    .filter((r) => r.task === task)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .slice(-n)
  if (!recs.length) {
    console.log([`nessun record per la task ${task} in ${file}`, ...warn].join('\n'))
    return
  }
  // Un totale con una sola delle due parti sembrerebbe più economico del vero: n/d.
  const total = (x) => (x && x.menu != null && x.servizio != null ? x.menu + x.servizio : null)
  const rows = recs.map((r) => {
    const traps = Array.isArray(r.traps) ? r.traps : []
    const fv = r.flowVersion || {}
    const sk = r.skill || {}
    const minutes = total(r.minutes)
    return [
      String(r.date || '').slice(0, 16).replace('T', ' '),
      `${fv.menu ?? 1}/${fv.servizio ?? 1}`,
      `${sk.commit ? String(sk.commit).slice(0, 7) : 'n/d'}${sk.dirty ? '*' : ''}`,
      `${traps.filter((t) => t.pass).length}/${traps.length}`,
      r.golden ? `${r.golden.passed}/${r.golden.total}` : 'n/d',
      r.groups ? `${r.groups.servibili}/${r.groups.total}` : 'n/d',
      nd(r.fixRounds),
      nd(r.tournantCalls),
      minutes === null ? 'n/d' : r1(minutes),
      nd(total(r.tokens)),
    ]
  })
  const head = ['data', 'flusso', 'skill', 'trappole', 'golden', 'servibili', 'correzioni', 'tournant', 'minuti', 'token']
  const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)))
  const fmt = (r) => r.map((c, i) => String(c).padEnd(w[i])).join('  ').trimEnd()
  console.log([`Task ${task}: ultimi ${recs.length} run (${file})`, fmt(head), w.map((x) => '-'.repeat(x)).join('  '), ...rows.map(fmt), ...warn].join('\n'))
}

try {
  const o = parseArgs(process.argv.slice(2))
  if (o.compare) compare(o)
  else score(o)
} catch (e) {
  console.error(e.message)
  process.exit(e instanceof UsageError ? 2 : 1)
}

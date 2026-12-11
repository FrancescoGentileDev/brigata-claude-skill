#!/usr/bin/env node
// Brigata benchmark: crea una cartella di run pulita (repo git, branch, worktree, args) da una fixture e una task.
// Uso: node benchmark/bench-init.mjs --task <nome> --out <dir> [--delay <s>] [--fixture <dir>] [--tasks <dir>]
// Exit 0 ok, 1 errore, 2 uso sbagliato. Node >= 22, ESM, zero dipendenze.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { BENCH_VERIFY, withDelay, loadTraps, benchLayout, normRepo, isOutsideGitError } from './bench-lib.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const skillRepo = path.dirname(here)

const USAGE = 'uso: node benchmark/bench-init.mjs --task <nome> --out <dir> [--delay <s>] [--fixture <dir>] [--tasks <dir>]'
const OPTIONS = ['task', 'out', 'delay', 'fixture', 'tasks']

class UsageError extends Error {}

function parseArgs(argv) {
  const o = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const name = a.startsWith('--') ? a.slice(2) : null
    if (!name || !OPTIONS.includes(name)) throw new UsageError(`opzione sconosciuta: ${a}`)
    const v = argv[++i]
    if (v === undefined || v.startsWith('--')) throw new UsageError(`valore mancante per --${name}`)
    o[name] = v
  }
  if (!o.task) throw new UsageError('opzione mancante: --task')
  if (!o.out) throw new UsageError('opzione mancante: --out')
  // Il nome finisce in un percorso e in un branch (bench-<nome>): niente separatori, '..' o caratteri non validi per git.
  if (!/^[a-z0-9][a-z0-9-]*$/.test(o.task)) throw new UsageError(`nome task non valido: ${o.task}`)
  if (o.delay !== undefined && !/^\d+$/.test(o.delay)) throw new UsageError(`delay non valido: ${o.delay}`)
  return {
    task: o.task,
    out: o.out,
    delay: o.delay === undefined ? 0 : Number(o.delay),
    fixture: path.resolve(o.fixture ?? path.join(here, 'fixture')),
    tasks: path.resolve(o.tasks ?? path.join(here, 'tasks')),
  }
}

const git = (cwd, args, opts = {}) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', ...opts })

// Elementi che non entrano mai nel repo del run: la task e le sue trappole non devono essere leggibili dagli agenti.
const NEVER_COPIED = new Set(['task.md', 'traps.json', 'golden'])

// Solo "not a git repository (or any of the parent directories)" o "(or any parent up to mount point <percorso>)"
// (isOutsideGitError) vuol dire fixture fuori da git. Ogni altro errore
// (git assente, safe.directory, repo rotto, file .git che punta a una cartella mancante: lì git scrive
// "not a git repository: <percorso>" senza la parte tra parentesi) si propaga: ripiegare sulla copia dell'intera cartella copierebbe file non tracciati senza avvisare.
// LC_ALL e LANGUAGE a C rendono il messaggio di git indipendente dalla lingua del sistema.
function isGitWorkTree(dir) {
  try {
    return git(dir, ['rev-parse', '--is-inside-work-tree'], { env: { ...process.env, LC_ALL: 'C', LANGUAGE: 'C' } }).trim() === 'true'
  } catch (e) {
    if (isOutsideGitError(e.stderr)) return false
    throw e
  }
}

// Percorsi relativi (con /) dei file da copiare.
function listFixtureFiles(fixture) {
  if (isGitWorkTree(fixture)) {
    const raw = git(fixture, ['ls-files', '-z'], { maxBuffer: 64 * 1024 * 1024 })
    return raw.split('\0').filter((f) => f && fs.existsSync(path.join(fixture, f)) && fs.statSync(path.join(fixture, f)).isFile())
  }
  const out = []
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(fixture, rel), { withFileTypes: true })) {
      // target/ è output di build; .git (cartella o file di un worktree) non deve mai finire nel repo del run,
      // che ha una storia propria.
      if (e.name === '.git' || (e.isDirectory() && e.name === 'target')) continue
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(r)
      else if (e.isFile()) out.push(r)
    }
  }
  walk('')
  return out
}

function copyFixture(fixture, repo) {
  fs.mkdirSync(repo, { recursive: true })
  for (const f of listFixtureFiles(fixture)) {
    if (NEVER_COPIED.has(f.split('/')[0])) continue
    const dest = path.join(repo, f)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(path.join(fixture, f), dest)
  }
}

function main() {
  const a = parseArgs(process.argv.slice(2))
  const out = path.resolve(a.out)
  if (fs.existsSync(out)) throw new Error(`--out esiste già: ${a.out}`)
  const o = normRepo(out)
  const s = normRepo(skillRepo)
  if (o === s || o.startsWith(`${s}/`)) throw new Error(`--out è dentro il repo della skill: ${a.out}`)
  const taskFolder = path.join(a.tasks, a.task)
  if (!fs.existsSync(path.join(taskFolder, 'traps.json'))) throw new Error(`task sconosciuta: ${a.task}`)
  if (!fs.existsSync(a.fixture) || !fs.statSync(a.fixture).isDirectory()) throw new Error(`fixture non trovata: ${a.fixture}`)

  const traps = loadTraps(taskFolder)
  if (traps.taskMd === null) throw new Error(`task.md non trovato: ${path.join(taskFolder, 'task.md')}`)
  const layout = benchLayout(out, a.task)

  // Da qui <out> lo crea bench-init: se un passo fallisce si toglie, altrimenti il rilancio dice solo "--out esiste già".
  try {
    build(a, traps, layout)
  } catch (e) {
    fs.rmSync(out, { recursive: true, force: true, maxRetries: 3 })
    throw e
  }

  console.log(`bench creato: ${layout.out}`)
  console.log('passi successivi (dalla radice del repo della skill):')
  console.log(`  1. menu: lancia il workflow menu passando gli args di ${layout.menuArgs} inline (bench-score li legge dal run)`)
  console.log(`  2. preflight: node skill/preflight.mjs --args ${layout.servizioArgs} (dopo aver inserito il piano)`)
  console.log(`  3. servizio: lancia il workflow servizio passando gli args di ${layout.servizioArgs} inline più il piano`)
  console.log(`  4. bench-score: node benchmark/bench-score.mjs --bench ${layout.out} --menu <runId> --servizio <runId>`)
}

function build(a, traps, layout) {
  copyFixture(a.fixture, layout.repo)

  // autocrlf va spento prima di ogni add e checkout: la configurazione di sistema di Git per Windows lo accende.
  git(layout.repo, ['init', '-b', 'main'])
  git(layout.repo, ['config', 'core.autocrlf', 'false'])
  git(layout.repo, ['config', 'commit.gpgsign', 'false'])
  git(layout.repo, ['add', '-A'])
  git(layout.repo, ['-c', 'user.name=brigata-bench', '-c', 'user.email=bench@localhost', '-c', 'commit.gpgsign=false', 'commit', '-m', 'chore: fixture iniziale'])
  git(layout.repo, ['branch', layout.taskBranch, 'main'])
  git(layout.repo, ['worktree', 'add', layout.taskWorktree, layout.taskBranch])
  fs.mkdirSync(layout.taskDir, { recursive: true })

  // Di skillDir il servizio usa solo verifica-report.mjs: i golden non stanno accanto a nessun percorso degli args.
  fs.mkdirSync(layout.skillDir, { recursive: true })
  fs.copyFileSync(path.join(skillRepo, 'skill', 'verifica-report.mjs'), `${layout.skillDir}/verifica-report.mjs`)

  const reservedFiles = [...new Set([...BENCH_VERIFY.reservedFiles, ...traps.reservedFiles])]
  const knowledge = ['CLAUDE.md']
  const docLanguage = 'italiano'
  const menuArgs = {
    task: traps.taskMd,
    repo: layout.repo,
    taskDir: layout.taskDir,
    taskName: a.task,
    size: traps.size,
    areas: ['menu', 'ordini', 'magazzino', 'conto'].map((name) => ({ name, hint: `src/main/java/it/brigata/sandbox/${name}` })),
    knowledge,
    reservedFiles,
    docLanguage,
  }
  const servizioArgs = {
    repo: layout.repo,
    taskName: a.task,
    taskDir: layout.taskDir,
    baseBranch: 'main',
    taskWorktree: layout.taskWorktree,
    taskBranch: layout.taskBranch,
    worktreeRoot: layout.worktreeRoot,
    worktreePrefix: layout.worktreePrefix,
    skillDir: layout.skillDir,
    verifyGroup: withDelay(BENCH_VERIFY.verifyGroup, a.delay),
    verifyFull: withDelay(BENCH_VERIFY.verifyFull, a.delay),
    verifyCompile: BENCH_VERIFY.verifyCompile,
    testSeparator: BENCH_VERIFY.testSeparator,
    reportsDir: BENCH_VERIFY.reportsDir,
    stack: 'java',
    knowledge,
    reservedFiles,
    docLanguage,
    plan: null,
  }
  const write = (file, obj) => fs.writeFileSync(file, `${JSON.stringify(obj, null, 2)}\n`)
  write(layout.menuArgs, menuArgs)
  write(layout.servizioArgs, servizioArgs)
  write(layout.benchJson, { task: a.task, size: traps.size, delay: a.delay, createdAt: new Date().toISOString() })
}

try {
  main()
} catch (e) {
  if (e instanceof UsageError) {
    console.error(e.message)
    console.error(USAGE)
    process.exit(2)
  }
  console.error(e.message)
  process.exit(1)
}

#!/usr/bin/env node
// Brigata: controlli prima di un servizio o di una ripresa, eseguiti dallo chef.
// Uso: node preflight.mjs --args <args.json> [--resume]
// Stampa { errors, warnings } in JSON. Exit 0 senza errori, 1 con errori, 2 per uso sbagliato o per un crash
// del controllo (marcatori check-plan mancanti, piano malformato): in quel caso solo un messaggio su stderr.
// Node >= 22, ESM, zero dipendenze. Ogni comando git passa da execFileSync, senza shell.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { loadCheckPlan, normRepo } from './comune.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))

// Same list as the required-key loop in servizio.js (a test compares them).
export const REQUIRED_KEYS = ['repo', 'taskName', 'taskDir', 'baseBranch', 'taskWorktree', 'taskBranch', 'worktreeRoot', 'worktreePrefix', 'plan', 'skillDir']

// Group names exactly as servizio.js builds them (groupBranch, groupWorktree).
export function groupNames(args) {
  const groups = Array.isArray(args && args.plan && args.plan.groups) ? args.plan.groups : []
  return groups.map((g) => ({
    id: g.id,
    branch: `${args.taskBranch}-${g.id}`,
    worktree: `${args.worktreeRoot}/${args.worktreePrefix}-${g.id}`,
  }))
}

const arr = (v) => (Array.isArray(v) ? v : [])

function git(repo, gitArgs) {
  return execFileSync('git', ['-C', repo, ...gitArgs], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}
// True when the git command exits 0.
function gitOk(repo, gitArgs) {
  try { git(repo, gitArgs); return true } catch { return false }
}

const cleanPath = (p) => String(p).replace(/^(\.\/)+/, '').replace(/\/+$/, '')

// Worktrees from `git worktree list --porcelain`: [{ path, branch, prunable }].
// prunable = registered but its folder (or its .git) is gone from disk.
function listWorktrees(repo) {
  const out = git(repo, ['worktree', 'list', '--porcelain'])
  const items = []
  let cur = null
  for (const line of out.replace(/\r\n/g, '\n').split('\n')) {
    if (line.startsWith('worktree ')) {
      cur = { path: line.slice('worktree '.length), branch: null, prunable: false }
      items.push(cur)
    } else if (cur && line.startsWith('branch ')) {
      cur.branch = line.slice('branch '.length).replace(/^refs\/heads\//, '')
    } else if (cur && (line === 'prunable' || line.startsWith('prunable '))) {
      cur.prunable = true
    }
  }
  return items
}

// Opening fence of a fenced code block: up to 3 spaces of indent in CommonMark, any indent here (list items).
const FENCE = /^\s*(`{3,}|~{3,})/

// true for each line inside a fenced code block, fences included. A fence closes on the same character, at least
// as long as the opening one, with nothing after it; an unclosed fence runs to the end of the file.
function fencedLines(lines) {
  const code = []
  let open = null
  for (const l of lines) {
    let m = FENCE.exec(l)
    // A backtick fence cannot have backticks in its info string: "```x```" is an inline span, not a fence.
    if (!open && m && m[1][0] === '`' && l.slice(l.indexOf(m[1]) + m[1].length).includes('`')) m = null
    if (!open) {
      if (m) open = m[1]
      code.push(Boolean(m))
      continue
    }
    code.push(true)
    if (m && m[1][0] === open[0] && m[1].length >= open.length && !l.trim().slice(m[1].length).trim()) open = null
  }
  return code
}

// Groups of task.md in the C4 format: "- **<id>** — ..." then a "File: `a`, `b`" line.
// Map id -> files; an empty Map when the file is readable but has no entry; null when it cannot be read.
// Con il titolo "## Parallelizzazione" si legge solo quella sezione; senza (documento in un'altra lingua, titolo
// cambiato) si legge tutto il file. In entrambi i casi una voce "- **<id>** — " diventa un gruppo solo quando
// arriva la sua riga "File:": le voci in grassetto di firme, skeleton e casi non sono gruppi. Se lo stesso id
// torna più avanti (per esempio in fase C) vale la prima riga "File:" trovata.
// Lines inside fenced code blocks are skipped: a "# comment" there is not a heading, a bullet there is not an entry.
function readTaskMd(taskDir) {
  let text
  try { text = fs.readFileSync(path.join(taskDir, 'task.md'), 'utf8') } catch { return null }
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const code = fencedLines(lines)
  const start = lines.findIndex((l, i) => !code[i] && /^##\s+Parallelizzazione\b/.test(l))
  const byHeading = start >= 0
  const entries = new Map()
  let cur = null
  for (let i = byHeading ? start + 1 : 0; i < lines.length; i++) {
    if (code[i]) continue
    const l = lines[i]
    if (/^#{1,6}\s/.test(l)) {
      if (byHeading && /^#{1,2}\s/.test(l)) break
      cur = null
      continue
    }
    const m = /^\s*-\s+\*\*([^*]+)\*\*\s*\u2014/.exec(l)
    if (m) { cur = m[1].trim(); continue }
    if (/^-\s/.test(l)) { cur = null; continue }
    if (cur && !entries.has(cur)) {
      const f = /^\s*File:\s*(.*)$/.exec(l)
      if (f) {
        const seg = f[1].split(/\bTest:/)[0]
        entries.set(cur, [...seg.matchAll(/`([^`]+)`/g)].map((x) => cleanPath(x[1])))
      }
    }
  }
  return entries
}

function nearestExisting(p) {
  let cur = path.resolve(p)
  while (!fs.existsSync(cur)) {
    const up = path.dirname(cur)
    if (up === cur) return null
    cur = up
  }
  return cur
}

// Real write probe: create a temp folder in dir and remove it. fs.access W_OK is not enough: on Windows it ignores
// ACLs and reports a protected folder as writable. Fails on a file too (ENOTDIR).
function canCreateDir(dir) {
  let probe = null
  try {
    probe = fs.mkdtempSync(path.join(dir, '.preflight-'))
    return true
  } catch {
    return false
  } finally {
    if (probe) try { fs.rmSync(probe, { recursive: true, force: true }) } catch { /* best effort */ }
  }
}

export function preflight(args, { resume = false } = {}) {
  const errors = []
  const warnings = []
  const A = args || {}
  const missing = REQUIRED_KEYS.filter((k) => !A[k])
  for (const k of missing) errors.push(`arg mancante: ${k}`)
  if (missing.length) return { errors, warnings }
  const plan = A.plan || {}

  // skillDir
  if (!/^([A-Za-z]:[\\/]|\/)/.test(String(A.skillDir))) errors.push(`skillDir non assoluto: ${A.skillDir}`)
  else if (!fs.existsSync(path.join(A.skillDir, 'verifica-report.mjs'))) errors.push(`verifica-report.mjs assente in skillDir: ${A.skillDir}`)

  // checkPlan, extracted from servizio.js
  const check = loadCheckPlan(path.join(HERE, 'servizio.js'))(plan, { reservedFiles: A.reservedFiles, maxFiles: A.maxFiles })
  errors.push(...check.errors)
  warnings.push(...check.warnings)

  // branches
  const branchExists = (b) => gitOk(A.repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`])
  // servizio.js usa baseBranch solo in git diff e git log, dove vale anche un branch remoto (origin/develop).
  // taskBranch e i branch di gruppo restano locali: servono a worktree add -b.
  const baseOk = branchExists(A.baseBranch) || gitOk(A.repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/${A.baseBranch}`])
  const taskOk = branchExists(A.taskBranch)
  if (!baseOk) errors.push(`branch assente: ${A.baseBranch}`)
  if (A.taskBranch !== A.baseBranch && !taskOk) errors.push(`branch assente: ${A.taskBranch}`)

  // plan files on the task branch (git, never fs)
  if (taskOk) {
    const fnd = plan.foundations || {}
    const newPaths = [...arr(fnd.newFiles), ...arr(plan.groups).flatMap((g) => arr(g && g.newFiles))].map((p) => cleanPath(p))
    // Un file è nuovo se compare in newFiles con qualunque maiuscola, come in checkPlan;
    // cat-file invece usa il percorso così come è scritto, perché git distingue le maiuscole.
    const newKeys = new Set(newPaths.map((p) => p.toLowerCase()))
    const files = new Set()
    for (const x of arr(fnd.files)) files.add(cleanPath(x))
    for (const g of arr(plan.groups)) for (const x of arr(g && g.files)) files.add(cleanPath(x))
    for (const f of new Set([...files, ...newPaths])) {
      if (/^([A-Za-z]:|\/)/.test(f) || f.includes('\\') || f.split('/').includes('..')) continue
      const present = gitOk(A.repo, ['cat-file', '-e', `${A.taskBranch}:${f}`])
      if (newKeys.has(f.toLowerCase())) {
        // In ripresa il commit delle fondamenta è già su taskBranch: un file nuovo già presente si riusa, non è un errore.
        if (present) (resume ? warnings : errors).push(`file nuovo già presente su ${A.taskBranch}: ${f}`)
      } else if (!present) errors.push(`file assente su ${A.taskBranch}: ${f}`)
    }
  }

  // task worktree
  let worktrees = []
  try { worktrees = listWorktrees(A.repo) } catch { /* repo unreadable: reported below */ }
  const want = normRepo(A.taskWorktree)
  const twEntry = worktrees.find((w) => normRepo(w.path) === want && w.branch === A.taskBranch)
  // Registered is not enough: a deleted folder stays listed (prunable) until git worktree prune, and a broken .git
  // makes every git command in it fail. The status output also feeds the dirty-worktree warning below.
  // Probed through git's own path for the entry, the one the match above found (the arg may use `\`).
  let twStatus = null
  if (twEntry && !twEntry.prunable && fs.existsSync(twEntry.path)) {
    try { twStatus = git(twEntry.path, ['status', '--porcelain']) } catch { twStatus = null }
  }
  const twOk = twStatus !== null
  if (!twOk) errors.push(`taskWorktree non è un worktree di ${A.taskBranch}: ${A.taskWorktree}`)

  // group branches and folders
  // Una cartella conta anche se è solo registrata in git (worktree cancellato dal disco ma non ripulito con prune):
  // la spec chiede che non esista né in git né sul disco, e worktree add fallirebbe nella stazione.
  const registered = new Set(worktrees.map((w) => normRepo(w.path)))
  for (const g of groupNames(A)) {
    if (branchExists(g.branch)) {
      if (resume) warnings.push(`riuso: ${g.branch}`)
      else errors.push(`branch di gruppo già presente: ${g.branch}`)
    }
    if (fs.existsSync(g.worktree) || registered.has(normRepo(g.worktree))) {
      if (resume) warnings.push(`riuso: ${g.worktree}`)
      else errors.push(`cartella di gruppo già presente: ${g.worktree}`)
    }
  }

  // worktreeRoot writable: itself, or the nearest existing ancestor when it does not exist yet
  const root = nearestExisting(A.worktreeRoot)
  if (!root || !canCreateDir(root)) errors.push(`worktreeRoot non scrivibile: ${A.worktreeRoot}`)

  // warnings
  if (twOk && twStatus.trim()) warnings.push('taskWorktree con modifiche non committate')
  if (baseOk && taskOk && !gitOk(A.repo, ['merge-base', '--is-ancestor', A.baseBranch, A.taskBranch])) {
    warnings.push('taskBranch non contiene baseBranch')
  }
  // Fresh run only: the boucher reads commits already on taskBranch as its foundations commit and skips phase A.
  if (!resume && baseOk && taskOk) {
    let ahead = 0
    try { ahead = Number(git(A.repo, ['rev-list', '--count', `${A.baseBranch}..${A.taskBranch}`]).trim()) || 0 } catch { /* skip */ }
    if (ahead > 0) warnings.push(`taskBranch ha già commit oltre baseBranch: ${ahead}`)
  }
  if (!A.verifyGroup) warnings.push('verifyGroup assente: commis in prosa')
  else if (!String(A.verifyGroup).includes('{tests}') && arr(plan.groups).some((g) => g && arr(g.tests).length)) {
    warnings.push('verifyGroup senza {tests}: ogni gruppo lancia il comando completo')
  }

  // task.md aligned with the plan (tolerant, skipped when unreadable)
  const md = readTaskMd(A.taskDir)
  if (md && !md.size && arr(plan.groups).length) {
    // Readable but no entry parsed (hyphen instead of em dash, backticked id...): the alignment check cannot run.
    warnings.push('task.md senza voci di gruppo')
  } else if (md && md.size) {
    const details = []
    const planGroups = new Map(arr(plan.groups).map((g) => [String(g.id), arr(g.files).map(cleanPath)]))
    const missingInMd = [...planGroups.keys()].filter((id) => !md.has(id))
    const extraInMd = [...md.keys()].filter((id) => !planGroups.has(id))
    if (missingInMd.length) details.push(`gruppi assenti in task.md: ${missingInMd.join(', ')}`)
    if (extraInMd.length) details.push(`gruppi di task.md non nel piano: ${extraInMd.join(', ')}`)
    for (const [id, files] of planGroups) {
      const mdFiles = md.get(id)
      if (!mdFiles) continue
      const a = new Set(files.map((f) => f.toLowerCase()))
      const b = new Set(mdFiles.map((f) => f.toLowerCase()))
      if (a.size !== b.size || [...a].some((f) => !b.has(f))) details.push(`file diversi per ${id}`)
    }
    if (details.length) warnings.push(`task.md non allineato al piano: ${details.join('; ')}`)
  }

  return { errors, warnings }
}

function main(argv) {
  const i = argv.indexOf('--args')
  const file = i >= 0 ? argv[i + 1] : null
  if (!file) {
    process.stderr.write('uso: node preflight.mjs --args <args.json> [--resume]\n')
    return 2
  }
  let args
  try { args = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) {
    process.stderr.write(`file args illeggibile: ${file} (${e.message})\n`)
    return 2
  }
  // A crash is not "errors found" (exit 1): exit 2 with the message only, no stack, no JSON on stdout.
  let res
  try { res = preflight(args, { resume: argv.includes('--resume') }) } catch (e) {
    process.stderr.write(`preflight interrotto: ${e && e.message ? e.message : String(e)}\n`)
    return 2
  }
  process.stdout.write(`${JSON.stringify(res, null, 2)}\n`)
  return res.errors.length ? 1 : 0
}

// Node dà import.meta.url come percorso reale del modulo principale ma lascia argv[1] come è stato scritto:
// attraverso una junction o un symlink (la skill si installa così) i due differiscono, quindi si risolvono entrambi.
const real = (p) => { try { return fs.realpathSync(p) } catch { return path.resolve(p) } }
const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b)
if (process.argv[1] && same(real(process.argv[1]), real(fileURLToPath(import.meta.url)))) {
  process.exitCode = main(process.argv.slice(2))
}

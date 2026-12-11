// Brigata benchmark: shared contracts for bench-init, bench-score and the task tests.
// Node >= 22, ESM, zero dependencies.
import fs from 'node:fs'
import path from 'node:path'
import { normRepo } from '../skill/comune.mjs'

// Re-exported: bench tools compare repo paths with the skill's normalization.
export { normRepo }

export const TRAP_KINDS = ['hidden-tests', 'reserved-file', 'cross-group-dep', 'signature-ripple', 'slow-build']

// Id of the single hidden-tests trap every task has.
export const GOLDEN_TRAP_ID = 'golden'

const SIZES = ['piccola', 'media', 'grande']

// Single source of the benchmark repo commands (C6). The delay goes only through withDelay.
export const BENCH_VERIFY = Object.freeze({
  verifyGroup: 'mvn -q -o test "-Dtest={tests},LentezzaTest"',
  verifyFull: 'mvn -q -o test',
  verifyCompile: 'mvn -q -o test-compile',
  golden: 'mvn -q -o test "-Dtest={tests}"',
  testSeparator: ',',
  reportsDir: 'target/surefire-reports',
  reservedFiles: Object.freeze(['pom.xml', 'src/test/java/it/brigata/sandbox/Fixture.java']),
})

// True when git's stderr (LC_ALL=C) says the folder is outside any repo. Git has two forms:
// "not a git repository (or any of the parent directories)" and, when discovery stops at a filesystem boundary,
// "not a git repository (or any parent up to mount point <path>)". "not a git repository: <path>" (a .git file
// pointing to a missing folder) and every other error are not "outside git".
export function isOutsideGitError(stderr) {
  return /not a git repository \(or any (of the parent directories|parent up to mount point)/.test(String(stderr ?? ''))
}

// Quoted: PowerShell splits an unquoted -Dbrigata.delay=2 into two arguments.
export function withDelay(cmd, delay) {
  const n = Number(delay)
  if (!delay || !(n > 0)) return cmd
  return `${cmd} "-Dbrigata.delay=${delay}"`
}

const TEST_RE = /^[A-Z][A-Za-z0-9_]*#[a-z][A-Za-z0-9_]*$/

// Relative to the benchmark repo root, with / and no .. segment.
function validPath(p) {
  if (typeof p !== 'string' || p === '') return false
  if (/^\//.test(p) || /^[A-Za-z]:/.test(p) || p.includes('\\')) return false
  return !p.split('/').includes('..')
}

const present = (v) => v !== undefined && v !== null && v !== ''

// Every <name>.java under dir, any depth.
function findJava(dir, name) {
  const out = []
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return out
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...findJava(p, name))
    else if (e.isFile() && e.name === `${name}.java`) out.push(p)
  }
  return out
}

// Errors of a parsed traps.json; [] when valid. With taskDir also checks golden/.
export function validateTraps(obj, taskDir) {
  const errors = []
  const o = obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {}
  if (!present(o.task)) errors.push('campo mancante: task')
  if (!present(o.size)) errors.push('campo mancante: size')
  else if (!SIZES.includes(o.size)) errors.push(`taglia non valida: ${o.size}`)
  const reserved = Array.isArray(o.reservedFiles) ? o.reservedFiles : null
  if (!reserved) errors.push('campo mancante: reservedFiles')
  else for (const f of reserved) if (!validPath(f)) errors.push(`percorso non valido: ${f}`)
  const traps = Array.isArray(o.traps) ? o.traps : null
  if (!traps) {
    errors.push('campo mancante: traps')
    return errors
  }
  const seen = new Set()
  const golden = []
  traps.forEach((t0, i) => {
    const t = t0 && typeof t0 === 'object' ? t0 : {}
    // A trap without id is named by its 1-based position.
    const id = present(t.id) ? t.id : `#${i + 1}`
    if (!present(t.id)) errors.push(`campo mancante: id (${id})`)
    else if (seen.has(t.id)) errors.push(`id duplicato: ${t.id}`)
    else seen.add(t.id)
    if (!present(t.description)) errors.push(`campo mancante: description (${id})`)
    if (!present(t.kind)) {
      errors.push(`campo mancante: kind (${id})`)
      return
    }
    if (!TRAP_KINDS.includes(t.kind)) {
      errors.push(`kind sconosciuto: ${t.kind} (${id})`)
      return
    }
    const checkFile = (f) => {
      if (!present(f)) {
        errors.push(`campo mancante: file (${id})`)
        return false
      }
      if (!validPath(f)) {
        errors.push(`percorso non valido: ${f}`)
        return false
      }
      return true
    }
    switch (t.kind) {
      case 'hidden-tests': {
        golden.push(t)
        if (!Array.isArray(t.tests) || t.tests.length === 0) {
          errors.push(`campo mancante: tests (${id})`)
          break
        }
        for (const s of t.tests) if (typeof s !== 'string' || !TEST_RE.test(s)) errors.push(`test non valido: ${s} (${id})`)
        break
      }
      case 'reserved-file':
        if (checkFile(t.file) && reserved && !reserved.includes(t.file)) errors.push(`file non riservato: ${t.file} (${id})`)
        break
      case 'cross-group-dep':
      case 'slow-build':
        checkFile(t.file)
        break
      case 'signature-ripple':
        if (!Array.isArray(t.files) || t.files.length === 0) errors.push(`campo mancante: files (${id})`)
        else for (const f of t.files) if (!validPath(f)) errors.push(`percorso non valido: ${f}`)
        break
    }
  })
  if (golden.length !== 1 || golden[0].id !== GOLDEN_TRAP_ID) errors.push('trappola golden mancante o duplicata')
  if (taskDir) {
    const gdir = path.join(taskDir, 'golden')
    for (const t of golden) {
      if (!Array.isArray(t.tests)) continue
      const id = present(t.id) ? t.id : `#${traps.indexOf(t) + 1}`
      const files = new Map()
      for (const s of t.tests) {
        if (typeof s !== 'string' || !TEST_RE.test(s)) continue
        const [cls, method] = s.split('#')
        if (!files.has(cls)) {
          const found = findJava(gdir, cls)
          files.set(cls, found.length ? found.map((f) => fs.readFileSync(f, 'utf8')) : null)
          if (!found.length) errors.push(`golden mancante: ${cls} (${id})`)
        }
        const texts = files.get(cls)
        if (texts && !texts.some((x) => x.includes(`void ${method}(`))) errors.push(`metodo golden mancante: ${cls}#${method} (${id})`)
      }
    }
  }
  return errors
}

const slash = (p) => path.resolve(p).replace(/\\/g, '/')

// Validated traps of a task folder, golden included.
export function loadTraps(taskDir) {
  const file = path.join(taskDir, 'traps.json')
  if (!fs.existsSync(file)) throw new Error(`traps.json non trovato: ${file}`)
  let obj
  try {
    obj = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    throw new Error(`traps.json non valido (${taskDir}): ${e.message}`)
  }
  const errors = validateTraps(obj, taskDir)
  if (errors.length) throw new Error(`traps.json non valido (${taskDir}): ${errors.join('; ')}`)
  const md = path.join(taskDir, 'task.md')
  const golden = obj.traps.find((t) => t.id === GOLDEN_TRAP_ID)
  const goldenClasses = [...new Set(golden.tests.map((s) => s.split('#')[0]))]
  return {
    task: obj.task,
    size: obj.size,
    reservedFiles: obj.reservedFiles,
    traps: obj.traps,
    // Text of task.md (the /brigata task text), null when absent.
    taskMd: fs.existsSync(md) ? fs.readFileSync(md, 'utf8') : null,
    goldenDir: slash(path.join(taskDir, 'golden')),
    goldenClasses,
  }
}

// Paths of a benchmark folder (C10): absolute, / separators.
export function benchLayout(out, task) {
  const o = slash(out).replace(/\/+$/, '')
  const name = `bench-${task}`
  return {
    out: o,
    repo: `${o}/repo`,
    worktreeRoot: `${o}/worktrees`,
    worktreePrefix: name,
    taskBranch: name,
    taskWorktree: `${o}/worktrees/${name}`,
    taskDir: `${o}/run`,
    skillDir: `${o}/tools`,
    menuArgs: `${o}/menu-args.json`,
    servizioArgs: `${o}/servizio-args.json`,
    benchJson: `${o}/bench.json`,
    goldenWorktree: `${o}/golden-wt`,
  }
}

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { REQUIRED_KEYS, groupNames, preflight } from '../preflight.mjs'
import { loadCheckPlan } from '../comune.mjs'
import { runWorkflow, ROOT } from './_harness.mjs'

const PREFLIGHT = path.join(ROOT, 'preflight.mjs')
const g = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const fwd = (p) => p.replace(/\\/g, '/')

// Temp git repo: branch main (= baseBranch), task branch `feat` in its own worktree, a skill dir, a worktree root.
function mkEnv() {
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'preflight-'))
  const repo = fwd(path.join(tmp, 'repo'))
  fs.mkdirSync(repo)
  g(repo, 'init', '-q', '-b', 'main')
  g(repo, 'config', 'user.email', 't@t.t')
  g(repo, 'config', 'user.name', 't')
  g(repo, 'config', 'commit.gpgsign', 'false')
  fs.mkdirSync(path.join(repo, 'src'))
  for (const f of ['src/A.js', 'src/B.js', 'src/C.js']) fs.writeFileSync(path.join(repo, f), 'x\n')
  g(repo, 'add', '-A')
  g(repo, 'commit', '-q', '-m', 'init')
  const taskWorktree = fwd(path.join(tmp, 'tw'))
  g(repo, 'worktree', 'add', '-q', taskWorktree, '-b', 'feat')
  const skillDir = fwd(path.join(tmp, 'skill'))
  fs.mkdirSync(skillDir)
  fs.writeFileSync(path.join(skillDir, 'verifica-report.mjs'), '')
  const worktreeRoot = fwd(path.join(tmp, 'wt'))
  fs.mkdirSync(worktreeRoot)
  const taskDir = fwd(path.join(tmp, 'run'))
  fs.mkdirSync(taskDir)
  const args = {
    repo, taskName: 't', taskDir, baseBranch: 'main', taskWorktree, taskBranch: 'feat',
    worktreeRoot, worktreePrefix: 'P', skillDir,
    verifyGroup: 'T {tests}', verifyFull: 'T', verifyCompile: 'C',
    plan: {
      foundations: { files: [], description: 'd' },
      groups: [
        { id: 'g1', title: 'G1', files: ['src/A.js'], tests: [], station: 'partie', rationale: 'r' },
        { id: 'g2', title: 'G2', files: ['src/B.js'], tests: [], station: 'partie', rationale: 'r' },
      ],
    },
  }
  return { tmp, args, done: () => { try { g(repo, 'worktree', 'prune') } catch {} fs.rmSync(tmp, { recursive: true, force: true }) } }
}
const withEnv = (fn) => async (t) => { const env = mkEnv(); try { await fn(env, t) } finally { env.done() } }

test('ambiente valido: nessun errore', withEnv(({ args }) => {
  const r = preflight(args)
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.warnings, [])
}))

test('REQUIRED_KEYS uguale al letterale di servizio.js', () => {
  const src = fs.readFileSync(path.join(ROOT, 'servizio.js'), 'utf8')
  const m = /for \(const k of (\[[^\]]*\])\) \{/.exec(src)
  assert.ok(m)
  assert.deepEqual(new Function(`return ${m[1]}`)(), REQUIRED_KEYS)
})

test('chiave mancante: errore e exit 1 dalla CLI', withEnv(({ args, tmp }) => {
  delete args.taskBranch
  assert.deepEqual(preflight(args).errors, ['arg mancante: taskBranch'])
  const f = path.join(tmp, 'args.json')
  fs.writeFileSync(f, JSON.stringify(args))
  const r = spawnSync(process.execPath, [PREFLIGHT, '--args', f], { encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.deepEqual(JSON.parse(r.stdout).errors, ['arg mancante: taskBranch'])
}))

test('CLI: exit 0 senza errori, exit 2 senza --args o con file illeggibile', withEnv(({ args, tmp }) => {
  const f = path.join(tmp, 'args.json')
  fs.writeFileSync(f, JSON.stringify(args))
  const ok = spawnSync(process.execPath, [PREFLIGHT, '--args', f], { encoding: 'utf8' })
  assert.equal(ok.status, 0)
  assert.deepEqual(JSON.parse(ok.stdout), { errors: [], warnings: [] })
  assert.equal(spawnSync(process.execPath, [PREFLIGHT], { encoding: 'utf8' }).status, 2)
  assert.equal(spawnSync(process.execPath, [PREFLIGHT, '--args', path.join(tmp, 'non-esiste.json')], { encoding: 'utf8' }).status, 2)
}))

test('CLI: un crash dentro preflight dà exit 2 e un messaggio su stderr, senza stack e senza JSON', withEnv(({ args, tmp }) => {
  const f = path.join(tmp, 'args.json')
  const noStack = (s) => !/\n\s+at /.test(s)
  // Malformed plan: a null group.
  fs.writeFileSync(f, JSON.stringify({ ...args, plan: { ...args.plan, groups: [...args.plan.groups, null] } }))
  const bad = spawnSync(process.execPath, [PREFLIGHT, '--args', f], { encoding: 'utf8' })
  assert.equal(bad.status, 2, bad.stderr)
  assert.equal(bad.stdout, '')
  assert.match(bad.stderr, /^preflight interrotto: /)
  assert.ok(noStack(bad.stderr), bad.stderr)
  // check-plan markers missing: a copy of the tool next to a servizio.js without them.
  const copy = path.join(tmp, 'skill-copia')
  fs.mkdirSync(copy)
  for (const n of ['preflight.mjs', 'comune.mjs']) fs.copyFileSync(path.join(ROOT, n), path.join(copy, n))
  fs.writeFileSync(path.join(copy, 'servizio.js'), '// nessun marcatore\n')
  fs.writeFileSync(f, JSON.stringify(args))
  const nomark = spawnSync(process.execPath, [path.join(copy, 'preflight.mjs'), '--args', f], { encoding: 'utf8' })
  assert.equal(nomark.status, 2, nomark.stderr)
  assert.equal(nomark.stdout, '')
  assert.equal(nomark.stderr, 'preflight interrotto: marcatori check-plan mancanti\n')
}))

test('CLI lanciata attraverso una junction o un symlink: main parte', withEnv(({ args, tmp }) => {
  const link = path.join(tmp, 'skill-link')
  fs.symlinkSync(ROOT, link, 'junction')
  const f = path.join(tmp, 'args.json')
  fs.writeFileSync(f, JSON.stringify(args))
  const ok = spawnSync(process.execPath, [path.join(link, 'preflight.mjs'), '--args', f], { encoding: 'utf8' })
  assert.equal(ok.status, 0, ok.stderr)
  assert.deepEqual(JSON.parse(ok.stdout), { errors: [], warnings: [] })
  delete args.repo
  fs.writeFileSync(f, JSON.stringify(args))
  const ko = spawnSync(process.execPath, [path.join(link, 'preflight.mjs'), '--args', f], { encoding: 'utf8' })
  assert.equal(ko.status, 1)
  assert.deepEqual(JSON.parse(ko.stdout).errors, ['arg mancante: repo'])
}))

test('skillDir relativo e verifica-report.mjs assente', withEnv(({ args }) => {
  assert.ok(preflight({ ...args, skillDir: 'skill' }).errors.includes('skillDir non assoluto: skill'))
  const empty = fwd(path.join(args.worktreeRoot, 'vuota'))
  fs.mkdirSync(empty)
  assert.ok(preflight({ ...args, skillDir: empty }).errors.includes(`verifica-report.mjs assente in skillDir: ${empty}`))
}))

test('file in due gruppi: errore di checkPlan', withEnv(({ args }) => {
  args.plan.groups[1].files = ['src/A.js']
  assert.ok(preflight(args).errors.includes('file in più gruppi: src/A.js (g1, g2)'))
}))

test('reservedFiles degli args arrivano a checkPlan', withEnv(({ args }) => {
  args.reservedFiles = ['src/B.js']
  assert.ok(preflight(args).errors.some((e) => e.startsWith('file riservato: src/B.js')))
}))

test('maxFiles degli args arriva a checkPlan e i suoi warning escono da preflight', withEnv(({ args }) => {
  args.plan.groups[0].files = ['src/A.js', 'src/C.js']
  assert.deepEqual(preflight(args).warnings, [])
  args.maxFiles = { default: 1 }
  const r = preflight(args)
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.warnings, ['gruppo g1 oltre il limite: 2 file, massimo 1 (partie)'])
}))

test('file del piano assente sul taskBranch, anche se esiste sul disco', withEnv(({ args }) => {
  args.plan.groups[0].files = ['src/Manca.js']
  fs.writeFileSync(path.join(args.repo, 'src', 'Manca.js'), 'x')
  assert.ok(preflight(args).errors.includes('file assente su feat: src/Manca.js'))
}))

test('file con maiuscole diverse non conta come presente', withEnv(({ args }) => {
  args.plan.groups[0].files = ['src/a.js']
  assert.ok(preflight(args).errors.includes('file assente su feat: src/a.js'))
}))

test('newFiles: assente va bene, già presente è errore', withEnv(({ args }) => {
  args.plan.groups[0].files = ['src/A.js', 'src/Nuovo.js']
  args.plan.groups[0].newFiles = ['src/Nuovo.js']
  assert.deepEqual(preflight(args).errors, [])
  args.plan.groups[1].newFiles = ['src/B.js']
  assert.ok(preflight(args).errors.includes('file nuovo già presente su feat: src/B.js'))
}))

test('newFiles con maiuscole diverse dai file del piano: stesso file, come in checkPlan', withEnv(({ args }) => {
  args.plan.groups[0].files = ['src/A.js', 'src/Nuovo.js']
  args.plan.groups[0].newFiles = ['src/nuovo.js']
  assert.deepEqual(loadCheckPlan(path.join(ROOT, 'servizio.js'))(args.plan, {}).errors, [])
  assert.deepEqual(preflight(args).errors, [])
}))

test('newFiles già presente su taskBranch con --resume: warning, non errore', withEnv(({ args }) => {
  args.plan.foundations.files = ['src/C.js']
  args.plan.foundations.newFiles = ['src/C.js']
  assert.ok(preflight(args).errors.includes('file nuovo già presente su feat: src/C.js'))
  const r = preflight(args, { resume: true })
  assert.deepEqual(r.errors, [])
  assert.ok(r.warnings.includes('file nuovo già presente su feat: src/C.js'))
}))

test('branch assente: base e task', withEnv(({ args }) => {
  assert.ok(preflight({ ...args, baseBranch: 'nope' }).errors.includes('branch assente: nope'))
  const r = preflight({ ...args, taskBranch: 'nope2' })
  assert.ok(r.errors.includes('branch assente: nope2'))
  assert.ok(r.errors.includes(`taskWorktree non è un worktree di nope2: ${args.taskWorktree}`))
}))

test('baseBranch remoto (origin/main): nessun errore; il taskBranch resta solo locale', withEnv(({ args }) => {
  g(args.repo, 'update-ref', 'refs/remotes/origin/main', 'main')
  const r = preflight({ ...args, baseBranch: 'origin/main' })
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.warnings, [])
  assert.ok(preflight({ ...args, baseBranch: 'origin/nope' }).errors.includes('branch assente: origin/nope'))
  assert.ok(preflight({ ...args, taskBranch: 'origin/main' }).errors.includes('branch assente: origin/main'))
}))

test('taskWorktree su un altro branch o su un altro percorso', withEnv(({ args }) => {
  const other = fwd(path.join(args.worktreeRoot, 'altro'))
  g(args.repo, 'worktree', 'add', '-q', other, '-b', 'altro')
  const e = preflight({ ...args, taskWorktree: other }).errors
  assert.ok(e.includes(`taskWorktree non è un worktree di feat: ${other}`))
  const nope = fwd(path.join(args.worktreeRoot, 'nessuno'))
  assert.ok(preflight({ ...args, taskWorktree: nope }).errors.includes(`taskWorktree non è un worktree di feat: ${nope}`))
}))

test('taskWorktree registrato ma cancellato dal disco (prunable): errore', withEnv(({ args }) => {
  fs.rmSync(args.taskWorktree, { recursive: true, force: true })
  const err = `taskWorktree non è un worktree di feat: ${args.taskWorktree}`
  assert.deepEqual(preflight(args).errors.filter((e) => e === err), [err])
}))

test('taskWorktree registrato e presente ma git status fallisce: errore', withEnv(({ args }) => {
  // A .git file pointing nowhere: the entry is not prunable (its .git exists), but git cannot read the worktree.
  // Removed first: git marks it hidden on Windows, and a hidden file cannot be overwritten in place.
  const dotGit = path.join(args.taskWorktree, '.git')
  fs.rmSync(dotGit)
  fs.writeFileSync(dotGit, `gitdir: ${fwd(path.join(args.worktreeRoot, 'nessun-gitdir'))}\n`)
  const listed = g(args.repo, 'worktree', 'list', '--porcelain')
  assert.ok(!/^prunable/m.test(listed), listed)
  const err = `taskWorktree non è un worktree di feat: ${args.taskWorktree}`
  const r = preflight(args)
  assert.deepEqual(r.errors.filter((e) => e === err), [err])
  assert.ok(!r.warnings.includes('taskWorktree con modifiche non committate'))
}))

test('taskWorktree scritto con backslash: stesso worktree', withEnv(({ args }) => {
  const alt = args.taskWorktree.replace(/\//g, '\\')
  assert.ok(!preflight({ ...args, taskWorktree: alt }).errors.some((e) => e.startsWith('taskWorktree')))
}))

test('branch di gruppo esistente: errore; con --resume warning riuso', withEnv(({ args }) => {
  g(args.repo, 'branch', 'feat-g1')
  assert.deepEqual(preflight(args).errors, ['branch di gruppo già presente: feat-g1'])
  const r = preflight(args, { resume: true })
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.warnings, ['riuso: feat-g1'])
}))

test('cartella di gruppo esistente: errore; con --resume warning riuso', withEnv(({ args }) => {
  const dir = `${args.worktreeRoot}/P-g2`
  fs.mkdirSync(dir)
  assert.deepEqual(preflight(args).errors, [`cartella di gruppo già presente: ${dir}`])
  const r = preflight(args, { resume: true })
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.warnings, [`riuso: ${dir}`])
}))

test('cartella di gruppo registrata in git ma cancellata dal disco: errore; con --resume warning riuso', withEnv(({ args }) => {
  const dir = `${args.worktreeRoot}/P-g1`
  g(args.repo, 'worktree', 'add', '-q', dir, '-b', 'altro')
  fs.rmSync(dir, { recursive: true, force: true })
  assert.ok(!fs.existsSync(dir))
  assert.deepEqual(preflight(args).errors, [`cartella di gruppo già presente: ${dir}`])
  const r = preflight(args, { resume: true })
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.warnings, [`riuso: ${dir}`])
}))

test('worktreeRoot non scrivibile: è un file', withEnv(({ args }) => {
  const f = fwd(path.join(args.worktreeRoot, 'file.txt'))
  fs.writeFileSync(f, 'x')
  assert.ok(preflight({ ...args, worktreeRoot: f }).errors.includes(`worktreeRoot non scrivibile: ${f}`))
}))

test('worktreeRoot inesistente ma creabile: nessun errore', withEnv(({ args }) => {
  assert.deepEqual(preflight({ ...args, worktreeRoot: `${args.worktreeRoot}/nuova/sotto` }).errors, [])
  assert.ok(!fs.existsSync(`${args.worktreeRoot}/nuova`), 'la prova di scrittura non crea la cartella')
  assert.deepEqual(fs.readdirSync(args.worktreeRoot), [], 'la prova di scrittura non lascia nulla')
}))

const NO_CHMOD = process.platform === 'win32' || (process.getuid && process.getuid() === 0)
test('worktreeRoot senza permesso di scrittura (chmod 0o555): errore', { skip: NO_CHMOD && 'solo POSIX, non root' }, withEnv(({ args }) => {
  fs.chmodSync(args.worktreeRoot, 0o555)
  try {
    assert.ok(preflight(args).errors.includes(`worktreeRoot non scrivibile: ${args.worktreeRoot}`))
    const sotto = `${args.worktreeRoot}/nuova`
    assert.ok(preflight({ ...args, worktreeRoot: sotto }).errors.includes(`worktreeRoot non scrivibile: ${sotto}`))
  } finally { fs.chmodSync(args.worktreeRoot, 0o755) }
}))

// On Windows fs.access W_OK ignores ACLs: only a real write shows that the folder refuses new subfolders.
test('worktreeRoot con una ACL che nega nuove cartelle (win32): errore', { skip: process.platform !== 'win32' && 'solo win32' }, withEnv(({ args }, t) => {
  const icacls = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'icacls.exe')
  const dir = path.resolve(args.worktreeRoot)
  try { execFileSync(icacls, [dir, '/deny', '*S-1-1-0:(AD,WD)'], { stdio: 'ignore' }) } catch { t.skip('icacls non disponibile'); return }
  try {
    assert.ok(preflight(args).errors.includes(`worktreeRoot non scrivibile: ${args.worktreeRoot}`))
  } finally { execFileSync(icacls, [dir, '/remove:d', '*S-1-1-0'], { stdio: 'ignore' }) }
}))

test('worktree sporco: warning', withEnv(({ args }) => {
  fs.writeFileSync(path.join(args.taskWorktree, 'sporco.txt'), 'x')
  assert.ok(preflight(args).warnings.includes('taskWorktree con modifiche non committate'))
}))

test('taskBranch che non contiene baseBranch: warning', withEnv(({ args }) => {
  g(args.repo, 'checkout', '-q', 'main')
  fs.writeFileSync(path.join(args.repo, 'nuovo.txt'), 'x')
  g(args.repo, 'add', '-A')
  g(args.repo, 'commit', '-q', '-m', 'avanti')
  assert.ok(preflight(args).warnings.includes('taskBranch non contiene baseBranch'))
}))

test('taskBranch con commit oltre baseBranch: warning con il numero, non con --resume', withEnv(({ args }) => {
  for (const n of ['uno.txt', 'due.txt']) {
    fs.writeFileSync(path.join(args.taskWorktree, n), 'x')
    g(args.taskWorktree, 'add', '-A')
    g(args.taskWorktree, 'commit', '-q', '-m', n)
  }
  assert.deepEqual(preflight(args).warnings, ['taskBranch ha già commit oltre baseBranch: 2'])
  assert.deepEqual(preflight(args, { resume: true }).warnings, [])
}))

test('verifyGroup assente o senza {tests}', withEnv(({ args }) => {
  const noGroup = { ...args }
  delete noGroup.verifyGroup
  assert.ok(preflight(noGroup).warnings.includes('verifyGroup assente: commis in prosa'))
  const plain = { ...args, verifyGroup: 'T' }
  assert.ok(!preflight(plain).warnings.some((w) => w.startsWith('verifyGroup senza')), 'nessun test nel piano')
  args.plan.groups[0].tests = ['ATest']
  assert.ok(preflight({ ...args, verifyGroup: 'T' }).warnings.includes('verifyGroup senza {tests}: ogni gruppo lancia il comando completo'))
}))

const TASK_MD = (entries) => `# t\n\n## Parallelizzazione\n\n### Fase A\n\nFile: \`src/Z.js\`.\n\n### Fase B\n\n${entries}\n\n## Altro\n`
const ENTRY = (id, files) => `- **${id}** — titolo\n  File: ${files.map((f) => `\`${f}\``).join(', ')}. Test: \`x\`.\n`

test('task.md allineato: nessun warning', withEnv(({ args }) => {
  fs.writeFileSync(path.join(args.taskDir, 'task.md'), TASK_MD(ENTRY('g1', ['src/A.js']) + ENTRY('g2', ['src/B.js'])))
  assert.deepEqual(preflight(args).warnings, [])
}))

test('task.md con un gruppo in meno: warning', withEnv(({ args }) => {
  fs.writeFileSync(path.join(args.taskDir, 'task.md'), TASK_MD(ENTRY('g1', ['src/A.js'])))
  const w = preflight(args).warnings
  assert.ok(w.includes('task.md non allineato al piano: gruppi assenti in task.md: g2'), w.join('|'))
}))

test('task.md con file diversi e gruppo in più: warning', withEnv(({ args }) => {
  fs.writeFileSync(path.join(args.taskDir, 'task.md'), TASK_MD(ENTRY('g1', ['src/X.js']) + ENTRY('g2', ['src/B.js']) + ENTRY('g3', ['src/C.js'])))
  const w = preflight(args).warnings.find((x) => x.startsWith('task.md non allineato'))
  assert.ok(w.includes('gruppi di task.md non nel piano: g3'))
  assert.ok(w.includes('file diversi per g1'))
}))

// C4 section as the menu scribe writes it: a bold bullet without em dash before the phase A "File:" line, bold
// signature and skeleton bullets under phase A, bold cases under a group entry, the same id again in phase C.
// Only "- **<id>** — " entries with their "File:" line are groups.
const TASK_MD_RICCO = (g1Files) => '# t\n\n## Parallelizzazione\n\n### Fase A\n\n- **Fondamenta**: contratti condivisi.\n\n'
  + 'File: `src/Z.js`.\n\n- **src/Z.js** → g1\n- **Firma** — `fai(x)`\n\n### Fase B\n\n'
  + `- **g1** — titolo. Stazione: partie.\n  File: ${g1Files.map((f) => `\`${f}\``).join(', ')}. Test: \`x\`.\n`
  + '  - **Caso** — chiave mancante: errore\n  - **Altro caso**: senza trattino\n'
  + '- **g2** — titolo\n  File: `src/B.js`. Test: `x`.\n\n### Fase C\n\n- **g1** — si fonde per primo.\n\n## Altro\n'

test('task.md con voci in grassetto che non sono gruppi e un id ripetuto: contano solo le voci C4', withEnv(({ args }) => {
  fs.writeFileSync(path.join(args.taskDir, 'task.md'), TASK_MD_RICCO(['src/A.js']))
  assert.deepEqual(preflight(args).warnings, [])
  fs.writeFileSync(path.join(args.taskDir, 'task.md'), TASK_MD_RICCO(['src/X.js']))
  assert.deepEqual(preflight(args).warnings, ['task.md non allineato al piano: file diversi per g1'])
}))

test('cartelle nel piano: la barra finale si toglie, per git e per task.md', withEnv(({ args }) => {
  args.plan.groups[1].files = ['src/B.js', 'docs/']
  assert.ok(preflight(args).errors.includes('file assente su feat: docs'))
  args.plan.groups[0].files = ['src/']
  args.plan.groups[1].files = ['src/B.js']
  fs.writeFileSync(path.join(args.taskDir, 'task.md'), TASK_MD(ENTRY('g1', ['src']) + ENTRY('g2', ['src/B.js'])))
  const r = preflight(args)
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.warnings, [])
}))

const TASK_MD_EN = (entries) => `# t\n\n## Parallelization\n\n### Phase A\n\n- **base** note\n\n### Phase B\n\n${entries}\n\n## Other\n\n- **Decision** — no file line\n`

test('task.md con il titolo in un\'altra lingua: le voci C4 si leggono lo stesso', withEnv(({ args }) => {
  fs.writeFileSync(path.join(args.taskDir, 'task.md'), TASK_MD_EN(ENTRY('g1', ['src/A.js']) + ENTRY('g2', ['src/B.js'])))
  assert.deepEqual(preflight(args).warnings, [])
  fs.writeFileSync(path.join(args.taskDir, 'task.md'), TASK_MD_EN(ENTRY('g1', ['src/A.js'])))
  const w = preflight(args).warnings
  assert.ok(w.includes('task.md non allineato al piano: gruppi assenti in task.md: g2'), w.join('|'))
}))

test('task.md illeggibile: nessun warning; leggibile ma senza voci di gruppo: warning', withEnv(({ args }) => {
  assert.deepEqual(preflight(args).warnings, [])
  const md = path.join(args.taskDir, 'task.md')
  fs.writeFileSync(md, '# solo titolo\n')
  assert.deepEqual(preflight(args).warnings, ['task.md senza voci di gruppo'])
  // Entries with a hyphen instead of the em dash are not C4 entries.
  fs.writeFileSync(md, TASK_MD('- **g1** - titolo\n  File: `src/A.js`.\n- **g2** - titolo\n  File: `src/B.js`.\n'))
  assert.deepEqual(preflight(args).warnings, ['task.md senza voci di gruppo'])
  // A plan with no groups expects no entries.
  args.plan.groups = []
  assert.ok(!preflight(args).warnings.includes('task.md senza voci di gruppo'))
}))

test('task.md: i blocchi di codice recintati non chiudono la sezione e non danno voci', withEnv(({ args }) => {
  const md = path.join(args.taskDir, 'task.md')
  const g1 = ENTRY('g1', ['src/A.js'])
  const g2 = ENTRY('g2', ['src/B.js'])
  // A "# comment" in a fence between two entries.
  fs.writeFileSync(md, TASK_MD(`${g1}\n\`\`\`sh\n# commento\n\`\`\`\n\n${g2}`))
  assert.deepEqual(preflight(args).warnings, [])
  // A fake entry in an indented ~~~ fence under a group (the fence holds a ``` line that does not close it).
  fs.writeFileSync(md, TASK_MD(`${g1}  ~~~\n  \`\`\`\n  - **g9** — finto\n    File: \`src/C.js\`.\n  ~~~\n${g2}`))
  assert.deepEqual(preflight(args).warnings, [])
  // "```x```" at line start is an inline span, not a fence: the entries after it still count.
  fs.writeFileSync(md, TASK_MD(`${g1}\n\`\`\`x\`\`\` testo\n\n${g2}`))
  assert.deepEqual(preflight(args).warnings, [])
  // A fenced "## Parallelizzazione" before the real section is not the section.
  fs.writeFileSync(md, `# t\n\n\`\`\`md\n## Parallelizzazione\n- **g9** — finto\n  File: \`src/C.js\`.\n\`\`\`\n\n${TASK_MD(g1 + g2).slice(4)}`)
  assert.deepEqual(preflight(args).warnings, [])
}))

test('naming: gruppi uguali a quelli di servizio.js nell\'harness', async () => {
  const args = {
    repo: 'REPO', taskName: 'task', taskDir: 'DIR', baseBranch: 'main',
    taskWorktree: 'TW', taskBranch: 'feat-task', worktreeRoot: 'C:/WR', worktreePrefix: 'BE-task',
    skillDir: '/SKILL', stack: 'java',
    plan: {
      groups: [
        { id: 'alfa', title: 'A', files: ['src/Alfa.java'], tests: [], complexity: 'standard', station: 'partie', rationale: 'r' },
        { id: 'beta', title: 'B', files: ['src/Beta.java'], tests: [], complexity: 'standard', station: 'partie', rationale: 'r' },
      ],
      integration: { description: 'phase C' },
    },
  }
  const check = loadCheckPlan(path.join(ROOT, 'servizio.js'))(args.plan, {})
  assert.deepEqual(check.errors, [])
  const { calls } = await runWorkflow('servizio.js', args, () => null)
  const names = groupNames(args)
  assert.equal(names.length, 2)
  for (const n of names) {
    const first = calls.find((c) => c.label === `partie:${n.id}`)
    assert.ok(first, `stazione ${n.id} lanciata`)
    const m = /worktree add "([^"]+)" -b (\S+)/.exec(first.prompt)
    assert.ok(m, 'riga worktree add nel prompt')
    assert.equal(m[1], n.worktree)
    assert.equal(m[2], n.branch)
  }
})

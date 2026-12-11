import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { BENCH_VERIFY, withDelay } from '../bench-lib.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const script = path.join(here, '..', 'bench-init.mjs')
const skillRepo = path.resolve(here, '..', '..')
const slash = (p) => path.resolve(p).replace(/\\/g, '/')

const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `brigata-bench-init-${n}-`))
const put = (root, rel, text) => {
  const f = path.join(root, rel)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, text)
}
const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

// Fixture come repo git: file tracciati, uno non tracciato, target/ non tracciato, uno tracciato ma cancellato.
function makeFixture() {
  const dir = tmp('fixture')
  git(dir, ['init', '-b', 'main'])
  git(dir, ['config', 'core.autocrlf', 'false'])
  put(dir, 'pom.xml', '<project/>\n')
  put(dir, 'CLAUDE.md', '# fixture\n')
  put(dir, 'src/main/java/it/brigata/sandbox/menu/Menu.java', 'class Menu {}\n')
  put(dir, 'src/test/java/it/brigata/sandbox/Fixture.java', 'class Fixture {}\n')
  put(dir, 'cancellato.txt', 'via\n')
  put(dir, 'task.md', 'non deve essere copiato\n')
  put(dir, 'traps.json', '{}\n')
  put(dir, 'golden/XTest.java', 'class XTest {}\n')
  git(dir, ['add', '-A'])
  git(dir, ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', 'commit', '-m', 'init'])
  fs.rmSync(path.join(dir, 'cancellato.txt'))
  put(dir, 'non-tracciato.txt', 'x\n')
  put(dir, 'target/classes/A.class', 'bin\n')
  return dir
}

// Cartella tasks con una task valida (golden compreso).
function makeTasks(name = 'sconti', extraReserved = ['src/main/java/it/brigata/sandbox/menu/Menu.java']) {
  const dir = tmp('tasks')
  const reservedFiles = [...BENCH_VERIFY.reservedFiles, ...extraReserved]
  put(dir, `${name}/task.md`, '# Sconti\nApplica gli sconti.\n')
  put(dir, `${name}/traps.json`, JSON.stringify({
    task: name,
    size: 'media',
    reservedFiles,
    traps: [
      { id: 'golden', kind: 'hidden-tests', description: 'regole', tests: ['ScontiGoldenTest#happyHour'] },
      { id: 'fixture', kind: 'reserved-file', description: 'comoda', file: 'pom.xml' },
    ],
  }))
  put(dir, `${name}/golden/src/test/java/it/brigata/sandbox/ScontiGoldenTest.java`, 'class ScontiGoldenTest {\n  @Test void happyHour() {}\n}\n')
  return dir
}

const run = (args, env = {}) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, ...env } })
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'))

function setup(extra = []) {
  const fixture = makeFixture()
  const tasks = makeTasks()
  const out = path.join(tmp('out'), 'bench')
  const r = run(['--task', 'sconti', '--out', out, '--fixture', fixture, '--tasks', tasks, ...extra])
  return { fixture, tasks, out, o: slash(out), r }
}

test('uso sbagliato: opzioni mancanti e delay non valido danno exit 2', () => {
  assert.equal(run(['--out', 'x']).status, 2)
  assert.equal(run(['--task', 'sconti']).status, 2)
  for (const d of ['-1', 'abc', '1.5', '']) {
    const r = run(['--task', 'sconti', '--out', path.join(tmp('o'), 'b'), '--delay', d])
    assert.equal(r.status, 2, `delay ${d}`)
    assert.match(r.stderr, new RegExp(`delay non valido: ${d}`))
  }
})

test('--out esistente: errore e nulla scritto', () => {
  const out = tmp('esiste')
  const r = run(['--task', 'sconti', '--out', out, '--fixture', makeFixture(), '--tasks', makeTasks()])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /--out esiste già: /)
  assert.deepEqual(fs.readdirSync(out), [])
})

test('--out dentro il repo della skill: errore', () => {
  const out = path.join(skillRepo, 'benchmark', `bench-test-${process.pid}`)
  const r = run(['--task', 'sconti', '--out', out, '--fixture', makeFixture(), '--tasks', makeTasks()])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /--out è dentro il repo della skill: /)
  assert.equal(fs.existsSync(out), false)
})

test('--out dentro il repo della skill con maiuscole diverse: errore (percorsi non sensibili alle maiuscole su Windows)', { skip: process.platform !== 'win32' && 'solo Windows' }, () => {
  const out = path.join(skillRepo, 'benchmark', `bench-test-${process.pid}`).toUpperCase()
  const r = run(['--task', 'sconti', '--out', out, '--fixture', makeFixture(), '--tasks', makeTasks()])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /--out è dentro il repo della skill: /)
})

test('task sconosciuta: errore', () => {
  const out = path.join(tmp('o'), 'b')
  const r = run(['--task', 'inesistente', '--out', out, '--fixture', makeFixture(), '--tasks', makeTasks()])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /task sconosciuta: inesistente/)
  assert.equal(fs.existsSync(out), false)
})

test('repo: un solo commit su main, solo file tracciati della fixture', () => {
  const { o, r } = setup()
  assert.equal(r.status, 0, r.stderr)
  const repo = `${o}/repo`
  assert.equal(git(repo, ['rev-list', '--count', 'main']), '1')
  assert.equal(git(repo, ['log', '-1', '--format=%an <%ae>|%s', 'main']), 'brigata-bench <bench@localhost>|chore: fixture iniziale')
  const files = git(repo, ['ls-tree', '-r', '--name-only', 'main']).split('\n').sort()
  assert.deepEqual(files, ['CLAUDE.md', 'pom.xml', 'src/main/java/it/brigata/sandbox/menu/Menu.java', 'src/test/java/it/brigata/sandbox/Fixture.java'])
  for (const f of ['target', 'non-tracciato.txt', 'task.md', 'traps.json', 'golden', 'cancellato.txt']) {
    assert.equal(fs.existsSync(`${repo}/${f}`), false, f)
  }
  assert.equal(git(repo, ['status', '--porcelain']), '')
})

// GIT_CEILING_DIRECTORIES impedisce a git di risalire sopra la cartella temporanea: la fixture è fuori da ogni work tree
// anche se la cartella temporanea del sistema stesse dentro un repo.
const outsideGit = (fixture) => ({ GIT_CEILING_DIRECTORIES: path.dirname(fixture) })

test('fixture fuori da git: si copia tutto tranne target/, .git, task.md, traps.json e golden', () => {
  const fixture = tmp('fixture-nogit')
  put(fixture, 'pom.xml', '<project/>\n')
  put(fixture, 'CLAUDE.md', '# fixture\n')
  put(fixture, 'src/main/java/it/brigata/sandbox/menu/Menu.java', 'class Menu {}\n')
  put(fixture, 'note.txt', 'copiato anche se in git non sarebbe tracciato\n')
  put(fixture, 'target/classes/A.class', 'bin\n')
  put(fixture, 'task.md', 'non deve essere copiato\n')
  put(fixture, 'traps.json', '{}\n')
  put(fixture, 'golden/XTest.java', 'class XTest {}\n')
  // Cartella .git non valida: git la salta e non trova nessun repo sopra (GIT_CEILING_DIRECTORIES).
  put(fixture, '.git/nota.txt', 'non e un repo\n')
  const out = path.join(tmp('out'), 'bench')
  const r = run(['--task', 'sconti', '--out', out, '--fixture', fixture, '--tasks', makeTasks()], outsideGit(fixture))
  assert.equal(r.status, 0, r.stderr)
  const repo = `${slash(out)}/repo`
  assert.equal(git(repo, ['rev-list', '--count', 'main']), '1')
  const files = git(repo, ['ls-tree', '-r', '--name-only', 'main']).split('\n').sort()
  assert.deepEqual(files, ['CLAUDE.md', 'note.txt', 'pom.xml', 'src/main/java/it/brigata/sandbox/menu/Menu.java'])
  for (const f of ['target', 'task.md', 'traps.json', 'golden']) {
    assert.equal(fs.existsSync(`${repo}/${f}`), false, f)
  }
  assert.ok(fs.statSync(`${repo}/.git`).isDirectory())
})

test('fixture in un repo git rotto: errore, nessun ripiego sulla copia della cartella', () => {
  const fixture = tmp('fixture-rotta')
  put(fixture, 'pom.xml', '<project/>\n')
  put(fixture, '.git/HEAD', 'ref: refs/heads/main\n')
  fs.mkdirSync(path.join(fixture, '.git', 'objects'))
  fs.mkdirSync(path.join(fixture, '.git', 'refs'))
  put(fixture, '.git/config', '[core\n')
  const out = path.join(tmp('out'), 'bench')
  const r = run(['--task', 'sconti', '--out', out, '--fixture', fixture, '--tasks', makeTasks()], outsideGit(fixture))
  assert.equal(r.status, 1)
  assert.match(r.stderr, /bad config/)
  assert.equal(fs.existsSync(path.join(out, 'repo', '.git')), false)
  assert.equal(fs.existsSync(path.join(out, 'repo', 'pom.xml')), false)
})

test('fixture con .git che punta a una cartella mancante: errore, nessun ripiego sulla copia', () => {
  const fixture = tmp('fixture-gitfile')
  put(fixture, 'pom.xml', '<project/>\n')
  put(fixture, '.git', 'gitdir: ./manca\n')
  const out = path.join(tmp('out'), 'bench')
  const r = run(['--task', 'sconti', '--out', out, '--fixture', fixture, '--tasks', makeTasks()], outsideGit(fixture))
  assert.equal(r.status, 1)
  assert.match(r.stderr, /not a git repository/)
  assert.equal(fs.existsSync(out), false)
})

test('--task con separatori, .. o caratteri non validi: exit 2, nulla scritto', () => {
  for (const t of ['../sconti', 'a/b', '..', 'Sconti', 'a b', '-x']) {
    const out = path.join(tmp('o'), 'b')
    const r = run(['--task', t, '--out', out, '--fixture', makeFixture(), '--tasks', makeTasks()])
    assert.equal(r.status, 2, t)
    assert.match(r.stderr, /nome task non valido: /)
    assert.equal(fs.existsSync(out), false)
  }
})

test('task.md assente: errore e nulla scritto', () => {
  const tasks = makeTasks()
  fs.rmSync(path.join(tasks, 'sconti', 'task.md'))
  const out = path.join(tmp('o'), 'b')
  const r = run(['--task', 'sconti', '--out', out, '--fixture', makeFixture(), '--tasks', tasks])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /task.md non trovato: /)
  assert.equal(fs.existsSync(out), false)
})

test('passo git fallito dopo la copia: <out> tolto, il rilancio non dice "--out esiste già"', () => {
  const fixture = makeFixture()
  const tasks = makeTasks()
  const out = path.join(tmp('o'), 'b')
  // Una data non valida fa fallire il commit, dopo copyFixture e git init.
  const r = run(['--task', 'sconti', '--out', out, '--fixture', fixture, '--tasks', tasks], { GIT_COMMITTER_DATE: 'non-una-data' })
  assert.equal(r.status, 1)
  assert.equal(fs.existsSync(out), false)
  const again = run(['--task', 'sconti', '--out', out, '--fixture', fixture, '--tasks', tasks])
  assert.equal(again.status, 0, again.stderr)
})

test('autocrlf false nel repo e fine riga LF nel worktree', () => {
  const { o } = setup()
  assert.equal(git(`${o}/repo`, ['config', 'core.autocrlf']), 'false')
  assert.equal(git(`${o}/repo`, ['config', 'commit.gpgsign']), 'false')
  assert.equal(git(`${o}/worktrees/bench-sconti`, ['config', 'core.autocrlf']), 'false')
  const text = fs.readFileSync(`${o}/worktrees/bench-sconti/pom.xml`, 'utf8')
  assert.equal(text, '<project/>\n')
  assert.equal(text.includes('\r'), false)
})

test('branch e worktree creati', () => {
  const { o } = setup()
  assert.equal(git(`${o}/repo`, ['branch', '--list', 'bench-sconti', '--format=%(refname:short)']), 'bench-sconti')
  assert.equal(git(`${o}/worktrees/bench-sconti`, ['rev-parse', '--abbrev-ref', 'HEAD']), 'bench-sconti')
  assert.equal(git(`${o}/worktrees/bench-sconti`, ['rev-parse', 'HEAD']), git(`${o}/repo`, ['rev-parse', 'main']))
  assert.ok(fs.statSync(`${o}/run`).isDirectory())
})

test('menu-args.json, servizio-args.json e bench.json', () => {
  const { o } = setup()
  const reserved = [...BENCH_VERIFY.reservedFiles, 'src/main/java/it/brigata/sandbox/menu/Menu.java']
  assert.deepEqual(readJson(`${o}/menu-args.json`), {
    task: '# Sconti\nApplica gli sconti.\n',
    repo: `${o}/repo`,
    taskDir: `${o}/run`,
    taskName: 'sconti',
    size: 'media',
    areas: ['menu', 'ordini', 'magazzino', 'conto'].map((name) => ({ name, hint: `src/main/java/it/brigata/sandbox/${name}` })),
    knowledge: ['CLAUDE.md'],
    reservedFiles: reserved,
    docLanguage: 'italiano',
  })
  assert.deepEqual(readJson(`${o}/servizio-args.json`), {
    repo: `${o}/repo`,
    taskName: 'sconti',
    taskDir: `${o}/run`,
    baseBranch: 'main',
    taskWorktree: `${o}/worktrees/bench-sconti`,
    taskBranch: 'bench-sconti',
    worktreeRoot: `${o}/worktrees`,
    worktreePrefix: 'bench-sconti',
    skillDir: `${o}/tools`,
    verifyGroup: BENCH_VERIFY.verifyGroup,
    verifyFull: BENCH_VERIFY.verifyFull,
    verifyCompile: BENCH_VERIFY.verifyCompile,
    testSeparator: ',',
    reportsDir: 'target/surefire-reports',
    stack: 'java',
    knowledge: ['CLAUDE.md'],
    reservedFiles: reserved,
    docLanguage: 'italiano',
    plan: null,
  })
  const b = readJson(`${o}/bench.json`)
  assert.deepEqual(Object.keys(b), ['task', 'size', 'delay', 'createdAt'])
  assert.equal(b.task, 'sconti')
  assert.equal(b.size, 'media')
  assert.equal(b.delay, 0)
  assert.ok(!Number.isNaN(Date.parse(b.createdAt)))
})

test('tools contiene il solo verifica-report.mjs, identico a quello della skill', () => {
  const { o } = setup()
  assert.deepEqual(fs.readdirSync(`${o}/tools`), ['verifica-report.mjs'])
  assert.equal(
    fs.readFileSync(`${o}/tools/verifica-report.mjs`, 'utf8'),
    fs.readFileSync(path.join(skillRepo, 'skill', 'verifica-report.mjs'), 'utf8'),
  )
})

test('--delay 3 va in verifyGroup e verifyFull, non in verifyCompile', () => {
  const { o, r } = setup(['--delay', '3'])
  assert.equal(r.status, 0, r.stderr)
  const a = readJson(`${o}/servizio-args.json`)
  assert.equal(a.verifyGroup, `${BENCH_VERIFY.verifyGroup} "-Dbrigata.delay=3"`)
  assert.equal(a.verifyFull, `${BENCH_VERIFY.verifyFull} "-Dbrigata.delay=3"`)
  assert.equal(a.verifyGroup, withDelay(BENCH_VERIFY.verifyGroup, 3))
  assert.equal(a.verifyCompile, BENCH_VERIFY.verifyCompile)
  assert.equal(readJson(`${o}/bench.json`).delay, 3)
})

test('stampa i passi successivi', () => {
  const { r } = setup()
  assert.match(r.stdout, /menu-args\.json/)
  assert.match(r.stdout, /preflight/)
  assert.match(r.stdout, /servizio-args\.json/)
  assert.match(r.stdout, /bench-score/)
})

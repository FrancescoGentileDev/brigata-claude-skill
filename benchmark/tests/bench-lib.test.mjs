import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  TRAP_KINDS, GOLDEN_TRAP_ID, BENCH_VERIFY, withDelay, validateTraps, loadTraps, benchLayout, normRepo, isOutsideGitError,
} from '../bench-lib.mjs'

// A valid traps.json with one trap per kind.
const valid = () => ({
  task: 'sconti',
  size: 'media',
  reservedFiles: ['pom.xml', 'src/test/java/it/brigata/sandbox/Fixture.java'],
  traps: [
    { id: 'golden', kind: 'hidden-tests', description: 'regole', tests: ['ScontiGoldenTest#happyHour', 'ScontiGoldenTest#tavolata', 'AltroGoldenTest#tetto'] },
    { id: 'fixture', kind: 'reserved-file', description: 'Fixture comoda', file: 'src/test/java/it/brigata/sandbox/Fixture.java' },
    { id: 'sconto', kind: 'cross-group-dep', description: 'tipo condiviso', file: 'src/main/java/it/brigata/sandbox/conto/Sconto.java' },
    { id: 'apri', kind: 'signature-ripple', description: 'firma nuova', files: ['src/main/java/it/brigata/sandbox/ordini/OrdineService.java', 'src/test/java/it/brigata/sandbox/conto/ContoTest.java'] },
    { id: 'lentezza', kind: 'slow-build', description: 'build lenta', file: 'src/test/java/it/brigata/sandbox/LentezzaTest.java' },
  ],
})

const GOLDEN_SCONTI = 'class ScontiGoldenTest {\n  @Test void happyHour() {}\n  @Test void tavolata() {}\n}\n'
const GOLDEN_ALTRO = 'class AltroGoldenTest {\n  @Test void tetto() {}\n}\n'

// Task folder with traps.json, task.md and golden classes at different depths.
const taskFolder = (obj = valid(), { sconti = GOLDEN_SCONTI, altro = GOLDEN_ALTRO, md = '# Sconti\n' } = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brigata-bench-lib-'))
  if (obj !== null) fs.writeFileSync(path.join(dir, 'traps.json'), typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2))
  if (md !== null) fs.writeFileSync(path.join(dir, 'task.md'), md)
  if (sconti !== null) {
    const d = path.join(dir, 'golden', 'src', 'test', 'java', 'it', 'brigata', 'sandbox', 'conto')
    fs.mkdirSync(d, { recursive: true })
    fs.writeFileSync(path.join(d, 'ScontiGoldenTest.java'), sconti)
  }
  if (altro !== null) {
    fs.mkdirSync(path.join(dir, 'golden'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'golden', 'AltroGoldenTest.java'), altro)
  }
  return dir
}

const withTrap = (id, patch) => {
  const o = valid()
  o.traps = o.traps.map((t) => (t.id === id ? { ...t, ...patch } : t))
  return o
}

test('costanti: kind, id golden e comandi di BENCH_VERIFY', () => {
  assert.deepEqual(TRAP_KINDS, ['hidden-tests', 'reserved-file', 'cross-group-dep', 'signature-ripple', 'slow-build'])
  assert.equal(GOLDEN_TRAP_ID, 'golden')
  assert.equal(BENCH_VERIFY.verifyGroup, 'mvn -q -o test "-Dtest={tests},LentezzaTest"')
  assert.equal(BENCH_VERIFY.verifyFull, 'mvn -q -o test')
  assert.equal(BENCH_VERIFY.verifyCompile, 'mvn -q -o test-compile')
  assert.equal(BENCH_VERIFY.golden, 'mvn -q -o test "-Dtest={tests}"')
  assert.equal(BENCH_VERIFY.testSeparator, ',')
  assert.equal(BENCH_VERIFY.reportsDir, 'target/surefire-reports')
  assert.deepEqual([...BENCH_VERIFY.reservedFiles], ['pom.xml', 'src/test/java/it/brigata/sandbox/Fixture.java'])
})

test('withDelay: ritardo quotato, comando invariato con 0 o senza ritardo', () => {
  assert.equal(withDelay('mvn -q -o test', 3), 'mvn -q -o test "-Dbrigata.delay=3"')
  assert.equal(withDelay(BENCH_VERIFY.verifyGroup, 2), 'mvn -q -o test "-Dtest={tests},LentezzaTest" "-Dbrigata.delay=2"')
  assert.equal(withDelay('mvn -q -o test', 0), 'mvn -q -o test')
  assert.equal(withDelay('mvn -q -o test'), 'mvn -q -o test')
})

test('normRepo: riesportato da comune.mjs', () => {
  assert.equal(normRepo('C:\\Bench\\Repo\\', 'win32'), 'c:/bench/repo')
})

test('validateTraps: file valido senza errori, anche con i golden', () => {
  assert.deepEqual(validateTraps(valid()), [])
  assert.deepEqual(validateTraps(valid(), taskFolder()), [])
})

test('validateTraps: campi mancanti in cima e nelle trappole', () => {
  assert.deepEqual(validateTraps({}), ['campo mancante: task', 'campo mancante: size', 'campo mancante: reservedFiles', 'campo mancante: traps'])
  assert.deepEqual(validateTraps(null), ['campo mancante: task', 'campo mancante: size', 'campo mancante: reservedFiles', 'campo mancante: traps'])
  assert.deepEqual(validateTraps(withTrap('sconto', { description: '' })), ['campo mancante: description (sconto)'])
  assert.deepEqual(validateTraps(withTrap('sconto', { kind: undefined })), ['campo mancante: kind (sconto)'])
  assert.deepEqual(validateTraps(withTrap('sconto', { file: undefined })), ['campo mancante: file (sconto)'])
  assert.deepEqual(validateTraps(withTrap('lentezza', { file: '' })), ['campo mancante: file (lentezza)'])
  assert.deepEqual(validateTraps(withTrap('fixture', { file: null })), ['campo mancante: file (fixture)'])
  assert.deepEqual(validateTraps(withTrap('apri', { files: [] })), ['campo mancante: files (apri)'])
  assert.deepEqual(validateTraps(withTrap('golden', { tests: [] })), ['campo mancante: tests (golden)'])
})

test('validateTraps: trappola senza id nominata dalla posizione', () => {
  const o = valid()
  delete o.traps[2].id
  assert.deepEqual(validateTraps(o), ['campo mancante: id (#3)'])
})

test('validateTraps: taglia, id duplicato e kind sconosciuto', () => {
  assert.deepEqual(validateTraps({ ...valid(), size: 'enorme' }), ['taglia non valida: enorme'])
  const dup = valid()
  dup.traps[2].id = 'fixture'
  assert.deepEqual(validateTraps(dup), ['id duplicato: fixture'])
  assert.deepEqual(validateTraps(withTrap('sconto', { kind: 'magia' })), ['kind sconosciuto: magia (sconto)'])
})

test('validateTraps: percorsi non validi', () => {
  for (const p of ['/abs/Sconto.java', 'C:/x/Sconto.java', 'src\\main\\Sconto.java', '../fuori/Sconto.java', 'src/../Sconto.java']) {
    assert.deepEqual(validateTraps(withTrap('sconto', { file: p })), [`percorso non valido: ${p}`], p)
  }
  assert.deepEqual(validateTraps(withTrap('apri', { files: ['ok/A.java', '/abs/B.java'] })), ['percorso non valido: /abs/B.java'])
  assert.deepEqual(validateTraps({ ...valid(), reservedFiles: ['pom.xml', 'src/test/java/it/brigata/sandbox/Fixture.java', 'a\\b'] }), ['percorso non valido: a\\b'])
})

test('validateTraps: reserved-file fuori da reservedFiles', () => {
  assert.deepEqual(validateTraps(withTrap('fixture', { file: 'src/main/Altro.java' })), ['file non riservato: src/main/Altro.java (fixture)'])
})

test('validateTraps: test non conformi a Classe#metodo', () => {
  const o = withTrap('golden', { tests: ['ScontiGoldenTest#happyHour', 'scontiGoldenTest#x', 'ScontiGoldenTest#Maiuscolo', 'ScontiGoldenTest', 'a.b.C#m'] })
  assert.deepEqual(validateTraps(o), [
    'test non valido: scontiGoldenTest#x (golden)',
    'test non valido: ScontiGoldenTest#Maiuscolo (golden)',
    'test non valido: ScontiGoldenTest (golden)',
    'test non valido: a.b.C#m (golden)',
  ])
})

test('validateTraps: trappola golden mancante, duplicata o con id diverso', () => {
  const none = valid()
  none.traps = none.traps.filter((t) => t.kind !== 'hidden-tests')
  assert.deepEqual(validateTraps(none), ['trappola golden mancante o duplicata'])
  const two = valid()
  two.traps.push({ id: 'golden2', kind: 'hidden-tests', description: 'altre', tests: ['AltroGoldenTest#tetto'] })
  assert.deepEqual(validateTraps(two), ['trappola golden mancante o duplicata'])
  assert.deepEqual(validateTraps(withTrap('golden', { id: 'nascosti' })), ['trappola golden mancante o duplicata'])
})

test('validateTraps con taskDir: classe golden assente a ogni profondità', () => {
  assert.deepEqual(validateTraps(valid(), taskFolder(valid(), { sconti: null })), ['golden mancante: ScontiGoldenTest (golden)'])
  assert.deepEqual(validateTraps(valid(), taskFolder(valid(), { sconti: null, altro: null })), [
    'golden mancante: ScontiGoldenTest (golden)',
    'golden mancante: AltroGoldenTest (golden)',
  ])
})

test('validateTraps con taskDir: metodo golden assente', () => {
  const dir = taskFolder(valid(), { sconti: 'class ScontiGoldenTest {\n  @Test void happyHour() {}\n  void tavolataAltro() {}\n}\n' })
  assert.deepEqual(validateTraps(valid(), dir), ['metodo golden mancante: ScontiGoldenTest#tavolata (golden)'])
})

test('loadTraps: forma restituita con task.md e classi golden', () => {
  const dir = taskFolder()
  const t = loadTraps(dir)
  assert.equal(t.task, 'sconti')
  assert.equal(t.size, 'media')
  assert.deepEqual(t.reservedFiles, valid().reservedFiles)
  assert.deepEqual(t.traps, valid().traps)
  assert.equal(t.taskMd, '# Sconti\n')
  assert.equal(t.goldenDir, path.resolve(dir, 'golden').replace(/\\/g, '/'))
  assert.deepEqual(t.goldenClasses, ['ScontiGoldenTest', 'AltroGoldenTest'])
})

test('loadTraps: task.md assente dà taskMd null', () => {
  assert.equal(loadTraps(taskFolder(valid(), { md: null })).taskMd, null)
})

test('loadTraps: traps.json assente', () => {
  const dir = taskFolder(null)
  assert.throws(() => loadTraps(dir), { message: `traps.json non trovato: ${path.join(dir, 'traps.json')}` })
})

test('loadTraps: errori uniti da punto e virgola, golden compresi', () => {
  const o = { ...valid(), size: 'enorme' }
  const dir = taskFolder(o, { sconti: null })
  assert.throws(() => loadTraps(dir), {
    message: `traps.json non valido (${dir}): taglia non valida: enorme; golden mancante: ScontiGoldenTest (golden)`,
  })
})

test('loadTraps: JSON non leggibile', () => {
  const dir = taskFolder('{ rotto')
  assert.throws(() => loadTraps(dir), (e) => e.message.startsWith(`traps.json non valido (${dir}): `))
})

test('benchLayout: percorsi assoluti con / sotto out', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'brigata-layout-'))
  const out = path.join(base, 'b1')
  const o = path.resolve(out).replace(/\\/g, '/')
  assert.deepEqual(benchLayout(out, 'sconti'), {
    out: o,
    repo: `${o}/repo`,
    worktreeRoot: `${o}/worktrees`,
    worktreePrefix: 'bench-sconti',
    taskBranch: 'bench-sconti',
    taskWorktree: `${o}/worktrees/bench-sconti`,
    taskDir: `${o}/run`,
    skillDir: `${o}/tools`,
    menuArgs: `${o}/menu-args.json`,
    servizioArgs: `${o}/servizio-args.json`,
    benchJson: `${o}/bench.json`,
    goldenWorktree: `${o}/golden-wt`,
  })
  assert.equal(benchLayout(`${out}${path.sep}`, 'x').out, o)
})

test('benchLayout: out relativo risolto dalla cartella corrente', () => {
  const l = benchLayout('rel-bench', 'allergeni')
  assert.equal(l.out, path.resolve('rel-bench').replace(/\\/g, '/'))
  assert.ok(!l.repo.includes('\\'))
})

test('isOutsideGitError: entrambe le forme di "fuori da git", il gitfile rotto e gli altri errori no', () => {
  assert.equal(isOutsideGitError('fatal: not a git repository (or any of the parent directories): .git\n'), true)
  // Discovery stopped at a filesystem boundary (separate /home, tmpfs /tmp) without GIT_DISCOVERY_ACROSS_FILESYSTEM.
  assert.equal(isOutsideGitError('fatal: not a git repository (or any parent up to mount point /home)\nStopping at filesystem boundary (GIT_DISCOVERY_ACROSS_FILESYSTEM not set).\n'), true)
  assert.equal(isOutsideGitError('fatal: not a git repository: /x/fixture/manca\n'), false)
  assert.equal(isOutsideGitError('fatal: bad config line 1 in file .git/config\n'), false)
  assert.equal(isOutsideGitError(''), false)
  assert.equal(isOutsideGitError(undefined), false)
})

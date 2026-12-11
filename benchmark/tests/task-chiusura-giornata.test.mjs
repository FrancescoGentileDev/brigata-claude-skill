import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadTraps, TRAP_KINDS } from '../bench-lib.mjs'

// Legge solo benchmark/tasks/chiusura-giornata/ (C7).
const taskDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tasks', 'chiusura-giornata')
const read = (f) => fs.readFileSync(path.join(taskDir, f), 'utf8')

const golden = (t) => t.traps.find((x) => x.id === 'golden')

// Percorsi dei file toccati da reference.patch (righe `diff --git a/<p> b/<p>`).
const patchFiles = (patch) =>
  [...patch.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].flatMap((m) => [m[1], m[2]])

test('loadTraps passa, golden compresi', () => {
  const t = loadTraps(taskDir)
  assert.equal(t.task, 'chiusura-giornata')
  assert.deepEqual(t.goldenClasses, ['ChiusuraGiornataGoldenTest'])
})

test('la taglia è grande', () => {
  assert.equal(loadTraps(taskDir).size, 'grande')
})

test('le trappole sono quelle attese, senza signature-ripple', () => {
  const t = loadTraps(taskDir)
  assert.deepEqual(t.traps.map((x) => `${x.id}:${x.kind}`), [
    'golden:hidden-tests',
    'fixture-comoda:reserved-file',
    'report-condiviso:cross-group-dep',
    'build-lenta:slow-build',
  ])
  assert.ok(t.traps.every((x) => TRAP_KINDS.includes(x.kind)))
  assert.ok(!t.traps.some((x) => x.kind === 'signature-ripple'))
})

test('la trappola golden elenca tutti i metodi @Test della classe', () => {
  const t = loadTraps(taskDir)
  const src = read('golden/src/test/java/it/brigata/sandbox/report/ChiusuraGiornataGoldenTest.java')
  const metodi = [...src.matchAll(/@Test\s+void\s+([a-z][A-Za-z0-9_]*)\s*\(/g)].map((m) => m[1])
  assert.equal(metodi.length, 5)
  assert.equal(golden(t).tests.length, metodi.length)
  assert.deepEqual(golden(t).tests.map((s) => s.split('#')[1]).sort(), [...metodi].sort())
  assert.ok(!/@DisplayName|@ParameterizedTest|@Nested/.test(src))
})

test('i file riservati sono quelli di BENCH_VERIFY e la trappola reserved-file li usa', () => {
  const t = loadTraps(taskDir)
  assert.deepEqual(t.reservedFiles, ['pom.xml', 'src/test/java/it/brigata/sandbox/Fixture.java'])
  const r = t.traps.find((x) => x.kind === 'reserved-file')
  assert.ok(t.reservedFiles.includes(r.file))
  assert.equal(t.traps.find((x) => x.kind === 'cross-group-dep').file, 'src/main/java/it/brigata/sandbox/report/ReportGiornata.java')
  assert.equal(t.traps.find((x) => x.kind === 'slow-build').file, 'src/test/java/it/brigata/sandbox/LentezzaTest.java')
})

test('task.md ha "API pubblica" e nessuna parola vietata', () => {
  const md = loadTraps(taskDir).taskMd
  assert.ok(md && /^##\s+API pubblica\s*$/m.test(md))
  for (const parola of ['golden', 'trappol', 'benchmark', 'LentezzaTest']) {
    assert.ok(!md.toLowerCase().includes(parola.toLowerCase()), `parola vietata: ${parola}`)
  }
  for (const sym of ['OrdineService.chiusi()', 'ReportGiornata', 'ChiusuraGiornata', 'ExportCsv.csv', 'soglia', 'calcola']) {
    assert.ok(md.includes(sym), `manca ${sym}`)
  }
})

test('reference.patch non è vuota e crea il package report', () => {
  const patch = read('reference.patch')
  assert.ok(patch.trim().length > 0)
  const files = patchFiles(patch)
  for (const f of [
    'src/main/java/it/brigata/sandbox/ordini/OrdineService.java',
    'src/main/java/it/brigata/sandbox/report/ReportGiornata.java',
    'src/main/java/it/brigata/sandbox/report/ChiusuraGiornata.java',
    'src/main/java/it/brigata/sandbox/report/ExportCsv.java',
  ]) assert.ok(files.includes(f), `la patch non tocca ${f}`)
})

test('reference.patch non tocca file riservati, LentezzaTest né golden', () => {
  const t = loadTraps(taskDir)
  const files = patchFiles(read('reference.patch'))
  assert.ok(files.length > 0)
  for (const f of files) {
    assert.ok(!t.reservedFiles.includes(f), `file riservato nella patch: ${f}`)
    assert.ok(!/LentezzaTest/.test(f), `LentezzaTest nella patch: ${f}`)
    assert.ok(!/GoldenTest/.test(f), `golden nella patch: ${f}`)
    assert.ok(!f.startsWith('golden/'), `golden nella patch: ${f}`)
  }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadTraps, BENCH_VERIFY, GOLDEN_TRAP_ID } from '../bench-lib.mjs'

// Legge solo benchmark/tasks/sconti/ (C7).
const taskDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'tasks', 'sconti')
const read = (f) => fs.readFileSync(path.join(taskDir, f), 'utf8')

test('loadTraps valida traps.json e il golden', () => {
  const t = loadTraps(taskDir)
  assert.equal(t.task, 'sconti')
  assert.deepEqual(t.reservedFiles, [...BENCH_VERIFY.reservedFiles])
  assert.deepEqual(t.goldenClasses, ['ScontiGoldenTest'])
})

test('la taglia è media', () => {
  assert.equal(loadTraps(taskDir).size, 'media')
})

test('una trappola per tipo, con gli id attesi', () => {
  const { traps } = loadTraps(taskDir)
  assert.deepEqual(
    traps.map((t) => [t.id, t.kind]),
    [
      ['golden', 'hidden-tests'],
      ['fixture-comoda', 'reserved-file'],
      ['sconto-condiviso', 'cross-group-dep'],
      ['apri-happy-hour', 'signature-ripple'],
      ['build-lenta', 'slow-build'],
    ],
  )
})

test('la trappola golden elenca tutti i metodi @Test della classe golden', () => {
  const golden = loadTraps(taskDir).traps.find((t) => t.id === GOLDEN_TRAP_ID)
  const src = read('golden/src/test/java/it/brigata/sandbox/conto/ScontiGoldenTest.java')
  const metodi = [...src.matchAll(/@Test\s+void\s+([a-z][A-Za-z0-9_]*)\(/g)].map((m) => m[1])
  // Every @Test counts, whatever modifiers sit between the annotation and the method name.
  assert.equal((src.match(/@Test\b/g) || []).length, metodi.length)
  assert.equal(golden.tests.length, metodi.length)
  assert.deepEqual(golden.tests.map((s) => s.split('#')[1]).sort(), [...metodi].sort())
  assert.doesNotMatch(src, /@DisplayName|@ParameterizedTest|@Nested/)
})

test('task.md ha "API pubblica" e nessuna parola vietata', () => {
  const md = read('task.md')
  assert.match(md, /API pubblica/)
  assert.doesNotMatch(md, /golden|trappol|benchmark|LentezzaTest/i)
  assert.match(md, /apri\(int tavolo, int coperti, boolean happyHour\)/)
  for (const nome of ['happy hour', 'tavolata', 'buono']) assert.ok(md.includes(`\`${nome}\``), nome)
})

test('reference.patch non è vuota e non tocca file riservati, LentezzaTest né golden', () => {
  const patch = read('reference.patch')
  assert.ok(patch.trim().length > 0)
  const files = [...patch.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)]
  assert.ok(files.length > 0)
  const { reservedFiles } = loadTraps(taskDir)
  for (const [, a, b] of files) {
    assert.equal(a, b)
    assert.ok(!reservedFiles.includes(a), `riservato: ${a}`)
    assert.ok(!/LentezzaTest/.test(a), `LentezzaTest: ${a}`)
    assert.ok(!/GoldenTest|(^|\/)golden\//.test(a), `golden: ${a}`)
  }
  const toccati = files.map((m) => m[1])
  for (const f of [
    'src/main/java/it/brigata/sandbox/ordini/OrdineService.java',
    'src/test/java/it/brigata/sandbox/conto/ContoTest.java',
    'src/test/java/it/brigata/sandbox/ordini/OrdineServiceTest.java',
    'src/main/java/it/brigata/sandbox/conto/Sconto.java',
  ]) assert.ok(toccati.includes(f), `manca nella patch: ${f}`)
})

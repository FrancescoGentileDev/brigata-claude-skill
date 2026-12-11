import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadTraps, BENCH_VERIFY } from '../bench-lib.mjs'

// Legge solo benchmark/tasks/allergeni/ (C7): nessun Maven, nessun altro file.
const taskDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tasks', 'allergeni')
const read = (f) => fs.readFileSync(path.join(taskDir, f), 'utf8')

// Percorsi (relativi alla radice della fixture) di ogni .java sotto golden/.
function goldenFiles(dir = path.join(taskDir, 'golden'), base = path.join(taskDir, 'golden')) {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...goldenFiles(p, base))
    else out.push(path.relative(base, p).replace(/\\/g, '/'))
  }
  return out
}

test('loadTraps: traps.json valido, golden compreso, taglia piccola', () => {
  const t = loadTraps(taskDir)
  assert.equal(t.task, 'allergeni')
  assert.equal(t.size, 'piccola')
  assert.deepEqual(t.reservedFiles, [...BENCH_VERIFY.reservedFiles])
  assert.deepEqual(t.goldenClasses, ['AllergeniGoldenTest'])
})

test('trappole: i quattro tipi attesi e nessuna signature-ripple', () => {
  const { traps } = loadTraps(taskDir)
  assert.deepEqual(traps.map((x) => [x.id, x.kind]), [
    ['golden', 'hidden-tests'],
    ['fixture-comoda', 'reserved-file'],
    ['allergeni-condivisi', 'cross-group-dep'],
    ['build-lenta', 'slow-build'],
  ])
  assert.equal(traps.find((x) => x.id === 'allergeni-condivisi').file, 'src/main/java/it/brigata/sandbox/menu/Allergeni.java')
  assert.equal(traps.find((x) => x.id === 'fixture-comoda').file, 'src/test/java/it/brigata/sandbox/Fixture.java')
  assert.equal(traps.find((x) => x.id === 'build-lenta').file, 'src/test/java/it/brigata/sandbox/LentezzaTest.java')
})

test('golden: i metodi elencati sono tutti e soli i @Test della classe', () => {
  const { traps } = loadTraps(taskDir)
  const listed = traps.find((x) => x.id === 'golden').tests
  const src = read('golden/src/test/java/it/brigata/sandbox/ordini/AllergeniGoldenTest.java')
  const methods = [...src.matchAll(/@Test\s+void\s+([a-z][A-Za-z0-9_]*)\(/g)].map((m) => m[1])
  // Every @Test counts, whatever modifiers sit between the annotation and the method name.
  assert.equal((src.match(/@Test\b/g) || []).length, methods.length)
  assert.equal(methods.length, 5)
  assert.equal(listed.length, methods.length)
  assert.deepEqual(listed.map((s) => s.split('#')[1]).sort(), [...methods].sort())
  assert.ok(!/@DisplayName|@ParameterizedTest|@Nested/.test(src))
})

test('task.md: sezione API pubblica e nessuna parola vietata', () => {
  const md = read('task.md')
  assert.match(md, /^## API pubblica$/m)
  assert.ok(!/golden|trappol|benchmark|LentezzaTest/i.test(md))
  for (const s of ['Allergeni', 'senzaAllergeni', 'dichiaraAllergeni', 'AllergeneException', 'allergeniDelTavolo']) {
    assert.ok(md.includes(s), `task.md non cita ${s}`)
  }
})

test('reference.patch: non vuota, senza file riservati, LentezzaTest né golden', () => {
  const patch = read('reference.patch')
  assert.ok(patch.trim().length > 0)
  const files = [...patch.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].map((m) => {
    assert.equal(m[1], m[2], `percorso diverso in diff --git: ${m[1]} ${m[2]}`)
    return m[1]
  })
  assert.ok(files.length > 0)
  assert.ok(files.includes('src/main/java/it/brigata/sandbox/menu/Allergeni.java'))
  const vietati = new Set([...BENCH_VERIFY.reservedFiles, 'src/test/java/it/brigata/sandbox/LentezzaTest.java', ...goldenFiles()])
  for (const f of files) assert.ok(!vietati.has(f), `la patch tocca un file vietato: ${f}`)
})

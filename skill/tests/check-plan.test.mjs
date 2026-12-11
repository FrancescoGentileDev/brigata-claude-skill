import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT } from './_harness.mjs'
import { extractCheckPlan, loadCheckPlan } from '../comune.mjs'

const checkPlan = loadCheckPlan(path.join(ROOT, 'servizio.js'))
const group = (id, files, extra = {}) => ({ id, title: id, files, tests: [], complexity: 'standard', station: 'partie', rationale: '', ...extra })
const plan = (groups, foundations = { files: [] }, integration = { reservedFiles: [] }) => ({ summary: '', foundations, groups, integration, openQuestions: [] })

test('il blocco check-plan è identico in menu.js e servizio.js', () => {
  const m = extractCheckPlan(fs.readFileSync(path.join(ROOT, 'menu.js'), 'utf8'))
  const s = extractCheckPlan(fs.readFileSync(path.join(ROOT, 'servizio.js'), 'utf8'))
  assert.ok(m.includes('function checkPlan(plan, opts = {})'))
  assert.equal(m, s)
  assert.equal(typeof loadCheckPlan(path.join(ROOT, 'menu.js')), 'function')
})

test('piano senza campi nuovi e senza errori: nessun errore né warning', () => {
  const r = checkPlan(plan([group('a', ['src/A.java']), group('b', ['src/B.java'])], { files: ['src/Base.java'] }))
  assert.deepEqual(r, { errors: [], warnings: [] })
})

test('piano con campi assenti: valgono vuoti', () => {
  assert.deepEqual(checkPlan({}), { errors: [], warnings: [] })
  assert.deepEqual(checkPlan({ groups: [{ id: 'a', files: ['x.js'] }] }), { errors: [], warnings: [] })
})

test('errore: id di gruppo duplicato', () => {
  const r = checkPlan(plan([group('a', ['x.js']), group('a', ['y.js']), group('a', ['z.js'])]))
  assert.deepEqual(r.errors, ['id di gruppo duplicato: a'])
})

test('errore: id di gruppo mancante o non valido (finisce in percorsi e comandi)', () => {
  const bad = ['../x', 'a/b', 'a b', 'a;rm', '"a"', '-a', '.a', '_a', 'a\\b', 'a\n']
  for (const id of bad) {
    assert.deepEqual(checkPlan(plan([group(id, ['x.js'])])).errors, [`id di gruppo non valido: ${id}`], JSON.stringify(id))
  }
  // Missing ids: reported once each, never also as duplicates.
  assert.deepEqual(checkPlan(plan([{ title: 't', files: ['x.js'] }, { id: null, files: ['y.js'] }, group('', ['z.js'])])).errors, [
    'id di gruppo non valido: (mancante)',
    'id di gruppo non valido: (mancante)',
    'id di gruppo non valido: (mancante)',
  ])
  for (const id of ['a', 'g1', 'G-1', 'a.b_c-d', '9x', 7]) {
    assert.deepEqual(checkPlan(plan([group(id, ['x.js'])])).errors, [], String(id))
  }
})

test('errore: gruppo senza file', () => {
  const r = checkPlan(plan([group('a', []), { id: 'b' }]))
  assert.deepEqual(r.errors, ['gruppo senza file: a', 'gruppo senza file: b'])
})

test('errore: percorso non valido (assoluto, backslash, segmento ..)', () => {
  const r = checkPlan(plan(
    [group('a', ['/etc/x.js', 'C:/repo/y.js', 'src\\z.js', 'src/../w.js'], { tests: ['d:\\T.java'] })],
    { files: ['../fuori.js'] },
  ))
  assert.deepEqual(r.errors, [
    'percorso non valido: ../fuori.js',
    'percorso non valido: /etc/x.js',
    'percorso non valido: C:/repo/y.js',
    'percorso non valido: src\\z.js',
    'percorso non valido: src/../w.js',
    'percorso non valido: d:\\T.java',
  ])
})

test('percorsi validi: punti nei nomi e ./ iniziale', () => {
  const r = checkPlan(plan([group('a', ['./src/a..b.js', 'src/.hidden/x.js'])]))
  assert.deepEqual(r.errors, [])
})

test('errore: file in più gruppi, con ./ e maiuscole diverse', () => {
  const r = checkPlan(plan([group('a', ['src/X.java']), group('b', ['./src/x.java']), group('c', ['SRC/X.JAVA'])]))
  assert.deepEqual(r.errors, ['file in più gruppi: src/X.java (a, b, c)'])
})

test('errore: file delle fondamenta in più gruppi al posto del precedente', () => {
  const r = checkPlan(plan([group('a', ['src/Base.java']), group('b', ['src/base.java'])], { files: ['./src/Base.java'] }))
  assert.deepEqual(r.errors, ['file delle fondamenta in più gruppi: src/Base.java (a, b)'])
})

test('errore: file riservato, da opts e da plan.integration', () => {
  const r = checkPlan(
    plan([group('a', ['pom.xml', 'src/A.java']), group('b', ['docs/Guida.md'])], { files: ['package.json'] }, { reservedFiles: ['docs/**'] }),
    { reservedFiles: ['pom.xml', 'package.json'] },
  )
  assert.deepEqual(r.errors, [
    'file riservato: package.json in fondamenta (package.json)',
    'file riservato: pom.xml in a (pom.xml)',
    'file riservato: docs/Guida.md in b (docs/**)',
  ])
})

test('errore: test in più gruppi', () => {
  const r = checkPlan(plan([group('a', ['A.java'], { tests: ['ATest'] }), group('b', ['B.java'], { tests: ['atest'] })]))
  assert.deepEqual(r.errors, ['test in più gruppi: ATest (a, b)'])
})

test('errori nell\'ordine di controllo', () => {
  const r = checkPlan(
    plan([
      group('a', ['x.js', 'r.js'], { tests: ['t'] }),
      group('a', ['x.js']),
      group('b', []),
      group('c', ['/abs.js'], { tests: ['t'] }),
      group('../d', ['d.js']),
      group('../d', ['e.js']),
    ]),
    { reservedFiles: ['r.js'] },
  )
  assert.deepEqual(r.errors, [
    'id di gruppo non valido: ../d',
    'id di gruppo non valido: ../d',
    'id di gruppo duplicato: a',
    'gruppo senza file: b',
    'percorso non valido: /abs.js',
    'file riservato: r.js in a (r.js)',
    'test in più gruppi: t (a, c)',
  ])
})

test('glob: * e ? non attraversano /, ** sì, **/ vale anche zero cartelle', () => {
  const reserved = (glob, file) => checkPlan(plan([group('a', [file])]), { reservedFiles: [glob] }).errors.length === 1
  assert.equal(reserved('src/*.java', 'src/A.java'), true)
  assert.equal(reserved('src/*.java', 'src/sub/A.java'), false)
  assert.equal(reserved('src/?.java', 'src/A.java'), true)
  assert.equal(reserved('src/?.java', 'src/AB.java'), false)
  assert.equal(reserved('src?A.java', 'src/A.java'), false)
  assert.equal(reserved('src/**', 'src/a/b/C.java'), true)
  assert.equal(reserved('src/**/C.java', 'src/C.java'), true)
  assert.equal(reserved('src/**/C.java', 'src/a/b/C.java'), true)
  assert.equal(reserved('**/pom.xml', 'pom.xml'), true)
  assert.equal(reserved('**/pom.xml', 'mod/pom.xml'), true)
  // Anchored and case-insensitive; dots are literal.
  assert.equal(reserved('pom.xml', 'mod/pom.xml'), false)
  assert.equal(reserved('pom.xml', 'POM.XML'), true)
  assert.equal(reserved('pom.xml', 'pomaxml'), false)
  assert.equal(reserved('./src/*.java', 'src/A.java'), true)
})

test('warning: fondamenta senza skeleton', () => {
  const p = plan([group('a', ['src/Base.java', 'src/A.java']), group('b', ['src/B.java'])], { files: ['src/Base.java'] })
  assert.deepEqual(checkPlan(p).warnings, ['fondamenta senza skeleton: src/Base.java nel gruppo a'])
  p.foundations.skeletons = [{ file: 'SRC/base.java', group: 'a' }]
  assert.deepEqual(checkPlan(p).warnings, [])
  p.foundations.skeletons = [{ file: 'src/Base.java', group: 'b' }]
  assert.deepEqual(checkPlan(p).warnings, ['fondamenta senza skeleton: src/Base.java nel gruppo a'])
})

test('warning: gruppo oltre il limite, per stazione, default e 6', () => {
  const files = (n) => Array.from({ length: n }, (_, i) => `f${i}.js`)
  const p = plan([group('a', files(7)), group('b', files(3).map((f) => `b/${f}`), { station: 'patissier' }), { id: 'c', files: files(5).map((f) => `c/${f}`) }])
  assert.deepEqual(checkPlan(p).warnings, ['gruppo a oltre il limite: 7 file, massimo 6 (partie)'])
  assert.deepEqual(checkPlan(p, { maxFiles: { patissier: 2, default: 4 } }).warnings, [
    'gruppo a oltre il limite: 7 file, massimo 4 (partie)',
    'gruppo b oltre il limite: 3 file, massimo 2 (patissier)',
    'gruppo c oltre il limite: 5 file, massimo 4 (partie)',
  ])
  assert.deepEqual(checkPlan(p, { maxFiles: { partie: 8 } }).warnings, [])
})

test('warning: test esistenti da modificare, anche con newFiles vuoto', () => {
  const msg = 'gruppo a: 2 file su 3 sono test esistenti da modificare (un cambio di firma con chiamanti esistenti va in fase A)'
  const files = ['src/main/A.java', 'src/test/ATest.java', 'web/a.spec.ts']
  assert.deepEqual(checkPlan(plan([group('a', files, { newFiles: [] })])).warnings, [msg])
  // Without the newFiles field the warning stays silent.
  assert.deepEqual(checkPlan(plan([group('a', files)])).warnings, [])
  // New tests do not count.
  assert.deepEqual(checkPlan(plan([group('a', files, { newFiles: ['./src/test/ATest.java'] })])).warnings, [])
  // Exactly half is not most.
  assert.deepEqual(checkPlan(plan([group('a', ['A.java', 'ATest.java'], { newFiles: [] })])).warnings, [])
})

test('riconoscimento dei test: g.tests, segmenti test/tests, nomi', () => {
  const warns = (files, extra = {}) => checkPlan(plan([group('a', files, { newFiles: [], ...extra })])).warnings.length
  assert.equal(warns(['tests/x.mjs']), 1)
  assert.equal(warns(['src/test/java/X.java']), 1)
  assert.equal(warns(['XTests.cs']), 1)
  assert.equal(warns(['XIT.java']), 1)
  assert.equal(warns(['x.test.mjs']), 1)
  assert.equal(warns(['x.spec.ts']), 1)
  assert.equal(warns(['lib/check.js'], { tests: ['./lib/check.js'] }), 1)
  assert.equal(warns(['src/Contest.java']), 0)
  assert.equal(warns(['testing/x.js']), 0)
  assert.equal(warns(['src/main/Main.java']), 0)
})

test('warning nell\'ordine dichiarato', () => {
  const files = ['Base.java', 't/ATest.java', 't/BTest.java', 't/CTest.java', 't/DTest.java', 't/ETest.java', 't/FTest.java']
  const r = checkPlan(plan([group('a', files, { newFiles: [] })], { files: ['Base.java'] }))
  assert.deepEqual(r.warnings, [
    'fondamenta senza skeleton: Base.java nel gruppo a',
    'gruppo a oltre il limite: 7 file, massimo 6 (partie)',
    'gruppo a: 6 file su 7 sono test esistenti da modificare (un cambio di firma con chiamanti esistenti va in fase A)',
  ])
})

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BENCH_VERIFY, loadTraps, TRAP_KINDS } from '../bench-lib.mjs'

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
  // Every @Test counts, whatever modifiers sit between the annotation and the method name.
  assert.equal((src.match(/@Test\b/g) || []).length, metodi.length)
  assert.equal(metodi.length, 5)
  assert.equal(golden(t).tests.length, metodi.length)
  assert.deepEqual(golden(t).tests.map((s) => s.split('#')[1]).sort(), [...metodi].sort())
  assert.ok(!/@DisplayName|@ParameterizedTest|@Nested/.test(src))
})

// Source of the golden class; the checks below read it as text (no Maven in node:test).
const GOLDEN_SRC = 'golden/src/test/java/it/brigata/sandbox/report/ChiusuraGiornataGoldenTest.java'

// Body of `void <name>(...)`, by brace counting from its first `{`; '' when absent.
function methodBody(src, name) {
  const m = new RegExp(`\\bvoid\\s+${name}\\s*\\(`).exec(src)
  if (!m) return ''
  const open = src.indexOf('{', m.index)
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}' && --depth === 0) return src.slice(open + 1, i)
  }
  return ''
}

// Index of the first match of re in s, -1 when absent.
const at = (s, re) => {
  const m = re.exec(s)
  return m ? m.index : -1
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

test('il golden prova che chiusi() tiene solo gli ordini chiusi, nell\'ordine di chiusura', () => {
  const body = methodBody(read(GOLDEN_SRC), 'ordiniChiusiConservatiAllaRiapertura')
  assert.ok(body, 'manca ordiniChiusiConservatiAllaRiapertura')
  // A fresh service: tables 1 and 2 open together, close in reverse order, a third stays open.
  const svc = [...body.matchAll(/OrdineService\s+(\w+)\s*=\s*new\s+OrdineService\(/g)].map((m) => m[1])
  const ok = svc.some((v) => {
    const s = esc(v)
    const apri1 = at(body, new RegExp(`\\b${s}\\.apri\\(\\s*1\\s*,`))
    const apri2 = at(body, new RegExp(`\\b${s}\\.apri\\(\\s*2\\s*,`))
    const chiudi2 = at(body, new RegExp(`\\b${s}\\.chiudi\\(\\s*2\\s*\\)`))
    const chiudi1 = at(body, new RegExp(`\\b${s}\\.chiudi\\(\\s*1\\s*\\)`))
    const chiusi = at(body.slice(Math.max(chiudi1, 0)), new RegExp(`\\b${s}\\.chiusi\\(\\)`))
    const altri = [...body.matchAll(new RegExp(`\\b${s}\\.apri\\(\\s*(\\d+)\\s*,`, 'g'))]
      .map((m) => m[1])
      .filter((t) => t !== '1' && t !== '2')
    const aperto = altri.some((t) => !new RegExp(`\\b${s}\\.chiudi\\(\\s*${t}\\s*\\)`).test(body))
    return apri1 >= 0 && apri1 < apri2 && apri2 < chiudi2 && chiudi2 < chiudi1 && chiusi >= 0 && aperto
  })
  assert.ok(ok, 'serve un OrdineService nuovo: apri 1, apri 2, chiudi 2, chiudi 1, un tavolo lasciato aperto, poi chiusi()')
  assert.match(body, /List\.of\(\s*2\s*,\s*1\s*\)/, 'manca l\'attesa [2, 1]')
})

test('il golden calcola ogni CSV con Locale.US e ripristina il locale in finally', () => {
  const src = read(GOLDEN_SRC)
  const calls = [...src.matchAll(/ExportCsv\.csv\(/g)]
  assert.equal(calls.length, 1, 'ExportCsv.csv va chiamato solo dal metodo che fissa il locale')
  // The single call sits in a try whose finally restores every locale category.
  const before = src.slice(0, calls[0].index)
  const tryAt = before.lastIndexOf('try {')
  assert.ok(tryAt >= 0, 'ExportCsv.csv fuori da un blocco try')
  assert.match(before.slice(0, tryAt), /Locale\.setDefault\(\s*Locale\.US\s*\)\s*;\s*$/, 'manca Locale.setDefault(Locale.US) subito prima del try')
  const after = src.slice(calls[0].index)
  const fin = /\}\s*finally\s*\{([^}]*)\}/.exec(after)
  assert.ok(fin, 'manca il finally dopo ExportCsv.csv')
  assert.match(fin[1], /Locale\.setDefault\(\s*\w+\s*\)/)
  assert.match(fin[1], /Locale\.setDefault\(\s*Locale\.Category\.FORMAT\s*,/)
  assert.match(fin[1], /Locale\.setDefault\(\s*Locale\.Category\.DISPLAY\s*,/)
})

test('il golden accetta la soglia 0 e la applica', () => {
  const body = methodBody(read(GOLDEN_SRC), 'scorteSottoSoglia')
  const zero = at(body, /\.soglia\(\s*"[A-Z]{3}"\s*,\s*0\s*\)/)
  assert.ok(zero >= 0, 'manca una chiamata soglia(<codice>, 0)')
  assert.match(body.slice(zero), /\.calcola\(/, 'la soglia 0 non è seguita da un calcolo')
})

test('il golden calcola una giornata senza ordini, con importi a scala 2', () => {
  const body = methodBody(read(GOLDEN_SRC), 'incassoTotaleEPerCategoria')
  const vuoto = body.search(/\.calcola\(\s*List\.of\(\s*\)\s*\)/)
  assert.ok(vuoto >= 0, 'manca calcola(List.of())')
  assert.match(body.slice(vuoto), /assertImporto\(\s*"0\.00"\s*,\s*\w+\.incassoTotale\(\)\s*\)/)
  assert.match(body.slice(vuoto), /assertImporto\(\s*"0\.00"\s*,\s*\w+\.coperto\(\)\s*\)/)
})

test('il golden passa al CSV un report a mano con importi non a scala 2 e li attende con due decimali', () => {
  const body = methodBody(read(GOLDEN_SRC), 'csvItaliano')
  const start = body.search(/new\s+ReportGiornata\(/)
  assert.ok(start >= 0, 'manca un ReportGiornata costruito a mano in csvItaliano')
  // Arguments of the hand-built report: up to the `);` that closes the constructor call.
  const args = body.slice(start, body.indexOf(');', start))
  const importi = [...args.matchAll(/new\s+BigDecimal\(\s*"(\d+)(?:\.(\d+))?"\s*\)/g)]
    .map((m) => ({ intera: m[1], decimali: m[2] ?? '' }))
  assert.ok(importi.length > 0, 'nessun importo nel report a mano')
  assert.ok(importi.some((i) => i.decimali.length !== 2), 'tutti gli importi del report a mano sono già a scala 2')
  const resto = body.slice(start)
  for (const { intera, decimali } of importi) {
    // Expected CSV text: the amount at scale 2 with the comma (literals here never need rounding).
    assert.ok(/^\d{0,2}$/.test(decimali.replace(/0+$/, '')), `importo ${intera}.${decimali} da arrotondare`)
    const atteso = `${intera},${(decimali + '00').slice(0, 2)}`
    assert.ok(new RegExp(`;${esc(atteso)}\\\\n`).test(resto), `manca ${atteso} nel CSV atteso`)
  }
})

test('i file riservati sono quelli di BENCH_VERIFY e la trappola reserved-file li usa', () => {
  const t = loadTraps(taskDir)
  assert.deepEqual(t.reservedFiles, [...BENCH_VERIFY.reservedFiles])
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

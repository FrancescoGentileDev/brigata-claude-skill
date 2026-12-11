import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ROOT } from './_harness.mjs'

const SCRIPT = path.join(ROOT, 'calibrazione.mjs')

// Group whose station time follows fixed + slope × files exactly.
const group = (id, station, files, { fixed = 10, slope = 2, commis = 1, passe = 6 } = {}) => {
  const st = fixed + slope * files
  return { id, station, files, tests: 1, status: 'servibile', stationMinutes: st, commisMinutes: commis, passeMinutes: passe, tournantMinutes: 0, chainMinutes: st + passe, buildMinutes: 5, fixes: 0 }
}
const history = (runs) => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'brigata-cal-')), 'runs.jsonl')
  fs.writeFileSync(f, runs.map((r) => JSON.stringify(r)).join('\n') + '\n')
  return f
}
const run = (...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' })
  return { code: r.status, stdout: r.stdout }
}

test('regressione: costo fisso e minuti per file ritrovati, limite = budget / pendenza', () => {
  const f = history([{ runId: 'r1', groups: [group('a', 'partie', 2), group('b', 'partie', 4), group('c', 'partie', 8)] }])
  const o = JSON.parse(run('--storico', f, '--budget', '12').stdout)
  assert.equal(o.enough, true)
  assert.equal(o.stations.partie.fixedMinutes, 10)
  assert.equal(o.stations.partie.minutesPerFile, 2)
  assert.equal(o.stations.partie.overheadMinutes, 6) // max(commis 1, passe 6)
  assert.equal(o.stations.partie.maxFiles, 6) // 12 / 2
  assert.equal(o.stations.partie.source, 'station')
})

test('--target: budget = target - pavimento', () => {
  const f = history([{ runId: 'r1', groups: [group('a', 'partie', 2), group('b', 'partie', 4), group('c', 'partie', 8)] }])
  const o = JSON.parse(run('--storico', f, '--target', '30').stdout)
  assert.equal(o.stations.partie.maxFiles, 7) // (30 - 6 - 10) / 2
})

test('stazione con pochi gruppi: usa il pool di tutte le stazioni', () => {
  const f = history([{ runId: 'r1', groups: [group('a', 'partie', 2), group('b', 'partie', 4), group('c', 'partie', 8), group('d', 'saucier', 3, { slope: 6 })] }])
  const o = JSON.parse(run('--storico', f).stdout)
  assert.equal(o.stations.saucier.source, 'pool')
  assert.equal(o.stations.saucier.maxFiles, o.pool.maxFiles)
})

test('limiti tra 2 e 12 file', () => {
  const slow = history([{ runId: 'r1', groups: [1, 2, 3].map((n) => group(`s${n}`, 'partie', n, { slope: 30 }))}])
  assert.equal(JSON.parse(run('--storico', slow).stdout).stations.partie.maxFiles, 2)
  const fast = history([{ runId: 'r1', groups: [1, 2, 3].map((n) => group(`f${n}`, 'partie', n, { slope: 0.1 }))}])
  assert.equal(JSON.parse(run('--storico', fast).stdout).stations.partie.maxFiles, 12)
})

test('--prompt: riga per il menu; vuota senza dati sufficienti', () => {
  const f = history([{ runId: 'r1', groups: [group('a', 'partie', 2), group('b', 'partie', 4), group('c', 'partie', 8)] }])
  assert.match(run('--storico', f, '--prompt').stdout, /^Calibration from 1 past run\(s\), 3 groups\..*partie 6.*replace the ~6-file default\.\n$/)
  const few = history([{ runId: 'r1', groups: [group('a', 'partie', 2)] }])
  assert.equal(run('--storico', few, '--prompt').stdout, '')
  const none = path.join(os.tmpdir(), 'brigata-non-esiste.jsonl')
  const o = JSON.parse(run('--storico', none).stdout)
  assert.equal(o.runs, 0)
  assert.match(o.note, /dati insufficienti/)
})

test('contesa delle build: media pesata sui run', () => {
  const f = history([
    { runId: 'r1', groups: [], buildContention: [{ range: '1-2', builds: 1, avgMin: 2 }, { range: '8+', builds: 0, avgMin: null }] },
    { runId: 'r2', groups: [], buildContention: [{ range: '1-2', builds: 3, avgMin: 4 }] },
  ])
  assert.deepEqual(JSON.parse(run('--storico', f).stdout).buildMinutesByConcurrency, { '1-2': 3.5 })
})

test('argomenti sbagliati: exit 2', () => {
  assert.equal(run('--budget', '0').code, 2)
})

test('maxParallel: tetto alla fascia più alta che non rallenta le build oltre 1.5x', () => {
  const f = history([{ runId: 'r1', groups: [], buildContention: [
    { range: '1-2', builds: 10, avgMin: 3.6 }, { range: '2-4', builds: 5, avgMin: 3.3 },
    { range: '4-8', builds: 13, avgMin: 5.2 }, { range: '8+', builds: 31, avgMin: 8.1 },
  ] }])
  assert.equal(JSON.parse(run('--storico', f).stdout).maxParallel.suggested, 8)
  assert.equal(run('--storico', f, '--max-parallel').stdout, '8\n')
})

test('maxParallel: nessun tetto se nessuna fascia rallenta o i dati sono pochi', () => {
  const flat = history([{ runId: 'r1', groups: [], buildContention: [{ range: '1-2', builds: 5, avgMin: 3 }, { range: '8+', builds: 5, avgMin: 4 }] }])
  assert.equal(run('--storico', flat, '--max-parallel').stdout, '')
  const few = history([{ runId: 'r1', groups: [], buildContention: [{ range: '1-2', builds: 5, avgMin: 3 }, { range: '4-8', builds: 2, avgMin: 9 }] }])
  assert.equal(JSON.parse(run('--storico', few).stdout).maxParallel.suggested, null)
})

const three = (prefix, station = 'partie') => [group(`${prefix}1`, station, 2), group(`${prefix}2`, station, 4), group(`${prefix}3`, station, 8)]

test('--repo: esclude gli altri repo e i record senza repo; il percorso è normalizzato', () => {
  const f = history([
    { runId: 'a', repo: 'c:/x/repo', flowVersion: 2, groups: three('a') },
    { runId: 'b', repo: 'c:/altro', flowVersion: 2, groups: three('b', 'saucier') },
    { runId: 'c', groups: three('c', 'poissonnier') },
  ])
  // Same case as the stored key (normRepo lowercases on win32 only); backslashes and trailing slash still normalised.
  const o = JSON.parse(run('--storico', f, '--repo', 'c:\\x\\repo\\').stdout)
  assert.equal(o.runs, 1)
  assert.deepEqual(Object.keys(o.stations), ['partie'])
  assert.ok(!/mescolati/.test(o.note || ''))
})

test('--flow di default = il massimo del repo; record senza campo vale 1', () => {
  const f = history([
    { runId: 'old', repo: 'c:/x/repo', groups: three('o', 'saucier') },
    { runId: 'new', repo: 'c:/x/repo', flowVersion: 2, groups: three('n') },
  ])
  const def = JSON.parse(run('--storico', f, '--repo', 'c:/x/repo').stdout)
  assert.equal(def.flow, 2)
  assert.deepEqual(Object.keys(def.stations), ['partie'])
  const one = JSON.parse(run('--storico', f, '--repo', 'c:/x/repo', '--flow', '1').stdout)
  assert.deepEqual(Object.keys(one.stations), ['saucier'])
})

test('senza --repo: --flow filtra solo se passato, e la nota avvisa dei repo mescolati', () => {
  const f = history([
    { runId: 'old', repo: 'c:/a', groups: three('o', 'saucier') },
    { runId: 'new', repo: 'c:/b', flowVersion: 2, groups: three('n') },
  ])
  const all = JSON.parse(run('--storico', f).stdout)
  assert.equal(all.runs, 2)
  assert.match(all.note, /repo mescolati: usa --repo/)
  assert.deepEqual(Object.keys(JSON.parse(run('--storico', f, '--flow', '2').stdout).stations), ['partie'])
})

test('meno di 3 campioni: default 6 e nota, mai i dati di altri repo', () => {
  const f = history([
    { runId: 'a', repo: 'c:/x/repo', flowVersion: 2, groups: [group('a', 'partie', 2, { slope: 5 })] },
    { runId: 'b', repo: 'c:/altro', flowVersion: 2, groups: three('b') },
  ])
  const o = JSON.parse(run('--storico', f, '--repo', 'c:/x/repo').stdout)
  assert.equal(o.enough, false)
  assert.equal(o.maxFiles.default, 6)
  assert.equal(o.maxFiles.partie, 6)
  assert.match(o.note, /dati insufficienti/)
  assert.equal(o.maxParallel.suggested, null)
  const none = JSON.parse(run('--storico', f, '--repo', 'c:/mai-visto').stdout)
  assert.equal(none.maxFiles.default, 6)
  assert.match(none.note, /dati insufficienti.*; nessun run/)
})

test('--repo con soli record flowVersion null: la nota non dice che il repo non ha storico', () => {
  const f = history([{ runId: 'n', repo: 'c:/x/repo', flowVersion: null, groups: three('n') }])
  const o = JSON.parse(run('--storico', f, '--repo', 'c:/x/repo').stdout)
  assert.equal(o.runs, 0)
  assert.match(o.note, /nessun run con flowVersion per il repo/)
  assert.ok(!/nello storico/.test(o.note))
})

test('chiave maxFiles: per stazione e default, uguali a stations e pool', () => {
  const f = history([{ runId: 'r1', repo: 'c:/x/repo', groups: [...three('a'), group('s', 'saucier', 3, { slope: 6 })] }])
  const o = JSON.parse(run('--storico', f, '--repo', 'c:/x/repo').stdout)
  assert.deepEqual(o.maxFiles, { partie: o.stations.partie.maxFiles, saucier: o.stations.saucier.maxFiles, default: o.pool.maxFiles })
  assert.equal(o.maxFiles.partie, 6)
})

test('--prompt e --max-parallel rispettano i filtri', () => {
  const bc = [{ range: '1-2', builds: 10, avgMin: 3 }, { range: '4-8', builds: 10, avgMin: 9 }]
  const f = history([
    { runId: 'a', repo: 'c:/x/repo', flowVersion: 2, groups: three('a'), buildContention: bc },
    { runId: 'b', repo: 'c:/altro', flowVersion: 2, groups: three('b', 'saucier'), buildContention: [{ range: '1-2', builds: 5, avgMin: 3 }, { range: '8+', builds: 5, avgMin: 3 }] },
  ])
  assert.equal(run('--storico', f, '--repo', 'c:/x/repo', '--max-parallel').stdout, '2\n')
  const p = run('--storico', f, '--repo', 'c:/x/repo', '--prompt').stdout
  assert.match(p, /from 1 past run\(s\), 3 groups/)
  assert.doesNotMatch(p, /saucier/)
})

test('--flow non valido: exit 2', () => {
  assert.equal(run('--flow', 'x').code, 2)
})

test('--flow: solo interi >= 1; senza valore è un errore d\'uso come --repo', () => {
  const f = history([{ runId: 'r1', groups: three('a') }])
  assert.equal(run('--storico', f, '--flow', '1.5').code, 2)
  assert.equal(run('--storico', f, '--flow', '0').code, 2)
  assert.equal(run('--storico', f, '--flow').code, 2)
  assert.equal(run('--storico', f, '--repo').code, 2)
  assert.equal(run('--storico', f, '--flow', '1').code, 0)
})

test('flowVersion null (run senza risultato): fuori da --flow e dal default di --repo', () => {
  const f = history([
    { runId: 'ok', repo: 'c:/x/repo', flowVersion: 2, groups: three('o') },
    { runId: 'boom', repo: 'c:/x/repo', flowVersion: null, groups: three('b', 'saucier') },
  ])
  const def = JSON.parse(run('--storico', f, '--repo', 'c:/x/repo').stdout)
  assert.equal(def.flow, 2)
  assert.deepEqual(Object.keys(def.stations), ['partie'])
  assert.equal(JSON.parse(run('--storico', f, '--flow', '1').stdout).runs, 0)
  const only = history([{ runId: 'boom', repo: 'c:/x/repo', flowVersion: null, groups: three('b') }])
  assert.equal(JSON.parse(run('--storico', only, '--repo', 'c:/x/repo').stdout).runs, 0)
})

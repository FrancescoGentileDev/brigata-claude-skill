#!/usr/bin/env node
// Brigata: turns the run history (analisi-run.mjs --save) into group-size limits for the menu.
// The slowest group gates the whole Linea. From past runs: a group costs a floor (station fixed cost +
// commis/passe after it) plus minutes per file. The floor is paid by every group anyway; the limit caps the
// per-file work so that groups stay balanced.
//
// Usage:
//   node calibrazione.mjs [--storico <file>] [--repo <path>] [--flow <n>] [--budget <minutes> | --target <minutes>] [--prompt]
//   --storico  history file; default $BRIGATA_STORICO or ~/.claude/brigata-storico/runs.jsonl
//   --repo     only runs of this repo (compared with normRepo); records without repo never match
//   --flow     only runs with this flowVersion (a record without the field counts as 1); with --repo the
//              default is the highest flowVersion among that repo's records; without --repo it filters only if given
//   --budget   minutes of per-file work allowed per group on top of the floor, default 12
//   --target   alternative: wanted total chain duration per group; budget = target - floor
//   --prompt   print only the line for menu.js args.calibration (empty if data is insufficient)
//   --max-parallel  print only the suggested servizio.js args.maxParallel (empty = no cap suggested)
// Exit code: 0 always (no history = defaults), 2 usage error.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { normRepo } from './comune.mjs'

const argv = process.argv.slice(2)
const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined }
const file = opt('--storico') || process.env.BRIGATA_STORICO || path.join(os.homedir(), '.claude', 'brigata-storico', 'runs.jsonl')
const target = opt('--target') !== undefined ? Number(opt('--target')) : null
const budget = Number(opt('--budget') || 12)
const repoArg = opt('--repo')
const flowArg = opt('--flow')
if ((argv.includes('--repo') && !repoArg) || (argv.includes('--flow') && !flowArg) || (flowArg !== undefined && !(Number.isInteger(Number(flowArg)) && Number(flowArg) >= 1))) { console.error('--repo: percorso; --flow: intero >= 1'); process.exit(2) }
if ((target !== null && !(target > 0)) || !(budget > 0)) { console.error('--budget e --target: minuti > 0'); process.exit(2) }

const MIN_SAMPLES = 3 // fewer groups than this for a station: use the pool of all stations
const DEFAULT_MAX_FILES = 6
const allRuns = fs.existsSync(file)
  ? fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l))
  : []

// Filters: --repo keeps only that repo's records (never the ones without repo); the flowVersion filter
// applies with --flow, or by default with --repo (the highest flowVersion of that repo). Never other repos' data.
const notes = []
const repoKey = repoArg ? normRepo(repoArg) : null
// Missing field (old record) = 1; null (run without result) = no version: matches no flow.
const flowOf = (r) => (r.flowVersion === undefined ? 1 : r.flowVersion)
let runs = repoKey ? allRuns.filter((r) => r.repo && normRepo(r.repo) === repoKey) : allRuns
const repoRuns = runs.length
let flow = flowArg !== undefined ? Number(flowArg) : null
const versions = runs.map(flowOf).filter((v) => v !== null)
if (repoKey && flow === null) {
  runs = runs.filter((r) => flowOf(r) !== null) // no version = out of the repo default
  if (versions.length) flow = Math.max(...versions)
}
if (flow !== null) runs = runs.filter((r) => flowOf(r) === flow)
if (repoKey && !runs.length) notes.push(`nessun run${repoRuns && flow === null ? ' con flowVersion' : ' nello storico'} per il repo ${repoKey}${flow !== null ? ` con flowVersion ${flow}` : ''}`)
if (!repoKey) notes.push('repo mescolati: usa --repo')

const median = (xs) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const r1 = (x) => (x === null ? null : Math.round(x * 10) / 10)

// Usable samples: groups that reached the end of the chain with timings and at least one file.
const samples = runs.flatMap((r) => (r.groups || []).map((g) => ({ ...g, runId: r.runId })))
  .filter((g) => g.chainMinutes !== null && g.stationMinutes !== null && g.files > 0)

// Station time = fixed cost (worktree, first build) + slope × files: least squares over the samples.
// Same file count everywhere (no spread): no fixed cost, slope = median minutes per file.
const fit = (gs) => {
  const xs = gs.map((g) => g.files)
  const ys = gs.map((g) => g.stationMinutes)
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length
  const my = ys.reduce((a, b) => a + b, 0) / ys.length
  const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0)
  if (gs.length < MIN_SAMPLES || sxx === 0) return { fixed: 0, slope: median(gs.map((g) => g.stationMinutes / g.files)) }
  const slope = Math.max(0.5, xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / sxx)
  return { fixed: Math.max(0, my - slope * mx), slope }
}
// After the station, commis and passe run in parallel: the chain waits for the slower of the two
// (plus the tournant when one was needed). After a test fix the passe waits for green tests: for those
// groups the max underestimates, but they are the unlucky ones and the fixes count shows them. Runs before 2026-12-10 had them in series with builds in the
// passe: for those this is an overestimate, which keeps the limits conservative.
const overheadOf = (g) => Math.max(g.commisMinutes || 0, g.passeMinutes || 0) + (g.tournantMinutes || 0)
const stats = (gs) => {
  const f = fit(gs)
  return {
    groups: gs.length,
    fixedMinutes: r1(f.fixed),
    minutesPerFile: r1(f.slope),
    overheadMinutes: r1(median(gs.map(overheadOf))),
    chainMinutes: r1(median(gs.map((g) => g.chainMinutes))),
    fixesPerGroup: r1(median(gs.map((g) => g.fixes || 0))),
  }
}
const maxFiles = (s) => {
  if (!s.minutesPerFile) return DEFAULT_MAX_FILES
  const work = target !== null ? target - s.overheadMinutes - s.fixedMinutes : budget
  const n = Math.floor(work / s.minutesPerFile)
  return Math.min(12, Math.max(2, n))
}

const pool = stats(samples)
const enough = pool.groups >= MIN_SAMPLES
// Not enough data: the default, never a fit on one or two groups.
const poolMax = enough ? maxFiles(pool) : DEFAULT_MAX_FILES
const stations = {}
for (const st of [...new Set(samples.map((g) => g.station))].sort()) {
  const s = stats(samples.filter((g) => g.station === st))
  const own = s.groups >= MIN_SAMPLES
  stations[st] = { ...s, source: own ? 'station' : 'pool', maxFiles: own ? maxFiles(s) : poolMax }
}
const slowest = [...samples].sort((a, b) => b.chainMinutes - a.chainMinutes).slice(0, 3)
  .map((g) => ({ id: g.id, station: g.station, files: g.files, chainMinutes: g.chainMinutes }))

// Build duration by contention, pooled over runs (weighted by build count).
const contention = {}
for (const r of runs) {
  for (const b of r.buildContention || []) {
    if (!b.builds || b.avgMin === null) continue
    const c = contention[b.range] || (contention[b.range] = { builds: 0, total: 0 })
    c.builds += b.builds
    c.total += b.builds * b.avgMin
  }
}
const buildMinutes = Object.fromEntries(Object.entries(contention).map(([k, v]) => [k, r1(v.total / v.builds)]))

// Cap on build-running agents for the servizio. A build that runs slower lengthens every group chain, so the
// cap is the top of the highest contention range whose builds stay within SLOWDOWN of the least contended
// range. Only ranges with MIN_BUILDS builds count. Open range ("8+") still acceptable, or too little data: no cap.
const SLOWDOWN = 1.5
const MIN_BUILDS = 3
const ranges = Object.entries(contention)
  .filter(([, v]) => v.builds >= MIN_BUILDS)
  .map(([range, v]) => ({ range, lo: Number(range.split(/[-+]/)[0]), hi: range.endsWith('+') ? null : Number(range.split('-')[1]), avgMin: v.total / v.builds }))
  .sort((a, b) => a.lo - b.lo)
const maxParallel = (() => {
  if (ranges.length < 2) return { suggested: null, reason: `dati insufficienti: servono almeno 2 fasce con ${MIN_BUILDS} build` }
  const base = ranges[0].avgMin
  const ok = ranges.filter((r) => r.avgMin <= base * SLOWDOWN)
  const top = ok[ok.length - 1]
  const firstSlow = ranges.find((r) => r.avgMin > base * SLOWDOWN)
  if (!firstSlow || top.hi === null) return { suggested: null, reason: `nessuna fascia rallenta le build oltre ${SLOWDOWN}x: nessun tetto` }
  return {
    suggested: top.hi,
    reason: `build ${r1(base)} min con ${ranges[0].range} in parallelo, ${r1(top.avgMin)} con ${top.range}, ${r1(firstSlow.avgMin)} con ${firstSlow.range} (oltre ${SLOWDOWN}x)`,
  }
})()

const prompt = enough
  ? [
    `Calibration from ${runs.length} past run(s), ${pool.groups} groups. The slowest group gates the line: keep groups balanced.`,
    `Max files per group, tests included: ${Object.entries(stations).map(([k, v]) => `${k} ${v.maxFiles}`).join(', ')}; other stations ${poolMax}.`,
    `Past fit: group chain ~ ${r1(pool.fixedMinutes + pool.overheadMinutes)} min floor + ${pool.minutesPerFile} min per file.`,
    `Slowest past groups: ${slowest.map((g) => `${g.station} ${g.files} files ${g.chainMinutes} min`).join('; ')}.`,
    'These limits replace the ~6-file default.',
  ].join(' ')
  : ''

if (argv.includes('--max-parallel')) {
  process.stdout.write(maxParallel.suggested ? `${maxParallel.suggested}\n` : '')
  process.exit(0)
}
if (argv.includes('--prompt')) {
  process.stdout.write(prompt ? `${prompt}\n` : '')
  process.exit(0)
}
if (!enough) notes.unshift(`dati insufficienti (${pool.groups} gruppi, servono ${MIN_SAMPLES}): resta il default di ${DEFAULT_MAX_FILES} file`)
console.log(JSON.stringify({
  storico: file,
  repo: repoKey,
  flow,
  runs: runs.length,
  budget: target !== null ? null : budget,
  target,
  enough,
  note: notes.length ? notes.join('; ') : null,
  pool: { ...pool, maxFiles: poolMax },
  stations,
  // Arg maxFiles of menu and servizio: per station, plus the default for the others.
  maxFiles: { ...Object.fromEntries(Object.entries(stations).map(([k, v]) => [k, v.maxFiles])), default: poolMax },
  slowest,
  buildMinutesByConcurrency: buildMinutes,
  maxParallel,
  prompt,
}, null, 1))

#!/usr/bin/env node
// Brigata: post-run analysis of a Workflow run (menu or servizio).
// Where the time went: per agent, per phase, per group chain, build minutes and build contention.
//
// Usage:
//   node analisi-run.mjs <runId | path/to/wf_xxx.json> [--build <regex>] [--json] [--save [--storico <file>]]
//   --build    regex matched against Bash/PowerShell commands to count as builds; default \bmvnd?\b|\bgradlew?\b
//   --json     machine-readable output instead of tables
//   --save     append (or replace) this run in the history read by calibrazione.mjs
//   --storico  history file; default $BRIGATA_STORICO or ~/.claude/brigata-storico/runs.jsonl
// Reads ~/.claude/projects/*/<session>/workflows/<runId>.json and subagents/workflows/<runId>/agent-*.jsonl.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const argv = process.argv.slice(2)
const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined }
const VALUED = ['--build', '--storico']
const target = argv.find((a, i) => !a.startsWith('--') && !(i > 0 && VALUED.includes(argv[i - 1])))
if (!target) { console.error('uso: node analisi-run.mjs <runId | wf_xxx.json> [--build <regex>] [--json] [--save [--storico <file>]]'); process.exit(2) }
const BUILD = new RegExp(opt('--build') || '\\bmvnd?\\b|\\bgradlew?\\b')

// ---------- locate run files ----------
const findRunJson = (id) => {
  if (fs.existsSync(id)) return path.resolve(id)
  const root = path.join(os.homedir(), '.claude', 'projects')
  for (const proj of fs.readdirSync(root)) {
    const pdir = path.join(root, proj)
    if (!fs.statSync(pdir).isDirectory()) continue
    for (const sess of fs.readdirSync(pdir)) {
      const f = path.join(pdir, sess, 'workflows', `${id}.json`)
      if (fs.existsSync(f)) return f
    }
  }
  return null
}
const runJson = findRunJson(target)
if (!runJson) { console.error(`run non trovato: ${target}`); process.exit(2) }
const run = JSON.parse(fs.readFileSync(runJson, 'utf8'))
const runId = run.runId || path.basename(runJson, '.json')
const agentsDir = path.join(path.dirname(path.dirname(runJson)), 'subagents', 'workflows', runId)
if (!fs.existsSync(agentsDir)) { console.error(`cartella agenti non trovata: ${agentsDir}`); process.exit(2) }

const T = (s) => new Date(s).getTime() / 1000
const hhmm = (t) => new Date(t * 1000).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })
const min = (s) => Math.round(s / 6) / 10

// ---------- per agent ----------
const agents = []
for (const f of fs.readdirSync(agentsDir).filter((x) => /^agent-.*\.jsonl$/.test(x))) {
  const metaFile = path.join(agentsDir, f.replace(/\.jsonl$/, '.meta.json'))
  const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : {}
  const msgs = new Map() // message id → {model, usage}: streamed lines repeat the same id
  const pending = new Map()
  const builds = []
  const advisorIds = new Set()
  const models = {}
  let t0 = Infinity
  let t1 = -Infinity
  for (const line of fs.readFileSync(path.join(agentsDir, f), 'utf8').split('\n')) {
    if (!line.trim()) continue
    let o
    try { o = JSON.parse(line) } catch { continue }
    const ts = o.timestamp ? T(o.timestamp) : null
    if (ts) { t0 = Math.min(t0, ts); t1 = Math.max(t1, ts) }
    const m = o.message || {}
    if (o.type === 'assistant' && m.id) {
      msgs.set(m.id, { model: m.model, usage: m.usage || {} })
      for (const c of Array.isArray(m.content) ? m.content : []) {
        if (c.type === 'server_tool_use' && c.name === 'advisor') advisorIds.add(c.id)
        if (c.type === 'tool_use') {
          const cmd = String((c.input && (c.input.command || '')) || '')
          if (BUILD.test(cmd)) pending.set(c.id, { start: ts, cmd })
        }
      }
    }
    if (o.type === 'user' && Array.isArray(m.content)) {
      for (const c of m.content) {
        if (c.type === 'tool_result' && pending.has(c.tool_use_id)) {
          const b = pending.get(c.tool_use_id)
          pending.delete(c.tool_use_id)
          // The commis checker carries the build command after `--` but runs it only when the station's
          // reports cannot be reused: its JSON says which (source "reports" = no build).
          const text = typeof c.content === 'string' ? c.content : JSON.stringify(c.content || '')
          if (/verifica-report\.mjs/.test(b.cmd) && /\\?"source\\?":\s*\\?"reports/.test(text)) continue
          builds.push({ start: b.start, end: ts, cmd: b.cmd })
        }
      }
    }
  }
  const tok = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, advisorIn: 0, advisorOut: 0 }
  let turns = 0
  for (const { model, usage: u } of msgs.values()) {
    if (model) models[model] = (models[model] || 0) + 1
    turns++
    tok.input += u.input_tokens || 0
    tok.cacheRead += u.cache_read_input_tokens || 0
    tok.cacheWrite += u.cache_creation_input_tokens || 0
    tok.output += u.output_tokens || 0
    for (const it of u.iterations || []) {
      if (it && it.type === 'advisor_message') { tok.advisorIn += it.input_tokens || 0; tok.advisorOut += it.output_tokens || 0 }
    }
  }
  // Actual model = most used, advisor excluded (its messages carry the advisor model).
  const actual = Object.entries(models).sort((a, b) => b[1] - a[1]).map(([k]) => k)
  agents.push({
    label: meta.description || f,
    phase: meta.workflowPhase || '?',
    agentType: meta.agentType,
    requested: meta.model,
    model: actual[0] || '?',
    start: t0,
    end: t1,
    secs: t1 - t0,
    turns,
    builds,
    buildSecs: builds.reduce((s, b) => s + (b.end - b.start), 0),
    advisorCalls: advisorIds.size,
    tok,
  })
}
agents.sort((a, b) => a.start - b.start)
if (!agents.length) { console.error('nessun agente nel run'); process.exit(1) }

// ---------- build contention: mean concurrent builds during each build ----------
const allBuilds = agents.flatMap((a) => a.builds.map((b) => ({ ...b, agent: a.label })))
for (const b of allBuilds) {
  const span = Math.max(1, b.end - b.start)
  let overlap = 0
  for (const o of allBuilds) overlap += Math.max(0, Math.min(b.end, o.end) - Math.max(b.start, o.start))
  b.concurrency = overlap / span // includes itself
}
const buckets = [[1, 2], [2, 4], [4, 8], [8, 1e9]].map(([lo, hi]) => {
  const xs = allBuilds.filter((b) => b.concurrency >= lo && b.concurrency < hi)
  return { range: hi > 1e8 ? `${lo}+` : `${lo}-${hi}`, builds: xs.length, avgMin: xs.length ? min(xs.reduce((s, b) => s + b.end - b.start, 0) / xs.length) : null }
})
let maxConc = 0
for (const p of allBuilds.flatMap((b) => [b.start, b.end])) {
  maxConc = Math.max(maxConc, allBuilds.filter((b) => b.start <= p && b.end > p).length)
}

// ---------- phases ----------
const phases = []
for (const a of agents) {
  let p = phases.find((x) => x.phase === a.phase)
  if (!p) phases.push(p = { phase: a.phase, agents: 0, start: a.start, end: a.end, buildSecs: 0 })
  p.agents++
  p.start = Math.min(p.start, a.start)
  p.end = Math.max(p.end, a.end)
  p.buildSecs += a.buildSecs
}

// ---------- group chains (servizio Linea): station → commis + passe → tournant ----------
const groupOf = (label) => {
  let m
  if ((m = /^commis:test:([^:]+):/.exec(label))) return m[1]
  if (/^passe:[^:]+:r\d+$/.test(label)) return null // menu cold-review lens, not a servizio group
  if ((m = /^(?:passe|tournant):([^:]+)(?::.*)?$/.exec(label))) return m[1]
  if ((m = /^(?:partie|poissonnier|saucier|patissier):([^:]+)$/.exec(label))) return m[1]
  return null
}
const chains = {}
for (const a of agents) {
  const g = groupOf(a.label)
  if (!g) continue
  const c = chains[g] || (chains[g] = { group: g, start: a.start, end: a.end, agents: 0, buildSecs: 0, steps: [], roleSecs: {}, stationCalls: 0 })
  c.start = Math.min(c.start, a.start)
  c.end = Math.max(c.end, a.end)
  c.agents++
  c.buildSecs += a.buildSecs
  const head = a.label.split(':')[0]
  const role = ['commis', 'passe', 'tournant'].includes(head) ? head : 'station'
  c.roleSecs[role] = (c.roleSecs[role] || 0) + a.secs
  if (role === 'station') c.stationCalls++
  c.steps.push(`${head} ${min(a.secs)}`)
}
const chainList = Object.values(chains).sort((a, b) => (b.end - b.start) - (a.end - a.start))

// ---------- totals ----------
const sum = (f) => agents.reduce((s, a) => s + f(a), 0)
const totals = {
  runId,
  workflow: run.workflowName,
  status: run.status,
  minutes: run.durationMs ? min(run.durationMs / 1000) : min(agents.at(-1).end - agents[0].start),
  agents: agents.length,
  totalTokens: run.totalTokens,
  builds: allBuilds.length,
  buildAgentMinutes: min(sum((a) => a.buildSecs)),
  maxConcurrentBuilds: maxConc,
  advisorCalls: sum((a) => a.advisorCalls),
  tokens: {
    input: sum((a) => a.tok.input),
    cacheRead: sum((a) => a.tok.cacheRead),
    cacheWrite: sum((a) => a.tok.cacheWrite),
    output: sum((a) => a.tok.output),
    advisorIn: sum((a) => a.tok.advisorIn),
    advisorOut: sum((a) => a.tok.advisorOut),
  },
}

// ---------- history: one record per run, joined with the plan (station, complexity, files, tests) ----------
// Lives outside the skill repo: group names and timings are project data.
if (argv.includes('--save')) {
  const file = opt('--storico') || process.env.BRIGATA_STORICO || path.join(os.homedir(), '.claude', 'brigata-storico', 'runs.jsonl')
  const plan = (run.args && run.args.plan) || {}
  const statusOf = Object.fromEntries(((run.result && run.result.groups) || []).map((g) => [g.id, g.status]))
  const record = {
    runId,
    workflow: totals.workflow,
    task: (run.args && run.args.taskName) || null,
    date: run.timestamp || null,
    minutes: totals.minutes,
    agents: totals.agents,
    builds: totals.builds,
    buildAgentMinutes: totals.buildAgentMinutes,
    maxConcurrentBuilds: totals.maxConcurrentBuilds,
    buildContention: buckets,
    phases: phases.map((p) => ({ phase: p.phase, minutes: min(p.end - p.start) })),
    groups: (plan.groups || []).map((g) => {
      const c = chains[g.id]
      return {
        id: g.id,
        station: g.station || 'partie',
        complexity: g.complexity,
        files: (g.files || []).length,
        tests: (g.tests || []).length,
        status: statusOf[g.id] || null,
        chainMinutes: c ? min(c.end - c.start) : null,
        stationMinutes: c ? min(c.roleSecs.station || 0) : null,
        commisMinutes: c ? min(c.roleSecs.commis || 0) : null,
        passeMinutes: c ? min(c.roleSecs.passe || 0) : null,
        tournantMinutes: c ? min(c.roleSecs.tournant || 0) : null,
        buildMinutes: c ? min(c.buildSecs) : null,
        fixes: c ? Math.max(0, c.stationCalls - 1) : null,
      }
    }),
  }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const kept = fs.existsSync(file)
    ? fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() && JSON.parse(l).runId !== runId)
    : []
  fs.writeFileSync(file, [...kept, JSON.stringify(record)].join('\n') + '\n')
  console.error(`storico: ${file} (${kept.length + 1} run)`)
}

if (argv.includes('--json')) {
  console.log(JSON.stringify({ totals, phases, chains: chainList, buildContention: buckets, agents: agents.map(({ builds, ...a }) => a) }, null, 1))
  process.exit(0)
}

// ---------- tables ----------
const k = (n) => `${Math.round(n / 1000)}k`
const short = (m) => String(m).replace(/^claude-/, '')
const table = (head, rows) => {
  const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)))
  const fmt = (r) => r.map((c, i) => String(c).padEnd(w[i])).join('  ').trimEnd()
  return [fmt(head), w.map((x) => '-'.repeat(x)).join('  '), ...rows.map(fmt)].join('\n')
}
const out = []
out.push(`Run ${runId} (${totals.workflow}, ${totals.status}): ${totals.minutes} min, ${totals.agents} agenti, totalTokens ${totals.totalTokens ?? '?'}`)
out.push(`Build: ${totals.builds} esecuzioni, ${totals.buildAgentMinutes} min-agente, max ${totals.maxConcurrentBuilds} in parallelo. Advisor: ${totals.advisorCalls} chiamate.`)
out.push(`Token: input ${k(totals.tokens.input)}, cache read ${k(totals.tokens.cacheRead)}, cache write ${k(totals.tokens.cacheWrite)}, output ${k(totals.tokens.output)}, advisor in ${k(totals.tokens.advisorIn)} / out ${k(totals.tokens.advisorOut)}`)
out.push('\nFasi (orologio)')
out.push(table(['fase', 'inizio', 'fine', 'min', 'agenti', 'build min-agente'],
  phases.map((p) => [p.phase, hhmm(p.start), hhmm(p.end), min(p.end - p.start), p.agents, min(p.buildSecs)])))
if (chainList.length) {
  out.push('\nGruppi della Linea, dal più lento (catena stazione → commis e passe → tournant)')
  out.push(table(['gruppo', 'inizio', 'fine', 'min', 'build min', 'passi (min)'],
    chainList.map((c) => [c.group, hhmm(c.start), hhmm(c.end), min(c.end - c.start), min(c.buildSecs), c.steps.join(', ')])))
}
if (allBuilds.length) {
  out.push('\nDurata media delle build per contesa (build attive in media durante la build)')
  out.push(table(['in parallelo', 'build', 'min medi'], buckets.map((b) => [b.range, b.builds, b.avgMin ?? '-'])))
}
out.push('\nAgenti')
out.push(table(['inizio', 'min', 'build', 'turni', 'modello', 'richiesto', 'ctx in', 'out', 'adv', 'agente'],
  agents.map((a) => [hhmm(a.start), min(a.secs), `${a.builds.length}x ${min(a.buildSecs)}`, a.turns, short(a.model), a.requested || '-',
    k(a.tok.input + a.tok.cacheRead + a.tok.cacheWrite), k(a.tok.output), a.advisorCalls, a.label])))
console.log(out.join('\n'))

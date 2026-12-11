export const meta = {
  name: 'brigata-menu',
  description: 'Brigata: contesto, inventario, piano con gruppi per stazione e revisione a freddo; si ferma prima del codice',
  whenToUse: 'Prima fase di /brigata: produce task.md e walkthrough.md approvabili dall\'utente',
  phases: [
    { title: 'Communard', detail: 'communard sonnet/medium: pacchetto di contesto per tutta la brigata' },
    { title: 'Mise en place', detail: 'commis sonnet/low: inventario delle aree' },
    { title: 'Menu', detail: 'sous-chef opus, effort dalla taglia: piano e gruppi', model: 'opus' },
    { title: 'Scrittura', detail: 'commis sonnet/medium: task.md e walkthrough.md in parallelo dal piano' },
    { title: 'Assaggio', detail: 'passe opus/high: revisione a freddo a 3 lenti', model: 'opus' },
  ],
}

// args: { task, repo, taskDir, taskName, areas?: [{name, hint}], maxRounds?: number, agents?: {...},
//         knowledge?: string[], stations?: { <station>: { hint } }, docLanguage?: string, communard?: false }
// agents: agentType per role (Agent tool registry, e.g. ECC agents); null = default workflow subagent.
// knowledge: knowledge sources the communard summarizes; default: those named by AGENTS.md/CLAUDE.md.
// stations: project hints for assigning groups to stations (e.g. frontend path).
// docLanguage: language of human-facing documents; default: the project's language.
// calibration: group-size limits from past runs (calibrazione.mjs --prompt); replaces the ~6-file default.
// size: 'piccola' | 'media' | 'grande' (default 'media'): sous-chef effort (medium/high/xhigh) and doc length.
// scribes: false = the sous-chef writes task.md and walkthrough.md itself (old flow); default: two commis
//   write them in parallel from the structured plan, the sous-chef only decides.
// Prompts are terse English (internal channel). Logs and meta stay Italian: the user reads them.
const A = args || {}
// Bump when the agent sequence or who runs builds changes; 1 = every run stored before this constant.
const FLOW_VERSION = 2
if (!A.task || !A.repo || !A.taskDir || !A.taskName) {
  throw new Error('args richiesti: task, repo, taskDir, taskName')
}
// <check-plan>
// Pure plan check, byte-identical in menu.js and servizio.js (a test compares them; preflight extracts it).
// No fs, no git, no outer references: it must run as new Function(block + '\nreturn checkPlan')().
// opts: { reservedFiles?: string[] (globs), maxFiles?: { [station]: number, default?: number } }.
// Missing plan fields count as empty. Paths compare without leading ./ and case-insensitive.
function checkPlan(plan, opts = {}) {
  const errors = []
  const warnings = []
  const arr = (v) => (Array.isArray(v) ? v : [])
  const strip = (p) => String(p).replace(/^(\.\/)+/, '')
  const key = (p) => strip(p).toLowerCase()
  const invalid = (p) => {
    const s = String(p)
    return /^\//.test(s) || /^[A-Za-z]:/.test(s) || s.includes('\\') || s.split('/').includes('..')
  }
  // Anchored, case-insensitive glob: ** crosses /, **/ also matches zero dirs, * and ? never cross /.
  const globRe = (glob) => {
    const g = strip(glob)
    let re = ''
    for (let i = 0; i < g.length; i++) {
      const c = g[i]
      if (c === '*' && g[i + 1] === '*') {
        if (g[i + 2] === '/') { re += '(?:.*/)?'; i += 2 } else { re += '.*'; i += 1 }
      } else if (c === '*') re += '[^/]*'
      else if (c === '?') re += '[^/]'
      else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
    return new RegExp(`^${re}$`, 'i')
  }
  // Test file: listed in g.tests, a test/tests segment, or a *Test.*, *Tests.*, *IT.*, *.test.*, *.spec.* name.
  const isTest = (p, testKeys) => {
    const s = strip(p)
    if (testKeys.has(s.toLowerCase())) return true
    const segs = s.split('/')
    if (segs.slice(0, -1).some((x) => /^tests?$/i.test(x))) return true
    const name = segs[segs.length - 1]
    return /(Test|Tests|IT)\.[^/]*$/.test(name) || /\.(test|spec)\.[^/]*$/i.test(name)
  }

  const p = plan || {}
  const groups = arr(p.groups).map((g) => g || {})
  const fnd = p.foundations || {}
  const fndFiles = arr(fnd.files)
  const fndKeys = new Set(fndFiles.map(key))
  const integration = p.integration || {}
  const reserved = [...arr(opts.reservedFiles), ...arr(integration.reservedFiles)]
  const maxFiles = opts.maxFiles || {}

  // Errors, in check order.
  const seenIds = new Set()
  const dupIds = new Set()
  for (const g of groups) {
    if (seenIds.has(g.id) && !dupIds.has(g.id)) {
      dupIds.add(g.id)
      errors.push(`id di gruppo duplicato: ${g.id}`)
    }
    seenIds.add(g.id)
  }
  for (const g of groups) {
    if (!arr(g.files).length) errors.push(`gruppo senza file: ${g.id}`)
  }
  const badSeen = new Set()
  const checkPath = (x) => {
    if (invalid(x) && !badSeen.has(String(x))) {
      badSeen.add(String(x))
      errors.push(`percorso non valido: ${x}`)
    }
  }
  for (const x of [...fndFiles, ...arr(fnd.tests)]) checkPath(x)
  for (const g of groups) for (const x of [...arr(g.files), ...arr(g.tests)]) checkPath(x)

  // file key -> { path, ids } in plan order; a file listed twice in one group counts once.
  const owners = (field) => {
    const m = new Map()
    for (const g of groups) {
      for (const x of arr(g[field])) {
        const k = key(x)
        if (!m.has(k)) m.set(k, { path: strip(x), ids: [] })
        const o = m.get(k)
        if (!o.ids.includes(g.id)) o.ids.push(g.id)
      }
    }
    return m
  }
  const fileOwners = owners('files')
  for (const [k, o] of fileOwners) {
    if (o.ids.length < 2) continue
    const what = fndKeys.has(k) ? 'file delle fondamenta in più gruppi' : 'file in più gruppi'
    errors.push(`${what}: ${o.path} (${o.ids.join(', ')})`)
  }
  if (reserved.length) {
    const globs = reserved.map((r) => ({ glob: r, re: globRe(r) }))
    const checkReserved = (files, where) => {
      const seen = new Set()
      for (const x of files) {
        const k = key(x)
        if (seen.has(k)) continue
        seen.add(k)
        const hit = globs.find((r) => r.re.test(strip(x)))
        if (hit) errors.push(`file riservato: ${strip(x)} in ${where} (${hit.glob})`)
      }
    }
    checkReserved(fndFiles, 'fondamenta')
    for (const g of groups) checkReserved(arr(g.files), g.id)
  }
  for (const [, o] of owners('tests')) {
    if (o.ids.length >= 2) errors.push(`test in più gruppi: ${o.path} (${o.ids.join(', ')})`)
  }

  // Warnings: never blocking.
  const skeletons = arr(fnd.skeletons).filter(Boolean)
  for (const [k, o] of fileOwners) {
    if (!fndKeys.has(k) || o.ids.length !== 1) continue
    const id = o.ids[0]
    if (!skeletons.some((s) => s.file != null && key(s.file) === k && s.group === id)) {
      warnings.push(`fondamenta senza skeleton: ${o.path} nel gruppo ${id}`)
    }
  }
  for (const g of groups) {
    const station = g.station || 'partie'
    const m = maxFiles[station] ?? maxFiles.default ?? 6
    const n = arr(g.files).length
    if (n > m) warnings.push(`gruppo ${g.id} oltre il limite: ${n} file, massimo ${m} (${station})`)
  }
  for (const g of groups) {
    if (!Array.isArray(g.newFiles)) continue
    const files = arr(g.files)
    const n = files.length
    const testKeys = new Set(arr(g.tests).map(key))
    const newKeys = new Set(g.newFiles.map(key))
    const k = files.filter((x) => isTest(x, testKeys) && !newKeys.has(key(x))).length
    if (k > n / 2) {
      warnings.push(`gruppo ${g.id}: ${k} file su ${n} sono test esistenti da modificare (un cambio di firma con chiamanti esistenti va in fase A)`)
    }
  }
  return { errors, warnings }
}
// </check-plan>
const areas = Array.isArray(A.areas) && A.areas.length ? A.areas : [{ name: 'whole repo', hint: '' }]
const MAX_ROUNDS = A.maxRounds || 3
// Effort is the main latency lever of the sous-chef: a small task does not need xhigh thinking.
const SIZES = {
  piccola: { effort: 'medium', walkLines: 80 },
  media: { effort: 'high', walkLines: 160 },
  grande: { effort: 'xhigh', walkLines: 300 },
}
const SIZE = SIZES[A.size] ? A.size : 'media'
if (A.size && !SIZES[A.size]) log(`taglia "${A.size}" sconosciuta, uso "media"`)
const CHEF_EFFORT = SIZES[SIZE].effort
const SCRIBES = A.scribes !== false
const AGENTS = {
  inventario: 'code-explorer',         // commis: read-only, traces layers and deps
  revisioneConfini: 'architect',       // passe: group boundaries, hidden deps
  revisioneDominio: 'planner',         // passe: edge cases, unstated assumptions
  revisioneSicurezza: 'security-reviewer',
  ...(A.agents || {}),
}
const as = (role) => (AGENTS[role] ? { agentType: AGENTS[role] } : {})

// The advisor re-sends the agent's whole transcript at every call: minutes of latency per agent.
// Worth it only where the brigade decides (plan, root cause): there one call, opts.advisor = true.
const NO_ADVISOR = 'Do not call the advisor tool: the brigade has its own review steps.'
const ONE_ADVISOR = 'Advisor tool: at most one call, after orienting and before committing to your decision. Never a second one.'
// A specialized agent missing or failing must not drop the step: retry on the default subagent.
const call = async (text, { advisor, ...opts } = {}) => {
  const prompt = `${text}\n${advisor ? ONE_ADVISOR : NO_ADVISOR}`
  if (!opts.agentType) return agent(prompt, opts)
  let r = null
  try { r = await agent(prompt, opts) } catch (e) { log(`${opts.label}: agentType ${opts.agentType} fallito (${e && e.message ? e.message : e}), riprovo sul subagente di default`) }
  if (r !== null && r !== undefined) return r
  const { agentType, ...rest } = opts
  log(`${opts.label}: ripiego dal tipo ${agentType} al subagente di default`)
  return agent(prompt, rest)
}
const TASK_MD = `${A.taskDir}/task.md`
const WALK_MD = `${A.taskDir}/walkthrough.md`
const CTX_MD = `${A.taskDir}/contesto.md`
const DOC_LANG = A.docLanguage || 'the project language (same as AGENTS.md/CLAUDE.md and existing docs)'
const STATION_HINTS = Object.entries(A.stations || {})
  .map(([k, v]) => `  ${k}: ${v && v.hint ? v.hint : ''}`).join('\n')

// Language rules. Internal = agent to agent. External = read by humans.
const INTERNAL = `Style for internal output (return values, JSON string fields, notes for other agents): terse English,
fragments ok, no filler. Keep exact: not/never/no/only/except, paths, code, commands, numbers, errors.
If a compressed line could be read two ways, write a full sentence.`
const EXTERNAL = (what) => `Style for ${what}: human-facing. Write in ${DOC_LANG}, full clear prose, project formats.
Never terse style there.`

const MAP_SCHEMA = {
  type: 'object',
  properties: {
    area: { type: 'string' },
    files: {
      type: 'array',
      items: {
        type: 'object',
        properties: { path: { type: 'string' }, role: { type: 'string' } },
        required: ['path', 'role'],
      },
    },
    facts: { type: 'array', items: { type: 'string' } },
    risks: { type: 'array', items: { type: 'string' } },
  },
  required: ['area', 'files', 'facts', 'risks'],
}

const TIER = { type: 'string', enum: ['meccanico', 'standard', 'delicato'] }
const STATION = { type: 'string', enum: ['partie', 'poissonnier', 'saucier', 'patissier'] }
const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    foundations: {
      type: 'object',
      properties: {
        files: { type: 'array', items: { type: 'string' } },
        description: { type: 'string' },
        complexity: TIER,
      },
      required: ['files', 'description', 'complexity'],
    },
    groups: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          files: { type: 'array', items: { type: 'string' } },
          tests: { type: 'array', items: { type: 'string' } },
          complexity: TIER,
          station: STATION,
          rationale: { type: 'string' },
        },
        required: ['id', 'title', 'files', 'tests', 'complexity', 'station', 'rationale'],
      },
    },
    integration: {
      type: 'object',
      properties: {
        reservedFiles: { type: 'array', items: { type: 'string' } },
        description: { type: 'string' },
      },
      required: ['reservedFiles', 'description'],
    },
    openQuestions: { type: 'array', items: { type: 'string' } },
  },
  required: ['summary', 'foundations', 'groups', 'integration', 'openQuestions'],
}
// With scribes the plan carries everything the docs need: the scribes add nothing of their own.
const IMPACTS = ['domain', 'api', 'database', 'messaging', 'workflow', 'security', 'backwardCompatibility']
const RICH_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    ...PLAN_SCHEMA.properties,
    problem: { type: 'string' },
    currentArchitecture: { type: 'string' },
    solution: { type: 'string' },
    steps: { type: 'array', items: { type: 'string' } },
    facts: {
      type: 'array',
      items: {
        type: 'object',
        properties: { fact: { type: 'string' }, source: { type: 'string' } },
        required: ['fact', 'source'],
      },
    },
    impacts: {
      type: 'object',
      properties: Object.fromEntries(IMPACTS.map((k) => [k, { type: 'string' }])),
      required: IMPACTS,
    },
    alternatives: {
      type: 'array',
      items: {
        type: 'object',
        properties: { option: { type: 'string' }, rejectedBecause: { type: 'string' } },
        required: ['option', 'rejectedBecause'],
      },
    },
  },
  required: [...PLAN_SCHEMA.required, 'problem', 'currentArchitecture', 'solution', 'steps', 'facts', 'impacts', 'alternatives'],
}

const VERDICT_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['CLEAR', 'NOT CLEAR'] },
    guesses: { type: 'array', items: { type: 'string' } },
    understanding: { type: 'string' },
    breaks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          issue: { type: 'string' },
          severity: { type: 'string', enum: ['bloccante', 'importante', 'minore'] },
          fix: { type: 'string' },
        },
        required: ['issue', 'severity', 'fix'],
      },
    },
  },
  required: ['verdict', 'guesses', 'understanding', 'breaks'],
}

// Docs sized to the task: a long walkthrough costs writing time and every reviewer's reading time.
const DOC_RULES = `Doc size (task size "${SIZE}"):
- walkthrough.md max ~${SIZES[SIZE].walkLines} lines, task.md as short as its checklist allows.
- An Impact section with no impact: one line with "none" in ${DOC_LANG}, nothing else.
- Each fact once: the other sections point to it, never repeat it. No restating the request.`

const PLAN_RULES = `Plan rules:
- Follow task.md / walkthrough.md formats and project rules (AGENTS.md/CLAUDE.md, already in context).
- Parallelization section, 3 phases: A foundations (sequential: entities, DTOs, interfaces, schema),
  B parallel groups, C integration (sequential: shared files, wrap-up).
- Maximize independent groups, no cap. Each group = vertical slice with its tests.
- Balance groups: the slowest group gates the whole line. Max ~6 files per group, tests included;
  a bigger slice → split it into independent groups, or move shared pieces to phase A.${A.calibration ? `
- ${A.calibration}` : ''}
- Two groups never share a file. Project reserved files (build, master changelog, config, authorization,
  workflow, docs) only in phase C.
- complexity: "meccanico" (boilerplate, existing pattern), "standard" (normal slice), "delicato" (security,
  concurrency, data migrations, workflow, non-obvious domain). Picks the agent model.
  Judge each group by its own files, not by the task: a 2-3 file group following an existing pattern is
  "meccanico" or "standard" even inside a delicate task.
- Phase A cooked by the boucher. Each B group has one station = rules for its cook:
  "poissonnier" schema + data migrations (changelogs, volumes, query plans);
  "saucier" events, queues, workflow/BPMN, service integrations (channels, payload, retry, correlation);
  "patissier" frontend (components, i18n, frontend build);
  "partie" everything else. One station per group: two disciplines → split the group.
  Poissonnier and saucier at least "delicato".${STATION_HINTS ? `
  Project hints:
${STATION_HINTS}` : ''}
- All file paths relative to repo.
- ${EXTERNAL('task.md and walkthrough.md')}
- Structured return (summary, titles, rationale, openQuestions): ${DOC_LANG}, short; the chef shows it to the user.
${DOC_RULES}`

phase('Communard')
// The communard feeds the brigade: reads knowledge once, so the others don't reread it.
let context = null
if (A.communard !== false) {
  context = await call(
    `Role: communard of the brigade. Build the context pack for every agent of task "${A.taskName}".
Repo: ${A.repo}
Task: ${A.task}
Sources: ${A.knowledge && A.knowledge.length ? A.knowledge.join(', ') : 'knowledge base, ADRs and docs named by the repo AGENTS.md/CLAUDE.md'}
Read only what concerns the task. Write ${CTX_MD} (create dir if missing), max ~100 lines:
domain rules, relevant decisions and corrections, open points, conventions, permissions, tables, events,
workflows involved. Every fact with source (file + section). No solutions, no code.
${INTERNAL} This file is internal: terse English.
Return file path + 5-line summary.`,
    { label: 'communard', phase: 'Communard', model: 'sonnet', effort: 'medium' },
  )
  if (!context) log('ATTENZIONE: il communard non ha prodotto il contesto, gli agenti leggeranno da soli')
}
const CTX_LINE = context ? `Task context ready: ${CTX_MD}. Read it first; open sources only if needed.` : ''

phase('Mise en place')
// Intended barrier: the sous-chef needs all maps together.
const maps = (await parallel(areas.map((a) => () => call(
  `Role: commis of the brigade. Read-only: modify nothing.
Repo: ${A.repo}
Task: ${A.task}
Area: ${a.name}. ${a.hint || ''}
${CTX_LINE}
List files the task touches or depends on in this area (repo-relative path + one-line role),
verified facts with source (file:line, config, table), risks. No solutions.
${INTERNAL}`,
  { label: `commis:${a.name}`, phase: 'Mise en place', model: 'sonnet', effort: 'low', schema: MAP_SCHEMA, ...as('inventario') },
)))).filter(Boolean)
log(`${maps.length}/${areas.length} aree mappate`)
if (maps.length < areas.length) log('ATTENZIONE: alcune aree non sono state mappate, il piano può essere incompleto')

phase('Menu')
log(`taglia ${SIZE}: sous-chef opus/${CHEF_EFFORT}, ${SCRIBES ? 'documenti scritti da 2 commis in parallelo' : 'documenti scritti dal sous-chef'}`)
let plan = await call(
  `Role: sous-chef of the brigade. Task "${A.taskName}", repo ${A.repo}.
Request: ${A.task}
Commis inventory (JSON): ${JSON.stringify(maps)}
${CTX_LINE}
${SCRIBES
    ? `Verify in code only what the inventory leaves open, then decide the plan. Write no file: two commis
write ${TASK_MD} and ${WALK_MD} from your return value alone. So the return carries every fact the docs
need, each with its source (file:line, config, table), the steps for the task.md checklist, one line per
Impact section ("none" when none) and the rejected alternatives. Fields for the docs: ${DOC_LANG}, concise.`
    : `Verify in code what you need, then write ${TASK_MD} and ${WALK_MD} (create dir if missing).`}
Do not touch repo code.
${PLAN_RULES}
Return the structured plan${SCRIBES ? '' : ', consistent with both files'}.`,
  { label: 'sous-chef:piano', phase: 'Menu', model: 'opus', effort: CHEF_EFFORT, schema: SCRIBES ? RICH_PLAN_SCHEMA : PLAN_SCHEMA, advisor: SIZE !== 'piccola' },
)
if (!plan) throw new Error('il sous-chef non ha prodotto il piano')

// The two docs share only the plan: they are written at the same time. Also after every revision, so the
// scribes stay the only writers and the docs always match the rich plan.
const writeDocs = async (round) => {
  const sfx = round ? `:r${round}` : ''
  const scribe = (file, what) => call(
    `Role: commis of the brigade, scribe. Write ${file} (create dir if missing) for task "${A.taskName}".
${what}
Sources, and the only ones: the sous-chef plan (JSON) ${JSON.stringify(plan)}
Commis inventory (JSON): ${JSON.stringify(maps)}
${CTX_LINE}
Add no fact, decision or file that is not in these sources. Do not open repo code except to check a path.
${round ? `The file already exists from an earlier version of the plan: rewrite it to match this plan, keep its
structure, drop what the plan no longer says.
` : ''}Do not touch any other file.
${EXTERNAL(file)}
${DOC_RULES}
Return the file path and its line count.`,
    { label: `commis:${file === TASK_MD ? 'task-md' : 'walkthrough'}${sfx}`, phase: 'Scrittura', model: 'sonnet', effort: 'medium' },
  )
  const written = await parallel([
    () => scribe(TASK_MD, `Format: task.md of the project rules (AGENTS.md/CLAUDE.md). Steps = plan.steps as a "- [ ]" checklist.
Parallelization section: phase A foundations, phase B one entry per group (id, title, station, complexity,
files, tests), phase C integration with its reserved files.`),
    () => scribe(WALK_MD, `Format: walkthrough.md of the project rules (AGENTS.md/CLAUDE.md), every section filled.
Each fact from plan.facts with its source. Impact sections from plan.impacts, alternatives from plan.alternatives.`),
  ])
  if (written.some((w) => !w)) throw new Error('uno scrivano non ha scritto il suo documento')
}

if (SCRIBES) {
  phase('Scrittura')
  await writeDocs(0)
}

const LENSES = [
  { key: 'confini', role: 'revisioneConfini', focus: 'group boundaries: shared files, hidden deps between groups, reserved files outside phase C, incomplete foundations' },
  { key: 'dominio', role: 'revisioneDominio', focus: 'edge cases, data volumes, API and schema backward compatibility, unstated assumptions' },
  { key: 'sicurezza', role: 'revisioneSicurezza', focus: 'permissions and auth, events and retry, workflow and correlation, per-environment config' },
]

phase('Assaggio')
const rounds = []
let clear = false
for (let round = 1; round <= MAX_ROUNDS && !clear; round++) {
  const verdicts = (await parallel(LENSES.map((l) => () => call(
    `Role: passe of the brigade. Cold review: you did not write the plan.
Read ${TASK_MD} and ${WALK_MD}. You may read repo ${A.repo}, not the knowledge base:
the plan must stand alone.
1. List every point where you had to guess.
2. Summarize what you understood, 5-10 lines.
3. Try to break the plan through this lens: ${l.focus}.
CLEAR only if an agent could implement its group with no design decisions.
${INTERNAL}`,
    { label: `passe:${l.key}:r${round}`, phase: 'Assaggio', model: 'opus', effort: 'high', schema: VERDICT_SCHEMA, ...as(l.role) },
  )))).filter(Boolean)
  const notClear = verdicts.filter((v) => v.verdict !== 'CLEAR')
  rounds.push({ round, verdicts })
  clear = verdicts.length === LENSES.length && notClear.length === 0
  log(`giro ${round}: ${verdicts.length - notClear.length}/${LENSES.length} CLEAR`)
  if (clear || round === MAX_ROUNDS) break
  // With scribes the sous-chef revises the rich plan and writes no file: the scribes rewrite both docs.
  const revised = await call(
    `Role: sous-chef. Cold review found problems in the plan of task "${A.taskName}".
Verdicts (JSON): ${JSON.stringify(notClear)}
${SCRIBES
    ? `Current plan (JSON): ${JSON.stringify(plan)}
Revise the plan: close every guessed point and every bloccante/importante issue. Write no file: two commis
rewrite ${TASK_MD} and ${WALK_MD} from your return value alone. Return the whole plan, every field, not only
what changed; facts with their source. Fields for the docs: ${DOC_LANG}, concise.`
    : `Fix ${TASK_MD} and ${WALK_MD}: close every guessed point and every bloccante/importante issue.`}
Do not touch repo code.
${PLAN_RULES}
Return the updated structured plan.`,
    { label: `sous-chef:revisione:r${round}`, phase: 'Assaggio', model: 'opus', effort: CHEF_EFFORT, schema: SCRIBES ? RICH_PLAN_SCHEMA : PLAN_SCHEMA },
  )
  if (!revised) {
    log(`giro ${round}: il sous-chef non ha restituito la revisione, il piano resta quello di prima`)
    continue
  }
  plan = revised
  if (SCRIBES) {
    phase('Scrittura')
    await writeDocs(round)
    phase('Assaggio')
  }
}

return { taskName: A.taskName, size: SIZE, scribes: SCRIBES, taskMd: TASK_MD, walkthroughMd: WALK_MD, contextMd: context ? CTX_MD : null, clear, plan, rounds, flowVersion: FLOW_VERSION }

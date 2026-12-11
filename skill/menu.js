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
// reservedFiles?: string[] globs of project reserved files (phase C only); checkPlan errors on them.
// maxFiles?: { <station>: n, default: n } (calibrazione.mjs JSON key maxFiles); checkPlan warns over it.
//   checkPlan runs on every plan and revision before the scribes; errors → sous-chef:correzione-piano:<n>
//   (max 2 per run), what is left goes back in planCheck.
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
  // The id goes unquoted into worktree paths, branch names, log files and commis commands: a safe charset only.
  const missingId = (g) => g.id === undefined || g.id === null || g.id === ''
  const validId = (g) => !missingId(g) && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(String(g.id))
  for (const g of groups) {
    if (!validId(g)) errors.push(`id di gruppo non valido: ${missingId(g) ? '(mancante)' : g.id}`)
  }
  const seenIds = new Set()
  const dupIds = new Set()
  for (const g of groups) {
    if (!validId(g)) continue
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
        newFiles: { type: 'array', items: { type: 'string' } },
        signatures: { type: 'array', items: { type: 'string' } },
        skeletons: {
          type: 'array',
          items: {
            type: 'object',
            properties: { file: { type: 'string' }, group: { type: 'string' } },
            required: ['file', 'group'],
          },
        },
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
          cases: { type: 'array', items: { type: 'string' } },
          newFiles: { type: 'array', items: { type: 'string' } },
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
    risks: { type: 'array', items: { type: 'string' } },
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
const CONTEXT_SCHEMA = {
  type: 'object',
  properties: { path: { type: 'string' }, summary: { type: 'string' } },
  required: ['path', 'summary'],
}
// dropped: plan items the scribe left out of the doc; logged, never retried.
const SCRIBE_SCHEMA = {
  type: 'object',
  properties: {
    path: { type: 'string' },
    lines: { type: 'number' },
    dropped: { type: 'array', items: { type: 'string' } },
  },
  required: ['path', 'lines', 'dropped'],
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
  workflow, docs) only in phase C.${Array.isArray(A.reservedFiles) && A.reservedFiles.length ? `
  Reserved files of this project (globs): ${A.reservedFiles.join(', ')}.` : ''}
- Groups run in parallel from the task branch: a group calls only existing code and foundations.signatures,
  never code another group adds. A signature change that forces edits in existing callers or tests is done
  by the boucher in phase A.
- Plan fields for the cooks, copied verbatim into task.md: groups[].cases (one line per test case: name,
  setup, expected value; max ~8 per group); groups[].newFiles and foundations.newFiles (the files to create,
  subsets of files); foundations.signatures (exact public types, constructors, methods phase A creates);
  foundations.skeletons [{ file, group }] (a file phase A creates empty and one group fills).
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
Return { path, summary }: path of the written file, summary max 5 lines.`,
    { label: 'communard', phase: 'Communard', model: 'sonnet', effort: 'medium', schema: CONTEXT_SCHEMA },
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
Files already in ${A.taskDir} (task.md, walkthrough.md, conoscenza-bozze.md) are from earlier runs: never read them.
${SCRIBES
    ? `Verify in code only what the inventory leaves open, then decide the plan. Write no file: two commis
write ${TASK_MD} and ${WALK_MD} from your return value alone. So the return carries every fact the docs
need, each with its source (file:line, config, table), the steps for the task.md checklist, one line per
Impact section ("none" when none), the rejected alternatives and the risks. Fields for the docs: ${DOC_LANG}, concise.`
    : `Verify in code what you need, then write ${TASK_MD} and ${WALK_MD} (create dir if missing).`}
Do not touch repo code.
${PLAN_RULES}
Return the structured plan${SCRIBES ? '' : ', consistent with both files'}.`,
  { label: 'sous-chef:piano', phase: 'Menu', model: 'opus', effort: CHEF_EFFORT, schema: SCRIBES ? RICH_PLAN_SCHEMA : PLAN_SCHEMA, advisor: SIZE !== 'piccola' },
)
if (!plan) throw new Error('il sous-chef non ha prodotto il piano')

// Zero-cost gate: checkPlan on every written plan, before the scribes. Errors → a sous-chef correction,
// at most MAX_FIXES over the whole run (a null answer counts too); then go on, errors stay in planCheck.
const MAX_FIXES = 2
const CHECK_OPTS = { reservedFiles: A.reservedFiles, maxFiles: A.maxFiles }
let fixes = 0
let planCheck = { errors: [], warnings: [] }
const gate = async (ph) => {
  planCheck = checkPlan(plan, CHECK_OPTS)
  while (planCheck.errors.length && fixes < MAX_FIXES) {
    fixes++
    const n = fixes
    log(`controllo del piano: ${planCheck.errors.length} errori, correzione-piano:${n}`)
    const fixed = await call(
      `Role: sous-chef. The mechanical plan check found errors in the plan of task "${A.taskName}".
Errors:
${planCheck.errors.map((e) => `- ${e}`).join('\n')}
Current plan (JSON): ${JSON.stringify(plan)}
${SCRIBES
    ? `Fix every error, change nothing else. Write no file: two commis rewrite ${TASK_MD} and ${WALK_MD} from your
return value alone. Return the whole plan, every field, not only what changed.`
    : `Fix every error, change nothing else, and update ${TASK_MD} and ${WALK_MD} to match.`}
Do not touch repo code.
${PLAN_RULES}
Return the updated structured plan.`,
      { label: `sous-chef:correzione-piano:${n}`, phase: ph, model: 'opus', effort: CHEF_EFFORT, schema: SCRIBES ? RICH_PLAN_SCHEMA : PLAN_SCHEMA },
    )
    if (!fixed) {
      log(`correzione-piano:${n} senza risposta, piano invariato`)
      continue
    }
    plan = fixed
    planCheck = checkPlan(plan, CHECK_OPTS)
  }
  if (planCheck.errors.length) log(`ATTENZIONE: il piano resta con errori del controllo: ${planCheck.errors.join('; ')}`)
  if (planCheck.warnings.length) log(`controllo del piano, avvisi: ${planCheck.warnings.join('; ')}`)
}
await gate('Menu')

// The two docs share only the plan: they are written at the same time. Also after every revision, so the
// scribes stay the only writers and the docs always match the rich plan.
const writeDocs = async (round) => {
  const sfx = round ? `:r${round}` : ''
  const scribe = (file, what) => call(
    `Role: commis of the brigade, scribe. Write ${file} (create dir if missing) for task "${A.taskName}".
${what}
Sources, and the only ones: the sous-chef plan (JSON) ${JSON.stringify(plan)}
Commis inventory (JSON): ${JSON.stringify(maps)}${context ? `
Task context: ${CTX_MD}` : ''}
Add no fact, decision or file that is not in these sources. Do not open repo code except to check a path.
${round ? `The file already exists from an earlier version of the plan: rewrite it to match this plan, keep its
structure, drop what the plan no longer says.` : `Overwrite the file if it exists: do not read the old one.`}
A section whose plan field is missing or empty: one line "none" in ${DOC_LANG}, never invented.
Do not touch any other file.
${EXTERNAL(file)}
${DOC_RULES}
Return { path, lines, dropped }: lines = line count of the written file; dropped = plan items you left out
(empty when none).`,
    { label: `commis:${file === TASK_MD ? 'task-md' : 'walkthrough'}${sfx}`, phase: 'Scrittura', model: 'sonnet', effort: 'medium', schema: SCRIBE_SCHEMA },
  )
  const written = await parallel([
    () => scribe(TASK_MD, `Format: task.md of the project rules (AGENTS.md/CLAUDE.md). Steps = plan.steps as a "- [ ]" checklist.
Parallelization section, heading exactly "## Parallelizzazione" (level 2, this literal text in every doc language):
phase A foundations, phase B one entry per group, phase C integration with its reserved files.
Phase B entry format (preflight parses it). Literal tokens, never translated: "- **<id>** — ", "  File: " and "Test:";
other words in the doc language:
- **<id>** — <title>. Station: <station>. Complexity: <complexity>.
  File: \`<file>\`, \`<file>\`. Test: \`<test>\`, \`<test>\`.
Bold bullets ("- **") only for phase B group ids inside the Parallelization section:
there, phase A and C items, cases, signatures and skeletons are plain "- " bullets, never bold.
Copy verbatim, one line each: groups[].cases under their group entry, foundations.signatures and
foundations.skeletons (file → group) under phase A. Mark the files of foundations.newFiles and
groups[].newFiles as new. Verbatim plan lines do not count toward the line cap and are exempt from
"each fact once".`),
    () => scribe(WALK_MD, `Format: walkthrough.md of the project rules (AGENTS.md/CLAUDE.md), every section filled.
Each fact from plan.facts with its source. Impact sections from plan.impacts, alternatives from plan.alternatives,
risks from plan.risks.`),
  ])
  if (written.some((w) => !w)) throw new Error('uno scrivano non ha scritto il suo documento')
  const limit = SIZES[SIZE].walkLines
  const lines = Number(written[1].lines)
  if (lines > limit * 1.15) log(`walkthrough.md: ${lines} righe, oltre il limite di ${limit} (+15%)`)
  for (const [i, file] of [[0, 'task.md'], [1, 'walkthrough.md']]) {
    const dropped = Array.isArray(written[i].dropped) ? written[i].dropped : []
    if (dropped.length) log(`${file}: lo scrivano ha tralasciato ${dropped.length} voci del piano: ${dropped.join('; ')}`)
  }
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
const lens = (l, label) => call(
  `Role: passe of the brigade. Cold review: you did not write the plan.
Read ${TASK_MD} and ${WALK_MD}. You may read repo ${A.repo}, not the knowledge base:
the plan must stand alone.
1. List every point where you had to guess.
2. Summarize what you understood, 5-10 lines.
3. Try to break the plan through this lens: ${l.focus}.${l.key === 'confini' && planCheck.warnings.length ? `
mechanical checks already done: ${planCheck.warnings.join('; ')}; focus on hidden dependencies` : ''}
CLEAR only if an agent could implement its group with no design decisions.
${INTERNAL}`,
  { label, phase: 'Assaggio', model: 'opus', effort: 'high', schema: VERDICT_SCHEMA, ...as(l.role) },
)

phase('Assaggio')
// Every round reruns all three lenses: no verdict is carried over from an earlier round. A null lens gets
// one retry in the same round, only when no lens is NOT CLEAR; the retry is neither a round nor a revision.
const rounds = []
let clear = false
let last = null // lens key -> verdict or null, last round after the retry
for (let round = 1; round <= MAX_ROUNDS && !clear; round++) {
  const got = await parallel(LENSES.map((l) => () => lens(l, `passe:${l.key}:r${round}`)))
  last = Object.fromEntries(LENSES.map((l, i) => [l.key, got[i] || null]))
  const nulls = () => LENSES.filter((l) => !last[l.key])
  const notClearOf = () => LENSES.filter((l) => last[l.key] && last[l.key].verdict !== 'CLEAR')
  if (!notClearOf().length && nulls().length) {
    const retry = nulls()
    const again = await parallel(retry.map((l) => () => lens(l, `passe:${l.key}:r${round}:retry`)))
    retry.forEach((l, i) => { last[l.key] = again[i] || null })
    for (const l of nulls()) log(`lente ${l.key} senza verdetto`)
  }
  const verdicts = LENSES.filter((l) => last[l.key]).map((l) => ({ lens: l.key, ...last[l.key] }))
  const notClear = verdicts.filter((v) => v.verdict !== 'CLEAR')
  rounds.push({ round, verdicts })
  clear = verdicts.length === LENSES.length && notClear.length === 0
  log(`giro ${round}: ${verdicts.length - notClear.length}/${LENSES.length} CLEAR`)
  if (clear || round === MAX_ROUNDS) break
  // Never a revision with an empty list: lenses still null after the retry and nothing NOT CLEAR end the loop.
  if (!notClear.length) break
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
  await gate('Assaggio')
  if (SCRIBES) {
    phase('Scrittura')
    await writeDocs(round)
    phase('Assaggio')
  }
}

// From the last round only: lenses still null, and guesses of CLEAR lenses (exact-text dedup, lens order).
const missingLenses = last ? LENSES.filter((l) => !last[l.key]).map((l) => l.key) : []
const guesses = []
const seenGuess = new Set()
for (const l of LENSES) {
  const v = last && last[l.key]
  if (!v || v.verdict !== 'CLEAR') continue
  for (const g of Array.isArray(v.guesses) ? v.guesses : []) {
    if (seenGuess.has(g)) continue
    seenGuess.add(g)
    guesses.push({ lens: l.key, guess: g })
  }
}

return {
  taskName: A.taskName, size: SIZE, scribes: SCRIBES, taskMd: TASK_MD, walkthroughMd: WALK_MD,
  contextMd: context ? CTX_MD : null, clear, plan, rounds, planCheck, guesses, missingLenses, flowVersion: FLOW_VERSION,
}

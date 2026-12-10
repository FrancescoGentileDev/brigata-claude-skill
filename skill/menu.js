export const meta = {
  name: 'brigata-menu',
  description: 'Brigata: contesto, inventario, piano con gruppi per stazione e revisione a freddo; si ferma prima del codice',
  whenToUse: 'Prima fase di /brigata: produce task.md e walkthrough.md approvabili dall\'utente',
  phases: [
    { title: 'Communard', detail: 'communard sonnet/medium: pacchetto di contesto per tutta la brigata' },
    { title: 'Mise en place', detail: 'commis sonnet/low: inventario delle aree' },
    { title: 'Menu', detail: 'sous-chef opus/xhigh: piano e gruppi', model: 'opus' },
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
// Prompts are terse English (internal channel). Logs and meta stay Italian: the user reads them.
const A = args || {}
if (!A.task || !A.repo || !A.taskDir || !A.taskName) {
  throw new Error('args richiesti: task, repo, taskDir, taskName')
}
const areas = Array.isArray(A.areas) && A.areas.length ? A.areas : [{ name: 'whole repo', hint: '' }]
const MAX_ROUNDS = A.maxRounds || 3
const AGENTS = {
  inventario: 'code-explorer',         // commis: read-only, traces layers and deps
  revisioneConfini: 'architect',       // passe: group boundaries, hidden deps
  revisioneDominio: 'planner',         // passe: edge cases, unstated assumptions
  revisioneSicurezza: 'security-reviewer',
  ...(A.agents || {}),
}
const as = (role) => (AGENTS[role] ? { agentType: AGENTS[role] } : {})

// A specialized agent missing or failing must not drop the step: retry on the default subagent.
const call = async (prompt, opts = {}) => {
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
- Structured return (summary, titles, rationale, openQuestions): ${DOC_LANG}, short; the chef shows it to the user.`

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
let plan = await call(
  `Role: sous-chef of the brigade. Task "${A.taskName}", repo ${A.repo}.
Request: ${A.task}
Commis inventory (JSON): ${JSON.stringify(maps)}
${CTX_LINE}
Verify in code what you need, then write ${TASK_MD} and ${WALK_MD} (create dir if missing).
Do not touch repo code.
${PLAN_RULES}
Return the structured plan, consistent with both files.`,
  { label: 'sous-chef:piano', phase: 'Menu', model: 'opus', effort: 'xhigh', schema: PLAN_SCHEMA },
)
if (!plan) throw new Error('il sous-chef non ha prodotto il piano')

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
  const revised = await call(
    `Role: sous-chef. Cold review found problems in the plan of task "${A.taskName}".
Verdicts (JSON): ${JSON.stringify(notClear)}
Fix ${TASK_MD} and ${WALK_MD}: close every guessed point and every bloccante/importante issue.
${PLAN_RULES}
Return the updated structured plan.`,
    { label: `sous-chef:revisione:r${round}`, phase: 'Assaggio', model: 'opus', effort: 'xhigh', schema: PLAN_SCHEMA },
  )
  if (revised) plan = revised
}

return { taskName: A.taskName, taskMd: TASK_MD, walkthroughMd: WALK_MD, contextMd: context ? CTX_MD : null, clear, plan, rounds }

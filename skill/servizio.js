export const meta = {
  name: 'brigata-servizio',
  description: 'Brigata: implementa un piano approvato con stazioni parallele in worktree, test, review, recupero, integrazione, pulizia e bozze di conoscenza',
  whenToUse: 'Seconda fase di /brigata, solo dopo il sì dell\'utente al piano di brigata-menu',
  phases: [
    { title: 'Fondamenta', detail: 'boucher sul worktree della task' },
    { title: 'Linea', detail: 'per gruppo: stazione → commis test e passe in parallelo → tournant se serve' },
    { title: 'Integrazione', detail: 'sous-chef opus/high: merge, file riservati, sola compilazione', model: 'opus' },
    { title: 'Suite', detail: 'commis haiku/low: suite completa, in parallelo a passe finale e garde manger' },
    { title: 'Passe finale', detail: 'passe opus/high: diff completo a 4 lenti, in parallelo alla suite', model: 'opus' },
    { title: 'Garde manger', detail: 'garde manger sonnet/medium: bozze di conoscenza da approvare' },
    { title: 'Plongeur', detail: 'plongeur haiku/low: rimuove worktree e branch dei gruppi integrati' },
  ],
}

// args: {
//   repo, taskName, taskDir, baseBranch,
//   taskWorktree,          // task worktree, already created by the chef on taskBranch
//   taskBranch,            // e.g. feat-<task-name>
//   worktreeRoot,          // dir for group worktrees
//   worktreePrefix,        // e.g. BE-<task-name>
//   plan,                  // plan returned by brigata-menu and approved by the user
//   verifyGroup?, verifyFull?   // verify commands; {tests} replaced by the group tests
//   verifyCompile?         // compile main + test sources, no tests: the sous-chef runs only this after merging
//   skillDir               // folder of this skill (verifica-report.mjs): the chef passes it, a script cannot find its own path
//   maxParallel?           // optional cap on build-running agents at once (stations, commis, tournant); default no cap.
//                          // Builds on one machine contend for CPU: calibrazione.mjs suggests a value from past runs
//   reportsDir?            // test XML reports relative to the worktree (e.g. app/target/surefire-reports in a
//                          // monorepo); default target/surefire-reports
//   testSeparator?         // joins {tests}: ',' default (Maven -Dtest), ' ' for node --test / pytest
//   worktreeSetup?         // command run in every new worktree (e.g. pnpm install)
//   stack?                 // java | kotlin | typescript | angular | react | vue | python | go | rust | cpp | csharp:
//                          // picks reviewer and build resolver (STACK_AGENTS)
//   agents?                // agentType per role (Agent tool registry, e.g. ECC); null = default workflow subagent
//   stations?              // per station: { rules?, verifyGroup?, agentType? } from the project
//   plongeurExtra?         // extra project cleanup after integration (e.g. generated dirs)
//   knowledge?             // knowledge sources the garde manger checks against the diff
//   docLanguage?           // language of human-facing output; default: the project's language
//   contextMd?             // task context from the communard (menu result contextMd): every agent reads it first
//   reservedFiles?         // globs no foundations or group file may match (checkPlan), besides plan.integration.reservedFiles
//   maxFiles?              // { [station]: n, default: n } from calibrazione.mjs: a group over it is a plan warning
// }
// Prompts are terse English (internal channel). Logs and meta stay Italian: the user reads them.
const A = args || {}
// Bump when the agent sequence or who runs builds changes; 1 = every run stored before this constant.
const FLOW_VERSION = 2
for (const k of ['repo', 'taskName', 'taskDir', 'baseBranch', 'taskWorktree', 'taskBranch', 'worktreeRoot', 'worktreePrefix', 'plan', 'skillDir']) {
  if (!A[k]) throw new Error(`arg mancante: ${k}`)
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
const plan = A.plan
// Zero-cost gate before any agent: plan errors stop the service, warnings never block.
const planCheck = checkPlan(plan, { reservedFiles: A.reservedFiles, maxFiles: A.maxFiles })
if (planCheck.errors.length) throw new Error('piano non valido: ' + planCheck.errors.join('; '))
for (const w of planCheck.warnings) log(`avviso del piano: ${w}`)
const groups = plan.groups || []
// Plan fields added later (cases, newFiles, signatures, skeletons): missing = empty, old plans still run.
const listOf = (v) => (Array.isArray(v) ? v : [])
const bullets = (title, xs) => (xs.length ? `${title}:\n${xs.map((x) => `- ${x}`).join('\n')}` : '')
// Global defaults per stack: projects never repeat them; args.agents overrides single keys.
const STACK_AGENTS = {
  java: { reviewGruppo: 'java-reviewer', correzioneBuild: 'java-build-resolver' },
  kotlin: { reviewGruppo: 'kotlin-reviewer', correzioneBuild: 'kotlin-build-resolver' },
  typescript: { reviewGruppo: 'typescript-reviewer', correzioneBuild: 'build-error-resolver' },
  angular: { reviewGruppo: 'typescript-reviewer', correzioneBuild: 'build-error-resolver' },
  react: { reviewGruppo: 'react-reviewer', correzioneBuild: 'react-build-resolver' },
  vue: { reviewGruppo: 'vue-reviewer', correzioneBuild: 'build-error-resolver' },
  python: { reviewGruppo: 'python-reviewer', correzioneBuild: 'build-error-resolver' },
  go: { reviewGruppo: 'go-reviewer', correzioneBuild: 'go-build-resolver' },
  rust: { reviewGruppo: 'rust-reviewer', correzioneBuild: 'rust-build-resolver' },
  cpp: { reviewGruppo: 'cpp-reviewer', correzioneBuild: 'cpp-build-resolver' },
  csharp: { reviewGruppo: 'csharp-reviewer', correzioneBuild: 'build-error-resolver' },
}
const stackAgents = STACK_AGENTS[String(A.stack || '').toLowerCase()] || {}
if (A.stack && !STACK_AGENTS[String(A.stack).toLowerCase()]) log(`stack "${A.stack}" sconosciuto: reviewer e resolver generici`)
const AGENTS = {
  correzioneBuild: 'build-error-resolver', // cook fixing compilation
  reviewGruppo: 'code-reviewer',           // group passe
  passeFinaleSicurezza: 'security-reviewer',
  passeFinaleTest: 'pr-test-analyzer',      // do tests really prove behavior?
  passeFinaleErrori: 'silent-failure-hunter', // swallowed errors, bad fallbacks, retry
  ...stackAgents,
  ...(A.agents || {}),
}
if (!(A.agents && A.agents.passeFinalePiano !== undefined)) AGENTS.passeFinalePiano = AGENTS.reviewGruppo // default = group reviewer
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
const KB_MD = `${A.taskDir}/conoscenza-bozze.md`
const KB_PREV_MD = `${A.taskDir}/conoscenza-bozze.prev.md`
const DOC_LANG = A.docLanguage || 'the project language (same as AGENTS.md/CLAUDE.md and existing docs)'

// Language rules. Internal = agent to agent. External = read by humans.
const INTERNAL = `Style for internal output (return values, JSON string fields, notes for other agents): terse English,
fragments ok, no filler. Keep exact: not/never/no/only/except, paths, code, commands, numbers, errors.
If a compressed line could be read two ways, write a full sentence.`
const EXTERNAL = `Human-facing output (code comments, commit messages, docs): ${DOC_LANG}, full clear prose,
project conventions. Never terse style there.`

// Stations: generic rules; the project adds its own via args.stations[<station>].
const STATIONS = {
  boucher: { name: 'boucher', rules: 'You cut raw material for everyone: entities, DTOs, interfaces, base schema. No business logic: other groups build on your work, so signatures and names exactly as in the plan.' },
  partie: { name: 'chef de partie', rules: '' },
  poissonnier: { name: 'poissonnier', floor: 'delicato', rules: 'Delicate station: schema + data migrations. Every schema change = versioned migration, reversible where possible. Check volumes and query plans read-only before writing; never write to shared DBs. Report locks, estimated duration, indexes.' },
  saucier: { name: 'saucier', floor: 'delicato', rules: 'You bind services: events, queues, workflow/BPMN, integrations. For every event or process touched, report channel, payload, producer, consumer, retry, idempotency, start and end state, correlation key. Never lose a message silently.' },
  patissier: { name: 'pâtissier', rules: 'Frontend station: follow the project frontend rules and verify commands (types, i18n, build). No backend changes.' },
}
const station = (k) => {
  const base = STATIONS[k] || STATIONS.partie
  const proj = (A.stations && A.stations[k]) || {}
  return { ...base, ...proj, rules: [base.rules, proj.rules].filter(Boolean).join('\n') }
}
const ORDER = ['meccanico', 'standard', 'delicato']
const atLeast = (c, floor) => (floor && ORDER.indexOf(c) < ORDER.indexOf(floor) ? floor : c)

const TIERS = {
  meccanico: { model: 'sonnet', effort: 'low' },
  standard: { model: 'sonnet', effort: 'medium' },
  delicato: { model: 'opus', effort: 'high' },
}
const UP = {
  meccanico: 'standard',
  standard: 'delicato',
  delicato: 'delicato',
}
const tier = (c) => TIERS[c] || TIERS.standard

const verifyCmd = (tests, st) => (st && st.verifyGroup) || (A.verifyGroup && (tests.length || !A.verifyGroup.includes('{tests}')))
  ? ((st && st.verifyGroup) || A.verifyGroup).replace('{tests}', tests.join((st && st.testSeparator) || A.testSeparator || ','))
  : `the project targeted test command (AGENTS.md/CLAUDE.md) on tests: ${tests.join(', ') || '(none: compile + existing tests of touched files)'}`
const verifyFull = A.verifyFull || 'the full project suite (AGENTS.md/CLAUDE.md)'
// Deterministic report checker next to this script (verifica-report.mjs): reuse or run, compact JSON.
const SKILL_DIR = String(A.skillDir).replace(/\\/g, '/').replace(/\/+$/, '')
// A relative or ~ path breaks every commis command and burns fix rounds on green code: refuse it up front.
if (!/^([A-Za-z]:)?\//.test(SKILL_DIR)) throw new Error(`skillDir deve essere un percorso assoluto: ${A.skillDir}`)
const CHECKER = `node "${SKILL_DIR}/verifica-report.mjs"`
// Only explicit commands can be handed to the checker; prose fallbacks stay with the commis.
const isCommand = (c) => !/^the (full )?project /.test(c)
const REPORTS_DIR = A.reportsDir || 'target/surefire-reports'
const REPORTS = A.reportsDir ? ` --reports "${A.reportsDir}"` : ''
const verifyCompile = A.verifyCompile || 'the project compile command for main and test sources, without running tests (AGENTS.md/CLAUDE.md)'
// Speed: builds are the slowest step and contend for CPU when groups run in parallel.
// Only stations, commis and the suite commis run them; reviewers never do.
// Optional cap on agents that run builds at once. Slot released in finally: a failing agent never holds it.
const MAX_PARALLEL = A.maxParallel === undefined || A.maxParallel === null || A.maxParallel === '' ? 0 : Number(A.maxParallel)
if (!Number.isInteger(MAX_PARALLEL) || MAX_PARALLEL < 0) throw new Error(`maxParallel deve essere un intero >= 1: ${A.maxParallel}`)
let freeSlots = MAX_PARALLEL
const waiting = []
const withSlot = async (fn) => {
  if (!MAX_PARALLEL) return fn()
  if (freeSlots > 0) freeSlots--
  else await new Promise((resolve) => waiting.push(resolve))
  try {
    return await fn()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else freeSlots++
  }
}
// One log file per checker run (C3): attempt = 1, 2, 3, post-review, tournant; suite = verifica-suite-<n>.
// A resume overwrites them: accepted.
const testLog = (id, attempt) => `${A.taskDir}/log/verifica-${id}-${attempt}.log`
const COPY_REPORT = `Its JSON has a "report" key: copy the \`report\` key unchanged as your result (passed, tests, failures,
errors, compileError, source, details, cause, log).
Exit code 2 (usage error, or wrong worktree with --branch): JSON with "error", no "report" and no "cause".
Do not copy anything: passed = false, tests = 0, failures = 0, errors = 0, compileError = false, details = [error].
Not JSON: passed = false, details = the output.
Otherwise copy passed, totals.tests → tests, totals.failures → failures, totals.errors → errors,
compileError, source, cause, log; details = each failed[] as "case: message", plus errorLines if present.
Never rerun or retry.`
const NO_BUILD = `Never run build or test commands (mvn, gradle, npm, pytest...): the commis runs them.
Read code and diff only.`

const REPORT_SCHEMA = {
  type: 'object',
  properties: {
    blocked: { type: 'boolean' },
    worktree: { type: 'string' },
    branch: { type: 'string' },
    commit: { type: 'string' },
    files: { type: 'array', items: { type: 'string' } },
    doubts: { type: 'array', items: { type: 'string' } },
    reservedRequests: { type: 'array', items: { type: 'string' } },
  },
  required: ['blocked', 'worktree', 'branch', 'commit', 'files', 'doubts', 'reservedRequests'],
}
const TEST_SCHEMA = {
  type: 'object',
  properties: {
    passed: { type: 'boolean' },
    tests: { type: 'integer' },
    failures: { type: 'integer' },
    errors: { type: 'integer' },
    compileError: { type: 'boolean' },
    details: { type: 'array', items: { type: 'string' } },
    source: { type: 'string', enum: ['reports', 'run', 'none'] },
    cause: { type: 'string', enum: ['compile', 'infra', 'test', 'missing-report', 'unknown'] },
    log: { type: 'string' },
  },
  required: ['passed', 'tests', 'failures', 'errors', 'compileError', 'details'],
}
const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['ok', 'da-correggere'] },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string' },
          line: { type: 'integer' },
          issue: { type: 'string' },
          severity: { type: 'string', enum: ['bloccante', 'importante', 'minore'] },
        },
        required: ['file', 'issue', 'severity'],
      },
    },
  },
  required: ['verdict', 'findings'],
}
// Final passes only: each finding says whether it predates the diff. Group passes keep REVIEW_SCHEMA.
const REVIEW_ITEM = REVIEW_SCHEMA.properties.findings.items
const FINAL_REVIEW_SCHEMA = {
  ...REVIEW_SCHEMA,
  properties: {
    ...REVIEW_SCHEMA.properties,
    findings: {
      type: 'array',
      items: {
        ...REVIEW_ITEM,
        properties: { ...REVIEW_ITEM.properties, preexisting: { type: 'boolean' } },
        required: [...REVIEW_ITEM.required, 'preexisting'],
      },
    },
  },
}

const INTEGRATION_SCHEMA = {
  type: 'object',
  properties: {
    mergedBranches: { type: 'array', items: { type: 'string' } },
    conflicts: { type: 'array', items: { type: 'string' } },
    reservedChanged: { type: 'array', items: { type: 'string' } },
    reservedOutcomes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          request: { type: 'string' },
          status: { type: 'string', enum: ['applied', 'modified', 'rejected', 'deferred'] },
          reason: { type: 'string' },
        },
        required: ['request', 'status', 'reason'],
      },
    },
    deviations: { type: 'array', items: { type: 'string' } },
    compilePassed: { type: 'boolean' },
    compileDetails: { type: 'string' },
    deferredChecks: { type: 'array', items: { type: 'string' } },
    commit: { type: 'string' },
  },
  required: ['mergedBranches', 'conflicts', 'reservedChanged', 'reservedOutcomes', 'deviations', 'compilePassed', 'compileDetails', 'deferredChecks', 'commit'],
}
const KNOWLEDGE_SCHEMA = {
  type: 'object',
  properties: {
    path: { type: 'string' },
    drafts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['decision', 'correction', 'open point', 'reference'] },
          title: { type: 'string' },
          targetFile: { type: 'string' },
          source: { type: 'string' },
        },
        required: ['type', 'title', 'targetFile', 'source'],
      },
    },
  },
  required: ['path', 'drafts'],
}
const CLEANUP_SCHEMA = {
  type: 'object',
  properties: {
    removed: { type: 'array', items: { type: 'string' } },
    left: {
      type: 'array',
      items: {
        type: 'object',
        properties: { item: { type: 'string' }, reason: { type: 'string' } },
        required: ['item', 'reason'],
      },
    },
  },
  required: ['removed', 'left'],
}

const COMMON = `Common rules:
- Read ${TASK_MD} and ${WALK_MD}: the approved plan. No design decisions: if the plan is not enough,
  stop, set blocked=true, write the doubt.
- Start every shell command with explicit cd into your worktree: cwd resets between commands.
- Touch only your assigned files. Need a change to a reserved file or another group's file:
  do not make it, write it in reservedRequests.
- Never touch knowledge base, auto-memory or task.md. No push.
${A.contextMd ? `- Read ${A.contextMd} first: task context from the communard.\n` : ''}- ${INTERNAL}
- ${EXTERNAL}`

// ---------- Fondamenta ----------
phase('Fondamenta')
let foundations = null
const fnd = plan.foundations
if (fnd && fnd.files && fnd.files.length) {
  const bo = station('boucher')
  const t = tier(fnd.complexity)
  const fndApi = [
    bullets('Signatures (create exactly these public types, constructors, methods: groups build on them)', listOf(fnd.signatures)),
    bullets('Skeletons (create the file empty; the named group fills it)', listOf(fnd.skeletons).filter(Boolean).map((k) => `${k.file} → group ${k.group}`)),
    listOf(fnd.newFiles).length ? `Create (new files): ${listOf(fnd.newFiles).join(', ')}` : '',
  ].filter(Boolean).join('\n')
  foundations = await call(
    `Role: boucher of the brigade. Implement phase A (foundations) of task "${A.taskName}".
${bo.rules}
Worktree: ${A.taskWorktree} (branch ${A.taskBranch}, already created).
Assigned files: ${fnd.files.join(', ')}
What: ${fnd.description}${fndApi ? `\n${fndApi}` : ''}
Read ${TASK_MD} first: phase A section.
Resume: if git log ${A.baseBranch}..${A.taskBranch} is not empty, the branch may hold an earlier foundations
commit or unrelated commits: never decide from the commit count.
Log not empty, worktree dirty (git status --porcelain not empty): blocked=true, reason in doubts; never
reset, stash or discard changes.
Log not empty, worktree clean: check by content that every planned foundation item is present: each Signatures entry,
each Skeletons file, each Create file, and for each assigned file none of those covers, what the What line
above asks of it.
All present: return HEAD as commit, redo nothing. Some missing: implement only the missing ones, then verify
and commit as below.
Verify, each command in the worktree, and check its exit code (echo $? / $LASTEXITCODE): non-zero = fix.
1. ${verifyCompile}
2. Existing tests of the touched files: ${A.verifyGroup && A.verifyGroup.includes('{tests}')
    ? `${A.verifyGroup}, with {tests} = the existing test classes that cover these files (${A.testSeparator || ','}-separated); none: skip`
    : verifyCmd([], station('boucher'))}
Then commit in the worktree, conventional message, scope ${A.taskName}, subject about the foundations.
${COMMON}`,
    { label: 'boucher:fondamenta', phase: 'Fondamenta', ...t, schema: REPORT_SCHEMA, ...(bo.agentType ? { agentType: bo.agentType } : {}) },
  )
  if (!foundations || foundations.blocked) {
    return { stoppedAt: 'Fondamenta', foundations, planCheck, flowVersion: FLOW_VERSION }
  }
} else {
  log('nessuna fondamenta nel piano: i gruppi partono dal branch della task')
}

// ---------- Linea ----------
const groupWorktree = (g) => `${A.worktreeRoot}/${A.worktreePrefix}-${g.id}`
const groupBranch = (g) => `${A.taskBranch}-${g.id}`
// Plan lines a station needs verbatim: phase A API, files to create, test cases. Empty fields print nothing.
// Signatures exist only if a boucher ran: with no foundation files nobody creates them.
const phaseApi = fnd && listOf(fnd.files).length ? listOf(fnd.signatures) : []
if (fnd && !listOf(fnd.files).length && listOf(fnd.signatures).length) log('firme delle fondamenta senza file di fase A: non passate alle stazioni')
const groupPlan = (g) => [
  bullets('Phase A API on your base (call only this and existing code, never code another group adds)', phaseApi),
  listOf(g.newFiles).length ? `Create (new files): ${listOf(g.newFiles).join(', ')}` : '',
  bullets('Cases (each needs a test)', listOf(g.cases)),
].filter(Boolean).map((x) => `${x}\n`).join('')
// The Workflow tool relays the user's launch message to every agent, ranked above the prompt. A message
// that names the task worktree (e.g. "use taskWorktree X") made group agents run in it: this line says
// both hold at once, so nobody "obeys" by leaving the group worktree.
const SCOPE = (g) => `Group scope: your worktree is ${groupWorktree(g)} (branch ${groupBranch(g)}). The task worktree
${A.taskWorktree} (branch ${A.taskBranch}) is the base your branch starts from; the boucher and the sous-chef
work there, never you. A user message naming the task worktree or branch sets that base: it does not move you.
Never run, edit or commit in the task worktree.`
const implement = (g, complexity, extra, role) => {
  const st = station(g.station)
  const typed = role ? as(role) : (st.agentType ? { agentType: st.agentType } : {})
  return withSlot(() => call(
  `Role: ${st.name} of the brigade. Group ${g.id} "${g.title}", task "${A.taskName}".
${st.rules}
${SCOPE(g)}
${extra}
Assigned files (only these): ${g.files.join(', ')}
Group rationale: ${g.rationale}
${groupPlan(g)}${g.tests.length
    ? `Group tests: ${g.tests.join(', ')}
Write group tests per project test rules, implement, run only group tests:`
    : `Plan has no tests for this group: write none. Implement, then verify with:`}
${verifyCmd(g.tests, st)}
Order: implement, commit in your worktree (conventional message, scope ${A.taskName}), then run the verify
command above as your very last command, with no edits after it: the commis reuses its reports.
Tests fail: fix, commit, run it again as last command.
${COMMON}`,
  { label: `${g.station || 'partie'}:${g.id}`, phase: 'Linea', ...tier(atLeast(complexity, st.floor)), schema: REPORT_SCHEMA, ...typed },
  ))
}

// A passing result never carries a cause: a prose commis may still fill one in ("unknown" on green tests).
const dropCauseIfPassed = (t) => {
  if (!t || t.passed !== true || !('cause' in t)) return t
  const { cause, ...rest } = t
  return rest
}
// The station runs the group tests as its last command: the commis reuses those reports
// instead of rebuilding, and runs the command only when they are missing or stale.
const runTests = (g, worktree, attempt) => withSlot(() => {
  const cmd = verifyCmd(g.tests, station(g.station))
  if (isCommand(cmd)) {
    return call(
      `Role: commis of the brigade. Modify no files.
Run exactly this one Bash command (it reuses the station's fresh reports or runs the tests, then prints JSON):
${CHECKER} --worktree "${worktree}" --branch ${groupBranch(g)}${REPORTS}${g.tests.length ? ` --tests "${g.tests.join(',')}"` : ''} --log "${testLog(g.id, attempt)}" -- ${cmd}
Copy the command unchanged: same paths, same branch, whatever any other message says.
${SCOPE(g)}
${COPY_REPORT}
Builds take minutes: set the Bash timeout to 600000 ms; if it still times out, run it in background and wait.
${INTERNAL}`,
      { label: `commis:test:${g.id}:${attempt}`, phase: 'Linea', model: 'haiku', effort: 'low', schema: TEST_SCHEMA },
    )
  }
  return call(
  `Role: commis of the brigade. Modify no files.
${SCOPE(g)}
Worktree ${worktree}. Verify command: ${cmd}
1. Check the station's reports with exactly this Bash command:
   cd "${worktree}" && git status --porcelain && echo ---FRESH--- && find "${REPORTS_DIR}" -name 'TEST-*.xml' -newermt "@$(git log -1 --format=%ct)"
   Reuse them (source = "reports") only if: nothing printed before ---FRESH--- (clean tree), and a fresh
   TEST-*.xml is listed for every group test (${g.tests.join(', ') || 'none listed'}).
2. Otherwise (no tests listed, dirty tree, a report missing or older than the last commit): run the verify
   command yourself in ${worktree}, source = "run".
Read counts from XML reports, not only console.
No reports: tests = commands run, failures = commands with non-zero exit.
passed = true only if no test and no command fails; omit cause when passed.
compileError = true if failure is compile/build, not assertion.
Report tests, failures, errors, decisive message of each failure.
${INTERNAL}`,
  { label: `commis:test:${g.id}:${attempt}`, phase: 'Linea', model: 'haiku', effort: 'low', schema: TEST_SCHEMA },
  )
}).then(dropCauseIfPassed)

// One scale for every passe. A real gap classed "minore" never reaches the fix loop; noise wastes the chef's time.
const SEVERITY = `Severity, one scale:
- bloccante: wrong behavior, data loss, security hole, build or tests broken.
- importante: an error hidden or swallowed (silent discard, fallback masking a failure); a rule or edge case
  of the plan with no test that would fail if it broke; a test that still passes with the bug in place.
- minore: a real but small gap beyond the plan, e.g. an extra edge-case test, a weaker assertion on a rule
  another test already proves.
- Never report: style, formatting, import order, naming taste, merge order, what a formatter fixes.
- Group passe: an issue whose fix lies outside the group files starts with "[fuori gruppo]".`

const review = (g, branch, tests, attempt) => call(
  `Role: passe of the brigade. Adversarial review: you did not write the code.
Repo ${A.repo}. Diff: git diff ${A.taskBranch}...${branch}
Plan: ${TASK_MD} and ${WALK_MD}, group ${g.id} "${g.title}" (station ${g.station || 'partie'}).
Group files (only these may change): ${g.files.join(', ')}
Group tests: ${listOf(g.tests).join(', ') || 'none'}
${bullets('Cases (each needs a test that would fail if it broke)', listOf(g.cases)) || 'Cases: none listed'}
Group rationale: ${g.rationale}
Station rules: ${station(g.station).rules || 'general project rules'}
Commis test result: ${tests ? JSON.stringify(tests) : 'the commis is running the tests in parallel with you'}
${NO_BUILD}
Hunt real bugs: plan adherence, files outside the group, edge cases, permissions, backward compatibility,
tests that do not really prove behavior. Each issue: file, line, severity.
${SEVERITY}
verdict "da-correggere" only with at least one bloccante or importante issue.
${INTERNAL}`,
  { label: `passe:${g.id}${attempt && attempt !== 1 ? `:${attempt}` : ''}`, phase: 'Linea', model: 'opus', effort: 'high', schema: REVIEW_SCHEMA, ...as('reviewGruppo') },
)

// Path normalizer shared by out-of-group checks and the minor list: / separators, from the first
// src|test|tests|lib|app dir on (a leading one too, so relative and absolute paths agree), lowercase.
const fileKey = (f) => `/${String(f || '').replace(/\\/g, '/')}`.replace(/^.*?\/(src|test|tests|lib|app)\//, '$1/').replace(/^\//, '').toLowerCase()
const baseName = (k) => k.slice(k.lastIndexOf('/') + 1)
const endsWithPath = (a, b) => a === b || a.endsWith(`/${b}`)
// Out of group (spec 3.4), conservative: a finding leaves the station only when clearly outside, since an
// out-of-group finding skips the station fix. Out only with the "[fuori gruppo]" prefix, or a single path with
// a file extension that shares no path suffix and no basename with any group file or group test (a bare
// pom.xml is a root path: out). In group: empty path; a name without extension (class name "ContoTest",
// label "plan", fully qualified class "it.x.ContoTest": an extension is lowercase letters and digits only);
// a basename whose name without extension equals a g.tests entry with no "/" (Maven class name, also fully
// qualified); anything that is not one path (several files, globs, spaces).
// A trailing line marker (":42", ":42:7", " (42)", "#L42", "#L42-L50", " line 42", " lines 3-9") and a
// "#method" anchor are not part of the path: stripped here only, the minor list keeps fileKey as is.
const LINE_SUFFIX = /\s*(?::\d+(?:[:-]\d+)?|\(\s*\d+\s*\)|#L\d+(?:-L?\d+)?|,?\s+lines?\s+\d+(?:\s*-\s*\d+)?)$/i
const isOutOfGroup = (g, f) => {
  if (/^\s*\[fuori gruppo\]/i.test(String(f.issue || ''))) return true
  const raw = String(f.file || '').trim().replace(LINE_SUFFIX, '').replace(/#[^/\\]*$/, '').trim()
  if (!raw) return false
  if (/[\s,;*?|]/.test(raw)) return false
  const p = fileKey(raw).replace(/^(\.\/)+/, '')
  if (!p) return false
  const rawBase = raw.slice(Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\')) + 1)
  if (!/[^.]\.[a-z0-9]+$/.test(rawBase)) return false
  const base = baseName(p)
  const stem = base.slice(0, base.lastIndexOf('.'))
  const classTests = listOf(g.tests).map((t) => String(t).split('#')[0].toLowerCase()).filter((t) => t && !t.includes('/'))
  if (classTests.some((t) => t === stem || t.endsWith(`.${stem}`))) return false
  return ![...g.files, ...listOf(g.tests)].some((x) => {
    const k = fileKey(x).replace(/^(\.\/)+/, '')
    return endsWithPath(p, k) || endsWithPath(k, p) || baseName(p) === baseName(k)
  })
}
// Gate on the findings, not on the verdict: "da-correggere" with only minor or out-of-group findings is not a fix.
const seriousAll = (rv) => (rv && rv.findings ? rv.findings.filter((f) => f.severity !== 'minore') : [])
const seriousOf = (g, rv) => seriousAll(rv).filter((f) => !isOutOfGroup(g, f))
const reviewOk = (g, rv) => Boolean(rv) && seriousOf(g, rv).length === 0
const noteMinorOnly = (g, rv) => {
  if (rv && rv.verdict === 'da-correggere' && reviewOk(g, rv)) log(`passe:${g.id}: "da-correggere" con soli minori o finding fuori gruppo, trattato come ok`)
}
// Every fix round returns a new report: doubts and reserved-file requests of earlier rounds must survive.
const uniq = (xs) => [...new Set(xs)]
// Review history of a group: every round kept. Serious out-of-group findings never reach a station fix:
// they are returned in outOfGroup, and become reserved requests for the integration sous-chef only when the
// group ends servibile (a red group is not merged: its findings must not change files for it).
const noteReview = (s, attempt, rv) => {
  if (!rv) return
  s.reviews.push({ attempt, verdict: rv.verdict, findings: rv.findings || [] })
  for (const f of seriousAll(rv)) {
    if (!isOutOfGroup(s.g, f)) continue
    const request = `[passe:${s.g.id}] ${f.file || ''}: ${f.issue}`
    if (s.outOfGroup.some((x) => x.request === request)) continue
    s.outOfGroup.push({ ...f, attempt, request })
  }
}
// The tournant fixes the group: out-of-group findings are not its job either.
const inGroupReview = (g, rv) => (rv ? { ...rv, findings: (rv.findings || []).filter((f) => f.severity === 'minore' || !isOutOfGroup(g, f)) } : null)
const mergeRep = (prev, next) => {
  if (!next) return prev
  if (!prev) return next
  return {
    ...next,
    doubts: uniq([...(prev.doubts || []), ...(next.doubts || [])]),
    reservedRequests: uniq([...(prev.reservedRequests || []), ...(next.reservedRequests || [])]),
  }
}

phase('Linea')
if (MAX_PARALLEL) log(`al massimo ${MAX_PARALLEL} agenti con build alla volta (maxParallel)`)
log(`${groups.length} gruppi in parallelo; stazione/tier: ${groups.map((g) => `${g.id}=${g.station || 'partie'}/${atLeast(g.complexity, station(g.station).floor)}`).join(', ')}`)
const lines = await pipeline(
  groups,
  // 1. station cooks in its own worktree
  (_, g) => {
    const worktree = groupWorktree(g)
    const branch = groupBranch(g)
    return implement(g, g.complexity,
      `Create your worktree: git -C "${A.repo}" worktree add "${worktree}" -b ${branch} ${A.taskBranch}
Then work only there.
Resume: if that worktree or branch already exists, do not run worktree add; never delete or recreate either.
Reuse the worktree only if it exists, is on branch ${branch}, and its changes touch only your assigned files:
changes = git diff --name-only ${A.taskBranch}...${branch} plus uncommitted ones (git status --porcelain).
Otherwise (other branch, branch without worktree, a changed file outside the group): blocked=true, reason in doubts.${A.worktreeSetup ? `\nFirst, in the worktree: ${A.worktreeSetup}` : ''}`)
      .then((rep) => ({ g, rep, worktree, branch, complexity: g.complexity, reviews: [], outOfGroup: [] }))
  },
  // 2. commis tests and passe review in parallel on the first attempt; up to 2 test fixes (tier up on the
  //    second), each followed by the tests alone: the review waits for green, since every fix changes the diff.
  //    Then at most one review fix, checked by tests and review in parallel.
  async (s) => {
    if (!s.rep || s.rep.blocked) return { ...s, tests: null, status: 'bloccato' }
    const check = async (attempt) => {
      s.lastAttempt = attempt
      const [t, r] = await parallel([
        () => runTests(s.g, s.worktree, attempt),
        () => review(s.g, s.branch, null, attempt),
      ])
      noteReview(s, attempt, r)
      return [t, r]
    }
    let [tests, rv] = await check(1)
    let reviewFresh = true
    let complexity = s.complexity
    // An infra failure (dependencies, network, locked file, OOM...) is not a code problem: no station fix.
    for (let fix = 1; fix <= 2 && tests && !tests.passed && tests.cause !== 'infra'; fix++) {
      if (fix === 2) complexity = UP[complexity] || 'delicato'
      const rep = await implement(s.g, complexity,
        `Existing worktree: ${s.worktree} (branch ${s.branch}). Tests fail:
${JSON.stringify(tests.details)}
Fix the cause, not the test, unless the test contradicts the plan.`,
        tests.compileError ? 'correzioneBuild' : undefined)
      s.rep = mergeRep(s.rep, rep)
      s.lastAttempt = fix + 1
      tests = await runTests(s.g, s.worktree, fix + 1)
      reviewFresh = false
      if (tests && tests.passed) {
        const fresh = await review(s.g, s.branch, tests, fix + 1)
        noteReview(s, fix + 1, fresh)
        if (fresh) { rv = fresh; reviewFresh = true }
      }
    }
    if (!tests || !tests.passed) return { ...s, tests, review: rv, reviewStale: !reviewFresh, complexity, status: 'rosso' }
    // Green, but the review of the fixed diff never came back: the tournant reviews it.
    if (!reviewFresh) return { ...s, tests, review: rv, reviewStale: true, complexity, status: 'da-rivedere' }
    noteMinorOnly(s.g, rv)
    const serious = seriousOf(s.g, rv)
    if (serious.length) {
      const rep = await implement(s.g, UP[complexity] || 'delicato',
        `Existing worktree: ${s.worktree} (branch ${s.branch}). Review found:
${JSON.stringify(serious)}
Fix these issues and only these.`)
      s.rep = mergeRep(s.rep, rep)
      ;[tests, rv] = await check('post-review')
      noteMinorOnly(s.g, rv)
      const ok = tests && tests.passed && reviewOk(s.g, rv)
      return { ...s, tests, review: rv, complexity, status: ok ? 'servibile' : 'da-rivedere' }
    }
    return { ...s, tests, review: rv, complexity, status: rv ? 'servibile' : 'da-rivedere' }
  },
  // 4. tournant rescues red or to-review groups before handing them to the chef
  async (s) => {
    if (s.status !== 'rosso' && s.status !== 'da-rivedere') return s
    if (s.tests && s.tests.cause === 'infra') {
      log(`infra: ${s.g.id}, nessun tournant (non è un problema di codice)`)
      return { ...s, status: 'rosso' }
    }
    const cmd = verifyCmd(s.g.tests, station(s.g.station))
    // verifica-report writes the per-attempt log only when it runs the command: reused reports leave no file.
    const lastLog = (s.tests && s.tests.log)
      || (!isCommand(cmd) ? 'none (prose verify)'
        : !s.tests ? 'none (no test result)'
          : s.tests.source === 'run' && s.lastAttempt !== undefined ? testLog(s.g.id, s.lastAttempt)
            : s.tests.source === 'reports' ? 'none (reports reused)' : 'none')
    const fix = await withSlot(() => call(
      `Role: tournant of the brigade. Rescue a station that failed. Group ${s.g.id} "${s.g.title}",
task "${A.taskName}", station ${s.g.station || 'partie'}.
${SCOPE(s.g)}
Existing worktree: ${s.worktree} (branch ${s.branch}). Group files (only these): ${s.g.files.join(', ')}
Last test result: ${JSON.stringify(s.tests)}
Last test log: ${lastLog}
Last review${s.reviewStale ? ' (made before the last fixes: the diff has changed since)' : ''}: ${JSON.stringify(inGroupReview(s.g, s.review))}
Out-of-group findings already go to the integration sous-chef: never fix them.
Root cause before fixing: reproduce, form hypotheses, check one at a time. Fix the cause, not the symptom;
then commit in the worktree and run ${cmd} as your very last
command, with no edits after it: the commis reuses its reports.
Station rules: ${station(s.g.station).rules || 'general project rules'}
${COMMON}`,
      { label: `tournant:${s.g.id}`, phase: 'Linea', model: 'opus', effort: 'xhigh', schema: REPORT_SCHEMA, advisor: true },
    ))
    if (!fix || fix.blocked) return { ...s, rep: mergeRep(s.rep, fix), tournant: fix }
    const [tests, rv] = await parallel([
      () => runTests(s.g, s.worktree, 'tournant'),
      () => review(s.g, s.branch, null, 'tournant'),
    ])
    noteReview(s, 'tournant', rv)
    noteMinorOnly(s.g, rv)
    const ok = tests && tests.passed && reviewOk(s.g, rv)
    return { ...s, rep: mergeRep(s.rep, fix), tests, review: rv || s.review, tournant: fix, status: ok ? 'servibile' : s.status }
  },
)

const done = lines.filter(Boolean)
const ready = done.filter((s) => s.status === 'servibile')
const notReady = groups.filter((g) => !ready.some((s) => s.g.id === g.id))
log(`servibili ${ready.length}/${groups.length}`)
if (notReady.length) log(`NON integrati: ${notReady.map((g) => g.id).join(', ')}`)

// ---------- Integrazione ----------
phase('Integrazione')
// Intended barrier: merging needs every group finished.
// Station requests of every group (as before), review findings outside the group only from servibile groups.
const reservedRequests = uniq([
  ...listOf(foundations && foundations.reservedRequests),
  ...done.flatMap((s) => listOf(s.rep && s.rep.reservedRequests)),
  ...ready.flatMap((s) => listOf(s.outOfGroup).map((f) => f.request)),
])
const integration = await call(
  `Role: sous-chef of the brigade. Integrate task "${A.taskName}".
Task worktree: ${A.taskWorktree} (branch ${A.taskBranch}). Start every command with cd there.
1. Merge, one at a time: ${ready.map((s) => s.branch).join(', ') || '(none)'}.
   Each with git merge --no-ff --no-edit <branch>, never fast-forward: the integration commit must never be a
   group commit.
   Do not merge: ${notReady.map((g) => `${A.taskBranch}-${g.id}`).join(', ') || '(none)'}.
2. Apply these reserved-file requests if consistent with the plan: ${JSON.stringify(reservedRequests)}
   One reservedOutcomes entry per request: applied, modified (applied differently: say how), rejected or
   deferred, with the reason; copy each request string unchanged into reservedOutcomes[].request.
   Requests tagged [passe:<id>] are review findings outside that group's files.
   Plan phase C: ${plan.integration ? plan.integration.description : ''}
3. Run only ${verifyCompile}. Fix compile errors caused by the merge.
   Never run the full suite, package, install, a local app run or any other build: the workflow runs the
   full suite and the final reviews right after you, in parallel. Phase C steps that are suite, review or
   knowledge: skip them, the workflow and the chef own them. Phase C steps needing another build or a running
   app (e.g. package, config check at build, local manual run): do not run them, list each one in
   deferredChecks with the exact command or procedure: the chef runs them. Non-build steps (e.g. read-only
   DB queries, static greps) you run.
4. One commit, only if steps 2-3 changed something: conventional message, scope ${A.taskName}. No push, never
   touch the knowledge base.
Return: branches actually merged; conflicts = git merge conflicts only, each with how solved; reserved files
changed; reservedOutcomes; deviations = every departure from the plan (one line each); compile result;
deferredChecks; commit = HEAD after step 4.
${INTERNAL}
${EXTERNAL}`,
  { label: 'sous-chef:integrazione', phase: 'Integrazione', model: 'opus', effort: 'high', schema: INTEGRATION_SCHEMA },
)
if (!integration) log('ATTENZIONE: il sous-chef non ha restituito il report di integrazione')
else if (!integration.compilePassed) log('ATTENZIONE: compilazione dopo il merge non verde')
if (integration && integration.deferredChecks.length) log(`controlli di fase C lasciati allo chef: ${integration.deferredChecks.length}`)
const notApplied = integration ? listOf(integration.reservedOutcomes).filter((o) => o && (o.status === 'rejected' || o.status === 'deferred')) : []
if (notApplied.length) {
  const n = (st) => notApplied.filter((o) => o.status === st).length
  log(`richieste sui file riservati non applicate: ${notApplied.length} (rifiutate ${n('rejected')}, rinviate ${n('deferred')})`)
}
// A request with no outcome would vanish silently: diff the requests against the outcomes (trimmed text).
const answered = new Set(integration ? listOf(integration.reservedOutcomes).filter(Boolean).map((o) => String(o.request || '').trim()) : [])
const unhandledRequests = reservedRequests.filter((r) => !answered.has(String(r).trim()))
if (unhandledRequests.length) log(`richieste senza esito: ${unhandledRequests.length}`)

// ---------- Suite, passe finale, garde manger: in parallel; plongeur after the suite ----------
// Merging is done: the full suite, the final review and the knowledge drafts are independent.
// The plongeur waits for the suite: plongeurExtra may delete generated dirs the suite uses.
const runSuite = (attempt) => call(
  isCommand(verifyFull)
    ? `Role: commis of the brigade. Modify no files.
Run exactly this one Bash command (full suite, then JSON over every fresh report):
${CHECKER} --worktree "${A.taskWorktree}"${REPORTS} --all --log "${testLog('suite', attempt)}" -- ${verifyFull}
${COPY_REPORT}
Builds take minutes: set the Bash timeout to 600000 ms; if it still times out, run it in background and wait.
${INTERNAL}`
    : `Role: commis of the brigade. Modify no files.
cd into ${A.taskWorktree} and run: ${verifyFull}
Read counts from XML reports (${REPORTS_DIR}), not only console.
passed = true only if no test and no command fails; omit cause when passed.
compileError = true if failure is compile/build.
Report tests, failures, errors, decisive message of each failure (test class + method + first line).
${INTERNAL}`,
  { label: `commis:suite:${attempt}`, phase: 'Suite', model: 'haiku', effort: 'low', schema: TEST_SCHEMA },
).then(dropCauseIfPassed)

const merged = integration ? integration.mergedBranches.filter((b) => ready.some((s) => s.branch === b)) : []
const toClean = ready.filter((s) => merged.includes(s.branch))
const plongeur = () => {
  if (!toClean.length && !A.plongeurExtra) {
    log('plongeur: niente da pulire')
    return Promise.resolve(null)
  }
  return call(
    `Role: plongeur of the brigade. Clean up after service. Touch nothing else.
Start every command with cd into ${A.taskWorktree}.
${toClean.length ? `For each of these groups, already merged into ${A.taskBranch}:
${toClean.map((s) => `- git worktree remove "${s.worktree}" ; git branch -d ${s.branch}`).join('\n')}
Only "git branch -d" (never -D): if git refuses because not merged, leave it and report.
Worktree with uncommitted changes: never force, leave it and report.` : 'No group to remove.'}
${A.plongeurExtra ? `Project cleanup: ${A.plongeurExtra}` : ''}
Never touch worktrees or branches of groups not listed: the chef must see them.
Return removed = each worktree, branch or dir actually removed; left = each one left, with the reason.
${INTERNAL}`,
    { label: 'plongeur', phase: 'Plongeur', model: 'haiku', effort: 'low', schema: CLEANUP_SCHEMA },
  )
}

const FINAL_LENSES = [
  { key: 'piano', role: 'passeFinalePiano', focus: 'plan adherence, missing parts, backward compatibility of API, schema, contracts' },
  { key: 'sicurezza', role: 'passeFinaleSicurezza', focus: 'permission on every endpoint, unvalidated input, sensitive data in logs, per-environment config' },
  { key: 'test', role: 'passeFinaleTest', focus: 'test quality: behavior or just calls, uncovered edge cases and regressions, mocks hiding bugs' },
  { key: 'errori', role: 'passeFinaleErrori', focus: 'swallowed errors, empty catches, fallbacks hiding failures, retry and lost messages, error propagation' },
]
// The garde manger works alongside the final passe: same diff, writes drafts only.
const gardeManger = () => call(
  `Role: garde manger of the brigade: keeper of knowledge. Task "${A.taskName}", repo ${A.repo}.
Full diff: git diff ${A.baseBranch}...${A.taskBranch}. Plan: ${TASK_MD} and ${WALK_MD}.
Knowledge sources: ${A.knowledge && A.knowledge.length ? A.knowledge.join(', ') : 'those named by the repo AGENTS.md/CLAUDE.md'}
Integration report: ${JSON.stringify(integration
    ? { deviations: listOf(integration.deviations), conflicts: listOf(integration.conflicts), reservedOutcomes: listOf(integration.reservedOutcomes), deferredChecks: listOf(integration.deferredChecks) }
    : null)}
Group doubts: ${JSON.stringify(done.filter((s) => s.rep && listOf(s.rep.doubts).length).map((s) => ({ group: s.g.id, doubts: s.rep.doubts })))}
Find every knowledge fact the diff makes false or incomplete, and every new decision, root cause, open point.
Every integration deviation becomes a "decision" draft; doubts and conflicts may be decisions or open points.
If ${KB_MD} exists (earlier run), first rename it to ${KB_PREV_MD} (replace an old one), then write the new file.
Write drafts in ${KB_MD}: per draft type (decision, correction, open point, reference), title, target file per
project rules, ready text, source (diff file:line, or integration report / group doubt).
Draft titles and text are human-facing: ${DOC_LANG}, full prose, project format. Never terse style there.
Never modify the knowledge base, never commit: the chef approves and writes drafts.
Return path = the drafts file; drafts = one entry per draft (type, title, targetFile, source). ${INTERNAL}`,
  { label: 'garde-manger', phase: 'Garde manger', model: 'sonnet', effort: 'medium', schema: KNOWLEDGE_SCHEMA },
)

phase('Passe finale')
const [suiteFirst, knowledgeDrafts, ...finalsRaw] = await parallel([
  () => runSuite(1),
  gardeManger,
  ...FINAL_LENSES.map((l) => () => call(
  `Role: final passe of the brigade. Fresh agent: you did not take part in implementation.
Repo ${A.repo}. Full diff: git diff ${A.baseBranch}...${A.taskBranch}
Plan: ${TASK_MD} and ${WALK_MD}. Lens: ${l.focus}.
The full suite runs in parallel with you. ${NO_BUILD}
Report only real issues, with file, line, severity.
preexisting = true when the issue already exists on ${A.baseBranch} and this diff neither adds nor worsens it.
${SEVERITY}
${INTERNAL}`,
  { label: `passe-finale:${l.key}`, phase: 'Passe finale', model: 'opus', effort: 'high', schema: FINAL_REVIEW_SCHEMA, ...as(l.role) },
  ).then((r) => (r ? { lens: l.key, ...r } : null))),
])
const finals = finalsRaw.filter(Boolean)
if (finals.length < FINAL_LENSES.length) log(`ATTENZIONE: passe finale ${finals.length}/${FINAL_LENSES.length} lenti (agent mancanti o falliti)`)
if (!knowledgeDrafts) log('ATTENZIONE: il garde manger non ha prodotto le bozze di conoscenza')

// Red suite: the sous-chef fixes once, the commis reruns. The final passe did not see this fix.
let suite = suiteFirst
let suiteFix = null
if (suite && !suite.passed && suite.cause === 'infra') {
  log('infra: suite, nessuna correzione del sous-chef (non è un problema di codice)')
} else if (!suite || !suite.passed) {
  phase('Suite')
  log(`suite non verde: ${suite ? `${suite.failures} failures, ${suite.errors} errors` : 'nessun report'}; correzione del sous-chef`)
  suiteFix = await call(
    `Role: sous-chef of the brigade. Full suite of task "${A.taskName}" is red after integration.
Task worktree: ${A.taskWorktree} (branch ${A.taskBranch}). Start every command with cd there.
Suite result: ${JSON.stringify(suite || null)}
Find the root cause and fix it, not the tests, unless a test contradicts the plan.
Run only ${verifyCompile} and the failing test classes; never the full suite: a commis reruns it after you.
Commit, conventional message, scope ${A.taskName}. No push, never touch the knowledge base.
${INTERNAL}
${EXTERNAL}`,
    { label: 'sous-chef:correzione-suite', phase: 'Suite', model: 'opus', effort: 'high', schema: REPORT_SCHEMA },
  )
  suite = await runSuite(2)
  log(`suite dopo la correzione: ${suite && suite.passed ? 'verde' : 'ROSSA'}; la passe finale non ha visto la correzione`)
}

// Minor findings are not fixed by the brigade: one deduplicated list for the chef, who proposes a polish.
const minorMap = new Map()
const addMinors = (from, findings) => {
  for (const f of findings || []) {
    if (f.severity !== 'minore') continue
    const key = `${fileKey(f.file)}:${f.line || ''}:${String(f.issue).toLowerCase().slice(0, 50)}`
    const m = minorMap.get(key)
    if (m) { if (!m.from.includes(from)) m.from.push(from) } else minorMap.set(key, { file: f.file, line: f.line || null, issue: f.issue, from: [from] })
  }
}
// Every review round counts: a minor seen only in an early round is still real.
for (const s of done) for (const r of listOf(s.reviews)) addMinors(`passe:${s.g.id}`, r.findings)
for (const f of finals) addMinors(`passe-finale:${f.lens}`, f.findings)
const minors = [...minorMap.values()].sort((a, b) => fileKey(a.file).localeCompare(fileKey(b.file)) || (a.line || 0) - (b.line || 0))
// Serious final findings split: introduced by the diff (finalIssues) or already on the base branch.
const seriousFinal = finals.flatMap((f) => listOf(f.findings).filter((x) => x.severity !== 'minore').map((x) => ({ ...x, lens: f.lens })))
const finalIssues = seriousFinal.filter((x) => x.preexisting !== true)
const preexistingIssues = seriousFinal.filter((x) => x.preexisting === true)
log(`passe finale: ${finalIssues.length} finding bloccanti/importanti, ${minors.length} minori (lista unica per lo chef), ${preexistingIssues.length} preesistenti a parte`)

phase('Plongeur')
const cleanup = await plongeur()

return {
  taskName: A.taskName,
  foundations,
  groups: done.map((s) => ({
    id: s.g.id,
    status: s.status,
    branch: s.branch,
    worktree: s.worktree,
    tier: s.complexity,
    tests: s.tests,
    station: s.g.station || 'partie',
    review: s.review,
    reviews: listOf(s.reviews),
    outOfGroup: listOf(s.outOfGroup),
    tournant: s.tournant || null,
    doubts: s.rep ? s.rep.doubts : [],
  })),
  notIntegrated: notReady.map((g) => g.id),
  integration,
  unhandledRequests,
  suite,
  suiteFix,
  cleanup,
  finalReview: finals,
  finalIssues,
  preexistingIssues,
  minors,
  knowledgeDrafts,
  knowledgeDraftsMd: KB_MD,
  planCheck,
  flowVersion: FLOW_VERSION,
}

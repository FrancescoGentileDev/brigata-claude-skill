import type { AgentSummary, PhaseInfo, RunSummary } from '../../../src/core/model'
import { AGENT_STATE, fmtDuration, fmtTokens } from '../format'
import { roleOf } from '../roles'

type Props = { run: RunSummary; now: number; selected: string; onSelect: (id: string) => void }

type PhaseState = 'pending' | 'active' | 'done' | 'skipped'

function phaseState(p: PhaseInfo, agents: AgentSummary[], run: RunSummary, laterStarted: boolean): PhaseState {
  if (agents.some(a => a.state === 'running' || a.state === 'queued')) return run.status === 'running' ? 'active' : 'done'
  if (agents.length) return 'done'
  return laterStarted || run.status !== 'running' ? 'skipped' : 'pending'
}

const PHASE_LABEL: Record<PhaseState, string> = { pending: 'in attesa', active: 'in corso', done: 'conclusa', skipped: 'saltata' }

export function PhaseBoard({ run, now, selected, onSelect }: Props) {
  const byPhase = (title: string) => run.agents.filter(a => a.phase === title)
  const orphans = run.agents.filter(a => !a.phase || !run.phases.some(p => p.title === a.phase))
  const startedIdx = run.phases.map(p => byPhase(p.title).length > 0)

  return (
    <div className="phases">
      <ol className="stepper" aria-label="Fasi del workflow">
        {run.phases.map((p, i) => {
          const ag = byPhase(p.title)
          const st = phaseState(p, ag, run, startedIdx.slice(i + 1).some(Boolean))
          const done = ag.filter(a => a.state === 'done').length
          return (
            <li key={p.title} className={`step step-${st}`}>
              <span className="step-dot" aria-hidden>{st === 'done' ? '✓' : i + 1}</span>
              <span className="step-name">{p.title}</span>
              <span className="step-count">{ag.length ? `${done}/${ag.length}` : PHASE_LABEL[st]}</span>
            </li>
          )
        })}
      </ol>

      {run.phases.map((p, i) => {
        const ag = byPhase(p.title)
        const st = phaseState(p, ag, run, startedIdx.slice(i + 1).some(Boolean))
        return (
          <section key={p.title} className={`phase phase-${st}`}>
            <header className="phase-head">
              <h2>
                <span className="phase-num">{i + 1}</span> {p.title}
              </h2>
              <span className="phase-state">{PHASE_LABEL[st]}</span>
            </header>
            {p.detail && <p className="phase-detail">{p.detail}</p>}
            {ag.length > 0 ? (
              <div className="agent-grid">
                {ag.map(a => (
                  <AgentCard key={a.id} a={a} now={now} selected={selected === a.id} onSelect={onSelect} />
                ))}
              </div>
            ) : (
              <p className="muted small">{st === 'skipped' ? 'Nessun agente in questa fase.' : 'Nessun agente ancora partito.'}</p>
            )}
          </section>
        )
      })}

      {orphans.length > 0 && (
        <section className="phase">
          <header className="phase-head">
            <h2>Fuori fase</h2>
          </header>
          <div className="agent-grid">
            {orphans.map(a => (
              <AgentCard key={a.id} a={a} now={now} selected={selected === a.id} onSelect={onSelect} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function AgentCard({ a, now, selected, onSelect }: { a: AgentSummary; now: number; selected: boolean; onSelect: (id: string) => void }) {
  const { role, subject } = roleOf(a.label || 'agente')
  const st = AGENT_STATE[a.state]
  const end = a.state === 'running' ? now : a.endedAt || a.lastActivityAt
  return (
    <button
      className={`agent-card tone-border-${st.tone} ${selected ? 'sel' : ''}`}
      style={{ ['--role-hue' as string]: role.hue }}
      onClick={() => onSelect(selected ? '' : a.id)}
      aria-pressed={selected}
    >
      <div className="agent-top">
        <span className="avatar" aria-hidden>{role.initials}</span>
        <span className="agent-names">
          <span className="agent-role">{role.name}</span>
          <span className="agent-subject">{subject || role.job || a.label}</span>
        </span>
        <span className={`state tone-${st.tone}`}>
          {a.state === 'running' && <span className="pulse" aria-hidden />}
          {st.label}
        </span>
      </div>
      <div className="agent-meta">
        <span className={`chip model-${a.model}`}>{a.model || '?'}</span>
        {a.agentType && <span className="chip">{a.agentType}</span>}
        <span className="num">{fmtDuration(end - a.startedAt)}</span>
        <span className="num">{a.toolCalls} azioni</span>
        <span className="num">{fmtTokens(a.tokens)} tok</span>
      </div>
      {a.state === 'running' && a.lastTool && (
        <div className="agent-now" title={a.lastTool}>
          <span className="faint">ora:</span> {a.lastTool}
        </div>
      )}
      {a.state !== 'running' && a.resultPreview && <div className="agent-result">{a.resultPreview}</div>}
    </button>
  )
}

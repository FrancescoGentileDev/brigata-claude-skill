import type { RunSummary } from '../../../src/core/model'
import { AGENT_STATE, fmtClock, fmtDuration } from '../format'
import { roleOf } from '../roles'

type Props = { run: RunSummary; now: number; selected: string; onSelect: (id: string) => void }

/** Diagramma di Gantt: una barra per agente, raggruppate per fase, sull'asse del tempo del run. */
export function Timeline({ run, now, selected, onSelect }: Props) {
  const start = run.startedAt || Math.min(...run.agents.map(a => a.startedAt || Infinity))
  const end = Math.max(run.status === 'running' ? now : 0, run.endedAt, ...run.agents.map(a => (a.state === 'running' ? now : a.endedAt || a.lastActivityAt)))
  const span = Math.max(1, end - start)
  const pct = (t: number) => `${Math.min(100, Math.max(0, ((t - start) / span) * 100))}%`
  const ticks = [0, 0.25, 0.5, 0.75, 1]

  return (
    <div className="gantt">
      <div className="gantt-axis">
        {ticks.map(f => (
          <span key={f} style={{ left: `${f * 100}%` }}>
            {fmtDuration(f * span)}
          </span>
        ))}
      </div>
      {run.phases.map(p => {
        const ag = run.agents.filter(a => a.phase === p.title)
        if (!ag.length) return null
        return (
          <div key={p.title} className="gantt-phase">
            <div className="gantt-phase-name">{p.title}</div>
            {ag.map(a => {
              const { role, subject } = roleOf(a.label)
              const st = AGENT_STATE[a.state]
              const aEnd = a.state === 'running' ? now : a.endedAt || a.lastActivityAt || a.startedAt
              return (
                <button
                  key={a.id}
                  className={`gantt-row ${selected === a.id ? 'sel' : ''}`}
                  onClick={() => onSelect(selected === a.id ? '' : a.id)}
                  title={`${role.name} ${subject} · ${st.label} · ${fmtClock(a.startedAt)} → ${fmtClock(aEnd)}`}
                >
                  <span className="gantt-label">
                    {role.name}
                    {subject ? ` · ${subject}` : ''}
                  </span>
                  <span className="gantt-track">
                    <span
                      className={`gantt-bar tone-bg-${st.tone}`}
                      style={{ left: pct(a.startedAt), width: `calc(${pct(aEnd)} - ${pct(a.startedAt)})`, ['--role-hue' as string]: role.hue }}
                    />
                  </span>
                  <span className="gantt-dur num">{fmtDuration(aEnd - a.startedAt)}</span>
                </button>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

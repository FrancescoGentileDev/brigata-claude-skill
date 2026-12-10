import type { RunSummary } from '../../../src/core/model'
import { fmtAgo, fmtDuration, RUN_STATUS } from '../format'

type Props = { runs: RunSummary[]; selected: string; now: number; onSelect: (key: string) => void }

export function RunList({ runs, selected, now, onSelect }: Props) {
  return (
    <nav className="runlist" aria-label="Workflow recenti">
      <div className="runlist-title">Workflow</div>
      {runs.length === 0 && <div className="muted small pad">Nessun run recente.</div>}
      {runs.map(r => {
        const st = RUN_STATUS[r.status]
        const done = r.agents.filter(a => a.state === 'done').length
        const end = r.status === 'running' ? now : r.endedAt || r.lastActivityAt
        return (
          <button key={r.key} className={`run-item ${r.key === selected ? 'sel' : ''}`} onClick={() => onSelect(r.key)}>
            <span className={`dot tone-${st.tone}`} aria-hidden />
            <span className="run-item-body">
              <span className="run-item-name">{r.name}</span>
              <span className="run-item-meta">
                {st.label} · {done}/{r.agents.length} · {fmtDuration(end - r.startedAt)}
              </span>
              <span className="run-item-meta faint">
                {r.project} · {fmtAgo(r.lastActivityAt || r.startedAt, now)}
              </span>
            </span>
          </button>
        )
      })}
    </nav>
  )
}

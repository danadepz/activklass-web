import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { RISK_CAVEAT, useClassRisk } from '@/hooks/useClassRisk'
import { formatRiskScore } from '@/lib/riskScoreDisplay'
import { riskReasons } from '@/lib/ai'
import { evidenceText } from '@/lib/riskSignals'
import { recordItems, riskTier, shortReasons } from '@/lib/riskPanel'
import Modal from '@/components/ui/Modal'
import { navy, ink, muted, faint, green, red, goldDeep, line, serif, mono } from '@/theme'

/**
 * Held-out accuracy of the deployed model, from
 * C:/CAPSTONE/ACTIVKLASS_RISK_MODEL_ACCURACY_REPORT.md (2026-12-08, reproduced by
 * activklass-backend/scripts/evaluate_risk_model.py --synthetic-fixture --source synthetic --strategy random).
 * shortcut: keyed to one model version; when the model is retrained, re-run the
 * evaluator and add the new version here (until then the panel says "not measured").
 */
const RISK_MODEL_ACCURACY = {
  'risk-rf-v1': { accuracy: 0.8725, data: 'synthetic' },
}

// In the popup's Why list: grade and quiz evidence first (what the panel is
// about), then the rest in the backend's worst-first order. sort() is stable,
// so ties keep that order.
const FACTOR_ORDER = ['grade_low', 'quiz_average_low', 'quiz_scores_falling']
const factorRank = (s) => {
  const i = FACTOR_ORDER.indexOf(s.code)
  return i === -1 ? FACTOR_ORDER.length : i
}

// Levels from riskTier (lib/riskPanel.js): High >= 0.50, Moderate >= 0.35, Low below.
const TIERS = {
  high: { name: 'High', color: red, chip: 'rgba(192,57,43,0.09)', border: 'rgba(192,57,43,0.25)' },
  medium: { name: 'Moderate', color: goldDeep, chip: 'rgba(245,197,24,0.18)', border: 'rgba(245,197,24,0.45)' },
  low: { name: 'Low', color: green, chip: 'rgba(31,138,91,0.09)', border: 'rgba(31,138,91,0.25)' },
}
const FILTERS = [['all', 'All'], ['high', 'High'], ['medium', 'Moderate'], ['low', 'Low']]

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1)

function accuracyText(training) {
  const m = training && RISK_MODEL_ACCURACY[training.model_version]
  if (!m || training.source !== m.data) return 'Model accuracy: not measured'
  return `Model accuracy: ${(m.accuracy * 100).toFixed(2)}%`
}

function Badge({ tier }) {
  const t = TIERS[tier]
  return (
    <span style={{
      fontSize: 11.5, fontWeight: 700, color: t.color, background: t.chip, border: `1px solid ${t.border}`,
      borderRadius: 999, padding: '3px 10px', whiteSpace: 'nowrap',
    }}>{t.name}</span>
  )
}

const sectionHead = { fontSize: 12, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '0.04em', margin: '16px 0 6px' }
const bulletList = { margin: 0, paddingLeft: 20, listStyle: 'disc', fontSize: 13.5, color: ink, lineHeight: 1.6 }

/**
 * At-risk students -- the model's forecast for one class, kept apart from the
 * grade-threshold lists on the same page: those report marked work, this one
 * projects where a student is heading.
 *
 * The list is short on purpose: name, ID number, one plain line and a
 * High / Moderate / Low badge, filtered by level. View opens a popup with the
 * score, the current grade, every risk factor and the records behind them,
 * and the hand-off to the student's topic mastery. Students the model could
 * not score sit in a collapsed list under it.
 */
export default function PredictedRisk({ classId, periodId, rows }) {
  const { data, isLoading, isError, error } = useClassRisk(classId, rows, { periodId })
  const [filter, setFilter] = useState('all')
  const [selected, setSelected] = useState(null)

  // The technical cause is for the developer console only; the teacher gets
  // the plain message below.
  useEffect(() => {
    if (isError) console.error('[PredictedRisk] risk evidence or prediction failed:', error?.code ?? error?.status ?? '', error)
  }, [isError, error])

  if (!rows?.length) return null

  const shell = { background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 16, padding: '20px 22px' }
  const title = <h3 style={{ ...serif, fontSize: 18, color: ink, margin: 0 }}>At-risk students</h3>
  const subtitle = (
    <p style={{ fontSize: 12.5, color: muted, margin: '3px 0 0' }}>Forecast from attendance, quizzes, and missing work</p>
  )

  if (isLoading || isError) {
    return (
      <div style={shell}>
        {title}
        <p style={{ fontSize: 13, color: isError ? muted : faint, margin: '6px 0 0' }}>
          {isError
            ? 'Risk predictions could not be loaded right now, so no student has been scored. Try again in a moment.'
            : 'Running the model…'}
        </p>
      </div>
    )
  }

  const results = rows
    .map((r) => ({ row: r, risk: data?.[r.student_id] }))
    .filter((x) => x.risk)
  const notScored = results.filter((x) => x.risk.status === 'insufficient_data')
  const scored = results
    .map((x) => ({ ...x, tier: riskTier(x.risk) }))
    .filter((x) => x.tier)
    .sort((a, b) => (b.risk.score ?? 0) - (a.risk.score ?? 0))
  const counts = {
    high: scored.filter((x) => x.tier === 'high').length,
    medium: scored.filter((x) => x.tier === 'medium').length,
    low: scored.filter((x) => x.tier === 'low').length,
  }
  counts.all = counts.high + counts.medium
  // "All" is everyone worth checking on; low-risk students only under Low.
  const listed = scored.filter((x) => (filter === 'all' ? x.tier !== 'low' : x.tier === filter))
  // Looked up among every scored student, so a filter change does not swap
  // the popup to someone else; a student no longer scored closes it.
  const picked = selected ? scored.find((x) => x.row.student_id === selected) : null

  // Median coverage over every returned row (an all-unscored class must not
  // read 0%), with the weakest student named so one bad row cannot hide.
  const coverages = results.map((x) => x.risk.coverage ?? 0).sort((a, b) => a - b)
  const coverage = coverages.length ? coverages[Math.floor(coverages.length / 2)] : 0
  const worstCoverage = coverages[0] ?? 0
  const training = results.find((x) => x.risk.training)?.risk.training ?? null

  const emptyText = filter === 'all'
    ? (scored.length ? 'No scored student is at high or moderate risk.' : 'No student could be scored yet.')
    : `No students at ${TIERS[filter].name.toLowerCase()} risk.`

  return (
    <div style={shell}>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          {title}
          {subtitle}
          <span style={{
            display: 'inline-block', marginTop: 8, fontSize: 11, fontWeight: 600, color: muted,
            background: 'rgba(14,42,92,0.05)', border: `1px solid ${line}`, borderRadius: 999, padding: '2px 9px',
          }}>
            {accuracyText(training)}
          </span>
          <p style={{ fontSize: 11.5, color: faint, margin: '6px 0 0', lineHeight: 1.45, maxWidth: '70ch' }}>{RISK_CAVEAT}</p>
        </div>
        <div role="group" aria-label="Show students by risk level" className="flex flex-wrap gap-1.5">
          {FILTERS.map(([key, label]) => {
            const on = filter === key
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                onClick={() => setFilter(key)}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 12px', fontSize: 12.5, fontWeight: 600,
                  color: on ? '#FFFFFF' : ink, background: on ? ink : '#FFFFFF',
                  border: `1px solid ${on ? ink : 'rgba(14,42,92,0.18)'}`, borderRadius: 999, cursor: 'pointer',
                }}
              >{label}<span style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{counts[key]}</span></button>
            )
          })}
        </div>
      </div>

      {coverage < 0.7 && (
        <p style={{
          fontSize: 12.5, color: goldDeep, background: 'rgba(245,197,24,0.12)',
          border: '1px solid rgba(245,197,24,0.35)', borderRadius: 10, padding: '9px 11px', margin: '14px 0 0',
        }}>
          Only {Math.round(coverage * 100)}% of what the model weighs is known for this class
          {worstCoverage < coverage ? `, and as little as ${Math.round(worstCoverage * 100)}% for one student` : ''}.
          Students with missing inputs are not scored.
        </p>
      )}

      {listed.length === 0 ? (
        <p style={{
          fontSize: 13, color: filter === 'all' && scored.length ? green : muted,
          background: filter === 'all' && scored.length ? 'rgba(31,138,91,0.07)' : 'rgba(14,42,92,0.03)',
          border: `1px solid ${filter === 'all' && scored.length ? 'rgba(31,138,91,0.25)' : line}`,
          borderRadius: 11, padding: '12px 14px', margin: '14px 0 0',
        }}>
          {emptyText}
        </p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: '14px 0 0', borderTop: `1px solid ${line}` }}>
          {listed.map(({ row, risk, tier }) => {
            const reasons = shortReasons(risk.signals, risk.evidence)
            const name = `${row.first_name} ${row.last_name}`
            return (
              <li key={row.student_id} className="flex flex-wrap items-center gap-x-3 gap-y-2" style={{ padding: '12px 2px', borderBottom: `1px solid ${line}` }}>
                {/* Wraps below the name on a phone instead of squeezing it: a
                    long ID number cannot break, so it ran under the score. */}
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: ink }}>
                    {row.last_name}, {row.first_name}
                    {row.lrn && <span style={{ ...mono, fontSize: 11.5, fontWeight: 400, color: faint, marginLeft: 8 }}>{row.lrn}</span>}
                  </div>
                  {reasons.length > 0 && (
                    <div style={{ fontSize: 12.5, color: muted, marginTop: 3 }}>{reasons.join(' · ')}</div>
                  )}
                </div>
                <div className="flex items-center gap-3" style={{ marginLeft: 'auto' }}>
                  <span style={{
                    fontSize: 14, fontWeight: 700, color: TIERS[tier].color, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
                  }}>{formatRiskScore(risk.score) ?? '—'}</span>
                  <Badge tier={tier} />
                  <button
                    type="button"
                    onClick={() => setSelected(row.student_id)}
                    aria-label={`View details for ${name}`}
                    style={{
                      padding: '5px 14px', fontSize: 12.5, fontWeight: 700, color: navy, background: '#FFFFFF',
                      border: '1px solid rgba(14,42,92,0.18)', borderRadius: 8, cursor: 'pointer',
                    }}
                  >View</button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {notScored.length > 0 && (
        <details style={{ marginTop: 14 }}>
          <summary style={{ fontSize: 13, fontWeight: 600, color: muted, cursor: 'pointer' }}>
            {`${notScored.length} ${notScored.length === 1 ? "student doesn't" : "students don't"} have enough records yet`}
          </summary>
          <p style={{ fontSize: 12, color: muted, margin: '6px 0 8px', maxWidth: '70ch' }}>
            The model needs all six inputs to score a student. These lines describe each record; they
            are not a prediction.
          </p>
          <ul className="flex flex-col gap-1.5" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {notScored.map(({ row, risk }) => (
              <li key={row.student_id} style={{ padding: '8px 12px', border: `1px solid ${line}`, borderRadius: 10 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: ink }}>{row.last_name}, {row.first_name}</div>
                {risk.missing?.length > 0 && (
                  <div style={{ fontSize: 12, color: goldDeep, marginTop: 2 }}>
                    Missing: {risk.missing.map((f) => f.replace(/_/g, ' ')).join(', ')}
                  </div>
                )}
                {evidenceText(risk.evidence) && (
                  <div style={{ fontSize: 12, color: faint, marginTop: 2, lineHeight: 1.5 }}>
                    Record: {evidenceText(risk.evidence)}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}

      {picked && (
        <RiskDetails classId={classId} entry={picked} onClose={() => setSelected(null)} />
      )}
    </div>
  )
}

/* The View popup: the level and score, the current grade, every risk factor
   and the records behind them as lists, and the hand-off to topic mastery. */
function RiskDetails({ classId, entry, onClose }) {
  const { row, risk, tier } = entry
  const t = TIERS[tier]
  const why = riskReasons([...(risk.signals ?? [])].sort((a, b) => factorRank(a) - factorRank(b)), 'teacher')
  const records = recordItems(risk.evidence)

  return (
    <Modal
      open
      onClose={onClose}
      title={`${row.last_name}, ${row.first_name}`}
      subtitle={row.lrn ?? undefined}
      footer={(
        <>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '9px 16px', fontSize: 13, fontWeight: 700, color: ink, background: '#FFFFFF',
              border: '1px solid rgba(14,42,92,0.18)', borderRadius: 10, cursor: 'pointer',
            }}
          >Close</button>
          {/* Topic mastery for this student -- the same hand-off the grade
              list on this page uses for its Scaffold button. */}
          <Link
            to={`/teacher/classes/${classId}/scaffolds?student=${row.student_id}`}
            onClick={onClose}
            style={{
              padding: '9px 16px', fontSize: 13, fontWeight: 700, color: '#FFFFFF', background: navy,
              borderRadius: 10, textDecoration: 'none',
            }}
          >Open topic mastery →</Link>
        </>
      )}
    >
      <div className="grid grid-cols-2 gap-2.5">
        <div style={{ padding: '10px 12px', background: t.chip, border: `1px solid ${t.border}`, borderRadius: 11 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: t.color }}>{`${t.name} risk`}</div>
          <div style={{ ...serif, fontSize: 22, lineHeight: 1.2, color: t.color, fontVariantNumeric: 'tabular-nums' }}>
            {formatRiskScore(risk.score) ?? '—'}
          </div>
        </div>
        <div style={{ padding: '10px 12px', background: 'rgba(14,42,92,0.03)', border: `1px solid ${line}`, borderRadius: 11 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: muted }}>Current grade</div>
          <div style={{ ...serif, fontSize: 22, lineHeight: 1.2, color: ink, fontVariantNumeric: 'tabular-nums' }}>
            {row.grade == null ? '—' : Math.round(row.grade)}
          </div>
        </div>
      </div>

      {why.length > 0 && (
        <>
          <h4 style={sectionHead}>Why</h4>
          <ul style={bulletList}>{why.map((w) => <li key={w}>{cap(w)}</li>)}</ul>
        </>
      )}
      {records.length > 0 && (
        <>
          <h4 style={sectionHead}>Records</h4>
          <ul style={bulletList}>{records.map((r) => <li key={r}>{cap(r)}</li>)}</ul>
        </>
      )}

      <p style={{ fontSize: 12, color: faint, margin: '16px 0 0', lineHeight: 1.5 }}>{RISK_CAVEAT}</p>
    </Modal>
  )
}

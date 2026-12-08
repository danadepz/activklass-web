import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { RISK_CAVEAT, useClassRisk } from '@/hooks/useClassRisk'
import { formatRiskScore } from '@/lib/riskScoreDisplay'
import { missingText, popupReasons, recordItems, shortReasons, summarizeRisk } from '@/lib/riskPanel'
import Modal from '@/components/ui/Modal'
import { MetricCard } from '@/components/ui/Card'
import { AlertCircle } from '@/components/icons'
import { navy, ink, muted, faint, red, goldDeep, orangeDeep, blueText, line, serif, mono } from '@/theme'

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

// Levels from riskTier (lib/riskPanel.js), colours from the layout guide:
// red for High, orange for Moderate, blue for Low -- all theme tokens.
const TIERS = {
  high: { name: 'High', color: red, chip: 'rgba(192,57,43,0.09)', border: 'rgba(192,57,43,0.25)' },
  medium: { name: 'Moderate', color: orangeDeep, chip: 'rgba(230,126,34,0.12)', border: 'rgba(230,126,34,0.35)' },
  low: { name: 'Low', color: blueText, chip: 'rgba(63,169,245,0.12)', border: 'rgba(63,169,245,0.35)' },
}
const FILTERS = [['all', 'All'], ['high', 'High'], ['medium', 'Moderate'], ['low', 'Low']]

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
 * The At-Risk Students summary card for the Performance tab's top row. It
 * calls useClassRisk with exactly the arguments the section below passes, so
 * both read the one cached result: one request, and a card that can never
 * disagree with the chips and the list. `enabled` is false when the period
 * has no grades yet -- the section is not shown then either.
 */
export function AtRiskSummaryCard({ classId, periodId, rows, enabled = true }) {
  const { data, isLoading, isError } = useClassRisk(classId, rows, { periodId, enabled })
  const { counts } = summarizeRisk(rows, data)
  const split = [['high', 'high'], ['medium', 'moderate'], ['low', 'low']]
    .filter(([k]) => counts[k] > 0)
    .map(([k, word]) => `${counts[k]} ${word}`)
    .join(' · ')
  const unknown = !enabled || isError
  return (
    <MetricCard
      label="At-Risk Students"
      value={unknown ? '—' : counts.all}
      sub={unknown ? '' : split}
      loading={enabled && isLoading}
      valueColor={red}
      Icon={AlertCircle}
      tint="rgba(192,57,43,0.08)"
      iconColor={red}
    />
  )
}

/**
 * At-Risk Students -- the forecast for one class, kept apart from the
 * Below Very Satisfactory list under it: that one reports marked work, this
 * one projects where a student is heading.
 *
 * Flagged students only (50% and up), High first, then Moderate, then Low,
 * with chips to filter by level. Each row is the name, the ID number, two or
 * three plain reasons, the percentage, the level and View; View opens a popup
 * with the full reasons and the records behind them. A student also on the
 * Below VS list (`belowVsIds`) gets a small tag. Students without enough
 * records sit in a collapsed list under it.
 */
export default function PredictedRisk({ classId, periodId, rows, belowVsIds, enabled = true }) {
  const { data, isLoading, isError, error } = useClassRisk(classId, rows, { periodId, enabled })
  const [filter, setFilter] = useState('all')
  const [selected, setSelected] = useState(null)

  // The technical cause is for the developer console only; the teacher gets
  // the plain message below.
  useEffect(() => {
    if (isError) console.error('[PredictedRisk] risk evidence or prediction failed:', error?.code ?? error?.status ?? '', error)
  }, [isError, error])

  if (!rows?.length) return null

  const shell = { background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 16, padding: '20px 22px' }
  const title = <h3 style={{ ...serif, fontSize: 18, color: ink, margin: 0 }}>At-Risk Students</h3>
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
            : 'Checking records…'}
        </p>
      </div>
    )
  }

  const { results, flagged, notScored, counts } = summarizeRisk(rows, data)
  const listed = filter === 'all' ? flagged : flagged.filter((x) => x.tier === filter)
  const alsoBelowVs = new Set(belowVsIds ?? [])
  // Looked up among every flagged student, so a filter change does not swap
  // the popup to someone else; a student no longer flagged closes it.
  const picked = selected ? flagged.find((x) => x.row.student_id === selected) : null

  // Median coverage over every returned row (an all-unscored class must not read 0%).
  const coverages = results.map((x) => x.risk.coverage ?? 0).sort((a, b) => a - b)
  const coverage = coverages.length ? coverages[Math.floor(coverages.length / 2)] : 0
  const training = results.find((x) => x.risk.training)?.risk.training ?? null

  const emptyText = filter === 'all'
    ? 'No at-risk students this period.'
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
        <p style={{ fontSize: 12.5, color: goldDeep, margin: '12px 0 0' }}>
          {`Only ${Math.round(coverage * 100)}% of the needed records are in yet, so some students have no level.`}
        </p>
      )}

      {listed.length === 0 ? (
        <p style={{
          fontSize: 13, color: muted, background: 'rgba(14,42,92,0.03)', border: `1px solid ${line}`,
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
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span style={{ fontSize: 14, fontWeight: 700, color: ink }}>{row.last_name}, {row.first_name}</span>
                    {row.lrn && <span style={{ ...mono, fontSize: 11.5, color: faint }}>{row.lrn}</span>}
                    {/* The same student is on the Below Very Satisfactory list:
                        a grade already marked, beside this forecast. */}
                    {alsoBelowVs.has(row.student_id) && (
                      <span style={{
                        fontSize: 11, fontWeight: 600, color: goldDeep, background: 'rgba(245,197,24,0.14)',
                        border: '1px solid rgba(245,197,24,0.4)', borderRadius: 999, padding: '1px 8px', whiteSpace: 'nowrap',
                      }}>Also below VS</span>
                    )}
                  </div>
                  {reasons.length > 0 && (
                    <div style={{ fontSize: 12.5, color: muted, marginTop: 3 }}>{reasons.join(' · ')}</div>
                  )}
                </div>
                {/* On a phone the score, badge and View drop below the name
                    together instead of squeezing it. */}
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
            A level needs a grade, attendance, quizzes and work that is due. Each line shows what is
            still needed; it is not a forecast.
          </p>
          <ul className="flex flex-col gap-1.5" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {notScored.map(({ row, risk }) => {
              const records = recordItems(risk.evidence)
              return (
                <li key={row.student_id} style={{ padding: '8px 12px', border: `1px solid ${line}`, borderRadius: 10 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: ink }}>{row.last_name}, {row.first_name}</div>
                  {risk.missing?.length > 0 && (
                    <div style={{ fontSize: 12, color: goldDeep, marginTop: 2 }}>Still needed: {missingText(risk.missing)}</div>
                  )}
                  {records.length > 0 && (
                    <div style={{ fontSize: 12, color: faint, marginTop: 2, lineHeight: 1.5 }}>{records.join(' · ')}</div>
                  )}
                </li>
              )
            })}
          </ul>
        </details>
      )}

      {picked && (
        <RiskDetails classId={classId} entry={picked} onClose={() => setSelected(null)} />
      )}
    </div>
  )
}

/* The View popup: the level and percentage, the current grade, every reason
   and the records behind them as plain lists, and the hand-off to topic mastery. */
function RiskDetails({ classId, entry, onClose }) {
  const { row, risk, tier } = entry
  const t = TIERS[tier]
  const why = popupReasons(risk.signals, risk.evidence)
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
          {/* Topic mastery for this student -- the same hand-off the Below VS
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
          <ul style={bulletList}>{why.map((w) => <li key={w}>{w}</li>)}</ul>
        </>
      )}
      {records.length > 0 && (
        <>
          <h4 style={sectionHead}>Records</h4>
          <ul style={bulletList}>{records.map((r) => <li key={r}>{r}</li>)}</ul>
        </>
      )}

      <p style={{ fontSize: 12, color: faint, margin: '16px 0 0', lineHeight: 1.5 }}>{RISK_CAVEAT}</p>
    </Modal>
  )
}

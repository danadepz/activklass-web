import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { RISK_CAVEAT, useClassRisk } from '@/hooks/useClassRisk'
import { formatRiskScore } from '@/lib/riskScoreDisplay'
import { riskReasons } from '@/lib/ai'
import { evidenceText } from '@/lib/riskSignals'
import { navy, ink, muted, faint, green, red, goldDeep, line, serif } from '@/theme'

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

// Grade and quiz evidence first (what the panel is about), then the rest in
// the backend's worst-first order. sort() is stable, so ties keep that order.
const FACTOR_ORDER = ['grade_low', 'quiz_average_low', 'quiz_scores_falling']
const factorRank = (s) => {
  const i = FACTOR_ORDER.indexOf(s.code)
  return i === -1 ? FACTOR_ORDER.length : i
}

// Same bands as the Students directory badge (riskLevel in
// routes/teacher/students.jsx): High >= 0.50 (= the backend's own flag),
// Moderate >= 0.35. Low is not listed here.
const TIERS = {
  high: { label: 'High risk', color: red, bg: 'rgba(192,57,43,0.05)', border: 'rgba(192,57,43,0.22)', chip: 'rgba(192,57,43,0.09)' },
  medium: { label: 'Moderate risk', color: goldDeep, bg: 'rgba(245,197,24,0.07)', border: 'rgba(245,197,24,0.35)', chip: 'rgba(245,197,24,0.16)' },
}
const tierOf = (risk) => (risk.atRisk || risk.score >= 0.5 ? 'high' : risk.score >= 0.35 ? 'medium' : null)

function accuracyText(training) {
  const m = training && RISK_MODEL_ACCURACY[training.model_version]
  if (!m || training.source !== m.data) return 'Model accuracy: not measured'
  return `Model accuracy: ${(m.accuracy * 100).toFixed(2)}%`
}

/**
 * Predicted at risk -- the model's forecast for one class (one subject), kept
 * apart from the grade-threshold list above it: that list reports marked work,
 * this one projects where a student is heading.
 *
 * Each listed student shows their tier and score, the risk factors behind it
 * (coloured), the records those factors rest on (muted), and a link to their
 * topic mastery. Students the model could not score sit in a collapsed list.
 */
export default function PredictedRisk({ classId, periodId, rows, subject }) {
  const { data, isLoading, isError, error } = useClassRisk(classId, rows, { periodId })

  // The technical cause is for the developer console only; the teacher gets
  // the plain message below.
  useEffect(() => {
    if (isError) console.error('[PredictedRisk] risk evidence or prediction failed:', error?.code ?? error?.status ?? '', error)
  }, [isError, error])

  if (!rows?.length) return null

  const shell = { background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 16, padding: '20px 22px' }
  const title = (
    <h3 style={{ ...serif, fontSize: 18, color: ink, margin: 0 }}>
      Predicted at risk{subject ? <span style={{ color: muted }}> · {subject}</span> : null}
    </h3>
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
  const scored = results.filter((x) => x.risk.status === 'scored')
  const notScored = results.filter((x) => x.risk.status === 'insufficient_data')
  const listed = scored
    .map((x) => ({ ...x, tier: tierOf(x.risk) }))
    .filter((x) => x.tier)
    .sort((a, b) => (b.risk.score ?? 0) - (a.risk.score ?? 0))

  // Median coverage over every returned row (an all-unscored class must not
  // read 0%), with the weakest student named so one bad row cannot hide.
  const coverages = results.map((x) => x.risk.coverage ?? 0).sort((a, b) => a - b)
  const coverage = coverages.length ? coverages[Math.floor(coverages.length / 2)] : 0
  const worstCoverage = coverages[0] ?? 0
  const training = results.find((x) => x.risk.training)?.risk.training ?? null

  return (
    <div style={shell}>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        {title}
        <span style={{
          fontSize: 11.5, fontWeight: 600, color: muted, background: 'rgba(14,42,92,0.05)',
          border: `1px solid ${line}`, borderRadius: 999, padding: '3px 10px', whiteSpace: 'nowrap',
        }}>
          {accuracyText(training)}
        </span>
      </div>
      <p style={{ fontSize: 12, color: faint, margin: '4px 0 14px', lineHeight: 1.45 }}>{RISK_CAVEAT}</p>

      {coverage < 0.7 && (
        <p style={{
          fontSize: 12.5, color: goldDeep, background: 'rgba(245,197,24,0.12)',
          border: '1px solid rgba(245,197,24,0.35)', borderRadius: 10, padding: '9px 11px', margin: '0 0 12px',
        }}>
          Only {Math.round(coverage * 100)}% of what the model weighs is known for this class
          {worstCoverage < coverage ? `, and as little as ${Math.round(worstCoverage * 100)}% for one student` : ''}.
          Students with missing inputs are not scored.
        </p>
      )}

      {listed.length === 0 ? (
        <p style={{
          fontSize: 13, color: green, background: 'rgba(31,138,91,0.07)',
          border: '1px solid rgba(31,138,91,0.25)', borderRadius: 11, padding: '12px 14px', margin: 0,
        }}>
          {scored.length ? 'No scored student is at high or moderate risk.' : 'No student could be scored yet.'}
        </p>
      ) : (
        <ul className="flex flex-col gap-2.5" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {listed.map(({ row, risk, tier }) => {
            const t = TIERS[tier]
            const factors = riskReasons([...(risk.signals ?? [])].sort((a, b) => factorRank(a) - factorRank(b)), 'teacher')
            const records = evidenceText(risk.evidence)
            return (
              <li key={row.student_id} style={{ padding: '12px 14px', background: t.bg, border: `1px solid ${t.border}`, borderRadius: 11 }}>
                <div className="flex items-start gap-3">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, color: ink }}>
                      {row.last_name}, {row.first_name}
                      <span style={{ fontSize: 12, fontWeight: 400, color: muted }}>
                        {' '}· current grade {row.grade == null ? '—' : Math.round(row.grade)}
                      </span>
                    </div>
                    {factors.length > 0 && (
                      <div style={{ fontSize: 12.5, color: ink, marginTop: 6 }}>
                        <span style={{ fontWeight: 700 }}>Why: </span>
                        {factors.map((f) => (
                          <span key={f} style={{
                            display: 'inline-block', margin: '2px 6px 2px 0', padding: '2px 8px', borderRadius: 999,
                            background: t.chip, color: t.color, fontSize: 12,
                          }}>{f}</span>
                        ))}
                      </div>
                    )}
                    {records && (
                      <div style={{ fontSize: 11.5, color: faint, marginTop: 5, lineHeight: 1.5 }}>{records}</div>
                    )}
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0, minWidth: 92 }}>
                    <div style={{ ...serif, fontSize: 20, lineHeight: 1, color: t.color, fontVariantNumeric: 'tabular-nums' }}>
                      {formatRiskScore(risk.score) ?? '—'}
                    </div>
                    <div style={{ fontSize: 10.5, fontWeight: 700, color: t.color, marginTop: 3 }}>{t.label}</div>
                    {/* Topic mastery for this student -- the same hand-off the
                        grade list above uses for its Scaffold button. */}
                    <Link
                      to={`/teacher/classes/${classId}/scaffolds?student=${row.student_id}`}
                      title={`Topic mastery for ${row.first_name}`}
                      style={{ display: 'inline-block', marginTop: 8, fontSize: 12, fontWeight: 700, color: navy, textDecoration: 'none' }}
                    >
                      View details →
                    </Link>
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {notScored.length > 0 && (
        <details style={{ marginTop: 14 }}>
          <summary style={{ fontSize: 13, fontWeight: 700, color: ink, cursor: 'pointer' }}>
            Not scored — not enough data ({notScored.length})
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
    </div>
  )
}

import { RISK_CAVEAT, useClassRisk } from '@/hooks/useClassRisk'
import { riskReasons } from '@/lib/ai'
import { formatRiskScore } from '@/lib/riskScoreDisplay'
import { formatRiskIndicator } from '@/lib/riskIndicatorDisplay'
import { evidenceText } from '@/lib/riskSignals'
import { ink, muted, faint, green, red, goldDeep, line, navy, serif, mono } from '@/theme'

/**
 * Students to check on — the model's view, kept apart from the grade-threshold
 * list on the same page: that list reports work already marked, this one
 * projects where a student is heading from how their attendance, submissions
 * and quiz scores are moving.
 *
 * Redesigned 2026-12-07 to read in one pass: the flagged students come first,
 * each with the reasons a teacher can open a conversation about; the score,
 * the inputs and the model's caveats sit one click away instead of stacked
 * above the names. Nothing is hidden that was shown before -- it is reordered.
 */

// The six model inputs in a teacher's words.
const INPUT_LABELS = [
  ['prior_average_grade', 'Period grade'],
  ['attendance_rate', 'Attendance'],
  ['quiz_average', 'Quiz average (best attempt each)'],
  ['attendance_trend', 'Attendance trend'],
  ['quiz_trend', 'Quiz score trend'],
  ['missing_work_rate', 'Work not handed in'],
]
const LABEL_OF = Object.fromEntries(INPUT_LABELS)
const plainFeature = (key) => (LABEL_OF[key] ?? key.replace(/_/g, ' ')).toLowerCase()

const NEUTRAL_ERROR = 'Risk predictions could not be loaded right now, so no student has been scored.'

function Heading({ children }) {
  return <h3 style={{ ...serif, fontSize: 18, color: ink, margin: 0 }}>{children}</h3>
}

const pill = (color, bg) => ({
  fontSize: 11.5, fontWeight: 700, color, background: bg, borderRadius: 999,
  padding: '3px 10px', whiteSpace: 'nowrap',
})

const disclosure = { cursor: 'pointer', fontSize: 12.5, fontWeight: 700, color: navy }

function InputsTable({ risk }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2" style={{ margin: '8px 0 0', fontSize: 12 }}>
      {INPUT_LABELS.map(([key, label]) => (
        <div key={key} className="flex justify-between gap-2">
          <dt style={{ color: muted }}>{label}</dt>
          <dd style={{ margin: 0, color: ink }}>{formatRiskIndicator(key, risk.inputs?.[key])}</dd>
        </div>
      ))}
    </dl>
  )
}

function FlaggedStudent({ row, risk }) {
  const reasons = riskReasons(risk.signals, 'teacher')
  const basis = evidenceText(risk.evidence)
  return (
    <li style={{ padding: '12px 14px', background: 'rgba(192,57,43,0.05)', border: '1px solid rgba(192,57,43,0.22)', borderRadius: 11 }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span style={{ fontSize: 14, fontWeight: 700, color: ink }}>{row.last_name}, {row.first_name}</span>
        <span style={pill(red, 'rgba(192,57,43,0.1)')}>High risk</span>
      </div>
      <div style={{ fontSize: 13, color: ink, marginTop: 6 }}>
        {reasons.length
          ? <>Why: {reasons.join(' · ')}</>
          : <span style={{ color: muted }}>No single indicator stands out. Open their record to see what changed.</span>}
      </div>
      <div style={{ fontSize: 12, color: muted, marginTop: 3 }}>
        Current grade {row.grade == null ? '—' : Math.round(row.grade)}
      </div>
      <details style={{ marginTop: 8 }}>
        <summary style={disclosure}>Show the data behind this</summary>
        <p style={{ fontSize: 12, color: muted, margin: '6px 0 0' }}>
          Model score {formatRiskScore(risk.score) ?? '—'} (uncalibrated: it ranks students, it is not a chance of failing).
        </p>
        <InputsTable risk={risk} />
        {basis && <p style={{ fontSize: 11.5, color: faint, margin: '6px 0 0' }}>Based on: {basis}</p>}
      </details>
    </li>
  )
}

function AboutScore({ training, globalFactors }) {
  return (
    <details style={{ marginTop: 14 }}>
      <summary style={disclosure}>About this score</summary>
      <div style={{ fontSize: 12.5, color: muted, lineHeight: 1.55, marginTop: 6, maxWidth: '72ch' }}>
        <p style={{ margin: '0 0 6px' }}>{training?.summary ?? RISK_CAVEAT}</p>
        <p style={{ margin: '0 0 6px' }}>
          A student is listed when the model&apos;s score is 50% or higher. The score ranks students by how
          much their recent record looks like a student who ends the term below passing; it is not a
          probability. The reasons shown are the student&apos;s own recorded indicators that are out of the
          usual range, not the model&apos;s internal weights.
        </p>
        {globalFactors?.length > 0 && (
          <p style={{ margin: 0 }}>
            Across all students, the model leans most on: {globalFactors.map((f) => plainFeature(f.feature)).join(', ')}.
          </p>
        )}
      </div>
    </details>
  )
}

export default function PredictedRisk({ classId, periodId, rows }) {
  const { data, isLoading, isError, refetch } = useClassRisk(classId, rows, { periodId })

  const shell = { background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 16, padding: '20px 22px' }

  if (!rows?.length) return null

  if (isLoading) {
    return (
      <div style={shell}>
        <Heading>Students to check on</Heading>
        <p style={{ fontSize: 13, color: faint, margin: '6px 0 0' }}>Checking recent records…</p>
      </div>
    )
  }

  // Never the exception: a teacher cannot act on it (useClassRisk logs it).
  if (isError) {
    return (
      <div style={shell}>
        <Heading>Students to check on</Heading>
        <p role="alert" style={{ fontSize: 13, color: muted, margin: '6px 0 10px' }}>{NEUTRAL_ERROR}</p>
        <button type="button" onClick={() => refetch?.()} style={{ fontSize: 12.5, fontWeight: 700, color: navy, background: 'none', border: `1px solid ${navy}`, borderRadius: 8, padding: '6px 12px', cursor: 'pointer' }}>
          Try again
        </button>
      </div>
    )
  }

  const results = rows.map((r) => ({ row: r, risk: data?.[r.student_id] })).filter((x) => x.risk)
  const scored = results.filter((x) => x.risk.status === 'scored')
  const unscored = results.filter((x) => x.risk.status !== 'scored')
  const flagged = scored.filter((x) => x.risk.atRisk).sort((a, b) => (b.risk.score ?? 0) - (a.risk.score ?? 0))

  // Coverage varies per student (trends need enough days or attempts), so the
  // median is reported and the weakest student named beside it.
  const coverages = results.map((x) => x.risk.coverage ?? 0).sort((a, b) => a - b)
  const coverage = coverages.length ? coverages[Math.floor(coverages.length / 2)] : 0
  const worstCoverage = coverages[0] ?? 0
  const training = scored[0]?.risk.training ?? null
  const globalFactors = scored.find((x) => x.risk.globalFactors?.length)?.risk.globalFactors ?? []

  return (
    <div style={shell}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Heading>Students to check on{flagged.length ? ` (${flagged.length})` : ''}</Heading>
        {scored.length > 0 && (
          <span style={{ ...mono, fontSize: 11.5, color: faint }}>{flagged.length} of {scored.length} scored students</span>
        )}
      </div>
      <p style={{ fontSize: 12.5, color: muted, margin: '4px 0 12px' }}>
        An early guide from recent attendance, quiz scores and missing work, not a final result.
      </p>

      {coverage < 0.7 && (
        <p style={{ fontSize: 12.5, color: goldDeep, background: 'rgba(245,197,24,0.12)', border: '1px solid rgba(245,197,24,0.35)', borderRadius: 10, padding: '9px 11px', margin: '0 0 12px' }}>
          Only {Math.round(coverage * 100)}% of what the model weighs is known for this class
          {worstCoverage < coverage ? `, and as little as ${Math.round(worstCoverage * 100)}% for one student` : ''}.
          Students without enough records are not scored.
        </p>
      )}

      {flagged.length > 0 ? (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }} aria-label="Students to check on">
          {flagged.map(({ row, risk }) => <FlaggedStudent key={row.student_id} row={row} risk={risk} />)}
        </ul>
      ) : scored.length > 0 ? (
        <p style={{ fontSize: 13, color: green, background: 'rgba(31,138,91,0.07)', border: '1px solid rgba(31,138,91,0.25)', borderRadius: 11, padding: '12px 14px', margin: 0 }}>
          No student is at high risk right now.
        </p>
      ) : (
        <p style={{ fontSize: 13, color: muted, margin: 0 }}>
          No student has enough recorded evidence to be scored yet.
        </p>
      )}

      {unscored.length > 0 && (
        <details style={{ marginTop: 12 }}>
          <summary style={disclosure}>
            Not scored yet ({unscored.length}): not enough recorded evidence
          </summary>
          <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'grid', gap: 8 }}>
            {unscored.map(({ row, risk }) => (
              <li key={row.student_id} style={{ fontSize: 12.5, color: ink }}>
                <strong>{row.last_name}, {row.first_name}</strong>
                {risk.missing?.length > 0 && (
                  <div style={{ color: muted }}>Not yet available: {risk.missing.map(plainFeature).join(', ')}</div>
                )}
                {risk.evidence && <div style={{ color: faint }}>Record: {evidenceText(risk.evidence)}</div>}
                {risk.status === 'model_unavailable' && <div style={{ color: goldDeep }}>The model could not return a score for this student.</div>}
              </li>
            ))}
          </ul>
          <p style={{ fontSize: 11.5, color: faint, margin: '6px 0 0' }}>These are recorded counts; they are not a prediction.</p>
        </details>
      )}

      <AboutScore training={training} globalFactors={globalFactors} />
    </div>
  )
}

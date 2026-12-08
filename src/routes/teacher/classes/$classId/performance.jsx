import { useCallback, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { collection, doc, getDoc, getDocs } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { fetchUsersByIds } from '@/lib/roster'
import { useQuizzes } from '@/hooks/useQuizzes'
import { useAutoPostScores } from '@/hooks/useQuizRecordSync'
import { quizzesToAutoPost } from '@/lib/quizToRecord'
import { computeFinalGrade, gradePolicy, isPassingGrade, pointScaleBands } from '@/lib/grading'
import { riskGradeInput } from '@/lib/riskSignals'
import { navy, navyDeep, ink, gold, goldDeep, muted, faint, green, blueText, red, line, serif, mono, sansFamily as sans } from '@/theme'
import { ArrowRight, BarChart, Check, TrendingUp } from '@/components/icons'
import { GoldArrowDot } from '@/components/ui/Button'
import { MetricCard, Panel } from '@/components/ui/Card'
import PredictedRisk, { AtRiskSummaryCard } from '@/components/PredictedRisk'
import { SkeletonStats, SkeletonTable } from '@/components/ui/Skeleton'
import InfoTooltip from './InfoTooltip'

function fmt(v) {
  return v === null || v === undefined ? '—' : v.toFixed(2).replace(/\.00$/, '')
}

function gradeColor(v) {
  if (v == null) return muted
  if (v >= 90) return green
  if (v >= 85) return blueText
  if (v >= 75) return ink
  if (v >= 70) return goldDeep
  return red
}

// --- data loading (mirrors ClassRecordPage's grade computation) -----------

// Two rounds instead of four reads in a row: the gradebook and the class do
// not depend on each other, and neither do the roster and the assessments.
async function loadPerf(classId) {
  const [gbSnap, classSnap] = await Promise.all([
    getDoc(doc(db, 'gradebooks', classId)),
    getDoc(doc(db, 'classes', classId)),
  ])
  const gb = gbSnap.exists() ? gbSnap.data() : {}
  const configured = Boolean(gb.configured && gb.periods?.length && gb.components?.length)

  if (!classSnap.exists()) throw new Error('Class not found')
  const ids = classSnap.data().student_ids ?? []
  const [users, aSnap] = await Promise.all([
    ids.length ? fetchUsersByIds(ids) : [],
    configured ? getDocs(collection(db, 'gradebooks', classId, 'assessments')) : null,
  ])
  const students = users
    .map((u) => ({
      student_id: u.id,
      first_name: u.first_name,
      last_name: u.last_name,
      lrn: u.lrn ?? u.student_number ?? null,
      // Only used as a risk-model indicator; it carries ~1% of the model's
      // weight, so its absence barely moves coverage.
      age: u.age ?? null,
    }))
    .sort((a, b) => `${a.last_name} ${a.first_name}`.localeCompare(`${b.last_name} ${b.first_name}`))

  const assessments = aSnap ? aSnap.docs.map((d) => ({ id: d.id, ...d.data() })) : []

  return {
    configured,
    periods: gb.periods ?? [],
    components: gb.components ?? [],
    mode: gb.grading_mode ?? 'deped_k12',
    // Pass mark + point-scale direction, defaults filled (lib/grading.js).
    policy: gradePolicy(gb),
    overrides: gb.overrides ?? {},
    students,
    assessments,
  }
}

function gradeForPeriod(bundle, periodAssessments, studentId, periodId) {
  const studentScores = {}
  for (const a of periodAssessments) {
    const sc = a.scores?.[studentId]
    if (sc) studentScores[a.id] = sc
  }
  const componentsWithA = bundle.components.map((c) => ({
    ...c,
    assessments: periodAssessments.filter((a) => a.component_id === c.id),
  }))
  const { final, breakdown } = computeFinalGrade(componentsWithA, studentScores, bundle.mode, bundle.policy)
  const override = bundle.overrides?.[periodId]?.[studentId]
  return { components: breakdown, grade: override != null ? override : final }
}

/* Per-student rows for one period — a student counts as "assessed" only when
   they have at least one recorded score (or a manual override), so unassessed
   students don't drag the stats to zero. */
function buildRows(bundle, period) {
  const periodAssessments = bundle.assessments.filter((a) => a.period_id === period.id)
  return bundle.students.map((s) => {
    const g = gradeForPeriod(bundle, periodAssessments, s.student_id, period.id)
    const hasScore = periodAssessments.some((a) => a.scores?.[s.student_id])
    const override = bundle.overrides?.[period.id]?.[s.student_id]
    const present = hasScore || override != null
    return { ...s, grade: present ? g.grade : null, components: g.components }
  })
}

// --- presentational bits --------------------------------------------------

/* Local alias over the shared Panel so existing call sites keep their
   `right` slot name. */
function Card({ title, sub, children, right }) {
  return (
    <Panel title={title} sub={sub} action={right}>
      {children}
    </Panel>
  )
}

const BINS = [
  { label: '< 75', min: 0, max: 74.999, bar: 'rgba(192,57,43,0.85)' },
  { label: '75–79', min: 75, max: 79.999, bar: 'rgba(245,197,24,0.95)' },
  { label: '80–84', min: 80, max: 84.999, bar: 'rgba(14,42,92,0.85)' },
  { label: '85–89', min: 85, max: 89.999, bar: 'rgba(63,169,245,0.85)' },
  { label: '90+', min: 90, max: 1000, bar: 'rgba(31,138,91,0.85)' },
]

function EmptyBox({ children }) {
  return (
    <div style={{ background: 'rgba(14,42,92,0.03)', border: '1px dashed rgba(14,42,92,0.16)', borderRadius: 12, padding: 28, textAlign: 'center', fontSize: 13.5, color: muted, lineHeight: 1.5 }}>
      {children}
    </div>
  )
}

// --- page -----------------------------------------------------------------

export default function PerformancePage() {
  const { classId } = useParams()
  const [periodId, setPeriodId] = useState(null)
  const queryClient = useQueryClient()
  // Its own entry under the class record's prefix: loadPerf and the record
  // page's loadBundle return different shapes, and sharing one key handed
  // whichever page opened second the other's data. Everything that refreshes
  // ['fs-record', classId] still refreshes this.
  const { data: bundle, isLoading, isError } = useQuery({
    queryKey: ['fs-record', classId, 'performance'],
    queryFn: () => loadPerf(classId),
  })
  // Started at once, beside the gradebook, rather than after it.
  const { data: quizzes, isLoading: quizzesLoading, isError: quizzesError } = useQuizzes()

  const refreshRecord = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['fs-record', classId] }),
    [queryClient, classId],
  )
  // Performance uses the same idempotent poster as Class Record. The record
  // route is not mounted here, so this is the single active sync process; it
  // preserves hand-entered scores through quizScoreCells before writing.
  const autoPost = useAutoPostScores({
    classId,
    quizzes: quizzesToAutoPost(quizzes ?? [], classId),
    enabled: !!bundle?.configured && !quizzesLoading && !quizzesError,
    onPosted: refreshRecord,
  })

  if (isLoading || (bundle?.configured && (quizzesLoading || autoPost.status === 'posting'))) {
    return (
      <>
        <div className="mb-4"><SkeletonStats count={4} label="Loading performance" /></div>
        <SkeletonTable rows={6} cols={4} label="Loading grade distribution" />
      </>
    )
  }
  if (!bundle) return <p style={{ color: red }}>Performance data could not be loaded. Try again in a moment.</p>

  const syncNotice = isError
    ? 'The latest gradebook data could not be refreshed. Showing the last available results.'
    : quizzesError
      ? 'Quiz results could not be refreshed. Performance may not include recent quiz submissions.'
    : autoPost.skipped.length
      ? `Some quiz scores could not be refreshed: ${autoPost.skipped.join(' ')}`
      : null

  const header = (
    <h1 className="text-[clamp(26px,3.5vw,32px)]" style={{ ...serif, lineHeight: 1.1, letterSpacing: '-0.01em', margin: '0 0 4px', color: ink, display: 'flex', alignItems: 'center' }}>
      Performance
      <InfoTooltip label="How Performance and Risk are calculated">
        Performance (the figures on this tab) is computed from this class's own record, for the
        grading period selected above — nothing from other classes or other periods.
        <br /><br />
        Risk is a separate forecast, from attendance (its level and its recent trend), quiz
        performance (level and trend), missing or unsubmitted work, and the student's grade.
        A student is listed at 50% or more: Low 50–64%, Moderate 65–79%, High 80% and up. The
        percentage ranks students by the forecast; it is not a chance of failing. Students
        without enough records yet are listed separately.
      </InfoTooltip>
    </h1>
  )

  if (!bundle.configured) {
    return (
      <div>
        {header}
        {syncNotice && <p role="status" className="mb-3" style={{ color: goldDeep, fontSize: 13 }}>{syncNotice}</p>}
        <div className="mt-6 text-center" style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 16, padding: 40 }}>
          <p style={{ color: muted, margin: 0 }}>Set up grading periods and components first — analytics are computed from the class record.</p>
          <Link to={`/teacher/classes/${classId}/grading`} className="mt-4 inline-flex transition hover:brightness-110" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 20px', fontSize: 14, fontWeight: 700, fontFamily: sans, color: '#FAFAF6', background: navy, borderRadius: 11, textDecoration: 'none', boxShadow: `0 3px 0 ${navyDeep}` }}>
            Open Grading Setup
            <GoldArrowDot><ArrowRight className="h-3 w-3" /></GoldArrowDot>
          </Link>
        </div>
      </div>
    )
  }

  const period = bundle.periods.find((p) => p.id === periodId) ?? bundle.periods[0]
  const rows = buildRows(bundle, period)
  const graded = rows.filter((r) => r.grade != null)
  const vals = graded.map((r) => r.grade)
  const pointScale = bundle.mode === 'ched_point'
  const lowerIsBetter = pointScale && bundle.policy.point_scale_direction !== 'inverted'
  const bestFirst = (a, b) => lowerIsBetter ? a.grade - b.grade : b.grade - a.grade
  // Point grades use the existing conversion bands, never percentage cutoffs.
  const bands = pointScale ? pointScaleBands(bundle.policy) : []
  const performancePercent = (grade) => pointScale
    ? (bands.find((b) => lowerIsBetter ? grade <= b.point : grade >= b.point)?.from ?? 0)
    : grade
  // The model schema uses a 0–100 grade. CHED point grades are converted using
  // the configured point-scale band; passing 1.25 as a percentage would be a
  // unit error. Keep the displayed grade untouched.
  // A2/A7 (2026-11-22): every student goes to the model, but a grade only
  // when the selected period has valid graded work behind it (or a teacher
  // override). A student without one comes back as insufficient data rather
  // than silently dropping out of the risk panel.
  const periodAssessments = bundle.assessments.filter((a) => a.period_id === period.id)
  const riskRows = rows.map((r) => ({
    ...r,
    riskGrade: riskGradeInput({
      grade: r.grade, periodAssessments, studentId: r.student_id,
      override: bundle.overrides?.[period.id]?.[r.student_id], toPercent: performancePercent,
    }),
  }))

  const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null
  // The gradebook's own pass mark and point-scale direction, not a fixed 75:
  // on the point scale a 1.25 is a pass, and a class that passes at 60 passes at 60.
  const passed = vals.filter((v) => isPassingGrade(v, bundle.mode, bundle.policy)).length
  const passingRate = vals.length ? `${Math.round((passed / vals.length) * 100)}%` : '—'
  const passMark = bundle.mode === 'ched_point'
    ? `${bundle.policy.point_scale_direction === 'inverted' ? '≥' : '≤'} 3.00`
    : `≥ ${bundle.mode === 'deped_k12' ? 75 : bundle.policy.passing_percent}`
  const hi = vals.length ? (lowerIsBetter ? Math.min(...vals) : Math.max(...vals)) : null

  // distribution
  const dist = BINS.map((b) => ({ ...b, count: graded.filter((r) => performancePercent(r.grade) >= b.min && performancePercent(r.grade) <= b.max).length }))
  const distMax = Math.max(1, ...dist.map((d) => d.count))

  // component averages (class mean of each component's percentage)
  const componentAvgs = bundle.components.map((c) => {
    const cs = graded.map((r) => r.components?.[c.id]).filter((v) => v != null)
    const value = cs.length ? cs.reduce((a, b) => a + b, 0) / cs.length : null
    return { id: c.id, name: c.name, value }
  })

  const top = [...graded].sort(bestFirst).slice(0, 3)
  /* Named for what it counts, not for a judgement: a grade already marked
     below 85. Only the forecast keeps the word "risk" (BACKLOG #3). A student
     on both lists is tagged in the At-Risk section, so the two are read
     together, not as the same claim. */
  const belowVs = [...graded].filter((r) => performancePercent(r.grade) < 85).sort((a, b) => bestFirst(b, a))
  const belowVsIds = belowVs.map((r) => r.student_id)

  const weakestComponent = (r) => {
    let lowest = null
    for (const c of bundle.components) {
      const v = r.components?.[c.id]
      if (v == null) continue
      if (lowest === null || v < lowest.v) lowest = { name: c.name, v }
    }
    return lowest ? `Weakest in ${lowest.name} (${fmt(lowest.v)}%)` : 'Below the Very Satisfactory threshold'
  }

  const periodSelect = (
    <select
      value={period.id}
      onChange={(e) => setPeriodId(e.target.value)}
      className="ak-input"
      style={{ padding: '11px 14px', fontSize: 13, fontWeight: 700, fontFamily: sans, color: ink, background: '#FFFFFF', border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 11, cursor: 'pointer' }}
    >
      {bundle.periods.map((p) => (
        <option key={p.id} value={p.id}>{p.name}</option>
      ))}
    </select>
  )

  if (bundle.students.length === 0) {
    return (
      <div>
        <div className="flex flex-wrap items-start justify-between gap-4" style={{ marginBottom: 24 }}>
          <div>
            {header}
            <p style={{ fontSize: 13.5, color: muted, margin: 0 }}>Class-level analytics, computed from the class record.</p>
          </div>
          {periodSelect}
        </div>
        <EmptyBox>
          No students enrolled yet —{' '}
          <Link to={`/teacher/classes/${classId}`} style={{ color: navy, fontWeight: 600 }}>add students to the roster</Link>.
        </EmptyBox>
      </div>
    )
  }

  return (
    <div>
      {syncNotice && <p role="status" className="mb-3" style={{ color: goldDeep, fontSize: 13 }}>{syncNotice}</p>}
      <div className="flex flex-wrap items-start justify-between gap-4" style={{ marginBottom: 22 }}>
        <div>
          {header}
          <p style={{ fontSize: 13.5, color: muted, margin: 0 }}>
            Class-level analytics for <strong style={{ color: ink }}>{period.name}</strong>, computed from the class record.
          </p>
        </div>
        {periodSelect}
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <MetricCard label="Class Average" value={fmt(avg)} sub={`${graded.length} of ${bundle.students.length} assessed`} Icon={BarChart} tint="rgba(14,42,92,0.07)" iconColor={navy} />
        <MetricCard label="Passing Rate" value={passingRate} sub={`${passed} of ${vals.length} ${passMark}`} valueColor={green} Icon={Check} tint="rgba(31,138,91,0.1)" iconColor={green} />
        {/* Replaces the Below VS card (2026-12-08 layout guide). Same rows,
            period and query as the section below, so the two never disagree
            and the forecast is requested once. Like the section, it runs only
            once the period has grades. */}
        <AtRiskSummaryCard classId={classId} periodId={period.id} rows={riskRows} enabled={graded.length > 0} />
        <MetricCard label={pointScale ? 'Best Grade' : 'Highest'} value={hi == null ? '—' : fmt(hi)} sub={top[0] ? `${top[0].last_name}, ${top[0].first_name}` : ''} valueColor={green} Icon={TrendingUp} tint="rgba(63,169,245,0.13)" iconColor={blueText} />
      </div>

      {graded.length === 0 ? (
        <div className="mt-4">
          <EmptyBox>No grades recorded for {period.name} yet. Enter scores in the Class Record to see analytics here.</EmptyBox>
        </div>
      ) : (
        <>
          {/* The forecast, straight under the summary cards (2026-12-08, the
              owner's layout guide). Deliberately separate from the
              grade-threshold list below: one is a record of marked work, the
              other a forecast. Merging them would let a teacher read a
              prediction as a result; a student on both is tagged instead. */}
          <div className="mt-4">
            <PredictedRisk classId={classId} periodId={period.id} rows={riskRows} belowVsIds={belowVsIds} />
          </div>

          {/* Below Very Satisfactory beside Top Performers (layout guide) */}
          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.2fr_1fr]">
            <div style={{ background: '#FFFFFF', border: '1px solid rgba(245,197,24,0.4)', borderRadius: 16, padding: '20px 22px', boxShadow: '0 0 0 3px rgba(245,197,24,0.06)' }}>
              <h3 style={{ ...serif, fontSize: 18, color: ink, margin: '0 0 4px' }}>Below Very Satisfactory</h3>
              <p style={{ fontSize: 12.5, color: muted, margin: '0 0 14px' }}>
                {pointScale ? 'Below the point-scale band for 85%' : 'Grade under 85'} · grades already marked, not a forecast.
              </p>
              {belowVs.length === 0 ? (
                <EmptyBox>No students below the Very Satisfactory threshold — nice work.</EmptyBox>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {belowVs.map((r) => (
                    <div key={r.student_id} className="flex items-center gap-3" style={{ padding: '12px 14px', background: 'rgba(245,197,24,0.06)', border: '1px solid rgba(245,197,24,0.25)', borderRadius: 11 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="flex items-center gap-2">
                          <span style={{ fontSize: 14, fontWeight: 700, color: ink }}>{r.last_name}, {r.first_name}</span>
                          {r.lrn && <span style={{ ...mono, fontSize: 11, color: faint }}>{r.lrn}</span>}
                        </div>
                        <div style={{ fontSize: 12, color: muted, marginTop: 3 }}>{weakestComponent(r)}</div>
                      </div>
                      <span style={{ ...serif, fontSize: 22, lineHeight: 1, color: goldDeep }}>{fmt(r.grade)}</span>
                      {/* Hand-off to Scaffold Topics with the student carried
                          in the URL, so that page opens on the topics this
                          student is weak in instead of the whole class. */}
                      <Link
                        to={`/teacher/classes/${encodeURIComponent(classId)}/scaffolds?student=${encodeURIComponent(r.student_id)}`}
                        title={`Scaffold topics where ${r.first_name} needs help`}
                        style={{ fontSize: 12, fontWeight: 700, color: navy, textDecoration: 'none', whiteSpace: 'nowrap', padding: '6px 10px', border: `1px solid rgba(14,42,92,0.18)`, borderRadius: 8, background: '#FFFFFF' }}
                      >
                        Scaffold →
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <Card title="Top Performers" right={<span style={{ ...mono, fontSize: 11, color: faint }}>Top {Math.min(3, top.length)}</span>}>
              <div className="flex flex-col gap-2.5">
                {top.map((r, i) => (
                  <div key={r.student_id} className="flex items-center gap-3" style={{ padding: '12px 14px', background: 'rgba(14,42,92,0.03)', borderRadius: 11 }}>
                    <span style={{ ...mono, fontSize: 13, fontWeight: 700, color: gold, minWidth: 26 }}>{String(i + 1).padStart(2, '0')}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 700, color: ink }}>{r.last_name}, {r.first_name}</div>
                      {r.lrn && <div style={{ ...mono, fontSize: 11, color: faint, marginTop: 1 }}>{r.lrn}</div>}
                    </div>
                    <span style={{ ...serif, fontSize: 24, lineHeight: 1, color: gradeColor(performancePercent(r.grade)) }}>{fmt(r.grade)}</span>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          {/* Distribution + component averages */}
          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.2fr_1fr]">
            <Card title="Grade Distribution" sub={`${graded.length} graded students${pointScale ? ' · percentage equivalent bands' : ''}`}>
              <div className="grid items-end" style={{ gridTemplateColumns: 'repeat(5, 1fr)', gap: 12, height: 180, padding: '0 8px', borderBottom: '1px solid rgba(14,42,92,0.08)' }}>
                {dist.map((d) => (
                  <div key={d.label} className="flex flex-col items-center justify-end" style={{ height: '100%', gap: 6 }}>
                    <div style={{ ...serif, fontSize: 18, lineHeight: 1, color: gradeColor(d.min) }}>{d.count}</div>
                    <div style={{ width: '100%', maxWidth: 56, height: Math.max(8, (d.count / distMax) * 140), background: d.bar, borderRadius: '6px 6px 0 0' }} />
                  </div>
                ))}
              </div>
              <div className="grid text-center" style={{ gridTemplateColumns: 'repeat(5, 1fr)', gap: 12, padding: '10px 8px 0' }}>
                {dist.map((d) => (
                  <div key={d.label} style={{ ...mono, fontSize: 11, fontWeight: 700, color: muted }}>{d.label}</div>
                ))}
              </div>
            </Card>

            <Card title="Component Averages" sub="Class mean per grade component">
              <div className="flex flex-col gap-4">
                {componentAvgs.map((c) => (
                  <div key={c.id}>
                    <div className="flex items-center justify-between" style={{ marginBottom: 7 }}>
                      <span style={{ fontSize: 13, fontWeight: 700, color: ink }}>{c.name}</span>
                      <span style={{ ...serif, fontSize: 20, lineHeight: 1, color: gradeColor(c.value) }}>{fmt(c.value)}</span>
                    </div>
                    <div style={{ height: 8, background: 'rgba(14,42,92,0.07)', borderRadius: 999, overflow: 'hidden' }}>
                      <div style={{ width: `${Math.max(0, Math.min(100, c.value ?? 0))}%`, height: '100%', background: gradeColor(c.value), borderRadius: 999, transition: 'width 0.4s' }} />
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  )
}

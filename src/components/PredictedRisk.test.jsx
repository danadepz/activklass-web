import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const riskState = vi.hoisted(() => ({ data: {}, isError: false, error: null }))
vi.mock('@/hooks/useClassRisk', async (importOriginal) => ({
  ...(await importOriginal()),
  useClassRisk: () => ({ data: riskState.data, isLoading: false, isError: riskState.isError, error: riskState.error }),
}))

import { MemoryRouter } from 'react-router-dom'
import PredictedRisk from './PredictedRisk.jsx'

// The panel links each student onward, so it renders inside a router.
const render = (el) => renderToStaticMarkup(<MemoryRouter>{el}</MemoryRouter>)

const row = { student_id: 's1', first_name: 'A', last_name: 'Student', grade: 75 }

describe('teacher predicted-risk status handling', () => {
  beforeEach(() => { riskState.data = {}; riskState.isError = false; riskState.error = null })

  it('does not show a numeric risk score for insufficient evidence', () => {
    // A stale/default score must not leak through when the model says the
    // evidence is insufficient.
    riskState.data = { s1: { status: 'insufficient_data', atRisk: true, score: 0.75, missing: ['quiz_trend'] } }
    const html = render(<PredictedRisk classId="c1" rows={[row]} />)
    expect(html).toMatch(/1 student doesn(&#x27;|')t have enough records yet/)
    expect(html).not.toContain('A Student')
    expect(html).not.toContain('75.00%')
    expect(html).not.toContain('No student is flagged')
    expect(html).not.toContain('On track')
  })

  it('reports the coverage that was recorded even when no student could be scored', () => {
    riskState.data = { s1: { status: 'insufficient_data', atRisk: false, score: null, coverage: 0.26, missing: ['quiz_trend'] } }
    const html = render(<PredictedRisk classId="c1" rows={[row]} />)
    expect(html).toContain('Only 26% of what the model weighs is known')
    expect(html).not.toContain('Only 0%')
  })

  it('A7: names an insufficient-data student with their record, described and unscored', () => {
    riskState.data = {
      s1: {
        status: 'insufficient_data', atRisk: false, score: null, coverage: 0.8, missing: ['quiz_trend', 'prior_average_grade'],
        evidence: { attendance: { marks: 4, held_sessions: 5, not_recorded: 1 }, quizzes: { gradedQuizzes: 1 }, work: { missing: 2, submitted: 1 } },
      },
    }
    const html = render(<PredictedRisk classId="c1" rows={[row]} />)
    expect(html).toMatch(/1 student doesn(&#x27;|')t have enough records yet/)
    expect(html).toContain('Student, A')
    expect(html).toContain('Missing: quiz trend, prior average grade')
    expect(html).toContain('Record: 4 attendance marks of 5 held sessions (1 not recorded)')
    expect(html).toContain('they are not a prediction')
    expect(html).not.toMatch(/(High|Moderate) risk</)
  })

  it('labels a valid result as an uncalibrated score, not a likelihood', () => {
    riskState.data = {
      s1: {
        status: 'scored', atRisk: true, score: 0.73, coverage: 1,
        signals: [], missing: [], training: { real_data: false, summary: 'Synthetic development model.' },
      },
    }
    const html = render(<PredictedRisk classId="c1" rows={[row]} />)
    expect(html).toContain('>High</span>')
    expect(html).not.toContain('likelihood')
  })
})

// 2026-11-23: a failed load is described plainly. The panel cannot tell a
// Firestore read from the prediction call, so it blames neither, and no raw
// exception text reaches the teacher (useClassRisk logs it to the console).
describe('teacher predicted-risk load failure', () => {
  const NEUTRAL = 'Risk predictions could not be loaded right now, so no student has been scored.'
  const FORBIDDEN = [/flask/i, /firebase/i, /firestore/i, /backend/i, /prediction service/i, /permission/i, /traceback/i, /status 5\d\d/i]

  beforeEach(() => { riskState.data = {}; riskState.isError = true })

  it.each([
    ['a refused Firestore evidence read', Object.assign(new Error('Missing or insufficient permissions.'), { name: 'FirebaseError', code: 'permission-denied' })],
    ['a failed quiz query', Object.assign(new Error('FirebaseError: [code=unavailable]: Firestore backend unreachable'), { code: 'unavailable' })],
    ['a prediction API failure', Object.assign(new Error('Request failed with status 502: Traceback (most recent call last) gunicorn worker'), { status: 502 })],
  ])('%s shows the neutral message and nothing of the exception', (_label, error) => {
    riskState.error = error
    const html = render(<PredictedRisk classId="c1" rows={[row]} />)
    expect(html).toContain(NEUTRAL)
    expect(html).toContain('Try again')
    expect(html).not.toContain(error.message)
    if (error.code) expect(html).not.toContain(error.code)
    for (const word of FORBIDDEN) expect(html).not.toMatch(word)
    // Nothing is filled in for the failed evidence: no student, no score, no "on track".
    expect(html).not.toContain('A Student')
    expect(html).not.toContain('Student, A')
    expect(html).not.toMatch(/score \d/)
    expect(html).not.toContain('On track')
    expect(html).not.toContain('No scored students are flagged')
  })

  it('the neutral message never appears on a successful load', () => {
    riskState.isError = false
    riskState.data = { s1: { status: 'scored', atRisk: true, score: 0.73, coverage: 1, signals: [], missing: [], training: { real_data: false, summary: 'Synthetic development model.' } } }
    const html = render(<PredictedRisk classId="c1" rows={[row]} />)
    expect(html).not.toContain(NEUTRAL)
    expect(html).toContain('Student, A')
  })
})

// 2026-12-08: the panel names the subject, states the model's measured
// accuracy (and only for the model version it was measured on), and lists
// grade and quiz factors first.
describe('teacher predicted-risk clarity', () => {
  const scored = (extra = {}) => ({
    s1: {
      status: 'scored', atRisk: true, score: 0.62, coverage: 1, missing: [],
      training: { real_data: false, source: 'synthetic', model_version: 'risk-rf-v1' },
      signals: [
        { code: 'attendance_falling', value: -0.26 },
        { code: 'work_not_submitted', value: 0.35 },
        { code: 'quiz_average_low', value: 61 },
        { code: 'grade_low', value: 72 },
      ],
      evidence: { attendance: { marks: 9, held_sessions: 10 }, quizzes: { gradedQuizzes: 4 }, work: { missing: 3, submitted: 5 } },
      ...extra,
    },
  })
  beforeEach(() => { riskState.isError = false; riskState.error = null })

  it('is titled as a forecast of at-risk students', () => {
    riskState.data = scored()
    const html = render(<PredictedRisk classId="c1" rows={[row]} subject="Science 9" />)
    expect(html).toContain('At-risk students</h3>')
    expect(html).toContain('Forecast from attendance, quizzes, and missing work')
    expect(html).not.toContain('Predicted at risk')
  })

  it('says on the panel itself, not only in the popup, that the model is an early guide on sample data', () => {
    riskState.data = scored()
    const html = render(<PredictedRisk classId="c1" rows={[row]} />)
    expect(html).not.toContain('role="dialog"')
    expect(html).toContain('Risk is an early guide only. It uses sample data')
  })

  it('reports the measured accuracy for the measured model', () => {
    riskState.data = scored()
    const html = render(<PredictedRisk classId="c1" rows={[row]} />)
    expect(html).toContain('Model accuracy: 87.25%')
    expect(html).not.toContain('test cases')
  })

  it('claims no accuracy for a model version that was never measured', () => {
    for (const training of [
      { real_data: false, source: 'synthetic', model_version: 'risk-rf-v2' },
      { real_data: true, source: 'authorized_real', model_version: 'risk-rf-v1' },
      null,
    ]) {
      riskState.data = scored({ training })
      const html = render(<PredictedRisk classId="c1" rows={[row]} />)
      expect(html).toContain('Model accuracy: not measured')
      expect(html).not.toContain('87.25%')
    }
  })

  it('each row is the name, the ID number, one plain line, the score, the badge and a View button', () => {
    riskState.data = scored()
    const html = render(<PredictedRisk classId="c1" rows={[{ ...row, lrn: '120412260026' }]} />)
    const order = ['Student, A', '120412260026', 'Attendance dropping', '3 missing items', 'Quiz average 61%', '>62.00%</span>', '>High</span>', '>View</button>']
      .map((t) => html.indexOf(t))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(html).toContain('aria-label="View details for A Student"')
  })

  it('keeps the factor chips and the records out of the list -- they are in the popup', () => {
    riskState.data = scored()
    const html = render(<PredictedRisk classId="c1" rows={[row]} />)
    expect(html).not.toContain('Why')
    expect(html).not.toContain('9 attendance marks of 10 held sessions')
    expect(html).not.toContain('role="dialog"')
  })

  it("colours each row's score with its level", () => {
    riskState.data = {
      s1: { ...scored().s1, atRisk: true, score: 0.81 },
      s2: { ...scored().s1, atRisk: false, score: 0.42 },
      s3: { ...scored().s1, atRisk: false, score: 0.2 },
    }
    const rows = [row, { ...row, student_id: 's2', first_name: 'B' }, { ...row, student_id: 's3', first_name: 'C' }]
    const html = render(<PredictedRisk classId="c1" rows={rows} />)
    expect(html).toMatch(/color:#C0392B[^>]*>81\.00%<\/span>/)
    expect(html).toMatch(/color:#8B6A00[^>]*>42\.00%<\/span>/)
  })

  it('filters by level with counts; All is High and Moderate, ordered by score, Low left out', () => {
    riskState.data = {
      s1: { ...scored().s1, atRisk: false, score: 0.42 },
      s2: { ...scored().s1, atRisk: true, score: 0.81 },
      s3: { ...scored().s1, atRisk: false, score: 0.2 },
    }
    const rows = [row, { ...row, student_id: 's2', first_name: 'B' }, { ...row, student_id: 's3', first_name: 'C' }]
    const html = render(<PredictedRisk classId="c1" rows={rows} />)
    expect(html).toMatch(/aria-pressed="true"[^>]*>All<span[^>]*>2<\/span>/)
    expect(html).toMatch(/>High<span[^>]*>1<\/span>/)
    expect(html).toMatch(/>Moderate<span[^>]*>1<\/span>/)
    expect(html).toMatch(/>Low<span[^>]*>1<\/span>/)
    expect(html.indexOf('Student, B')).toBeLessThan(html.indexOf('Student, A'))
    expect(html).toContain('>Moderate</span>')
    expect(html).not.toContain('Student, C')
  })

  it('keeps the not-scored list collapsed until opened', () => {
    riskState.data = { s1: { status: 'insufficient_data', atRisk: false, score: null, coverage: 0.8, missing: ['quiz_trend'] } }
    const html = render(<PredictedRisk classId="c1" rows={[row]} />)
    expect(html).toContain('<details')
    expect(html).not.toMatch(/<details[^>]*open/)
  })
})

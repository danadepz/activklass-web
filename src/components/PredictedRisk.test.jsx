import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const riskState = vi.hoisted(() => ({ data: {}, isError: false, error: null, isLoading: false, calls: [] }))
vi.mock('@/hooks/useClassRisk', async (importOriginal) => ({
  ...(await importOriginal()),
  useClassRisk: (...args) => {
    riskState.calls.push(args)
    return { data: riskState.data, isLoading: riskState.isLoading, isError: riskState.isError, error: riskState.error }
  },
}))

import { MemoryRouter } from 'react-router-dom'
import PredictedRisk, { AtRiskSummaryCard } from './PredictedRisk.jsx'

// The panel links each student onward, so it renders inside a router.
const render = (el) => renderToStaticMarkup(<MemoryRouter>{el}</MemoryRouter>)

const row = { student_id: 's1', first_name: 'A', last_name: 'Student', grade: 75 }
const training = { real_data: false, source: 'synthetic', model_version: 'risk-rf-v1' }
const result = (score, extra = {}) => ({
  status: 'scored', atRisk: score >= 0.5, score, coverage: 1, missing: [], training,
  signals: [
    { code: 'attendance_low', value: 0.4 },
    { code: 'work_not_submitted', value: 0.35 },
    { code: 'quiz_average_low', value: 61 },
    { code: 'grade_low', value: 72 },
  ],
  evidence: {
    attendance: { held_sessions: 5, marks: 5, present: 2, late: 0, absent: 3 },
    quizzes: { gradedQuizzes: 4 }, work: { missing: 4, submitted: 4 },
  },
  ...extra,
})
// One student per level, one scored but not flagged, one not scored.
const people = [
  { ...row, student_id: 'hi', first_name: 'Hana', lrn: '120412260026' },
  { ...row, student_id: 'mo', first_name: 'Mara' },
  { ...row, student_id: 'lo', first_name: 'Lito' },
  { ...row, student_id: 'ok', first_name: 'Okay' },
  { ...row, student_id: 'ns', first_name: 'Nora' },
]
const mixed = () => ({
  hi: result(0.86), mo: result(0.7), lo: result(0.55), ok: result(0.3),
  ns: { status: 'insufficient_data', atRisk: false, score: null, coverage: 0.8, missing: ['quiz_trend'] },
})

beforeEach(() => {
  riskState.data = {}; riskState.isError = false; riskState.error = null; riskState.isLoading = false; riskState.calls = []
})

describe('teacher at-risk status handling', () => {
  it('does not show a percentage for a student without enough records', () => {
    // A stale/default score must not leak through when the evidence is insufficient.
    riskState.data = { s1: { status: 'insufficient_data', atRisk: true, score: 0.75, missing: ['quiz_trend'] } }
    const html = render(<PredictedRisk classId="c1" rows={[row]} />)
    expect(html).toMatch(/1 student doesn(&#x27;|')t have enough records yet/)
    expect(html).not.toContain('A Student')
    expect(html).not.toContain('75.00%')
    expect(html).not.toContain('On track')
  })

  it('shortens the coverage warning to one plain line', () => {
    riskState.data = { s1: { status: 'insufficient_data', atRisk: false, score: null, coverage: 0.26, missing: ['quiz_trend'] } }
    const html = render(<PredictedRisk classId="c1" rows={[row]} />)
    expect(html).toContain('Only 26% of the needed records are in yet, so some students have no level.')
    expect(html).not.toContain('Only 0%')
    expect(html).not.toContain('weighs')
  })

  it('lists a not-scored student with what they still need, in plain words', () => {
    riskState.data = {
      s1: {
        status: 'insufficient_data', atRisk: false, score: null, coverage: 0.8, missing: ['quiz_trend', 'prior_average_grade'],
        evidence: { attendance: { marks: 4, held_sessions: 5, present: 4, not_recorded: 1 }, quizzes: { gradedQuizzes: 1 }, work: { missing: 2, submitted: 1 } },
      },
    }
    const html = render(<PredictedRisk classId="c1" rows={[row]} />)
    expect(html).toMatch(/1 student doesn(&#x27;|')t have enough records yet/)
    expect(html).toContain('Student, A')
    expect(html).toContain('Still needed: more graded quizzes with due dates, a grade for this period')
    expect(html).toContain('5 sessions held: 4 present, 1 not marked')
    expect(html).not.toContain('Missing: quiz trend')
    // Only the not-scored section: the accuracy pill above it says "Model".
    const section = html.slice(html.indexOf('<details'))
    expect(section).not.toMatch(/model|six inputs|insufficient/i)
  })

  it('a flagged result is never called a likelihood', () => {
    riskState.data = { s1: result(0.73) }
    const html = render(<PredictedRisk classId="c1" rows={[row]} />)
    expect(html).toContain('>Moderate</span>')
    expect(html).not.toContain('likelihood')
  })

  // Kept from b217a0e: the early-guide note sits on the panel, not only in the popup.
  it('says on the panel itself, not only in the popup, that the forecast is an early guide', () => {
    riskState.data = { s1: result(0.73) }
    const html = render(<PredictedRisk classId="c1" rows={[row]} />)
    expect(html).not.toContain('role="dialog"')
    expect(html).toContain('Risk is an early guide only. Use it as a reminder')
    expect(html).not.toContain('sample data')
  })
})

// 2026-11-23: a failed load is described plainly. The panel cannot tell a
// Firestore read from the prediction call, so it blames neither, and no raw
// exception text reaches the teacher (useClassRisk logs it to the console).
describe('teacher at-risk load failure', () => {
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
    expect(html).not.toContain('Student, A')
    expect(html).not.toMatch(/\d+\.\d\d%/)
  })

  it('the neutral message never appears on a successful load', () => {
    riskState.isError = false
    riskState.data = { s1: result(0.73) }
    const html = render(<PredictedRisk classId="c1" rows={[row]} />)
    expect(html).not.toContain(NEUTRAL)
    expect(html).toContain('Student, A')
  })
})

describe('At-Risk Students section (layout guide, 2026-12-08)', () => {
  it('is titled At-Risk Students, a forecast', () => {
    riskState.data = mixed()
    const html = render(<PredictedRisk classId="c1" rows={people} />)
    expect(html).toContain('At-Risk Students</h3>')
    expect(html).toContain('Forecast from attendance, quizzes, and missing work')
  })

  it('reports the measured accuracy for the measured model, and none for any other', () => {
    riskState.data = mixed()
    expect(render(<PredictedRisk classId="c1" rows={people} />)).toContain('Model accuracy: 87.25%')
    for (const t of [{ ...training, model_version: 'risk-rf-v2' }, { ...training, source: 'authorized_real' }, null]) {
      riskState.data = { s1: result(0.9, { training: t }) }
      const html = render(<PredictedRisk classId="c1" rows={[row]} />)
      expect(html).toContain('Model accuracy: not measured')
      expect(html).not.toContain('87.25%')
    }
  })

  it('chips count each level; All is every flagged student and is selected', () => {
    riskState.data = mixed()
    const html = render(<PredictedRisk classId="c1" rows={people} />)
    expect(html).toMatch(/aria-pressed="true"[^>]*>All<span[^>]*>3<\/span>/)
    expect(html).toMatch(/>High<span[^>]*>1<\/span>/)
    expect(html).toMatch(/>Moderate<span[^>]*>1<\/span>/)
    expect(html).toMatch(/>Low<span[^>]*>1<\/span>/)
  })

  it('sorts High, then Moderate, then Low; a student under 50% and a not-scored one are not listed', () => {
    riskState.data = mixed()
    const html = render(<PredictedRisk classId="c1" rows={people} />)
    const at = (n) => html.indexOf(`Student, ${n}`)
    expect(at('Hana')).toBeLessThan(at('Mara'))
    expect(at('Mara')).toBeLessThan(at('Lito'))
    expect(at('Okay')).toBe(-1)
    // Nora is only in the collapsed not-scored list, after the list.
    expect(html.indexOf('Student, Nora')).toBeGreaterThan(html.indexOf('have enough records yet'))
  })

  it('each row: name, ID, plain reasons, the percentage, the badge, then View', () => {
    riskState.data = mixed()
    const html = render(<PredictedRisk classId="c1" rows={people} />)
    const order = ['Student, Hana', '120412260026', 'Absent 3 of 5 sessions', '4 missing items', 'Quiz average 61%',
      '>86.00%</span>', '>High</span>', '>View</button>'].map((t) => html.indexOf(t))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(html).toContain('aria-label="View details for Hana Student"')
  })

  it('badges and percentages: red for High, orange for Moderate, blue for Low', () => {
    riskState.data = mixed()
    const html = render(<PredictedRisk classId="c1" rows={people} />)
    expect(html).toMatch(/color:#C0392B[^>]*>86\.00%<\/span>/)
    expect(html).toMatch(/color:#A85410[^>]*>70\.00%<\/span>/)
    expect(html).toMatch(/color:#1E6FB0[^>]*>55\.00%<\/span>/)
    expect(html).toMatch(/color:#C0392B[^>]*>High<\/span>/)
    expect(html).toMatch(/color:#A85410[^>]*>Moderate<\/span>/)
    expect(html).toMatch(/color:#1E6FB0[^>]*>Low<\/span>/)
  })

  it('keeps record lines and model terms out of the list', () => {
    riskState.data = mixed()
    const html = render(<PredictedRisk classId="c1" rows={people} />)
    const list = html.slice(html.indexOf('<ul'), html.indexOf('have enough records yet'))
    expect(list).not.toMatch(/sessions held|graded quizzes|due items|Why|uncalibrated|model score/)
    expect(html).not.toContain('role="dialog"')
  })

  it('tags a flagged student who is also below Very Satisfactory', () => {
    riskState.data = mixed()
    const html = render(<PredictedRisk classId="c1" rows={people} belowVsIds={['mo']} />)
    const mara = html.slice(html.indexOf('Student, Mara'), html.indexOf('Student, Lito'))
    expect(mara).toContain('Also below VS')
    expect(html.split('Also below VS').length).toBe(2)
  })

  it('says so plainly when nobody is flagged this period', () => {
    riskState.data = { ok: result(0.3) }
    const html = render(<PredictedRisk classId="c1" rows={people} />)
    expect(html).toContain('No at-risk students this period.')
  })

  it('keeps the not-scored list collapsed until opened', () => {
    riskState.data = mixed()
    const html = render(<PredictedRisk classId="c1" rows={people} />)
    expect(html).toContain('<details')
    expect(html).not.toMatch(/<details[^>]*open/)
  })
})

describe('At-Risk summary card', () => {
  const card = (props = {}) => render(<AtRiskSummaryCard classId="c1" periodId="q1" rows={people} enabled {...props} />)

  it('shows the total and the split, from the same risk reading as the list', () => {
    riskState.data = mixed()
    const html = card()
    expect(html).toContain('At-Risk Students')
    expect(html).toMatch(/>3<\/span>/)
    expect(html).toContain('1 high · 1 moderate · 1 low')
    // Same hook, same arguments as the section -- one request, one reading.
    render(<PredictedRisk classId="c1" periodId="q1" rows={people} />)
    expect(riskState.calls[0]).toEqual(riskState.calls[1])
  })

  it('leaves out a level with nobody in it', () => {
    riskState.data = { hi: result(0.9), h2: result(0.85), mo: result(0.7) }
    expect(card({ rows: [...people, { ...row, student_id: 'h2' }] })).toContain('2 high · 1 moderate')
  })

  it('is tinted red', () => {
    riskState.data = mixed()
    expect(card()).toContain('background:rgba(192,57,43,0.08)')
  })

  it('reads 0 when nobody is flagged, a dash when it could not load or is not run', () => {
    riskState.data = { ok: result(0.3) }
    expect(card()).toMatch(/>0<\/span>/)
    riskState.isError = true
    expect(card()).toMatch(/>—<\/span>/)
    riskState.isError = false
    expect(card({ enabled: false })).toMatch(/>—<\/span>/)
  })
})

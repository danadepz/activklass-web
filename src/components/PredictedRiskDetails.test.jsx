/**
 * The at-risk panel's filter buttons and its View popup (2026-12-08, the
 * owner's mock-up). The component is rendered with its two pieces of state
 * set from here (filter, selected student) and its hooks mocked -- the house
 * pattern for driving a component without a DOM (see AccountMenu.test.jsx).
 * The shared Modal is stubbed to a plain dialog so the popup's contents can be
 * read; Modal's own behaviour is covered by its own tests.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  filter: 'all',
  selected: null,
  setFilter: vi.fn(),
  setSelected: vi.fn(),
  data: {},
}))

vi.mock('react', async (load) => ({
  ...(await load()),
  useEffect: () => {},
  useState: (init) => (init === 'all' ? [state.filter, state.setFilter] : [state.selected, state.setSelected]),
}))
vi.mock('react-router-dom', () => ({
  Link: ({ to, children, ...rest }) => <a href={to} {...rest}>{children}</a>,
}))
vi.mock('@/hooks/useClassRisk', async (importOriginal) => ({
  ...(await importOriginal()),
  useClassRisk: () => ({ data: state.data, isLoading: false, isError: false, error: null }),
}))
vi.mock('@/components/ui/Modal', () => ({
  default: ({ title, subtitle, children, footer }) => (
    <div role="dialog"><h3>{title}</h3><p>{subtitle}</p>{children}{footer}</div>
  ),
}))

import PredictedRisk from './PredictedRisk.jsx'

const training = { real_data: false, source: 'synthetic', model_version: 'risk-rf-v1' }
const evidence = {
  attendance: { marks: 8, held_sessions: 8, present: 3, late: 1, absent: 4 },
  quizzes: { gradedQuizzes: 3 },
  work: { missing: 0, attempted: 3 },
}
const student = (id, first, score, extra = {}) => ({
  row: { student_id: id, first_name: first, last_name: 'Silang', grade: 65, lrn: `12041226000${id.slice(1)}` },
  risk: {
    status: 'scored', atRisk: score >= 0.5, score, coverage: 1, missing: [], training, evidence,
    signals: [
      { code: 'attendance_falling', value: -0.25 },
      { code: 'attendance_low', value: 0.44 },
      { code: 'quiz_average_low', value: 18 },
      { code: 'grade_low', value: 65 },
    ],
    ...extra,
  },
})
// Guide bands: High 80%+, Moderate 65-79%, Low 50-64%.
const people = [student('s1', 'Alab', 0.86), student('s2', 'Bayani', 0.7), student('s3', 'Dalisay', 0.55)]
const rows = people.map((p) => p.row)

/* Walk the element tree, rendering function components on the way, and
   collect every element matching `test`. */
function collect(node, test, out = []) {
  if (Array.isArray(node)) { node.forEach((n) => collect(n, test, out)); return out }
  if (!node || typeof node !== 'object' || !node.props) return out
  if (typeof node.type === 'function') return collect(node.type(node.props), test, out)
  if (test(node)) out.push(node)
  collect(node.props.children, test, out)
  return out
}
const textOf = (node) => renderToStaticMarkup(node).replace(/<[^>]+>/g, '')
const render = () => renderToStaticMarkup(<PredictedRisk classId="c1" periodId="q1" rows={rows} />)

beforeEach(() => {
  vi.clearAllMocks()
  state.filter = 'all'
  state.selected = null
  state.data = Object.fromEntries(people.map((p) => [p.row.student_id, p.risk]))
})

describe('filter buttons', () => {
  it('pressing a level asks for that filter', () => {
    const buttons = collect(PredictedRisk({ classId: 'c1', rows }), (n) => n.type === 'button' && n.props['aria-pressed'] != null)
    expect(buttons.map((b) => textOf(b))).toEqual(['All3', 'High1', 'Moderate1', 'Low1'])
    buttons[3].props.onClick()
    expect(state.setFilter).toHaveBeenCalledWith('low')
  })

  it('High lists only high, Moderate only moderate, Low only low', () => {
    for (const [filter, shown, hidden] of [
      ['high', 'Silang, Alab', ['Silang, Bayani', 'Silang, Dalisay']],
      ['medium', 'Silang, Bayani', ['Silang, Alab', 'Silang, Dalisay']],
      ['low', 'Silang, Dalisay', ['Silang, Alab', 'Silang, Bayani']],
    ]) {
      state.filter = filter
      const html = render()
      expect(html).toContain(shown)
      for (const name of hidden) expect(html).not.toContain(name)
      expect(html).toMatch(new RegExp(`aria-pressed="true"[^>]*>${{ high: 'High', medium: 'Moderate', low: 'Low' }[filter]}<`))
    }
  })

  it('an empty level says so instead of showing a blank list', () => {
    state.data = { s1: people[0].risk, s2: people[1].risk }
    state.filter = 'low'
    expect(render()).toContain('No students at low risk.')
  })
})

describe('View popup', () => {
  it('View opens the popup for that student', () => {
    const views = collect(PredictedRisk({ classId: 'c1', rows }), (n) => n.type === 'button' && /^View details for/.test(n.props['aria-label'] ?? ''))
    expect(views).toHaveLength(3)
    views[1].props.onClick()
    expect(state.setSelected).toHaveBeenCalledWith('s2')
  })

  it('shows nothing until a student is picked', () => {
    expect(render()).not.toContain('role="dialog"')
  })

  it('shows the level with the score, the current grade, then Why and Records as lists', () => {
    state.selected = 's1'
    const html = render()
    const dialog = html.slice(html.indexOf('role="dialog"'))
    expect(dialog).toContain('<h3>Silang, Alab</h3>')
    expect(dialog).toContain('120412260001')
    const order = ['High risk', '86.00%', 'Current grade', '65', 'Why', 'Records'].map((t) => dialog.indexOf(t))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // Plain sentences and plain record lines (layout guide: no raw record
    // lines, no model terms) -- and the 3 quizzes are counted once, not twice.
    for (const item of ['Low current grade (65)', 'Quiz average is 18%', 'Attendance has dropped about 25 points recently',
      'Attendance is 44% (absent 4 of 8 sessions)', '8 sessions held: 3 present, 1 late, 4 absent', '3 quizzes graded',
      '0 of 3 due items missing']) {
      expect(dialog).toMatch(new RegExp(`<li[^>]*>${item.replace(/[()]/g, '\\$&')}</li>`))
    }
  })

  it('keeps the early-guide warning and the hand-off to topic mastery', () => {
    state.selected = 's1'
    const dialog = render().split('role="dialog"')[1]
    expect(dialog).toContain('Risk is an early guide only.')
    expect(dialog).toContain('href="/teacher/classes/c1/scaffolds?student=s1"')
    expect(dialog).toContain('Open topic mastery')
  })

  it('Close clears the picked student', () => {
    state.selected = 's1'
    const [close] = collect(PredictedRisk({ classId: 'c1', rows }), (n) => n.type === 'button' && textOf(n) === 'Close')
    close.props.onClick()
    expect(state.setSelected).toHaveBeenCalledWith(null)
  })

  it('a student who has left the list closes the popup rather than showing someone else', () => {
    state.selected = 'gone'
    expect(render()).not.toContain('role="dialog"')
  })
})

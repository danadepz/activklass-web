/**
 * Class Overview → Record → Attendance change history, as a table
 * (2026-12-04): columns instead of one sentence per change, filters for class
 * day / action / student, and ten rows a page with Previous / Next.
 *
 * Static markup, the house pattern. `seed.filters` / `seed.page` stand in for
 * a click on a filter or on Next, through the table's own useState calls.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const seed = vi.hoisted(() => ({ query: null, filters: null, page: null }))

vi.mock('react', async (importOriginal) => {
  const real = await importOriginal()
  return {
    ...real,
    useState: (init) => {
      if (seed.filters && init && typeof init === 'object' && 'student' in init) return real.useState(seed.filters)
      if (seed.page != null && init === 0) return real.useState(seed.page)
      return real.useState(init)
    },
  }
})
vi.mock('@tanstack/react-query', () => ({ useQuery: () => seed.query }))
vi.mock('@/lib/firebase', () => ({ db: {} }))
vi.mock('@/lib/roster', () => ({ fetchUsersByIds: vi.fn() }))
vi.mock('@/context/useAuth', () => ({ useAuth: () => ({ profile: { school_id: 's' } }) }))
vi.mock('@/hooks/useAdminOverview', () => ({ useAdminOverview: () => ({}) }))

import { AttendanceAuditPanel } from './ClassesTab.jsx'

const at = (minute) => ({ toDate: () => new Date(2026, 10, 25, 16, minute) })
const NAMES = { s1: 'Pangan, Wagas', s2: 'Balingit, Amihan', t1: 'Alcantara, Tadhana' }

/** `n` recordings, newest first, on alternating class days. */
function events(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: `e${i}`,
    date: i % 2 ? '2026-11-24' : '2026-11-25',
    kind: 'record',
    actor_uid: 't1',
    at: at(59 - i),
    student_ids: ['s1', 's2'],
    before_records: {},
    after_records: { s1: { status: 'absent' }, s2: { status: 'absent' } },
    reason: i === 0 ? 'absent kA' : undefined,
  }))
}

function render(list) {
  seed.query = { data: { events: list, names: NAMES }, isLoading: false, isError: false }
  return renderToStaticMarkup(<AttendanceAuditPanel classId="c1" />)
}

const bodyRows = (html) => (html.split('<tbody>')[1] ?? '').split('</tbody>')[0].match(/<tr/g)?.length ?? 0

beforeEach(() => { seed.filters = null; seed.page = null })

describe('the history is a table', () => {
  it('has one labelled column per fact, and the count in the summary', () => {
    const html = render(events(3))
    expect(html).toContain('Attendance change history (view only) (3)')
    for (const h of ['Class Day', 'Changed On', 'Action', 'Students', 'Reason', 'By']) expect(html).toContain(`>${h}</th>`)
    expect(html).not.toContain('<li')
  })

  it('a row reads across: day, time, action, grouped students, reason, teacher', () => {
    const html = render(events(1))
    expect(html).toContain('>11-25-2026</td>')
    expect(html).toContain('11-25-2026 4:59 PM')
    expect(html).toContain('>Recorded')
    expect(html).toContain('2 students: ')
    expect(html).toContain('Balingit, Amihan · Pangan, Wagas')
    expect(html).toContain('absent kA')
    expect(html).toContain('>Alcantara, Tadhana</td>')
  })

  it('offers the three filters, each starting at "All"', () => {
    const html = render(events(3))
    for (const [label, all] of [['Class day', 'All days'], ['Action', 'All actions'], ['Student', 'All students']]) {
      expect(html).toContain(label)
      expect(html).toContain(`<option value="" selected="">${all}</option>`)
    }
    expect(html).toContain('>11-24-2026</option>')
    expect(html).toContain('>Pangan, Wagas</option>')
    expect(html).not.toContain('Clear Filters')
  })
})

describe('ten rows a page, with Previous and Next', () => {
  it('a short history has one page and no pager', () => {
    const html = render(events(4))
    expect(bodyRows(html)).toBe(4)
    expect(html).toContain('Showing 1–4 of 4 changes')
    expect(html).not.toContain('Previous')
  })

  it('a long one shows the first ten; Previous is off, Next is on', () => {
    const html = render(events(23))
    expect(bodyRows(html)).toBe(10)
    expect(html).toContain('Showing 1–10 of 23 changes')
    expect(html).toContain('Page 1 of 3')
    expect(html).toMatch(/disabled="">Previous<\/button>/)
    expect(html).not.toMatch(/disabled="">\s*Next<\/button>/)
  })

  it('on the last page Next is off and the rest are shown', () => {
    seed.page = 2
    const html = render(events(23))
    expect(bodyRows(html)).toBe(3)
    expect(html).toContain('Showing 21–23 of 23 changes')
    expect(html).toContain('Page 3 of 3')
    expect(html).toMatch(/disabled="">\s*Next<\/button>/)
  })
})

describe('colour', () => {
  it('a navy header row with light labels; marks as pills in their register colours; actions as tags', () => {
    const html = render(events(1))
    expect(html).toMatch(/<th style="[^"]*color:#FAFAF6;background:#0E2A5C[^"]*">Class Day<\/th>/)
    expect(html.match(/background:#0E2A5C[^"]*">[^<]*<\/th>/g)).toHaveLength(6)
    expect(html).toMatch(/color:#C0392B;background:rgba\(192,57,43,0.08\);border:1px solid rgba\(192,57,43,0.38\)">Absent<\/span>/)
    expect(html).toContain('>Not marked</span>')
    expect(html).toMatch(/color:#0E2A5C;background:rgba\(14,42,92,0.07\)">Recorded<\/span>/)
  })

  it('rows alternate a faint tint so a wide row is easy to follow across', () => {
    const html = render(events(2))
    expect(html).toMatch(/vertical-align:top;background:#FFFFFF/)
    expect(html).toMatch(/vertical-align:top;background:rgba\(14,42,92,0.025\)/)
  })

  it('a filter in use wears the navy outline; one not in use does not', () => {
    seed.filters = { day: '', kind: 'record', student: '' }
    const html = render(events(3))
    expect(html.match(/border:1.5px solid #0E2A5C/g)).toHaveLength(1)
  })
})

describe('filtered', () => {
  it('by student: only their changes, only their name in the row, and a way back', () => {
    seed.filters = { day: '2026-11-24', kind: '', student: 's1' }
    const html = render(events(23))
    expect(html).toContain('Showing 1–10 of 11 changes (filtered from 23)')
    expect(html).toContain('Pangan, Wagas: ')
    expect(html).not.toContain('2 students')
    expect(html).toContain('Clear Filters')
  })

  it('nothing matching says so inside the table', () => {
    seed.filters = { day: '', kind: 'cancel', student: '' }
    const html = render(events(3))
    expect(html).toContain('No changes match these filters.')
    expect(html).toContain('Showing 0 changes (filtered from 3)')
  })
})

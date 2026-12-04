/**
 * 2026-12-04 — the Term End Dates card asks only for the terms the school's
 * academic calendar uses, and refuses a changed end date in the past.
 *
 * An elementary school (Full School Year, DepEd K-12) was shown 1st/2nd
 * semester and midyear end dates it does not have, and a semester end of
 * 01-17-1997 was accepted -- a past end date archives that whole term the
 * next time a teacher opens My Classes.
 *
 * Static markup for what is shown; the card's own submit handler, called
 * through a small hook harness, for what is sent.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const harness = vi.hoisted(() => ({ direct: false, index: 0, values: [] }))
const mutate = vi.hoisted(() => vi.fn())

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    useState: (initial) => {
      if (!harness.direct) return actual.useState(initial)
      const index = harness.index++
      if (!(index in harness.values)) harness.values[index] = typeof initial === 'function' ? initial() : initial
      return [harness.values[index], (next) => {
        harness.values[index] = typeof next === 'function' ? next(harness.values[index]) : next
      }]
    },
  }
})
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isLoading: false, isError: false }),
  useMutation: () => ({ mutate, mutateAsync: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock('@/context/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'admin', school_id: 's1' } }) }))
vi.mock('@/hooks/useAdminUsers', () => ({
  adminUsersKey: ['fs-admin-users'],
  useAdminUsers: () => ({ data: [], isLoading: false, isError: false, error: null }),
  setUserRole: vi.fn(), setUserStatus: vi.fn(),
}))
vi.mock('@/lib/admin', () => ({
  createUser: vi.fn(), resetPassword: vi.fn(), setAccountDisabled: vi.fn(),
  adminSchoolKey: ['fs-admin-school'], fetchSchoolSettings: vi.fn(), saveSchoolSettings: vi.fn(),
}))
vi.mock('@/lib/csv', () => ({ downloadCsv: vi.fn(), stampedName: (p) => `${p}.csv` }))
vi.mock('@/components/ui/dialogs', () => ({ confirmDialog: vi.fn(async () => true), promptDialog: vi.fn() }))
vi.mock('./BulkUpload', () => ({ default: () => null }))

import { TermDatesCard } from './UsersTab.jsx'

/* "Today" is 2026-01-15 for every test: the picker allows 2026-01-15 to 2028-01-15. */
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 0, 15, 10, 0, 0))
})
afterAll(() => vi.useRealTimers())
beforeEach(() => {
  mutate.mockReset()
  harness.direct = false
  harness.index = 0
  harness.values = []
})

const settingsWith = (term_dates = {}) => ({ school: { id: 's1', name: 'Tabor Hill Elementary', term_dates } })
const props = (calendar, term_dates) => ({
  settings: settingsWith(term_dates), pending: false, error: null, calendar, onRetry: vi.fn(), onSaved: vi.fn(),
})
const render = (calendar, term_dates) => renderToStaticMarkup(<TermDatesCard {...props(calendar, term_dates)} />)
const inputNames = (html) => [...html.matchAll(/<input[^>]*name="([a-z_]+)"/g)].map((m) => m[1])

/* Call the card as a function so its submit handler can be driven directly. */
function card(calendar, term_dates) {
  const p = props(calendar, term_dates)
  return () => {
    harness.direct = true
    harness.index = 0
    const tree = TermDatesCard(p)
    harness.direct = false
    return tree
  }
}
const inputsOf = (tree) => {
  const out = []
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!node || typeof node !== 'object' || !node.props) return
    if (node.type === 'input') out.push(node)
    walk(node.props.children)
  }
  walk(tree)
  return out
}
const type = (tree, name, value) => inputsOf(tree).find((i) => i.props.name === name).props.onChange({ target: { value } })
const submit = (tree) => tree.props.onSubmit({ preventDefault() {} })

describe('Term End Dates card — the terms the school actually has', () => {
  it('shows a Full School Year (DepEd K-12) school only its school year end', () => {
    expect(inputNames(render('school_year'))).toEqual(['school_year_end'])
  })

  it('shows a semestral school its 1st, 2nd and midyear/summer ends', () => {
    expect(inputNames(render('semestral'))).toEqual(['first_sem_end', 'second_sem_end', 'summer_end'])
  })

  it('shows a trimestral school the same three, and says why', () => {
    const html = render('trimestral')
    expect(inputNames(html)).toEqual(['first_sem_end', 'second_sem_end', 'summer_end'])
    expect(html).toContain('Your school uses a trimestral calendar.')
  })

  it('keeps every date for a school with no calendar on record', () => {
    expect(inputNames(render(undefined))).toEqual(['school_year_end', 'first_sem_end', 'second_sem_end', 'summer_end'])
  })

  it('greys out past days and days more than 2 years ahead in the picker', () => {
    const html = render('school_year')
    const input = html.match(/<input[^>]*name="school_year_end"[^>]*>/)?.[0] ?? ''
    expect(input).toContain('min="2026-01-15"')
    expect(input).toContain('max="2028-01-15"')
    expect(html).toMatch(/<form[^>]*novalidate/i)
  })

  it('no longer promises that classes in use are kept active (nothing records that activity)', () => {
    expect(render('school_year')).not.toContain('recent activity')
  })
})

describe('Term End Dates card — what a save sends', () => {
  it('sends only the K-12 date, never the semester dates the school does not use', () => {
    const tree = card('school_year', { school_year_end: '2026-06-30', second_sem_end: '1997-01-17' })
    type(tree(), 'school_year_end', '2026-12-01')
    submit(tree())
    expect(mutate).toHaveBeenCalledWith({ school_year_end: '2026-12-01' })
  })

  it('refuses a changed date in the past and says so, without saving', () => {
    const tree = card('school_year', {})
    type(tree(), 'school_year_end', '1997-01-17')
    submit(tree())
    expect(mutate).not.toHaveBeenCalled()
    const html = renderToStaticMarkup(tree())
    expect(html).toContain('School Year End (K-12) can&#x27;t be in the past. Choose today or a later date.')
  })

  it('sends a cleared date as blank, so the server clears it', () => {
    const tree = card('school_year', { school_year_end: '2026-06-30' })
    type(tree(), 'school_year_end', '')
    submit(tree())
    expect(mutate).toHaveBeenCalledWith({ school_year_end: '' })
  })

  it('sends all three semester dates for a semestral school', () => {
    const tree = card('semestral', { first_sem_end: '2026-05-15' })
    type(tree(), 'second_sem_end', '2026-10-15')
    submit(tree())
    expect(mutate).toHaveBeenCalledWith({ first_sem_end: '2026-05-15', second_sem_end: '2026-10-15', summer_end: '' })
  })
})

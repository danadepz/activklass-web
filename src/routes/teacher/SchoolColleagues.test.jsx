/**
 * The "Your school" card on the Account page, with every hook hard-coded
 * (static markup, the house pattern -- no DOM library here), plus the pure
 * filter behind it.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  profile: { id: 'T1', role: 'teacher', teaching_school_id: 'ucb', teaching_school_name: 'University of Cebu-Banilad' },
  sub: { locks: { quizBank: false, teacherGroups: false } },
  colleagues: { schoolId: 'ucb', schoolName: 'University of Cebu-Banilad', colleagues: [], isLoading: false, isError: false },
}))

vi.mock('@/context/useAuth', () => ({ useAuth: () => ({ profile: state.profile, refreshProfile: vi.fn() }) }))
vi.mock('@/hooks/useMySubscription', () => ({ useMySubscription: () => state.sub }))
vi.mock('@/hooks/useSchoolColleagues', async (importOriginal) => ({
  ...(await importOriginal()),
  useSchoolColleagues: () => state.colleagues,
}))
vi.mock('@/lib/firebase', () => ({ db: {} }))
vi.mock('@/lib/schoolDirectory', () => ({ fetchSchoolDirectory: vi.fn(async () => []) }))

import SchoolColleaguesCard from './SchoolColleagues.jsx'
import { colleagueGroup, pickColleagues } from '@/hooks/useSchoolColleagues'

const render = (el) => renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><MemoryRouter>{el}</MemoryRouter></QueryClientProvider>)

describe('pickColleagues', () => {
  it('drops self, unverified, rejected and deactivated teachers, and sorts by last name', () => {
    const users = [
      { id: 'me', last_name: 'Aaa', first_name: 'Me' },
      { id: 'p', last_name: 'Bbb', first_name: 'Pending', verification_status: 'pending' },
      { id: 'r', last_name: 'Ccc', first_name: 'Rejected', verification_status: 'rejected' },
      { id: 'x', last_name: 'Ddd', first_name: 'Gone', status: 'inactive' },
      { id: 'd', last_name: 'Eee', first_name: 'Off', disabled: true },
      { id: 'z', last_name: 'Zamora', first_name: 'Ana', verification_status: 'approved' },
      { id: 's', last_name: 'Santos', first_name: 'Ben' },
    ]
    expect(pickColleagues(users, 'me').map((u) => u.id)).toEqual(['s', 'z'])
  })

  it('keeps an existing colleague listed while they verify only to pay', () => {
    const users = [{ id: 'l', last_name: 'Lim', verification_status: 'pending', verification_context: 'payment' }]
    expect(pickColleagues(users, 'me').map((u) => u.id)).toEqual(['l'])
  })
})

describe('SchoolColleaguesCard', () => {
  it('lists the colleagues at the school, with a count and no code anywhere', () => {
    state.colleagues = { ...state.colleagues, colleagues: [
      { id: 'a', last_name: 'Santos', first_name: 'Ben', email: 'ben@ucb.edu.ph' },
      { id: 'b', last_name: 'Zamora', first_name: 'Ana', email: 'ana@ucb.edu.ph' },
    ] }
    const html = render(<SchoolColleaguesCard />)
    expect(html).toContain('Your School')
    expect(html).toContain('University of Cebu-Banilad')
    expect(html).toContain('2 colleagues')
    expect(html).toContain('Santos, Ben')
    expect(html).toContain('ana@ucb.edu.ph')
    expect(html).not.toMatch(/code|invite|request/i)
  })

  it('shows a school-issued colleague by login ID, never the internal address', () => {
    state.colleagues = { ...state.colleagues, colleagues: [
      { id: 'a', last_name: 'Balagtas', first_name: 'Tala', login_id: 'bis-110258', email: 'bis-110258@activklass.internal' },
      { id: 'b', last_name: 'Zamora', first_name: 'Ana', email: 'ana@ucb.edu.ph' },
    ] }
    const html = render(<SchoolColleaguesCard />)
    expect(html).toContain('bis-110258')
    expect(html).toContain('ana@ucb.edu.ph')
    expect(html).not.toContain('activklass.internal')
    state.colleagues = { ...state.colleagues, colleagues: [] }
  })

  it('caps the list height so a large roster scrolls instead of stretching the page', () => {
    // T-196 (andecobs-300): "Your School" listed all 24 colleagues at full
    // height with no cap, so a bigger roster stretches the profile page
    // arbitrarily. The owner's decision (a): keep the panel and the
    // addresses, just wrap the list so it scrolls instead of growing.
    state.colleagues = {
      ...state.colleagues,
      colleagues: Array.from({ length: 24 }, (_, i) => ({
        id: `t${i}`, last_name: `Teacher${i}`, first_name: 'A', email: `t${i}@activklass.internal`,
      })),
    }
    const html = render(<SchoolColleaguesCard />)
    const ulStyle = html.match(/<ul style="([^"]*)"/)?.[1] ?? ''
    expect(ulStyle).toMatch(/max-height/)
    expect(ulStyle).toMatch(/overflow-y:\s*auto/)
    state.colleagues = { ...state.colleagues, colleagues: [] }
  })

  it('with nobody else yet, says colleagues appear on their own', () => {
    state.colleagues = { ...state.colleagues, colleagues: [] }
    const html = render(<SchoolColleaguesCard />)
    expect(html).toContain('0 colleagues')
    expect(html).toContain('No other teachers from University of Cebu-Banilad yet')
    expect(html).toContain('nothing to share, request or approve')
  })

  it('a trial sees the card greyed with the paid-plan hint', () => {
    state.sub = { locks: { quizBank: true, teacherGroups: true } }
    const html = render(<SchoolColleaguesCard />)
    expect(html).toContain('Available on a paid plan')
    expect(html).toContain('aria-disabled="true"')
    state.sub = { locks: { quizBank: false, teacherGroups: false } }
  })

  it('an account with no school on it is asked to pick one from the directory', () => {
    state.profile = { ...state.profile, teaching_school_id: '' }
    const html = render(<SchoolColleaguesCard />)
    expect(html).toContain('id="school-pick"')
    expect(html).toContain('Save school')
    expect(html).toContain('grouped with you automatically')
    state.profile = { ...state.profile, teaching_school_id: 'ucb' }
  })
})

describe('colleagueGroup', () => {
  const school = { id: 'demo-school-sanroque', name: 'Saint Roque National High School' }

  it('groups an admin-issued teacher by the school that pays for them', () => {
    // The bug this replaced: teaching_school_id is written only by
    // registration and the picker, so this teacher had none and the card
    // came up empty for the people who most obviously are a school.
    const g = colleagueGroup({ id: 'me', school_id: 'demo-school-sanroque' }, school)
    expect(g.field).toBe('school_id')
    expect(g.id).toBe('demo-school-sanroque')
    expect(g.schoolName).toBe('Saint Roque National High School')
    expect(g.issued).toBe(true)
  })

  it('groups a solo teacher by the school they declared', () => {
    const g = colleagueGroup({ id: 'me', teaching_school_id: 'ucb', teaching_school_name: 'UCB' }, null)
    expect(g.field).toBe('teaching_school_id')
    expect(g.id).toBe('ucb')
    expect(g.schoolName).toBe('UCB')
    expect(g.issued).toBe(false)
  })

  it('prefers the paying school when a teacher somehow carries both', () => {
    // Someone who registered alone, named a school, and was later put on a
    // school's roll. The roll is the stronger claim.
    const g = colleagueGroup(
      { id: 'me', school_id: 'demo-school-sanroque', teaching_school_id: 'ucb', teaching_school_name: 'UCB' },
      school,
    )
    expect(g.field).toBe('school_id')
    expect(g.schoolName).toBe('Saint Roque National High School')
  })

  it('has nothing to group by when the teacher has no school of either kind', () => {
    // What sends the card to the directory picker -- and the only case that
    // should, now that an issued teacher is no longer swept in here.
    expect(colleagueGroup({ id: 'me' }, null).id).toBe('')
    expect(colleagueGroup(null, null).id).toBe('')
  })

  it('never puts one school name over another school list', () => {
    // The school document has not loaded yet (a failed read is null by
    // design in AuthContext). Better an empty heading than the affiliation
    // label sitting above colleagues drawn from the paying school.
    const g = colleagueGroup({ id: 'me', school_id: 'demo-school-sanroque', teaching_school_name: 'UCB' }, null)
    expect(g.schoolName).toBe('')
  })
})

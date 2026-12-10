/**
 * Owner 2026-12-10: what is already taken is named on the step that asked for
 * it -- phone on step 2, abbreviation and the school itself on step 3, email
 * on step 4 -- instead of after the whole walk; and seat counts are whole
 * numbers. registrationStepTaken is the function the Next button awaits.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-router-dom', () => ({
  Link: ({ children, to, ...p }) => <a href={to} {...p}>{children}</a>,
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
}))
vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({}), useQueryClient: () => ({}) }))
vi.mock('@/context/useAuth', () => ({ useAuth: () => ({}) }))
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {} }))
vi.mock('firebase/auth', () => ({}))
vi.mock('firebase/firestore', () => ({ Timestamp: {} }))
const api = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api', () => ({ api, ApiError: class extends Error {} }))
const abbrConflictError = vi.hoisted(() => vi.fn())
vi.mock('@/lib/schoolDirectory', () => ({
  abbrConflictError,
  addSchoolToDirectory: vi.fn(),
  fetchSchoolDirectory: vi.fn(),
  findActiveSchoolById: vi.fn(),
}))

import { wholeSeats } from '@/lib/validation'
import { registrationStepTaken } from './register.jsx'

const form = {
  phone: '09171234567', newSchoolName: 'Tabor Hill College', newSchoolAbbr: 'THC',
  campus: '', email: 'someone@school.edu.ph',
}
const ctx = (over = {}) => ({ form, kind: 'institution', addingSchool: true, completing: false, ...over })
// Answers by endpoint: { 'phone-in-use': true } makes that one say "taken".
const answering = (taken) => api.mockImplementation(async (path) => {
  const name = path.split('/').pop()
  return { in_use: Boolean(taken[name]), registered: Boolean(taken[name]) }
})

beforeEach(() => {
  api.mockReset()
  abbrConflictError.mockReset().mockResolvedValue('')
})

describe('step 2: a phone number already on an account', () => {
  it('is named on step 2, short and direct', async () => {
    answering({ 'phone-in-use': true })
    expect(await registrationStepTaken(2, ctx())).toBe('Phone number is already taken.')
    expect(api).toHaveBeenCalledWith('/api/auth/register/phone-in-use',
      expect.objectContaining({ body: { phone: '09171234567' }, requireAuth: false }))
  })

  it('lets a free number through', async () => {
    answering({})
    expect(await registrationStepTaken(2, ctx())).toBe('')
  })
})

describe('step 3: the school', () => {
  it('refuses an Institution whose school is already on ActivKlass or waiting', async () => {
    answering({ 'school-registered': true })
    expect(await registrationStepTaken(3, ctx())).toBe('School is already registered.')
    expect(api).toHaveBeenCalledWith('/api/auth/register/school-registered',
      expect.objectContaining({ body: { name: 'Tabor Hill College', campus: '' } }))
  })

  it('names a taken abbreviation on step 3, before asking about the school', async () => {
    abbrConflictError.mockResolvedValue('“THC” is already used by Another School.')
    answering({})
    expect(await registrationStepTaken(3, ctx())).toBe('Abbreviation is already taken.')
    expect(api).not.toHaveBeenCalled()
  })

  it('never asks about the school for an Individual teacher picking theirs from the list', async () => {
    answering({ 'school-registered': true })
    expect(await registrationStepTaken(3, ctx({ kind: 'individual', addingSchool: false }))).toBe('')
    expect(api).not.toHaveBeenCalled()
  })
})

describe('step 4: an email that is already a sign-in', () => {
  it('is named on step 4, short and direct', async () => {
    answering({ 'email-in-use': true })
    expect(await registrationStepTaken(4, ctx())).toBe('Email is already taken.')
  })

  it('is not asked of a person finishing their own half-made account', async () => {
    answering({ 'email-in-use': true })
    expect(await registrationStepTaken(4, ctx({ completing: true }))).toBe('')
  })
})

describe('the checks never block on their own failure', () => {
  it('lets the person through when the server cannot answer (the submit-time checks still run)', async () => {
    api.mockRejectedValue(new Error('404'))
    abbrConflictError.mockRejectedValue(new Error('offline'))
    for (const n of [2, 3, 4]) expect(await registrationStepTaken(n, ctx())).toBe('')
  })
})

describe('seat counts are whole numbers', () => {
  it.each([['25', '25'], ['25.5', '25'], ['1e3', '1'], ['-4', ''], ['', ''], ['abc', '']])('%j keeps %j', (typed, kept) => {
    expect(wholeSeats(typed)).toBe(kept)
  })
})

/**
 * A parent asking to connect shows in the student's bell (2026-12-09, owner
 * report from the student Profile). An adult student had to open their Profile
 * on the off chance a guardian had redeemed their code -- nothing told them a
 * request was waiting. The bell now lists each PENDING guardian link as
 * "X wants to connect", pinned to the top and counted in the badge, and a click
 * goes to /student/profile#guardians, where Approve and Revoke are.
 *
 * The entry is read from the link, not written as a notifications document
 * (the rules refuse client-written ones), so it clears itself the moment the
 * student answers -- which is why approve and revoke also refresh the bell.
 *
 * House pattern (see ChangePasswordEyeToggle.test.jsx): components are called
 * as plain functions with their hooks mocked; no DOM.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  notifications: [],
  links: [],
  navigate: vi.fn(),
  updateDoc: vi.fn(async () => {}),
  batchUpdate: vi.fn(),
  invalidate: vi.fn(),
  mutations: [],
}))

vi.mock('react', async (load) => ({
  ...(await load()),
  useEffect: () => {},
  useRef: () => ({ current: null }),
  // The bell's only state is `open`; render it open so the list is in the tree.
  useState: (init) => [init === false ? true : init, () => {}],
}))
vi.mock('react-router-dom', () => ({ useNavigate: () => state.navigate }))
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: state.invalidate }),
  useQuery: ({ queryKey }) => {
    if (queryKey[0] === 'student-notifications') return { data: state.notifications }
    if (queryKey[0] === 'student-guardian-requests') {
      return { data: state.links.filter((l) => l.status !== 'approved') }
    }
    return { data: undefined, isLoading: false }
  },
  useMutation: (opts) => {
    state.mutations.push(opts)
    return { mutate: vi.fn(), isPending: false, isError: false }
  },
}))
vi.mock('firebase/firestore', async (load) => ({
  ...(await load()),
  doc: (_db, col, id) => ({ col, id }),
  updateDoc: state.updateDoc,
  writeBatch: () => ({ update: state.batchUpdate, commit: vi.fn(async () => {}) }),
  getDocs: vi.fn(async () => ({
    docs: state.links.map((l) => ({ id: l.link_id, data: () => l })),
  })),
  collection: vi.fn(() => ({})),
  query: vi.fn(() => ({})),
  where: vi.fn(() => ({})),
}))
vi.mock('@/lib/firebase', () => ({ db: {} }))
vi.mock('@/context/useAuth', () => ({ useAuth: () => ({ profile: { id: 'stu-1' } }) }))

import StudentNotificationBell from './StudentNotificationBell'
import ParentalAccessPanel from './ParentalAccessPanel'
import {
  GUARDIANS_HREF,
  guardianRequestEntry,
  guardianRequestsKey,
  listPendingGuardianRequests,
} from '@/lib/guardianCodes'
import { useGuardianAccess } from '@/hooks/useGuardianAccess'

function collect(node, test, out = []) {
  if (Array.isArray(node)) { node.forEach((n) => collect(n, test, out)); return out }
  if (!node || typeof node !== 'object' || !node.props) return out
  if (typeof node.type === 'function') return collect(node.type(node.props), test, out)
  if (test(node)) out.push(node)
  collect(node.props.children, test, out)
  return out
}

const text = (node) => renderToStaticMarkup(node)
const rows = () =>
  collect(StudentNotificationBell({}), (n) => n.type === 'button' && n.props.style?.textAlign === 'left')

const PENDING = {
  link_id: 'link-9',
  status: 'pending',
  guardian_name: 'Rosa Dela Cruz',
  guardian_email: 'rosa@example.test',
  relationship_type: 'Mother',
}
const APPROVED = { ...PENDING, link_id: 'link-1', status: 'approved', guardian_name: 'Ben Dela Cruz' }
const SCORE = { id: 'n-1', type: 'score', message: 'New score posted in Math 9.', read: false, link: '/student/class/c1' }

beforeEach(() => {
  vi.clearAllMocks()
  state.notifications = [SCORE]
  state.links = [PENDING, APPROVED]
  state.mutations = []
})

describe('the bell tells a student a parent wants to connect', () => {
  it('lists the pending request, above the other notifications, naming the guardian', () => {
    const list = rows().map(text)
    expect(list).toHaveLength(2)
    expect(list[0]).toContain('Rosa Dela Cruz (Mother) wants to connect as your guardian')
    expect(list[1]).toContain('New score posted in Math 9.')
  })

  it('leaves out a guardian already approved', () => {
    expect(rows().map(text).join('')).not.toContain('Ben Dela Cruz')
  })

  it('counts the request in the unread badge', () => {
    expect(text(StudentNotificationBell({}))).toContain('Notifications (2)')
  })

  it('opens the Profile at the guardians list, and writes nothing to mark it read', async () => {
    await rows()[0].props.onClick()
    expect(state.navigate).toHaveBeenCalledWith('/student/profile#guardians')
    expect(GUARDIANS_HREF).toBe('/student/profile#guardians')
    expect(state.updateDoc).not.toHaveBeenCalled()
  })

  it('Mark All Read touches only real notifications, never the request', async () => {
    const markAll = collect(StudentNotificationBell({}), (n) => n.type === 'button' && text(n).includes('Mark All Read'))
    expect(markAll).toHaveLength(1)
    await markAll[0].props.onClick()
    expect(state.batchUpdate).toHaveBeenCalledTimes(1)
    expect(state.batchUpdate.mock.calls[0][0]).toEqual({ col: 'notifications', id: 'n-1' })
  })

  it('falls back to the email, then a plain label, when the guardian has no name', () => {
    expect(guardianRequestEntry({ ...PENDING, guardian_name: null, relationship_type: null }).message)
      .toMatch(/^rosa@example\.test wants to connect/)
    expect(guardianRequestEntry({ link_id: 'x', status: 'pending' }).message)
      .toMatch(/^A parent or guardian wants to connect/)
  })
})

describe('what feeds the bell, and what clears it', () => {
  it('listPendingGuardianRequests returns only links still waiting on the student', async () => {
    const pending = await listPendingGuardianRequests('stu-1')
    expect(pending.map((l) => l.link_id)).toEqual(['link-9'])
  })

  it('approving or revoking a guardian refreshes the bell as well as the panel', () => {
    useGuardianAccess('stu-1', '2000-01-01')
    // Mutation order in the hook: rotate, approve, setDefault, revoke, setPermission.
    const [rotate, approve, , revoke] = state.mutations
    for (const m of [approve, revoke]) {
      state.invalidate.mockClear()
      m.onSuccess()
      expect(state.invalidate).toHaveBeenCalledWith({ queryKey: guardianRequestsKey('stu-1') })
    }
    state.invalidate.mockClear()
    rotate.onSuccess()
    expect(state.invalidate).not.toHaveBeenCalledWith({ queryKey: guardianRequestsKey('stu-1') })
  })

  it('the Profile has the #guardians anchor the bell links to', () => {
    const html = renderToStaticMarkup(
      <ParentalAccessPanel guardians={[{ id: 'link-9', name: 'Rosa', email: '', relation: 'Mother', status: 'pending', permissions: {} }]} />,
    )
    expect(html).toMatch(/<h3[^>]*id="guardians"/)
  })
})

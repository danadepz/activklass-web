/**
 * Show / hide on the Change Password card (2026-12-08, owner report from the
 * student Profile). The card -- shared by the student Profile, the teacher
 * Account page, the admin Home tab and the forced first-login screen -- was the
 * only password form in the app without the eye button the sign-in, register,
 * reset and quiz-password boxes already have, and index.css hides Edge's own
 * reveal button, so on Edge there was no way at all to check what was typed.
 *
 * The component is called as a plain function with its hooks mocked (the
 * house pattern -- see AccountMenu.test.jsx), so the tree can be inspected and
 * the toggles and submit handler invoked without a DOM.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  shown: { current: false, next: false, confirm: false },
  setShown: vi.fn(),
  form: { current: 'Old-pass1!', next: 'New-pass1!', confirm: 'New-pass1!' },
  user: null,
}))

const isShownState = (v) => v && typeof v === 'object' && typeof v.current === 'boolean'
const isFormState = (v) => v && typeof v === 'object' && typeof v.current === 'string'

vi.mock('react', async (load) => ({
  ...(await load()),
  useEffect: () => {},
  useRef: () => ({ current: null }),
  useState: (init) => {
    if (isShownState(init)) return [state.shown, state.setShown]
    if (isFormState(init)) return [state.form, () => {}]
    return [init, () => {}]
  },
}))
vi.mock('react-router-dom', () => ({ useLocation: () => ({ hash: '', key: 'k' }) }))
vi.mock('firebase/auth', () => ({
  EmailAuthProvider: { credential: vi.fn(() => ({})) },
  reauthenticateWithCredential: vi.fn(async () => {}),
}))
vi.mock('@/lib/firebase', () => ({
  auth: { get currentUser() { return state.user } },
}))
vi.mock('@/lib/api', () => ({ api: vi.fn(async () => ({})) }))
vi.mock('@/context/useAuth', () => ({ useAuth: () => ({ markPasswordChanged: vi.fn() }) }))

import ChangePassword from './ChangePassword'
import { api } from '@/lib/api'

const FIELDS = [
  ['current', 'current password'],
  ['next', 'new password'],
  ['confirm', 'new password confirmation'],
]

function html() {
  return renderToStaticMarkup(<ChangePassword />)
}

/* Walk the element tree the component returns, rendering any local function
   component on the way, and collect every element matching `test`. */
function collect(node, test, out = []) {
  if (Array.isArray(node)) { node.forEach((n) => collect(n, test, out)); return out }
  if (!node || typeof node !== 'object' || !node.props) return out
  if (typeof node.type === 'function') return collect(node.type(node.props), test, out)
  if (test(node)) out.push(node)
  collect(node.props.children, test, out)
  return out
}

const toggles = () => collect(ChangePassword({}), (n) => n.type === 'button' && n.props.type === 'button')

beforeEach(() => {
  vi.clearAllMocks()
  state.shown = { current: false, next: false, confirm: false }
  state.user = { email: 'someone@example.test', getIdToken: vi.fn(async () => 'token') }
})
afterEach(() => vi.unstubAllGlobals())

describe('Change Password: show / hide on each of the three boxes', () => {
  it('starts with all three boxes hidden and a Show button for each, named for its box', () => {
    const out = html()
    expect(out.match(/type="password"/g)).toHaveLength(3)
    expect(out).not.toMatch(/type="text"/)
    for (const [, name] of FIELDS) expect(out).toContain(`aria-label="Show ${name}"`)
  })

  it('shows only the box whose eye was pressed', () => {
    for (const [key, name] of FIELDS) {
      state.shown = { current: false, next: false, confirm: false, [key]: true }
      const out = html()
      expect(out.match(/type="text"/g)).toHaveLength(1)
      expect(out.match(/type="password"/g)).toHaveLength(2)
      expect(out).toContain(`aria-label="Hide ${name}"`)
    }
  })

  it('each eye flips its own box and leaves the other two alone', () => {
    const buttons = toggles()
    expect(buttons).toHaveLength(3)
    FIELDS.forEach(([key], i) => {
      state.setShown.mockClear()
      buttons[i].props.onClick()
      const update = state.setShown.mock.calls[0][0]
      const before = { current: false, next: true, confirm: false }
      expect(update(before)).toEqual({ ...before, [key]: !before[key] })
    })
  })

  it('the eye buttons do not submit the form', () => {
    const buttons = toggles()
    expect(buttons).toHaveLength(3)
    expect(buttons.every((b) => b.props.type === 'button')).toBe(true)
  })

  it('leaves room on the right so typed text does not run under the eye', () => {
    const inputs = collect(ChangePassword({}), (n) => n.type === 'input')
    expect(inputs).toHaveLength(3)
    for (const input of inputs) expect(input.props.style.paddingRight).toBeGreaterThanOrEqual(40)
  })

  it('hides all three boxes again after the password is changed', async () => {
    state.shown = { current: true, next: true, confirm: true }
    const [form] = collect(ChangePassword({}), (n) => n.type === 'form')
    await form.props.onSubmit({ preventDefault: () => {} })
    expect(api).toHaveBeenCalled()
    expect(state.setShown).toHaveBeenCalledWith({ current: false, next: false, confirm: false })
  })
})

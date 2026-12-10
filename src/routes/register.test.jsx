/**
 * Step 1 of /register — the two cards a person chooses between (T-32,
 * andecobs-48, and the same root as T-31 / andecobs-47).
 *
 * The tester's complaint was the signpost, not the flow: "Institution — A
 * school and its staff" reads as the card for a faculty member, who is staff
 * of a school, and four steps later they are sizing a subscription they never
 * meant to buy. So what is pinned here is what each card *promises* — that
 * Institution makes you the school's admin and issues its logins, and that
 * Individual covers a teacher whose school is not on ActivKlass yet. Wording
 * a tester read and misread is behaviour; it locks like any other.
 *
 * Static markup, the house pattern (components/ProtectedRoute.test.jsx is
 * the model). Step 1 is the initial state, so no interaction is needed.
 *
 * The Faculty nudge that used to live on the school step (`WrongPathNudge`)
 * was retired by T-109: locking Position to Admin on the institution path
 * means the signal it watched for can never fire again, and the owner chose
 * retirement over relocating it to step 1. See the T-109 block below.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-router-dom', () => ({
  Link: ({ children, ...p }) => <a {...p}>{children}</a>,
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams(searchState.current), vi.fn()],
}))
// `?type=institution` opens on step 2, which is the only way a static render
// reaches the form itself (the notice under test sits above it).
const searchState = vi.hoisted(() => ({ current: '' }))
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: [], isLoading: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
// Mutable so one test can put a finished account on the session (T-56); the
// default is what every other test here assumes — nobody signed in.
const authState = vi.hoisted(() => ({ current: { status: 'signed_out', firebaseUser: null, profile: null, user: null } }))
vi.mock('@/context/useAuth', () => ({ useAuth: () => authState.current }))
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {} }))
vi.mock('firebase/auth', () => ({
  createUserWithEmailAndPassword: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  deleteUser: vi.fn(),
}))
vi.mock('firebase/firestore', () => ({
  Timestamp: { fromDate: (d) => d },
  addDoc: vi.fn(),
  collection: vi.fn(),
  doc: vi.fn(),
  getDoc: vi.fn(),
  serverTimestamp: vi.fn(),
  setDoc: vi.fn(),
}))
vi.mock('@/lib/schoolDirectory', () => ({
  abbrConflictError: () => null,
  addSchoolToDirectory: vi.fn(),
  fetchSchoolDirectory: vi.fn(),
  findActiveSchoolById: vi.fn(),
}))

import { PHONE_IN_USE_ERROR, phoneError } from '@/lib/validation'
import Register, { Progress, positionsFor, signedInAsSomeoneElse } from './register.jsx'
import { ID_TYPES } from './pending-verification'

const step1 = () => renderToStaticMarkup(<Register />)

describe('/register step 1 — choosing a path', () => {
  it('says the Institution path makes you the school’s admin and issues its logins', () => {
    const html = step1()
    expect(html).toContain('Set up your school’s subscription')
    expect(html).toContain('you’ll be its admin')
    expect(html).toContain('issue every teacher’s and student’s login')
  })

  /* The card that a faculty member should have picked has to say it covers
     them even when their school has never heard of ActivKlass — that was the
     reason the other card looked like the only fit. */
  it('says the Individual path covers a teacher whose school is not on ActivKlass yet', () => {
    const html = step1()
    expect(html).toContain('A teacher signing up alone')
    expect(html).toContain('isn’t on ActivKlass yet')
  })

  /* The exact sentence the tester read and acted on. If either card ever goes
     back to describing who the account is *for* rather than what it does,
     this is the assertion that should stop it. */
  it('no longer offers the Institution card as the place for a school’s staff', () => {
    expect(step1()).not.toContain('A school and its staff')
  })
})

describe('institution trial disclosure', () => {
  it('does not advertise the individual free trial as an institution benefit', () => {
    const source = readFileSync(fileURLToPath(new URL('./register.jsx', import.meta.url)), 'utf8')
    expect(source).toContain('Institution requests are reviewed first. No institution trial starts at registration.')
    expect(source).toMatch(/<TrialLine institution \/>/)
    expect(source).toMatch(/institution\s*\?\s*'Institution requests are reviewed first/)
  })
})

/* A school's representative is waiting for approval and then pays; nothing in
   that path is a trial. The profile used to carry the individual teacher's
   30-day trial too, which is what made the account look like a teacher on a
   free trial rather than a school admin awaiting approval. */
describe('institution requester profile', () => {
  const source = readFileSync(fileURLToPath(new URL('./register.jsx', import.meta.url)), 'utf8')

  it('stamps the free trial on an individual teacher only, never on an institution requester', () => {
    expect(source).toMatch(
      /kind === 'institution'\s*\?\s*\{\s*school_request_pending: true\s*\}\s*:\s*\{[\s\S]*?subscription_status: 'trial'[\s\S]*?trial_ends_at: Timestamp\.fromDate\(trialEndsFrom\(\)\)/,
    )
    // the old shape: the stamp written for both kinds, ahead of the branch
    expect(source).not.toMatch(/trial_ends_at: Timestamp\.fromDate\(trialEndsFrom\(\)\),\s*\.\.\.\(kind === 'institution'/)
  })
})

describe('registration error notifications', () => {
  const source = readFileSync(fileURLToPath(new URL('./register.jsx', import.meta.url)), 'utf8')

  it('keeps actionable errors visible until dismissed or a new attempt clears them', () => {
    expect(source).toMatch(/const errorToastId = useRef\(null\)/)
    expect(source).toMatch(/toast\.dismiss\(errorToastId\.current\)/)
    expect(source).toMatch(/message \? toast\.error\(message\) : null/)
    expect(source).not.toMatch(/toast\.error\(message,\s*\{\s*duration:\s*6000\s*\}\)/)
  })
})

/* T-56 (maykel_64440-73, -75, -76): registering on a browser still signed in
   as Marites handed the tester HER dashboard — the submit saw a session, took
   it for a registration to resume, found a finished profile and went to the
   portal. Nothing was created, nothing said so. The rule now: a session is
   only ours to finish when it is the same email. */
describe('registering while another account is signed in', () => {
  const MARITES = 'srnhs-260101@activklass.internal'

  it('refuses to finish someone else’s session, naming the account that is signed in', () => {
    const msg = signedInAsSomeoneElse(MARITES, 'new.teacher@school.edu.ph')
    expect(msg).toContain(`signed in as ${MARITES}`)
    expect(msg).toContain('Sign out')
  })

  /* The resume path this branch exists for: a run that died after the login
     was created, retried with the same address — case and whitespace are not
     a different person. */
  it('lets the same email through, however it is typed', () => {
    expect(signedInAsSomeoneElse(MARITES, MARITES)).toBe('')
    expect(signedInAsSomeoneElse(MARITES, `  ${MARITES.toUpperCase()} `)).toBe('')
  })

  it('has nothing to say when nobody is signed in', () => {
    expect(signedInAsSomeoneElse(null, 'new.teacher@school.edu.ph')).toBe('')
    expect(signedInAsSomeoneElse(undefined, '')).toBe('')
  })

  /* Six steps is a long way to walk before hearing it, so the page says so
     from step 2 on, with the way out beside it. Only for a FINISHED account —
     the half-made one keeps its own "just complete your profile" notice. */
  it('tells a signed-in teacher up front, with a Sign Out beside it', () => {
    authState.current = { status: 'signed_in', firebaseUser: { email: MARITES }, profile: { role: 'teacher' }, user: null }
    searchState.current = 'type=institution'
    try {
      const html = renderToStaticMarkup(<Register />)
      expect(html).toContain(`signed in as <strong>${MARITES}</strong>`)
      expect(html).toContain('Sign out to create a')
      expect(html).toMatch(/<button[^>]*>Sign Out<\/button>/)
    } finally {
      authState.current = { status: 'signed_out', firebaseUser: null, profile: null, user: null }
      searchState.current = ''
    }
  })

  it('says nothing of the sort when nobody is signed in', () => {
    searchState.current = 'type=institution'
    try {
      expect(renderToStaticMarkup(<Register />)).not.toContain('Sign out to create a')
    } finally {
      searchState.current = ''
    }
  })
})

/* T-51 (maykel_64440-65): step 2 asks for a middle name (optional, like every
   student form does). Rendered through the institution preset because that
   is the one static route to step 2; the fields are the same on both paths.
   T-109 (triplecookiemonster-141 item 2) removed Gender from this step
   entirely — nothing in the product ever read the stored value. */
describe('/register step 2 — about you', () => {
  const step2 = () => {
    searchState.current = 'type=institution'
    try { return renderToStaticMarkup(<Register />) } finally { searchState.current = '' }
  }

  it('asks for an optional middle name between first and last', () => {
    // T-129 (maykel_64440-158): Title Case landed on this label among others
    // -- "Middle Name", not "Middle name".
    const html = step2()
    expect(html).toContain('Middle Name')
    expect(html).toMatch(/Middle Name<span[^>]*> \(optional\)/)
    expect(html.indexOf('reg-first')).toBeLessThan(html.indexOf('reg-middle'))
    expect(html.indexOf('reg-middle')).toBeLessThan(html.indexOf('reg-last'))
  })

  it('no longer asks for Gender at all', () => {
    const html = step2()
    expect(html).not.toContain('reg-gender')
    expect(html).not.toContain('reg-gender-custom')
    for (const label of ['Female', 'Male', 'Custom']) expect(html).not.toContain(`>${label}</option>`)
  })
})

/* T-52 (maykel_64440-66): "Admin" was offered as a Position on the individual
   path, where a self-registered account can only ever be a teacher. The list
   is per path; the institution path's four values are unchanged even though
   T-109 locks the rendered field there to 'admin' — positionsFor still backs
   the individual path's open select. */
describe('the Position list, per path', () => {
  const labels = (kind) => positionsFor(kind).map((p) => p.label)

  it('offers Faculty, Program chair / head and Dean on the individual path — no Admin', () => {
    expect(labels('individual')).toEqual(['Faculty', 'Program chair / head', 'Dean'])
  })

  it('keeps all four on the institution path', () => {
    expect(labels('institution')).toEqual(['Faculty', 'Program chair / head', 'Dean', 'Admin'])
  })

  /* The chooser is the first state, before a kind exists; whatever renders
     there must not offer Admin either. */
  it('treats no path yet like the individual one', () => {
    expect(labels(null)).not.toContain('Admin')
  })

  it('leaves the stored values alone', () => {
    expect(positionsFor('institution').map((p) => p.value)).toEqual(['faculty', 'program_chair', 'dean', 'admin'])
  })
})

/* T-109 (triplecookiemonster-141 items 2 & 3; triplecookiemonster-142 items
   6-8, Kristine, 2026-10-01/02). Gender is removed from sign-up outright —
   nothing in the product ever read the stored value (the comment this card
   found at the old GENDERS declaration said so plainly). Position locks to
   Admin on the institution path: whoever sets a school up is its admin, so
   there is nothing to ask, and the WrongPathNudge signal above is retired
   rather than relocated (owner's call, 2026-10-03) — locking the field is
   itself the signal now; a teacher who picks Institution by mistake sees
   only "Admin" offered and nothing else.

   The Position lock is pinned on its SUBMITTED value, not just that the
   rendered select carries `disabled`: Position is at step 3, and reaching
   step 3 needs two Next clicks this file's static renders cannot simulate
   (the institution preset only reaches step 2, the same limit `WrongPathNudge`
   existed to work around before it was extracted). Read off the source
   instead, the way the T-88/T-94/T-82 blocks below do for the same reason —
   and prove the value, not the attribute: the institution branch has no
   `onChange` at all (nothing could ever change it away from 'admin'), only
   one `<option>` exists to select, and BOTH places that decide `kind` ever
   becomes 'institution' — the initial render from `?type=institution` and
   clicking the Institution card — seed `position` to 'admin' in the same
   motion. Together these leave no path to a submission with a position other
   than 'admin' once the institution card is chosen. */
describe('T-109 — Gender is gone; Position locks to Admin on the institution path', () => {
  it('writes no gender or gender_custom to the profile, and the field is gone from the markup', () => {
    const detailsAt = registerSource.indexOf('function details()')
    const detailsEnd = registerSource.indexOf('\n  }\n', detailsAt)
    const details = registerSource.slice(detailsAt, detailsEnd)
    // The comment above the removed GENDERS list explicitly says existing
    // profiles keep their stored gender/gender_custom untouched -- so the
    // absence is checked in the WRITE (details()) and the MARKUP, not the
    // whole file, which still (rightly) mentions both keys in that comment.
    expect(details).not.toMatch(/\bgender\b\s*:/)
    expect(details).not.toMatch(/gender_custom/)
    expect(registerSource).not.toMatch(/reg-gender/)
    expect(registerSource).not.toMatch(/\bGENDERS\s*=/)
  })

  it('seeds Position to admin on institution path, or teacher on individual path by URL', () => {
    expect(registerSource).toMatch(/position: preset === 'institution' \? 'admin' : 'teacher'/)
  })

  it('seeds Position to admin on institution path, or teacher on individual path from chooser', () => {
    expect(registerSource).toMatch(/position: next === 'institution' \? 'admin' : 'teacher'/)
  })

  /* Superseded 2026-10-08 by T-129 (institution path) and 2026-11-02 by T-242
     (triplecookiemonster-319, Kristine): the Position dropdown has been
     removed from individual signup as well, defaulting position to 'teacher'.
     Neither path renders a Position dropdown anymore. */
  it('T-242: neither path renders a Position dropdown — reg-position is gone from markup', () => {
    expect(registerSource).not.toMatch(/<Field id="reg-position"/)
    expect(registerSource).not.toMatch(/<select id="reg-position"/)
  })

  it('T-242: step 3 validation no longer asks to select a position', () => {
    expect(registerSource).not.toMatch(/Select your position\./)
  })

  it('the three wording fixes land exactly where Kristine found them', () => {
    // T-129 (andecobs-165, decided 2026-10-08) replaced "My school isn't
    // listed" with "Others" -- the string this test pinned three days ago.
    expect(registerSource).toContain('<option value={NEW_SCHOOL}>Others</option>')
    expect(registerSource).not.toContain('My school isn’t listed')
    // T-129 Title Case also moved this label from "School type" to
    // "School Type".
    expect(registerSource).toContain('label="School Type"')
    expect(registerSource).not.toContain('label="Private or public"')
    expect(registerSource).toContain('Set up your teacher account and start managing your classes.')
  })

  it('leaves the institution subtitle alone -- only the individual one was reported', () => {
    expect(registerSource).toContain('Create your account, tell us about your school, and we set it up with you.')
  })
})

/* T-88 (andecobs-117): Derick filed this with "Issue: Nothing" — nothing was
   broken, it was an ask. "I suggest to have a validation to check if the
   number is already taken." Two accounts could register the same phone number
   and nothing, on either form or in the review queue, ever said so:
   `phoneError` judged the shape of the number and nothing anywhere, client or
   server, compared one against another. Live data still carries the proof —
   `09434969549`, the number in his screenshot, sits on six accounts.

   What is pinned here is the whole of what the fix promises, in the order it
   promises it: the wording the person reads; and that the yes/no comes from
   OUR backend and not from a Firestore query in the browser (the rules would
   allow that one, and it would hand any signed-in account a phone-number
   enumeration oracle over every teacher on the platform).

   The decision itself lives in an async submit handler six steps in, which no
   static render can drive and this repo has no DOM library to drive it with,
   so the wiring is read off the source the way forgot-password.test.jsx's
   T-79 block reads its own. Delete the call, swap it for a client-side
   `where('phone', ...)`, or reword the message, and one of these fails.

   Where the call sits moved under T-94, below: it no longer runs before the
   Firebase account exists (that used to strand a genuinely new registration
   on a taken number less often, at the cost of refusing a RETURNING person
   their own number before the code that would have recognised them ever
   ran). */
const registerSource = readFileSync(fileURLToPath(new URL('./register.jsx', import.meta.url)), 'utf8')

describe('T-88 — a phone number another account already uses', () => {
  it('tells the person it is on another account, in words with no vendor or raw error in them', () => {
    expect(PHONE_IN_USE_ERROR).toMatch(/already on another account/i)
    expect(PHONE_IN_USE_ERROR).toMatch(/Double-check what you typed, or use a different number/)
    expect(PHONE_IN_USE_ERROR).not.toMatch(/firebase|firestore|flask|admin sdk|error|exception/i)
    // Says nothing about WHOSE account it is — the endpoint answers yes/no only.
    expect(PHONE_IN_USE_ERROR).not.toMatch(/account of|belongs to|owned by/i)
  })

  it('asks our own backend for the yes/no, signed out', () => {
    expect(registerSource).toMatch(/api\('\/api\/auth\/register\/phone-in-use', \{\s*method: 'POST'/)
    expect(registerSource).toMatch(/body: \{ phone: form\.phone\.trim\(\) \}/)
    expect(registerSource).toMatch(/requireAuth: false/)
  })

  it('stops the submit on a yes, with that message and nothing else', () => {
    expect(registerSource).toMatch(/if \(in_use\) \{[\s\S]*?setError\(PHONE_IN_USE_ERROR\)\s*\n\s*return\s*\n\s*\}/)
  })

  /* The neighbour that matters: a number nobody uses must still sail through.
     Only a `yes` from the server blocks — the message is set in exactly one
     place, behind that one guard, so a `no` (and an unreachable server) leaves
     the walk exactly as it was. */
  it('lets a number nobody uses through — only a yes blocks', () => {
    expect(registerSource.match(/setError\(PHONE_IN_USE_ERROR\)/g)).toHaveLength(1)
    expect(registerSource).not.toMatch(/if \(!in_use\)/)
    // and the shape rule, which every number still passes through first, has
    // no opinion about who else holds it
    expect(phoneError('09338887766')).toBe('')
    expect(phoneError('09434969549')).toBe('')
  })

  it('never looks the number up from the browser', () => {
    expect(registerSource).not.toMatch(/where\(\s*'phone'/)
    expect(registerSource).not.toMatch(/getDocs|query\(/)
  })
})

/* T-94 (andecobs-117, found by /verify while checking T-88): the phone check
   above used to run before `createUserWithEmailAndPassword` and therefore
   before the `getDoc(users/uid) -> navigate('/portal')` branch that
   recognises a FINISHED account resubmitting its own details. The check
   cannot tell whose number it matched — that yes/no shape is the whole point
   of T-88 — so a returning person hit the refusal meant for a stranger,
   instead of being sent to their portal the way they were before T-88.
   Reordering, not loosening, is the fix: settle whether this browser already
   holds the account (a different one still signed in, or this person's own,
   finished or half-made) before ever asking about the phone. Read off the
   source for the same reason the T-88 block above does. Move the phone check
   back above `signedInAsSomeoneElse` or above the `getDoc` branch and either
   of these goes red. */
describe('T-94 — the existing-account branch is settled before the phone check runs', () => {
  const phoneCheckAt = registerSource.indexOf("'/api/auth/register/phone-in-use'")
  const signedInGuardAt = registerSource.indexOf('signedInAsSomeoneElse(auth.currentUser?.email, form.email)')
  const existingProfileAt = registerSource.indexOf("getDoc(doc(db, 'users', auth.currentUser.uid))")

  it('checks for a different signed-in session before asking about the phone', () => {
    expect(signedInGuardAt).toBeGreaterThan(-1)
    expect(phoneCheckAt).toBeGreaterThan(-1)
    expect(signedInGuardAt).toBeLessThan(phoneCheckAt)
  })

  /* This is the exact branch a returning person needs: the one that finds
     their finished profile and sends them to /portal. It has to run, and
     return, before the phone check gets a chance to refuse them their own
     number. */
  it('checks for a finished profile to resume before asking about the phone', () => {
    expect(existingProfileAt).toBeGreaterThan(-1)
    expect(existingProfileAt).toBeLessThan(phoneCheckAt)
  })

  /* The reorder must not turn into a skip: a genuinely new registration —
     nothing in `users` yet — still reaches the check, and it still runs
     before anything that would be harder to walk back (the school directory
     write, the institution request, the profile write itself). */
  it('still runs the check for a genuinely new registration, before anything else gets written', () => {
    const schoolWriteAt = registerSource.indexOf('addSchoolToDirectory(')
    const profileWriteAt = registerSource.indexOf("setDoc(doc(db, 'users', uid)")
    expect(schoolWriteAt).toBeGreaterThan(-1)
    expect(profileWriteAt).toBeGreaterThan(-1)
    expect(phoneCheckAt).toBeLessThan(schoolWriteAt)
    expect(phoneCheckAt).toBeLessThan(profileWriteAt)
  })

  it('still refuses with the same wording — the endpoint answers yes/no only, so a stranger’s number is caught the same as before', () => {
    expect(registerSource).toMatch(/if \(in_use\) \{[\s\S]*?setError\(PHONE_IN_USE_ERROR\)\s*\n\s*return\s*\n\s*\}/)
  })
})

/* T-82 (triplecookiemonster-107). Option B (2026-09-26, pay at sign-up) shipped
   and then failed /verify the same day — every real Institution sign-up 403'd,
   because this page called the new pending-school endpoint before its own
   profile document existed. The owner reversed to Option C the same day:
   confirm identity first (a superadmin approves, exactly as before), ask for
   money second (the approved-but-unpaid admin pays from their Account page —
   web's Option C half is `schoolStatus.js`, `ProtectedRoute.jsx` and
   `teacher/account.jsx`, not this file).

   This file's whole share of Option C is deletion: go back to writing only
   `subscription_requests` then the profile, the shape this page had before
   T-82 ever touched it. These checks pin that the Option B machinery — the
   pending-school call, the PayMongo redirect, the checkout-return screens,
   the "pay before we review" copy — is actually gone, not just unreachable,
   so nobody re-adds it while "finishing" Option C. */
describe('T-82 — Option C: the pending-school checkout is gone, sign-up is request-then-profile again', () => {
  const requestWriteAt = registerSource.indexOf("addDoc(collection(db, 'subscription_requests')")
  const profileWriteAt = registerSource.indexOf("setDoc(doc(db, 'users', uid)")

  it('writes the request, then the profile, then nothing else — the pre-T-82 ending', () => {
    expect(requestWriteAt).toBeGreaterThan(-1)
    expect(profileWriteAt).toBeGreaterThan(-1)
    expect(requestWriteAt).toBeLessThan(profileWriteAt)
    expect(registerSource).toMatch(/await logout\(\)\s*\n\s*setStep\('sent'\)/)
  })

  it('never calls the pending-school or checkout endpoints Option B added', () => {
    expect(registerSource).not.toMatch(/createPendingSchool/)
    expect(registerSource).not.toMatch(/startCheckout/)
    expect(registerSource).not.toMatch(/confirmCheckout/)
    expect(registerSource).not.toMatch(/institution_signup/)
    expect(registerSource).not.toMatch(/payForInstitution/)
    expect(registerSource).not.toMatch(/institutionSchoolId/)
    expect(registerSource).not.toMatch(/checkoutState/)
  })

  it('the seat-picker is back to "nothing to pay today" and a quote that comes later, not a charge', () => {
    expect(registerSource).toContain('Backend quote')
    expect(registerSource).toContain('fetchRegistrationQuote')
    expect(registerSource).not.toMatch(/Due today/)
    expect(registerSource).not.toMatch(/Refunded in full if we decline your request/)
  })

  // 2026-12-06: the screen now names the payment option chosen in the popup,
  // and still says nothing is charged until approval.
  it('the "request sent" screen is form-derived, names the chosen option, and charges nothing', () => {
    expect(registerSource).toMatch(/You chose\{' '\}\s*<strong[^>]*>\{OPTION_LABEL\[paymentOption\]/)
    expect(registerSource).toMatch(/Nothing is charged today — after approval, sign in to check your seats and payment\s+option, then pay\./)
    expect(registerSource).not.toMatch(/your payment for the school year is on file/)
  })

  it('renders no checkout-return screens for checkout_ref / checkout_cancelled params', () => {
    searchState.current = 'checkout_ref=ref1&checkout_school=school1'
    try {
      const html = renderToStaticMarkup(<Register />)
      expect(html).not.toMatch(/Confirming your payment/)
      expect(html).not.toMatch(/Payment not completed/)
    } finally {
      searchState.current = ''
    }
  })
})

/* T-118 (triplecookiemonster-146, Kristine 2026-10-02): a phone number
   already on another account refused the registration AFTER
   createUserWithEmailAndPassword had already made the Firebase account
   (step 1), so the refusal left her genuinely signed in with no profile and
   no clean way to retry — exactly the "half-registered completing" state
   `:305-306`'s comment says the school-abbreviation check exists to avoid,
   except nothing was undoing it for THIS check. Her suggested fix (drop the
   "Signed in as…" notice and the Sign Out link) would have removed the only
   explanation of the state and the only way out of it — the real fix is to
   undo the account this submit itself just created, never one a RETURNING
   person is resuming.

   `created` (set at `:328`, inside the `if (!auth.currentUser)` branch two
   sections above) is already the exact flag that tells the two apart — it
   is false whenever this is a returning person signing back into their own
   half-made or finished account, so gating the delete on it is reusing the
   distinction the file already draws, not inventing a new one.

   Read off the source for the same reason the T-88/T-94 blocks above are:
   this decision lives inside the async `createAccount` closure, six steps
   into a form with no DOM test runner in this repo (vitest runs these files
   under Node, not jsdom — `renderToStaticMarkup` cannot fire a submit
   event). A looser source test (just checking `deleteUser` appears
   somewhere) would not bite: it has to prove the call is gated on `created`
   and runs nowhere a returning person's own session could reach it. */
describe('T-118 — a phone-check refusal undoes the account this submit just created', () => {
  const phoneFailAt = registerSource.indexOf('if (in_use) {')
  const createdGuardAt = registerSource.indexOf('if (created) await deleteUser(auth.currentUser)')
  const deleteAt = registerSource.indexOf('deleteUser(auth.currentUser)')
  const setErrorAt = registerSource.indexOf('setError(PHONE_IN_USE_ERROR)')

  it('deletes the account THIS submit just created before telling the person their number is taken', () => {
    expect(createdGuardAt).toBeGreaterThan(-1)
    expect(createdGuardAt).toBeGreaterThan(phoneFailAt)
    expect(deleteAt).toBeGreaterThan(-1)
    expect(deleteAt).toBeLessThan(setErrorAt)
  })

  /* The guard that keeps a returning person untouched: `deleteUser` appears
     exactly once in the whole file, and only inside the `created` branch of
     the phone-refusal path above — never in the existing-profile branch
     (`:351-358`) that resumes a finished account, and never unconditionally. */
  it('never deletes a returning person finishing their own half-made or finished registration', () => {
    expect(registerSource.match(/deleteUser\(/g)).toHaveLength(1)
    expect(registerSource).not.toMatch(/^\s*await deleteUser\(auth\.currentUser\)/m)
  })

  it('imports deleteUser from firebase/auth, the same module the rest of this file’s auth calls use', () => {
    expect(registerSource).toMatch(/import \{[^}]*deleteUser[^}]*\} from 'firebase\/auth'/)
  })
})

/* T-118's second defect, not reported by the tester: her screenshot read
   "Step 6 of 3". The completing walk slices `steps` down to 3 entries once
   the AuthContext notices the just-created account has no profile and flips
   `completing` true (`:870`), but the local `step` counter was still sitting
   wherever the full (un-sliced) flow had it — up to 6 for the individual
   path — because that state change lands mid-submit, after the account was
   created, independently of this component's own step tracking. `Progress`
   is exported so the clamp is testable directly: no static render reaches
   the auth-state race that produces the mismatch. */
describe('T-118 — the step counter never exceeds its own total', () => {
  const html = (props) => renderToStaticMarkup(<Progress {...props} />)
  const steps = ['Account type', 'About you', 'Your school']

  it('reads "Step 3 of 3", not "Step 6 of 3", when current has outrun a shorter steps array', () => {
    const out = html({ steps, current: 6 })
    expect(out).toContain('Step 3 of 3')
    expect(out).not.toContain('Step 6 of 3')
    // the label line must resolve too -- steps[current - 1] on the
    // unclamped index would be undefined and render nothing
    expect(out).toContain('Your school')
  })

  it('still reads the true step when current is within range -- the clamp must not always force the last step', () => {
    expect(html({ steps, current: 2 })).toContain('Step 2 of 3')
  })
})

/* T-114 (triplecookiemonster-142, Kristine 2026-10-01; unblocked 2026-10-03
   once the owner answered the two questions the card was waiting on — the
   QR points at the GitHub release PAGE, not the raw .apk, and at
   `/releases/latest` rather than a pinned tag; and this stays demo-only, not
   built for real guardians, since a GitHub APK sits behind an
   unknown-sources warning a real parent should never see).

   The old login.jsx disclaimer carried two lines: a teacher invite, and a
   second line routing a parent to the mobile app because there was nowhere
   on the web for them to go. That second line is gone from login.jsx (see
   login.test.jsx) because /register now HAS somewhere for a parent to go —
   a third chooser card that leads straight to an install QR, never into the
   stepped sign-up form a teacher walks. "Never creates a web account" is
   structural, not a validation rule: the Parent card's onClick is a
   different function from chooseKind (which is what feeds the stepped
   form), and ParentAppQr renders no <form>, no Firebase import, nothing an
   account could be made from.

   Read off the source for the same reason every other deep-state block in
   this file is: reaching step 'qr' needs a click this file's static renders
   cannot simulate (no DOM here -- vitest runs under Node, not jsdom). What
   IS reachable by a static render -- the card itself, at step 1 -- is
   checked by render instead of by source, same as the Institution and
   Individual cards above it. */
describe('T-114 — a Parent card leads straight to the mobile-app install QR, never a web account', () => {
  it('the Parent card is offered at step 1, saying the account is made in the app', () => {
    const html = step1()
    expect(html).toContain('Parent')
    expect(html).toMatch(/Get the ActivKlass mobile app/)
    expect(html).toMatch(/your child.s Profile/)
  })

  it('clicking Parent jumps straight to the QR step -- no Continue click needed, no chooseKind call', () => {
    expect(registerSource).toMatch(/onClick=\{\(\) => \{ setKind\('parent'\); setStep\('qr'\) \}\}/)
    // chooseKind is what feeds the stepped teacher form (:next, position
    // seeding, "Continue" to step 2) -- the Parent card must never call it.
    const parentCardAt = registerSource.indexOf("heading=\"Parent\"")
    const cardStart = registerSource.lastIndexOf('<ChoiceCard', parentCardAt)
    const cardEnd = registerSource.indexOf('/>', parentCardAt)
    const parentCard = registerSource.slice(cardStart, cardEnd)
    expect(parentCard).not.toMatch(/chooseKind/)
  })

  it('step "qr" renders the install screen before the stepped form is ever reached', () => {
    const gettingAppAt = registerSource.indexOf('gettingApp ? (')
    const formAt = registerSource.indexOf('<form onSubmit={handleSubmit}')
    expect(gettingAppAt).toBeGreaterThan(-1)
    expect(formAt).toBeGreaterThan(-1)
    expect(gettingAppAt).toBeLessThan(formAt)
    expect(registerSource).toMatch(/const gettingApp = step === 'qr'/)
  })

  it('the install screen writes nothing -- no form, no Firebase call, no input', () => {
    const at = registerSource.indexOf('function ParentAppQr(')
    const end = registerSource.indexOf('\n}\n', at)
    const body = registerSource.slice(at, end)
    expect(body).not.toMatch(/<form/)
    expect(body).not.toMatch(/<input/)
    expect(body).not.toMatch(/createUserWithEmailAndPassword|setDoc|addDoc/)
  })

  it('points at the release PAGE on /releases/latest, per the owner’s decision -- not the raw .apk, not a pinned tag', () => {
    expect(registerSource).toMatch(
      /MOBILE_APP_RELEASE_URL = 'https:\/\/github\.com\/danadepz\/activklass-mobile\/releases\/latest'/,
    )
    expect(registerSource).not.toMatch(/releases\/download/)
    expect(registerSource).not.toMatch(/releases\/tag\/v1\.0\.0-demo/)
  })

  it('prints the URL as readable text, not only as the QR -- a tester mirroring the screen cannot scan it', () => {
    const at = registerSource.indexOf('function ParentAppQr(')
    const end = registerSource.indexOf('\n}\n', at)
    const body = registerSource.slice(at, end)
    expect(body).toMatch(/\{MOBILE_APP_RELEASE_URL\}/)
  })
})

/* T-127 (maykel_64440-162, ticket pane card 2026-10-04): registration that
   failed anywhere after step 1 showed one sentence -- "Your account was
   created, but we could not finish setting it up. Try again with the same
   email address and password." -- for every possible cause, with nothing on
   screen maykel could quote back. console.error already logged the real
   err.code/err pair for a developer (d9bb830), so the gap this card closes
   is narrower than "nothing was logged anywhere": a TESTER had nothing
   readable. `reference` (err.code, or 'unknown' when the thrown value
   carries none -- a plain Error, say) is appended to both generic branches
   so the next report names something instead of nothing, without ever
   putting the exception's own message or stack on screen.

   Read off the source for the same reason every other async-catch block in
   this file is: no DOM test runner here (vitest runs under Node, not
   jsdom), so a thrown error six steps into the form cannot be driven by a
   render. */
describe('T-127 — the catch-all gives a tester something to quote, and keeps logging the rest', () => {
  const tryAt = registerSource.indexOf('await createAccount()')
  const catchAt = registerSource.indexOf('} catch (err) {', tryAt)
  const consoleAt = registerSource.indexOf(
    "console.error('[register] could not finish the account:', err.code ?? '', err)",
    catchAt,
  )
  const referenceAt = registerSource.indexOf("const reference = err.code || 'unknown'", catchAt)
  const setErrorAt = registerSource.indexOf('setError(', referenceAt)
  const finallyAt = registerSource.indexOf('finally', catchAt)

  it('logs the real err.code/err pair before ever building the on-screen message', () => {
    expect(catchAt).toBeGreaterThan(tryAt)
    expect(consoleAt).toBeGreaterThan(catchAt)
    expect(referenceAt).toBeGreaterThan(consoleAt)
    expect(setErrorAt).toBeGreaterThan(referenceAt)
  })

  it('falls back to a plain "unknown" reference when the thrown value carries no .code', () => {
    expect(registerSource).toMatch(/const reference = err\.code \|\| 'unknown'/)
  })

  it('appends that reference to BOTH generic branches, not just one', () => {
    const block = registerSource.slice(referenceAt, finallyAt)
    expect(block).toMatch(
      /Your account was created, but we could not finish setting it up\. Try again with the same email address and password\. \(Reference: \$\{reference\}\)/,
    )
    expect(block).toMatch(
      /We could not create your account\. Check your connection and try again\. \(Reference: \$\{reference\}\)/,
    )
  })

  it('never puts the exception’s own message or stack into that string', () => {
    const block = registerSource.slice(catchAt, finallyAt)
    expect(block).not.toMatch(/err\.message/)
    expect(block).not.toMatch(/err\.stack/)
    expect(block).not.toMatch(/\$\{err\}/)
  })

  it('still lets FRIENDLY_ERRORS short-circuit the generic branches for a mapped code', () => {
    // email-already-in-use, weak-password and invalid-email keep their own
    // specific, already-actionable sentences -- untouched by this card.
    const block = registerSource.slice(catchAt, finallyAt)
    expect(block).toMatch(/FRIENDLY_ERRORS\[err\.code\] \?\?/)
  })
})

/* T-129 (maykel_64440-158 items 1-3, andecobs-163, -164, -165, -166, -168,
   -169, -170, -172, -174; decided 2026-10-08). Ten tester tickets on one
   screen, one file: Title Case on eight labels, three helper paragraphs cut,
   three sample values made generic, Confirm Password gets the eye toggle
   Password already had, the three seat sliders become number inputs with
   the same floor and cap, and the step-to-step height jump (AuthLayout.jsx,
   not this file, verified in the browser) gets a steady minimum instead of
   chasing each step's own content. Position's removal is its own block
   above, next to the T-109 tests it supersedes.

   Steps 3-5 are unreachable by a static render the same way the T-109/T-88
   blocks above found them to be (no DOM test runner, and these steps need
   Next clicks this file cannot simulate) -- those labels are read off the
   source. Step 2 is reachable through the institution preset, so that half
   is driven through an actual render. */
describe('T-129 — Title Case on the field labels', () => {
  const render = () => {
    searchState.current = 'type=institution'
    try { return renderToStaticMarkup(<Register />) } finally { searchState.current = '' }
  }

  it('step 2, reachable by a static render: First Name, Last Name, Phone Number', () => {
    const html = render()
    expect(html).toContain('First Name')
    expect(html).toContain('Last Name')
    expect(html).toContain('Phone Number')
    expect(html).not.toContain('First name')
    expect(html).not.toContain('Last name')
    expect(html).not.toContain('Phone number')
  })

  it('steps 3 and 4, read off the source: School Type, Academic Calendar, Confirm Password', () => {
    expect(registerSource).toContain('label="School Type"')
    expect(registerSource).toContain('label="Academic Calendar"')
    expect(registerSource).toContain('label="School Year"')
    expect(registerSource).not.toContain('S.Y. 2026 – 2027')
    expect(registerSource).toContain('label="Confirm Password"')
    expect(registerSource).not.toContain('label="School type"')
    expect(registerSource).not.toContain('label="Academic calendar"')
    expect(registerSource).not.toContain('label="Confirm password"')
  })

  it('solo teachers have no school year to choose, unlike the institution', () => {
    expect(registerSource).toMatch(/kind === 'institution'\s*\?[\s\S]*?label="School Year"[\s\S]*?id="reg-school-year-to"[\s\S]*?:[\s\S]*?label="Academic Calendar"/)
  })

  it('the institution seat field: Students Per Teacher, not "Students per teacher"', () => {
    expect(registerSource).toContain('label="Students Per Teacher"')
    expect(registerSource).not.toContain('label="Students per teacher"')
  })
})

describe('T-129 — three helper paragraphs removed; field-level rule hints kept', () => {
  it('drops "A student? Your account is set up..." from the bottom of the form', () => {
    expect(registerSource).not.toMatch(/A student\? Your account is set up by your school or teacher/)
  })

  it('drops the "write the full official name" paragraph under a new school’s name and abbreviation', () => {
    expect(registerSource).not.toMatch(/Write the full official name without abbreviations/)
  })

  it('keeps the password-rule hint -- uses PasswordChecklist matching change password', () => {
    expect(registerSource).toContain('<PasswordChecklist value={form.password} />')
  })
})

describe('T-129 — generic sample values', () => {
  it('the sign-up email sample reads exactly "Email Address", not a fake address', () => {
    expect(registerSource).toContain('placeholder="Email Address"')
    expect(registerSource).not.toContain('you@school.edu.ph')
  })

  it('the new-school name sample reads "Name of your School", not a real school', () => {
    expect(registerSource).toContain('placeholder="Name of Your School"')
    expect(registerSource).not.toContain('University of Cebu')
  })
})

describe('T-129 — Confirm Password gets the eye toggle Password already had', () => {
  it('wraps the confirm input in its own relative container with an EyeToggle sharing showPassword', () => {
    const fieldAt = registerSource.indexOf('<Field id="reg-confirm"')
    const fieldEnd = registerSource.indexOf('</Field>', fieldAt)
    const field = registerSource.slice(fieldAt, fieldEnd)
    expect(field).toMatch(/style=\{\{ position: 'relative' \}\}/)
    expect(field).toMatch(/<EyeToggle shown={showPassword} onToggle={\(\) => setShowPassword\(\(s\) => !s\)} \/>/)
  })
})

describe('T-129 (andecobs-170) — the seat sliders become number inputs, same floor and cap', () => {
  it('replaces every SeatSlider call site with SeatNumberInput, and the slider component is gone', () => {
    expect(registerSource).not.toMatch(/<SeatSlider\b/)
    expect(registerSource).not.toMatch(/function SeatSlider\(/)
    expect(registerSource.match(/<SeatNumberInput\b/g)).toHaveLength(3)
  })

  it('SeatNumberInput is a real number input carrying the min/max/step the slider took', () => {
    const at = registerSource.indexOf('function SeatNumberInput(')
    const end = registerSource.indexOf('\n}\n', at)
    const body = registerSource.slice(at, end)
    expect(body).toMatch(/type="number"/)
    expect(body).toMatch(/min=\{min\}/)
    expect(body).toMatch(/max=\{max\}/)
    expect(body).toMatch(/step=\{step\}/)
  })

  it('takes seat bounds from the backend policy and clamps to its returned floor/cap only on blur', () => {
    // Clamping on every keystroke would stop "3" from ever becoming "300" --
    // it would snap back to the floor the instant it dipped below it. The
    // slider enforced its floor/cap physically; the number input enforces
    // the same floor/cap on blur instead, after the person is done typing.
    expect(registerSource).toMatch(/const setSeat = \(key\) => \(e\) => setForm\(\(f\) => \(\{ \.\.\.f, \[key\]: e\.target\.value \}\)\)/)
    expect(registerSource).toContain("const registrationPolicyQuery = useQuery")
    expect(registerSource).toContain('registrationLimits?.institution?.teacher_seats')
    expect(registerSource).toContain('registrationLimits?.institution?.students_per_teacher')
    expect(registerSource).toContain('registrationLimits?.teacher?.student_capacity')
  })

  it('the clamp math itself holds the same floor and cap the sliders enforced, in both directions and for a non-numeric value', () => {
    // Pulled out of the source and run directly, rather than re-deriving
    // the formula by eye, so a change to the math -- not just its presence
    // -- turns this red.
    const at = registerSource.indexOf('const clampSeat = (key, min, max) => () => setForm((f) => {')
    expect(at).toBeGreaterThan(-1)
    const body = registerSource.slice(at, registerSource.indexOf('})', at))
    expect(body).toContain('Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min')
    const clamp = (value, min, max) => {
      const n = Number(value)
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min
    }
    expect(clamp(3, 20, 500)).toBe(20) // below the teacher-seats floor
    expect(clamp(9999, 20, 500)).toBe(500) // above the teacher-seats cap
    expect(clamp('', 20, 500)).toBe(20) // not a number -- falls to the floor
    expect(clamp(250, 20, 500)).toBe(250) // already in range -- untouched
  })
})

/* T-169 (maykel_64440-254, 2026-10-12): the abbreviation collected and
   validated at step 3 was written only to `school_directory`
   (`addSchoolToDirectory`) -- nothing carried it onto the `subscription_requests`
   document the ActivKlass team provisions a school from, so the school
   record's login prefix stayed empty no matter what was typed at sign-up.
   This pins the one-line fix: the request write includes `school_abbr` from
   the `school` the create flow already resolved (the just-created directory
   entry, or the picked existing one), and only when that resolved to one --
   `addSchoolToDirectory` can return the existing entry on a name match, and
   a stray `schoolId` with nothing in `schools` is still a guarded `null`. */
describe('T-169 — the abbreviation reaches the request, so it can reach the school record', () => {
  const requestWriteAt = registerSource.indexOf("addDoc(collection(db, 'subscription_requests')")
  const abbrSpreadAt = registerSource.indexOf('...(school?.abbreviation && { school_abbr: school.abbreviation })')

  it('sends school_abbr on the subscription_requests write, guarded — no school resolved means no key at all', () => {
    expect(abbrSpreadAt).toBeGreaterThan(-1)
    expect(requestWriteAt).toBeGreaterThan(-1)
    expect(requestWriteAt).toBeLessThan(abbrSpreadAt)
  })

  it('reads the abbreviation off the same `school` the directory step resolved, not off the raw form field', () => {
    // `school` is either the just-created directory entry or the picked
    // existing one (`:420-422`) -- never `form.newSchoolAbbr` directly,
    // which is unset on the "pick an existing school" path.
    expect(registerSource).not.toMatch(/school_abbr: form\.newSchoolAbbr/)
  })
})

/* T-182 (andecobs-289, Derickk 2026-10-15): the screens a visitor sees
   before logging in never got the Title Case pass the rest of the product
   got -- rounds one to four (T-157, T-164, T-176, T-178) swept the signed-in
   screens and left this one. docs/UI-COPY.md Rule 1 covers page headings. */
describe('T-182 — the step 1 heading is Title Case', () => {
  it('reads "Create Your ActivKlass Account", not the old sentence case', () => {
    const html = step1()
    expect(html).toContain('Create Your ActivKlass Account')
    expect(html).not.toContain('Create your ActivKlass account')
  })
})

/* T-185 (andecobs-289, Derickk 2026-10-15): the Abbreviation field on step 3
   ("Your school", Others path) placeholdered "UCB" -- one specific
   institution's own initials, shown to every school filling in the form.
   Replaced with a generic example matching the Campus field beside it
   ("Main campus"). Source-read, not rendered -- step 3 needs the "Others"
   school path selected, internal state a static render of the default
   step 1 can't reach (same constraint register.test.jsx's own "steps 3 and
   4, read off the source" test above already documents). */
describe('T-185 — the Abbreviation placeholder is generic, not one school\'s initials', () => {
  it('reads "e.g. ABC", not "UCB"', () => {
    expect(registerSource).toContain('placeholder="e.g. ABC"')
    expect(registerSource).not.toMatch(/placeholder="UCB"/)
  })
})

/* T-186 (andecobs-289, Derickk 2026-10-15; owner decision (c), 2026-10-24) took
   the left arrow off Back. Superseded 2026-11-15 on the owner's own request:
   one shared BackLink, a plain "‹ Back" at the top left of the form, no longer
   beside the main button. It is one component used at BOTH places the control
   renders (the step navigation and ParentAppQr) so the two cannot disagree. */
describe('Back is one shared top-left "‹ Back" link, not a button beside Next', () => {
  it('has no literal "← Back" and reads plain "Back" inside BackLink', () => {
    expect(registerSource).not.toMatch(/← Back/)
    expect(registerSource.match(/>\s*Back\s*</g)?.length).toBe(1)
  })

  it('is used by both the step form and ParentAppQr', () => {
    expect(registerSource.match(/<BackLink /g)?.length).toBe(2)
  })

  it('sits above the fields, not in the submit row', () => {
    expect(registerSource.indexOf('<BackLink onClick={back} />'))
      .toBeLessThan(registerSource.indexOf('{step === 2 && ('))
    expect(registerSource).not.toMatch(/<div className="flex items-center gap-4"[^>]*>\s*\{!\(completing/)
  })
})

describe('Institution school year (2026-12-05): chosen once, on step 3, and saved with the request', () => {
  const step5 = registerSource.slice(registerSource.indexOf("step === 5 && kind === 'institution'"))

  it('step 3 offers two linked dropdowns, not a fixed or greyed-out box', () => {
    expect(registerSource).toContain('id="reg-school-year-from"')
    expect(registerSource).toContain('id="reg-school-year-to"')
    expect(registerSource).toContain('onChange={(e) => pickYear({ from: e.target.value })}')
    expect(registerSource).toContain('onChange={(e) => pickYear({ to: e.target.value })}')
    expect(registerSource).toContain('fromYearOptions(yearWindow)')
    expect(registerSource).toContain('toYearOptions(yearWindow)')
    expect(registerSource).not.toMatch(/readOnly[\s\S]{0,200}reg-school-year/)
  })

  it('starts at the school year in progress, so past years are never offered', () => {
    expect(registerSource).toContain('useState(() => currentSchoolYearStart())')
  })

  it('Next refuses until a year is chosen, for institutions only', () => {
    expect(registerSource).toContain("(kind === 'institution' ? schoolYearError(form.schoolYear) : '')")
  })

  it('step 5 no longer asks for it again, and keeps just Teachers and Students Per Teacher', () => {
    expect(step5).not.toContain('reg-school-year')
    expect(step5).not.toContain('formatSchoolYear')
    expect(registerSource).not.toContain('formatSchoolYear')
    const at = step5.indexOf('id="reg-teacher-seats"')
    expect(step5.lastIndexOf('sm:grid-cols-2', at)).toBeGreaterThan(-1)
    expect(step5.indexOf('id="reg-students-per-teacher"')).toBeGreaterThan(at)
  })

  it('is saved with the subscription request as school_year, "2026-2027"', () => {
    const write = registerSource.slice(registerSource.indexOf("collection(db, 'subscription_requests')"))
    expect(write.slice(0, write.indexOf("status: 'pending'"))).toContain('school_year: schoolYearValue(chosenYear.from),')
  })
})

describe('Privacy Notice and Terms are agreed on the last step', () => {
  it('shows the consent checkboxes only on the last step', () => {
    expect(registerSource).toMatch(/step === lastStep && \(\s*<LegalConsentChecks/)
  })

  it('keeps the final submit disabled until both are ticked, and refuses in the handler too', () => {
    expect(registerSource).toMatch(/disabled=\{submitting \|\| \(step === lastStep && !consented\) \|\| \(step === lastStep && !registrationQuoteReady\)\}/)
    expect(registerSource).toMatch(/if \(!consented\)/)
  })
})

/* T-240 (andecobs-316, Derickk 2026-10-28): the institution seats step asks
   for teacher and student counts without explaining that the numbers are an
   estimate and capacity can be adjusted later after subscribing. */
describe('T-240 — institution seat selection notes counts are an estimate and capacity can change later', () => {
  it('says the numbers are an estimate and capacity can change later within the institution seats step', () => {
    const institutionStepAt = registerSource.indexOf("step === 5 && kind === 'institution'")
    expect(institutionStepAt).toBeGreaterThan(-1)
    const institutionStepEnd = registerSource.indexOf('</AuthNotice>', institutionStepAt)
    expect(institutionStepEnd).toBeGreaterThan(institutionStepAt)
    const institutionStep = registerSource.slice(institutionStepAt, institutionStepEnd)
    expect(institutionStep).toMatch(/These numbers are an estimate and capacity can change later\./)
  })
})

/* Owner decision 2026-12-06: the Institution's last step is seats → the two
   agreements → the page button opens a popup with Full Payment / 50% Down
   Payment and the price → that popup's Confirm Registration sends the
   request. No payment happens at registration. */
describe('2026-12-06 — the Institution chooses Full or 50% in a popup, then confirms the registration', () => {
  it('the page button opens the payment popup instead of sending the request', () => {
    expect(registerSource).toMatch(/kind === 'institution'\s*\n\s*\? 'Choose Payment Option'/)
    expect(registerSource).not.toMatch(/'Request access'/)
    const handlerAt = registerSource.indexOf('async function handleSubmit')
    const handler = registerSource.slice(handlerAt, registerSource.indexOf('async function confirmRegistration'))
    expect(handler).toMatch(/if \(kind === 'institution'\) \{[\s\S]*setChoosingPayment\(true\)[\s\S]*return/)
  })

  it("the popup's Confirm Registration is what sends the request, and the popup closes after", () => {
    expect(registerSource).toMatch(/<RegistrationPaymentModal[\s\S]*onConfirm=\{confirmRegistration\}/)
    expect(registerSource).toMatch(/async function confirmRegistration\(\) \{\s*await submitAccount\(\)\s*setChoosingPayment\(false\)/)
  })

  it('saves the chosen option on the request, and writes no payment', () => {
    const requestAt = registerSource.indexOf("addDoc(collection(db, 'subscription_requests')")
    const request = registerSource.slice(requestAt, registerSource.indexOf("status: 'pending'", requestAt))
    expect(request).toMatch(/payment_option: paymentOption,/)
    expect(registerSource).not.toMatch(/startCheckout/)
  })

  it('falls back to Full Payment when the price list does not offer the option held', () => {
    expect(registerSource).toMatch(/if \(!registrationQuoteQuery\.data\?\.quote\?\.payment_options\?\.\[paymentOption\]\) setPaymentOption\('full'\)/)
  })
})


/* T-232 (maykel_64440-320, maykel 2026-10-29): Title Case on institution signup school fields */
describe('T-232 — Title Case on institution signup school fields', () => {
  it('renders "Full Name of School" in Title Case', () => {
    expect(registerSource).toContain('label="Full Name of School"')
    expect(registerSource).not.toContain('label="Full name of school"')
  })

  it('renders "Name of Your School" placeholder in Title Case', () => {
    expect(registerSource).toContain('placeholder="Name of Your School"')
    expect(registerSource).not.toContain('placeholder="Name of your School"')
  })
})

/* T-262 (maykel_64440-344): the Individual path's steps 5-6 follow T-232's Title Case,
   placeholders included ("Name of Your School" set that precedent). */
describe('T-262 — Title Case on Individual registration', () => {
  it.each([
    'label="Students You Handle"',
    'label="ID Type"',
    'label="ID Number"',
    'placeholder="As Printed on the ID"',
    'label="Link to a Photo of the ID"',
    "'Start Free Trial'",
  ])('register.jsx carries %s', (s) => {
    expect(registerSource).toContain(s)
  })

  it('the ID type dropdown options are Title Case', () => {
    expect(ID_TYPES.map((t) => t.label)).toEqual(['School / Employee ID', 'PRC License'])
  })

  it('leaves T-240\'s step-6 sentence alone', () => {
    expect(registerSource).toContain('You can change this number later as your load changes')
  })
})

describe('Registration policy ownership and quote safety', () => {
  it('does not define local seat limits or subscription amount formulas', () => {
    expect(registerSource).not.toContain('OPTION_B_STAGING_SEATS')
    expect(registerSource).not.toContain('LEGACY_SEATS')
    expect(registerSource).not.toContain('estimateAnnual(')
    expect(registerSource).not.toContain('estimateSolo(')
    expect(registerSource).toContain('queryFn: fetchRegistrationPolicy')
    expect(registerSource).toContain('queryFn: () => fetchRegistrationQuote(')
  })

  it('fails closed when registration quote is missing or its policy version is stale', () => {
    expect(registerSource).toContain('response.policy_version !== registrationPolicy.policy_version')
    expect(registerSource).toContain('registrationQuoteQuery.isError || !response')
    expect(registerSource).toContain('registrationQuoteReady')
  })

  it('shows the separate backend-quoted Option B demo for both registration types', () => {
    expect(registerSource).toContain('<OptionBDemoQuote subscriptionType="teacher" teacherSeats={1} studentCapacity={Number(form.soloStudents)} />')
    expect(registerSource).toContain('<OptionBDemoQuote subscriptionType="institution" teacherSeats={Number(form.teacherSeats)} studentsPerTeacher={Number(form.studentsPerTeacher)} />')
    expect(registerSource).not.toMatch(/OptionBDemoQuote[\s\S]{0,300}(?:checkout|startCheckout)/)
  })
})

describe('Registration phone number input constraints', () => {
  it('carries maxLength={11}, inputMode="numeric", and type="tel" on #reg-phone', () => {
    expect(registerSource).toMatch(/<input[\s\S]*?id="reg-phone"[\s\S]*?maxLength=\{11\}/)
    expect(registerSource).toMatch(/<input[\s\S]*?id="reg-phone"[\s\S]*?inputMode="numeric"/)
    expect(registerSource).toMatch(/<input[\s\S]*?id="reg-phone"[\s\S]*?type="tel"/)
  })

  it('limits phone input to 11 digits and starts with 09', () => {
    expect(phoneError('09171234567')).toBe('')
    expect(phoneError('0912345678')).not.toBe('')
    expect(phoneError('091234567890')).not.toBe('')
    expect(phoneError('08123456789')).not.toBe('')
  })
})

describe('Registration progress bar position', () => {
  it('renders the steps bar at the top instead of at the bottom', () => {
    // Step 1: Progress appears before ChoiceCard
    const step1ProgressAt = registerSource.indexOf('<Progress steps={steps} current={1} />')
    const choiceCardAt = registerSource.indexOf('<ChoiceCard')
    expect(step1ProgressAt).toBeGreaterThan(-1)
    expect(choiceCardAt).toBeGreaterThan(-1)
    expect(step1ProgressAt).toBeLessThan(choiceCardAt)

    // Step 2..N: Progress appears at the top of the form, before submit button
    const formAt = registerSource.indexOf('<form onSubmit={handleSubmit}')
    const formProgressAt = registerSource.indexOf('<Progress steps={steps} current={step} />')
    const submitBtnAt = registerSource.indexOf('<SubmitButton', formProgressAt)
    expect(formProgressAt).toBeGreaterThan(formAt)
    expect(submitBtnAt).toBeGreaterThan(formProgressAt)
  })
})

/* Scenario 1 (owner, 2026-12-09): an Individual sign-up for a school that
   already holds an ongoing Institution Subscription is refused with the
   owner's exact wording and sent to /login -- BEFORE any Firebase account is
   made, so nothing is left half-created. Read off the source like T-88/T-94. */
describe('scenario 1 — a school on an Institution Subscription blocks the Individual plan', () => {
  const coveredAt = registerSource.indexOf("'/api/auth/register/school-covered'")
  const createAt = registerSource.indexOf('createUserWithEmailAndPassword(auth,')

  it("uses the owner's exact wording", async () => {
    const { SCHOOL_COVERED_NOTICE } = await import('./register.jsx')
    expect(SCHOOL_COVERED_NOTICE).toBe(
      'Your school has an ongoing Institution Subscription. Please request your account credentials from your School Admin to log in.',
    )
  })

  it('asks the server about the picked school, signed out, only on the Individual path', () => {
    expect(coveredAt).toBeGreaterThan(-1)
    expect(registerSource).toMatch(/if \(kind === 'individual' && picked && !completing\) \{[\s\S]*?school-covered/)
    expect(registerSource).toMatch(/body: \{ school_id: picked\.id \}/)
  })

  it('redirects to /login with the notice on a yes, and stops', () => {
    expect(registerSource).toMatch(
      /if \(covered\) \{\s*navigate\('\/login', \{ replace: true, state: \{ notice: SCHOOL_COVERED_NOTICE \} \}\)\s*return\s*\}/,
    )
  })

  it('runs before any account is created', () => {
    expect(createAt).toBeGreaterThan(-1)
    expect(coveredAt).toBeLessThan(createAt)
  })
})

/* 2026-12-09: "Your account was created, but we could not finish setting it
   up … (Reference: permission-denied)". A refused write leaves a signed-in
   Auth user with no profile, and every visit to /register then opens the
   "completing" walk. That walk was forced to Individual, cut to 3 steps (no
   ID check, no seats) and never filled form.email, so signedInAsSomeoneElse
   refused every retry. It now walks the chosen path and skips only sign-in. */
describe('retry — a signed-in account with no profile finishes the path it chose', () => {
  const completingAs = (search, fn) => {
    authState.current = { status: 'not_registered', firebaseUser: { email: 'retry@school.edu' }, profile: null, user: null }
    searchState.current = search
    try { return fn() } finally {
      authState.current = { status: 'signed_out', firebaseUser: null, profile: null, user: null }
      searchState.current = ''
    }
  }

  it('opens on the chooser, offering Institution as well as Individual', () => {
    const html = completingAs('', () => renderToStaticMarkup(<Register />))
    expect(html).toContain('Individual')
    expect(html).toContain('Institution')
  })

  it('keeps the whole Institution walk, not the 3-step one', () => {
    const html = completingAs('type=institution', () => renderToStaticMarkup(<Register />))
    expect(html).toContain('Step 2 of 5')
    expect(html).not.toContain('of 3')
  })

  it('skips only the Sign-in step, both ways, and takes the email from the session', () => {
    expect(registerSource).toMatch(/completing && step \+ 1 === SIGN_IN_STEP \? step \+ 2 : step \+ 1/)
    expect(registerSource).toMatch(/completing && s - 1 === SIGN_IN_STEP \? s - 2 : s - 1/)
    expect(registerSource).toMatch(/if \(completing && firebaseUser\?\.email\) setForm\(\(f\) => \(\{ \.\.\.f, email: firebaseUser\.email \}\)\)/)
    expect(registerSource).not.toMatch(/lastStep = completing/)
    expect(signedInAsSomeoneElse('retry@school.edu', 'retry@school.edu')).toBe('')
  })
})

/* An Institution sign-up registers its own school, so step 3 has no school
   dropdown on that path — only the name and abbreviation of the new school. */
describe('Institution sign-up never picks from the school directory', () => {
  it('treats the institution path as always adding a new school', () => {
    expect(registerSource).toContain("const addingSchool = kind === 'institution' || form.schoolId === NEW_SCHOOL")
  })

  it('renders the school <select> only off the institution path', () => {
    const gateAt = registerSource.indexOf("{kind !== 'institution' && (")
    const selectAt = registerSource.indexOf('<select id="reg-school"')
    expect(gateAt).toBeGreaterThan(-1)
    expect(selectAt).toBeGreaterThan(gateAt)
    expect(selectAt - gateAt).toBeLessThan(80)
  })
})

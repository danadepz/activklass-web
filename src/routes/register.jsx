import { useState, useEffect, useRef } from 'react'
import QRCode from 'qrcode'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createUserWithEmailAndPassword, deleteUser, signInWithEmailAndPassword } from 'firebase/auth'
import { Timestamp, addDoc, collection, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore'
import { auth, db } from '@/lib/firebase'
import { api, ApiError } from '@/lib/api'
import { fetchRegistrationPolicy, fetchRegistrationQuote } from '@/lib/subscription'
import { OPTION_LABEL } from '@/lib/subscriptionPayment'
import OptionBDemoQuote from '@/components/OptionBDemoQuote'
import RegistrationPaymentModal from '@/components/subscription/RegistrationPaymentModal'
import {
  emailError,
  linkError,
  nameError,
  passwordError,
  phoneError,
  PHONE_IN_USE_ERROR,
  wholeSeats,
  schoolAbbrError,
  schoolNameError,
  verificationIdError,
} from '@/lib/validation'
import {
  abbrConflictError,
  addSchoolToDirectory,
  fetchSchoolDirectory,
  findActiveSchoolById,
} from '@/lib/schoolDirectory'
import { useAuth } from '@/context/useAuth'
import { CALENDARS, trialEndsFrom, TRIAL_DAYS } from '@/lib/pricing'
import {
  currentSchoolYearStart,
  schoolYearError,
  schoolYearValue,
} from '@/lib/schoolYear'
import AuthLayout, {
  SubmitButton,
  EyeToggle,
  AuthNotice,
} from '@/components/AuthLayout'
import PasswordChecklist from '@/components/PasswordChecklist'
import { authInputStyle, authLabelStyle } from '@/components/authStyles'
import { navy, gold, goldDeep, muted, blue, blueText, violet, violetDeep } from '@/theme'
import { BookOpen, Users, ShieldCheck, Check } from '@/components/icons'
import LegalConsentChecks from '@/components/LegalConsentGate'
import { toast } from '@/components/ui/toast'
import { ID_TYPES } from '@/routes/pending-verification'

// T-114 (triplecookiemonster-142): where the sign-up chooser's Parent card
// leads. The app itself ships as a standalone APK on GitHub Releases, not
// an app-store listing (TESTER_APK_AND_MIRRORING_GUIDE.txt) -- a tester
// path, not a parent path, which is why this stays demo-only (owner's call,
// 2026-10-03) until a real store listing exists. Per the same decision this
// points at the release PAGE, not the raw .apk, and at `/releases/latest`
// rather than a pinned tag, so the link never goes stale as new builds ship.
const MOBILE_APP_RELEASE_URL = 'https://github.com/danadepz/activklass-mobile/releases/latest'

const FRIENDLY_ERRORS = {
  // Only ever reached once signing in with the same password has also been
  // refused (createAccount below), so the address is not theirs to finish.
  'auth/email-already-in-use':
    'That email already has an account, and this password does not match it. Sign in with the right password, reset it from "Forgot your password?", or use a different email address.',
  'auth/weak-password': 'Password must be at least 8 characters.',
  'auth/invalid-email': 'That email address is not valid.',
}

// Exact wording from the owner's scenario 1 (2026-12-09); shown on /login.
export const SCHOOL_COVERED_NOTICE =
  'Your school has an ongoing Institution Subscription. Please request your account credentials from your School Admin to log in.'

// Sentinel for "my school isn't listed" in the school dropdown. Firestore doc
// ids never look like this, so it cannot collide with a real directory entry.
const NEW_SCHOOL = '__add_new_school__'

// T-109: Gender was collected here but nothing in the product ever read the
// stored value (T-51 had already fixed the list itself — He/She/Others, the
// pronoun wearing the wrong label — before this card dropped the field
// outright). Removed along with its write; existing profiles that already
// carry `gender` / `gender_custom` are untouched.
const SCHOOL_TYPES = [
  { value: 'private', label: 'Private school' },
  { value: 'public', label: 'Public school' },
]
const POSITIONS = [
  { value: 'faculty', label: 'Faculty' },
  { value: 'program_chair', label: 'Program chair / head' },
  { value: 'dean', label: 'Dean' },
  { value: 'admin', label: 'Admin' },
]

// Which positions a path offers. A school admin is only ever made by the
// ActivKlass team when a school request is approved — a self-registered
// account is always a teacher, and the rules refuse 'admin' — so on the
// individual path "Admin" would record a position nothing reads and
// contradict what the account is (T-52). The institution path keeps all
// four, though T-109 locks the rendered field to 'admin' there — see the
// Position field in step 3 below. Exported for the test.
export function positionsFor(kind) {
  return kind === 'institution' ? POSITIONS : POSITIONS.filter((p) => p.value !== 'admin')
}

// Seat bounds are loaded from the active backend registration policy. Keep
// the controls unavailable until that policy arrives; no browser-side pricing
// mode or minimum is authoritative.
const emptySeatBounds = { min: 1, max: 1, step: 1 }

// The registration walk, per account type. Step 1 is the chooser; the last
// step is where the account (or the request) is actually created. A
// "completing" session already has its Firebase account: it walks the same
// steps for the path it picks and skips only 'Sign-in details' (SIGN_IN_STEP).
const STEPS = {
  individual: ['Account type', 'About you', 'Your school', 'Sign-in details', 'Verify identity', 'Students'],
  institution: ['Account type', 'About you', 'Your school', 'Sign-in details', 'Seats'],
}
const SIGN_IN_STEP = 4

// Owner 2026-12-10: warnings are short and direct.
const SCHOOL_REGISTERED_ERROR = 'School is already registered.'

const selectStyle = (hasValue) => ({
  ...authInputStyle,
  cursor: 'pointer',
  color: hasValue ? undefined : '#9AA6BD',
})

// Owner 2026-12-10: what is already taken is named on the step that asked
// for it, not after the whole walk (createAccount still re-checks at the
// end). Each answer is a yes/no; any failure to get one lets the person
// through, because the submit-time checks and approval still refuse.
export async function registrationStepTaken(n, { form, kind, addingSchool, completing }) {
  const ask = async (path, body, key) => {
    try {
      const answer = await api(path, { method: 'POST', body, requireAuth: false })
      return Boolean(answer?.[key])
    } catch {
      return false
    }
  }
  if (n === 2 && await ask('/api/auth/register/phone-in-use', { phone: form.phone.trim() }, 'in_use')) {
    return PHONE_IN_USE_ERROR
  }
  if (n === 3 && addingSchool) {
    const clash = await abbrConflictError(form.newSchoolAbbr, form.newSchoolName).catch(() => '')
    if (clash) return 'Abbreviation is already taken.'
  }
  if (n === 3 && kind === 'institution' && await ask(
    '/api/auth/register/school-registered',
    { name: form.newSchoolName.trim(), campus: form.campus.trim() },
    'registered',
  )) {
    return SCHOOL_REGISTERED_ERROR
  }
  if (n === SIGN_IN_STEP && !completing && await ask('/api/auth/register/email-in-use', { email: form.email.trim() }, 'in_use')) {
    return 'Email is already taken.'
  }
  return ''
}

export default function Register() {
  const navigate = useNavigate()
  const { status, firebaseUser, refreshProfile, logout } = useAuth()
  // Signed in with Firebase but no ActivKlass profile yet — e.g. a registration
  // that failed halfway. Only the profile fields are needed to finish.
  const completing = status === 'not_registered' && firebaseUser !== null
  // A finished account is signed in on this browser. The form still works —
  // a teacher may well register a colleague from their own machine — but it
  // says so up front, and the submit refuses to hand that account back as if
  // it were the new one (T-56, signedInAsSomeoneElse).
  const signedIn = status === 'signed_in' && firebaseUser !== null
  // /register?type=institution -- the landing page's "registering a whole
  // school?" link -- skips the chooser and opens on the school path. Read
  // once, at mount: the chooser stays reachable with Back.
  const [searchParams] = useSearchParams()
  const preset = searchParams.get('type') === 'institution' ? 'institution' : null

  // First question, before any details: who is this account for? A solo
  // teacher goes on to create an account here. A school does not — its
  // subscription is arranged with the ActivKlass team, so that path ends in
  // a request for the team rather than an account.
  // A completing session picks its path again: it used to be forced to
  // Individual, which turned a school's requester into a solo teacher and
  // skipped the ID check.
  const [kind, setKind] = useState(preset)
  // Switching cards drops a position the new path does not offer, so Back
  // to the chooser and over to Individual cannot carry "Admin" through.
  // Institution locks to Admin outright (T-109) — whoever sets a school up
  // is its admin, so there is nothing to ask.
  function chooseKind(next) {
    setKind(next)
    setForm((f) => ({
      ...f,
      position: next === 'institution' ? 'admin' : 'teacher',
    }))
  }
  // 1 = chooser, 2…N = the steps in STEPS[kind], 'sent' = request confirmed.
  const [step, setStep] = useState(preset ? 2 : 1)

  const [form, setForm] = useState({
    firstName: '',
    middleName: '',
    lastName: '',
    phone: '',
    schoolId: '',
    newSchoolName: '',
    newSchoolAbbr: '',
    campus: '',
    schoolType: '',
    calendar: '',
    position: preset === 'institution' ? 'admin' : 'teacher',
    email: '',
    password: '',
    confirm: '',
    teacherSeats: '',
    studentsPerTeacher: '',
    soloStudents: '',
    idType: ID_TYPES[0].value,
    idNumber: '',
    idLink: '',
    // An institution's school year, "2026-2027": not chosen (owner 2026-12-10),
    // always the school year in progress through the next, shown read-only on step 3.
    schoolYear: schoolYearValue(currentSchoolYearStart()),
  })
  // A completing session never shows the email field, so take the address
  // from the session: an empty form.email made signedInAsSomeoneElse refuse
  // every retry as "You're signed in as …".
  useEffect(() => {
    if (completing && firebaseUser?.email) setForm((f) => ({ ...f, email: firebaseUser.email }))
  }, [completing, firebaseUser?.email])
  const [showPassword, setShowPassword] = useState(false)
  // Actionable registration errors stay visible until dismissed or a new
  // attempt clears them. A later error replaces the previous one.
  const errorToastId = useRef(null)
  const setError = (message) => {
    if (errorToastId.current != null) toast.dismiss(errorToastId.current)
    errorToastId.current = message ? toast.error(message) : null
  }
  const [submitting, setSubmitting] = useState(false)
  // Privacy Notice + Terms and Conditions, agreed on the last step. Front-end
  // only: held for this sitting, not recorded anywhere.
  const [agreed, setAgreed] = useState({ privacy: false, terms: false })
  const consented = agreed.privacy && agreed.terms
  // Institution only (owner decision 2026-12-06): the last step's button opens
  // a popup to choose Full Payment or 50% Down Payment, and that popup's
  // Confirm Registration sends the request. Nothing is charged; the choice is
  // saved on the request.
  const [choosingPayment, setChoosingPayment] = useState(false)
  const [paymentOption, setPaymentOption] = useState('full')

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const handlePhone = (e) => {
    let digits = e.target.value.replace(/\D/g, '')
    if (digits.startsWith('63') && digits.length > 10) {
      digits = '0' + digits.slice(2)
    }
    digits = digits.slice(0, 11)
    setForm((f) => ({ ...f, phone: digits }))
  }
  // T-129 (andecobs-170): a seat count typed into a number input, not dragged
  // on a slider. Typing stays free-form (so "3" can still become "300"
  // without the field snapping back to the floor after every keystroke);
  // the floor/cap the slider used to enforce physically is instead clamped
  // on blur, in `clampSeat` below.
  // Seats are whole numbers (owner 2026-12-10): keep only the digits before
  // any decimal point as it is typed, and round whatever is left on blur.
  const setSeat = (key) => (e) => setForm((f) => ({ ...f, [key]: wholeSeats(e.target.value) }))
  const clampSeat = (key, min, max) => () => setForm((f) => {
    const n = Math.round(Number(f[key]))
    return { ...f, [key]: Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min }
  })
  // Signing out from this page ends the other session and nothing else: the
  // form keeps every step, and the message that asked for it goes away.
  function signOutHere() {
    setError(null)
    return logout()
  }

  // The public directory behind "Select School" (see lib/schoolDirectory.js).
  // Readable signed-out, so it loads while the form is being filled in. On a
  // fetch error the dropdown degrades to just the "add my school" path.
  const queryClient = useQueryClient()
  // staleTime 0 (T-272): every mount and every return to the tab refetches,
  // so a school purged while the page sat open drops out of the list. The
  // submit re-check in createAccount and firestore.rules are the real guards.
  const schoolsQuery = useQuery({
    queryKey: ['school-directory'],
    queryFn: fetchSchoolDirectory,
    staleTime: 0,
  })
  const schools = schoolsQuery.data ?? []
  // An Institution sign-up registers its own school, so it never picks from the directory.
  const addingSchool = kind === 'institution' || form.schoolId === NEW_SCHOOL

  const registrationPolicyQuery = useQuery({
    queryKey: ['subscription-registration-policy'],
    queryFn: fetchRegistrationPolicy,
    staleTime: 5 * 60_000,
    retry: false,
  })
  const registrationPolicy = registrationPolicyQuery.data
  const registrationLimits = registrationPolicy?.registration_limits
  const optionBLive = registrationPolicy?.policy_mode === 'option_b_active'
  const teacherBounds = registrationLimits?.institution?.teacher_seats
  const perTeacherBounds = registrationLimits?.institution?.students_per_teacher
  const soloStudentBounds = registrationLimits?.teacher?.student_capacity

  useEffect(() => {
    if (!registrationLimits) return
    setForm((current) => ({
      ...current,
      teacherSeats: current.teacherSeats || String(teacherBounds?.default ?? teacherBounds?.min ?? ''),
      studentsPerTeacher: current.studentsPerTeacher || String(perTeacherBounds?.default ?? perTeacherBounds?.min ?? ''),
      soloStudents: current.soloStudents || String(soloStudentBounds?.default ?? soloStudentBounds?.min ?? ''),
    }))
  }, [registrationPolicy?.policy_version])

  const steps = STEPS[kind] ?? STEPS.individual
  const lastStep = steps.length
  const choosing = step === 1
  const sent = step === 'sent'

  const totalStudents = Number(form.teacherSeats) * Number(form.studentsPerTeacher)

  const registrationQuoteQuery = useQuery({
    queryKey: [
      'registration-quote', registrationPolicy?.policy_version, kind,
      kind === 'individual' ? Number(form.soloStudents) : Number(form.teacherSeats),
      kind === 'individual' ? null : Number(form.studentsPerTeacher),
    ],
    queryFn: () => fetchRegistrationQuote(kind === 'individual'
      ? { subscription_type: 'teacher', teacher_seats: 1, student_capacity: Number(form.soloStudents) }
      : { subscription_type: 'institution', teacher_seats: Number(form.teacherSeats), students_per_teacher: Number(form.studentsPerTeacher) }),
    enabled: Boolean(registrationPolicy?.policy_version && step === lastStep),
    retry: false,
  })
  const registrationQuoteReady = Boolean(
    registrationPolicy &&
    registrationQuoteQuery.data?.eligible &&
    registrationQuoteQuery.data?.policy_version === registrationPolicy.policy_version &&
    registrationQuoteQuery.data?.quote?.pricing_version === registrationPolicy.policy_version
  )

  // Same rules as every other form that collects these fields, checked one
  // step at a time so the message points at what is on screen.
  function stepProblem(n) {
    if (n === 2) {
      return (
        nameError(form.firstName, { label: 'First name' }) ||
        nameError(form.middleName, { label: 'Middle name', required: false }) ||
        nameError(form.lastName, { label: 'Last name' }) ||
        phoneError(form.phone)
      )
    }
    if (n === 3) {
      return (
        (!form.schoolId && !addingSchool
          ? 'Select your school.'
          : addingSchool
            ? schoolNameError(form.newSchoolName) || schoolAbbrError(form.newSchoolAbbr)
            : '') ||
        (form.schoolType ? '' : 'Is it a private or a public school?') ||
        // Institutions only: a solo teacher has no school year to register.
        (kind === 'institution' ? schoolYearError(form.schoolYear) : '') ||
        (form.calendar ? '' : 'How is the academic year divided?')
      )
    }
    if (n === 4) {
      return (
        emailError(form.email) ||
        passwordError(form.password) ||
        (form.confirm === form.password ? '' : 'The two passwords do not match.')
      )
    }
    if (n === 5 && kind === 'individual') {
      return verificationIdError(form.idNumber, form.idType) || linkError(form.idLink, { label: 'The link to your ID' })
    }
    if (n === lastStep) {
      const seats = kind === 'individual' ? [form.soloStudents] : [form.teacherSeats, form.studentsPerTeacher]
      if (seats.some((v) => !/^\d+$/.test(String(v).trim()))) return 'Seats must be whole numbers.'
      if (registrationPolicyQuery.isError || !registrationPolicy) return 'The server pricing policy is unavailable. Try again before submitting.'
      if (registrationQuoteQuery.isLoading || registrationQuoteQuery.isFetching) return 'Loading the current server quote. Try again in a moment.'
      const response = registrationQuoteQuery.data
      if (registrationQuoteQuery.isError || !response) return 'The server quote is unavailable. Try again before submitting.'
      if (response.policy_version !== registrationPolicy.policy_version || response.quote?.pricing_version !== registrationPolicy.policy_version) {
        return 'The pricing policy changed. Reload the registration quote before submitting.'
      }
      if (!response.eligible) return response.ineligibility_reasons?.[0] || 'These seat counts are outside the active registration policy.'
    }
    // seats: the number inputs' own min/max attributes block a form
    // submit (Next or the final step) on an out-of-range value natively,
    // same floors and caps the sliders enforced physically before T-129
    return ''
  }

  function back() {
    setError(null)
    setStep((s) => (typeof s !== 'number' ? 1 : completing && s - 1 === SIGN_IN_STEP ? s - 2 : s - 1))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setError(null)
    const problem = stepProblem(step)
    if (problem) { setError(problem); return }
    if (step < lastStep) {
      setSubmitting(true)
      const taken = await registrationStepTaken(step, { form, kind, addingSchool, completing }).finally(() => setSubmitting(false))
      if (taken) { setError(taken); return }
      setStep(completing && step + 1 === SIGN_IN_STEP ? step + 2 : step + 1)
      return
    }
    if (!consented) { setError('Please read and agree to the Privacy Notice and the Terms and Conditions to continue.'); return }
    if (kind === 'institution') {
      // The price is in hand (stepProblem checked the quote): ask how the
      // school will pay. An option this price list does not offer falls back
      // to Full Payment.
      if (!registrationQuoteQuery.data?.quote?.payment_options?.[paymentOption]) setPaymentOption('full')
      setChoosingPayment(true)
      return
    }
    await submitAccount()
  }

  // Confirm Registration in the payment popup. The popup closes whatever
  // happens: on success the page moves on, and on a refusal its message is
  // on the page, beside the step it is about.
  async function confirmRegistration() {
    await submitAccount()
    setChoosingPayment(false)
  }

  async function submitAccount() {
    setError(null)
    setSubmitting(true)
    try {
      await createAccount()
    } catch (err) {
      // Raw exception text is not a message anyone should have to read, and
      // once step 1 has run the account exists: whatever failed after it, the
      // way back in is the SAME email and password, which now finishes the
      // half-made account instead of being refused as taken. console.error
      // already put the real error where a developer can read it; what was
      // missing was anything a TESTER could read (T-127) — maykel saw this
      // sentence and had nothing to report back beyond it. `reference` gives
      // him something to quote without showing the exception itself.
      console.error('[register] could not finish the account:', err.code ?? '', err)
      const reference = err.code || 'unknown'
      setError(
        FRIENDLY_ERRORS[err.code] ??
          (auth.currentUser
            ? `Your account was created, but we could not finish setting it up. Try again with the same email address and password. (Reference: ${reference})`
            : `We could not create your account. Check your connection and try again. (Reference: ${reference})`),
      )
    } finally {
      setSubmitting(false)
    }
  }

  // Everything the person told us about themselves and their school — the
  // same shape whether it lands on a teacher profile or a school request.
  function details() {
    const school = addingSchool
      ? null
      : (schools.find((s) => s.id === form.schoolId) ?? null)
    return {
      first_name: form.firstName.trim(),
      ...(form.middleName.trim() && { middle_name: form.middleName.trim() }),
      last_name: form.lastName.trim(),
      phone: form.phone.trim(),
      school_name: addingSchool ? form.newSchoolName.trim() : (school?.name ?? ''),
      school_type: form.schoolType,
      academic_calendar: form.calendar,
      position: form.position,
      ...(form.campus.trim() && { campus: form.campus.trim() }),
    }
  }

  async function createAccount() {
    // "UCB is taken by another school" is a predictable rejection — check it
    // BEFORE creating the Firebase account so it cannot strand anyone in the
    // half-registered completing state. The directory is readable signed out.
    if (addingSchool) {
      const clash = await abbrConflictError(form.newSchoolAbbr, form.newSchoolName)
      if (clash) { setError(clash); return }
    }
    // T-272: the picked school comes from a list that may be stale — re-read
    // it now, before any account exists, and refuse one purged since.
    const picked = addingSchool ? null : await findActiveSchoolById(form.schoolId)
    if (!addingSchool && !picked) {
      queryClient.invalidateQueries({ queryKey: ['school-directory'] })
      setForm((f) => ({ ...f, schoolId: '' }))
      setStep(3)
      setError('That school is no longer available on ActivKlass. Pick your school again, or add it.')
      return
    }
    // Owner rule 2026-12-09 (scenario 1): a school on an ongoing Institution
    // Subscription issues its teachers' logins, so the Individual plan is
    // refused before any account exists. Flask answers because `schools` is
    // not readable signed out; an unreachable Flask degrades to not blocking,
    // like the phone check below.
    if (kind === 'individual' && picked && !completing) {
      try {
        const { covered } = await api('/api/auth/register/school-covered', {
          method: 'POST',
          body: { school_id: picked.id },
          requireAuth: false,
        })
        if (covered) {
          navigate('/login', { replace: true, state: { notice: SCHOOL_COVERED_NOTICE } })
          return
        }
      } catch (err) {
        if (!(err instanceof ApiError) || err.code !== 'unreachable') throw err
      }
    }
    // 0. Someone else's session is not ours to finish. Stop here, before any
    // account or directory write, and leave the form as it is: Sign out (the
    // notice above the form, or the button beside this message) and the same
    // click then creates the account for real.
    const otherAccount = signedInAsSomeoneElse(auth.currentUser?.email, form.email)
    if (otherAccount) {
      setError(<>{otherAccount} <SignOutButton onClick={signOutHere} /></>)
      return
    }
    // 1. Firebase identity — skipped when resuming this person's own
    // half-made session (same email, no profile yet).
    let created = false
    if (!auth.currentUser) {
      try {
        // Trimmed, because sign-in trims too (lib/logins.js) — the address the
        // account is created under and the one typed later must agree.
        await createUserWithEmailAndPassword(auth, form.email.trim(), form.password)
        created = true
      } catch (err) {
        if (err.code !== 'auth/email-already-in-use') throw err
        // A run that failed at step 2 or 3 left the account behind. The
        // `completing` walk picks that up, but only while the session lives —
        // sign out, another browser, another machine, and the retry lands here
        // instead, where "already in use" used to be the end of the road: taken
        // on registration, and no profile to sign in with either. The same
        // email AND password is proof enough it is the same person, so sign
        // them in and finish the account they already own.
        try {
          await signInWithEmailAndPassword(auth, form.email.trim(), form.password)
        } catch {
          throw err // someone else's address, or not the password it was made with
        }
      }
    }
    // Whenever the account was already there — this session's half-made one, or
    // the one just signed into — it may be a FINISHED account, and step 3 does
    // not merge: it would rewrite that person's name, school and role with
    // whatever this form is holding. Only a missing profile is a registration
    // left to finish; a complete one just means they are signed in, so take
    // them in instead.
    if (!created) {
      const existing = await getDoc(doc(db, 'users', auth.currentUser.uid))
      if (existing.exists()) {
        await refreshProfile()
        navigate('/portal')
        return
      }
    }
    // 2. A phone number should belong to one account (T-88). This runs AFTER
    // the existing-account branch above, on purpose (T-94): that branch is
    // the only thing that can tell a returning person's own number apart
    // from a stranger's, because the endpoint itself cannot -- it answers
    // yes/no and nothing else, deliberately, so it can never be used to
    // enumerate who owns a number. Checking here first used to catch a
    // returning person on their own number before the code below ever ran,
    // and refuse them with the same wording a stranger gets. Only a
    // genuinely new registration -- one Firebase didn't already recognise --
    // reaches this. This cannot be a client-side query over `users` -- the
    // rules would allow it once signed in, but that turns the check into a
    // phone-number enumeration oracle over every teacher on the platform --
    // so the Admin SDK answers yes/no through Flask instead. A Flask outage
    // is not this check's to enforce: it degrades to "not flagged" rather
    // than blocking the whole form on a server that six other features
    // already depend on being up.
    try {
      const { in_use } = await api('/api/auth/register/phone-in-use', {
        method: 'POST',
        body: { phone: form.phone.trim() },
        requireAuth: false,
      })
      if (in_use) {
        // This submit's own createUserWithEmailAndPassword put the account
        // there seconds ago (step 1 above) — undo it, or the person is left
        // signed in with no profile and no way back to a clean retry. A
        // returning person resuming their own half-made registration
        // (`created` false) must never be deleted here.
        if (created) await deleteUser(auth.currentUser)
        setError(PHONE_IN_USE_ERROR)
        return
      }
    } catch (err) {
      if (!(err instanceof ApiError) || err.code !== 'unreachable') throw err
    }
    // 3. A newly declared school goes into the public directory first, so
    // the next teacher from that school finds it in the dropdown. Requires
    // the session that step 1 just created.
    const school = addingSchool
      ? await addSchoolToDirectory({ name: form.newSchoolName, abbreviation: form.newSchoolAbbr })
      : picked
    if (addingSchool && school) {
      queryClient.invalidateQueries({ queryKey: ['school-directory'] })
    }
    const uid = auth.currentUser.uid

    // 4. Institution: write the request BEFORE the profile (T-61). A
    // request refused by the rules must not strand the account behind a
    // profile that already says "pending" — with no profile written yet, a
    // refusal here just leaves a bare Firebase account, and the next sign-in
    // lands in the existing `completing` walk, which re-collects everything
    // and tries again. The ActivKlass team picks the request up from here —
    // they provision the school on these seat counts and make this account
    // its admin, and the admin then issues every teacher and student login.
    if (kind === 'institution') {
      await addDoc(collection(db, 'subscription_requests'), {
        ...details(),
        uid,
        email: auth.currentUser.email,
        // T-169: this is the only copy of the abbreviation that ever leaves
        // the directory. The school record gets built from this request at
        // approval (superadmin.py's approve_request), and until now nothing
        // carried the abbreviation that far — it sat in school_directory and
        // nowhere else, so a newly provisioned school's login prefix was
        // always empty. `school` is the directory entry, picked or just
        // created above, so its abbreviation is already validated and
        // conflict-checked.
        ...(school?.abbreviation && { school_abbr: school.abbreviation }),
        // The school year the institution is registering for ("2026-2027"):
        // copied onto the school at approval as school_year_current, and what
        // every teacher's class form then reads. firestore.rules pins its shape.
        school_year: form.schoolYear,
        teacher_seats: Number(form.teacherSeats),
        students_per_teacher: Number(form.studentsPerTeacher),
        student_seats: totalStudents,
        // Chosen in the payment popup (2026-12-06). Nothing is charged here;
        // the approval queue shows the amount, approval copies it onto the
        // subscription, and the admin may still change it before paying.
        payment_option: paymentOption,
        status: 'pending',
        created_at: serverTimestamp(),
      })
    }

    // 5. ActivKlass profile doc in the Firestore 'users' collection.
    // Always a teacher, on both paths: a person may only ever give
    // themselves that role (the rules refuse 'admin' — escalation guard),
    // and students, admins and parents are provisioned by their school.
    // Someone registering FOR a school is a teacher with a pending request
    // until the ActivKlass team provisions the school and makes them its
    // admin. Passwords stay in Firebase Auth. teaching_school_* is
    // affiliation only — school_id stays the billing link and is never
    // written here (see lib/schoolDirectory.js).
    const { school_name: _unused, ...profile } = details()
    await setDoc(doc(db, 'users', uid), {
      ...profile,
      email: auth.currentUser.email,
      role: 'teacher',
      ...(school && { teaching_school_id: school.id, teaching_school_name: school.name }),
      // An institution requester carries no trial (owner decision 2026-12-06):
      // they wait for approval, are shown the admin console view only, and
      // pay once approved. Only an individual teacher is on a 30-day trial
      // from the moment the account exists -- stamping it for both used to
      // make a school's representative look like a teacher on a free trial,
      // and a solo teacher's account without one never had a trial for
      // T-68's Pay button to end.
      ...(kind === 'institution'
        ? { school_request_pending: true }
        : {
            subscription_status: 'trial',
            trial_ends_at: Timestamp.fromDate(trialEndsFrom()),
            student_seats: Number(form.soloStudents),
            // Nobody vouched for a self-registered teacher, so the account
            // opens only once a developer has checked the ID they linked
            // (components/ProtectedRoute → /pending-verification). The rules
            // let this be created as 'pending' and nothing else.
            verification_status: 'pending',
            verification_id_type: form.idType,
            verification_id_number: form.idNumber.trim(),
            verification_id_link: form.idLink.trim(),
            verification_submitted_at: serverTimestamp(),
          }),
      created_at: serverTimestamp(),
    })

    if (kind === 'individual') {
      try {
        await api('/api/auth/register/welcome', { method: 'POST' })
      } catch (err) {
        // Welcome email failure is non-fatal: user account is already created
        console.warn('Welcome email notice: could not send welcome email:', err)
      }
      await refreshProfile()
      navigate('/portal')
      return
    }

    // The request landed and the profile is written — nothing left for this
    // person to do inside until we act on the request, so they are signed
    // out and told to wait for us rather than dropped into an empty portal.
    await logout()
    setStep('sent')
  }

  const gettingApp = step === 'qr'
  const title = completing
    ? 'One more step'
    : sent
      ? 'Request sent'
      : gettingApp
        ? 'Get the ActivKlass app'
        : 'Create Your ActivKlass Account'
  const subtitle = completing
    ? 'Complete your profile to finish setting up your account.'
    : sent
      ? null
      : gettingApp
        ? 'Parent and guardian accounts are made in the mobile app.'
        : choosing
          ? 'Who is this account for?'
          : kind === 'institution'
            ? 'Create your account, tell us about your school, and we set it up with you.'
            : 'Set up your teacher account and start managing your classes.'

  return (
    <AuthLayout
      variant="card"
      // The step forms hold their heading and bottom controls still; the
      // "Request sent" confirmation has neither, so it stays centred.
      anchorTop={!sent}
      title={title}
      subtitle={subtitle}
    >
      {sent ? (
        <div className="flex flex-col items-center gap-5" style={{ textAlign: 'center' }}>
          <span style={{ display: 'grid', placeItems: 'center', width: 64, height: 64, borderRadius: '50%', background: `${gold}33`, color: goldDeep }}>
            <Check className="h-8 w-8" />
          </span>
          <p style={{ fontSize: 15, color: muted, margin: 0, lineHeight: 1.55, maxWidth: 360 }}>
            Thanks, {form.firstName.trim()}. Your request for{' '}
            <strong style={{ color: navy }}>{details().school_name}</strong> is with the
            ActivKlass team — we'll reach you at{' '}
            <strong style={{ color: navy }}>{form.email.trim()}</strong> to set it up and make
            you its admin. Your sign-in already exists, but you're signed out for now, so sign
            in once you hear from us. You chose{' '}
            <strong style={{ color: navy }}>{OPTION_LABEL[paymentOption] ?? 'Full Payment'}</strong>.
            Nothing is charged today — after approval, sign in to check your seats and payment
            option, then pay.
          </p>
          <Link to="/" className="transition hover:opacity-70" style={{ fontWeight: 700, color: navy, fontSize: 14 }}>
            Back to Home
          </Link>
        </div>
      ) : choosing ? (
        <div className="flex flex-1 flex-col gap-4">
          <Progress steps={steps} current={1} />
          <div className="flex flex-col gap-3" role="group" aria-label="Subscription type">
            <ChoiceCard
              selected={kind === 'individual'}
              onClick={() => chooseKind('individual')}
              icon={BookOpen}
              tint={blue}
              tintText={blueText}
              heading="Individual"
              body="A teacher signing up alone — including at a school that isn’t on ActivKlass yet"
            />
            <ChoiceCard
              selected={kind === 'institution'}
              onClick={() => chooseKind('institution')}
              icon={Users}
              tint={gold}
              tintText={goldDeep}
              heading="Institution"
              body="Set up your school’s subscription — you’ll be its admin and issue every teacher’s and student’s login"
            />
            {/* T-114: a parent's account is made in the mobile app, never on
                the web, so this card does not join the stepped form below —
                it jumps straight to the install QR, in the same click that
                selects it. No web account is ever created through it. */}
            <ChoiceCard
              selected={kind === 'parent'}
              onClick={() => { setKind('parent'); setStep('qr') }}
              icon={ShieldCheck}
              tint={violet}
              tintText={violetDeep}
              heading="Parent"
              body="Get the ActivKlass mobile app — your account is made there, with the link code from your child’s Profile"
            />
          </div>
          {/* pinned to the bottom, same place on every step */}
          <div className="mt-auto flex flex-col gap-4">
            <SubmitButton type="button" disabled={!kind || kind === 'parent'} onClick={() => setStep(2)}>
              Continue
            </SubmitButton>

            <div style={{ textAlign: 'center', marginTop: 4, fontSize: 14, color: muted }}>
              Already have an account?{' '}
              <Link to="/login" className="transition hover:opacity-70" style={{ fontWeight: 700, color: navy }}>
                Sign in
              </Link>
            </div>
          </div>
        </div>
      ) : gettingApp ? (
        <ParentAppQr onBack={() => setStep(1)} />
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-4">
          <Progress steps={steps} current={step} />
          {completing && (
            <AuthNotice>
              Signed in as <strong>{firebaseUser.email}</strong> — just complete your profile below.
            </AuthNotice>
          )}
          {signedIn && (
            <AuthNotice>
              You’re signed in as <strong>{firebaseUser.email}</strong>. Sign out to create a
              different account — what you fill in below stays. <SignOutButton onClick={signOutHere} />
            </AuthNotice>
          )}
          <BackLink onClick={back} />
          {step === 2 && (
            <>
              <div className="grid gap-3.5 md:grid-cols-2">
                <Field id="reg-first" label="First Name">
                  <input id="reg-first" className="ak-input" required autoComplete="given-name" placeholder="Juan" value={form.firstName} onChange={set('firstName')} style={authInputStyle} />
                </Field>
                <Field id="reg-middle" label="Middle Name" hint="optional">
                  <input id="reg-middle" className="ak-input" autoComplete="additional-name" placeholder="Santos" value={form.middleName} onChange={set('middleName')} style={authInputStyle} />
                </Field>
              </div>
              <div className="grid gap-3.5 md:grid-cols-2">
                <Field id="reg-last" label="Last Name">
                  <input id="reg-last" className="ak-input" required autoComplete="family-name" placeholder="Dela Cruz" value={form.lastName} onChange={set('lastName')} style={authInputStyle} />
                </Field>
                <Field id="reg-phone" label="Phone Number">
                  <input
                    id="reg-phone"
                    className="ak-input"
                    type="tel"
                    inputMode="numeric"
                    required
                    autoComplete="tel"
                    maxLength={11}
                    placeholder="09171234567"
                    value={form.phone}
                    onChange={handlePhone}
                    style={authInputStyle}
                  />
                </Field>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <Field id="reg-school" label="School">
                {kind !== 'institution' && (
                  <select id="reg-school" className="ak-input" required value={form.schoolId} onChange={set('schoolId')} style={selectStyle(form.schoolId)}>
                    <option value="" disabled>
                      {schoolsQuery.isLoading ? 'Loading schools…' : 'Select your school'}
                    </option>
                    {schools.map((s) => (
                      <option key={s.id} value={s.id}>{s.name} ({s.abbreviation})</option>
                    ))}
                    <option value={NEW_SCHOOL}>Others</option>
                  </select>
                )}
                {addingSchool && (
                  <div className="grid gap-3.5 md:grid-cols-[1fr_140px]" style={{ marginTop: kind === 'institution' ? 0 : 12 }}>
                    <Field id="reg-school-name" label="Full Name of School">
                      <input id="reg-school-name" className="ak-input" required maxLength={120} placeholder="Name of Your School" value={form.newSchoolName} onChange={set('newSchoolName')} style={authInputStyle} />
                    </Field>
                    <Field id="reg-school-abbr" label="Abbreviation">
                      <input id="reg-school-abbr" className="ak-input" required maxLength={12} placeholder="e.g. ABC" value={form.newSchoolAbbr} onChange={set('newSchoolAbbr')} style={{ ...authInputStyle, textTransform: 'uppercase' }} />
                    </Field>
                  </div>
                )}
              </Field>
              <div className="grid gap-3.5 md:grid-cols-2">
                <Field id="reg-campus" label="Campus" hint="optional">
                  <input id="reg-campus" className="ak-input" maxLength={80} placeholder="Main campus" value={form.campus} onChange={set('campus')} style={authInputStyle} />
                </Field>
                <Field id="reg-school-type" label="School Type">
                  <select id="reg-school-type" className="ak-input" required value={form.schoolType} onChange={set('schoolType')} style={selectStyle(form.schoolType)}>
                    <option value="" disabled>Select</option>
                    {SCHOOL_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                </Field>
              </div>
              {/* T-129 (maykel_64440-158, andecobs-164): dropped the institution
                  Position field, locked to admin.
                  T-242 (triplecookiemonster-319, Kristine): dropped the individual
                  Position dropdown too, defaulting to 'teacher' in state.
                  Institutions register for the school year in progress through the
                  next (owner 2026-12-10), greyed out and computed from today
                  (currentSchoolYearStart), never a hard-coded label as before
                  2026-12-05. It is saved with the request and becomes the school's
                  year at approval. Solo teachers do not have a school year
                  and only select their Academic Calendar. */}
              {kind === 'institution' ? (
                <div className="grid gap-3.5 md:grid-cols-2">
                  <Field id="reg-school-year" label="School Year">
                    <input
                      id="reg-school-year"
                      className="ak-input"
                      readOnly
                      disabled
                      value={form.schoolYear.replace('-', ' – ')}
                      style={{ ...authInputStyle, background: '#EEF1F6', color: '#6B778C', cursor: 'not-allowed' }}
                    />
                  </Field>
                  <Field id="reg-calendar" label="Academic Calendar">
                    <select id="reg-calendar" className="ak-input" required value={form.calendar} onChange={set('calendar')} style={selectStyle(form.calendar)}>
                      <option value="" disabled>Select</option>
                      {CALENDARS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select>
                  </Field>
                </div>
              ) : (
                <Field id="reg-calendar" label="Academic Calendar">
                  <select id="reg-calendar" className="ak-input" required value={form.calendar} onChange={set('calendar')} style={selectStyle(form.calendar)}>
                    <option value="" disabled>Select</option>
                    {CALENDARS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                </Field>
              )}
            </>
          )}

          {step === 4 && (
            <>
              <Field id="reg-email" label="Email">
                <input id="reg-email" className="ak-input" type="email" required autoComplete="email" placeholder="Email Address" value={form.email} onChange={set('email')} style={authInputStyle} />
              </Field>
              <div className="grid gap-3.5 md:grid-cols-2">
                <Field id="reg-password" label="Password">
                  <div style={{ position: 'relative' }}>
                    <input
                      id="reg-password"
                      className="ak-input"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      placeholder="At least 8 characters"
                      value={form.password}
                      onChange={set('password')}
                      style={{ ...authInputStyle, paddingRight: 46 }}
                    />
                    <EyeToggle shown={showPassword} onToggle={() => setShowPassword((s) => !s)} />
                  </div>
                  <PasswordChecklist value={form.password} />
                </Field>
                <Field id="reg-confirm" label="Confirm Password">
                  <div style={{ position: 'relative' }}>
                    <input
                      id="reg-confirm"
                      className="ak-input"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      placeholder="Confirm Password"
                      value={form.confirm}
                      onChange={set('confirm')}
                      style={{
                        ...authInputStyle,
                        paddingRight: 46,
                        ...(form.confirm && { borderColor: form.confirm === form.password ? '#1F8A5B' : '#E0794B' }),
                      }}
                    />
                    <EyeToggle shown={showPassword} onToggle={() => setShowPassword((s) => !s)} />
                  </div>
                  {form.confirm && (
                    form.confirm === form.password ? (
                      <div className="flex items-center gap-1.5" style={{ fontSize: 12, fontWeight: 700, color: '#1F8A5B', marginTop: 8 }}>
                        <Check className="h-3.5 w-3.5" /> Passwords match
                      </div>
                    ) : (
                      <div style={{ fontSize: 12, color: '#E0794B', marginTop: 8 }}>Does not match</div>
                    )
                  )}
                </Field>
              </div>
            </>
          )}

          {step === 6 && kind === 'individual' && (
            <>
              <SeatNumberInput
                id="reg-solo-students"
                label="Students You Handle"
                value={form.soloStudents}
                onChange={setSeat('soloStudents')}
                onBlur={soloStudentBounds ? clampSeat('soloStudents', soloStudentBounds.min, soloStudentBounds.max) : undefined}
                min={soloStudentBounds?.min ?? emptySeatBounds.min}
                max={soloStudentBounds?.max ?? emptySeatBounds.max}
                step={soloStudentBounds?.step ?? emptySeatBounds.step}
                disabled={!soloStudentBounds}
              />
              <div style={{ background: 'rgba(14,42,92,0.05)', border: '1px solid rgba(14,42,92,0.12)', borderRadius: 11, padding: '14px 16px' }}>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Your Subscription</div>
                    <div style={{ fontSize: 17, fontWeight: 700, color: navy, marginTop: 2 }}>
                      You · {Number(form.soloStudents).toLocaleString()} students
                    </div>
                    <div style={{ fontSize: 12.5, color: muted, marginTop: 2 }}>
                      Across all your classes and sections.
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Backend quote</div>
                    <RegistrationQuote
                      quoteState={registrationQuoteQuery}
                      policyState={registrationPolicyQuery}
                      expectedVersion={registrationPolicy?.policy_version}
                    />
                  </div>
                </div>
                <TrialLine />
                {/* Nothing here takes a card, and a tester asked why (T-54). Since
                    T-68, paying is self-serve -- a "Pay for this school year" button
                    on the Account page, whenever the teacher is ready -- so this says
                    that instead of promising an ask that never came. */}
                <div style={{ fontSize: 12.5, color: muted, marginTop: 6, lineHeight: 1.45 }}>
                  No card needed for the trial. Pay for the school year any time from your Account page.
                </div>
                <div style={{ fontSize: 12, color: '#9AA6BD', marginTop: 10, lineHeight: 1.45 }}>
                  Your seat carries the AI generation and your records; each student seat is
                  records only. You can change this number later as your load changes.
                </div>
                {optionBLive ? null : <OptionBDemoQuote subscriptionType="teacher" teacherSeats={1} studentCapacity={Number(form.soloStudents)} />}
              </div>
            </>
          )}

          {step === 5 && kind === 'individual' && (
            <>
              <AuthNotice>
                <strong>One check before your account opens.</strong> A member of the ActivKlass
                team looks at an ID that shows you teach — usually within a working day. Until
                then you can sign in, but not build a class.
              </AuthNotice>
              <div className="grid gap-3.5 md:grid-cols-2">
                <Field id="reg-id-type" label="ID Type">
                  <select id="reg-id-type" className="ak-input" required value={form.idType} onChange={set('idType')} style={selectStyle(true)}>
                    {ID_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                </Field>
                <Field id="reg-id-number" label="ID Number">
                  <input id="reg-id-number" className="ak-input" required maxLength={40} placeholder="As Printed on the ID" value={form.idNumber} onChange={set('idNumber')} style={authInputStyle} />
                </Field>
              </div>
              <Field id="reg-id-link" label="Link to a Photo of the ID">
                <input id="reg-id-link" className="ak-input" type="url" required placeholder="https://drive.google.com/…" value={form.idLink} onChange={set('idLink')} style={authInputStyle} />
                <p style={{ fontSize: 12, color: '#9AA6BD', margin: '8px 0 0', lineHeight: 1.5 }}>
                  Upload the photo to Google Drive or OneDrive, share it with “anyone with the
                  link”, and paste the link here. Only the ActivKlass team opens it.
                </p>
              </Field>
            </>
          )}

          {step === 5 && kind === 'institution' && (
            <>
              {/* The School Year is chosen once, on step 3 (2026-12-05, owner:
                  step 5 used to ask for it again, in a box nothing saved). */}
              <div className="grid gap-3.5 sm:grid-cols-2">
                <SeatNumberInput
                  id="reg-teacher-seats"
                  label="Teachers"
                  value={form.teacherSeats}
                  onChange={setSeat('teacherSeats')}
                  onBlur={teacherBounds ? clampSeat('teacherSeats', teacherBounds.min, teacherBounds.max) : undefined}
                  min={teacherBounds?.min ?? emptySeatBounds.min}
                  max={teacherBounds?.max ?? emptySeatBounds.max}
                  step={teacherBounds?.step ?? emptySeatBounds.step}
                  disabled={!teacherBounds}
                />
                <SeatNumberInput
                  id="reg-students-per-teacher"
                  label="Students Per Teacher"
                  value={form.studentsPerTeacher}
                  onChange={setSeat('studentsPerTeacher')}
                  onBlur={perTeacherBounds ? clampSeat('studentsPerTeacher', perTeacherBounds.min, perTeacherBounds.max) : undefined}
                  min={perTeacherBounds?.min ?? emptySeatBounds.min}
                  max={perTeacherBounds?.max ?? emptySeatBounds.max}
                  step={perTeacherBounds?.step ?? emptySeatBounds.step}
                  disabled={!perTeacherBounds}
                />
              </div>
              <div style={{ background: 'rgba(14,42,92,0.05)', border: '1px solid rgba(14,42,92,0.12)', borderRadius: 11, padding: '14px 16px' }}>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Your Subscription</div>
                    <div style={{ fontSize: 17, fontWeight: 700, color: navy, marginTop: 2 }}>
                      {Number(form.teacherSeats).toLocaleString()} teachers · {totalStudents.toLocaleString()} students
                    </div>
                    <div style={{ fontSize: 12.5, color: muted, marginTop: 2 }}>
                      {Number(form.teacherSeats).toLocaleString()} × {Number(form.studentsPerTeacher).toLocaleString()} students each.
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Backend quote</div>
                    <RegistrationQuote
                      quoteState={registrationQuoteQuery}
                      policyState={registrationPolicyQuery}
                      expectedVersion={registrationPolicy?.policy_version}
                    />
                  </div>
                </div>
                <TrialLine institution />
                <div style={{ fontSize: 12, color: '#9AA6BD', marginTop: 10, lineHeight: 1.45 }}>
                  Teacher seats carry the AI generation and records; student seats are records only.
                  These numbers are an estimate and capacity can change later.
                  Next you choose Full Payment or 50% Down Payment. Nothing is charged until your
                  school is approved, and you can still change the seats and the payment option
                  before you pay.
                </div>
                {optionBLive ? null : <OptionBDemoQuote subscriptionType="institution" teacherSeats={Number(form.teacherSeats)} studentsPerTeacher={Number(form.studentsPerTeacher)} />}
              </div>
              <AuthNotice>
                <strong>Schools are onboarded by the ActivKlass team.</strong> We will contact you
                at {form.email.trim() || 'your email'} to set up {details().school_name || 'your school'} on
                these seats and make your account its admin; you then issue every teacher and
                student login.
              </AuthNotice>
            </>
          )}

          {step === lastStep && (
            <LegalConsentChecks
              agreed={agreed}
              onChange={(key, value) => setAgreed((a) => ({ ...a, [key]: value }))}
            />
          )}

          {/* Button, sign-in line and progress bar are pinned to the bottom of
              the column (mt-auto), so they sit in the same place on every
              step however tall that step's fields are. */}
          <div className="mt-auto flex flex-col gap-4">
            <SubmitButton
              type="submit"
              disabled={submitting || (step === lastStep && !consented) || (step === lastStep && !registrationQuoteReady)}
              aria-busy={submitting || (step === lastStep && registrationQuoteQuery.isFetching)}
              style={{ marginTop: 0 }}
            >
              {step < lastStep
                ? 'Next'
                : submitting
                  ? (kind === 'institution' ? 'Sending…' : completing ? 'Finishing…' : 'Creating account…')
                  : kind === 'institution'
                    ? 'Choose Payment Option'
                    : completing
                      ? 'Complete profile'
                      : 'Start Free Trial'}
            </SubmitButton>

          {completing ? (
            <div style={{ textAlign: 'center', marginTop: 4, fontSize: 14, color: muted }}>
              Wrong account? <SignOutButton onClick={signOutHere} />
            </div>
          ) : (
            <div className="flex flex-col gap-2" style={{ textAlign: 'center', marginTop: 4 }}>
              <div style={{ fontSize: 14, color: muted }}>
                Already have an account?{' '}
                <Link to="/login" className="transition hover:opacity-70" style={{ fontWeight: 700, color: navy }}>
                  Sign in
                </Link>
              </div>
            </div>
          )}
          </div>
        </form>
      )}
      {kind === 'institution' && (
        <RegistrationPaymentModal
          open={choosingPayment && !sent}
          quote={registrationQuoteQuery.data?.quote}
          value={paymentOption}
          onChange={setPaymentOption}
          busy={submitting}
          onBack={() => setChoosingPayment(false)}
          onConfirm={confirmRegistration}
        />
      )}
    </AuthLayout>
  )
}

// Whether the session already on this browser belongs to someone other than
// the person filling the form. A registration that finds a signed-in account
// is meant to RESUME it — a run that died between creating the login and
// writing the profile — and that is only ever the same email. A different
// email is a different person: the tester registered "asdasdasd" on a browser
// still signed in as Marites and was handed her dashboard, her name and her
// school with no error (T-56). Exported so the decision is testable without
// walking six steps; `''` means go ahead.
export function signedInAsSomeoneElse(sessionEmail, formEmail) {
  const session = String(sessionEmail ?? '').trim().toLowerCase()
  const typed = String(formEmail ?? '').trim().toLowerCase()
  if (!session || session === typed) return ''
  return `You’re signed in as ${session}. Sign out to create a different account.`
}

// A link-shaped Sign out that sits inside a sentence. Signing out leaves the
// page and the form where they are; only the session goes.
function SignOutButton({ onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="transition hover:opacity-70"
      style={{ fontWeight: 700, color: navy, background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: 'inherit', textDecoration: 'underline' }}
    >
      Sign Out
    </button>
  )
}

function Field({ id, label, hint, children }) {
  return (
    <div>
      <label htmlFor={id} style={authLabelStyle}>
        {label}
        {hint && <span style={{ fontWeight: 400, color: '#9AA6BD' }}> ({hint})</span>}
      </label>
      {children}
    </div>
  )
}

function RegistrationQuote({ quoteState, policyState, expectedVersion }) {
  if (policyState.isLoading) {
    return <div role="status" style={{ fontSize: 13, color: muted }}>Loading server pricing policy…</div>
  }
  if (policyState.isError) {
    return (
      <div role="alert" style={{ fontSize: 13, color: '#B91C1C' }}>
        Server pricing policy unavailable. Your entries are saved in this form.
        <button type="button" onClick={() => policyState.refetch()} disabled={policyState.isFetching} style={{ display: 'block', marginTop: 5 }}>
          {policyState.isFetching ? 'Retrying…' : 'Retry policy'}
        </button>
      </div>
    )
  }
  if (quoteState.isLoading || quoteState.isFetching) {
    return <div role="status" style={{ fontSize: 13, color: muted }}>Loading server quote…</div>
  }
  if (quoteState.isError || !quoteState.data) {
    return (
      <div role="alert" style={{ fontSize: 13, color: '#B91C1C' }}>
        Quote unavailable. Your entries are saved in this form.
        <button type="button" onClick={() => quoteState.refetch()} disabled={quoteState.isFetching} style={{ display: 'block', marginTop: 5 }}>
          {quoteState.isFetching ? 'Retrying…' : 'Retry quote'}
        </button>
      </div>
    )
  }
  const result = quoteState.data
  if (result.policy_version !== expectedVersion || result.quote?.pricing_version !== expectedVersion) {
    return <div role="alert" style={{ fontSize: 13, color: '#B91C1C' }}>Quote unavailable because the policy version changed. Reload the quote.</div>
  }
  if (!result.eligible) {
    return <div role="alert" style={{ fontSize: 13, color: '#B91C1C' }}>{result.ineligibility_reasons?.[0] || 'Seat counts are outside the active policy.'}</div>
  }
  const amount = result.quote?.total_contract_php
  if (!Number.isFinite(amount)) {
    return <div role="status" style={{ fontSize: 13, color: muted }}>Price unavailable in this quote.</div>
  }
  return (
    <div>
      <div style={{ fontSize: 22, fontWeight: 700, color: navy, marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>
        ₱{amount.toLocaleString('en-PH')}
      </div>
      <div style={{ fontSize: 12.5, color: muted, marginTop: 2 }}>
        {result.quote.term_days} days · policy {result.policy_version}
      </div>
      {result.quote.line_items?.map((item) => (
        <div key={item.key} style={{ fontSize: 11.5, color: muted, marginTop: 2 }}>
          {item.quantity.toLocaleString('en-PH')} × ₱{item.unit_price_php.toLocaleString('en-PH')} · ₱{item.subtotal_php.toLocaleString('en-PH')}
        </div>
      ))}
    </div>
  )
}

// "First 30 days free — then ₱X" sits under both estimates.
function TrialLine({ institution = false }) {
  return (
    <div
      className="flex items-center gap-2"
      style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid rgba(14,42,92,0.08)', fontSize: 13, fontWeight: 700, color: '#1F8A5B' }}
    >
      <Check className="h-4 w-4" />
      {institution
        ? 'Institution requests are reviewed first. No institution trial starts at registration.'
        : <>First {TRIAL_DAYS} days free — nothing to pay today.</>}
    </div>
  )
}

// T-129 (andecobs-170): a number input, not a slider -- same floor and cap
// (`min`/`max`), enforced on blur by the caller's `onBlur` (see `clampSeat`)
// rather than here, so this stays a plain controlled input.
// The step-back control: a plain "‹ Back" at the top left of the form, away
// from the main button so the two are never read as a pair.
function BackLink({ onClick }) {
  return (
    <div>
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center gap-1 transition hover:opacity-70"
        style={{ fontSize: 14, fontWeight: 700, color: navy, background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit' }}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M10 3 5 8l5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Back
      </button>
    </div>
  )
}

function SeatNumberInput({ id, label, value, onChange, onBlur, min, max, step }) {
  return (
    <div>
      <label htmlFor={id} style={{ ...authLabelStyle, marginBottom: 8 }}>{label}</label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={onChange}
        onBlur={onBlur}
        // A number box takes "." and "e" by default; seats are whole numbers.
        onKeyDown={(e) => { if (['.', ',', 'e', 'E', '+', '-'].includes(e.key)) e.preventDefault() }}
        style={{ ...authInputStyle, fontSize: 20, fontWeight: 700, color: navy, fontVariantNumeric: 'tabular-nums' }}
      />
      <div className="flex justify-between" style={{ fontSize: 12, color: '#9AA6BD', marginTop: 6 }}>
        <span>{min.toLocaleString()} minimum</span>
        <span>{max.toLocaleString()} maximum</span>
      </div>
    </div>
  )
}

// Exported so the clamp (T-118, "Step 6 of 3") is testable directly: the
// mismatch it guards against comes from an async auth-state race no static
// render reaches.
export function Progress({ steps, current }) {
  // `current` can outrun `steps` when the completing walk's auth state flips
  // mid-submit (T-118): the local step counter keeps the full flow's
  // position while the AuthContext switch to "not_registered" shrinks the
  // array this renders against, moments apart. Clamp so the count shown is
  // never past its own total, on either walk.
  const shown = Math.min(current, steps.length)
  return (
    <div aria-label={`Step ${shown} of ${steps.length}`} style={{ marginBottom: 8 }}>
      <div className="flex items-center justify-between" style={{ fontSize: 12, color: muted, marginBottom: 8 }}>
        <span style={{ fontWeight: 700, color: navy }}>{steps[shown - 1]}</span>
        <span>Step {shown} of {steps.length}</span>
      </div>
      <div className="flex items-center gap-1.5">
        {steps.map((label, i) => (
          <span
            key={label}
            style={{ flex: 1, height: 5, borderRadius: 3, background: i < shown ? gold : 'rgba(14,42,92,0.1)', transition: 'background 0.25s' }}
          />
        ))}
      </div>
    </div>
  )
}

function ChoiceCard({ selected, onClick, icon: Icon, tint, tintText, heading, body }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className="transition hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E6FB0] focus-visible:ring-offset-2"
      style={{
        ...authInputStyle,
        textAlign: 'left',
        cursor: 'pointer',
        padding: '16px 18px',
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 16,
        background: selected ? `${tint}14` : '#FFFFFF',
        borderColor: selected ? tint : 'rgba(14,42,92,0.14)',
        boxShadow: selected ? `0 0 0 3px ${tint}33` : 'none',
      }}
    >
      <span
        aria-hidden="true"
        style={{ display: 'inline-grid', placeItems: 'center', flexShrink: 0, width: 56, height: 56, borderRadius: 16, background: `${tint}22`, color: tintText }}
      >
        <Icon className="h-7 w-7" />
      </span>
      <span style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <span style={{ fontSize: 17, fontWeight: 700, color: navy, lineHeight: 1.3 }}>{heading}</span>
        <span style={{ fontSize: 13, color: muted, lineHeight: 1.4 }}>{body}</span>
      </span>
    </button>
  )
}

// T-114: where the Parent card on step 1 lands. Nothing here ever touches
// Firebase or writes a profile -- a parent's account is made in the mobile
// app, with the link code from their child's Profile, never on the web. The
// QR is generated client-side from MOBILE_APP_RELEASE_URL (qrcode package,
// no network call) and the same URL is printed as plain text underneath --
// a tester mirroring this screen through scrcpy is looking at the phone
// that would be scanning it, so it cannot scan itself.
function ParentAppQr({ onBack }) {
  const [svg, setSvg] = useState(null)

  useEffect(() => {
    let cancelled = false
    QRCode.toString(MOBILE_APP_RELEASE_URL, { type: 'svg', margin: 1, width: 220, color: { dark: navy, light: '#FFFFFF' } })
      .then((markup) => { if (!cancelled) setSvg(markup) })
      .catch(() => {}) // the plain-text link below still works if this fails
    return () => { cancelled = true }
  }, [])

  return (
    <div className="flex flex-col items-center gap-5" style={{ textAlign: 'center' }}>
      <div style={{ alignSelf: 'flex-start' }}><BackLink onClick={onBack} /></div>
      <AuthNotice>
        Your account is made in the app, not here. Scan the code below, install
        ActivKlass, and sign up there with the link code from your child’s Profile.
      </AuthNotice>
      <div
        role="img"
        aria-label="QR code linking to the ActivKlass mobile app on GitHub Releases"
        style={{ width: 220, height: 220, display: 'grid', placeItems: 'center' }}
      >
        {svg
          ? <span dangerouslySetInnerHTML={{ __html: svg }} />
          : <span style={{ color: muted, fontSize: 13 }}>Loading…</span>}
      </div>
      <p style={{ fontSize: 13, color: muted, lineHeight: 1.5, maxWidth: 320, margin: 0 }}>
        Can’t scan it? Open this address on your phone instead:
        <br />
        <a
          href={MOBILE_APP_RELEASE_URL}
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: navy, fontWeight: 700, wordBreak: 'break-all' }}
        >
          {MOBILE_APP_RELEASE_URL}
        </a>
      </p>
      <div style={{ textAlign: 'center', fontSize: 14, color: muted }}>
        Already have an account?{' '}
        <Link to="/login" className="transition hover:opacity-70" style={{ fontWeight: 700, color: navy }}>
          Sign in
        </Link>
      </div>
    </div>
  )
}

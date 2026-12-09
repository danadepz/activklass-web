import { useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { arrayRemove, arrayUnion, doc, getDoc, updateDoc } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { api } from '@/lib/api'
import { setAccountDisabled } from '@/lib/admin'
import { downloadCsv, stampedName } from '@/lib/csv'
import { downloadXlsx, readXlsxRows } from '@/lib/xlsx'
import { ROSTER_TEMPLATE_COLUMNS, entryLabel, findAccountByIds, parseRosterRows, rosterFileKind } from '@/lib/rosterUpload'
import { listMyGuardians, listRemovedGuardiansForStudent, revokeGuardianLink, staffAllowGuardianReconnect } from '@/lib/guardianCodes'
import { emailError, nameError, yearLevelError, birthdateError, lrnError, BIRTHDATE_HINT, GRADE_LEVELS, YEAR_LEVELS } from '@/lib/validation'
import { classEducationLevel } from '@/lib/classForm'
import { ENROLLMENT_STATUS_LABELS, REMARKS_OPTIONS, STATUS_LABELS, ageFromBirthdate, fetchUsersByIds, findStudentByEmail, findStudentsByNumber, isDroppedFromClass, teacherAccountMessage, parseCsv, addToRoster, middleNamesToWrite } from '@/lib/roster'
import { useAuth } from '@/context/useAuth'
import { accountKind } from '@/lib/subscription'
import { announceLogins as announceBulkLogins, levelOfClass, provisionInto, rowProblem } from '@/routes/teacher/StudentAccounts'
import { issuedLoginId, isIssuedLoginId } from '@/lib/logins'
import { Users, Check, Clock, Layers, FileText, X } from '@/components/icons'
import { MetricCard } from '@/components/ui/Card'
import { navy, navyDeep, ink, gold, goldDeep, muted, faint, green, blueText, red, line, serif, mono, sansFamily as sans } from '@/theme'
import { toast } from '@/components/ui/toast'
import { confirmDialog } from '@/components/ui/dialogs'
import { SkeletonTable } from '@/components/ui/Skeleton'
import { useDialogBehavior } from '@/components/ui/useDialogBehavior'

/* users/{uid}.status carries TWO meanings in this codebase, which is worth
   knowing before changing anything here. The backend treats it as account state
   -- middleware/auth.py rejects a request when it is not 'active', and the seat
   counters only count 'active' users. This roster also renders it through
   STATUS_LABELS as academic progress. Nothing ever writes the academic values,
   so in practice the column has always read "Active"; the account meaning is
   the real one, and the disable action below writes it. 'inactive' and
   'pending' are listed so a disabled account renders as itself instead of
   `undefined`. */
const STATUS_STYLE = {
  inactive: 'bg-slate-100 text-slate-500',
  pending: 'bg-amber-50 text-amber-700',
  active: 'bg-green-50 text-green-700',
  needs_remediation: 'bg-amber-50 text-amber-700',
  mastered: 'bg-indigo-50 text-indigo-700',
}

/* Account-state labels, kept here rather than added to STATUS_LABELS in
   lib/roster.js — that file is the logic lane's, and its map is the academic
   one. See the note above STATUS_STYLE about the overloaded field. */
const ACCOUNT_STATUS_LABELS = {
  active: 'Active',
  inactive: 'Disabled',
  pending: 'Pending',
}

const inputCls =
  'rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#0E2A5C]/40'

/**
 * Coerce a stored enrollment status to one the form can actually show.
 *
 * The seed writes `enrollment_status: 'enrolled'` on demo students, and other
 * values have reached the field over time. The select only offers AC and IN,
 * so an unknown value leaves it displaying "Active (AC)" while state still
 * holds the old string -- and saving writes that string straight back through
 * provisioning, which uppercases it. That is how a roster row ended up reading
 * a bare "ENROLLED": no style, no label, and invisible to the AC filter the
 * teacher uses to count their class.
 */
function normalizeEnrollmentStatus(value) {
  const upper = String(value ?? '').trim().toUpperCase()
  return upper in ENROLLMENT_STATUS_LABELS ? upper : 'AC'
}

const EMPTY_STUDENT_FIELDS = {
  student_number: '',
  middle_name: '',
  course: '',
  year_level: '',
  remarks: '',
  enrollment_status: 'AC',
  lrn: '',
  birthdate: '',
}

/* Optional roster fields still have to hold sensible values when filled in.
   Returns the first problem, or '' -- pilot feedback: a middle name of "123"
   and a year level of anything at all were both accepted. */
function rosterFieldsError(fields) {
  return (
    nameError(fields.middle_name, { label: 'Middle name', required: false }) ||
    yearLevelError(fields.year_level, { required: false })
  )
}

/* T-123: a student is identified by an ID Number OR an LRN on this form,
   never both at once -- `identifierType` ('id' | 'lrn') says which, and this
   is the one place that decides which stored field a typed value lands in.
   `student_number` and `lrn` stay two separate fields in storage either way
   (a student added by bulk upload may already hold both); the toggle only
   changes which one THIS form reads from and writes to. */
export function identifierKey(identifierType) {
  return identifierType === 'lrn' ? 'lrn' : 'student_number'
}

/* Which identifier a form already has enough of to default its toggle to --
   used after a lookup fills in an existing account's fields, so a student
   recorded with only an LRN does not appear to have no identifier at all. */
function identifierTypeFor(fields) {
  return !fields.student_number && fields.lrn ? 'lrn' : 'id'
}

function identifierError(fields, identifierType) {
  const key = identifierKey(identifierType)
  if (fields[key]?.trim()) return ''
  return key === 'lrn' ? 'LRN is required.' : 'ID Number is required.'
}

/* Creating a NEW student: the identifier rule above, plus the LRN that will be
   sent must be exactly 12 digits -- whichever toggle is showing, since the
   payload carries `lrn` either way. The provision endpoint refuses anything
   else (roster_utils.py); checking here puts the reason beside the form
   instead of after the round trip. Create only: the find path re-enrols
   existing students, whose stored LRN predates this rule and is left alone. */
export function createIdentifierError(fields, identifierType) {
  return identifierError(fields, identifierType) || lrnError(fields.lrn, { required: false })
}

/* T-197 (maykel_64440-302): Add Student -> Individual used to write every
   field of the found student's form back to users/{id} unconditionally --
   rosterPatch(findFields) -- even though the form pre-filled those fields
   from the account itself. An untouched form wrote the same values back and
   changed nothing; one stray keystroke, or the year_level fallback that used
   to live in the lookup handler, silently rewrote a SHARED record (the
   student may be in several teachers' classes) from inside this one.

   Enrolling an existing student should only ever ADD what the account is
   genuinely missing and this class needs -- an identifier or a birthdate --
   never overwrite a value the account already has. Returns null when there
   is nothing new to add, so the caller can skip the write entirely. */
export function addStudentPatch(original, fields, identifierType) {
  const patch = {}
  const idKey = identifierKey(identifierType)
  if (!original[idKey]?.trim() && fields[idKey]?.trim()) {
    patch[idKey] = fields[idKey].trim()
  }
  if (!original.birthdate && fields.birthdate) {
    patch.birthdate = fields.birthdate
    patch.age = ageFromBirthdate(fields.birthdate)
  }
  return Object.keys(patch).length ? patch : null
}

/* T-121 (triplecookiemonster-152): `login_id ?? email` surfaces the synthetic
   ...@activklass.internal address whenever a student has no login_id --
   invented only so Firebase Auth can key a login-ID account, and it
   receives no mail. A teacher reading it here would reasonably expect
   contact details. Show their ID number instead, or nothing. */
export function displayIdentifier(acct) {
  return acct.student_number || acct.lrn || ''
}

/* T-22: Year and Program used to be typed by hand on every roster form.
   Year is a closed list of seventeen values (yearLevelError above), so it is
   now a <select> showing only the half this class belongs to, pre-set to the
   class's own level. Program stays free text -- "BSIT / JHS / Grade School"
   is open-ended -- but offers, through a native <datalist>, every program
   already on this roster plus a starter list of common ones; a new value a
   teacher types is on the roster from then on, so it is in the list from
   then on. Nothing is persisted beyond the student document itself. */
const COMMON_PROGRAMS = {
  College: [
    'BSIT', 'BSCS', 'BSIS', 'BSCpE', 'BSCE', 'BSEE', 'BSME', 'BSECE', 'BSA', 'BSBA',
    'BSAIS', 'BSHM', 'BSTM', 'BSN', 'BSEd', 'BEEd', 'BSCrim', 'BSPsych', 'BSBio', 'AB PolSci',
    'AB Comm', 'AB English', 'BSSW', 'BSMT', 'BSPT', 'BSPharm', 'BSArch', 'BSMarE',
  ],
  'High School': ['STEM', 'ABM', 'HUMSS', 'GAS', 'TVL', 'Arts and Design', 'Sports', 'JHS', 'Grade School'],
}

function yearOptionsFor(clazz) {
  return classEducationLevel(clazz) === 'College' ? YEAR_LEVELS : GRADE_LEVELS
}

/* The class form accepts "3rd" and "grade 7" too, so a stored level may not
   spell an option exactly. Return the option it means, else the value as is
   (an off-list value is kept and shown rather than silently dropped). */
function matchYearLevel(value, options) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  const key = text.toLowerCase().replace(/\s+/g, ' ').replace(/^grade(?=\d)/, 'grade ')
  return options.find((o) => o.toLowerCase() === key || o.toLowerCase() === `${key} year`) ?? text
}

/* This roster's own programs first (alphabetical), then the common ones it
   does not already use. Case-insensitive so "bsit" and "BSIT" are one entry. */
function programSuggestions(students, clazz) {
  const seen = new Set()
  const add = (list, v) => {
    const text = String(v ?? '').trim()
    if (!text || seen.has(text.toLowerCase())) return
    seen.add(text.toLowerCase())
    list.push(text)
  }
  const own = []
  students.forEach((st) => add(own, st.course))
  own.sort((a, b) => a.localeCompare(b))
  const common = []
  ;(COMMON_PROGRAMS[classEducationLevel(clazz)] ?? []).forEach((v) => add(common, v))
  return [...own, ...common]
}

function ProgramYearFields({ fields, set, clazz, programs = [], disabled = false }) {
  const options = yearOptionsFor(clazz)
  const year = fields.year_level ?? ''
  const offList = year && !options.includes(year) ? year : null
  return (
    <div className="grid grid-cols-2 gap-3">
      <div>
        <label style={labelStyle}>Program <span style={optHint}>(Optional)</span></label>
        <input className="ak-input" list="ak-programs" autoComplete="off" placeholder="e.g. BSIT / JHS / Grade School" value={fields.course} onChange={set('course')} style={fieldStyle} disabled={disabled} />
        <datalist id="ak-programs">
          {programs.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </div>
      <div>
        <label style={labelStyle}>Year <span style={optHint}>(Optional)</span></label>
        <select className="ak-input" value={year} onChange={set('year_level')} style={{ ...fieldStyle, cursor: 'pointer' }} disabled={disabled}>
          <option value="">—</option>
          {offList && <option value={offList}>{offList}</option>}
          {options.map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </select>
      </div>
    </div>
  )
}

/* Build a Firestore patch of roster fields from the modal form state.
   Optional fields are nulled when blank so they can be cleared. */
function rosterPatch(fields) {
  const patch = {
    student_number: fields.student_number.trim() || null,
    middle_name: fields.middle_name.trim() || null,
    course: fields.course.trim() || null,
    year_level: fields.year_level.trim() || null,
    remarks: fields.remarks || null,
    enrollment_status: fields.enrollment_status || 'AC',
    lrn: fields.lrn.trim() || null,
  }
  if (fields.birthdate) {
    patch.birthdate = fields.birthdate
    patch.age = ageFromBirthdate(fields.birthdate)
  }
  return patch
}

/* A birthdate cannot be in the future. `max` both blocks a later date and makes
   the picker open on the current month instead of wherever it last landed --
   testers reported it opening on advanced dates. Computed once at module load;
   a session left open across midnight is not worth a re-render for. */
const TODAY_ISO = new Date().toISOString().slice(0, 10)

/* Roster field inputs for the Edit Student modal (ID Number, Middle Name,
   Course, Year, LRN, birthdate, Remarks). Last/first name come from the
   account. Enrollment status is kept in `fields` but no longer shown. */
/**
 * Show a failure in the banner.
 *
 * Toasted too, until T-120 (triplecookiemonster-151): a teacher pressed Add,
 * got told why in the banner above the fields, and read the identical
 * sentence again a second later in a toast -- redundant, and Kristine's
 * instinct to keep only the inline one ("mas better tong isa na within the
 * field lang") is the owner's call, not this file's.
 *
 * The toast existed for a real reason and removing it brings that reason
 * back rather than resolving it: this file has the most fail() sites in the
 * codebase and three scroll containers, each banner renders at the top of
 * its modal while the button that triggers it sits below the fields, and on
 * a short viewport a teacher who scrolled down to press Add could see the
 * button return to its idle label without ever seeing why (two 2026-08
 * walkthrough reports -- "cannot add a student manually", "can find a
 * registered student but cannot add them" -- were exactly this). Noted here
 * rather than quietly re-solved with a bigger change nobody asked for; if
 * that gap reopens in practice, it is a new card, not a reason to keep
 * reporting every refusal twice in the meantime.
 *
 * null clears the banner without anything to show: that is a reset, not a
 * failure.
 */
export function failWith(setError) {
  return (message) => {
    setError(message)
  }
}

/**
 * What provisioning actually did, said out loud.
 *
 * The endpoint answers with created / skipped / failed and a 200 even when
 * every row failed, because a partial import is the normal outcome of a real
 * roster. Callers used to read `failed` only in the single-student flows and
 * not at all in the CSV one, so an upload where nothing was imported closed
 * the modal looking like success -- which is what "bulk upload not
 * functioning" was: rows quietly not arriving, with no error anywhere.
 */
function provisionOutcome(res) {
  return {
    created: res?.created ?? [],
    skipped: res?.skipped ?? [],
    failed: res?.failed ?? [],
  }
}

/**
 * Shown under a button while an account is being made.
 *
 * Creating a sign-in account is several round trips to the identity service and
 * takes closer to ten seconds than one. A disabled button reading "Creating…"
 * for that long is indistinguishable from a dead one, which is part of how a
 * working flow got reported as "can't add student" -- measured at 10s in the
 * browser, twice. Saying it takes a moment costs nothing, and stops the second
 * click that starts the whole thing again.
 */
function SlowHint({ show, children = 'Setting up their account — this takes a few seconds.' }) {
  return show ? <p className="text-xs text-slate-400 text-center pt-1">{children}</p> : null
}

/** The first reason, plus how many more there were. */
function firstReason(rows) {
  if (!rows.length) return ''
  const more = rows.length - 1
  return `${rows[0].reason ?? 'no reason given'}${more > 0 ? ` (and ${more} more row${more === 1 ? '' : 's'})` : ''}`
}

/**
 * Announce the accounts that were just minted.
 *
 * Every new account starts on the school's standard temporary password
 * (T-267 revision, backend services/initial_password.py). The server names it
 * per row, so the value never sits in this bundle (audit F-03); nothing is
 * emailed, the toast stays until dismissed, and a roster-sized import gets
 * the list as a CSV rather than a wall of text in a toast.
 */
function announceLogins(created) {
  const logins = created.filter((c) => c.login_created && c.initial_password)
  if (!logins.length) return
  if (logins.length === 1) {
    const one = logins[0]
    const who = `${one.first_name ?? ''} ${one.last_name ?? ''}`.trim() || one.email
    toast.success(
      `Account created for ${who}. They sign in with ${one.email} and the password ` +
        `${one.initial_password}. Nothing is emailed, so pass it on — and tell them to change it.`,
      { duration: 0 },
    )
    return
  }
  toast.success(
    `${logins.length} sign-in accounts created on the standard temporary password. ` +
      'Nothing is emailed — download the list and hand each student their login. They must choose their own password the first time they sign in.',
    {
      duration: 0,
      action: {
        label: 'Download logins',
        onClick: () =>
          downloadCsv(stampedName('new-student-logins'), [
            ['email', 'first_name', 'last_name', 'student_number', 'temporary_password'],
            ...logins.map((l) => [l.email, l.first_name, l.last_name, l.student_number, l.initial_password]),
          ]),
      },
    },
  )
}

function StudentFields({ fields, setFields, clazz, programs, disabled = false }) {
  const set = (key) => (e) => setFields((f) => ({ ...f, [key]: e.target.value }))
  return (
    <div className="flex flex-col gap-3.5">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label style={labelStyle}>ID Number</label>
          <input className="ak-input" placeholder="Student ID" value={fields.student_number} onChange={set('student_number')} style={fieldStyle} disabled={disabled} />
        </div>
        <div>
          <label style={labelStyle}>Middle Name <span style={optHint}>(Optional)</span></label>
          <input className="ak-input" value={fields.middle_name} onChange={set('middle_name')} style={fieldStyle} disabled={disabled} />
        </div>
      </div>
      <ProgramYearFields fields={fields} set={set} clazz={clazz} programs={programs} disabled={disabled} />
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label style={labelStyle}>LRN <span style={optHint}>(Basic Ed, Optional)</span></label>
          <input className="ak-input" placeholder="12-digit LRN" value={fields.lrn} onChange={set('lrn')} style={fieldStyle} disabled={disabled} />
        </div>
        <div>
          <label style={labelStyle}>Birthdate</label>
          <input className="ak-input" type="date" max={TODAY_ISO} value={fields.birthdate} onChange={set('birthdate')} style={{ ...fieldStyle, cursor: 'pointer' }} disabled={disabled} />
          <BirthdateHint missing={!fields.birthdate} />
        </div>
      </div>
      {/* Enrollment Status was removed from this form (owner request,
          2026-11-15). Remarks lost its row partner, so it takes the full
          width as the form's last field instead of sitting beside a gap.
          `fields.enrollment_status` is still loaded from the student and
          written back unchanged by rosterPatch, so the roster's Enrollment
          column and its AC count keep their data. */}
      <div>
        <label style={labelStyle}>Remarks <span style={optHint}>(Optional)</span></label>
        <select className="ak-input" value={fields.remarks} onChange={set('remarks')} style={{ ...fieldStyle, cursor: 'pointer' }} disabled={disabled}>
          <option value="">—</option>
          {REMARKS_OPTIONS.map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>
      </div>
    </div>
  )
}

/* Under every Birthdate field a teacher fills in (T-50). Creation requires
   the date; on an edit of a record made before that rule the field can still
   be empty, and then the line says so in amber rather than reading as
   optional -- this modal is where the student's own profile sends them
   ("Ask your teacher to add it to your record"). */
function BirthdateHint({ missing = false }) {
  return (
    <p className="mt-1 text-xs" style={{ color: missing ? goldDeep : faint }}>
      {missing ? 'Not on file. ' : ''}{BIRTHDATE_HINT}
    </p>
  )
}

/**
 * Pick the account a roster ID refers to.
 *
 * findStudentsByNumber returns every match because a student number is only
 * unique within a school. The teacher's own school wins; a tie that survives
 * that filter is a real ambiguity for the admin to resolve, not something to
 * guess at — enrolling the wrong school's student puts this class on a
 * stranger's dashboard.
 */
function pickMatch(matches, schoolId) {
  if (matches.length <= 1) return { match: matches[0] ?? null, ambiguous: false }
  const scoped = schoolId ? matches.filter((m) => m.school_id === schoolId) : []
  if (scoped.length === 1) return { match: scoped[0], ambiguous: false }
  return { match: null, ambiguous: true }
}

/**
 * Has this account been switched off?
 *
 * Deactivating a student leaves their users document in place — status
 * 'inactive', login disabled — so a lookup still finds them, which is right:
 * the teacher has to be able to see who it is. Enrolling one is not. That is
 * the failure the CSV path was built to avoid, arriving by the other door: a
 * name on the roster, in the gradebook and on the attendance sheet, for
 * someone who cannot sign in, sit a quiz or read a grade, with nothing on the
 * page saying so. The lookup endpoint returns `status` for exactly this.
 *
 * Tested against 'inactive', not `!== 'active'`: the same field also carries
 * the academic states in STATUS_LABELS ('needs_remediation', 'mastered'), and
 * those students are very much enrollable.
 */
function isDeactivated(account) {
  return account?.status === 'inactive'
}

/* The shape of the digits a teacher reads off an issued login: `slcsflu-231525`
   is `<school prefix>-<last 6 digits of the ID number>` (lib/logins.js), and
   four to eight bare digits is the range those tails and the full numbers fall
   in. Anything else -- an email, a login with its prefix, letters -- is not
   this mistake. */
const BARE_ID_DIGITS = /^\d{4,8}$/

/**
 * What to say when an ID search finds nobody.
 *
 * This box searches for one number, exactly, and the app shows a teacher two
 * different numbers for the same student: the full ID printed under their name
 * on the Students list (`24231525`), and the six digits their login is built
 * from (`slcsflu-231525`) -- which is the half anyone actually reads and types.
 * Typing those six answered "No student account matches that ID" and pointed at
 * Create New Manually, which is false and is how a class ends up with a second
 * copy of a student who already has an account (T-44). So a bare run of digits
 * is told the search was exact, which number the box wants, and where to read
 * it. Every other shape of input keeps the message it had.
 *
 * Both messages still end on who may create an account: a teacher a school
 * issued has an admin whose job that is, a solo subscriber has nobody above
 * them and does it themselves.
 */
function noMatchMessage(needle, { schoolIssued, school, loginExample }) {
  if (!BARE_ID_DIGITS.test(needle)) {
    return schoolIssued
      ? `No student account matches that ID. Ask your school admin${adminSuffix(school)} to create the account, then add the student here.`
      // T-121 (triplecookiemonster-155): Kristine's wording, verbatim -- the
      // tab name is "Create New" now (T-119 dropped "Manually" once
      // "Individual" already said that), so the quote follows the rename.
      : 'No student account found for this ID. Try again or select "Create New."'
  }
  const fromLogin = loginExample ? `a login like ${loginExample}` : 'a login ID'
  const noAccountYet = schoolIssued
    ? `ask your school admin${adminSuffix(school)} to create the account`
    : 'use "Create New" to add them yourself'
  return (
    `No student matches ${needle} exactly. If that came from ${fromLogin}, it is only the tail of their ` +
    `ID number — search the full number instead, shown under their name on the Students list, or add ` +
    `them by email. If they have no account here yet, ${noAccountYet}.`
  )
}

/* T-119: the first choice inside Add Student, and inside the identifier
   field T-123 adds beneath it. Owner's wording, 2026-10-02 ("its bulk |
   individual, not manual") -- the admin Users tab (T-113) builds the same
   control from the same sketch; whoever lands second matches this one. */
function SegmentedControl({ options, value, onChange }) {
  return (
    <div style={{ display: 'flex', border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 10, overflow: 'hidden' }}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          style={{
            flex: 1,
            padding: '8px 14px',
            fontSize: 13,
            fontWeight: 700,
            fontFamily: sans,
            border: 'none',
            cursor: 'pointer',
            background: value === opt.value ? '#0E2A5C' : '#FFFFFF',
            color: value === opt.value ? '#FAFAF6' : '#3A4A6B',
          }}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}

/* Add a registered student by ID (or email), or create a new manual student record. */
function AddStudentModal({ classId, clazz, programs, enrolledIds, maxStudents, onClose, onDone, onBulkUpload }) {
  const { overlayProps, panelProps } = useDialogBehavior(onClose, { label: 'Add a student', closeOnBackdrop: false })
  const { profile, school } = useAuth()
  /* Who may create an account, not who may enrol one. A teacher issued by a
     school has an admin whose job this is, so they get the lookup only; a
     solo subscriber has nobody above them and keeps both. accountKind reads
     the profile alone -- useMySubscription().isSolo resolves through Flask,
     and a stopped Flask would take the tab away from the solo teacher who is
     the only person entitled to it. Client-side shaping: the provision
     endpoint still accepts any teacher who owns the class, so this is the UI
     telling one story, not a gate. */
  const schoolIssued = accountKind(profile) === 'school'
  const [entryMode, setEntryMode] = useState('individual') // 'bulk' | 'individual' -- T-119
  const [tab, setTab] = useState('find') // 'find' | 'create' -- 'create' is solo-only
  const [error, setError] = useState(null)
  const fail = failWith(setError)
  const [busy, setBusy] = useState(false)
  const isFull = maxStudents > 0 && enrolledIds.length >= maxStudents
  /* A student added to this class is, by default, in this class's year. */
  const defaultYear = matchYearLevel(clazz?.grade_level, yearOptionsFor(clazz))

  // --- Find existing ---
  const [idInput, setIdInput] = useState('')
  const [student, setStudent] = useState(null)
  const [findFields, setFindFields] = useState(EMPTY_STUDENT_FIELDS)
  const [findIdentifierType, setFindIdentifierType] = useState('id') // 'id' | 'lrn' -- T-123

  async function lookup(e) {
    e.preventDefault()
    setBusy(true)
    fail(null)
    setStudent(null)
    try {
      // The ID is the key the class list actually carries; email still works
      // for self-registered students, recognized by the '@' no ID can contain.
      const needle = idInput.trim()
      let found = null
      let teacherMatch = false
      if (needle.includes('@')) {
        const res = await findStudentByEmail(needle)
        found = res.student
        teacherMatch = res.teacherMatch
      } else {
        const res = await findStudentsByNumber(needle)
        teacherMatch = res.teacherMatch
        const picked = pickMatch(res.students, profile?.school_id)
        if (picked.ambiguous) {
          fail('More than one student account carries that ID. Ask your school admin which account is your student, then add them by email.')
          setBusy(false)
          return
        }
        found = picked.match
      }
      /* Ahead of every other outcome, including a student that really was
         found. A tester typed her own teacher ID here and got a filled-in
         Grade 7 form back, because a different person's student number
         happens to be the same digits -- so the case to guard is the one
         where the search succeeded, not the one where it came up empty. */
      if (teacherMatch) {
        fail(teacherAccountMessage(needle))
      } else if (!found) {
        /* The example login is built from the teacher's own prefix so it is the
           one they recognise; issuedLoginId returns '' under six digits, and a
           prefix that could never have been issued is dropped rather than shown. */
        const preview = issuedLoginId(String(school?.login_prefix || profile?.teaching_school_id || '').toLowerCase(), needle)
        fail(noMatchMessage(needle, { schoolIssued, school, loginExample: isIssuedLoginId(preview) ? preview : '' }))
      } else if (enrolledIds.includes(found.id)) {
        fail('That student is already in this class.')
      } else if (isDeactivated(found)) {
        const who = `${found.first_name ?? ''} ${found.last_name ?? ''}`.trim()
        fail(
          `${who ? `${who}'s account` : 'That account'} has been deactivated, so they cannot sign in. ` +
            'Re-enable it first, then add them to this class.',
        )
      } else {
        setStudent(found)
        // T-197: no `|| defaultYear` fallback here any more. This panel only
        // displays the account's own year level now -- it never writes one
        // back -- so substituting this class's default would show a value
        // on screen that was never true of the student's record.
        const fields = {
          student_number: found.student_number ?? '',
          middle_name: found.middle_name ?? '',
          course: found.course ?? '',
          year_level: matchYearLevel(found.year_level, yearOptionsFor(clazz)),
          remarks: found.remarks ?? '',
          enrollment_status: normalizeEnrollmentStatus(found.enrollment_status),
          lrn: found.lrn ?? '',
          birthdate: found.birthdate ?? '',
        }
        setFindFields(fields)
        setFindIdentifierType(identifierTypeFor(fields))
      }
    } catch (err) {
      fail(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function enroll() {
    if (isFull) { fail(`This class is full (max ${maxStudents} students).`); return }
    const idProblem = identifierError(findFields, findIdentifierType)
    if (idProblem) { fail(idProblem); return }
    // Birthdate is required to enroll (T-50) -- but only when the account
    // genuinely lacks one. Every other roster field is locked read-only on
    // this panel now (T-197), so there is nothing left for rosterFieldsError
    // to usefully check: a pre-existing value in a field this form no longer
    // offers to edit is not something the teacher can fix here.
    const fieldProblem = birthdateError(findFields.birthdate)
    if (fieldProblem) { fail(fieldProblem); return }
    setBusy(true)
    fail(null)
    try {
      // The account already exists, so this is enrollment, not provisioning
      // (the provision endpoint used to mint a DUPLICATE account whenever the
      // email didn't match). Roster first, then the profile: the rules let a
      // teacher edit a student only once they handle them, and it is the
      // roster write that makes that true.
      await addToRoster(classId, [student.id])
      // T-197: only ever ADD what the account is missing -- never patch the
      // whole record back. No gap to fill means no write at all.
      const patch = addStudentPatch(student, findFields, findIdentifierType)
      if (patch) await updateDoc(doc(db, 'users', student.id), patch)
      onDone()
    } catch (err) {
      fail(err.message)
      setBusy(false)
    }
  }

  // --- Create new ---
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [createFields, setCreateFields] = useState({ ...EMPTY_STUDENT_FIELDS, year_level: defaultYear })
  const [createIdentifierType, setCreateIdentifierType] = useState('id') // 'id' | 'lrn' -- T-123

  async function createStudent(e) {
    e.preventDefault()
    const problem =
      nameError(firstName, { label: 'First name' }) ||
      nameError(lastName, { label: 'Last name' }) ||
      emailError(newEmail) ||
      rosterFieldsError(createFields)
    if (problem) { fail(problem); return }
    const idProblem = createIdentifierError(createFields, createIdentifierType)
    if (idProblem) { fail(idProblem); return }
    // The provision endpoint refuses the row without it (roster_utils.py);
    // checking here is so the teacher reads the reason beside the field.
    const birthdateProblem = birthdateError(createFields.birthdate)
    if (birthdateProblem) { fail(birthdateProblem); return }
    if (isFull) { fail(`This class is full (max ${maxStudents} students).`); return }
    setBusy(true)
    fail(null)
    try {
      // Client-side duplicate check before manual creation. A teacher's
      // address is a duplicate too -- provisioning would fail on the taken
      // Auth email with nothing saying whose it is.
      const existing = await findStudentByEmail(newEmail)
      if (existing.teacherMatch) {
        fail(teacherAccountMessage(newEmail))
        setBusy(false)
        return
      }
      if (existing.student) {
        fail('A student with this email is already registered. Please use the "Find Registered Student" tab to add them.')
        setBusy(false)
        return
      }

      const payload = {
        students: [
          {
            first_name: firstName.trim(),
            last_name: lastName.trim(),
            email: newEmail.trim().toLowerCase(),
            student_number: createFields.student_number.trim(),
            middle_name: createFields.middle_name?.trim() || '',
            course: createFields.course?.trim() || '',
            year_level: createFields.year_level?.trim() || '',
            remarks: createFields.remarks || '',
            enrollment_status: createFields.enrollment_status || 'AC',
            lrn: createFields.lrn?.trim() || '',
            birthdate: createFields.birthdate || '',
          }
        ]
      }
      const res = await api(`/api/classes/${classId}/students/provision`, {
        method: 'POST',
        body: payload
      })
      const { created, skipped, failed } = provisionOutcome(res)
      if (failed.length) throw new Error(firstReason(failed))
      if (!created.length && skipped.length) throw new Error(firstReason(skipped))
      announceLogins(created)
      onDone()
    } catch (err) {
      fail(err.message)
      setBusy(false)
    }
  }

  const tabBtn = (id, label) => (
    <button
      type="button"
      onClick={() => { setTab(id); fail(null); setStudent(null) }}
      style={{
        flex: 1,
        padding: '8px 0',
        fontSize: 13,
        fontWeight: 600,
        border: 'none',
        borderBottom: tab === id ? '2px solid #0E2A5C' : '2px solid transparent',
        background: 'transparent',
        color: tab === id ? '#0E2A5C' : '#6A7A95',
        cursor: 'pointer',
      }}
    >
      {label}
    </button>
  )

  /* T-197: `lockedFields` disables a field so Add Student can show what is
     already on an existing account without offering to change it -- the
     create tab passes nothing, so a brand-new student's form stays fully
     editable, exactly as before. A locked field that is also BLANK (an
     identifier or birthdate the account never had) stays open instead: this
     class genuinely needs one, and there is nothing on the account to
     overwrite. `newFieldHint` says so on screen, right under that field. */
  const renderRosterFields = (f, setF, identifierType, setIdentifierType, lockedFields = {}) => {
    const handleSet = (key) => (e) => setF((prev) => ({ ...prev, [key]: e.target.value }))
    const idKey = identifierKey(identifierType)
    const isLocked = (key) => !!lockedFields[key]
    const isGap = (key) => key in lockedFields && !lockedFields[key]
    const newFieldHint = (label) => (
      <p className="mt-1 text-xs" style={{ color: goldDeep }}>
        Not on this student's record yet — {label} will be saved to their account.
      </p>
    )
    return (
      <>
        <div>
          <label style={labelStyle}>Student Identifier <span className="text-red-500">*</span></label>
          <div style={{ marginBottom: 8 }}>
            <SegmentedControl
              options={[
                { value: 'id', label: 'ID Number' },
                { value: 'lrn', label: 'LRN' },
              ]}
              value={identifierType}
              onChange={setIdentifierType}
            />
          </div>
          <input
            required
            className="ak-input"
            placeholder={idKey === 'lrn' ? '12-digit LRN' : 'Student ID'}
            value={f[idKey]}
            onChange={handleSet(idKey)}
            style={fieldStyle}
            disabled={isLocked(idKey)}
          />
          {isGap(idKey) && newFieldHint('it')}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label style={labelStyle}>Middle Name <span style={optHint}>(Optional)</span></label>
            <input className="ak-input" value={f.middle_name} onChange={handleSet('middle_name')} style={fieldStyle} disabled={isLocked('middle_name')} />
          </div>
          <div>
            <label style={labelStyle}>Birthdate <span className="text-red-500">*</span></label>
            {/* T-121 (triplecookiemonster-157): the visible helper under this
                field is gone -- Birthdate is already marked required, so it
                said nothing a teacher didn't already know. The roster's own
                tooltip on an existing student missing one (:title below)
                is a different thing and stays. */}
            <input className="ak-input" type="date" max={TODAY_ISO} value={f.birthdate} onChange={handleSet('birthdate')} style={{ ...fieldStyle, cursor: 'pointer' }} disabled={isLocked('birthdate')} />
            {isGap('birthdate') && newFieldHint('it')}
          </div>
        </div>

        <ProgramYearFields fields={f} set={handleSet} clazz={clazz} programs={programs} disabled={isLocked('course') || isLocked('year_level')} />

        <div>
          <label style={labelStyle}>Remarks <span style={optHint}>(Optional)</span></label>
          <select className="ak-input" value={f.remarks} onChange={handleSet('remarks')} style={{ ...fieldStyle, cursor: 'pointer' }} disabled={isLocked('remarks')}>
            <option value="">—</option>
            {REMARKS_OPTIONS.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </div>

        <div style={{ borderTop: '1px solid rgba(14,42,92,0.1)', margin: '16px 0' }} />

        <div>
          <label style={labelStyle}>Enrollment Status</label>
          <select className="ak-input" value={f.enrollment_status} onChange={handleSet('enrollment_status')} style={{ ...fieldStyle, cursor: 'pointer' }} disabled={isLocked('enrollment_status')}>
            {Object.entries(ENROLLMENT_STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label} ({value})</option>
            ))}
          </select>
        </div>
      </>
    )
  }

  return (
    <div {...overlayProps} className="fixed inset-0 bg-slate-900/50 z-200 overflow-y-auto">
      <div {...panelProps} className="flex min-h-full items-center justify-center p-4 py-8">
      <div className="bg-white rounded-xl p-6 w-full max-w-lg space-y-4">
        <h3 className="text-lg font-semibold text-slate-800">Add Student</h3>

        {isFull && (
          <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            This class has reached its maximum of {maxStudents} students.
          </p>
        )}

        {/* T-119: bulk upload is one of the two ways in, not a separate
            top-level button. Picking Bulk hands off to the existing CSV
            modal instead of rebuilding its UI here. */}
        <SegmentedControl
          options={[
            { value: 'bulk', label: 'Bulk' },
            { value: 'individual', label: 'Individual' },
          ]}
          value={entryMode}
          onChange={setEntryMode}
        />

        {entryMode === 'bulk' ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-500">
              Add many students at once from a CSV file. Rows are matched to accounts that already exist, by ID or LRN — this never creates an account.
            </p>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={onBulkUpload}
                className="w-full rounded-lg px-4 py-2 font-medium transition hover:brightness-110"
                style={{ background: '#0E2A5C', color: '#FAFAF6', border: 'none', cursor: 'pointer', borderRadius: 9 }}
              >
                Continue to Bulk Upload
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-full rounded-lg border border-slate-300 px-4 py-2 text-slate-600 hover:bg-slate-50"
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Tab switcher -- one tab is no choice, so a school-issued teacher
                sees no switcher at all rather than a lone disabled-looking tab. */}
            {!schoolIssued && (
              <div style={{ display: 'flex', borderBottom: '1px solid rgba(14,42,92,0.1)' }}>
                {tabBtn('find', 'Find Registered Student')}
                {tabBtn('create', 'Create New')}
              </div>
            )}

            {error && (
              <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
            )}

            {tab === 'find' ? (
              <div className="space-y-4">
                <form onSubmit={lookup} className="flex gap-2">
                  <input
                    type="text"
                    required
                    placeholder="Student ID or LRN"
                    value={idInput}
                    onChange={(e) => setIdInput(e.target.value)}
                    className={`${inputCls} flex-1`}
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg px-4 py-2 text-sm font-medium transition hover:brightness-110 disabled:opacity-50"
                    style={{ background: '#0E2A5C', color: '#FAFAF6', border: 'none', cursor: 'pointer', borderRadius: 9 }}
                  >
                    Find
                  </button>
                </form>
                {student && (
                  <div className="border border-slate-200 rounded-lg p-4 space-y-4">
                    <p className="font-medium text-slate-800">
                      {student.last_name}, {student.first_name}
                      {displayIdentifier(student) && (
                        <span className="text-slate-400 font-normal"> · {displayIdentifier(student)}</span>
                      )}
                    </p>
                    <p className="text-xs text-slate-500">
                      Adding an existing student only enrolls them in this class — it does not change their record.
                    </p>
                    {renderRosterFields(findFields, setFindFields, findIdentifierType, setFindIdentifierType, {
                      student_number: !!student.student_number?.trim(),
                      lrn: !!student.lrn?.trim(),
                      middle_name: true,
                      course: true,
                      year_level: true,
                      remarks: true,
                      enrollment_status: true,
                      birthdate: !!student.birthdate,
                    })}
                    <div className="pt-2 flex flex-col gap-2">
                      <button
                        onClick={enroll}
                        disabled={busy || isFull}
                        className="w-full rounded-lg px-4 py-2 font-medium transition hover:brightness-110 disabled:opacity-50"
                        style={{ background: '#0E2A5C', color: '#FAFAF6', border: 'none', cursor: 'pointer', borderRadius: 9 }}
                      >
                        {busy ? 'Adding…' : 'Add to class'}
                      </button>
                      <button
                        type="button"
                        onClick={onClose}
                        className="w-full rounded-lg border border-slate-300 px-4 py-2 text-slate-600 hover:bg-slate-50"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                )}
                {!student && (
                  <button
                    type="button"
                    onClick={onClose}
                    className="w-full rounded-lg border border-slate-300 px-4 py-2 text-slate-600 hover:bg-slate-50"
                  >
                    Close
                  </button>
                )}
              </div>
            ) : (
              <form onSubmit={createStudent} className="space-y-4">
                <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  {/* T-121 (triplecookiemonster-156): shortened only because
                      the hand-it-over instruction this used to carry now
                      lives in announceLogins()'s post-create success
                      message instead -- either both change, or neither. */}
                  Creates the student's account and adds them to this class. They start on
                  the school's standard temporary password, shown to you right after.
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label style={labelStyle}>First Name <span className="text-red-500">*</span></label>
                    <input required className="ak-input" value={firstName} onChange={(e) => setFirstName(e.target.value)} style={fieldStyle} />
                  </div>
                  <div>
                    <label style={labelStyle}>Last Name <span className="text-red-500">*</span></label>
                    <input required className="ak-input" value={lastName} onChange={(e) => setLastName(e.target.value)} style={fieldStyle} />
                  </div>
                </div>
                <div>
                  <label style={labelStyle}>Email <span className="text-red-500">*</span></label>
                  <input required type="email" className="ak-input" placeholder="student@email.com" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} style={fieldStyle} />
                </div>

                {renderRosterFields(createFields, setCreateFields, createIdentifierType, setCreateIdentifierType)}

                <div className="pt-2 flex flex-col gap-2">
                  <button
                    type="submit"
                    disabled={busy || isFull}
                    className="w-full rounded-lg px-4 py-2 font-medium transition hover:brightness-110 disabled:opacity-50"
                    style={{ background: '#0E2A5C', color: '#FAFAF6', border: 'none', cursor: 'pointer', borderRadius: 9 }}
                  >
                    {busy ? 'Creating…' : 'Create'}
                  </button>
                  <SlowHint show={busy} />
                  <button
                    type="button"
                    onClick={onClose}
                    className="w-full rounded-lg border border-slate-300 px-4 py-2 text-slate-600 hover:bg-slate-50"
                  >
                    Close
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
      </div>
    </div>
  )
}

/* The guardians linked to one student, with a way to remove one.
   Codes are minted by the student and redeemed in the parent app, so the
   teacher's part is oversight: see who is attached and cut a link that should
   not be there. Teachers may read and delete guardian_links and may mark the
   code's revoked list (firestore.rules), which is what revokeGuardianLink
   does -- a removed guardian cannot re-link with any code of this student's.
   Removed Guardians lists those blocks and lifts one (2026-12-09); for a minor
   this is the only way back, since only staff may revoke for a minor. Both go
   through the server, which never shows the teacher the code itself. */
function GuardiansSection({ student }) {
  const queryClient = useQueryClient()
  const queryKey = ['fs-guardians', student.id]
  const removedKey = ['fs-removed-guardians', student.id]
  const { data: links, isLoading, isError } = useQuery({ queryKey, queryFn: () => listMyGuardians(student.id) })
  const { data: removed, isError: removedError } = useQuery({
    queryKey: removedKey,
    queryFn: () => listRemovedGuardiansForStudent(student.id),
  })
  const [busyId, setBusyId] = useState(null)
  const age = ageFromBirthdate(student.birthdate)
  const minor = age != null && age < 18

  async function revoke(link) {
    const who = link.guardian_name ?? link.guardian_email ?? 'this guardian'
    if (!(await confirmDialog({
      title: `Remove ${who} as ${student.first_name}'s guardian?`,
      message: `They lose access to ${student.first_name}'s records at once and cannot reconnect with any of ${student.first_name}'s codes until they are allowed to, under Removed Guardians.`,
      confirmLabel: 'Remove Guardian',
      tone: 'danger',
    }))) return
    setBusyId(link.link_id)
    try {
      await revokeGuardianLink(link.link_id)
      toast.success(`${who} no longer has access to ${student.first_name}'s records.`)
      queryClient.invalidateQueries({ queryKey })
      queryClient.invalidateQueries({ queryKey: removedKey })
    } catch {
      toast.error('The guardian could not be removed. Try again.')
    } finally {
      setBusyId(null)
    }
  }

  async function allowReconnect(r) {
    const who = r.name ?? 'this guardian'
    if (!(await confirmDialog({
      title: `Allow ${who} to reconnect?`,
      message: minor
        ? `${student.first_name} is under 18, so ${who} gets full access to ${student.first_name}'s records again as soon as they enter ${student.first_name}'s current code in the parent app. Only allow this if the reason for removing them no longer applies.`
        : `${who} can enter ${student.first_name}'s current code and ask to connect again. ${student.first_name} still decides whether to approve them.`,
      confirmLabel: 'Allow to Reconnect',
    }))) return
    setBusyId(`removed:${r.uid}`)
    try {
      await staffAllowGuardianReconnect(student.id, r.uid)
      toast.success(`${who} can connect again with ${student.first_name}'s current code.`)
      queryClient.invalidateQueries({ queryKey: removedKey })
    } catch {
      toast.error('That could not be changed. Try again.')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-slate-700">Linked Guardians</span>
        {links && <span className="text-xs text-slate-500">{links.length}</span>}
      </div>
      {isLoading ? (
        <p className="mt-2 text-xs text-slate-500">Loading…</p>
      ) : isError ? (
        <p className="mt-2 text-xs text-red-600">Guardians could not be loaded right now.</p>
      ) : links.length === 0 ? (
        <p className="mt-2 text-xs text-slate-500">
          No guardian is linked. The student shares a code from their Parental Access panel, and the parent redeems it in the ActivKlass app.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-slate-100">
          {links.map((l) => (
            <li key={l.link_id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <div className="truncate text-sm text-slate-800">
                  {l.guardian_name ?? l.guardian_email ?? 'Guardian'}
                  {l.relationship_type && <span className="text-slate-500"> · {l.relationship_type}</span>}
                </div>
                <div className="text-xs text-slate-500">
                  {l.status === 'approved' ? 'Approved' : "Pending the student's approval"}
                  {l.guardian_email && l.guardian_name ? ` · ${l.guardian_email}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => revoke(l)}
                disabled={busyId === l.link_id}
                className="shrink-0 rounded-lg border border-red-200 px-3 py-1 text-xs text-red-600 hover:bg-red-50 disabled:opacity-50"
              >
                {busyId === l.link_id ? 'Removing…' : 'Remove'}
              </button>
            </li>
          ))}
        </ul>
      )}
      {removedError ? (
        <p className="mt-3 text-xs text-red-600">Removed guardians could not be loaded right now.</p>
      ) : removed?.length > 0 && (
        <div className="mt-3 border-t border-slate-100 pt-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-600">Removed Guardians</span>
            <span className="text-xs text-slate-500">{removed.length}</span>
          </div>
          <p className="mt-1 text-xs text-slate-500">They cannot reconnect with {student.first_name}'s code unless you allow it.</p>
          <ul className="mt-1 divide-y divide-slate-100">
            {removed.map((r) => (
              <li key={r.uid} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-sm text-slate-600">
                    {r.name ?? 'A removed guardian'}
                    {r.relationship_type && <span className="text-slate-500"> · {r.relationship_type}</span>}
                  </div>
                  {r.email && r.email !== r.name && <div className="truncate text-xs text-slate-500">{r.email}</div>}
                </div>
                <button
                  type="button"
                  onClick={() => allowReconnect(r)}
                  disabled={busyId === `removed:${r.uid}`}
                  aria-label={`Allow ${r.name ?? 'this guardian'} to reconnect`}
                  className="shrink-0 rounded-lg border border-slate-300 px-3 py-1 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {busyId === `removed:${r.uid}` ? 'Allowing…' : 'Allow to Reconnect'}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/* Edit (and, T-62, View) roster fields on one student (rules allow teachers
   to maintain these). One modal, two modes: `mode='view'` opens read-only --
   every field disabled, no Save -- with an Edit button that flips the same
   modal to `mode='edit'` in place, so a look never has to become a form
   before the teacher decides it should. */
// 2026-06-20: Added first_name and last_name fields so teachers can correct student names
function EditStudentModal({ student, classId, clazz, programs, mode: initialMode = 'edit', onClose, onDone, onToggleAccount, accountBusy = false }) {
  const [mode, setMode] = useState(initialMode)
  const readOnly = mode === 'view'
  const { overlayProps, panelProps } = useDialogBehavior(onClose, { label: readOnly ? 'Student' : 'Edit student', closeOnBackdrop: false })
  // 2026-06-20: Name state — editable first and last name
  const [firstName, setFirstName] = useState(student.first_name ?? '')
  const [lastName, setLastName] = useState(student.last_name ?? '')
  const [fields, setFields] = useState({
    student_number: student.student_number ?? '',
    middle_name: student.middle_name ?? '',
    course: student.course ?? '',
    year_level: matchYearLevel(student.year_level, yearOptionsFor(clazz)),
    remarks: student.remarks ?? '',
    enrollment_status: student.enrollment_status ?? 'AC',
    lrn: student.lrn ?? '',
    birthdate: student.birthdate ?? '',
  })
  /* No `status` state any more (2026-11-15): the "Academic Progress" select
     that edited it was removed. It wrote users.status, which is the ACCOUNT
     state the backend gates sign-in on (see the note above STATUS_STYLE), so
     picking "Needs Remediation" there locked the student out -- and a Save
     after Disable/Enable Sign-In in this same modal wrote the stale value
     back. Save now leaves status alone; Disable/Enable Sign-In is the one
     control that changes it. */
  const [error, setError] = useState(null)
  const fail = failWith(setError)
  const [busy, setBusy] = useState(false)

  async function save() {
    // 2026-06-20: Validate and save edited name alongside all other roster fields
    const problem =
      nameError(firstName, { label: 'First name' }) ||
      nameError(lastName, { label: 'Last name' }) ||
      rosterFieldsError(fields) ||
      birthdateError(fields.birthdate, { required: false })
    if (problem) {
      fail(problem)
      return
    }
    setBusy(true)
    fail(null)
    try {
      await updateDoc(doc(db, 'users', student.id), {
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        ...rosterPatch(fields),
      })
      onDone()
    } catch (err) {
      fail(err.message)
      setBusy(false)
    }
  }

  return (
    <div {...overlayProps} className="fixed inset-0 bg-slate-900/50 z-200 overflow-y-auto">
      <div {...panelProps} className="flex min-h-full items-center justify-center p-4 py-8">
      <div className="bg-white rounded-xl p-6 w-full max-w-lg space-y-4">
        <h3 className="text-lg font-semibold text-slate-800">{readOnly ? 'Student' : 'Edit Student'}</h3>
        {error && (
          <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
        )}
        {/* 2026-06-20: Name fields — teachers can now correct first and last name */}
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            {/* T-191 (andecobs-295): was Tailwind text-sm/font-medium/slate-700
                (14px, weight 500) -- a point larger and a shade lighter than
                labelStyle, the system every other field in this modal uses.
                That is what read as "different," not bolder. */}
            <span style={labelStyle}>First Name <span className="text-red-400">*</span></span>
            <input
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              disabled={readOnly}
              className={`${inputCls} w-full mt-1`}
            />
          </label>
          <label className="block">
            <span style={labelStyle}>Last Name <span className="text-red-400">*</span></span>
            <input
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              disabled={readOnly}
              className={`${inputCls} w-full mt-1`}
            />
          </label>
        </div>
        <StudentFields fields={fields} setFields={setFields} clazz={clazz} programs={programs} disabled={readOnly} />
        <GuardiansSection student={student} />
        {/* T-70: the account-wide switch, moved off the row and in here.
            This is the student's SIGN-IN everywhere, not this class -- the
            row's own Disable/Enable now only drops them from this one class. */}
        {onToggleAccount && (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => onToggleAccount(student)}
              disabled={accountBusy}
              className="text-xs font-medium hover:underline disabled:opacity-50 disabled:cursor-not-allowed"
              style={{ color: (student.status ?? 'active') === 'active' ? goldDeep : green }}
            >
              {accountBusy
                ? 'Working…'
                : (student.status ?? 'active') === 'active'
                  ? 'Disable Sign-In'
                  : 'Enable Sign-In'}
            </button>
          </div>
        )}
        <div className="flex gap-2 justify-end pt-2">
          {readOnly ? (
            <>
              <button onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-slate-600 hover:bg-slate-50">
                Close
              </button>
              <button
                onClick={() => setMode('edit')}
                className="rounded-lg px-4 py-2 font-medium transition hover:brightness-110"
                style={{ background: '#0E2A5C', color: '#FAFAF6', border: 'none', cursor: 'pointer' }}
              >
                Edit
              </button>
            </>
          ) : (
            <>
              <button onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-slate-600 hover:bg-slate-50">
                Cancel
              </button>
              <button
                onClick={save}
                disabled={busy}
                className="rounded-lg px-4 py-2 font-medium transition hover:brightness-110 disabled:opacity-50"
                style={{ background: '#0E2A5C', color: '#FAFAF6', border: 'none', cursor: 'pointer' }}
              >
                {busy ? 'Saving…' : 'Save'}
              </button>
            </>
          )}
        </div>
      </div>
      </div>
    </div>
  )
}

/* The school's contact address, in parentheses, when the school document
   carries one -- so "ask your school admin" names someone reachable rather
   than an office the teacher has to go find. Empty string when it does not,
   which is every solo teacher and any school seeded before the field. */
function adminSuffix(school) {
  return school?.contact_email ? ` (${school.contact_email})` : ''
}

/* Roster file: matches each row against an EXISTING student account by its
   Student Number/LRN and enrolls the matches. Never creates accounts — under
   the issued-login scheme the admin makes accounts, and a typo'd ID must
   surface as "no account", not become a duplicate student nobody can sign in
   as. Preview first, with unmatched rows named.

   2026-12-05: ONE column is all a file needs (lib/rosterUpload.js). The ID was
   always the only thing that decided the match; the names were labels nothing
   checked. The example below is that one column, and the Excel template is the
   same column formatted as Text. Older multi-column files still work. */
export const ROSTER_TEMPLATE_ROWS = [
  ROSTER_TEMPLATE_COLUMNS,
  ['2024-00187'],
  ['123456789012'],
]

/* 2026-12-09 (owner): the one Student Number/LRN column is for a teacher a
   school issued -- the LRN is the school's identifier, and their admin makes
   the accounts. A solo teacher makes their own students' accounts, so their
   file carries the student's details, keyed on the one Student ID Number
   their Student accounts tab issues (no LRN): a row whose ID already has an
   account is enrolled as before; a row with none gets an account through the
   same provision endpoint the Student accounts upload uses, and is enrolled
   by it. birthdate is required for a new account (T-50). */
export const SOLO_ROSTER_TEMPLATE_ROWS = [
  ['student_number', 'first_name', 'middle_name', 'last_name', 'birthdate', 'email'],
  ['2024-00187', 'Maria', 'Santos', 'Dela Cruz', '2012-05-14', 'maria@example.com'],
  ['2024-00188', 'Juan', '', 'Reyes', '2012-08-30', ''],
]

/* How many roster lookups run at once while a file is read, and how a solo
   teacher's new accounts are sent: in batches of PROVISION_BATCH rows, at
   most PROVISION_CONCURRENCY requests at a time. The provision endpoint makes
   each account one after another (about eight calls each), so one request of
   20 rows took the whole wait; a few smaller ones overlap it. Kept small: the
   server has one worker, and the roster write is an ArrayUnion, so batches
   cannot overwrite one another. */
const LOOKUP_CONCURRENCY = 6
const PROVISION_BATCH = 5
const PROVISION_CONCURRENCY = 4

/** Runs `fn` over `items`, at most `limit` at a time; results in item order. */
async function runInPool(items, limit, fn) {
  const results = new Array(items.length)
  let next = 0
  async function worker() {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

/* The solo file's columns as the instructions table lists them. */
const SOLO_ROSTER_COLUMN_NOTES = [
  ['student_number', 'Required', "The student's Student ID Number. A student who has an account is matched by it; for a new student, its last six digits become their login."],
  ['first_name', 'Required', 'Needed to create a new account'],
  ['middle_name', 'Optional', "Saved to the student's account if it has none yet"],
  ['last_name', 'Required', 'Needed to create a new account'],
  ['birthdate', 'Required', 'As YYYY-MM-DD. Needed to create a new account, for guardian access'],
  ['email', 'Optional', "Where a new student's Forgot Password link is sent"],
]

/** Bulk-enroll from an Excel or CSV file (Class detail lane). Matches existing users; never
    creates accounts — under the issued-login scheme the admin makes accounts,
    and a typo'd ID must surface as "no account", not become a duplicate
    student nobody can sign in as. Preview first, with unmatched rows named. */
export function CsvUploadModal({ classId, classTitle, clazz, enrolledIds, maxStudents, onClose, onDone }) {
  const { overlayProps, panelProps } = useDialogBehavior(onClose, { label: 'Upload a roster file', closeOnBackdrop: false })
  const { profile, school } = useAuth()
  const titleLabel = classTitle || classId
  // T-91: an issued teacher has an admin whose job it is to create student
  // accounts; a solo subscriber has nobody above them and creates their own
  // (Student accounts tab on the Students page). Same signal AddStudentModal
  // already uses for its solo-only 'create' tab -- reused here rather than a
  // second test, so the two screens can never disagree about which kind of
  // account a teacher has.
  const schoolIssued = accountKind(profile) === 'school'
  const templateRows = schoolIssued ? ROSTER_TEMPLATE_ROWS : SOLO_ROSTER_TEMPLATE_ROWS
  // What a solo teacher's new account is created with: the login prefix and
  // level the Student accounts page uses (StudentAccounts.jsx).
  const soloPrefix = String(profile?.teaching_school_id ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12)
  const soloLevel = levelOfClass(clazz)
  const fileRef = useRef(null)
  const [preview, setPreview] = useState(null) // { matched: [], already: [], unmatched: [] }
  const [error, setError] = useState(null)
  const fail = failWith(setError)
  const [busy, setBusy] = useState(false)
  // T-89: how far the match loop below has gotten, so "Adding of students…"
  // (owner's wording, 2026-12-09; was "Matching students…") has something to
  // prove it is moving rather than stalled.
  const [matchProgress, setMatchProgress] = useState({ done: 0, total: 0 })
  // How many new accounts the Add step has sent so far (solo teachers only).
  // (A lazy initialiser, so tests that seed matchProgress by its shape skip it.)
  const [addProgress, setAddProgress] = useState(() => ({ done: 0, total: 0 }))
  // A ref, not state: the spreadsheet writer is fetched on the first download,
  // so the click can sit for a second -- long enough for a second click to
  // save a second file. (Not state either so the tests that seed this modal's
  // useState calls by position stay as they were.)
  const preparingTemplate = useRef(false)

  /* The template is the one ID column formatted as Text: Excel otherwise turns
     an LRN typed into a General cell into 1.2E+11, and the original number is
     gone. Headers only -- sample rows would be uploaded unedited by someone in
     a hurry. */
  async function downloadTemplate() {
    if (preparingTemplate.current) return
    preparingTemplate.current = true
    fail(null)
    try {
      await downloadXlsx(
        stampedName('roster-template', 'xlsx'),
        templateRows[0],
        [],
        // The birthdate as Text too, or Excel stores a typed date as a serial number.
        { sheetName: 'Roster', textColumns: schoolIssued ? [0] : [0, 4] },
      )
    } catch {
      fail('The template could not be prepared. Try that again in a moment.')
    } finally {
      preparingTemplate.current = false
    }
  }

  async function handleFile(file) {
    setBusy(true)
    fail(null)
    setPreview(null)
    setMatchProgress({ done: 0, total: 0 })
    try {
      // Excel (the template) or CSV; either is read into the same rows.
      const rows = rosterFileKind(file.name) === 'csv' ? parseCsv(await file.text()) : await readXlsxRows(file)
      const { entries } = parseRosterRows(rows)

      const matched = []
      const already = []
      const unmatched = []
      const toCreate = [] // solo only: rows with no account, complete enough to create one
      const newIds = new Set()
      const seen = new Set()
      let alreadyEnrolled = 0
      let duplicateInFile = 0
      setMatchProgress({ done: 0, total: entries.length })
      // Each match is one or two read-only HTTP lookups (lib/roster.js), so a
      // 40-row file was 40+ requests in series. 2026-12-09: they run a few at
      // a time (LOOKUP_CONCURRENCY); the rows are still sorted in file order
      // below, so duplicates and "already enrolled" read exactly as before.
      const lookups = await runInPool(entries, LOOKUP_CONCURRENCY, async (entry) => {
        // Each ID in the row is tried in turn; the server only returns
        // students of this teacher's own school (api/classes.py).
        const found = await findAccountByIds(
          entry.ids,
          findStudentsByNumber,
          (students) => pickMatch(students, profile?.school_id),
        )
        if (!found.account && !found.ambiguous && !found.teacherMatch && entry.email) {
          const res = await findStudentByEmail(entry.email)
          found.account = res.student
          found.teacherMatch = res.teacherMatch
        }
        setMatchProgress((p) => ({ ...p, done: p.done + 1 }))
        return found
      })
      for (const [index, entry] of entries.entries()) {
        const label = entryLabel(entry)
        // The ID shown beside a row the file named: its first ID (a row that
        // filled both columns is matched on whichever one finds an account).
        const id = entry.ids[0] || entry.garbled[0] || ''
        const { account, ambiguous, teacherMatch } = lookups[index]
        if (teacherMatch) {
          unmatched.push({ label, id: id || entry.email, reason: 'that ID belongs to a teacher account' })
        } else if (ambiguous) {
          unmatched.push({ label, id, reason: 'more than one account carries this ID' })
        } else if (!account && entry.garbled.length && !entry.ids.length) {
          // Excel turned the number into 1.2E+11 before it was saved: the
          // original is gone, and "no student account" would send the teacher
          // looking for a student who exists.
          unmatched.push({ label, id, reason: 'Excel changed this number — format the column as Text and retype it' })
        } else if (!account && !schoolIssued) {
          // A solo teacher makes their own students' accounts: a complete row
          // becomes a new account instead of "no student account".
          const row = {
            student_number: entry.ids[0] || '',
            first_name: entry.first_name,
            middle_name: entry.middle_name,
            last_name: entry.last_name,
            birthdate: entry.birthdate,
            email: entry.email,
          }
          const problem = rowProblem(row, soloPrefix, soloLevel)
          if (problem) {
            unmatched.push({ label, id: id || entry.email, reason: problem })
          } else if (newIds.has(row.student_number)) {
            unmatched.push({ label, id, reason: 'duplicate row in file' })
          } else {
            newIds.add(row.student_number)
            toCreate.push({ label, id, row })
          }
        } else if (!account) {
          unmatched.push({ label, id: id || entry.email, reason: 'no student account' })
        } else if (isDeactivated(account)) {
          unmatched.push({ label, id: id || entry.email, reason: 'account is deactivated' })
        } else if (enrolledIds.includes(account.id)) {
          already.push({ label, account, reason: 'already enrolled in this class' })
          alreadyEnrolled++
        } else if (seen.has(account.id)) {
          already.push({ label, account, reason: 'duplicate row in file' })
          duplicateInFile++
        } else {
          seen.add(account.id)
          matched.push({ label, account, middle_name: entry.middle_name })
        }
      }
      setPreview({
        matched,
        already,
        unmatched,
        toCreate,
        duplicateCounts: { alreadyEnrolled, duplicateInFile, total: already.length },
      })
    } catch (err) {
      fail(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function commit() {
    const uids = preview.matched.map((m) => m.account.id)
    const creating = preview.toCreate ?? []
    if (maxStudents > 0 && enrolledIds.length + uids.length + creating.length > maxStudents) {
      fail(`This would put the class over its maximum of ${maxStudents} students. Remove some rows or raise the limit in class settings.`)
      return
    }
    // Creating accounts cannot be undone from here, so it is confirmed, the
    // same way the Student accounts upload confirms it.
    if (creating.length && !(await confirmDialog({
      title: `Create ${creating.length} account${creating.length === 1 ? '' : 's'}?`,
      message:
        `${creating.length} student${creating.length === 1 ? ' has' : 's have'} no account yet. Each becomes a separate account, ` +
        'enrolled in this class and able to sign in straight away. Creating cannot be stopped once it starts.',
      confirmLabel: 'Create and Add',
    }))) return
    setBusy(true)
    fail(null)
    try {
      // One request: the server puts the whole batch on the roster and
      // rewrites each student's teacher_ids, so they show up for this
      // teacher and on their own dashboards on the next load.
      if (uids.length) {
        await addToRoster(classId, uids)
        toast.success(`${uids.length} student${uids.length === 1 ? '' : 's'} added to the class.`)
      }
      // The new accounts: created and enrolled by the provision endpoint, which
      // also raises the "Download logins" notice (StudentAccounts.provisionInto).
      if (creating.length) {
        // Sent in small batches, a few at once (PROVISION_BATCH above); a
        // batch that fails to send is reported with the rest, not thrown.
        const rows = creating.map((c) => ({ ...c.row, student_level: soloLevel }))
        const batches = []
        for (let i = 0; i < rows.length; i += PROVISION_BATCH) batches.push(rows.slice(i, i + PROVISION_BATCH))
        setAddProgress({ done: 0, total: rows.length })
        const results = await runInPool(batches, PROVISION_CONCURRENCY, async (batch) => {
          let res
          try {
            res = await provisionInto(classId, batch, { announce: false })
          } catch (err) {
            res = err.body ?? { created: [], skipped: [], failed: batch.map(() => ({ reason: err.message })) }
          }
          setAddProgress((p) => ({ ...p, done: p.done + batch.length }))
          return res
        })
        const created = results.flatMap((r) => r.created ?? [])
        const notCreated = results.flatMap((r) => [...(r.failed ?? []), ...(r.skipped ?? [])])
        announceBulkLogins(created)
        if (created.length) toast.success(`${created.length} new student account${created.length === 1 ? '' : 's'} created and added to the class.`)
        if (notCreated.length) {
          toast.info(
            `${notCreated.length} row${notCreated.length === 1 ? ' was' : 's were'} not created: ` +
              [...new Set(notCreated.map((r) => r.reason).filter(Boolean))].slice(0, 3).join('; ') +
              '. Check those rows and upload again.',
            { duration: 0 },
          )
        }
      }
      // The one thing this upload writes to a profile (T-27): a middle name
      // for a matched student whose account has none. It has to come after
      // the roster add, because the server's teacher_ids write is what lets
      // this teacher touch the student's profile at all. Never overwrites.
      const middles = middleNamesToWrite(preview.matched)
      if (middles.length) {
        const results = await Promise.allSettled(
          middles.map(({ uid, middle_name }) => updateDoc(doc(db, 'users', uid), { middle_name })),
        )
        const failed = results.filter((r) => r.status === 'rejected').length
        if (failed) {
          toast.info(
            `The students were added, but ${failed === middles.length ? 'their' : `${failed} of their`} middle name${failed === 1 ? '' : 's'} could not be saved. ` +
              'You can add it from the student\'s row in the roster.',
            { duration: 0 },
          )
        }
      }
      if (preview.unmatched.length) {
        toast.info(
          `${preview.unmatched.length} row${preview.unmatched.length === 1 ? ' was' : 's were'} not added — ` +
            (schoolIssued
              ? `no matching account. Ask your school admin${adminSuffix(school)} to create those accounts, then upload again.`
              : 'see the reason beside each row. Fix those rows in the file, then upload it again.'),
          { duration: 0 },
        )
      }
      onDone()
    } catch (err) {
      fail(err.message)
      setBusy(false)
    }
  }

  const dupEnrolled =
    preview?.duplicateCounts?.alreadyEnrolled ??
    (preview?.already ? preview.already.filter((a) => a.reason?.includes('already')).length : 0)
  const dupInFile =
    preview?.duplicateCounts?.duplicateInFile ??
    (preview?.already ? preview.already.filter((a) => a.reason?.includes('duplicate')).length : 0)
  const dupTotal = preview?.duplicateCounts?.total ?? (preview?.already?.length ?? 0)
  const creatingCount = preview?.toCreate?.length ?? 0
  const addingCount = (preview?.matched?.length ?? 0) + creatingCount

  return (
    <div {...overlayProps} className="fixed inset-0 bg-slate-900/50 z-200 overflow-y-auto">
      <div {...panelProps} className="flex min-h-full items-center justify-center p-4 py-8">
        <div className="bg-white rounded-xl p-6 w-full max-w-xl space-y-4 relative">
          <div className="flex items-start justify-between gap-4">
            <h3 className="text-lg font-semibold text-slate-800">
              Bulk upload roster to {titleLabel}
            </h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="text-slate-400 hover:text-slate-600 rounded-lg p-1 transition -mt-1 -mr-1"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="p-3 bg-blue-50/80 border border-blue-200 rounded-lg text-xs text-blue-900 leading-relaxed">
            {schoolIssued ? (
              <>
                <p className="font-semibold text-blue-950 mb-0.5">Account Requirement</p>
                <p>
                  This upload only enrolls students who already have an account — it never creates one.
                  Rows with no matching account are listed so you can ask your school admin to add them.
                </p>
              </>
            ) : (
              <>
                <p className="font-semibold text-blue-950 mb-0.5">Student Accounts</p>
                <p>
                  A student who already has an account is added to this class. A student with no account
                  yet gets one, created from the row, and is added too. Nothing is emailed: you get their
                  logins to hand out.
                </p>
              </>
            )}
          </div>

          <div className="space-y-1.5">
            <p className="text-sm font-medium text-slate-700">
              {schoolIssued ? 'Prepare an Excel or CSV file with one column:' : 'Prepare an Excel or CSV file with these columns:'}
            </p>
            <div className="rounded-lg border border-slate-200 overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-b border-slate-200 font-semibold">
                    <th className="px-3 py-2 border-r border-slate-200">Column</th>
                    <th className="px-3 py-2 border-r border-slate-200">Required</th>
                    <th className="px-3 py-2">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-600">
                  {schoolIssued ? (
                    <tr>
                      <td className="px-3 py-1.5 font-mono text-slate-800 border-r border-slate-100">student_number/lrn</td>
                      <td className="px-3 py-1.5 font-medium text-slate-700 border-r border-slate-100">Required</td>
                      <td className="px-3 py-1.5">The student's Student Number or LRN, one per row. It matches each row to the student's account.</td>
                    </tr>
                  ) : SOLO_ROSTER_COLUMN_NOTES.map(([name, need, note]) => (
                    <tr key={name}>
                      <td className="px-3 py-1.5 font-mono text-slate-800 border-r border-slate-100">{name}</td>
                      <td className={`px-3 py-1.5 border-r border-slate-100 ${need === 'Required' ? 'font-medium text-slate-700' : 'text-slate-500'}`}>{need}</td>
                      <td className="px-3 py-1.5">{note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {schoolIssued ? (
              <p className="text-xs text-slate-500 leading-relaxed">
                That is all the file needs. Your school admin can download the list of your students’ numbers for you
                from the Users page. Names are not read; the preview shows each student's name from their own account,
                so check it before you add. Older files with separate{' '}
                <code className="bg-slate-100 px-1 rounded text-[11px]">student_number</code> and{' '}
                <code className="bg-slate-100 px-1 rounded text-[11px]">lrn</code> columns still work.
              </p>
            ) : (
              /* Only a teacher a school issued has an admin (T-91): a solo
                 teacher's copy never mentions one. */
              <p className="text-xs text-slate-500 leading-relaxed">
                The Student ID Number decides the match. The preview shows each student's name from their own
                account, so check it before you add.
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Example</span>
              <button
                type="button"
                onClick={downloadTemplate}
                className="text-xs font-semibold text-blue-700 hover:text-blue-900 underline inline-flex items-center gap-1 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                Download Excel template
              </button>
            </div>
            <div className="rounded-lg border border-slate-200 overflow-x-auto">
              <table className={`w-full text-xs ${schoolIssued ? '' : 'min-w-[500px]'}`}>
                <thead>
                  <tr className="bg-slate-50 text-left text-slate-500">
                    {templateRows[0].map((h, i) => (
                      <th
                        key={h}
                        className={`px-3 py-2 font-medium border-b border-slate-200 ${i < templateRows[0].length - 1 ? 'border-r' : ''}`}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {templateRows.slice(1).map((row, rIdx) => (
                    <tr key={rIdx} className={`text-slate-600 ${rIdx % 2 === 1 ? 'bg-slate-50/60' : ''}`}>
                      {row.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className={`px-3 py-1.5 ${cIdx < row.length - 1 ? 'border-r border-slate-200' : ''}`}
                        >
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {error && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
          )}

          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,.csv,text/csv"
            onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
            className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-800 file:text-white file:px-4 file:py-2 file:font-medium hover:file:opacity-90 cursor-pointer"
          />
          {busy && !preview && (
            <p className="flex items-center gap-2 text-sm text-slate-400" role="status" aria-live="polite">
              <span
                className="h-4 w-4 rounded-full border-2 border-slate-300 border-t-indigo-600 animate-spin"
                aria-hidden="true"
              />
              {matchProgress.total > 0
                ? `Adding of students… ${matchProgress.done} of ${matchProgress.total}`
                : 'Adding of students…'}
            </p>
          )}

          {preview && (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center px-2.5 py-1 rounded-full font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                  {preview.matched.length} to add
                </span>
                {!schoolIssued && (
                  <span className="inline-flex items-center px-2.5 py-1 rounded-full font-medium bg-blue-50 text-blue-700 border border-blue-200">
                    {creatingCount} new account{creatingCount === 1 ? '' : 's'}
                  </span>
                )}
                <span className="inline-flex items-center px-2.5 py-1 rounded-full font-medium bg-amber-50 text-amber-700 border border-amber-200">
                  {preview.unmatched.length} {schoolIssued ? 'not found' : 'cannot be added'}
                </span>
                <span className="inline-flex items-center px-2.5 py-1 rounded-full font-medium bg-slate-100 text-slate-700 border border-slate-200">
                  {dupTotal} duplicate{dupTotal === 1 ? '' : 's'}
                  {dupTotal > 0 ? ` (${dupEnrolled} already enrolled, ${dupInFile} in file)` : ''}
                </span>
              </div>

              <div style={{ border: `1px solid ${line}`, borderRadius: 12, overflow: 'hidden', maxHeight: 240, overflowY: 'auto' }}>
                {preview.matched.map((m, idx) => {
                  const kept = String(m.account.middle_name ?? '').trim()
                  const saving = !kept && middleNamesToWrite([m]).length > 0
                  return (
                    <div key={`m${idx}`} className="flex justify-between" style={{ padding: '10px 14px', borderBottom: `1px solid ${line}`, fontSize: 13 }}>
                      <span style={{ color: ink }}>
                        {m.account.last_name}, {m.account.first_name}
                        {kept ? ` ${kept}` : saving ? ` ${m.middle_name.trim()}` : ''}
                        {displayIdentifier(m.account) && (
                          <span style={{ color: faint }}> · {displayIdentifier(m.account)}</span>
                        )}
                        {saving && <span style={{ color: faint }}> · middle name will be saved</span>}
                      </span>
                      <span style={{ color: blueText, fontWeight: 600 }}>will be added</span>
                    </div>
                  )
                })}
                {(preview.toCreate ?? []).map((c, idx) => (
                  <div key={`c${idx}`} className="flex justify-between gap-3" style={{ padding: '10px 14px', borderBottom: `1px solid ${line}`, fontSize: 13 }}>
                    <span style={{ color: ink }}>
                      {c.label}
                      {c.id && c.id !== c.label ? <span style={{ color: faint }}> · {c.id}</span> : null}
                    </span>
                    <span style={{ color: blueText, fontWeight: 600, textAlign: 'right' }}>new account, will be added</span>
                  </div>
                ))}
                {preview.already.map((a, idx) => (
                  <div key={`a${idx}`} className="flex justify-between gap-3" style={{ padding: '10px 14px', borderBottom: `1px solid ${line}`, fontSize: 13 }}>
                    {/* A file of IDs only labels the row by its ID, so name the
                        student from their account, as the "will be added" rows do. */}
                    <span style={{ color: muted }}>
                      {a.account?.last_name || a.account?.first_name
                        ? `${a.account.last_name ?? ''}, ${a.account.first_name ?? ''}`.replace(/^, |, $/g, '')
                        : a.label}
                    </span>
                    <span style={{ color: muted, fontWeight: 600, textAlign: 'right' }}>{a.reason || 'already in class'}</span>
                  </div>
                ))}
                {preview.unmatched.map((u, idx) => (
                  <div key={`u${idx}`} className="flex justify-between gap-3" style={{ padding: '10px 14px', borderBottom: `1px solid ${line}`, fontSize: 13 }}>
                    <span style={{ color: ink }}>
                      {u.label}
                      {/* A file of IDs only labels the row by its ID: say it once. */}
                      {u.id && u.id !== u.label ? <span style={{ color: faint }}> · {u.id}</span> : null}
                    </span>
                    <span style={{ color: red, fontWeight: 600, textAlign: 'right' }}>{u.reason}</span>
                  </div>
                ))}
              </div>

              {preview.unmatched.length > 0 && (
                <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 space-y-1.5">
                  <p>
                    {preview.unmatched.length} row{preview.unmatched.length === 1 ? '' : 's'} will not be
                    added, for the reason shown beside each.{' '}
                    {schoolIssued
                      ? 'Ask your school admin to create or re-enable those accounts, then upload this file again.'
                      : 'Fix those rows in the file, then upload it again.'}
                  </p>
                  {!schoolIssued && (
                    <Link to="/teacher/students" className="font-semibold underline">
                      Manage student accounts →
                    </Link>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={commit}
                disabled={busy || addingCount === 0}
                className="w-full rounded-lg px-4 py-2 font-medium transition hover:brightness-110 disabled:opacity-40"
                style={{ background: '#0E2A5C', color: '#FAFAF6', border: 'none', cursor: 'pointer' }}
              >
                {busy
                  ? (addProgress.total > 0 ? `Creating accounts… ${addProgress.done} of ${addProgress.total}` : 'Adding…')
                  : `Add ${addingCount} student${addingCount === 1 ? '' : 's'} to class`}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-lg border border-slate-300 px-4 py-2 text-slate-600 hover:bg-slate-50"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

// --- navy+gold Overview surface (matches the DC mock: stat cards + roster) ---

// Shared modal chrome for the roster dialogs (navy+gold, matches PostModal).
const overlayStyle = { position: 'fixed', inset: 0, background: 'rgba(14,23,51,0.55)', backdropFilter: 'blur(3px)', WebkitBackdropFilter: 'blur(3px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 24 }
const cardStyle = { width: '100%', maxWidth: 560, background: '#FFFFFF', borderRadius: 20, boxShadow: '0 40px 80px -20px rgba(14,42,92,0.45)', overflow: 'hidden', display: 'flex', flexDirection: 'column', maxHeight: '90vh' }
const modalHeaderStyle = { padding: '22px 28px 18px', borderBottom: '1px solid rgba(14,42,92,0.07)', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }
const modalTitle = { ...serif, fontSize: 24, margin: 0, color: ink, flex: 1 }
const closeBtn = { display: 'grid', placeItems: 'center', width: 32, height: 32, borderRadius: 8, background: 'transparent', border: 'none', color: faint, cursor: 'pointer' }
const modalBodyStyle = { padding: '22px 28px', overflowY: 'auto' }
const modalFooterStyle = { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 12, padding: '16px 28px', borderTop: '1px solid rgba(14,42,92,0.07)', background: 'rgba(14,42,92,0.02)', flexShrink: 0 }
const labelStyle = { display: 'block', fontSize: 13, fontWeight: 600, color: ink, marginBottom: 7 }
const optHint = { color: faint, fontWeight: 400 }
const fieldStyle = { width: '100%', padding: '11px 13px', fontSize: 14, fontFamily: sans, color: ink, background: '#FFFFFF', border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 10, transition: 'border-color 0.15s, box-shadow 0.15s' }
const alertStyle = { fontSize: 13, color: red, background: 'rgba(192,57,43,0.07)', border: '1px solid rgba(192,57,43,0.3)', borderRadius: 10, padding: '10px 12px' }
const codeStyle = { ...mono, background: 'rgba(14,42,92,0.06)', padding: '1px 5px', borderRadius: 5, fontSize: 12, color: navy }
const btnModalPrimary = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '12px 22px', fontSize: 14, fontWeight: 700, fontFamily: sans, color: '#FAFAF6', background: navy, border: 'none', borderRadius: 10, cursor: 'pointer', boxShadow: `0 3px 0 ${navyDeep}` }
const btnModalGhost = { padding: '12px 22px', fontSize: 14, fontWeight: 600, fontFamily: sans, color: '#3A4A6B', background: '#FFFFFF', border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 10, cursor: 'pointer' }

const th = { padding: '12px 18px', fontSize: 11, fontWeight: 700, color: muted, letterSpacing: '0.06em', textTransform: 'uppercase', whiteSpace: 'nowrap' }
const td = { padding: '14px 18px', fontSize: 14, color: ink, verticalAlign: 'middle' }
const btnGhost = { display: 'inline-flex', alignItems: 'center', gap: 7, padding: '10px 15px', fontSize: 13, fontWeight: 600, fontFamily: sans, color: navy, background: '#FFFFFF', border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 10, cursor: 'pointer' }
const btnPrimary = { display: 'inline-flex', alignItems: 'center', gap: 8, padding: '10px 15px', fontSize: 13, fontWeight: 700, fontFamily: sans, color: '#FAFAF6', background: navy, border: 'none', borderRadius: 10, cursor: 'pointer', boxShadow: `0 2px 0 ${navyDeep}` }
const btnDanger = { display: 'inline-flex', alignItems: 'center', gap: 7, padding: '10px 15px', fontSize: 13, fontWeight: 600, fontFamily: sans, color: red, background: '#FFFFFF', border: '1.5px solid rgba(192,57,43,0.3)', borderRadius: 10, cursor: 'pointer' }

const PILL_TONES = {
  green: { fg: green, bg: 'rgba(31,138,91,0.10)', border: 'rgba(31,138,91,0.4)' },
  gray: { fg: muted, bg: 'rgba(14,42,92,0.06)', border: 'rgba(14,42,92,0.15)' },
  gold: { fg: goldDeep, bg: 'rgba(245,197,24,0.18)', border: 'rgba(245,197,24,0.55)' },
  blue: { fg: blueText, bg: 'rgba(63,169,245,0.12)', border: 'rgba(63,169,245,0.45)' },
}
function pillStyle(tone) {
  const m = PILL_TONES[tone] ?? PILL_TONES.gray
  return { display: 'inline-block', padding: '4px 11px', fontSize: 11, fontWeight: 700, borderRadius: 999, color: m.fg, background: m.bg, border: `1px solid ${m.border}`, whiteSpace: 'nowrap' }
}
const statusTone = (status) => (status === 'mastered' ? 'blue' : status === 'needs_remediation' ? 'gold' : 'green')

/* Owner, 2026-12-09: the "Download logins" list the Add / bulk-upload notice
   offers once, on demand for the whole class. Individual teachers only -- a
   school's students get their sign-in details from the school admin, and the
   endpoint refuses a school teacher the same way. The temporary password
   comes from the server (GET /api/classes/{id}/students/credentials), never
   from this bundle, and only for a student who has not yet chosen their own. */
export function ClassLoginsButton({ classId, classLabel, disabled }) {
  const { profile } = useAuth()
  const [busy, setBusy] = useState(false)
  if (accountKind(profile) === 'school') return null

  async function download() {
    setBusy(true)
    try {
      const res = await api(`/api/classes/${classId}/students/credentials`)
      const students = res.students ?? []
      if (!students.length) {
        toast.info('No student accounts in this class yet.')
        return
      }
      downloadCsv(
        stampedName(`${String(classLabel || 'class').replace(/[^\w-]+/g, '-')}-student-logins`),
        [
          ['last_name', 'first_name', 'middle_name', 'student_number', 'login', 'temporary_password'],
          ...students.map((s) => [
            s.last_name, s.first_name, s.middle_name, s.student_number, s.login,
            s.temporary_password ?? 'Already changed by the student',
          ]),
        ],
      )
      const changed = students.filter((s) => s.password_changed).length
      toast.success(
        `Logins for ${students.length} student${students.length === 1 ? '' : 's'} downloaded.` +
          (changed ? ` ${changed} already chose their own password, so theirs is not in the file.` : '') +
          ' Hand each student their login directly; nothing is emailed.',
      )
    } catch (err) {
      toast.error(err.message || 'The logins could not be downloaded. Try again in a moment.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      type="button"
      onClick={download}
      disabled={busy || disabled}
      title="Download each student's login and temporary password as a CSV file"
      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
    >
      <FileText className="w-4 h-4" aria-hidden="true" />
      {busy ? 'Preparing…' : 'Download Logins'}
    </button>
  )
}

export default function ClassDetailPage() {
  const { classId } = useParams()
  const queryClient = useQueryClient()
  const [modal, setModal] = useState(null) // 'add' | 'csv' | student object
  const [error, setError] = useState(null)
  const fail = failWith(setError)
  const [rosterSearch, setRosterSearch] = useState('')
  const [rosterFilter, setRosterFilter] = useState('all')
  const [rosterSort, setRosterSort] = useState('az')
  const [accountBusy, setAccountBusy] = useState(null)
  const [dropBusy, setDropBusy] = useState(null)
  const [notice, setNotice] = useState(null)

  const { data, isLoading, isError } = useQuery({
    queryKey: ['class-detail', classId],
    queryFn: async () => {
      // Firestore-primary: read the class doc + roster (student fields live on
      // the users docs, written by the Add/Edit roster modals). No backend.
      const snap = await getDoc(doc(db, 'classes', classId))
      if (!snap.exists()) throw new Error('Class not found')
      const clazz = { id: snap.id, ...snap.data() }
      const ids = clazz.student_ids ?? []
      const users = ids.length ? await fetchUsersByIds(ids) : []
      const students = users
        .map((u) => ({
          ...u,
          student_id: u.id,
          enrollment_status: u.enrollment_status ?? 'AC',
          status: u.status ?? 'active',
        }))
        .sort((a, b) =>
          `${a.last_name} ${a.first_name}`.localeCompare(`${b.last_name} ${b.first_name}`),
        )
      return { clazz, students, summary: { total: students.length } }
    },
  })

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['class-detail', classId] })
    setModal(null)
  }

  /**
   * Enable or disable a student's account from the roster.
   *
   * Both halves are required. users/{uid}.status keeps them out of the app --
   * the backend rejects any request from a non-active user -- but Firebase Auth
   * still accepts their password, so status alone leaves a working login.
   * setAccountDisabled is what actually closes it, and it revokes live sessions
   * rather than waiting for the token to expire.
   *
   * The order is chosen so a half-completed change fails CLOSED:
   *   disabling -> Auth first, so a failure after it leaves them locked out but
   *                still shown as active (safe, and visibly wrong)
   *   enabling  -> status first, so a failure after it leaves them still unable
   *                to sign in rather than signed in with no access
   */
  async function handleToggleAccount(s) {
    const currentlyActive = (s.status ?? 'active') === 'active'
    const who = `${s.first_name} ${s.last_name}`.trim()
    const ask = currentlyActive
      ? {
          title: `Disable ${who}'s account?`,
          /* Says the cross-class consequence BEFORE the decision. The exact
             count only comes back from the disable call itself, so the dialog
             states the possibility and the banner below states the number --
             a tester met the number first and had already committed by then.
             It also names Remove, the class-scoped action people reach here
             looking for. */
          message:
            'They are signed out immediately and cannot log in until you re-enable it. ' +
            'They stay on this roster.\n\n' +
            'This switches off their sign-in everywhere, not just here: if they are also ' +
            'enrolled in another teacher’s class, it signs them out of that too.\n\n' +
            'To take them off this class only, use Remove instead — their account is untouched.',
          confirmLabel: 'Disable Account',
          tone: 'danger',
        }
      : {
          title: `Re-enable ${who}'s account?`,
          message: 'They will be able to sign in again straight away.',
          confirmLabel: 'Re-enable',
        }
    if (!(await confirmDialog(ask))) return

    setAccountBusy(s.id)
    fail(null)
    setNotice(null)
    try {
      let result
      if (currentlyActive) {
        result = await setAccountDisabled(s.id, true)
        await updateDoc(doc(db, 'users', s.id), { status: 'inactive' })
      } else {
        await updateDoc(doc(db, 'users', s.id), { status: 'active' })
        result = await setAccountDisabled(s.id, false)
      }
      queryClient.invalidateQueries({ queryKey: ['class-detail', classId] })

      /* Disabling is an ACCOUNT action, not a class one: it signs them out of
         the whole platform. The confirm dialog has already warned that this may
         reach other teachers' classes; the count the backend returns can only
         be known after the call, so this confirms the number rather than
         breaking the news. */
      if (currentlyActive && result?.also_enrolled_elsewhere > 0) {
        setNotice(
          `${who} is also enrolled in ${result.also_enrolled_elsewhere} class(es) taught by ` +
            'someone else. Disabling the account signs them out of those too.',
        )
      }
    } catch (err) {
      /* The Firestore write and the Auth call are separate, so say which half
         failed -- one of them may already have gone through. */
      if (err.code === 'not_on_your_roster') {
        fail(`${who} is not in any of your classes, so you cannot change their login.`)
      } else if (err.status === 403) {
        fail(
          `Could not change ${who}'s login: ${err.message}. Their roster status was not changed.`,
        )
      } else if (err.code === 'no_auth_account') {
        fail(
          `${who} has no sign-in account yet — they were added to the roster but have never ` +
            'signed up, so there is no login to disable.',
        )
      } else {
        fail(err.message)
      }
      queryClient.invalidateQueries({ queryKey: ['class-detail', classId] })
    } finally {
      setAccountBusy(null)
    }
  }

  /**
   * Disable or enable a student for THIS class only (T-70).
   *
   * Writes classes/{id}.dropped_student_ids -- a per-class array, not the
   * account. student_ids is never touched, so the roster, the record and
   * teacher_ids stay exactly as they are; a dropped student keeps their seat
   * and their grades. The class owner may write any class field except
   * student_ids/teacher_id (firestore.rules), so this goes straight to
   * Firestore rather than through Flask, the way the roster's other fields
   * already do.
   */
  async function handleToggleDropped(s) {
    const dropped = isDroppedFromClass(clazz, s.id)
    const who = `${s.first_name} ${s.last_name}`.trim()
    const ask = dropped
      ? {
          title: `Enable ${who} on this class?`,
          message: 'They can take quizzes, hand in work and open contests again.',
          confirmLabel: 'Enable',
        }
      : {
          title: `Disable ${who} on this class?`,
          message:
            'They stay on this roster and keep their grades — this only affects this class. ' +
            'They can still open the class and see their grades and materials, but cannot take ' +
            'quizzes, hand in work or open a contest until you enable them again.\n\n' +
            'Their sign-in is untouched: to switch off their account everywhere, use ' +
            '"Disable sign-in" inside View or Edit instead.',
          confirmLabel: 'Disable',
          tone: 'danger',
        }
    if (!(await confirmDialog(ask))) return
    setDropBusy(s.id)
    fail(null)
    try {
      await updateDoc(doc(db, 'classes', classId), {
        dropped_student_ids: dropped ? arrayRemove(s.id) : arrayUnion(s.id),
      })
      queryClient.invalidateQueries({ queryKey: ['class-detail', classId] })
    } catch (err) {
      fail(err.message)
    } finally {
      setDropBusy(null)
    }
  }

  if (isLoading) return <SkeletonTable rows={8} cols={6} label="Loading roster" />
  if (isError || !data) return <p className="text-red-600">Class not found.</p>

  const { clazz, students } = data
  const maxStudents = clazz.max_students ?? 0
  // T-92: a class whose roster already exceeds its own cap (most likely the
  // cap was lowered under it, since both add paths refuse the other
  // direction) used to read as a neutral fact here. Nothing else on this
  // page acts on it -- the roster is never trimmed automatically.
  const isOverCapacity = maxStudents > 0 && students.length > maxStudents
  const programs = programSuggestions(students, clazz)
  // T-70: Active (AC) / Inactive (IN) here read dropped_student_ids, the
  // class-scoped Disable, not the enrollment_status select -- that field
  // keeps its own academic-office meaning and its own column below.
  const activeCount = students.filter((s) => !isDroppedFromClass(clazz, s.id)).length
  const inactiveCount = students.length - activeCount

  const filteredStudents = students
    .filter((s) => {
      const name = `${s.last_name ?? ''} ${s.first_name ?? ''}`.toLowerCase()
      const matchSearch = !rosterSearch ||
        name.includes(rosterSearch.toLowerCase()) ||
        (s.email ?? '').toLowerCase().includes(rosterSearch.toLowerCase())
      const dropped = isDroppedFromClass(clazz, s.id)
      const prog = s.status ?? 'active'
      const matchFilter =
        rosterFilter === 'all' ||
        (rosterFilter === 'AC' && !dropped) ||
        (rosterFilter === 'IN' && dropped) ||
        (rosterFilter === 'needs_remediation' && prog === 'needs_remediation') ||
        (rosterFilter === 'mastered' && prog === 'mastered')
      return matchSearch && matchFilter
    })
    .sort((a, b) => {
      const nameA = `${a.last_name ?? ''} ${a.first_name ?? ''}`.toLowerCase()
      const nameB = `${b.last_name ?? ''} ${b.first_name ?? ''}`.toLowerCase()
      return rosterSort === 'az' ? nameA.localeCompare(nameB) : nameB.localeCompare(nameA)
    })

  return (
    <div>
      {/* Stat cards (matches the DC mock's Overview) */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <MetricCard label="Students" value={students.length} Icon={Users} tint="rgba(14,42,92,0.07)" iconColor={navy} />
        <MetricCard label="Active (AC)" value={activeCount} valueColor={green} Icon={Check} tint="rgba(31,138,91,0.1)" iconColor={green} />
        <MetricCard label="Inactive (IN)" value={inactiveCount} Icon={Clock} tint="rgba(245,197,24,0.15)" iconColor={goldDeep} />
        <MetricCard
          label="Capacity"
          value={
            <>
              {students.length} <span style={{ color: '#9AA6BD' }}>/ {maxStudents || '—'}</span>
            </>
          }
          sub={isOverCapacity ? 'over its maximum — raise the limit or move students' : 'students enrolled'}
          Icon={Layers}
          tint="rgba(63,169,245,0.13)"
          iconColor={blueText}
          valueColor={isOverCapacity ? red : undefined}
          highlight={isOverCapacity}
        />
      </div>

      {clazz.syllabus_file && (
        <a
          href={clazz.syllabus_file.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 mt-4 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium hover:border-slate-300"
          style={{ color: '#0E2A5C' }}
        >
          📄 Syllabus file: {clazz.syllabus_file.name}
        </a>
      )}

      {error && (
        <p role="alert" className="mt-4" style={{ fontSize: 13, color: red, background: 'rgba(192,57,43,0.07)', border: '1px solid rgba(192,57,43,0.3)', borderRadius: 10, padding: '10px 12px' }}>{error}</p>
      )}

      {notice && (
        <p role="status" className="mt-4" style={{ fontSize: 13, color: goldDeep, background: 'rgba(212,160,23,0.10)', border: '1px solid rgba(212,160,23,0.35)', borderRadius: 10, padding: '10px 12px' }}>{notice}</p>
      )}

      <div className="bg-white rounded-xl border border-slate-200 mt-6 overflow-x-auto">
        <div className="px-5 py-4 border-b border-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h3 className="font-semibold text-slate-800">
              Roster <span className="text-sm font-normal text-slate-400">· {students.length} student{students.length === 1 ? '' : 's'}</span>
            </h3>
            <div className="flex items-center gap-2">
              <ClassLoginsButton
                classId={classId}
                classLabel={clazz.subject_code ? `${clazz.subject_code}${clazz.section ? ` ${clazz.section}` : ''}` : clazz.subject || clazz.section || classId}
                disabled={students.length === 0}
              />
              <button
                onClick={() => setModal('add')}
                className="rounded-lg px-4 py-2 text-sm font-medium transition hover:brightness-110" style={{ background: '#0E2A5C', color: '#FAFAF6', border: 'none', cursor: 'pointer' }}
              >
                Add Student
              </button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              placeholder="Search by name or email…"
              value={rosterSearch}
              onChange={(e) => setRosterSearch(e.target.value)}
              className="flex-1 min-w-48 rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#0E2A5C]/40"
            />
            <select
              value={rosterFilter}
              onChange={(e) => setRosterFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#0E2A5C]/40"
            >
              <option value="all">All Students</option>
              <option value="AC">Active (AC)</option>
              <option value="IN">Inactive (IN)</option>
              <option value="needs_remediation">Needs Remediation</option>
              <option value="mastered">Mastered</option>
            </select>
            {/* T-134 (triplecookiemonster-176, -177): label and option text
                only -- rosterSort's values (az/za) and behaviour are unchanged. */}
            <label className="flex items-center gap-1.5 text-sm text-slate-500">
              Sort by:
              <select
                value={rosterSort}
                onChange={(e) => setRosterSort(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#0E2A5C]/40"
              >
                <option value="az">Alphabetical</option>
                <option value="za">Z → A</option>
              </select>
            </label>
          </div>
        </div>
        {students.length === 0 ? (
          <div style={{ padding: '56px 24px', textAlign: 'center', color: faint, fontSize: 14 }}>
            No students yet. Add them by ID or email, or upload a CSV roster.
          </div>
        ) : filteredStudents.length === 0 ? (
          <p className="p-8 text-center text-slate-400">No students match your search or filter.</p>
        ) : (
          /* min-w so the columns keep their widths and scroll, rather than
             crushing into each other on a phone. */
          <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="text-left text-slate-700 border-b border-slate-100">
                <th className="px-5 py-2.5 font-semibold">ID No.</th>
                <th className="px-5 py-2.5 font-semibold">Name</th>
                <th className="px-5 py-2.5 font-semibold">Program / Year</th>
                <th className="px-5 py-2.5 font-semibold">Remarks</th>
                <th className="px-5 py-2.5 font-semibold">Status</th>
                {/* T-62: View · Edit · Disable per row — Remove dropped (owner's word, dawny808-89) */}
                <th className="px-5 py-2.5 font-semibold text-center">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredStudents.map((s) => {
                const status = s.status ?? 'active'
                const dropped = isDroppedFromClass(clazz, s.id)
                const courseYear = [s.course, s.year_level].filter(Boolean).join(' · ')
                return (
                  <tr key={s.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60" style={dropped ? { opacity: 0.55 } : undefined}>
                    <td className="px-5 py-3 text-slate-600 font-mono text-xs">{s.student_number ?? '—'}</td>
                    <td className="px-5 py-3">
                      <p className="font-medium text-slate-700">
                        {s.last_name}, {s.first_name}
                        {s.middle_name ? ` ${s.middle_name}` : ''}
                      </p>
                      {/* T-121 (triplecookiemonster-152): this used to print
                          {s.email} bare, which could be the synthetic
                          ...@activklass.internal address -- invented only so
                          Firebase Auth can key a login-ID account, and it
                          receives no mail. The ID No. column already shows
                          the identifier, so nothing is shown here instead. */}
                      {/* T-50: a student without a birthdate cannot set up
                          guardian access, and their profile tells them to ask
                          their teacher. Opens Edit, where the field is. */}
                      {!s.birthdate && (
                        <button
                          type="button"
                          onClick={() => setModal({ student: s, mode: 'edit' })}
                          title="Needed before the student can set up guardian access. Click to add it."
                          className="mt-1 rounded-full px-2 py-0.5 text-[11px] font-semibold hover:brightness-95"
                          style={{ color: goldDeep, background: 'rgba(245,197,24,0.16)', border: 'none', cursor: 'pointer' }}
                        >
                          no birthdate
                        </button>
                      )}
                    </td>
                    <td className="px-5 py-3 text-slate-600">{courseYear || '—'}</td>
                    <td className="px-5 py-3 text-slate-600">{s.remarks ?? '—'}</td>
                    <td className="px-5 py-3">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${dropped ? STATUS_STYLE.inactive : STATUS_STYLE[status]}`}>
                        {/* T-70: Disabled here means dropped from THIS class,
                            not the account -- STATUS_LABELS' fallback for the
                            account values ('inactive', 'pending') still backs
                            the account-level Disable inside the modal. */}
                        {dropped ? 'Disabled' : (STATUS_LABELS[status] ?? ACCOUNT_STATUS_LABELS[status] ?? status)}
                      </span>
                    </td>
                    {/* T-62: View opens the same modal read-only; Edit opens it live. Remove is gone.
                        T-70: Disable/Enable here is class-scoped (dropped_student_ids); the
                        account-level switch moved inside the View/Edit modal. */}
                    <td className="px-5 py-3 text-center">
                      <div className="flex items-center justify-center gap-3">
                        <button
                          onClick={() => setModal({ student: s, mode: 'view' })}
                          className="text-xs font-medium hover:underline"
                          style={{ color: '#0E2A5C' }}
                        >
                          View
                        </button>
                        <button
                          onClick={() => setModal({ student: s, mode: 'edit' })}
                          className="text-xs font-medium hover:underline"
                          style={{ color: '#0E2A5C' }}
                        >
                          Edit
                        </button>
                        <button
                          onClick={() => handleToggleDropped(s)}
                          disabled={dropBusy === s.id}
                          className="text-xs font-medium hover:underline disabled:opacity-50 disabled:cursor-not-allowed"
                          style={{ color: dropped ? green : goldDeep }}
                        >
                          {dropBusy === s.id ? 'Working…' : dropped ? 'Enable' : 'Disable'}
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          </div>
        )}
      </div>

      {modal === 'add' && (
        <AddStudentModal
          classId={classId}
          clazz={clazz}
          programs={programs}
          enrolledIds={clazz.student_ids ?? []}
          maxStudents={clazz.max_students ?? 0}
          onClose={() => setModal(null)}
          onDone={refresh}
          onBulkUpload={() => setModal('csv')}
        />
      )}
      {modal === 'csv' && (
        <CsvUploadModal
          classId={classId}
          classTitle={clazz.subject_code ? `${clazz.subject_code}${clazz.section ? ` · ${clazz.section}` : ''}` : clazz.subject || clazz.section || clazz.id}
          clazz={clazz}
          enrolledIds={clazz.student_ids ?? []}
          maxStudents={clazz.max_students ?? 0}
          onClose={() => setModal(null)}
          onDone={refresh}
        />
      )}
      {modal && typeof modal === 'object' && (
        <EditStudentModal
          student={modal.student}
          mode={modal.mode}
          classId={classId}
          clazz={clazz}
          programs={programs}
          onClose={() => setModal(null)}
          onDone={refresh}
          onToggleAccount={handleToggleAccount}
          accountBusy={accountBusy === modal.student.id}
        />
      )}
    </div>
  )
}

/**
 * Replays register.jsx's Firestore writes, in order and in the exact shape it
 * sends them, against the real firestore.rules in the emulator. Testers saw
 * "Your account was created, but we could not finish setting it up.
 * (Reference: permission-denied)": a write AFTER createUserWithEmailAndPassword
 * was refused. Each case here is one registration path, including the retry
 * that signs an existing Auth user back in to finish the same account.
 *
 * Runs under `npm run test:rules` (needs the emulator + Java).
 */
import { readFileSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing'
import { Timestamp, addDoc, collection, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore'

const RULES_PATH = process.env.ACTIVKLASS_RULES_PATH || fileURLToPath(
  new URL('../../../activklass-backend/firestore.rules', import.meta.url),
)

const UID = 'registrant-1'
const EMAIL = 'new.teacher@school.edu'
let testEnv

const db = () => testEnv.authenticatedContext(UID, { email: EMAIL }).firestore()

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'activklass-registration-rules-test', // own project: clearFirestore must not wipe another rules file's data mid-run
    firestore: { rules: readFileSync(RULES_PATH, 'utf8'), host: '127.0.0.1', port: 8080 },
  })
})
afterAll(async () => { await testEnv?.cleanup() })
beforeEach(async () => {
  await testEnv.clearFirestore()
  await testEnv.withSecurityRulesDisabled(async (admin) => {
    await setDoc(doc(admin.firestore(), 'school_directory', 'ucm'), {
      name: 'University of Cebu Main', abbreviation: 'UCM', created_by: 'someone', created_at: new Date(),
    })
  })
})

const details = (school) => ({
  first_name: 'Juan', last_name: 'Dela Cruz', phone: '09171234567',
  school_name: school.name, school_type: 'private', academic_calendar: 'semestral',
})

// register.jsx step 3: addSchoolToDirectory
async function addSchool(fs) {
  await setDoc(doc(fs, 'school_directory', 'nhs'), {
    name: 'New High School', abbreviation: 'NHS', created_by: UID, created_at: serverTimestamp(),
  })
  return { id: 'nhs', name: 'New High School', abbreviation: 'NHS' }
}

// register.jsx step 4: the institution request
function writeRequest(fs, school) {
  return addDoc(collection(fs, 'subscription_requests'), {
    ...details(school), position: 'admin', uid: UID, email: EMAIL,
    school_abbr: school.abbreviation, school_year: '2026-2027',
    teacher_seats: 20, students_per_teacher: 120, student_seats: 2400,
    payment_option: 'full', status: 'pending', created_at: serverTimestamp(),
  })
}

// register.jsx step 5: the profile
function writeProfile(fs, school, kind, idOverrides = {}) {
  const profile = details(school)
  delete profile.school_name // register.jsx drops it from the profile
  return setDoc(doc(fs, 'users', UID), {
    ...profile, position: kind === 'institution' ? 'admin' : 'teacher', email: EMAIL, role: 'teacher',
    teaching_school_id: school.id, teaching_school_name: school.name,
    ...(kind === 'institution'
      ? { school_request_pending: true }
      : {
          subscription_status: 'trial', trial_ends_at: Timestamp.fromDate(new Date('2027-01-08')),
          student_seats: 40, verification_status: 'pending', verification_id_type: 'school_id',
          verification_id_number: 'T-2024-018', verification_id_link: 'https://drive.google.com/x',
          verification_submitted_at: serverTimestamp(), ...idOverrides,
        }),
    created_at: serverTimestamp(),
  })
}

const PICKED = { id: 'ucm', name: 'University of Cebu Main', abbreviation: 'UCM' }

describe('register.jsx write sequence against firestore.rules', () => {
  it('individual, school picked from the directory', async () => {
    const fs = db()
    await assertSucceeds(getDoc(doc(fs, 'school_directory', 'ucm')))
    await assertSucceeds(writeProfile(fs, PICKED, 'individual'))
  })

  it('individual, new school added to the directory', async () => {
    const fs = db()
    const school = await assertSucceeds(addSchool(fs)).then(() => ({ id: 'nhs', name: 'New High School', abbreviation: 'NHS' }))
    await assertSucceeds(writeProfile(fs, school, 'individual'))
  })

  it('institution, school picked from the directory', async () => {
    const fs = db()
    await assertSucceeds(writeRequest(fs, PICKED))
    await assertSucceeds(writeProfile(fs, PICKED, 'institution'))
  })

  it('institution, new school added to the directory', async () => {
    const fs = db()
    const school = await addSchool(fs)
    await assertSucceeds(writeRequest(fs, school))
    await assertSucceeds(writeProfile(fs, school, 'institution'))
  })

  it('retry: the existing Auth user reads its (missing) profile and finishes', async () => {
    const fs = db()
    // First run added the school and the request, then the profile write died.
    const school = await addSchool(fs)
    await writeRequest(fs, school)
    // Second run, same account: getDoc(users/uid), then the same writes.
    await assertSucceeds(getDoc(doc(fs, 'users', UID)))
    await assertSucceeds(writeRequest(fs, school))
    await assertSucceeds(writeProfile(fs, school, 'institution'))
  })
})

describe('the ID number a self-registering teacher gives (verificationIdOk)', () => {
  const bad = [
    ['an empty school ID', { verification_id_number: '' }],
    ['a school ID with no digits', { verification_id_number: 'abcdef' }],
    ['a two-character school ID', { verification_id_number: '12' }],
    ['a school ID with spaces', { verification_id_number: '20 24' }],
    ['a 41-character school ID', { verification_id_number: '1'.repeat(41) }],
    ['a PRC licence that is not 7 digits', { verification_id_type: 'prc', verification_id_number: '123456' }],
    ['an unknown ID type', { verification_id_type: 'passport', verification_id_number: 'P1234567' }],
  ]
  for (const [label, override] of bad) {
    it(`refuses ${label} at sign-up`, async () => {
      await assertFails(writeProfile(db(), PICKED, 'individual', override))
    })
  }

  it('accepts a 7-digit PRC licence', async () => {
    await assertSucceeds(writeProfile(db(), PICKED, 'individual',
      { verification_id_type: 'prc', verification_id_number: '1234567' }))
  })

  it('judges a resubmitted ID, and leaves other self-edits alone', async () => {
    const fs = db()
    await writeProfile(fs, PICKED, 'individual')
    await assertFails(updateDoc(doc(fs, 'users', UID), { verification_id_number: 'abc' }))
    await assertSucceeds(updateDoc(doc(fs, 'users', UID), { verification_id_number: 'EMP-0042' }))
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await updateDoc(doc(admin.firestore(), 'users', UID), { verification_id_number: 'legacy value' })
    })
    await assertSucceeds(updateDoc(doc(fs, 'users', UID), { phone: '09181234567' }))
  })
})

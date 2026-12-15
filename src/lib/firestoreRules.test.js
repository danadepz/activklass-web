/**
 * Security-rule tests for `quiz_attempts`, run against the real rules engine.
 *
 * These do not run with `npm run test` — they need the Firestore emulator, so
 * they live behind `npm run test:rules`, which starts it for them. Everything
 * else in this directory is pure and needs nothing.
 *
 * Why they exist: the attempt-lifecycle work widened `allow update` so a
 * student can finish the sitting they started. Before that, students could
 * only ever create an attempt, so the blast radius of a mistake in this rule
 * was zero. It is not zero now — the same clause, written slightly too loosely,
 * would let a student rewrite a submitted score, move an attempt onto another
 * student, or push their own deadline forward. Reading the rule and agreeing
 * it looks right is not evidence; running it is.
 *
 * The rules file is read from activklass-backend, which is the deployed source
 * of truth. If it moves, this fails loudly rather than silently testing
 * nothing.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing'
import { arrayRemove, arrayUnion, collection, deleteDoc, deleteField, doc, documentId, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore'
import { buildAuditEvent, writeAttendanceDays } from './attendanceAudit'
import { studentAnnouncementsQuery } from './studentAnnouncements'
import { fetchExcusalEvents, fetchMyExcusals, setQuizExcusal } from './quizExcusals'

// ACTIVKLASS_RULES_PATH lets a reviewer point this suite at a modified copy of
// the rules to prove a test actually discriminates — run it against the rules
// as they were before a fix and the new cases must go red. Unset in normal use,
// so the default stays the deployed source of truth below.
const RULES_PATH = process.env.ACTIVKLASS_RULES_PATH || fileURLToPath(
  new URL('../../../activklass-backend/firestore.rules', import.meta.url),
)

const STUDENT = 'student-1'
const OTHER_STUDENT = 'student-2'
const TEACHER = 'teacher-1'
const ADMIN = 'admin-1'
const OTHER_ADMIN = 'admin-2'

let testEnv

/** A signed-in context whose users/{uid} document carries the given role. */
function ctx(uid, claims = {}) {
  return testEnv.authenticatedContext(uid, claims).firestore()
}

/**
 * Seed the role documents the rules read.
 *
 * `isStudent()` / `isTeacher()` resolve the caller's role by reading
 * users/{uid}, so without these every request is denied for the wrong reason
 * and the tests would pass while proving nothing.
 */
async function seedRoles() {
  await testEnv.withSecurityRulesDisabled(async (admin) => {
    const db = admin.firestore()
    // Since 2026-08-31 a teacher acts only on the students they handle:
    // TEACHER owns class-1 (the class every seeded attempt names) with both
    // students on it, and each student carries the server-written
    // teacher_ids the rules read. Without this, every "the teacher can"
    // test below would be denied for the wrong reason.
    await setDoc(doc(db, 'users', STUDENT), { role: 'student', first_name: 'A', last_name: 'B', teacher_ids: [TEACHER] })
    await setDoc(doc(db, 'users', OTHER_STUDENT), { role: 'student', first_name: 'C', last_name: 'D', teacher_ids: [TEACHER] })
    await setDoc(doc(db, 'users', TEACHER), { role: 'teacher', first_name: 'T', last_name: 'R' })
    await setDoc(doc(db, 'classes', 'class-1'), { teacher_id: TEACHER, student_ids: [STUDENT, OTHER_STUDENT] })
  })
}

/** An open attempt belonging to STUDENT, written past the rules. */
async function seedAttempt(id, overrides = {}) {
  await testEnv.withSecurityRulesDisabled(async (admin) => {
    await setDoc(doc(admin.firestore(), 'quiz_attempts', id), {
      quiz_id: 'quiz-1',
      class_id: 'class-1',
      student_id: STUDENT,
      attempt_number: 1,
      status: 'in_progress',
      started_at: new Date('2026-04-10T09:00:00Z'),
      expires_at_ms: 1_775_811_600_000,
      reopen_count: 0,
      focus_events: [],
      ...overrides,
    })
  })
}

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'activklass-rules-test',
    firestore: {
      rules: readFileSync(RULES_PATH, 'utf8'),
      host: '127.0.0.1',
      port: 8080,
    },
  })
})

afterAll(async () => {
  await testEnv?.cleanup()
})

beforeEach(async () => {
  await testEnv.clearFirestore()
  await seedRoles()
})

describe('quiz_attempts · creating an attempt (G7-14 trust boundary)', () => {
  it('lets a student open an attempt under their own uid in progress', async () => {
    await assertSucceeds(
      setDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1'), {
        quiz_id: 'quiz-1',
        student_id: STUDENT,
        status: 'in_progress',
      }),
    )
  })

  it('refuses an attempt opened under someone else', async () => {
    await assertFails(
      setDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1'), {
        quiz_id: 'quiz-1',
        student_id: OTHER_STUDENT,
        status: 'in_progress',
      }),
    )
  })

  it('refuses an attempt created with forged status submitted or graded (G7-14)', async () => {
    await assertFails(
      setDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a-forged-1'), {
        quiz_id: 'quiz-1',
        student_id: STUDENT,
        status: 'submitted',
      }),
    )
    await assertFails(
      setDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a-forged-2'), {
        quiz_id: 'quiz-1',
        student_id: STUDENT,
        status: 'graded',
      }),
    )
  })

  it('refuses an attempt created with authoritative total_score or score (G7-14)', async () => {
    await assertFails(
      setDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a-score-1'), {
        quiz_id: 'quiz-1',
        student_id: STUDENT,
        status: 'in_progress',
        total_score: 100,
      }),
    )
    await assertFails(
      setDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a-score-2'), {
        quiz_id: 'quiz-1',
        student_id: STUDENT,
        status: 'in_progress',
        score: 100,
      }),
    )
  })

  it('refuses an attempt created with authoritative per_question or timestamps (G7-14)', async () => {
    await assertFails(
      setDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a-pq-1'), {
        quiz_id: 'quiz-1',
        student_id: STUDENT,
        status: 'in_progress',
        per_question: [{ id: 'q1', correct: true, earned: 10 }],
      }),
    )
    await assertFails(
      setDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a-ts-1'), {
        quiz_id: 'quiz-1',
        student_id: STUDENT,
        status: 'in_progress',
        submitted_at: serverTimestamp(),
      }),
    )
  })

  it('refuses an attempt created without valid quiz_id (G7-14)', async () => {
    await assertFails(
      setDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a-noquiz'), {
        student_id: STUDENT,
        status: 'in_progress',
      }),
    )
  })
})

describe('quiz passwords (T-259)', () => {
  /** quiz-1 with a password on, at version 2, and its secret, written past the rules. */
  async function seedPasswordQuiz({ required = true, pass } = {}) {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'quizzes', 'quiz-1'), {
        teacher_id: TEACHER, status: 'published', class_ids: ['class-1'],
        password_required: required, password_version: 2,
      })
      await setDoc(doc(db, 'quiz_secrets', 'quiz-1'), { teacher_id: TEACHER, password: 'fixture-pass', version: 2 })
      if (pass !== undefined) {
        await setDoc(doc(db, 'quiz_passes', `quiz-1_${STUDENT}`), { quiz_id: 'quiz-1', student_id: STUDENT, version: pass })
      }
    })
  }
  const start = () =>
    setDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a-pw'), { quiz_id: 'quiz-1', student_id: STUDENT, status: 'in_progress' })

  it('refuses to start a password quiz without a pass', async () => {
    await seedPasswordQuiz()
    await assertFails(start())
  })
  it('starts it with a pass at the current version', async () => {
    await seedPasswordQuiz({ pass: 2 })
    await assertSucceeds(start())
  })
  it('refuses a pass earned under an older password', async () => {
    await seedPasswordQuiz({ pass: 1 })
    await assertFails(start())
  })
  it('starts freely once the teacher turns protection off', async () => {
    await seedPasswordQuiz({ required: false })
    await assertSucceeds(start())
  })
  it('no client can read the password, not even the quiz’s teacher', async () => {
    await seedPasswordQuiz()
    await assertFails(getDoc(doc(ctx(STUDENT), 'quiz_secrets', 'quiz-1')))
    await assertFails(getDoc(doc(ctx(TEACHER), 'quiz_secrets', 'quiz-1')))
  })
  it('the quiz document a student reads carries no password', async () => {
    await seedPasswordQuiz()
    const snap = await assertSucceeds(getDoc(doc(ctx(STUDENT), 'quizzes', 'quiz-1')))
    expect(JSON.stringify(snap.data())).not.toContain('fixture-pass')
  })
  it('a student cannot write their own pass', async () => {
    await seedPasswordQuiz()
    await assertFails(setDoc(doc(ctx(STUDENT), 'quiz_passes', `quiz-1_${STUDENT}`), { quiz_id: 'quiz-1', student_id: STUDENT, version: 2 }))
  })
})

describe('quiz password settings: per class and every attempt (2026-12-12)', () => {
  /** quiz-1 with protection on and the given settings, and STUDENT's pass, written past the rules. */
  async function seed(quizExtra, pass) {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'quizzes', 'quiz-1'), {
        teacher_id: TEACHER, status: 'published', class_ids: ['class-1', 'class-2'],
        password_required: true, password_version: 2, ...quizExtra,
      })
      if (pass) await setDoc(doc(db, 'quiz_passes', `quiz-1_${STUDENT}`), { quiz_id: 'quiz-1', student_id: STUDENT, ...pass })
    })
  }
  const start = (id = 'a-pw', classId = 'class-1') =>
    setDoc(doc(ctx(STUDENT), 'quiz_attempts', id), { quiz_id: 'quiz-1', class_id: classId, student_id: STUDENT, status: 'in_progress' })
  const perClass = { password_per_class: true, password_class_versions: { 'class-1': 3, 'class-2': 1 } }

  it('per class: a pass earned in this class at its version starts the quiz', async () => {
    await seed(perClass, { per_class: true, class_id: 'class-1', version: 3 })
    await assertSucceeds(start())
  })
  it('per class: the same pass does not start it in another class', async () => {
    // Both classes at version 3, so only the class on the pass can refuse it.
    await seed({ password_per_class: true, password_class_versions: { 'class-1': 3, 'class-2': 3 } },
      { per_class: true, class_id: 'class-1', version: 3 })
    await assertFails(start('a-pw', 'class-2'))
  })
  it('per class: a pass from before that class password changed is refused', async () => {
    await seed(perClass, { per_class: true, class_id: 'class-1', version: 2 })
    await assertFails(start())
  })
  it('per class: a class assigned later, entering with the shared password, starts at version 0', async () => {
    // class-2 has no entry in password_class_versions (no password of its own yet).
    await seed({ password_per_class: true, password_class_versions: { 'class-1': 3 } }, { per_class: true, class_id: 'class-2', version: 0 })
    await assertSucceeds(start('a-pw', 'class-2'))
  })
  it('a pass from the other mode never counts, either way round', async () => {
    await seed(perClass, { version: 3, class_id: 'class-1' })
    await assertFails(start())
    await seed({}, { per_class: true, class_id: 'class-1', version: 2 })
    await assertFails(start())
  })
  it('every attempt: the pass opens only the attempt named by its nonce', async () => {
    await seed({ password_every_attempt: true }, { version: 2, nonce: 'n1' })
    await assertFails(start('a-pw'))
    await assertFails(start(`quiz-1_${STUDENT}_n2`))
    await assertSucceeds(start(`quiz-1_${STUDENT}_n1`))
  })
  it('every attempt off: any attempt id, as before', async () => {
    await seed({ password_every_attempt: false }, { version: 2, nonce: 'n1' })
    await assertSucceeds(start('anything'))
  })
})

describe('quiz_attempts · finishing your own attempt', () => {
  beforeEach(() => seedAttempt('a1'))

  /**
   * T-208 (audit F-06): this used to be `assertSucceeds` -- "the whole
   * reason the rule was widened" -- because nothing stopped a student
   * writing ANY total_score on their own attempt once the rest of the
   * update's guards passed. Finishing an attempt is now reachable only
   * through POST /api/quiz_attempts/<id>/submit (app/api/quizzes.py),
   * which grades from the quiz's own answer key via the Admin SDK and
   * bypasses this file entirely -- a direct client write that tries to
   * move status off 'in_progress' is refused here, whatever score it
   * claims.
   */
  it('refuses the student finishing the attempt by writing the score directly', async () => {
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1'), {
        answers: { q1: 'o2' },
        total_score: 8,
        score: 8,
        total_possible: 10,
        status: 'graded',
        submitted_at: new Date(),
      }),
    )
  })

  it('still lets the student save answers while staying in_progress (autosave)', async () => {
    // Mirrors mobile's saveAnswers() and the reopen/deadline writes below --
    // none of these touch `status`, so it stays 'in_progress' and the
    // T-208 guard above does not apply to them.
    await assertSucceeds(
      updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1'), {
        answers: { q1: 'o2' },
        answers_saved_at: new Date(),
      }),
    )
  })

  it('lets the student record a reopen and an away-event', async () => {
    await assertSucceeds(
      updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1'), {
        reopen_count: 1,
        focus_events: [{ at: 'x', question_index: 2, question_id: 'q3', away_ms: 4000 }],
      }),
    )
  })

  it('lets the student stamp the deadline right after starting', async () => {
    // startAttempt() writes expires_at_ms in a second call.
    await assertSucceeds(
      updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1'), { expires_at_ms: 1_775_811_600_000 }),
    )
  })
})

describe('quiz_attempts · what the student still must not do', () => {
  it('cannot touch an attempt that is already submitted', async () => {
    await seedAttempt('a1', { status: 'graded', total_score: 3 })
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1'), { total_score: 10 }),
    )
  })

  it('cannot touch an attempt a teacher discarded', async () => {
    await seedAttempt('a1', { status: 'discarded' })
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1'), { status: 'graded', total_score: 10 }),
    )
  })

  it('cannot move an attempt onto another student', async () => {
    await seedAttempt('a1')
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1'), { student_id: OTHER_STUDENT }),
    )
  })

  it('cannot move an attempt onto another quiz', async () => {
    await seedAttempt('a1')
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1'), { quiz_id: 'quiz-2' }),
    )
  })

  it('cannot push its own deadline forward by restamping the start', async () => {
    await seedAttempt('a1')
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1'), {
        started_at: new Date('2026-04-10T10:00:00Z'),
      }),
    )
  })

  it('cannot write to another student’s open attempt', async () => {
    await seedAttempt('a1')
    await assertFails(
      updateDoc(doc(ctx(OTHER_STUDENT), 'quiz_attempts', 'a1'), { total_score: 10 }),
    )
  })

  it('cannot inject forged total_score or score during in_progress update (V-04)', async () => {
    await seedAttempt('a1')
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1'), { total_score: 100 }),
    )
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1'), { score: 100 }),
    )
  })

  it('cannot inject forged per_question during in_progress update (V-04)', async () => {
    await seedAttempt('a1')
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1'), {
        per_question: [{ id: 'q1', correct: true, earned: 10 }],
      }),
    )
  })

  it('cannot inject forged submitted_at or completed_at during in_progress update (V-04)', async () => {
    await seedAttempt('a1')
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1'), { submitted_at: new Date() }),
    )
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1'), { completed_at: new Date() }),
    )
  })

  it('cannot rewrite question_ids on an open attempt (V-04)', async () => {
    await seedAttempt('a-pooled', { question_ids: ['q1', 'q2'] })
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a-pooled'), {
        question_ids: ['q1', 'q2', 'q3', 'q4'],
      }),
    )
  })

  it('cannot flip status to submitted directly (V-04)', async () => {
    await seedAttempt('a1')
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1'), { status: 'submitted' }),
    )
  })

  it('cannot delete an attempt', async () => {
    await seedAttempt('a1')
    await assertFails(deleteDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1')))
  })
})

describe('quiz_attempts · the teacher', () => {
  beforeEach(() => seedAttempt('a1'))

  it('can discard an open attempt', async () => {
    await assertSucceeds(
      updateDoc(doc(ctx(TEACHER), 'quiz_attempts', 'a1'), {
        status: 'discarded',
        discarded_by: TEACHER,
      }),
    )
  })

  it('can correct a submitted attempt', async () => {
    await seedAttempt('a2', { status: 'graded', total_score: 3 })
    await assertSucceeds(
      updateDoc(doc(ctx(TEACHER), 'quiz_attempts', 'a2'), { total_score: 7 }),
    )
  })

  it('can read an attempt in their class, and delete one', async () => {
    await assertSucceeds(getDoc(doc(ctx(TEACHER), 'quiz_attempts', 'a1')))
    await assertSucceeds(deleteDoc(doc(ctx(TEACHER), 'quiz_attempts', 'a1')))
  })

  it('a student can read their own attempt but not a classmate’s', async () => {
    await assertSucceeds(getDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a1')))
    await assertFails(getDoc(doc(ctx(OTHER_STUDENT), 'quiz_attempts', 'a1')))
  })
})

describe('users · the billing fields no client may move', () => {
  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'users', TEACHER), {
        role: 'teacher',
        first_name: 'T',
        last_name: 'R',
        school_id: 'school-1',
      })
    })
  })

  it('lets a teacher edit their own name', async () => {
    await assertSucceeds(
      updateDoc(doc(ctx(TEACHER), 'users', TEACHER), { first_name: 'Renamed' }),
    )
  })

  it('refuses a teacher moving themselves onto another school’s plan', async () => {
    // subscription_usage.py counts seats as `users where school_id == X`.
    await assertFails(
      updateDoc(doc(ctx(TEACHER), 'users', TEACHER), { school_id: 'school-2' }),
    )
  })

  it('refuses a teacher joining a group by writing the field', async () => {
    await assertFails(
      updateDoc(doc(ctx(TEACHER), 'users', TEACHER), { teacher_group_id: 'group-9' }),
    )
  })
})

/**
 * Audit F-01 and F-02 — the CREATE path, which both findings turned on.
 *
 * `allow update` has pinned role, email and the billing fields for a long
 * time. `allow create` pinned role and the verification/subscription state and
 * nothing else, so a client's very first write to its own profile — the one
 * write that happens before any of those update guards can apply — could
 * assert someone else's `email` and any `school_id` it liked.
 *
 * Why that mattered on the server, not just here:
 *   F-01  middleware/auth.py resolves the Postgres row by the profile's email
 *         and relinks `firebase_uid` onto whatever row it finds; the student
 *         branch then merges a placeholder found by that same email, rewrites
 *         its class rosters onto this uid and deletes its profile.
 *   F-02  subscriptions.py:108 resolves a teacher's plan as
 *         `profile.school_id or uid`, and subscription_usage counts seats as
 *         `users where school_id == X`.
 *
 * Both rules now read one shared `serverOwnedFields()` list, so the create and
 * update guards cannot drift apart again — the drift was the bug.
 */
describe('users · creating a profile (audit F-01, F-02)', () => {
  const NEWCOMER = 'newcomer-1'
  const NEW_STUDENT = 'new-student-1'
  const VICTIM_EMAIL = 'victim@school.edu'

  /** A signed-in context carrying an `email` claim, as a real ID token does. */
  function ctxEmail(uid, email) {
    return testEnv.authenticatedContext(uid, { email }).firestore()
  }

  /** The shape register.jsx actually writes, minus whatever a case overrides. */
  function profile(overrides = {}) {
    return { role: 'teacher', first_name: 'N', last_name: 'C', ...overrides }
  }

  it('lets a teacher self-register with the email Firebase authenticated', async () => {
    // register.jsx writes `email: auth.currentUser.email` verbatim.
    await assertSucceeds(
      setDoc(doc(ctxEmail(NEWCOMER, 'new@school.edu'), 'users', NEWCOMER),
        profile({ email: 'new@school.edu' })),
    )
  })

  it('lets a parent self-register with a lowercased copy of a mixed-case address', async () => {
    // mobile app/parent/details.tsx writes its own `.toLowerCase()` copy, so
    // the comparison has to be case-folded or every parent sign-up breaks.
    await assertSucceeds(
      setDoc(doc(ctxEmail(NEWCOMER, 'Mixed.Case@Example.com'), 'users', NEWCOMER),
        profile({ role: 'parent', email: 'mixed.case@example.com' })),
    )
  })

  it('refuses a profile claiming an email the token never authenticated', async () => {
    // The whole of F-01: this is the write that chose which Postgres row the
    // identity bridge would relink, and which placeholder it would absorb.
    await assertFails(
      setDoc(doc(ctxEmail(NEWCOMER, 'attacker@elsewhere.com'), 'users', NEWCOMER),
        profile({ email: VICTIM_EMAIL })),
    )
  })

  it('refuses a profile that omits the email field entirely', async () => {
    // Absent must not read as "matches": auth.py falls back to the profile
    // field only when the token carries no claim at all.
    await assertFails(
      setDoc(doc(ctxEmail(NEWCOMER, 'new@school.edu'), 'users', NEWCOMER), profile()),
    )
  })

  it('refuses a self-registering teacher granting themselves a school_id', async () => {
    // F-02: this is the seat on a school's paid plan, and the read of every
    // teacher profile there through sameTeachingSchool().
    await assertFails(
      setDoc(doc(ctxEmail(NEWCOMER, 'new@school.edu'), 'users', NEWCOMER),
        profile({ email: 'new@school.edu', school_id: 'school-1' })),
    )
  })

  it('refuses a self-registering teacher granting themselves a teacher_group_id', async () => {
    await assertFails(
      setDoc(doc(ctxEmail(NEWCOMER, 'new@school.edu'), 'users', NEWCOMER),
        profile({ email: 'new@school.edu', teacher_group_id: 'group-9' })),
    )
  })

  it('refuses a self-registering teacher writing their own teacher_ids', async () => {
    // teacher_ids decides which teacher may READ a student; it is
    // server-written by roster_sync.py and nothing else.
    await assertFails(
      setDoc(doc(ctxEmail(NEWCOMER, 'new@school.edu'), 'users', NEWCOMER),
        profile({ email: 'new@school.edu', teacher_ids: [TEACHER] })),
    )
  })

  it('still refuses anyone self-registering as an admin', async () => {
    await assertFails(
      setDoc(doc(ctxEmail(NEWCOMER, 'new@school.edu'), 'users', NEWCOMER),
        profile({ email: 'new@school.edu', role: 'admin' })),
    )
  })

  it('lets a teacher create a STUDENT profile carrying the student’s own email', async () => {
    // The email pin is deliberately NOT applied to this branch: the row
    // carries the student's address, never the teacher's. Breaking this would
    // break teacher-side provisioning.
    await assertSucceeds(
      setDoc(doc(ctxEmail(TEACHER, 'teacher@school.edu'), 'users', NEW_STUDENT),
        { role: 'student', first_name: 'S', last_name: 'T', email: 'pupil@school.edu' }),
    )
  })

  it('refuses a teacher stamping a school_id onto a student they create', async () => {
    // School isolation at create: a student's school_id is the Admin SDK's to
    // write (api/classes.py), because it is what bills.
    await assertFails(
      setDoc(doc(ctxEmail(TEACHER, 'teacher@school.edu'), 'users', NEW_STUDENT),
        { role: 'student', first_name: 'S', last_name: 'T', email: 'pupil@school.edu', school_id: 'school-1' }),
    )
  })
})

describe('users · what a student may write about their own password', () => {
  beforeEach(seedRoles)

  /* REVERSED 2026-10-31, and this is the important one.

     This used to assert that a student MAY clear `is_temp_password` on their
     own profile, because the web change-password screen wrote it from the
     client right after Firebase accepted a new password, and denying the write
     left a stale badge in the console.

     That allowance was the first-login bypass. Both route guards (web
     ProtectedRoute, mobile app/login.tsx) read this one field and nothing
     else, so a student who set it to false walked into the app still holding
     the shared onboarding password, having changed nothing. A field that gates
     access cannot be writable by the person it restricts.

     The write moved to the server: `POST /api/auth/initial-password` performs
     the password change through the Admin SDK and only then clears both this
     mirror and the `must_change_password` custom claim that the backend
     actually enforces. So the stale-badge problem the old allowance solved is
     still solved -- by the server, which is the only party that can know a
     password really changed. */
  it('refuses a student clearing their own first-login flag', async () => {
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'users', STUDENT), {
        is_temp_password: false,
        password_changed_at: new Date(),
      }),
    )
  })

  it('refuses it even on its own, with nothing else in the write', async () => {
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'users', STUDENT), { is_temp_password: false }),
    )
  })

  /* The two fields a student still owns, so the narrowing did not overshoot
     into the self-service edits that were never part of the gate. */
  it('still lets a student set their own photo and personal email', async () => {
    await assertSucceeds(
      updateDoc(doc(ctx(STUDENT), 'users', STUDENT), {
        photo_url: 'data:image/png;base64,iVBORw0KGgo=',
        personal_email: 'pupil@example.com',
      }),
    )
  })

  it('still refuses everything else a student might write about themselves', async () => {
    // The narrow allowlist is the point: birthdate is load-bearing, since the
    // guardian-access panel unlocks on age >= 18.
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'users', STUDENT), { birthdate: '2000-01-01' }),
    )
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'users', STUDENT), { role: 'teacher' }),
    )
  })

  it('does not let a student touch a classmate’s password state', async () => {
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'users', OTHER_STUDENT), { is_temp_password: false }),
    )
  })
})

describe('first-login and reset session gates', () => {
  it('lets a restricted account read only its own onboarding profile', async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'users', STUDENT), {
        role: 'student', is_temp_password: true, session_version: 1,
      })
      await seedAttempt('restricted-attempt')
    })
    const restricted = ctx(STUDENT, { must_change_password: true, session_version: 1 })
    await assertSucceeds(getDoc(doc(restricted, 'users', STUDENT)))
    await assertFails(getDoc(doc(restricted, 'quiz_attempts', 'restricted-attempt')))
  })

  it('denies restricted writes to protected academic documents', async () => {
    const restricted = ctx(STUDENT, { must_change_password: true })
    await assertFails(setDoc(doc(restricted, 'quiz_attempts', 'blocked-attempt'), {
      student_id: STUDENT, status: 'in_progress', quiz_id: 'quiz-1',
    }))
  })

  it('restores intended access only with the refreshed claim and current session version', async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'users', STUDENT), {
        role: 'student', session_version: 3,
      })
      await seedAttempt('own-attempt')
      await seedAttempt('classmate-attempt', { student_id: OTHER_STUDENT })
    })
    const refreshed = ctx(STUDENT, { session_version: 3 })
    await assertSucceeds(getDoc(doc(refreshed, 'quiz_attempts', 'own-attempt')))
    await assertFails(getDoc(doc(refreshed, 'quiz_attempts', 'classmate-attempt')))
    await assertFails(getDoc(doc(ctx(STUDENT, { session_version: 2 }), 'quiz_attempts', 'own-attempt')))
  })

  it('does not allow a client to advance its own session version', async () => {
    const db = ctx(STUDENT)
    await assertFails(updateDoc(doc(db, 'users', STUDENT), { session_version: 1 }))
    await assertFails(updateDoc(doc(db, 'users', STUDENT), { password_reset_pending: false }))
    await assertFails(updateDoc(doc(db, 'users', STUDENT), { password_reset_was_disabled: false }))
  })
})

describe('student_activity · private, server-stamped session activity', () => {
  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', STUDENT), {
        role: 'student', school_id: 'school-1', session_version: 4,
      })
      await setDoc(doc(db, 'users', 'other-student'), { role: 'student', school_id: 'school-1' })
      await setDoc(doc(db, 'users', ADMIN), { role: 'admin', school_id: 'school-1' })
      await setDoc(doc(db, 'users', OTHER_ADMIN), { role: 'admin', school_id: 'school-2' })
      await setDoc(doc(db, 'users', 'parent-1'), { role: 'parent' })
      await setDoc(doc(db, 'users', TEACHER), { role: 'teacher' })
      await setDoc(doc(db, 'student_activity', STUDENT), {
        school_id: 'school-1', last_active_at: new Date('2026-11-16T11:00:00Z'),
      })
      await setDoc(doc(db, 'student_activity', 'other-student'), {
        school_id: 'school-1', last_active_at: new Date('2026-11-16T11:00:00Z'),
      })
    })
  })

  it('allows only the student’s own server-time stamp, including first-password sessions', async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'users', 'new-student'), {
        role: 'student', school_id: 'school-1', session_version: 2,
      })
    })
    await assertSucceeds(setDoc(doc(ctx('new-student', { session_version: 2 }), 'student_activity', 'new-student'), {
      school_id: 'school-1', last_active_at: serverTimestamp(),
    }, { merge: true }))
    await assertSucceeds(updateDoc(doc(ctx(STUDENT, { session_version: 4 }), 'student_activity', STUDENT), {
      last_active_at: serverTimestamp(),
    }))
    await assertSucceeds(updateDoc(doc(ctx(STUDENT, { must_change_password: true, session_version: 4 }), 'student_activity', STUDENT), {
      last_active_at: serverTimestamp(),
    }))
    await assertFails(updateDoc(doc(ctx(STUDENT, { session_version: 4 }), 'student_activity', STUDENT), {
      last_active_at: new Date(),
    }))
    await assertFails(updateDoc(doc(ctx(STUDENT, { session_version: 4 }), 'student_activity', STUDENT), {
      last_active_at: serverTimestamp(), extra: true,
    }))
    await assertFails(updateDoc(doc(ctx(STUDENT, { session_version: 4 }), 'student_activity', 'other-student'), { last_active_at: serverTimestamp() }))
    await assertFails(updateDoc(doc(ctx(STUDENT, { session_version: 3 }), 'student_activity', STUDENT), {
      last_active_at: serverTimestamp(),
    }))
  })

  it('limits activity reads to the student and same-school admins', async () => {
    await assertSucceeds(getDoc(doc(ctx(STUDENT), 'student_activity', STUDENT)))
    await assertSucceeds(getDocs(query(collection(ctx(ADMIN), 'student_activity'), where('school_id', '==', 'school-1'))))
    await assertFails(getDoc(doc(ctx(OTHER_ADMIN), 'student_activity', STUDENT)))
    await assertFails(getDoc(doc(ctx(TEACHER), 'student_activity', STUDENT)))
    await assertFails(getDoc(doc(ctx('parent-1'), 'student_activity', STUDENT)))
  })
})

/**
 * T-267 Bite E: the student test above cannot catch a field dropped from
 * serverOwnedFields(), because a student's own update is already limited to
 * photo_url / personal_email. These callers' update branches would otherwise
 * ALLOW the write, so each denial here is owed to serverOwnedFields() alone.
 * Every case pairs the refusal with an ordinary edit by the same caller that
 * must succeed, and pins the refusal to permission-denied, so a denial for an
 * unrelated reason (stale session, missing seed) cannot pass as protection.
 */
describe('users · server-owned session fields, for callers who may otherwise edit', () => {
  const SESSION_FIELDS = {
    session_version: 7,
    password_reset_pending: true,
    password_reset_was_disabled: true,
  }

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', ADMIN), { role: 'admin', first_name: 'A', last_name: 'D', school_id: 'school-1' })
      await setDoc(doc(db, 'users', TEACHER), { role: 'teacher', first_name: 'T', last_name: 'R', school_id: 'school-1' })
      await setDoc(doc(db, 'users', STUDENT), {
        role: 'student', first_name: 'S', last_name: 'T', school_id: 'school-1', teacher_ids: [TEACHER],
      })
    })
  })

  async function deniedByRules(write) {
    const err = await assertFails(write)
    expect(err.code).toBe('permission-denied')
  }

  it('a teacher may edit their own profile but not its session fields', async () => {
    const db = ctx(TEACHER)
    await assertSucceeds(updateDoc(doc(db, 'users', TEACHER), { first_name: 'Teo' }))
    for (const [field, value] of Object.entries(SESSION_FIELDS)) {
      await deniedByRules(updateDoc(doc(db, 'users', TEACHER), { [field]: value }))
    }
  })

  it('a same-school admin may edit a teacher but not their session fields', async () => {
    const db = ctx(ADMIN)
    await assertSucceeds(updateDoc(doc(db, 'users', TEACHER), { first_name: 'Teo' }))
    for (const [field, value] of Object.entries(SESSION_FIELDS)) {
      await deniedByRules(updateDoc(doc(db, 'users', TEACHER), { [field]: value }))
    }
  })

  it('a teacher may edit their own student but not the student’s session fields', async () => {
    const db = ctx(TEACHER)
    await assertSucceeds(updateDoc(doc(db, 'users', STUDENT), { first_name: 'Sam' }))
    for (const [field, value] of Object.entries(SESSION_FIELDS)) {
      await deniedByRules(updateDoc(doc(db, 'users', STUDENT), { [field]: value }))
    }
  })

  it('a teacher may create a student profile but not seed its session fields', async () => {
    const db = ctx(TEACHER)
    await assertSucceeds(setDoc(doc(db, 'users', 'new-student-ok'), { role: 'student', first_name: 'N', last_name: 'S' }))
    for (const [field, value] of Object.entries(SESSION_FIELDS)) {
      await deniedByRules(setDoc(doc(db, 'users', `new-student-${field}`), {
        role: 'student', first_name: 'N', last_name: 'S', [field]: value,
      }))
    }
  })
})

/**
 * A school admin cannot create another admin (2026-10-03). Before this, the
 * `isAdmin()` branch of the update rule let an admin write ANY field on ANY
 * profile, role included — the re-role dropdown on the admin console's Users
 * table (Firestore-direct, no Flask endpoint in front of it) could promote
 * any teacher or student straight to 'admin'. That is the exact account the
 * owner ruled out of the create-user form and the bulk CSV on 2026-10-02
 * ("creating an admin wont happen anymore, only teacher and student now") —
 * closing the create path while leaving this one open would not have closed
 * anything.
 */
describe('users · a school admin cannot promote anyone to admin', () => {
  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', ADMIN), { role: 'admin', first_name: 'A', last_name: 'D', school_id: 'school-1' })
      await setDoc(doc(db, 'users', OTHER_ADMIN), { role: 'admin', first_name: 'B', last_name: 'E', school_id: 'school-1' })
      await setDoc(doc(db, 'users', TEACHER), { role: 'teacher', first_name: 'T', last_name: 'R', school_id: 'school-1' })
      await setDoc(doc(db, 'users', STUDENT), { role: 'student', first_name: 'S', last_name: 'T', school_id: 'school-1' })
    })
  })

  it('refuses promoting a teacher to admin', async () => {
    await assertFails(
      updateDoc(doc(ctx(ADMIN), 'users', TEACHER), { role: 'admin' }),
    )
  })

  it('refuses promoting a student to admin', async () => {
    await assertFails(
      updateDoc(doc(ctx(ADMIN), 'users', STUDENT), { role: 'admin' }),
    )
  })

  it('still lets an admin edit an ordinary field on that teacher', async () => {
    await assertSucceeds(
      updateDoc(doc(ctx(ADMIN), 'users', TEACHER), { department: 'Science' }),
    )
  })

  it('still lets an admin edit a field on another existing admin, role unchanged', async () => {
    await assertSucceeds(
      updateDoc(doc(ctx(ADMIN), 'users', OTHER_ADMIN), { status: 'inactive' }),
    )
  })
})

/**
 * T-126: a school admin sees and edits only their OWN school's users, never
 * every account on the platform. A tester who registered a brand-new
 * institution found 369 existing users before adding anybody -- `isAdmin()`
 * alone opened every users/{uid} document to any admin of any school. Fixed
 * by comparing school_id between the caller and the target profile.
 */
describe('users · a school admin sees only their own school (T-126)', () => {
  const FOREIGN_ADMIN = 'admin-3'
  const FOREIGN_TEACHER_U = 'teacher-9'
  const FOREIGN_STUDENT = 'student-8'

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', ADMIN), { role: 'admin', first_name: 'A', last_name: 'D', school_id: 'school-1' })
      await setDoc(doc(db, 'users', TEACHER), { role: 'teacher', first_name: 'T', last_name: 'R', school_id: 'school-1' })
      await setDoc(doc(db, 'users', STUDENT), { role: 'student', first_name: 'S', last_name: 'T', school_id: 'school-1' })
      await setDoc(doc(db, 'users', FOREIGN_ADMIN), { role: 'admin', first_name: 'F', last_name: 'A', school_id: 'school-2' })
      await setDoc(doc(db, 'users', FOREIGN_TEACHER_U), { role: 'teacher', first_name: 'F', last_name: 'T', school_id: 'school-2' })
      await setDoc(doc(db, 'users', FOREIGN_STUDENT), { role: 'student', first_name: 'F', last_name: 'S', school_id: 'school-2' })
    })
  })

  it('lets an admin read a student at their own school', async () => {
    await assertSucceeds(getDoc(doc(ctx(ADMIN), 'users', STUDENT)))
  })

  it('refuses an admin reading a student at a different school', async () => {
    // Not a teacher target: any signed-in user may read a TEACHER profile by
    // design (docs/06 §2.B, unrelated to this fix) -- a student profile has
    // no such exemption, so it isolates the school_id check this card adds.
    await assertFails(getDoc(doc(ctx(ADMIN), 'users', FOREIGN_STUDENT)))
  })

  it('refuses an admin reading an admin at a different school', async () => {
    await assertFails(getDoc(doc(ctx(ADMIN), 'users', FOREIGN_ADMIN)))
  })

  it('refuses an admin editing a profile at a different school', async () => {
    await assertFails(
      updateDoc(doc(ctx(ADMIN), 'users', FOREIGN_TEACHER_U), { department: 'Science' }),
    )
  })

  it('refuses an admin deactivating a profile at a different school', async () => {
    await assertFails(
      updateDoc(doc(ctx(ADMIN), 'users', FOREIGN_TEACHER_U), { status: 'inactive' }),
    )
  })

  it('refuses an unscoped listing of every user on the platform', async () => {
    // Mirrors fetchAllUsers in hooks/useAdminUsers.js before the fix: no
    // where('school_id', ...) at all. Firestore refuses the whole query
    // outright when it cannot prove every possible result matches the rule.
    await assertFails(getDocs(collection(ctx(ADMIN), 'users')))
  })

  it('lets a school-scoped listing through and returns only that school', async () => {
    const snap = await getDocs(query(collection(ctx(ADMIN), 'users'), where('school_id', '==', 'school-1')))
    const ids = snap.docs.map((d) => d.id).sort()
    expect(ids).toEqual([ADMIN, STUDENT, TEACHER].sort())
  })
})

describe('teacher groups and invites are closed to every client', () => {
  it('denies reads and writes even to a teacher', async () => {
    for (const path of [
      'teacher_groups',
      'teacher_group_codes',
      'teacher_group_requests',
      'institution_invites',
    ]) {
      await assertFails(getDoc(doc(ctx(TEACHER), path, 'x')))
      await assertFails(setDoc(doc(ctx(TEACHER), path, 'x'), { a: 1 }))
    }
  })
})

/**
 * Proof that the suite above is enforcing, not decorating.
 *
 * An `assertFails` test passes just as happily when the rules never loaded at
 * all — the emulator's default is allow-everything, and a suite that forgot to
 * load its rules would report a clean run while checking nothing. That failure
 * mode is invisible, so it is pinned here instead.
 *
 * The weakened copy exists only as a string in this process. Nothing on disk
 * and nothing deployed is touched: the point is to show which line is doing
 * the work, by removing it and watching the protection disappear.
 */
describe('the guard that stops a submitted attempt being rewritten', () => {
  // T-208 (audit F-06) added the second line: before it, this single line
  // was the only thing stopping a student rewriting an ALREADY-finished
  // attempt's score. Both lines now do related but distinct jobs (the
  // second one is proven separately below), so both come out together to
  // reopen the specific hole this test is named for.
  const GUARD =
    "            && resource.data.status == 'in_progress'\n" +
    "            && request.resource.data.status == 'in_progress'\n"
  let weakened

  beforeAll(async () => {
    // Line endings normalised first. Git restores this file with CRLF on
    // Windows, so a guard string written with a bare newline would stop
    // matching and the throw below would fire on a rule that is perfectly
    // intact — a false alarm that looks exactly like a real one.
    const source = readFileSync(RULES_PATH, 'utf8').replace(/\r\n/g, '\n')
    // If this throws, the rule was reworded and this proof needs rewriting —
    // which is the correct outcome, not something to paper over.
    if (!source.includes(GUARD)) {
      throw new Error('The in_progress guards are not where this test expects them; re-check the rule.')
    }
    weakened = await initializeTestEnvironment({
      projectId: 'activklass-rules-weakened',
      firestore: {
        rules: source.replace(GUARD, ''),
        host: '127.0.0.1',
        port: 8080,
      },
    })
  })

  afterAll(async () => {
    await weakened?.cleanup()
  })

  it('is the only thing preventing it — remove it and the write goes through', async () => {
    await weakened.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', STUDENT), { role: 'student' })
      await setDoc(doc(db, 'quiz_attempts', 'graded-1'), {
        quiz_id: 'quiz-1',
        student_id: STUDENT,
        status: 'graded',
        total_score: 3,
        started_at: new Date('2026-04-10T09:00:00Z'),
      })
    })

    // Without the guard, a student can rewrite their own finished attempt.
    await assertSucceeds(
      updateDoc(doc(weakened.authenticatedContext(STUDENT).firestore(), 'quiz_attempts', 'graded-1'), {
        answers: { q1: 'o2' },
      }),
    )
    // And the real ruleset, tested above, refuses exactly this.
  })
})

/**
 * T-208 (audit F-06): the guard above stops REWRITING an attempt that is
 * already finished. This is the narrower, newer line that stops a student
 * FINISHING one themselves in the first place — before it, nothing kept
 * `request.resource.data.status` from leaving 'in_progress' at all, so the
 * student-written `finishAttempt()` could set status straight to 'graded'
 * with any total_score it liked. Proven the same way: strip only this one
 * line (leaving the older guard above untouched) and show that a student
 * can finish their own OPEN attempt directly, with a self-chosen score,
 * exactly the hole this ticket closes.
 */
describe('the guard that stops a student finishing their own attempt directly', () => {
  const GUARD = "            && request.resource.data.status == 'in_progress'\n"
  let weakened

  beforeAll(async () => {
    const source = readFileSync(RULES_PATH, 'utf8').replace(/\r\n/g, '\n')
    if (!source.includes(GUARD)) {
      throw new Error('The request.resource status guard is not where this test expects it; re-check the rule.')
    }
    weakened = await initializeTestEnvironment({
      projectId: 'activklass-rules-weakened-2',
      firestore: {
        rules: source.replace(GUARD, ''),
        host: '127.0.0.1',
        port: 8080,
      },
    })
  })

  afterAll(async () => {
    await weakened?.cleanup()
  })

  it('is the only thing preventing a student grading themselves — remove it and the write goes through', async () => {
    await weakened.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', STUDENT), { role: 'student' })
      await setDoc(doc(db, 'quiz_attempts', 'open-1'), {
        quiz_id: 'quiz-1',
        student_id: STUDENT,
        status: 'in_progress',
        started_at: new Date('2026-04-10T09:00:00Z'),
      })
    })

    // Without this guard, a student can finish their own attempt directly --
    // no server grading involved at all.
    await assertSucceeds(
      updateDoc(doc(weakened.authenticatedContext(STUDENT).firestore(), 'quiz_attempts', 'open-1'), {
        status: 'submitted',
      }),
    )
    // And the real ruleset refuses this -- see "refuses the student
    // finishing the attempt by writing the score directly" above.
  })
})

/**
 * Guardian revocation.
 *
 * Revoking is a delete, so access stops the moment the link document goes.
 * But the CODE outlives the link: guardian_codes has no consumed flag and
 * neither revoke path rotates one. Without the revoked list these tests pin,
 * a removed guardian could retype the same six characters, and for a MINOR
 * the create rule then forces status 'approved' with every scope on -- full
 * access restored with nobody approving it.
 *
 * That matters most exactly where the protection is weakest: a minor cannot
 * revoke their own guardian (the update and delete rules require
 * is_minor == false), so revocation is a teacher's or admin's decision, and
 * re-redeeming would let the revoked guardian overturn it unilaterally.
 */
describe('guardian_links · a revoked guardian cannot let themselves back in', () => {
  const PARENT = 'parent-1'
  const OTHER_PARENT = 'parent-2'
  const CODE = 'ABC234'
  const linkId = (guardian) => STUDENT + '_' + guardian

  const ALL_ON = {
    can_view_grades: true,
    can_view_quiz_scores: true,
    can_view_attendance: true,
    can_view_analytics: true,
  }

  /** What a guardian redeeming a MINOR's code must submit. */
  const minorLink = (guardian) => ({
    student_uid: STUDENT,
    guardian_uid: guardian,
    code: CODE,
    is_minor: true,
    status: 'approved',
    scopes: ALL_ON,
  })

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', PARENT), { role: 'parent', first_name: 'P', last_name: 'One' })
      await setDoc(doc(db, 'users', OTHER_PARENT), { role: 'parent', first_name: 'P', last_name: 'Two' })
      await setDoc(doc(db, 'guardian_codes', CODE), {
        code: CODE,
        student_uid: STUDENT,
        student_name: 'A B',
        is_minor: true,
        default_scopes: ALL_ON,
      })
    })
  })

  /** Revoke the way the app does it: drop the link, then mark the guardian. */
  async function revoke(guardian) {
    await deleteDoc(doc(ctx(TEACHER), 'guardian_links', linkId(guardian)))
    await updateDoc(doc(ctx(TEACHER), 'guardian_codes', CODE), {
      revoked_guardian_uids: [guardian],
    })
  }

  it('lets a guardian redeem a minor code and unlock at once', async () => {
    await assertSucceeds(
      setDoc(doc(ctx(PARENT), 'guardian_links', linkId(PARENT)), minorLink(PARENT)),
    )
  })

  it('lets a teacher revoke, recording it on the code', async () => {
    await setDoc(doc(ctx(PARENT), 'guardian_links', linkId(PARENT)), minorLink(PARENT))
    await assertSucceeds(revoke(PARENT))
  })

  it('refuses the revoked guardian re-redeeming the same code', async () => {
    await setDoc(doc(ctx(PARENT), 'guardian_links', linkId(PARENT)), minorLink(PARENT))
    await revoke(PARENT)
    await assertFails(
      setDoc(doc(ctx(PARENT), 'guardian_links', linkId(PARENT)), minorLink(PARENT)),
    )
  })

  it('still lets a DIFFERENT guardian redeem that code', async () => {
    await setDoc(doc(ctx(PARENT), 'guardian_links', linkId(PARENT)), minorLink(PARENT))
    await revoke(PARENT)
    // The block is targeted at the revoked guardian, not the code. A second
    // parent holding the same six characters is unaffected -- rotating the
    // code instead would have cut them off for someone else's revocation.
    await assertSucceeds(
      setDoc(
        doc(ctx(OTHER_PARENT), 'guardian_links', linkId(OTHER_PARENT)),
        minorLink(OTHER_PARENT),
      ),
    )
  })

  it('does not let a guardian clear their own revocation', async () => {
    await setDoc(doc(ctx(PARENT), 'guardian_links', linkId(PARENT)), minorLink(PARENT))
    await revoke(PARENT)
    await assertFails(
      updateDoc(doc(ctx(PARENT), 'guardian_codes', CODE), { revoked_guardian_uids: [] }),
    )
  })

  it('does not let a guardian reach is_minor while writing the revoked list', async () => {
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'guardian_codes', CODE), {
        revoked_guardian_uids: [PARENT],
        is_minor: false,
      }),
    )
  })
})

/**
 * 2026-12-09: an adult student can let a guardian they removed ask again.
 * Revoking now also records who the guardian was (revoked_guardians, display
 * only), and "Allow to reconnect" takes them back off both. A lifted guardian
 * still has to redeem the current code, and lands PENDING -- the student
 * approves them again or not.
 */
describe('guardian_codes · a student lets a removed guardian reconnect', () => {
  const PARENT = 'parent-r1'
  const CODE = 'RCN234'
  const linkId = STUDENT + '_' + PARENT
  const NONE = {
    can_view_grades: false,
    can_view_quiz_scores: false,
    can_view_attendance: false,
    can_view_analytics: false,
  }
  const adultLink = () => ({
    student_uid: STUDENT,
    guardian_uid: PARENT,
    code: CODE,
    is_minor: false,
    status: 'pending',
    scopes: NONE,
  })
  const WHO = { name: 'Rosa Dela Cruz', email: 'rosa@example.test', relationship_type: 'Mother' }

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', PARENT), { role: 'parent', first_name: 'Rosa', last_name: 'Dela Cruz' })
      await setDoc(doc(db, 'guardian_codes', CODE), {
        code: CODE,
        student_uid: STUDENT,
        student_name: 'A B',
        is_minor: false,
        default_scopes: NONE,
        revoked_guardian_uids: [],
      })
    })
  })

  const revokeWithName = (db) =>
    updateDoc(doc(db, 'guardian_codes', CODE), {
      revoked_guardian_uids: arrayUnion(PARENT),
      [`revoked_guardians.${PARENT}`]: WHO,
    })
  const allowReconnect = (db) =>
    updateDoc(doc(db, 'guardian_codes', CODE), {
      revoked_guardian_uids: arrayRemove(PARENT),
      [`revoked_guardians.${PARENT}`]: deleteField(),
    })

  it('lets the student record who they removed, beside the uid', async () => {
    await assertSucceeds(revokeWithName(ctx(STUDENT)))
  })

  it('lets the student lift the block, after which the guardian can ask again -- as pending', async () => {
    await revokeWithName(ctx(STUDENT))
    await assertFails(setDoc(doc(ctx(PARENT), 'guardian_links', linkId), adultLink()))

    await assertSucceeds(allowReconnect(ctx(STUDENT)))
    await assertSucceeds(setDoc(doc(ctx(PARENT), 'guardian_links', linkId), adultLink()))
    // Lifting the block is not approving: an approved, all-scopes link is still refused.
    await deleteDoc(doc(ctx(STUDENT), 'guardian_links', linkId))
    await assertFails(
      setDoc(doc(ctx(PARENT), 'guardian_links', linkId), {
        ...adultLink(),
        status: 'approved',
      }),
    )
  })

  it('does not let the removed guardian lift their own block or rewrite the names', async () => {
    await revokeWithName(ctx(STUDENT))
    await assertFails(allowReconnect(ctx(PARENT)))
    await assertFails(
      updateDoc(doc(ctx(PARENT), 'guardian_codes', CODE), { [`revoked_guardians.${PARENT}`]: deleteField() }),
    )
  })

  it('does not let another student lift a block on this code', async () => {
    await revokeWithName(ctx(STUDENT))
    await assertFails(allowReconnect(ctx(OTHER_STUDENT)))
  })

  it('refuses a revoked_guardians that is not a map', async () => {
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'guardian_codes', CODE), { revoked_guardians: 'Rosa' }),
    )
  })

  it('still keeps is_minor frozen alongside the names', async () => {
    await assertFails(
      updateDoc(doc(ctx(STUDENT), 'guardian_codes', CODE), {
        [`revoked_guardians.${PARENT}`]: WHO,
        is_minor: true,
      }),
    )
  })
})

/**
 * 2026-12-09 (owner): a minor's guardians have access from the moment they
 * redeem, and the minor cannot change that -- only staff may block one or let
 * one back.
 */
describe('guardian_codes · a minor cannot block or unblock their guardians', () => {
  const PARENT = 'parent-m1'
  const CODE = 'MNR234'
  const ON = { can_view_grades: true, can_view_quiz_scores: true, can_view_attendance: true, can_view_analytics: true }
  const seed = (blocked) => testEnv.withSecurityRulesDisabled(async (admin) => {
    const db = admin.firestore()
    await setDoc(doc(db, 'users', PARENT), { role: 'parent', first_name: 'Rosa', last_name: 'Dela Cruz' })
    await setDoc(doc(db, 'guardian_codes', CODE), {
      code: CODE, student_uid: STUDENT, student_name: 'A B', is_minor: true, default_scopes: ON,
      revoked_guardian_uids: blocked ? [PARENT] : [],
    })
  })
  const block = (db) => updateDoc(doc(db, 'guardian_codes', CODE), { revoked_guardian_uids: arrayUnion(PARENT) })
  const lift = (db) => updateDoc(doc(db, 'guardian_codes', CODE), {
    revoked_guardian_uids: arrayRemove(PARENT), [`revoked_guardians.${PARENT}`]: deleteField(),
  })

  it('refuses the minor blocking their own guardian', async () => {
    await seed(false)
    await assertFails(block(ctx(STUDENT)))
  })

  it('refuses the minor letting back a guardian staff blocked', async () => {
    await seed(true)
    await assertFails(lift(ctx(STUDENT)))
  })

  it('still lets their teacher block and let back', async () => {
    await seed(false)
    await assertSucceeds(block(ctx(TEACHER)))
    await assertSucceeds(lift(ctx(TEACHER)))
  })
})

describe('school_directory · the registration page dropdown', () => {
  // A well-formed entry as lib/schoolDirectory.js writes it. The rule pins
  // created_at to request.time, which serverTimestamp() satisfies.
  const entry = (by = TEACHER) => ({
    name: 'University of Cebu-Banilad',
    abbreviation: 'UCB',
    created_by: by,
    created_at: serverTimestamp(),
  })

  it('is readable with no account at all — the register form is pre-auth', async () => {
    await assertSucceeds(
      getDoc(doc(testEnv.unauthenticatedContext().firestore(), 'school_directory', 'ucb')),
    )
  })

  it('lets a signed-in user create an entry under its lowercased abbreviation', async () => {
    await assertSucceeds(setDoc(doc(ctx(TEACHER), 'school_directory', 'ucb'), entry()))
  })

  it('refuses a doc id that is not the lowercased abbreviation', async () => {
    // The id is the uniqueness guarantee; an entry filed elsewhere would let
    // "UCB" exist twice.
    await assertFails(setDoc(doc(ctx(TEACHER), 'school_directory', 'elsewhere'), entry()))
  })

  it('refuses creation signed out or signed as someone else', async () => {
    await assertFails(
      setDoc(doc(testEnv.unauthenticatedContext().firestore(), 'school_directory', 'ucb'), entry()),
    )
    await assertFails(setDoc(doc(ctx(STUDENT), 'school_directory', 'ucb'), entry(TEACHER)))
  })

  it('refuses extra fields and malformed abbreviations', async () => {
    await assertFails(
      setDoc(doc(ctx(TEACHER), 'school_directory', 'ucb'), { ...entry(), login_prefix: 'ucb' }),
    )
    await assertFails(
      setDoc(doc(ctx(TEACHER), 'school_directory', 'u c b'), { ...entry(), abbreviation: 'U C B' }),
    )
  })

  it('refuses client rewrites or deletes of an existing entry', async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'school_directory', 'ucb'), {
        name: 'University of Cebu-Banilad',
        abbreviation: 'UCB',
      })
    })
    await assertFails(updateDoc(doc(ctx(TEACHER), 'school_directory', 'ucb'), { name: 'Hijacked U' }))
    await assertFails(deleteDoc(doc(ctx(TEACHER), 'school_directory', 'ucb')))
  })
})

describe('subscription_requests · the Institution path on /register', () => {
  // T-162: this must be the exact shape register.jsx's details() actually
  // sends. It used to hard-code `gender: 'female'` — a field the form
  // stopped sending back in T-109 — so every test here was green against a
  // payload production never produces, while the rules still demanded the
  // field and refused every real request. No `gender` / `gender_custom` key
  // belongs in this helper again unless the form sends one.
  const request = (overrides = {}) => ({
    uid: TEACHER,
    first_name: 'Maykel',
    last_name: 'Dela Cruz',
    phone: '09171234567',
    school_name: 'University of Cebu-Banilad',
    school_type: 'private',
    academic_calendar: 'school_year',
    position: 'faculty',
    email: 'maykel@ucb.edu.ph',
    // 2026-12-05: the school year chosen on step 3 of /register.
    school_year: '2026-2027',
    teacher_seats: 20,
    students_per_teacher: 120,
    student_seats: 2400,
    // 2026-12-06: chosen in the registration popup, sent on every request.
    payment_option: 'full',
    status: 'pending',
    created_at: serverTimestamp(),
    ...overrides,
  })

  // 2026-12-06 (owner decision): Full Payment or 50% Down Payment is picked
  // at registration and saved on the request. Nothing is charged there.
  it('takes either payment option, and refuses anything else', async () => {
    await assertSucceeds(
      setDoc(doc(collection(ctx(TEACHER), 'subscription_requests')), request({ payment_option: 'half' })),
    )
    await assertFails(
      setDoc(doc(collection(ctx(TEACHER), 'subscription_requests')), request({ payment_option: 'quarter' })),
    )
    await assertFails(
      setDoc(doc(collection(ctx(TEACHER), 'subscription_requests')), request({ payment_option: 50 })),
    )
  })

  it('still files a request with no payment option — the shape before 2026-12-06', async () => {
    const older = request()
    delete older.payment_option
    await assertSucceeds(setDoc(doc(collection(ctx(TEACHER), 'subscription_requests')), older))
  })

  it('lets a signed-in requester file their own request — the exact shape register.jsx sends', async () => {
    await assertSucceeds(
      setDoc(doc(collection(ctx(TEACHER), 'subscription_requests')), request()),
    )
  })

  // Option B (owner, 2026-11-16): an Institution may start at 3 teachers.
  // The rule is the floor of both policies; approval enforces the active one.
  it('accepts a 3-teacher request and refuses 2 teachers (Option B minimum)', async () => {
    await assertSucceeds(
      setDoc(doc(collection(ctx(TEACHER), 'subscription_requests')),
        request({ teacher_seats: 3, students_per_teacher: 30, student_seats: 90 })),
    )
    await assertFails(
      setDoc(doc(collection(ctx(TEACHER), 'subscription_requests')),
        request({ teacher_seats: 2, students_per_teacher: 30, student_seats: 60 })),
    )
  })

  // Option B (owner, 2026-12-08): up to 400 students per teacher.
  it('accepts 400 students per teacher and refuses 405', async () => {
    await assertSucceeds(
      setDoc(doc(collection(ctx(TEACHER), 'subscription_requests')),
        request({ teacher_seats: 3, students_per_teacher: 400, student_seats: 1200 })),
    )
    await assertFails(
      setDoc(doc(collection(ctx(TEACHER), 'subscription_requests')),
        request({ teacher_seats: 3, students_per_teacher: 405, student_seats: 1215 })),
    )
  })

  it('lets a middle name through', async () => {
    await assertSucceeds(
      setDoc(
        doc(collection(ctx(TEACHER), 'subscription_requests')),
        request({ middle_name: 'Santos' }),
      ),
    )
  })

  // T-169: the abbreviation register.jsx now sends alongside the request, so
  // it can reach the school record at approval instead of staying stuck in
  // school_directory. Optional — a request filed before this field existed
  // must still be writable without it.
  it('lets the school abbreviation through (T-169)', async () => {
    // T-272: the abbreviation must name a directory row that exists — the
    // one register.jsx picked or created a moment earlier.
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'school_directory', 'ucb'), { name: 'University of Cebu-Banilad', abbreviation: 'UCB' })
    })
    await assertSucceeds(
      setDoc(
        doc(collection(ctx(TEACHER), 'subscription_requests')),
        request({ school_abbr: 'UCB' }),
      ),
    )
  })

  // 2026-12-05: the institution chooses its school year at registration. It
  // is ONE school year, so the second year must be the first plus one -- the
  // picker keeps them apart by one, and the rule refuses a span the picker
  // would never produce (2026-2031), or any other spelling.
  it('accepts a consecutive school year, and a request with none (filed before the field)', async () => {
    for (const school_year of ['2026-2027', '2030-2031', '2099-2100']) {
      await assertSucceeds(
        setDoc(doc(collection(ctx(TEACHER), 'subscription_requests')), request({ school_year })),
      )
    }
    const without = request()
    delete without.school_year
    await assertSucceeds(
      setDoc(doc(collection(ctx(TEACHER), 'subscription_requests')), without),
    )
  })

  it('refuses a school year that is not one school year', async () => {
    for (const school_year of ['2026-2031', '2027-2026', '2026-2026', '2026 - 2027', '26-27', '2026', 'SY 2026-2027', '', 2026]) {
      await assertFails(
        setDoc(doc(collection(ctx(TEACHER), 'subscription_requests')), request({ school_year })),
      )
    }
  })

  it('still files a request with no abbreviation at all — a request filed before T-169', async () => {
    await assertSucceeds(
      setDoc(doc(collection(ctx(TEACHER), 'subscription_requests')), request()),
    )
  })

  it('refuses a stray gender key — T-109 dropped the field, so the rule no longer permits it at all', async () => {
    await assertFails(
      setDoc(doc(collection(ctx(TEACHER), 'subscription_requests')), request({ gender: 'female' })),
    )
  })

  it('refuses a request signed with someone else’s uid', async () => {
    await assertFails(
      setDoc(doc(collection(ctx(TEACHER), 'subscription_requests')), request({ uid: 'someone-else' })),
    )
  })

  it('never lets the requester read their own request back', async () => {
    const ref = doc(collection(ctx(TEACHER), 'subscription_requests'))
    await setDoc(ref, request())
    await assertFails(getDoc(ref))
  })
})

/*
 * T-272: a Super Admin purge retires the purged school's directory row
 * (`status: 'retired'`, Admin SDK) instead of deleting it. The registration
 * page's list may be stale, and anyone can hand-make a request, so the rule —
 * not the dropdown — refuses a NEW affiliation to a retired or missing row,
 * while every profile already carrying it keeps working.
 */
describe('school_directory lifecycle · purged schools cannot be newly chosen (T-272)', () => {
  const NEWCOMER = 'newcomer-272'
  const ctxEmail = (uid, email) => testEnv.authenticatedContext(uid, { email }).firestore()
  const profile = (overrides = {}) => ({
    role: 'teacher', first_name: 'N', last_name: 'C', email: 'new@school.edu', ...overrides,
  })
  const request = (overrides = {}) => ({
    uid: NEWCOMER, first_name: 'M', last_name: 'D', phone: '09171234567',
    school_name: 'Purged Academy', school_type: 'private', academic_calendar: 'school_year',
    position: 'admin', email: 'new@school.edu', teacher_seats: 20, students_per_teacher: 120,
    student_seats: 2400, status: 'pending', created_at: serverTimestamp(), ...overrides,
  })
  async function seedDirectory() {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'school_directory', 'pa'), { name: 'Purged Academy', abbreviation: 'PA', status: 'retired', retired_school_id: 's-gone' })
      await setDoc(doc(db, 'school_directory', 'live'), { name: 'Live High', abbreviation: 'LIVE', status: 'active' })
      await setDoc(doc(db, 'school_directory', 'old'), { name: 'Old College', abbreviation: 'OLD' }) // legacy: no status
      // T-256: a purge has fenced this school and is still removing it.
      await setDoc(doc(db, 'school_directory', 'rg'), { name: 'Going Academy', abbreviation: 'RG', status: 'retiring', retiring_operation_id: 'subscriber_s-rg' })
      await setDoc(doc(db, 'users', 'rg-veteran'), { role: 'teacher', first_name: 'R', last_name: 'V', teaching_school_id: 'rg', teaching_school_name: 'Going Academy' })
      // A teacher who joined Purged Academy before it was purged.
      await setDoc(doc(db, 'users', 'veteran'), { role: 'teacher', first_name: 'V', last_name: 'T', teaching_school_id: 'pa', teaching_school_name: 'Purged Academy' })
    })
  }
  beforeEach(seedDirectory)

  it('C/D: refuses a new profile pointing at a retired entry — the stale dropdown case', async () => {
    await assertFails(setDoc(doc(ctxEmail(NEWCOMER, 'new@school.edu'), 'users', NEWCOMER),
      profile({ teaching_school_id: 'pa', teaching_school_name: 'Purged Academy' })))
  })

  it('D: refuses a new profile pointing at an entry that does not exist', async () => {
    await assertFails(setDoc(doc(ctxEmail(NEWCOMER, 'new@school.edu'), 'users', NEWCOMER),
      profile({ teaching_school_id: 'nowhere', teaching_school_name: 'Nowhere' })))
  })

  it('E/F: accepts an active entry and a legacy entry with no status', async () => {
    await assertSucceeds(setDoc(doc(ctxEmail(NEWCOMER, 'new@school.edu'), 'users', NEWCOMER),
      profile({ teaching_school_id: 'live', teaching_school_name: 'Live High' })))
    await assertSucceeds(setDoc(doc(ctxEmail('newcomer-2', 'n2@school.edu'), 'users', 'newcomer-2'),
      profile({ email: 'n2@school.edu', teaching_school_id: 'old', teaching_school_name: 'Old College' })))
  })

  it('still accepts a profile with no school at all', async () => {
    await assertSucceeds(setDoc(doc(ctxEmail(NEWCOMER, 'new@school.edu'), 'users', NEWCOMER), profile()))
  })

  it('G: a teacher already affiliated with the purged school keeps editing their profile', async () => {
    await assertSucceeds(updateDoc(doc(ctx('veteran'), 'users', 'veteran'), { first_name: 'Vee' }))
  })

  it('D: refuses switching a profile onto a retired entry, allows switching to an active one', async () => {
    await assertFails(updateDoc(doc(ctx(TEACHER), 'users', TEACHER), { teaching_school_id: 'pa', teaching_school_name: 'Purged Academy' }))
    await assertSucceeds(updateDoc(doc(ctx(TEACHER), 'users', TEACHER), { teaching_school_id: 'live', teaching_school_name: 'Live High' }))
  })

  it('C/D: refuses an Institution request naming a retired or missing abbreviation; accepts an active one', async () => {
    const reqs = (uid) => doc(collection(ctxEmail(uid, 'new@school.edu'), 'subscription_requests'))
    await assertFails(setDoc(reqs(NEWCOMER), request({ school_abbr: 'PA' })))
    await assertFails(setDoc(reqs(NEWCOMER), request({ school_abbr: 'NOPE' })))
    await assertSucceeds(setDoc(reqs(NEWCOMER), request({ school_name: 'Live High', school_abbr: 'LIVE' })))
  })

  it('T-256: refuses every NEW affiliation to a school whose purge is unfinished (retiring)', async () => {
    await assertFails(setDoc(doc(ctxEmail(NEWCOMER, 'new@school.edu'), 'users', NEWCOMER),
      profile({ teaching_school_id: 'rg', teaching_school_name: 'Going Academy' })))
    await assertFails(updateDoc(doc(ctx(TEACHER), 'users', TEACHER), { teaching_school_id: 'rg', teaching_school_name: 'Going Academy' }))
    await assertFails(setDoc(doc(collection(ctxEmail(NEWCOMER, 'new@school.edu'), 'subscription_requests')),
      request({ school_name: 'Going Academy', school_abbr: 'RG' })))
  })

  it('T-256: an existing affiliation to a retiring school is left alone; the client cannot clear retiring', async () => {
    await assertSucceeds(updateDoc(doc(ctx('rg-veteran'), 'users', 'rg-veteran'), { first_name: 'Arr' }))
    await assertFails(updateDoc(doc(ctx(TEACHER), 'school_directory', 'rg'), { status: 'active' }))
  })

  it('a client cannot retire, restore, or re-create a retired entry', async () => {
    await assertFails(updateDoc(doc(ctx(TEACHER), 'school_directory', 'pa'), { status: 'active' }))
    await assertFails(updateDoc(doc(ctx(TEACHER), 'school_directory', 'live'), { status: 'retired' }))
    await assertFails(setDoc(doc(ctx(TEACHER), 'school_directory', 'pa'), {
      name: 'Purged Academy', abbreviation: 'PA', created_by: TEACHER, created_at: serverTimestamp(),
    }))
    await assertFails(setDoc(doc(ctx(TEACHER), 'school_directory', 'fresh'), {
      name: 'Fresh School', abbreviation: 'FRESH', created_by: TEACHER, created_at: serverTimestamp(), status: 'retired',
    }))
  })

  it('L: a registration that lands before retirement keeps its affiliation; the next one after is refused', async () => {
    await assertSucceeds(setDoc(doc(ctxEmail(NEWCOMER, 'new@school.edu'), 'users', NEWCOMER),
      profile({ teaching_school_id: 'live', teaching_school_name: 'Live High' })))
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await updateDoc(doc(admin.firestore(), 'school_directory', 'live'), { status: 'retired' })
    })
    await assertFails(setDoc(doc(ctxEmail('late-1', 'late@school.edu'), 'users', 'late-1'),
      profile({ email: 'late@school.edu', teaching_school_id: 'live', teaching_school_name: 'Live High' })))
    await assertSucceeds(updateDoc(doc(ctxEmail(NEWCOMER, 'new@school.edu'), 'users', NEWCOMER), { phone: '09170000000' }))
  })
})

describe('payments · the PayMongo checkout flip (T-68)', () => {
  // Written only by the Flask subscription endpoints through the Admin SDK,
  // which these rules do not govern -- a client never gets to write one.
  async function seedPayment(ownerId) {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'payments', `pay-${ownerId}`), {
        owner_id: ownerId,
        amount: 3600,
        provider: 'paymongo',
        status: 'paid',
      })
    })
  }

  it('lets the paying teacher read their own payment', async () => {
    await seedPayment(TEACHER)
    await assertSucceeds(getDoc(doc(ctx(TEACHER), 'payments', `pay-${TEACHER}`)))
  })

  it('refuses a client write, even from the owner', async () => {
    await assertFails(
      setDoc(doc(ctx(TEACHER), 'payments', 'pay-new'), { owner_id: TEACHER, amount: 1, status: 'paid' }),
    )
  })

  it('refuses another teacher reading it', async () => {
    await seedPayment(TEACHER)
    await assertFails(getDoc(doc(ctx(STUDENT), 'payments', `pay-${TEACHER}`)))
  })
})

/* Checkout (Flask _payment_refusal) opens to a solo teacher only when
 * verification_status == 'approved', so the rules are what keep that field
 * out of everyone's reach but the Super Admin. */
describe('users · only the Super Admin approves a teacher (the gate on paying)', () => {
  const SOLO = 'solo-teacher'
  const seedPending = () => testEnv.withSecurityRulesDisabled(async (admin) => {
    await setDoc(doc(admin.firestore(), 'users', SOLO), { role: 'teacher', email: 'solo@example.test', verification_status: 'pending' })
    await setDoc(doc(admin.firestore(), 'users', ADMIN), { role: 'admin', school_id: 'school-1' })
  })

  it('refuses a self-registration that starts approved', async () => {
    await assertFails(setDoc(doc(ctx('new-teacher', { email: 'new@example.test' }), 'users', 'new-teacher'),
      { role: 'teacher', email: 'new@example.test', verification_status: 'approved' }))
  })

  it('refuses a pending teacher approving themselves', async () => {
    await seedPending()
    await assertFails(updateDoc(doc(ctx(SOLO), 'users', SOLO), { verification_status: 'approved' }))
  })

  it('refuses a school admin approving a solo teacher', async () => {
    await seedPending()
    await assertFails(updateDoc(doc(ctx(ADMIN), 'users', SOLO), { verification_status: 'approved' }))
  })

  it('lets the Super Admin approve', async () => {
    await seedPending()
    await assertSucceeds(updateDoc(doc(ctx('dev-1', { superadmin: true }), 'users', SOLO), { verification_status: 'approved' }))
  })

  // An existing account with no status verifies from the Account page to pay.
  const seedLegacy = () => testEnv.withSecurityRulesDisabled(async (admin) => {
    await setDoc(doc(admin.firestore(), 'users', SOLO), { role: 'teacher', email: 'solo@example.test', subscription_status: 'active' })
  })

  it('lets an existing teacher with no status send their ID for review', async () => {
    await seedLegacy()
    await assertSucceeds(updateDoc(doc(ctx(SOLO), 'users', SOLO), {
      verification_status: 'pending', verification_context: 'payment', verification_id_type: 'prc',
      verification_id_number: '1234567', verification_id_link: 'https://example.test/id', verification_submitted_at: serverTimestamp(),
    }))
  })

  it('refuses an existing teacher with no status approving themselves', async () => {
    await seedLegacy()
    await assertFails(updateDoc(doc(ctx(SOLO), 'users', SOLO), { verification_status: 'approved', verification_context: 'payment' }))
  })
})

describe('payment_test_accounts · TEST-payment enrollment is server-only', () => {
  it('refuses an owner enrolling themselves', async () => {
    await assertFails(setDoc(doc(ctx(TEACHER), 'payment_test_accounts', TEACHER), { enabled: true }))
  })

  it('refuses an owner reading their own enrollment', async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'payment_test_accounts', TEACHER), { enabled: true })
    })
    await assertFails(getDoc(doc(ctx(TEACHER), 'payment_test_accounts', TEACHER)))
  })
})

/* ────────────────────────────────────────────────────────────────────────
 * A teacher handles the students in their own classes (2026-08-31).
 *
 * users.teacher_ids is written by the server from the rosters
 * (services/roster_sync.py); the rules read it. OWN_TEACHER owns class-1
 * with STUDENT on it; FOREIGN_TEACHER owns nothing STUDENT is on. Every
 * read a teacher screen makes is tried as both, and every way a client
 * could forge the link is tried as the owner.
 * ──────────────────────────────────────────────────────────────────────── */
const OWN_TEACHER = TEACHER
const FOREIGN_TEACHER = 'teacher-2'

async function seedRoster() {
  await testEnv.withSecurityRulesDisabled(async (admin) => {
    const db = admin.firestore()
    // OWN_TEACHER and FOREIGN_TEACHER share a school_id: the "School
    // Colleagues" card (hooks/useSchoolColleagues.js) needs same-school
    // teachers to read each other (T-213, audit F-13) -- this fixture's
    // other tests are all about class/roster ownership, which school_id
    // does not touch.
    await setDoc(doc(db, 'users', OWN_TEACHER), { role: 'teacher', first_name: 'T', last_name: 'R', school_id: 'school-1' })
    await setDoc(doc(db, 'users', FOREIGN_TEACHER), { role: 'teacher', first_name: 'F', last_name: 'T', school_id: 'school-1' })
    await setDoc(doc(db, 'users', STUDENT), { role: 'student', first_name: 'A', last_name: 'B', teacher_ids: [OWN_TEACHER] })
    await setDoc(doc(db, 'classes', 'class-1'), { teacher_id: OWN_TEACHER, student_ids: [STUDENT] })
    await setDoc(doc(db, 'classes', 'class-2'), { teacher_id: FOREIGN_TEACHER, student_ids: [] })
    await setDoc(doc(db, 'student_performance', `class-1_${STUDENT}`), { class_id: 'class-1', student_id: STUDENT, risk_probability: 0.2 })
    await setDoc(doc(db, 'remediations', 'plan-1'), { kind: 'plan', class_id: 'class-1', created_by: OWN_TEACHER })
    await setDoc(doc(db, 'guardian_links', `${STUDENT}_g1`), { student_uid: STUDENT, guardian_uid: 'g1', status: 'approved' })
    await setDoc(doc(db, 'consent_records', STUDENT), { parent_id: 'g1', status: 'approved', is_minor: true })
    await setDoc(doc(db, 'gradebooks', 'class-1'), { configured: true })
    await setDoc(doc(db, 'gradebooks', 'class-1', 'entries', STUDENT), { student_id: STUDENT, final: 90 })
  })
  await seedAttempt('a-own', { status: 'submitted', total_score: 8 })
}

describe('a teacher reads only the students they handle', () => {
  beforeEach(seedRoster)

  it('the roster query the whole app uses: documentId in [...] is judged per student', async () => {
    const q = (uid) => getDocs(query(collection(ctx(uid), 'users'), where(documentId(), 'in', [STUDENT])))
    await assertSucceeds(q(OWN_TEACHER))
    await assertFails(q(FOREIGN_TEACHER))
  })

  it('a single profile read follows the same line', async () => {
    await assertSucceeds(getDoc(doc(ctx(OWN_TEACHER), 'users', STUDENT)))
    await assertFails(getDoc(doc(ctx(FOREIGN_TEACHER), 'users', STUDENT)))
  })

  it('teacher profiles stay readable by a same-school teacher (the Your school card)', async () => {
    await assertSucceeds(getDoc(doc(ctx(FOREIGN_TEACHER), 'users', OWN_TEACHER)))
  })

  it('refuses a different-school teacher the same read (T-213, audit F-13)', async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'users', FOREIGN_TEACHER), {
        role: 'teacher', first_name: 'F', last_name: 'T', school_id: 'school-9',
      })
    })
    await assertFails(getDoc(doc(ctx(FOREIGN_TEACHER), 'users', OWN_TEACHER)))
  })

  it('quiz attempts, risk snapshots and remediations: the class owner, through a class_id filter', async () => {
    for (const coll of ['quiz_attempts', 'student_performance', 'remediations']) {
      const q = (uid) => getDocs(query(collection(ctx(uid), coll), where('class_id', '==', 'class-1')))
      await assertSucceeds(q(OWN_TEACHER))
      await assertFails(q(FOREIGN_TEACHER))
    }
    // and without the filter the rules cannot prove ownership, so even the owner is refused
    await assertFails(getDocs(query(collection(ctx(OWN_TEACHER), 'quiz_attempts'), where('quiz_id', '==', 'quiz-1'))))
  })

  it('grade entries: the class owner only', async () => {
    await assertSucceeds(getDoc(doc(ctx(OWN_TEACHER), 'gradebooks', 'class-1', 'entries', STUDENT)))
    await assertFails(getDoc(doc(ctx(FOREIGN_TEACHER), 'gradebooks', 'class-1', 'entries', STUDENT)))
  })

  it('guardian links and consent: the student’s own teacher, via a get() on the student', async () => {
    const links = (uid) => getDocs(query(collection(ctx(uid), 'guardian_links'), where('student_uid', '==', STUDENT)))
    await assertSucceeds(links(OWN_TEACHER))
    await assertFails(links(FOREIGN_TEACHER))
    await assertSucceeds(getDoc(doc(ctx(OWN_TEACHER), 'consent_records', STUDENT)))
    await assertFails(getDoc(doc(ctx(FOREIGN_TEACHER), 'consent_records', STUDENT)))
  })

  it('a teacher edits roster fields only on a student they handle', async () => {
    await assertSucceeds(updateDoc(doc(ctx(OWN_TEACHER), 'users', STUDENT), { section: 'Rizal' }))
    await assertFails(updateDoc(doc(ctx(FOREIGN_TEACHER), 'users', STUDENT), { section: 'Rizal' }))
  })

  it('no client can forge the link: teacher_ids is server-owned', async () => {
    await assertFails(updateDoc(doc(ctx(OWN_TEACHER), 'users', STUDENT), { teacher_ids: [OWN_TEACHER, FOREIGN_TEACHER] }))
    await assertFails(updateDoc(doc(ctx(FOREIGN_TEACHER), 'users', STUDENT), { teacher_ids: [FOREIGN_TEACHER] }))
    await assertFails(updateDoc(doc(ctx(STUDENT), 'users', STUDENT), { teacher_ids: [] }))
    await assertFails(setDoc(doc(ctx(OWN_TEACHER), 'users', 'new-student'), { role: 'student', teacher_ids: [OWN_TEACHER] }))
  })

  it('no client can change a roster or an owner: that is Flask’s (services/roster_sync.py)', async () => {
    await assertFails(updateDoc(doc(ctx(OWN_TEACHER), 'classes', 'class-1'), { student_ids: [] }))
    await assertFails(updateDoc(doc(ctx(OWN_TEACHER), 'classes', 'class-1'), { teacher_id: FOREIGN_TEACHER }))
    await assertFails(deleteDoc(doc(ctx(OWN_TEACHER), 'classes', 'class-1')))
    // the edits a teacher still makes on their own class go through
    await assertSucceeds(updateDoc(doc(ctx(OWN_TEACHER), 'classes', 'class-1'), { section: 'Rizal' }))
    // creating a class: own, and empty
    await assertSucceeds(setDoc(doc(ctx(OWN_TEACHER), 'classes', 'class-new'), { teacher_id: OWN_TEACHER, student_ids: [], start_date: '2026-08-10' }))
    await assertFails(setDoc(doc(ctx(OWN_TEACHER), 'classes', 'class-x'), { teacher_id: OWN_TEACHER, student_ids: [STUDENT], start_date: '2026-08-10' }))
    await assertFails(setDoc(doc(ctx(OWN_TEACHER), 'classes', 'class-y'), { teacher_id: FOREIGN_TEACHER, student_ids: [], start_date: '2026-08-10' }))
  })

  it('a student still reads their own records', async () => {
    await assertSucceeds(getDoc(doc(ctx(STUDENT), 'users', STUDENT)))
    await assertSucceeds(getDoc(doc(ctx(STUDENT), 'gradebooks', 'class-1', 'entries', STUDENT)))
    await assertSucceeds(getDocs(query(collection(ctx(STUDENT), 'quiz_attempts'), where('student_id', '==', STUDENT))))
  })
})

/* ────────────────────────────────────────────────────────────────────────
 * class_tasks (2026-09-13): activities, assignments and paper exams a
 * teacher publishes under a sub-module for ONE class.
 *
 * The rule reads class_id for everything: the owner of that class creates,
 * updates and deletes; an enrolled student reads only what is published;
 * a teacher who does not own the class is refused on all of it -- there is
 * deliberately no bare isTeacher() branch. The student's list query has to
 * carry BOTH filters the rule reads (class_id in [...], status ==
 * 'published'), which is what useStudentDeliverables sends; the last test
 * proves the same query without the status filter is refused, so nobody
 * "simplifies" it later.
 * ──────────────────────────────────────────────────────────────────────── */
const NON_ENROLLED = 'student-9'

async function seedClassTasks() {
  await testEnv.withSecurityRulesDisabled(async (admin) => {
    const db = admin.firestore()
    await setDoc(doc(db, 'users', FOREIGN_TEACHER), { role: 'teacher', first_name: 'F', last_name: 'T' })
    await setDoc(doc(db, 'users', NON_ENROLLED), { role: 'student', first_name: 'N', last_name: 'E', teacher_ids: [] })
    await setDoc(doc(db, 'classes', 'class-1'), { teacher_id: OWN_TEACHER, student_ids: [STUDENT, OTHER_STUDENT] })
    await setDoc(doc(db, 'classes', 'class-2'), { teacher_id: FOREIGN_TEACHER, student_ids: [NON_ENROLLED] })
    await setDoc(doc(db, 'class_tasks', 'task-pub'), {
      class_id: 'class-1', teacher_id: OWN_TEACHER, kind: 'assignment', title: 'Assignment 1',
      topic_id: 't1', status: 'published', opens_at: '2026-09-14T08:00', due_at: '2026-09-19T23:59', attachments: [],
    })
    await setDoc(doc(db, 'class_tasks', 'task-draft'), {
      class_id: 'class-1', teacher_id: OWN_TEACHER, kind: 'activity', title: 'Draft activity',
      topic_id: 't1', status: 'draft', opens_at: null, due_at: null, attachments: [],
    })
  })
}

const newTask = (over = {}) => ({
  class_id: 'class-1', teacher_id: OWN_TEACHER, kind: 'activity', title: 'Lab 1',
  topic_id: 't1', status: 'draft', opens_at: null, due_at: null, attachments: [], ...over,
})

describe('class_tasks · the class owner writes, the class reads', () => {
  beforeEach(seedClassTasks)

  it('the owner creates a task on their class under their own teacher_id', async () => {
    await assertSucceeds(setDoc(doc(ctx(OWN_TEACHER), 'class_tasks', 'new-1'), newTask()))
  })

  it('a foreign teacher cannot create one on that class, nor forge the owner’s id', async () => {
    await assertFails(setDoc(doc(ctx(FOREIGN_TEACHER), 'class_tasks', 'new-2'), newTask({ teacher_id: FOREIGN_TEACHER })))
    await assertFails(setDoc(doc(ctx(FOREIGN_TEACHER), 'class_tasks', 'new-3'), newTask()))
    // and the owner cannot stamp someone else as the author
    await assertFails(setDoc(doc(ctx(OWN_TEACHER), 'class_tasks', 'new-4'), newTask({ teacher_id: FOREIGN_TEACHER })))
  })

  it('the owner reads a task, and lists them with the class_id filter useClassTasks sends', async () => {
    await assertSucceeds(getDoc(doc(ctx(OWN_TEACHER), 'class_tasks', 'task-draft')))
    await assertSucceeds(getDocs(query(collection(ctx(OWN_TEACHER), 'class_tasks'), where('class_id', '==', 'class-1'))))
  })

  it('a foreign teacher is refused the read, the list, the update and the delete', async () => {
    await assertFails(getDoc(doc(ctx(FOREIGN_TEACHER), 'class_tasks', 'task-pub')))
    await assertFails(getDocs(query(collection(ctx(FOREIGN_TEACHER), 'class_tasks'), where('class_id', '==', 'class-1'))))
    await assertFails(updateDoc(doc(ctx(FOREIGN_TEACHER), 'class_tasks', 'task-pub'), { title: 'Hijacked' }))
    await assertFails(deleteDoc(doc(ctx(FOREIGN_TEACHER), 'class_tasks', 'task-pub')))
  })

  it('the owner updates (including publishing) and deletes', async () => {
    await assertSucceeds(updateDoc(doc(ctx(OWN_TEACHER), 'class_tasks', 'task-draft'), { status: 'published', due_at: '2026-09-20T23:59' }))
    await assertSucceeds(deleteDoc(doc(ctx(OWN_TEACHER), 'class_tasks', 'task-draft')))
  })

  it('an enrolled student reads a published task and is refused a draft', async () => {
    await assertSucceeds(getDoc(doc(ctx(STUDENT), 'class_tasks', 'task-pub')))
    await assertFails(getDoc(doc(ctx(STUDENT), 'class_tasks', 'task-draft')))
  })

  it('a student who is not on the class is refused even the published one', async () => {
    await assertFails(getDoc(doc(ctx(NON_ENROLLED), 'class_tasks', 'task-pub')))
  })

  it('a student never writes a task', async () => {
    await assertFails(setDoc(doc(ctx(STUDENT), 'class_tasks', 'new-5'), newTask({ teacher_id: STUDENT, status: 'published' })))
    await assertFails(updateDoc(doc(ctx(STUDENT), 'class_tasks', 'task-pub'), { due_at: '2027-01-01T00:00' }))
    await assertFails(deleteDoc(doc(ctx(STUDENT), 'class_tasks', 'task-pub')))
  })

  it('the exact list query useStudentDeliverables sends passes for an enrolled student', async () => {
    const q = (uid) => getDocs(query(
      collection(ctx(uid), 'class_tasks'),
      where('class_id', 'in', ['class-1']),
      where('status', '==', 'published'),
    ))
    await assertSucceeds(q(STUDENT))
    // and a student the class does not list is refused the same query
    await assertFails(q(NON_ENROLLED))
  })

  it('the same query without the status filter is refused — the rule cannot prove the draft branch', async () => {
    await assertFails(getDocs(query(collection(ctx(STUDENT), 'class_tasks'), where('class_id', 'in', ['class-1']))))
    await assertFails(getDocs(query(collection(ctx(STUDENT), 'class_tasks'), where('class_id', '==', 'class-1'))))
  })
})

/* ────────────────────────────────────────────────────────────────────────
 * task_submissions (2026-09-13, plan section 9): a student's hand-in for a
 * class task whose teacher switched the bin on.
 *
 * The student writes only their own, only onto a task that is published,
 * accepts submissions, and belongs to a class they are on; an update may
 * not move the row to another task, class or student. Teachers never write.
 * The teacher reads through the class -- so the teacher's list query must
 * carry class_id beside task_id, and the last write-side test proves a
 * task_id-only query is refused even for the owner, so nobody "simplifies"
 * useTaskSubmissions later. A student reads their own and nobody else's.
 * ──────────────────────────────────────────────────────────────────────── */
async function seedSubmissions() {
  await seedClassTasks()
  await testEnv.withSecurityRulesDisabled(async (admin) => {
    const db = admin.firestore()
    await updateDoc(doc(db, 'class_tasks', 'task-pub'), { accepts_submissions: true })
    await setDoc(doc(db, 'class_tasks', 'task-closed-bin'), {
      class_id: 'class-1', teacher_id: OWN_TEACHER, kind: 'assignment', title: 'No bin',
      topic_id: 't1', status: 'published', opens_at: null, due_at: null, attachments: [], accepts_submissions: false,
    })
    await setDoc(doc(db, 'class_tasks', 'task-elsewhere'), {
      class_id: 'class-2', teacher_id: FOREIGN_TEACHER, kind: 'assignment', title: 'Other class',
      topic_id: 't1', status: 'published', opens_at: null, due_at: null, attachments: [], accepts_submissions: true,
    })
    // OTHER_STUDENT has already handed in on task-pub.
    await setDoc(doc(db, 'task_submissions', `task-pub_${OTHER_STUDENT}`), submission({ student_id: OTHER_STUDENT }))
  })
}

const submission = (over = {}) => ({
  task_id: 'task-pub', class_id: 'class-1', student_id: STUDENT,
  attachment: { title: 'My doc', resource_type: 'link', url: 'https://docs.google.com/document/d/x' },
  note: '', submitted_at: serverTimestamp(), resubmitted_count: 0, ...over,
})

describe('task_submissions · the student hands in their own, the class reads', () => {
  beforeEach(seedSubmissions)

  it('a student creates their own submission on a published task that accepts them', async () => {
    await assertSucceeds(setDoc(doc(ctx(STUDENT), 'task_submissions', `task-pub_${STUDENT}`), submission()))
  })

  it('is refused on a draft task, on a task whose bin is off, and on a class they are not on', async () => {
    await assertFails(setDoc(doc(ctx(STUDENT), 'task_submissions', `task-draft_${STUDENT}`), submission({ task_id: 'task-draft' })))
    await assertFails(setDoc(doc(ctx(STUDENT), 'task_submissions', `task-closed-bin_${STUDENT}`), submission({ task_id: 'task-closed-bin' })))
    await assertFails(setDoc(doc(ctx(STUDENT), 'task_submissions', `task-elsewhere_${STUDENT}`), submission({ task_id: 'task-elsewhere', class_id: 'class-2' })))
  })

  it('cannot be written under another student’s id, nor with a class_id the task does not belong to', async () => {
    await assertFails(setDoc(doc(ctx(STUDENT), 'task_submissions', `task-pub_${OTHER_STUDENT}`), submission({ student_id: OTHER_STUDENT })))
    await assertFails(setDoc(doc(ctx(STUDENT), 'task_submissions', `task-pub_${STUDENT}`), submission({ class_id: 'class-2' })))
  })

  it('re-submits their own (a set at the same id), but cannot move it to another task, class or student', async () => {
    const own = doc(ctx(STUDENT), 'task_submissions', `task-pub_${STUDENT}`)
    await assertSucceeds(setDoc(own, submission()))
    await assertSucceeds(setDoc(own, submission({ note: 'Fixed the table.', resubmitted_count: 1 })))
    await assertFails(setDoc(own, submission({ task_id: 'task-closed-bin' })))
    await assertFails(setDoc(own, submission({ class_id: 'class-2' })))
    await assertFails(setDoc(own, submission({ student_id: OTHER_STUDENT })))
  })

  it('a teacher never writes a submission, even on their own class', async () => {
    await assertFails(setDoc(doc(ctx(OWN_TEACHER), 'task_submissions', `task-pub_${STUDENT}`), submission()))
    await assertFails(updateDoc(doc(ctx(OWN_TEACHER), 'task_submissions', `task-pub_${OTHER_STUDENT}`), { note: 'edited' }))
  })

  it('the owner reads the bin with the (class_id, task_id) query useTaskSubmissions sends, and is refused a task_id-only one', async () => {
    await assertSucceeds(getDocs(query(
      collection(ctx(OWN_TEACHER), 'task_submissions'),
      where('class_id', '==', 'class-1'),
      where('task_id', '==', 'task-pub'),
    )))
    await assertFails(getDocs(query(collection(ctx(OWN_TEACHER), 'task_submissions'), where('task_id', '==', 'task-pub'))))
    await assertSucceeds(getDoc(doc(ctx(OWN_TEACHER), 'task_submissions', `task-pub_${OTHER_STUDENT}`)))
  })

  it('a foreign teacher is refused every read and the delete; the owner may delete', async () => {
    await assertFails(getDoc(doc(ctx(FOREIGN_TEACHER), 'task_submissions', `task-pub_${OTHER_STUDENT}`)))
    await assertFails(getDocs(query(
      collection(ctx(FOREIGN_TEACHER), 'task_submissions'),
      where('class_id', '==', 'class-1'),
      where('task_id', '==', 'task-pub'),
    )))
    await assertFails(deleteDoc(doc(ctx(FOREIGN_TEACHER), 'task_submissions', `task-pub_${OTHER_STUDENT}`)))
    await assertSucceeds(deleteDoc(doc(ctx(OWN_TEACHER), 'task_submissions', `task-pub_${OTHER_STUDENT}`)))
  })

  it('a student reads their own rows with the student_id query useStudentDeliverables sends, and not another student’s', async () => {
    await assertSucceeds(getDocs(query(collection(ctx(OTHER_STUDENT), 'task_submissions'), where('student_id', '==', OTHER_STUDENT))))
    await assertSucceeds(getDoc(doc(ctx(OTHER_STUDENT), 'task_submissions', `task-pub_${OTHER_STUDENT}`)))
    await assertFails(getDoc(doc(ctx(STUDENT), 'task_submissions', `task-pub_${OTHER_STUDENT}`)))
    await assertFails(getDocs(query(collection(ctx(STUDENT), 'task_submissions'), where('task_id', '==', 'task-pub'))))
    await assertFails(deleteDoc(doc(ctx(OTHER_STUDENT), 'task_submissions', `task-pub_${OTHER_STUDENT}`)))
  })
})

/* T-125 (2026-10-03): the admin-creation closure (T-113 follow-up, commit
 * b9f9a9f) wrapped every isAdmin() guardian check in adminCannotGrantAdmin(),
 * which reads request.resource.data.role. On a delete request.resource is
 * null, so the read crashes → PERMISSION_DENIED. Guardian documents have no
 * role field anyway — the guard belongs only on users/{uid}, where role lives.
 * Fix: plain isAdmin() on all four guardian call sites. These tests pin that
 * the regression is gone and that the admin-escalation block on users is
 * still intact. */
describe('T-125 — admin guardian access restored; role-escalation block untouched', () => {
  const GUARDIAN = 'guardian-1'
  const LINK_ID = `${STUDENT}_${GUARDIAN}`
  const CODE = 'abc123'

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', ADMIN), { role: 'admin', school_id: 'school-1' })
      // Overrides seedRoles()'s school_id-less TEACHER so the "edit a
      // non-role field" check below has a same-school target (T-126).
      await setDoc(doc(db, 'users', TEACHER), { role: 'teacher', first_name: 'T', last_name: 'R', school_id: 'school-1' })
      // T-203: guardian_codes/guardian_links have no school_id of their own
      // now, so the admin branch is scoped through the student's -- this
      // describe's admin-can-act checks need STUDENT at the admin's school,
      // or sameSchoolAsUser() denies it as a cross-school mismatch.
      await setDoc(doc(db, 'users', STUDENT), { role: 'student', first_name: 'S', last_name: 'T', school_id: 'school-1' })
      await setDoc(doc(db, 'guardian_codes', CODE), {
        student_uid: STUDENT,
        is_minor: true,
      })
      await setDoc(doc(db, 'guardian_links', LINK_ID), {
        student_uid: STUDENT,
        guardian_uid: GUARDIAN,
        status: 'approved',
        is_minor: true,
        scopes: { can_view_grades: true, can_view_quiz_scores: true, can_view_attendance: true, can_view_analytics: true },
      })
    })
  })

  it('an admin can read a guardian link (was broken by T-125)', async () => {
    await assertSucceeds(getDoc(doc(ctx(ADMIN), 'guardian_links', LINK_ID)))
  })

  it('an admin can update a guardian link — e.g. revoke a guardian (was broken by T-125)', async () => {
    await assertSucceeds(updateDoc(doc(ctx(ADMIN), 'guardian_links', LINK_ID), {
      status: 'approved',
      scopes: { can_view_grades: false, can_view_quiz_scores: false, can_view_attendance: false, can_view_analytics: false },
    }))
  })

  it('an admin can delete a guardian link — full revocation (was broken by T-125)', async () => {
    await assertSucceeds(deleteDoc(doc(ctx(ADMIN), 'guardian_links', LINK_ID)))
  })

  it('an admin can delete a guardian code — rotation (was broken by T-125)', async () => {
    await assertSucceeds(deleteDoc(doc(ctx(ADMIN), 'guardian_codes', CODE)))
  })

  /* The admin-escalation block on users/{uid} must be unchanged — writing
   * role:'admin' onto a non-admin must still be denied. This is the most
   * important regression check: the fix must not open that door. */
  it('an admin still cannot escalate another user to admin on users/{uid}', async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'users', TEACHER), { role: 'teacher', first_name: 'T', last_name: 'R' })
    })
    await assertFails(
      updateDoc(doc(ctx(ADMIN), 'users', TEACHER), { role: 'admin' })
    )
  })

  it('an admin can still edit non-role fields on a user document', async () => {
    await assertSucceeds(
      updateDoc(doc(ctx(ADMIN), 'users', TEACHER), { first_name: 'Updated' })
    )
  })
})

/*
 * announcement_dismissals (T-195, 2026-10-25): a student hiding a read
 * announcement from their own list. Per-student only — proves a student
 * cannot write (or read) another student's dismissal, which is the whole
 * point of the feature: the owner's decision (b) was dismiss, never
 * teacher-visible delete.
 */
describe('announcement_dismissals · a student hides their own, never another\'s', () => {
  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'announcements', 'ann-1'), {
        teacher_id: TEACHER,
        class_id: 'class-1',
        title: 'Quiz on Monday',
        body: 'Bring a calculator.',
      })
    })
  })

  it('lets a student dismiss an announcement under their own id', async () => {
    await assertSucceeds(
      setDoc(doc(ctx(STUDENT), 'announcement_dismissals', `ann-1_${STUDENT}`), {
        announcement_id: 'ann-1',
        student_id: STUDENT,
        dismissed_at: serverTimestamp(),
      }),
    )
  })

  it('refuses a student writing a dismissal under another student\'s id', async () => {
    await assertFails(
      setDoc(doc(ctx(STUDENT), 'announcement_dismissals', `ann-1_${OTHER_STUDENT}`), {
        announcement_id: 'ann-1',
        student_id: OTHER_STUDENT,
        dismissed_at: serverTimestamp(),
      }),
    )
  })

  it('refuses a dismissal for an announcement that does not exist', async () => {
    await assertFails(
      setDoc(doc(ctx(STUDENT), 'announcement_dismissals', `ghost_${STUDENT}`), {
        announcement_id: 'ghost',
        student_id: STUDENT,
        dismissed_at: serverTimestamp(),
      }),
    )
  })

  it('lets a student read only their own dismissal, never another\'s', async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'announcement_dismissals', `ann-1_${STUDENT}`), {
        announcement_id: 'ann-1',
        student_id: STUDENT,
        dismissed_at: serverTimestamp(),
      })
      await setDoc(doc(admin.firestore(), 'announcement_dismissals', `ann-1_${OTHER_STUDENT}`), {
        announcement_id: 'ann-1',
        student_id: OTHER_STUDENT,
        dismissed_at: serverTimestamp(),
      })
    })
    await assertSucceeds(getDoc(doc(ctx(STUDENT), 'announcement_dismissals', `ann-1_${STUDENT}`)))
    await assertFails(getDoc(doc(ctx(STUDENT), 'announcement_dismissals', `ann-1_${OTHER_STUDENT}`)))
  })

  it('refuses a teacher writing a dismissal on a student\'s behalf', async () => {
    await assertFails(
      setDoc(doc(ctx(TEACHER), 'announcement_dismissals', `ann-1_${STUDENT}`), {
        announcement_id: 'ann-1',
        student_id: STUDENT,
        dismissed_at: serverTimestamp(),
      }),
    )
  })

  it('refuses updating or deleting a dismissal once written — there is no undo', async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'announcement_dismissals', `ann-1_${STUDENT}`), {
        announcement_id: 'ann-1',
        student_id: STUDENT,
        dismissed_at: serverTimestamp(),
      })
    })
    await assertFails(updateDoc(doc(ctx(STUDENT), 'announcement_dismissals', `ann-1_${STUDENT}`), { student_id: STUDENT }))
    await assertFails(deleteDoc(doc(ctx(STUDENT), 'announcement_dismissals', `ann-1_${STUDENT}`)))
  })
})

/**
 * T-203 (audit F-02): `isAdmin()` is role-only, so an admin of one school
 * satisfied it for every OTHER school's documents across 20 collections --
 * `classes/{classId}` was the clearest case, `allow delete: if isAdmin()`
 * with no scope at all. None of these 20 carry a school_id of their own
 * (unlike users/subscriptions/payments, already scoped before this card),
 * so every admin branch below is now scoped through the uid the document
 * already belongs to -- a class's teacher_id, a submission's student_id --
 * compared against the CALLER's school_id via the lifted
 * sameSchoolAsCaller()/sameSchoolAsUser() helpers.
 *
 * One fixture per collection, owned by the FOREIGN (school-2) side; ADMIN
 * (school-1) is refused every one of them. FOREIGN_ADMIN (school-2) gets one
 * sanity check on `classes` proving a same-school admin still works -- the
 * fix narrows isAdmin(), it must not zero it out.
 */
describe('T-203 — an admin may act only within their own school (audit F-02)', () => {
  const FOREIGN_ADMIN = 'admin-10'
  const FOREIGN_TEACHER = 'teacher-10'
  const FOREIGN_STUDENT = 'student-10'
  const FOREIGN_GUARDIAN = 'guardian-10'
  const FOREIGN_CLASS = 'class-10'

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', ADMIN), { role: 'admin', first_name: 'A', last_name: 'D', school_id: 'school-1' })
      await setDoc(doc(db, 'users', TEACHER), { role: 'teacher', first_name: 'T', last_name: 'R', school_id: 'school-1' })
      await setDoc(doc(db, 'users', STUDENT), { role: 'student', first_name: 'S', last_name: 'T', school_id: 'school-1' })
      await setDoc(doc(db, 'users', FOREIGN_ADMIN), { role: 'admin', first_name: 'F', last_name: 'A', school_id: 'school-2' })
      await setDoc(doc(db, 'users', FOREIGN_TEACHER), { role: 'teacher', first_name: 'F', last_name: 'T', school_id: 'school-2' })
      await setDoc(doc(db, 'users', FOREIGN_STUDENT), { role: 'student', first_name: 'F', last_name: 'S', school_id: 'school-2' })

      await setDoc(doc(db, 'classes', FOREIGN_CLASS), {
        teacher_id: FOREIGN_TEACHER, subject: 'Math', student_ids: [FOREIGN_STUDENT],
      })
      await setDoc(doc(db, 'gradebooks', FOREIGN_CLASS), { teacher_id: FOREIGN_TEACHER, grading_mode: 'deped_k12' })
      await setDoc(doc(db, 'gradebooks', FOREIGN_CLASS, 'entries', FOREIGN_STUDENT), {
        student_id: FOREIGN_STUDENT, final_grade: 90,
      })
      await setDoc(doc(db, 'announcements', 'ann-foreign'), {
        teacher_id: FOREIGN_TEACHER, class_id: FOREIGN_CLASS, title: 'x', body: 'y',
      })
      await setDoc(doc(db, 'announcement_dismissals', `ann-foreign_${FOREIGN_STUDENT}`), {
        announcement_id: 'ann-foreign', student_id: FOREIGN_STUDENT,
      })
      await setDoc(doc(db, 'quizzes', 'quiz-foreign'), {
        teacher_id: FOREIGN_TEACHER, class_id: FOREIGN_CLASS, title: 'Quiz',
      })
      await setDoc(doc(db, 'banked_questions', 'bq-foreign'), { teacher_id: FOREIGN_TEACHER, question_text: 'x' })
      await setDoc(doc(db, 'syllabi', 'syl-foreign'), { teacher_id: FOREIGN_TEACHER, class_id: FOREIGN_CLASS })
      await setDoc(doc(db, 'class_tasks', 'task-foreign'), {
        teacher_id: FOREIGN_TEACHER, class_id: FOREIGN_CLASS, status: 'draft',
      })
      await setDoc(doc(db, 'task_submissions', 'sub-foreign'), {
        task_id: 'task-foreign', class_id: FOREIGN_CLASS, student_id: FOREIGN_STUDENT,
      })
      await setDoc(doc(db, 'quiz_attempts', 'attempt-foreign'), {
        quiz_id: 'quiz-foreign', class_id: FOREIGN_CLASS, student_id: FOREIGN_STUDENT,
        status: 'in_progress', started_at: new Date('2026-04-10T09:00:00Z'),
      })
      await setDoc(doc(db, 'remediations', 'rem-foreign'), { student_id: FOREIGN_STUDENT, class_id: FOREIGN_CLASS })
      await setDoc(doc(db, 'attendance_summaries', `${FOREIGN_CLASS}_${FOREIGN_STUDENT}`), {
        class_id: FOREIGN_CLASS, student_id: FOREIGN_STUDENT,
      })
      await setDoc(doc(db, 'student_performance', 'perf-foreign'), {
        class_id: FOREIGN_CLASS, student_id: FOREIGN_STUDENT,
      })
      await setDoc(doc(db, 'guardian_codes', 'FGN123'), {
        student_uid: FOREIGN_STUDENT, is_minor: false,
        default_scopes: {
          can_view_grades: false, can_view_quiz_scores: false,
          can_view_attendance: false, can_view_analytics: false,
        },
      })
      await setDoc(doc(db, 'guardian_links', `${FOREIGN_STUDENT}_${FOREIGN_GUARDIAN}`), {
        student_uid: FOREIGN_STUDENT, guardian_uid: FOREIGN_GUARDIAN, status: 'pending', is_minor: false,
        scopes: {
          can_view_grades: false, can_view_quiz_scores: false,
          can_view_attendance: false, can_view_analytics: false,
        },
      })
      await setDoc(doc(db, 'consent_records', FOREIGN_STUDENT), {
        student_id: FOREIGN_STUDENT, parent_id: FOREIGN_GUARDIAN, is_minor: false, status: 'approved',
      })
      await setDoc(doc(db, 'attendance_contests', 'ac-foreign'), {
        student_id: FOREIGN_STUDENT, class_id: FOREIGN_CLASS, status: 'pending',
      })
      await setDoc(doc(db, 'grade_contests', 'gc-foreign'), {
        student_id: FOREIGN_STUDENT, class_id: FOREIGN_CLASS, status: 'pending',
      })
      await setDoc(doc(db, 'notifications', 'notif-foreign'), {
        user_id: FOREIGN_STUDENT, class_id: FOREIGN_CLASS, created_by: FOREIGN_TEACHER, read: false,
      })
    })
  })

  it('refuses a foreign-school admin deleting a class', async () => {
    await assertFails(deleteDoc(doc(ctx(ADMIN), 'classes', FOREIGN_CLASS)))
  })

  it('lets the class\'s own-school admin delete it', async () => {
    await assertSucceeds(deleteDoc(doc(ctx(FOREIGN_ADMIN), 'classes', FOREIGN_CLASS)))
  })

  it('refuses a foreign-school admin deleting a gradebook', async () => {
    await assertFails(deleteDoc(doc(ctx(ADMIN), 'gradebooks', FOREIGN_CLASS)))
  })

  it('refuses a foreign-school admin reading a gradebook entry', async () => {
    await assertFails(getDoc(doc(ctx(ADMIN), 'gradebooks', FOREIGN_CLASS, 'entries', FOREIGN_STUDENT)))
  })

  it('refuses a foreign-school admin deleting an announcement', async () => {
    await assertFails(deleteDoc(doc(ctx(ADMIN), 'announcements', 'ann-foreign')))
  })

  it('refuses a foreign-school admin reading an announcement dismissal', async () => {
    await assertFails(getDoc(doc(ctx(ADMIN), 'announcement_dismissals', `ann-foreign_${FOREIGN_STUDENT}`)))
  })

  it('refuses a foreign-school admin deleting a quiz', async () => {
    await assertFails(deleteDoc(doc(ctx(ADMIN), 'quizzes', 'quiz-foreign')))
  })

  it('refuses a foreign-school admin reading a banked question', async () => {
    await assertFails(getDoc(doc(ctx(ADMIN), 'banked_questions', 'bq-foreign')))
  })

  it('refuses a foreign-school admin deleting a syllabus', async () => {
    await assertFails(deleteDoc(doc(ctx(ADMIN), 'syllabi', 'syl-foreign')))
  })

  it('refuses a foreign-school admin deleting a class task', async () => {
    await assertFails(deleteDoc(doc(ctx(ADMIN), 'class_tasks', 'task-foreign')))
  })

  it('refuses a foreign-school admin deleting a task submission', async () => {
    await assertFails(deleteDoc(doc(ctx(ADMIN), 'task_submissions', 'sub-foreign')))
  })

  it('refuses a foreign-school admin deleting a quiz attempt', async () => {
    await assertFails(deleteDoc(doc(ctx(ADMIN), 'quiz_attempts', 'attempt-foreign')))
  })

  it('refuses a foreign-school admin deleting a remediation', async () => {
    await assertFails(deleteDoc(doc(ctx(ADMIN), 'remediations', 'rem-foreign')))
  })

  it('refuses a foreign-school admin deleting an attendance summary', async () => {
    await assertFails(deleteDoc(doc(ctx(ADMIN), 'attendance_summaries', `${FOREIGN_CLASS}_${FOREIGN_STUDENT}`)))
  })

  it('refuses a foreign-school admin deleting a student_performance snapshot', async () => {
    await assertFails(deleteDoc(doc(ctx(ADMIN), 'student_performance', 'perf-foreign')))
  })

  it('refuses a foreign-school admin deleting a guardian code', async () => {
    await assertFails(deleteDoc(doc(ctx(ADMIN), 'guardian_codes', 'FGN123')))
  })

  it('refuses a foreign-school admin deleting a guardian link', async () => {
    await assertFails(deleteDoc(doc(ctx(ADMIN), 'guardian_links', `${FOREIGN_STUDENT}_${FOREIGN_GUARDIAN}`)))
  })

  it('refuses a foreign-school admin deleting a consent record', async () => {
    await assertFails(deleteDoc(doc(ctx(ADMIN), 'consent_records', FOREIGN_STUDENT)))
  })

  it('refuses a foreign-school admin deleting an attendance contest', async () => {
    await assertFails(deleteDoc(doc(ctx(ADMIN), 'attendance_contests', 'ac-foreign')))
  })

  it('refuses a foreign-school admin deleting a grade contest', async () => {
    await assertFails(deleteDoc(doc(ctx(ADMIN), 'grade_contests', 'gc-foreign')))
  })

  it('refuses a foreign-school admin deleting a notification', async () => {
    await assertFails(deleteDoc(doc(ctx(ADMIN), 'notifications', 'notif-foreign')))
  })
})

/**
 * T-213 (audit F-13): three reads with no relationship check at all.
 * `/users/{uid}`'s teacher-profile clause was bare `resource.data.role ==
 * 'teacher'`; `/syllabi` and `/announcements` were bare `signedIn()`. Any
 * signed-in account, any school, any role, could read any teacher's full
 * profile (including email), any syllabus, any announcement (free text that
 * routinely names students).
 *
 * Fix scopes each to: a student actually taught by that teacher (via the
 * student's own teacher_ids -- NOT a school_id compare, since a solo
 * teacher and their self-enrolled students have no school_id at all and
 * that compare would have denied the single most common account shape on
 * the platform), the owning teacher, and a same-school admin.
 * `announcements` additionally still allows isParent() -- a documented,
 * deliberate known-breadth gap (see the comment above the rule): there is
 * no student_id on that document to scope a guardian against.
 */
describe('T-213 — teacher profiles, syllabi and announcements are scoped to who actually needs them (audit F-13)', () => {
  const OTHER_TEACHER = 'teacher-20'
  const SAME_SCHOOL_ADMIN = 'admin-20'
  const FOREIGN_SCHOOL_ADMIN = 'admin-21'
  const PARENT = 'guardian-20'
  const UNRELATED_STUDENT = 'student-20'

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      // seedRoles() already gives STUDENT (and OTHER_STUDENT) teacher_ids:
      // [TEACHER] -- the "this really is my teacher" case this fix must
      // keep working. OTHER_TEACHER is a stranger: nobody's teacher_ids
      // names them. UNRELATED_STUDENT is taught by OTHER_TEACHER only, so
      // TEACHER's documents are a stranger's to them too.
      await setDoc(doc(db, 'users', OTHER_TEACHER), { role: 'teacher', first_name: 'O', last_name: 'T' })
      await setDoc(doc(db, 'users', UNRELATED_STUDENT), { role: 'student', first_name: 'U', last_name: 'S', teacher_ids: [OTHER_TEACHER] })
      await setDoc(doc(db, 'users', TEACHER), { role: 'teacher', first_name: 'T', last_name: 'R', school_id: 'school-1' })
      await setDoc(doc(db, 'users', SAME_SCHOOL_ADMIN), { role: 'admin', first_name: 'S', last_name: 'A', school_id: 'school-1' })
      await setDoc(doc(db, 'users', FOREIGN_SCHOOL_ADMIN), { role: 'admin', first_name: 'F', last_name: 'A', school_id: 'school-9' })
      await setDoc(doc(db, 'users', PARENT), { role: 'parent', first_name: 'P', last_name: 'G' })
      await setDoc(doc(db, 'syllabi', 'syl-mine'), { teacher_id: TEACHER, title: 'Algebra' })
      await setDoc(doc(db, 'syllabi', 'syl-stranger'), { teacher_id: OTHER_TEACHER, title: 'Chemistry' })
      await setDoc(doc(db, 'announcements', 'ann-mine'), {
        teacher_id: TEACHER, class_id: 'class-1', title: 'Quiz Friday', body: 'Bring a calculator.',
      })
    })
  })

  it('lets a student read the profile of their own teacher', async () => {
    await assertSucceeds(getDoc(doc(ctx(STUDENT), 'users', TEACHER)))
  })

  it('refuses a student reading the profile of a teacher who does not teach them', async () => {
    await assertFails(getDoc(doc(ctx(STUDENT), 'users', OTHER_TEACHER)))
  })

  it('refuses one teacher reading a colleague\'s profile with no relationship at all', async () => {
    await assertFails(getDoc(doc(ctx(OTHER_TEACHER), 'users', TEACHER)))
  })

  it('lets a student read the syllabus of the teacher who actually teaches them', async () => {
    await assertSucceeds(getDoc(doc(ctx(STUDENT), 'syllabi', 'syl-mine')))
  })

  it('refuses a student reading a syllabus from a teacher who does not teach them', async () => {
    await assertFails(getDoc(doc(ctx(STUDENT), 'syllabi', 'syl-stranger')))
  })

  it('lets the owning teacher read their own syllabus', async () => {
    await assertSucceeds(getDoc(doc(ctx(TEACHER), 'syllabi', 'syl-mine')))
  })

  it('lets a same-school admin read a syllabus', async () => {
    await assertSucceeds(getDoc(doc(ctx(SAME_SCHOOL_ADMIN), 'syllabi', 'syl-mine')))
  })

  it('refuses a different-school admin reading a syllabus', async () => {
    await assertFails(getDoc(doc(ctx(FOREIGN_SCHOOL_ADMIN), 'syllabi', 'syl-mine')))
  })

  it('lets a student read an announcement from the teacher who actually teaches them', async () => {
    await assertSucceeds(getDoc(doc(ctx(STUDENT), 'announcements', 'ann-mine')))
  })

  it('refuses a student reading an announcement from a teacher who does not teach them', async () => {
    await assertFails(getDoc(doc(ctx(UNRELATED_STUDENT), 'announcements', 'ann-mine')))
  })

  it('refuses an unrelated teacher reading another teacher\'s announcement', async () => {
    await assertFails(getDoc(doc(ctx(OTHER_TEACHER), 'announcements', 'ann-mine')))
  })

  it('lets the owning teacher read their own announcement', async () => {
    await assertSucceeds(getDoc(doc(ctx(TEACHER), 'announcements', 'ann-mine')))
  })

  it('lets a same-school admin read an announcement', async () => {
    await assertSucceeds(getDoc(doc(ctx(SAME_SCHOOL_ADMIN), 'announcements', 'ann-mine')))
  })

  it('refuses a different-school admin reading an announcement', async () => {
    await assertFails(getDoc(doc(ctx(FOREIGN_SCHOOL_ADMIN), 'announcements', 'ann-mine')))
  })

  it('FINDING-12: refuses a parent reading an announcement directly (must use /api/parent/announcements)', async () => {
    await assertFails(getDoc(doc(ctx(PARENT), 'announcements', 'ann-mine')))
  })

  // List queries -- what the student class screens (web and mobile) actually
  // run. The single-document reads above can pass while every list query is
  // refused: the engine allows a query only if the rule holds for every
  // document it could return, and the student branch reads teacher_id. The
  // class_id-only shape is what both apps shipped, and why the tab read
  // "No Announcements" (PR #28). The allowed cases use the web client's own
  // studentAnnouncementsQuery, so the shape shipped is the shape proven.
  describe('student announcement list queries', () => {
    beforeEach(async () => {
      await testEnv.withSecurityRulesDisabled(async (admin) => {
        await setDoc(doc(admin.firestore(), 'announcements', 'ann-stranger'), {
          teacher_id: OTHER_TEACHER, class_id: 'class-9', title: 'Lab report', body: 'Due Monday.',
        })
      })
    })

    it('refuses an enrolled student querying by class_id alone', async () => {
      await assertFails(getDocs(query(collection(ctx(STUDENT), 'announcements'), where('class_id', '==', 'class-1'))))
    })

    it('lets an enrolled student query by class_id and their class teacher, and returns the post', async () => {
      const snap = await assertSucceeds(getDocs(studentAnnouncementsQuery(ctx(STUDENT), 'class-1', TEACHER)))
      expect(snap.docs.map((d) => d.id)).toEqual(['ann-mine'])
    })

    it('answers an empty class with an empty result, not a refusal', async () => {
      const snap = await assertSucceeds(getDocs(studentAnnouncementsQuery(ctx(STUDENT), 'class-empty', TEACHER)))
      expect(snap.size).toBe(0)
    })

    it('refuses a student the teacher does not teach, even with both filters', async () => {
      await assertFails(getDocs(studentAnnouncementsQuery(ctx(UNRELATED_STUDENT), 'class-1', TEACHER)))
    })

    it('refuses an enrolled student querying announcements from a teacher who does not teach them', async () => {
      await assertFails(getDocs(studentAnnouncementsQuery(ctx(STUDENT), 'class-9', OTHER_TEACHER)))
    })

    it('still lets the teacher list their own announcements (teacher page shape)', async () => {
      await assertSucceeds(getDocs(query(collection(ctx(TEACHER), 'announcements'), where('teacher_id', '==', TEACHER))))
    })

    it('FINDING-12: refuses a parent listing announcements by class_id directly (must use /api/parent/announcements)', async () => {
      await assertFails(getDocs(query(collection(ctx(PARENT), 'announcements'), where('class_id', '==', 'class-1'))))
    })
  })
})

/**
 * FINDING-12 (audit 2026-11-24, revised owner requirement) — guardian
 * announcement access was unscoped, and guardians must not access general
 * announcements at all.
 *
 * Before this fix, `isParent()` in the announcement read rule let any
 * authenticated guardian read any school's free-text announcement bodies.
 * The fix removes `isParent()` entirely from the announcement rule.
 * Guardians receive only high-risk notifications about their authorized linked
 * children, written server-side by POST /api/notify-guardian-risk. The
 * announcement tab has been removed from the mobile parent class screen.
 *
 * Part A: announces collection — all guardian reads are refused.
 * Part B: notifications collection — guardians can read/mark-read their own
 *         high_risk_alert notifications (enforced by the existing
 *         notifications rule: `signedIn() && resource.data.user_id == request.auth.uid`).
 *
 * Scenarios 1–6 test announcement denial; scenario 7 tests unauthenticated
 * access; scenario 8 is a regression suite for teachers/students/admins.
 * Scenario 9 covers the notifications read rule for high-risk alerts.
 */
describe('FINDING-12 — guardian announcement access is now server-enforced, not client-filterable', () => {
  const F12_TEACHER = 'teacher-f12'
  const F12_OTHER_TEACHER = 'teacher-f12-other'
  const F12_STUDENT = 'student-f12'
  const F12_GUARDIAN = 'guardian-f12'
  const F12_GUARDIAN_NO_CHILD = 'guardian-f12-nolink'
  const F12_GUARDIAN_REVOKED = 'guardian-f12-revoked'
  const F12_GUARDIAN_MULTI = 'guardian-f12-multi'
  const F12_STUDENT_B = 'student-f12-b'
  const F12_ADMIN = 'admin-f12'

  const ann1 = 'ann-f12-class1'
  const ann2 = 'ann-f12-other-class'

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const adb = admin.firestore()

      // Teachers
      await setDoc(doc(adb, 'users', F12_TEACHER), {
        role: 'teacher', first_name: 'F', last_name: 'T', school_id: 'school-f12',
      })
      await setDoc(doc(adb, 'users', F12_OTHER_TEACHER), {
        role: 'teacher', first_name: 'O', last_name: 'T', school_id: 'school-f12-other',
      })

      // Students — teacher_ids drives the student rule, but is irrelevant to guardian tests
      await setDoc(doc(adb, 'users', F12_STUDENT), {
        role: 'student', first_name: 'S', last_name: 'F', teacher_ids: [F12_TEACHER],
      })
      await setDoc(doc(adb, 'users', F12_STUDENT_B), {
        role: 'student', first_name: 'S', last_name: 'B', teacher_ids: [F12_TEACHER],
      })

      // Guardians
      await setDoc(doc(adb, 'users', F12_GUARDIAN), { role: 'parent', first_name: 'G', last_name: 'F' })
      await setDoc(doc(adb, 'users', F12_GUARDIAN_NO_CHILD), { role: 'parent', first_name: 'G', last_name: 'N' })
      await setDoc(doc(adb, 'users', F12_GUARDIAN_REVOKED), { role: 'parent', first_name: 'G', last_name: 'R' })
      await setDoc(doc(adb, 'users', F12_GUARDIAN_MULTI), { role: 'parent', first_name: 'G', last_name: 'M' })

      // Admin
      await setDoc(doc(adb, 'users', F12_ADMIN), {
        role: 'admin', first_name: 'A', last_name: 'D', school_id: 'school-f12',
      })

      // Guardian links: approved link for F12_GUARDIAN → F12_STUDENT
      await setDoc(doc(adb, 'guardian_links', `${F12_STUDENT}_${F12_GUARDIAN}`), {
        student_uid: F12_STUDENT, guardian_uid: F12_GUARDIAN, status: 'approved', is_minor: true,
        scopes: { can_view_grades: true, can_view_quiz_scores: true, can_view_attendance: true, can_view_analytics: true },
      })

      // Multi-child guardian: approved links to both students
      await setDoc(doc(adb, 'guardian_links', `${F12_STUDENT}_${F12_GUARDIAN_MULTI}`), {
        student_uid: F12_STUDENT, guardian_uid: F12_GUARDIAN_MULTI, status: 'approved', is_minor: true,
        scopes: { can_view_grades: true, can_view_quiz_scores: true, can_view_attendance: true, can_view_analytics: true },
      })
      await setDoc(doc(adb, 'guardian_links', `${F12_STUDENT_B}_${F12_GUARDIAN_MULTI}`), {
        student_uid: F12_STUDENT_B, guardian_uid: F12_GUARDIAN_MULTI, status: 'approved', is_minor: true,
        scopes: { can_view_grades: true, can_view_quiz_scores: true, can_view_attendance: true, can_view_analytics: true },
      })

      // Revoked link — the guardian_links doc was deleted (the rule's delete path)
      // so there is intentionally NO guardian_links document for this pair.
      // F12_GUARDIAN_NO_CHILD has no guardian_links doc at all.

      // Announcements
      await setDoc(doc(adb, 'announcements', ann1), {
        teacher_id: F12_TEACHER, class_id: 'class-f12', title: 'Quiz Friday', body: 'Bring a calculator.',
      })
      await setDoc(doc(adb, 'announcements', ann2), {
        teacher_id: F12_OTHER_TEACHER, class_id: 'class-f12-other', title: 'Lab report', body: 'Due Monday.',
      })
    })
  })

  // Scenario 1 — FINDING-12: guardian with an approved link cannot access
  // announcements directly via Firestore (must go through the API).
  // Before the fix, this passed. After the fix, it must fail.
  it('Sc1: refuses a guardian with an approved link reading an announcement directly', async () => {
    await assertFails(getDoc(doc(ctx(F12_GUARDIAN), 'announcements', ann1)))
  })

  it('Sc1: refuses a guardian with an approved link listing announcements by class_id directly', async () => {
    await assertFails(
      getDocs(query(collection(ctx(F12_GUARDIAN), 'announcements'), where('class_id', '==', 'class-f12')))
    )
  })

  // Scenario 2 — guardian cannot read announcements from an unrelated class
  // within the same school (also blocked at the Firestore layer now)
  it('Sc2: refuses a guardian reading an announcement from an unrelated class at the same school', async () => {
    await assertFails(getDoc(doc(ctx(F12_GUARDIAN), 'announcements', ann2)))
  })

  // Scenario 3 — guardian cannot read announcements from another school
  it('Sc3: refuses a guardian reading an announcement from a different school', async () => {
    await assertFails(getDoc(doc(ctx(F12_GUARDIAN), 'announcements', ann2)))
  })

  // Scenario 4 — guardian with multiple linked children: still blocked at the
  // Firestore layer regardless of the number of children
  it('Sc4: refuses a multi-child guardian reading announcements directly', async () => {
    await assertFails(getDoc(doc(ctx(F12_GUARDIAN_MULTI), 'announcements', ann1)))
    await assertFails(getDoc(doc(ctx(F12_GUARDIAN_MULTI), 'announcements', ann2)))
  })

  // Scenario 5 — guardian with no linked children is refused
  it('Sc5: refuses a guardian with no linked children', async () => {
    await assertFails(getDoc(doc(ctx(F12_GUARDIAN_NO_CHILD), 'announcements', ann1)))
  })

  // Scenario 6 — guardian whose link was revoked (doc deleted) is refused
  it('Sc6: refuses a guardian whose link was revoked', async () => {
    // F12_GUARDIAN_REVOKED has no guardian_links document — same state as after revoke.
    await assertFails(getDoc(doc(ctx(F12_GUARDIAN_REVOKED), 'announcements', ann1)))
  })

  // Scenario 7 — unauthenticated access is refused
  it('Sc7: refuses unauthenticated read of an announcement', async () => {
    await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(), 'announcements', ann1)))
  })

  // Scenario 8 — regression: teacher, student, and admin access is preserved
  it('Sc8 regression: owning teacher can still read their own announcement', async () => {
    await assertSucceeds(getDoc(doc(ctx(F12_TEACHER), 'announcements', ann1)))
  })

  it('Sc8 regression: same-school admin can still read an announcement', async () => {
    await assertSucceeds(getDoc(doc(ctx(F12_ADMIN), 'announcements', ann1)))
  })

  it('Sc8 regression: an enrolled student (teacher_ids match) can still read an announcement', async () => {
    await assertSucceeds(getDoc(doc(ctx(F12_STUDENT), 'announcements', ann1)))
  })

  it('Sc8 regression: teacher can still create an announcement for their own class', async () => {
    await assertSucceeds(
      setDoc(doc(ctx(F12_TEACHER), 'announcements', 'ann-new-f12'), {
        teacher_id: F12_TEACHER, class_id: 'class-f12', title: 'New', body: 'Announcement.',
      })
    )
  })

  it('Sc8 regression: teacher can still delete their own announcement', async () => {
    await assertSucceeds(deleteDoc(doc(ctx(F12_TEACHER), 'announcements', ann1)))
  })

  it('Sc8 regression: same-school admin can still delete an announcement', async () => {
    await assertSucceeds(deleteDoc(doc(ctx(F12_ADMIN), 'announcements', ann1)))
  })

  // Scenario 9 — notifications rule: guardians can read their own
  // high_risk_alert notification (written by the Admin SDK, so bypasses
  // the client create rule).
  //
  // FINDING-12 multi-guardian fix: doc id is now per-guardian
  //   {student_id}_high_risk_{class_id}_{guardian_uid}
  // so two guardians linked to the same student each get their own document.
  describe('Sc9: guardian can read and mark-read their own high-risk notification', () => {
    // Per-guardian doc id (fixed from the shared id in the first implementation)
    const notifIdG1 = `${F12_STUDENT}_high_risk_class-f12_${F12_GUARDIAN}`
    const notifIdG2 = `${F12_STUDENT}_high_risk_class-f12_${F12_GUARDIAN_MULTI}`

    beforeEach(async () => {
      await testEnv.withSecurityRulesDisabled(async (admin) => {
        const adb = admin.firestore()
        // Simulates what POST /api/notify-guardian-risk writes via Admin SDK
        // for guardian 1.
        await setDoc(doc(adb, 'notifications', notifIdG1), {
          user_id: F12_GUARDIAN,
          class_id: 'class-f12',
          student_id: F12_STUDENT,
          created_by: F12_TEACHER,
          type: 'high_risk_alert',
          message: 'Your child has been flagged as HIGH RISK in Math.',
          risk_score: 0.72,
          link: null,
          read: false,
          created_at: new Date(),
        })
        // Simulates a second guardian linked to the same student — their
        // document is entirely separate (different id, different user_id).
        await setDoc(doc(adb, 'notifications', notifIdG2), {
          user_id: F12_GUARDIAN_MULTI,
          class_id: 'class-f12',
          student_id: F12_STUDENT,
          created_by: F12_TEACHER,
          type: 'high_risk_alert',
          message: 'Your child has been flagged as HIGH RISK in Math.',
          risk_score: 0.72,
          link: null,
          read: false,
          created_at: new Date(),
        })
      })
    })

    it('lets the addressed guardian (G1) read their high-risk notification', async () => {
      await assertSucceeds(getDoc(doc(ctx(F12_GUARDIAN), 'notifications', notifIdG1)))
    })

    it('lets a second linked guardian (G2) read their own notification', async () => {
      await assertSucceeds(getDoc(doc(ctx(F12_GUARDIAN_MULTI), 'notifications', notifIdG2)))
    })

    it('multi-guardian isolation: G1 cannot read G2\'s notification', async () => {
      // The per-guardian doc id ensures each guardian's notification is
      // only readable by that specific guardian.
      await assertFails(getDoc(doc(ctx(F12_GUARDIAN), 'notifications', notifIdG2)))
    })

    it('multi-guardian isolation: G2 cannot read G1\'s notification', async () => {
      await assertFails(getDoc(doc(ctx(F12_GUARDIAN_MULTI), 'notifications', notifIdG1)))
    })

    it('lets the guardian flip the read flag', async () => {
      await assertSucceeds(
        updateDoc(doc(ctx(F12_GUARDIAN), 'notifications', notifIdG1), { read: true })
      )
    })

    it('refuses the guardian editing any field other than read', async () => {
      await assertFails(
        updateDoc(doc(ctx(F12_GUARDIAN), 'notifications', notifIdG1), { message: 'Tampered' })
      )
    })

    it('refuses a guardian with no linked children reading any notification', async () => {
      await assertFails(getDoc(doc(ctx(F12_GUARDIAN_NO_CHILD), 'notifications', notifIdG1)))
    })

    it('refuses an unauthenticated user reading a notification', async () => {
      await assertFails(
        getDoc(doc(testEnv.unauthenticatedContext().firestore(), 'notifications', notifIdG1))
      )
    })

    it('refuses a guardian creating their own notification (must come from server)', async () => {
      await assertFails(
        setDoc(doc(ctx(F12_GUARDIAN), 'notifications', 'self-written-notif'), {
          user_id: F12_GUARDIAN,
          class_id: 'class-f12',
          created_by: F12_GUARDIAN,
          type: 'high_risk_alert',
          message: 'Self-written fake alert.',
          read: false,
        })
      )
    })
  })

  // Scenario 10 — risk_notification_state is a backend-internal collection;
  // no client can read or write it.
  describe('Sc10: risk_notification_state is inaccessible to all clients', () => {
    const stateId = `${F12_STUDENT}_class-f12_${F12_GUARDIAN}`

    beforeEach(async () => {
      await testEnv.withSecurityRulesDisabled(async (admin) => {
        await setDoc(doc(admin.firestore(), 'risk_notification_state', stateId), {
          student_id: F12_STUDENT, class_id: 'class-f12', guardian_uid: F12_GUARDIAN,
          last_notified_flag: 'high_risk', last_notified_at: new Date(),
        })
      })
    })

    it('refuses a teacher reading risk_notification_state', async () => {
      await assertFails(getDoc(doc(ctx(F12_TEACHER), 'risk_notification_state', stateId)))
    })

    it('refuses a guardian reading risk_notification_state', async () => {
      await assertFails(getDoc(doc(ctx(F12_GUARDIAN), 'risk_notification_state', stateId)))
    })

    it('refuses a teacher writing to risk_notification_state', async () => {
      await assertFails(
        setDoc(doc(ctx(F12_TEACHER), 'risk_notification_state', 'fake'), {
          student_id: F12_STUDENT, class_id: 'class-f12', guardian_uid: F12_GUARDIAN,
          last_notified_flag: 'on_track',
        })
      )
    })

    it('refuses an admin reading risk_notification_state', async () => {
      await assertFails(getDoc(doc(ctx(F12_ADMIN), 'risk_notification_state', stateId)))
    })

    it('refuses unauthenticated access to risk_notification_state', async () => {
      await assertFails(
        getDoc(doc(testEnv.unauthenticatedContext().firestore(), 'risk_notification_state', stateId))
      )
    })
  })

  // Scenario 11 — FINDING-12 Defect 2 (v3): a teacher client must NOT be able
  // to create notifications directly.  The backend uses Admin SDK (bypasses
  // rules), so denying all client creates is safe and closes the
  // arbitrary-type notification path that the previous rule left open.
  describe('Sc11 (Defect 2): no client may create a notification directly', () => {
    const notifIdG1 = `${F12_STUDENT}_high_risk_class-f12_${F12_GUARDIAN}`

    it('refuses a teacher creating a high_risk_alert notification (must come from server)', async () => {
      await assertFails(
        setDoc(doc(ctx(F12_TEACHER), 'notifications', notifIdG1), {
          user_id: F12_GUARDIAN,
          class_id: 'class-f12',
          student_id: F12_STUDENT,
          created_by: F12_TEACHER,
          type: 'high_risk_alert',
          message: 'Teacher-fabricated alert.',
          risk_score: 0.99,
          read: false,
        })
      )
    })

    it('refuses a teacher creating an arbitrary-type notification for a guardian', async () => {
      await assertFails(
        setDoc(doc(ctx(F12_TEACHER), 'notifications', 'arb-type-notif'), {
          user_id: F12_GUARDIAN,
          class_id: 'class-f12',
          student_id: F12_STUDENT,
          created_by: F12_TEACHER,
          type: 'other_type',
          message: 'Arbitrary notification type.',
          read: false,
        })
      )
    })

    it('refuses an admin creating a notification via client SDK', async () => {
      await assertFails(
        setDoc(doc(ctx(F12_ADMIN), 'notifications', 'admin-created-notif'), {
          user_id: F12_GUARDIAN,
          class_id: 'class-f12',
          created_by: F12_ADMIN,
          type: 'high_risk_alert',
          message: 'Admin-created.',
          read: false,
        })
      )
    })
  })

  // Scenario 12 — FINDING-12 Defect 3 (v3): a guardian must lose read access
  // to their notifications once their guardian link is revoked (deleted).
  // Previously the read rule checked only user_id == request.auth.uid, so the
  // guardian could still read old notifications after the link was removed.
  describe('Sc12 (Defect 3): revoked guardian loses read access to their notifications', () => {
    const notifId = `${F12_STUDENT}_high_risk_class-f12_${F12_GUARDIAN_REVOKED}`

    beforeEach(async () => {
      await testEnv.withSecurityRulesDisabled(async (admin) => {
        const adb = admin.firestore()
        // Seed a notification addressed to F12_GUARDIAN_REVOKED. There is
        // intentionally NO guardian_links document for this guardian (the link
        // was revoked/deleted), matching the state at the time of the finding.
        await setDoc(doc(adb, 'notifications', notifId), {
          user_id: F12_GUARDIAN_REVOKED,
          class_id: 'class-f12',
          student_id: F12_STUDENT,
          created_by: F12_TEACHER,
          type: 'high_risk_alert',
          message: 'High-risk alert issued before revocation.',
          risk_score: 0.81,
          link: null,
          read: false,
          created_at: new Date(),
        })
      })
    })

    it('refuses a revoked guardian reading a notification about the removed child', async () => {
      // F12_GUARDIAN_REVOKED has no guardian_links doc → hasApprovedGuardianLink
      // returns false → read is denied even though user_id matches.
      await assertFails(getDoc(doc(ctx(F12_GUARDIAN_REVOKED), 'notifications', notifId)))
    })

    it('still lets an approved guardian read their notification after fix', async () => {
      // F12_GUARDIAN has an approved link; their notification must still be readable.
      const approvedNotifId = `${F12_STUDENT}_high_risk_class-f12_${F12_GUARDIAN}`
      await testEnv.withSecurityRulesDisabled(async (admin) => {
        await setDoc(doc(admin.firestore(), 'notifications', approvedNotifId), {
          user_id: F12_GUARDIAN,
          class_id: 'class-f12',
          student_id: F12_STUDENT,
          created_by: F12_TEACHER,
          type: 'high_risk_alert',
          message: 'Alert for approved guardian.',
          read: false,
          created_at: new Date(),
        })
      })
      await assertSucceeds(getDoc(doc(ctx(F12_GUARDIAN), 'notifications', approvedNotifId)))
    })

    it('refuses a revoked guardian flipping the read flag', async () => {
      await assertFails(
        updateDoc(doc(ctx(F12_GUARDIAN_REVOKED), 'notifications', notifId), { read: true })
      )
    })
  })

  describe('Sc13 (FINDING-12): clients cannot forge risk indicator snapshots', () => {
    it('refuses an owning teacher writing fabricated prediction inputs or outputs', async () => {
      await assertFails(setDoc(doc(ctx(F12_TEACHER), 'student_performance', `class-f12_${F12_STUDENT}`), {
        class_id: 'class-f12',
        student_id: F12_STUDENT,
        generated_by: F12_TEACHER,
        indicators: { prior_average_grade: 0, attendance_rate: 0, quiz_average: 0,
          attendance_trend: -1, quiz_trend: -100, missing_work_rate: 1 },
        risk_flag: 'high_risk', prediction_status: 'scored', risk_score: 0.99,
      }))
    })
  })
})

/**
 * T-218 (audit F-14, verified 2026-10-29) — "verify first" ticket. The
 * audit claimed teacher access to guardian_links might be school-wide and
 * guardian_codes deletion might not be scoped to the right owner/role.
 *
 * What was actually true: a comment above guardian_codes' delete rule
 * (and, by its own cross-reference, guardian_links' read rule) said
 * "KNOWN BREADTH: isTeacher() is unscoped" -- accurate on 2026-08-21
 * (f275eee) when that really was the code, but stale after 2026-08-31
 * (87cad2f, "a teacher reads only the students they handle") replaced
 * every bare isTeacher() in both blocks with handlesStudent() -- scoped
 * to a teacher who actually has this student in a class via
 * users.teacher_ids. Grepping the live rule text for `isTeacher()` inside
 * either match block today finds zero calls outside handlesStudent()'s
 * own definition. The audit likely read the stale comment, not the code
 * -- which is exactly why an undocumented-but-also-un-updated note is
 * worse than no note.
 *
 * No rule changed here (firestore.rules only got the comment corrected).
 * These tests pin the access matrix the corrected comment now describes,
 * so a future change that reintroduces a bare isTeacher() fails loudly
 * instead of drifting silently again.
 */
describe('T-218 — guardian_codes delete and guardian_links read/update/delete scope to the HANDLING teacher, not any teacher (audit F-14)', () => {
  const HANDLING_TEACHER = 'teacher-30'
  const OTHER_TEACHER = 'teacher-31'
  const GUARDIAN_STUDENT = 'student-30'
  const GUARDIAN_UID = 'guardian-30'

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', HANDLING_TEACHER), { role: 'teacher', first_name: 'H', last_name: 'T' })
      await setDoc(doc(db, 'users', OTHER_TEACHER), { role: 'teacher', first_name: 'O', last_name: 'T' })
      // teacher_ids is what handlesStudent() actually reads -- HANDLING_TEACHER
      // is really this student's teacher; OTHER_TEACHER is a stranger.
      await setDoc(doc(db, 'users', GUARDIAN_STUDENT), {
        role: 'student', first_name: 'G', last_name: 'S', teacher_ids: [HANDLING_TEACHER],
      })
      await setDoc(doc(db, 'guardian_codes', 'GRD030'), {
        student_uid: GUARDIAN_STUDENT, is_minor: false,
        default_scopes: { can_view_grades: false, can_view_quiz_scores: false, can_view_attendance: false, can_view_analytics: false },
      })
      await setDoc(doc(db, 'guardian_links', `${GUARDIAN_STUDENT}_${GUARDIAN_UID}`), {
        student_uid: GUARDIAN_STUDENT, guardian_uid: GUARDIAN_UID, status: 'approved', is_minor: false,
        scopes: { can_view_grades: true, can_view_quiz_scores: true, can_view_attendance: true, can_view_analytics: true },
      })
    })
  })

  it('lets the handling teacher delete the student\'s guardian code', async () => {
    await assertSucceeds(deleteDoc(doc(ctx(HANDLING_TEACHER), 'guardian_codes', 'GRD030')))
  })

  it('refuses a teacher who does not handle this student deleting their guardian code', async () => {
    await assertFails(deleteDoc(doc(ctx(OTHER_TEACHER), 'guardian_codes', 'GRD030')))
  })

  it('lets the handling teacher read the student\'s guardian link', async () => {
    await assertSucceeds(getDoc(doc(ctx(HANDLING_TEACHER), 'guardian_links', `${GUARDIAN_STUDENT}_${GUARDIAN_UID}`)))
  })

  it('refuses a teacher who does not handle this student reading their guardian link', async () => {
    await assertFails(getDoc(doc(ctx(OTHER_TEACHER), 'guardian_links', `${GUARDIAN_STUDENT}_${GUARDIAN_UID}`)))
  })

  it('lets the handling teacher revoke a guardian on the student\'s behalf', async () => {
    await assertSucceeds(deleteDoc(doc(ctx(HANDLING_TEACHER), 'guardian_links', `${GUARDIAN_STUDENT}_${GUARDIAN_UID}`)))
  })

  it('refuses a teacher who does not handle this student revoking their guardian', async () => {
    await assertFails(deleteDoc(doc(ctx(OTHER_TEACHER), 'guardian_links', `${GUARDIAN_STUDENT}_${GUARDIAN_UID}`)))
  })

  it('refuses an unrelated teacher updating the student\'s guardian link scopes', async () => {
    await assertFails(
      updateDoc(doc(ctx(OTHER_TEACHER), 'guardian_links', `${GUARDIAN_STUDENT}_${GUARDIAN_UID}`), {
        scopes: { can_view_grades: false, can_view_quiz_scores: false, can_view_attendance: false, can_view_analytics: false },
      }),
    )
  })
})

describe('grading_templates · client access is closed to all roles (Flask Admin SDK only)', () => {
  it('refuses an unauthenticated client reading or writing a template', async () => {
    const unauth = testEnv.unauthenticatedContext().firestore()
    await assertFails(getDoc(doc(unauth, 'grading_templates', 'tpl-1')))
    await assertFails(setDoc(doc(unauth, 'grading_templates', 'tpl-1'), { name: 'Hack' }))
  })

  it('refuses a teacher reading, writing, updating, or deleting a template directly via Firestore client', async () => {
    await assertFails(getDoc(doc(ctx(TEACHER), 'grading_templates', 'tpl-1')))
    await assertFails(setDoc(doc(ctx(TEACHER), 'grading_templates', 'tpl-1'), { name: 'Direct' }))
    await assertFails(updateDoc(doc(ctx(TEACHER), 'grading_templates', 'tpl-1'), { name: 'Direct' }))
    await assertFails(deleteDoc(doc(ctx(TEACHER), 'grading_templates', 'tpl-1')))
  })

  it('refuses an admin reading or writing a template directly via Firestore client', async () => {
    await assertFails(getDoc(doc(ctx(ADMIN), 'grading_templates', 'tpl-1')))
    await assertFails(setDoc(doc(ctx(ADMIN), 'grading_templates', 'tpl-1'), { name: 'AdminDirect' }))
  })

  it('refuses a student reading or writing a template directly via Firestore client', async () => {
    await assertFails(getDoc(doc(ctx(STUDENT), 'grading_templates', 'tpl-1')))
    await assertFails(setDoc(doc(ctx(STUDENT), 'grading_templates', 'tpl-1'), { name: 'StudentDirect' }))
  })
})

/**
 * quizzes · read — pins the CURRENT (deliberately wide) behaviour.
 *
 * `allow read: if signedIn()` lets any signed-in account read and LIST every
 * quiz, answer keys included. That is a known, documented exposure, not an
 * oversight: scoping it by `teacher_id` against `users/{student}.teacher_ids`
 * was implemented and DENIED the `class_ids array-contains` query the student
 * class pages actually issue (single gets passed, the list failed; not a
 * read-limit problem -- a one-read variant failed identically). Shipping that
 * would have blanked every student's class page, so the rule stayed as it is
 * and the real fix -- denormalising onto the quiz, or moving the answer key
 * out of the student-readable document -- is an approval decision.
 *
 * These tests exist so the exposure is VISIBLE and measured rather than
 * assumed, and so that whoever implements the fix has the exact query shapes
 * that must keep working. When the fix lands, the two `assertSucceeds` cases
 * marked WIDE below are the ones that must flip to assertFails.
 */
describe('quizzes · read (wide by necessity; the key is no longer in here)', () => {
  const QUIZ_TEACHER = 'quiz-teacher-1'
  const UNRELATED_STUDENT = 'quiz-student-2'

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', QUIZ_TEACHER), { role: 'teacher', school_id: 'school-1' })
      await setDoc(doc(db, 'users', UNRELATED_STUDENT), {
        role: 'student', school_id: 'school-2', teacher_ids: [],
      })
      await setDoc(doc(db, 'quizzes', 'quiz-1'), {
        teacher_id: QUIZ_TEACHER,
        class_ids: ['class-1'],
        questions: [{ id: 'q1', type: 'true_false', answer_key: { value: true } }],
      })
    })
  })

  it('the student class-page query shape works (must keep working)', async () => {
    await assertSucceeds(getDocs(query(
      collection(ctx(STUDENT), 'quizzes'),
      where('class_ids', 'array-contains', 'class-1'),
    )))
  })

  it('the teacher’s own-quizzes query shape works (must keep working)', async () => {
    await assertSucceeds(getDocs(query(
      collection(ctx(QUIZ_TEACHER), 'quizzes'),
      where('teacher_id', '==', QUIZ_TEACHER),
    )))
  })

  /* These two stayed `assertSucceeds` after Group 7, deliberately. The fix was
     not a narrower read -- that was tried, and it denies the student
     class-page query two tests above, which is the whole reason this rule is
     so wide (firestore.rules writes out the emulator result). The fix was to
     take the answers OUT of the document, so what an unrelated account can
     still read is quiz metadata and question text. The `quiz_keys` block at
     the end of this file is where the confidentiality is now enforced. */
  it('WIDE (metadata only): an unrelated student at another school can read a quiz document', async () => {
    await assertSucceeds(getDoc(doc(ctx(UNRELATED_STUDENT), 'quizzes', 'quiz-1')))
  })

  it('WIDE (metadata only): the whole collection is enumerable by any signed-in account', async () => {
    await assertSucceeds(getDocs(collection(ctx(UNRELATED_STUDENT), 'quizzes')))
  })

  it('writes are already scoped: a foreign teacher cannot edit the quiz', async () => {
    await assertFails(
      updateDoc(doc(ctx(TEACHER), 'quizzes', 'quiz-1'), { title: 'hijacked' }),
    )
  })
})


/**
 * quiz_keys - where the answers went (Group 7, audit F-06).
 *
 * The point of the collection is that no student clause exists at all. A
 * student taking a quiz does not need the key (grading is
 * `POST /api/quiz_attempts/{id}/submit`, server-side) and a student reviewing a
 * finished one gets the answers from `GET /api/quiz_attempts/{id}/review`,
 * which checks the release rule first. Granting a read here even "only after
 * they submit" would hand over the key for every other question in the pool
 * and for every retake still to come.
 *
 * Pointed at the pre-Group-7 rules through ACTIVKLASS_RULES_PATH, every
 * `assertFails` below passes trivially -- the collection had no rule, so
 * everything was denied. The cases that prove this block actually works are
 * therefore the teacher and admin `assertSucceeds` ones; the student denials
 * are the ones that go red if a later edit ever widens it.
 */
describe('quiz_keys · the answer key', () => {
  const KEY_TEACHER = 'key-teacher-1'
  const FOREIGN_TEACHER = 'key-teacher-2'
  const KEY_ADMIN = 'key-admin-1'
  const FOREIGN_KEY_ADMIN = 'key-admin-2'

  beforeEach(async () => {
    await testEnv.clearFirestore()
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', KEY_TEACHER), { role: 'teacher', first_name: 'K', last_name: 'T', school_id: 'school-1' })
      await setDoc(doc(db, 'users', FOREIGN_TEACHER), { role: 'teacher', first_name: 'F', last_name: 'T', school_id: 'school-2' })
      await setDoc(doc(db, 'users', KEY_ADMIN), { role: 'admin', first_name: 'K', last_name: 'A', school_id: 'school-1' })
      await setDoc(doc(db, 'users', FOREIGN_KEY_ADMIN), { role: 'admin', first_name: 'F', last_name: 'A', school_id: 'school-2' })
      await setDoc(doc(db, 'users', STUDENT), { role: 'student', first_name: 'A', last_name: 'B', teacher_ids: [KEY_TEACHER] })
      await setDoc(doc(db, 'classes', 'class-1'), { teacher_id: KEY_TEACHER, student_ids: [STUDENT] })
      await setDoc(doc(db, 'quizzes', 'quiz-1'), {
        teacher_id: KEY_TEACHER, class_ids: ['class-1'],
        questions: [{ id: 'q1', qtype: 'mcq', options: [{ id: 'o1', text: 'Manila' }] }],
      })
      await setDoc(doc(db, 'quizzes', 'quiz-2'), {
        teacher_id: KEY_TEACHER, class_ids: ['class-1'],
        questions: [{ id: 'q2', qtype: 'mcq', options: [{ id: 'o1', text: 'Cebu' }] }],
      })
      await setDoc(doc(db, 'quizzes', 'foreign-quiz'), {
        teacher_id: FOREIGN_TEACHER, class_ids: ['class-2'],
        questions: [{ id: 'q3', qtype: 'mcq', options: [{ id: 'o1', text: 'Davao' }] }],
      })
      await setDoc(doc(db, 'quiz_keys', 'quiz-1'), {
        quiz_id: 'quiz-1', teacher_id: KEY_TEACHER, school_id: 'school-1', class_ids: ['class-1'],
        keys: { q1: { id: 'q1', qtype: 'mcq', correct_option_ids: ['o1'] } },
      })
    })
  })

  it('a student enrolled in the class cannot read the key', async () => {
    await assertFails(getDoc(doc(ctx(STUDENT), 'quiz_keys', 'quiz-1')))
  })

  it('a student cannot enumerate the collection', async () => {
    await assertFails(getDocs(collection(ctx(STUDENT), 'quiz_keys')))
  })

  it('a student cannot enumerate it filtered by their own class either', async () => {
    // The shape they would reach for, given class_ids is on the document.
    await assertFails(getDocs(query(
      collection(ctx(STUDENT), 'quiz_keys'),
      where('class_ids', 'array-contains', 'class-1'),
    )))
  })

  it('a student cannot write a key', async () => {
    await assertFails(setDoc(doc(ctx(STUDENT), 'quiz_keys', 'quiz-2'), { teacher_id: STUDENT, keys: {} }))
  })

  it('a student cannot overwrite an existing key to read it back', async () => {
    await assertFails(updateDoc(doc(ctx(STUDENT), 'quiz_keys', 'quiz-1'), { keys: {} }))
  })

  it('a student cannot delete a key', async () => {
    await assertFails(deleteDoc(doc(ctx(STUDENT), 'quiz_keys', 'quiz-1')))
  })

  it('the owning teacher can read their own quiz key', async () => {
    await assertSucceeds(getDoc(doc(ctx(KEY_TEACHER), 'quiz_keys', 'quiz-1')))
  })

  it('the owning teacher can create, update and delete their own quiz key (G7-03)', async () => {
    await assertSucceeds(updateDoc(doc(ctx(KEY_TEACHER), 'quiz_keys', 'quiz-1'), { keys: {} }))
    await assertSucceeds(setDoc(doc(ctx(KEY_TEACHER), 'quiz_keys', 'quiz-2'), {
      quiz_id: 'quiz-2', teacher_id: KEY_TEACHER, keys: {},
    }))
    await assertSucceeds(deleteDoc(doc(ctx(KEY_TEACHER), 'quiz_keys', 'quiz-1')))
  })

  it('a teacher cannot squat a key for a quiz owned by another teacher (G7-03)', async () => {
    // Teacher A attempts to create a key document for Teacher B's quiz naming themselves
    await assertFails(setDoc(doc(ctx(KEY_TEACHER), 'quiz_keys', 'foreign-quiz'), {
      quiz_id: 'foreign-quiz', teacher_id: KEY_TEACHER, keys: {},
    }))
  })

  it('a teacher cannot create a key for a non-existent quiz (G7-03)', async () => {
    await assertFails(setDoc(doc(ctx(KEY_TEACHER), 'quiz_keys', 'unreal-quiz'), {
      quiz_id: 'unreal-quiz', teacher_id: KEY_TEACHER, keys: {},
    }))
  })

  it('a teacher at another school cannot read the key', async () => {
    await assertFails(getDoc(doc(ctx(FOREIGN_TEACHER), 'quiz_keys', 'quiz-1')))
  })

  it('a teacher cannot plant a key document naming someone else as its owner', async () => {
    await assertFails(setDoc(doc(ctx(FOREIGN_TEACHER), 'quiz_keys', 'quiz-3'), {
      quiz_id: 'quiz-3', teacher_id: KEY_TEACHER, keys: {},
    }))
  })

  it('a teacher cannot reassign an existing key away from themselves', async () => {
    await assertFails(updateDoc(doc(ctx(KEY_TEACHER), 'quiz_keys', 'quiz-1'), { teacher_id: FOREIGN_TEACHER }))
  })

  it('a same-school admin can read the key', async () => {
    await assertSucceeds(getDoc(doc(ctx(KEY_ADMIN), 'quiz_keys', 'quiz-1')))
  })

  it('a same-school admin can update the key while preserving teacher_id (G7-04)', async () => {
    await assertSucceeds(updateDoc(doc(ctx(KEY_ADMIN), 'quiz_keys', 'quiz-1'), {
      keys: { q1: { id: 'q1', qtype: 'mcq', correct_option_ids: ['o1'] } },
      teacher_id: KEY_TEACHER,
    }))
  })

  it('an admin CANNOT reassign a key to a teacher at another school (G7-04)', async () => {
    await assertFails(updateDoc(doc(ctx(KEY_ADMIN), 'quiz_keys', 'quiz-1'), {
      teacher_id: FOREIGN_TEACHER,
    }))
  })

  it('an admin at another school is refused reading or updating the key (tenant isolation)', async () => {
    await assertFails(getDoc(doc(ctx(FOREIGN_KEY_ADMIN), 'quiz_keys', 'quiz-1')))
    await assertFails(updateDoc(doc(ctx(FOREIGN_KEY_ADMIN), 'quiz_keys', 'quiz-1'), { keys: {} }))
  })

  it('an unauthenticated caller cannot read the key', async () => {
    await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(), 'quiz_keys', 'quiz-1')))
  })

  it('nobody can enumerate the collection, the owning teacher included', async () => {
    // `list` is `if false` on purpose: the document id IS the quiz id, so every
    // legitimate access is a direct get and no query shape has to be provable.
    // A list rule here would be surface with no reader.
    await assertFails(getDocs(collection(ctx(KEY_TEACHER), 'quiz_keys')))
  })

  // =========================================================================
  // V-09 REAL SAME-BATCH FIRESTORE WRITE TESTS
  // =========================================================================

  it('A. Teacher creates their own new quiz + key in SAME batch (V-09): ALLOW', async () => {
    const db = ctx(KEY_TEACHER)
    const batch = writeBatch(db)
    batch.set(doc(db, 'quizzes', 'brand-new-quiz'), {
      teacher_id: KEY_TEACHER,
      class_ids: ['class-1'],
      title: 'New Quiz',
      questions: [{ id: 'q1', text: 'Q1' }],
    })
    batch.set(doc(db, 'quiz_keys', 'brand-new-quiz'), {
      quiz_id: 'brand-new-quiz',
      teacher_id: KEY_TEACHER,
      school_id: 'school-1',
      keys: { q1: { id: 'q1', correct_option_ids: ['o1'] } },
    })
    await assertSucceeds(batch.commit())
  })

  it('B. Teacher attempts to create/squat a key for another teacher\'s quiz in same batch (V-09): DENY', async () => {
    const db = ctx(KEY_TEACHER)
    const batch = writeBatch(db)
    batch.set(doc(db, 'quizzes', 'squatted-quiz'), {
      teacher_id: FOREIGN_TEACHER,
      class_ids: ['class-2'],
      title: 'Foreign Quiz',
      questions: [],
    })
    batch.set(doc(db, 'quiz_keys', 'squatted-quiz'), {
      quiz_id: 'squatted-quiz',
      teacher_id: KEY_TEACHER,
      school_id: 'school-1',
      keys: {},
    })
    await assertFails(batch.commit())
  })

  it('C. Foreign-school teacher cannot create key for another school\'s quiz (V-09): DENY', async () => {
    const db = ctx(FOREIGN_TEACHER)
    const batch = writeBatch(db)
    batch.set(doc(db, 'quiz_keys', 'quiz-1'), {
      quiz_id: 'quiz-1',
      teacher_id: FOREIGN_TEACHER,
      school_id: 'school-2',
      keys: {},
    })
    await assertFails(batch.commit())
  })

  it('D. Student cannot create quiz_keys in same batch or singly (V-09): DENY', async () => {
    const db = ctx(STUDENT)
    const batch = writeBatch(db)
    batch.set(doc(db, 'quiz_keys', 'student-forged-key'), {
      quiz_id: 'student-forged-key',
      teacher_id: STUDENT,
      keys: {},
    })
    await assertFails(batch.commit())
  })

  it('E. Same-school admin can create key for teacher\'s quiz in same batch (V-09): ALLOW', async () => {
    const db = ctx(KEY_ADMIN)
    const batch = writeBatch(db)
    batch.update(doc(db, 'quizzes', 'quiz-2'), { title: 'Admin Updated Title' })
    batch.set(doc(db, 'quiz_keys', 'quiz-2'), {
      quiz_id: 'quiz-2',
      teacher_id: KEY_TEACHER,
      school_id: 'school-1',
      keys: { q2: { id: 'q2', correct_option_ids: ['o1'] } },
    })
    await assertSucceeds(batch.commit())
  })

  it('admin creating key with mismatched teacher_id is refused (V-09): DENY', async () => {
    const db = ctx(KEY_ADMIN)
    const batch = writeBatch(db)
    batch.set(doc(db, 'quizzes', 'admin-mismatched-quiz'), {
      teacher_id: KEY_TEACHER,
      school_id: 'school-1',
      questions: [],
    })
    batch.set(doc(db, 'quiz_keys', 'admin-mismatched-quiz'), {
      quiz_id: 'admin-mismatched-quiz',
      teacher_id: FOREIGN_TEACHER,
      school_id: 'school-1',
      keys: {},
    })
    await assertFails(batch.commit())
  })
})

describe('T-236 — the tab-switch lock is server-only, and so is moving the deadline', () => {
  const STARTED_MS = new Date('2026-04-10T09:00:00Z').getTime()
  const UNRELATED_TEACHER = 'teacher-20'
  const FOREIGN_ADMIN = 'admin-20'

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', STUDENT), { role: 'student', first_name: 'A', last_name: 'B', teacher_ids: [TEACHER], school_id: 'school-1' })
      await setDoc(doc(db, 'users', ADMIN), { role: 'admin', first_name: 'A', last_name: 'D', school_id: 'school-1' })
      await setDoc(doc(db, 'users', FOREIGN_ADMIN), { role: 'admin', first_name: 'F', last_name: 'A', school_id: 'school-2' })
      await setDoc(doc(db, 'users', UNRELATED_TEACHER), { role: 'teacher', first_name: 'U', last_name: 'T', school_id: 'school-1' })
      await setDoc(doc(db, 'classes', 'class-20'), { teacher_id: UNRELATED_TEACHER, student_ids: [] })
      await setDoc(doc(db, 'quizzes', 'quiz-1'), { teacher_id: TEACHER, class_ids: ['class-1'], time_limit_minutes: 30 })
      await setDoc(doc(db, 'quizzes', 'quiz-str'), { teacher_id: TEACHER, class_ids: ['class-1'], time_limit_minutes: '30' })
      // Attempts the moment after create: no deadline yet (startAttempt adds it next).
      const fresh = {
        class_id: 'class-1', student_id: STUDENT, attempt_number: 1, status: 'in_progress',
        started_at: new Date(STARTED_MS), reopen_count: 0, focus_events: [],
      }
      await setDoc(doc(db, 'quiz_attempts', 'fresh'), { ...fresh, quiz_id: 'quiz-1' })
      await setDoc(doc(db, 'quiz_attempts', 'fresh-str'), { ...fresh, quiz_id: 'quiz-str' })
    })
    await seedAttempt('open', { started_at: new Date(STARTED_MS) })
    await seedAttempt('locked', {
      status: 'locked', violation_count: 3, violation_allowance_from: 0, locked_reason: 'tab_switch_limit',
      remaining_ms_at_lock: 420_000, lock_history: [{ type: 'locked', at_ms: 1, by: 'system', violation_count: 3 }],
    })
  })

  describe('the student', () => {
    it('cannot unlock their own locked attempt', async () => {
      await assertFails(updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'locked'), { status: 'in_progress' }))
    })

    it('cannot lock, or write answers or away-events onto, a locked attempt', async () => {
      await assertFails(updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'open'), { status: 'locked' }))
      await assertFails(updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'locked'), { answers: { q1: 'a' } }))
      await assertFails(updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'locked'), { focus_events: [{ at: 'x' }] }))
    })

    for (const [field, value] of [
      ['violation_count', 0],
      ['violation_allowance_from', 99],
      ['violation_event_ids', []],
      ['locked_at', 'x'],
      ['locked_reason', null],
      ['locked_violation_count', 0],
      ['lock_history', []],
      ['remaining_ms_at_lock', 9_999_999],
      ['resume_until_ms', 9_999_999_999_999],
      ['draft_answers', { forged: { answers: { q1: 'x' } } }],
      ['submitted_late', false],
      ['late_by_ms', 0],
      ['unlocked_at', 'x'],
      ['unlocked_by', TEACHER],
      ['discarded_by', TEACHER],
    ]) {
      it(`cannot write ${field} on their own open attempt`, async () => {
        await assertFails(updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'open'), { [field]: value }))
      })
    }

    it('cannot move an existing deadline later', async () => {
      await assertFails(updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'open'), { expires_at_ms: 9_999_999_999_999 }))
    })

    it('may stamp the first deadline at exactly started_at + the time limit (number and string limits)', async () => {
      await assertSucceeds(updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'fresh'), { expires_at_ms: STARTED_MS + 30 * 60_000 }))
      await assertSucceeds(updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'fresh-str'), { expires_at_ms: STARTED_MS + 30 * 60_000 }))
    })

    it('cannot stamp a first deadline beyond the time limit', async () => {
      await assertFails(updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'fresh'), { expires_at_ms: STARTED_MS + 30 * 60_000 + 1 }))
    })

    it('cannot stamp the deadline a second time', async () => {
      await assertSucceeds(updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'fresh'), { expires_at_ms: STARTED_MS + 60_000 }))
      await assertFails(updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'fresh'), { expires_at_ms: STARTED_MS + 120_000 }))
    })

    it('still saves ordinary progress on an open attempt', async () => {
      await assertSucceeds(updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'open'), {
        reopen_count: 2,
        focus_events: [{ at: 'x', question_index: 0, question_id: 'q1', away_ms: 900 }],
      }))
    })

    it('cannot discard or delete an attempt to get round a lock (D5)', async () => {
      await assertFails(updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'locked'), { status: 'discarded' }))
      await assertFails(updateDoc(doc(ctx(STUDENT), 'quiz_attempts', 'open'), { status: 'discarded' }))
      await assertFails(deleteDoc(doc(ctx(STUDENT), 'quiz_attempts', 'locked')))
    })
  })

  describe('the class teacher', () => {
    it('cannot unlock directly -- only through the server endpoint', async () => {
      await assertFails(updateDoc(doc(ctx(TEACHER), 'quiz_attempts', 'locked'), { status: 'in_progress' }))
    })

    it('cannot lock directly, or edit the counts, the history or the resume grant', async () => {
      await assertFails(updateDoc(doc(ctx(TEACHER), 'quiz_attempts', 'open'), { status: 'locked' }))
      await assertFails(updateDoc(doc(ctx(TEACHER), 'quiz_attempts', 'locked'), { violation_count: 0 }))
      await assertFails(updateDoc(doc(ctx(TEACHER), 'quiz_attempts', 'locked'), { lock_history: [] }))
      await assertFails(updateDoc(doc(ctx(TEACHER), 'quiz_attempts', 'open'), { resume_until_ms: 9_999_999_999_999 }))
    })

    it('can still discard a locked attempt, and still mark a graded one', async () => {
      await assertSucceeds(updateDoc(doc(ctx(TEACHER), 'quiz_attempts', 'locked'), { status: 'discarded', discarded_by: TEACHER }))
      await seedAttempt('graded', { status: 'graded', total_score: 3 })
      await assertSucceeds(updateDoc(doc(ctx(TEACHER), 'quiz_attempts', 'graded'), { total_score: 5 }))
    })
  })

  describe('everyone else', () => {
    it('an unrelated teacher can neither unlock nor touch the attempt', async () => {
      await assertFails(updateDoc(doc(ctx(UNRELATED_TEACHER), 'quiz_attempts', 'locked'), { status: 'in_progress' }))
      await assertFails(updateDoc(doc(ctx(UNRELATED_TEACHER), 'quiz_attempts', 'locked'), { status: 'discarded' }))
    })

    it('an admin of another school can neither unlock nor touch the attempt', async () => {
      await assertFails(updateDoc(doc(ctx(FOREIGN_ADMIN), 'quiz_attempts', 'locked'), { status: 'in_progress' }))
      await assertFails(updateDoc(doc(ctx(FOREIGN_ADMIN), 'quiz_attempts', 'locked'), { status: 'discarded' }))
    })

    it('another student can neither unlock nor touch the attempt', async () => {
      await assertFails(updateDoc(doc(ctx(OTHER_STUDENT), 'quiz_attempts', 'locked'), { status: 'in_progress' }))
    })

    it('a same-school admin is held to the same no-direct-unlock rule', async () => {
      await assertFails(updateDoc(doc(ctx(ADMIN), 'quiz_attempts', 'locked'), { status: 'in_progress' }))
      await assertSucceeds(updateDoc(doc(ctx(ADMIN), 'quiz_attempts', 'locked'), { status: 'discarded' }))
    })
  })
})

/* T-256: purge_operations holds a purge's frozen target list and retry state.
   Only the Flask Admin SDK writes it; no rule names it, so the default deny
   must keep every client out -- the Super Admin's own browser included, since
   a client-side edit could point a resumed purge at other accounts. */
describe('purge_operations · server-only purge records (T-256)', () => {
  const superCtx = () => testEnv.authenticatedContext('dev-256', { superadmin: true }).firestore()
  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'purge_operations', 'subscriber_s1'), {
        state: 'incomplete', step: 'auth', plan: { uids: ['a'], docs: [] },
      })
    })
  })

  it('the Super Admin client cannot read, list, edit, create or delete one', async () => {
    const db = superCtx()
    await assertFails(getDoc(doc(db, 'purge_operations', 'subscriber_s1')))
    await assertFails(getDocs(collection(db, 'purge_operations')))
    await assertFails(updateDoc(doc(db, 'purge_operations', 'subscriber_s1'), { 'plan.uids': ['victim'] }))
    await assertFails(setDoc(doc(db, 'purge_operations', 'request_x'), { state: 'completed' }))
    await assertFails(deleteDoc(doc(db, 'purge_operations', 'subscriber_s1')))
  })

  it('an ordinary signed-in user cannot read one either', async () => {
    await assertFails(getDoc(doc(testEnv.authenticatedContext('someone-256').firestore(), 'purge_operations', 'subscriber_s1')))
  })
})

// T-256: a school purge advances users/{uid}.session_version before it deletes
// anything (purge_operations._end_sessions), then deletes the profile. Every
// academic write is judged through isTeacher()/isStudent()/isAdmin(), which
// require signedIn() -> sessionVersionIsCurrent(): neither a pre-purge token
// nor one whose profile is gone may add a school-owned record.
describe('a purged school adds no records (T-256)', () => {
  async function endSessions(...uids) {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      for (const uid of uids) {
        await setDoc(doc(admin.firestore(), 'users', uid), { session_version: 1 }, { merge: true })
      }
    })
  }
  async function purgeProfile(uid) {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await deleteDoc(doc(admin.firestore(), 'users', uid))
    })
  }
  const newClass = { teacher_id: TEACHER, student_ids: [], subject: 'X', start_date: '2026-08-10' }
  // Attendance goes through the audited writer -- a plain write is refused for
  // a live teacher too (2026-11-22), which would make the purge cases vacuous.
  const recordDay = (c) => writeAttendanceDays(c, 'class-1', TEACHER, [{ date: '2026-11-15', next: () => ({ records: { [STUDENT]: { status: 'present', remarks: '' } } }) }])
  const announcement = { teacher_id: TEACHER, title: 'Hi', class_id: 'class-1' }

  it('a live teacher still creates a class and records attendance (control)', async () => {
    await assertSucceeds(setDoc(doc(ctx(TEACHER), 'classes', 'c-new'), newClass))
    await assertSucceeds(recordDay(ctx(TEACHER)))
  })
  it("a teacher's pre-purge token cannot create a class, record attendance or announce", async () => {
    await endSessions(TEACHER)
    await assertFails(setDoc(doc(ctx(TEACHER), 'classes', 'c-new'), newClass))
    await assertFails(recordDay(ctx(TEACHER)))
    await assertFails(setDoc(doc(ctx(TEACHER), 'announcements', 'an-new'), announcement))
  })
  it('a teacher whose profile was purged cannot create a class or record attendance', async () => {
    await purgeProfile(TEACHER)
    await assertFails(setDoc(doc(ctx(TEACHER), 'classes', 'c-new'), newClass))
    await assertFails(recordDay(ctx(TEACHER)))
  })
  it("a student's pre-purge token cannot open a quiz attempt", async () => {
    await endSessions(STUDENT)
    await assertFails(setDoc(doc(ctx(STUDENT), 'quiz_attempts', 'a-new'), {
      student_id: STUDENT, quiz_id: 'q1', class_id: 'class-1', status: 'in_progress', started_at: serverTimestamp(),
    }))
  })
  it('a token carrying the new session_version is a live session again', async () => {
    await endSessions(TEACHER)
    await assertSucceeds(setDoc(doc(ctx(TEACHER, { session_version: 1 }), 'classes', 'c-new'), newClass))
  })
  it('no client may set school_id on a profile (affiliation is server-only)', async () => {
    await assertFails(updateDoc(doc(ctx(TEACHER), 'users', TEACHER), { school_id: 'purged-school' }))
  })
})

describe('academic policy 2026-11-22 · attendance is teacher-only and always audited', () => {
  const FOREIGN_TEACHER = 'teacher-foreign'
  const SOLO_TEACHER = 'teacher-solo'
  const day = (uid, date) => doc(ctx(uid), 'classes', 'class-1', 'attendance', date)
  const P = { status: 'present', remarks: '' }
  // The real client writer, against the real rules.
  const write = (uid, changes, classId = 'class-1') => writeAttendanceDays(ctx(uid), classId, uid, changes)
  const keep = (patch) => (cur) => ({ ...(cur ?? {}), ...patch })

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', TEACHER), { role: 'teacher', first_name: 'T', last_name: 'R', school_id: 'school-1' })
      await setDoc(doc(db, 'users', FOREIGN_TEACHER), { role: 'teacher', first_name: 'F', last_name: 'T', school_id: 'school-2' })
      await setDoc(doc(db, 'users', SOLO_TEACHER), { role: 'teacher', first_name: 'S', last_name: 'T' })
      await setDoc(doc(db, 'users', ADMIN), { role: 'admin', school_id: 'school-1' })
      await setDoc(doc(db, 'users', OTHER_ADMIN), { role: 'admin', school_id: 'school-2' })
      await setDoc(doc(db, 'classes', 'class-solo'), { teacher_id: SOLO_TEACHER, student_ids: [STUDENT] })
      // A day with marks, a legacy day written before `date` was stored, an empty day.
      await setDoc(doc(db, 'classes', 'class-1', 'attendance', '2026-11-02'), { date: '2026-11-02', records: { [STUDENT]: P } })
      await setDoc(doc(db, 'classes', 'class-1', 'attendance', '2026-11-03'), { records: { [STUDENT]: { status: 'late', remarks: '' } } })
      await setDoc(doc(db, 'classes', 'class-1', 'attendance', '2026-11-04'), { date: '2026-11-04', records: {} })
    })
  })

  it('records, corrects and extends a legacy day through the audited writer, for an institution and a solo teacher', async () => {
    await assertSucceeds(write(TEACHER, [{ date: '2026-11-05', next: () => ({ records: { [STUDENT]: { status: 'absent', remarks: '' } } }) }]))
    const [ev] = await write(TEACHER, [{ date: '2026-11-02', reason: 'Arrived after roll call', next: (c) => ({ ...c, records: { ...c.records, [STUDENT]: { status: 'late', remarks: '' } } }) }])
    expect(ev.kind).toBe('correction')
    await assertSucceeds(write(TEACHER, [{ date: '2026-11-03', next: (c) => ({ ...c, records: { ...c.records, [OTHER_STUDENT]: P } }) }]))
    await assertSucceeds(write(SOLO_TEACHER, [{ date: '2026-11-05', next: () => ({ records: { [STUDENT]: P } }) }], 'class-solo'))
  })

  it('keeps before/after marks, actor, time and the session reference in the event', async () => {
    await write(TEACHER, [{ date: '2026-11-02', reason: 'typo', next: (c) => ({ ...c, records: { [STUDENT]: { status: 'absent', remarks: '' } } }) }])
    let events = []
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      events = (await getDocs(collection(admin.firestore(), 'classes', 'class-1', 'attendance_audit'))).docs.map((d) => d.data())
    })
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      date: '2026-11-02', actor_uid: TEACHER, kind: 'correction', reason: 'typo', student_ids: [STUDENT],
      before_records: { [STUDENT]: P }, after_records: { [STUDENT]: { status: 'absent', remarks: '' } },
      before_status: 'held', after_status: 'held', before_exists: true,
    })
    expect(events[0].at).toBeTruthy()
  })

  it('refuses any unaudited write, including the old plain save and the contest one-mark update', async () => {
    await assertFails(setDoc(day(TEACHER, '2026-11-05'), { date: '2026-11-05', records: { [STUDENT]: P } }))
    await assertFails(updateDoc(day(TEACHER, '2026-11-02'), { [`records.${STUDENT}`]: { status: 'excused', remarks: '' } }))
    await assertFails(setDoc(day(TEACHER, '2026-11-02'), { records: {} }, { mergeFields: ['records'] }))
  })

  it('refuses a forged event: wrong before, hidden student, other actor, back-dated, wrong kind', async () => {
    const forge = (patch) => {
      const db = ctx(TEACHER)
      const batch = writeBatch(db)
      const aRef = doc(collection(db, 'classes', 'class-1', 'attendance_audit'))
      const after = { date: '2026-11-02', records: { [STUDENT]: { status: 'absent', remarks: '' }, [OTHER_STUDENT]: P }, last_audit_id: aRef.id }
      batch.set(doc(db, 'classes', 'class-1', 'attendance', '2026-11-02'), after)
      batch.set(aRef, {
        date: '2026-11-02', actor_uid: TEACHER, at: serverTimestamp(), kind: 'correction',
        before_exists: true, before_records: { [STUDENT]: P }, after_records: after.records,
        before_status: 'held', after_status: 'held', student_ids: [OTHER_STUDENT, STUDENT], ...patch,
      })
      return batch.commit()
    }
    await assertSucceeds(forge({})) // the honest version passes, so each refusal below is the patch
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'classes', 'class-1', 'attendance', '2026-11-02'), { date: '2026-11-02', records: { [STUDENT]: P } })
    })
    await assertFails(forge({ before_records: {} }))
    await assertFails(forge({ student_ids: [STUDENT] }))
    await assertFails(forge({ actor_uid: OTHER_ADMIN }))
    await assertFails(forge({ at: new Date('2026-01-01T00:00:00Z') }))
    await assertFails(forge({ kind: 'record' }))
    await assertFails(forge({ note: 'extra field' }))
  })

  it('makes audit events immutable and readable only by the class teacher and a same-school admin', async () => {
    const [ev] = await write(TEACHER, [{ date: '2026-11-05', next: () => ({ records: { [STUDENT]: P } }) }])
    const ref = (uid) => doc(ctx(uid), 'classes', 'class-1', 'attendance_audit', ev.id)
    await assertSucceeds(getDoc(ref(TEACHER)))
    await assertSucceeds(getDoc(ref(ADMIN)))
    await assertSucceeds(getDocs(collection(ctx(ADMIN), 'classes', 'class-1', 'attendance_audit')))
    await assertFails(getDoc(ref(OTHER_ADMIN)))
    await assertFails(getDoc(ref(FOREIGN_TEACHER)))
    await assertFails(getDoc(ref(STUDENT)))
    await assertFails(updateDoc(ref(TEACHER), { reason: 'rewritten' }))
    await assertFails(deleteDoc(ref(TEACHER)))
    await assertFails(updateDoc(ref(ADMIN), { reason: 'rewritten' }))
    await assertFails(deleteDoc(ref(ADMIN)))
  })

  it('C3/C5: a same-school admin cannot record, correct, cancel, move or delete; foreign users neither', async () => {
    for (const uid of [ADMIN, OTHER_ADMIN, FOREIGN_TEACHER, STUDENT]) {
      await assertFails(write(uid, [{ date: '2026-11-05', next: () => ({ records: { [STUDENT]: P } }) }]))
      await assertFails(write(uid, [{ date: '2026-11-02', next: (c) => ({ ...c, records: {} }) }]))
      await assertFails(write(uid, [{ date: '2026-11-04', kind: 'cancel', next: keep({ session_status: 'cancelled' }) }]))
      await assertFails(deleteDoc(day(uid, '2026-11-02')))
    }
    await assertFails(deleteDoc(day(TEACHER, '2026-11-02')))
  })

  it('refuses a malformed day: wrong date field, non-date id, unknown status', async () => {
    await assertFails(write(TEACHER, [{ date: '2026-11-07', next: () => ({ records: {}, session_status: 'skipped' }) }]))
    // The writer now refuses a non-date before sending; the rules' own refusal is proven by rawWrite below.
    await expect(write(TEACHER, [{ date: 'monday', next: () => ({ records: {} }) }])).rejects.toMatchObject({ userMessage: expect.stringMatching(/real calendar date/) })
  })

  it('cancels and restores an unmarked meeting, audited; refuses to cancel a marked one', async () => {
    await assertSucceeds(write(TEACHER, [{ date: '2026-11-04', kind: 'cancel', reason: 'Typhoon', next: keep({ session_status: 'cancelled', cancel_reason: 'Typhoon' }) }]))
    await assertSucceeds(write(TEACHER, [{ date: '2026-11-09', kind: 'cancel', next: () => ({ records: {}, session_status: 'cancelled' }) }]))
    await assertFails(write(TEACHER, [{ date: '2026-11-04', next: (c) => ({ ...c, records: { [STUDENT]: P } }) }]))
    await assertSucceeds(write(TEACHER, [{ date: '2026-11-04', kind: 'restore', next: keep({ session_status: 'held' }) }]))
    await assertFails(write(TEACHER, [{ date: '2026-11-02', kind: 'cancel', next: keep({ session_status: 'cancelled' }) }]))
    await assertFails(write(TEACHER, [{ date: '2026-11-02', kind: 'cancel', next: keep({ session_status: 'cancelled', records: {} }) }]))
  })

  const move = (uid, from, to) => write(uid, [
    { date: from, kind: 'reschedule_out', next: keep({ session_status: 'rescheduled', rescheduled_to: to }) },
    { date: to, kind: 'reschedule_in', next: () => ({ records: {}, session_status: 'held', rescheduled_from: from }) },
  ])

  it('moves an unmarked meeting with both ends and both events, and records the make-up later', async () => {
    await assertSucceeds(move(TEACHER, '2026-11-04', '2026-11-14'))
    await assertSucceeds(write(TEACHER, [{ date: '2026-11-14', next: (c) => ({ ...c, records: { [STUDENT]: P } }) }]))
  })

  it('refuses a half-move, a marked origin, a target that exists, and a non-held make-up', async () => {
    await assertFails(write(TEACHER, [{ date: '2026-11-04', kind: 'reschedule_out', next: keep({ session_status: 'rescheduled', rescheduled_to: '2026-11-14' }) }]))
    await assertFails(move(TEACHER, '2026-11-02', '2026-11-14'))
    await assertFails(move(TEACHER, '2026-11-04', '2026-11-03'))
    await assertFails(write(TEACHER, [
      { date: '2026-11-04', kind: 'reschedule_out', next: keep({ session_status: 'rescheduled', rescheduled_to: '2026-11-14' }) },
      { date: '2026-11-14', kind: 'reschedule_in', next: () => ({ records: {}, session_status: 'cancelled', rescheduled_from: '2026-11-04' }) },
    ]))
    await assertFails(move(FOREIGN_TEACHER, '2026-11-04', '2026-11-14'))
  })

  it('keeps a move final and the make-up link immutable', async () => {
    await assertSucceeds(move(TEACHER, '2026-11-04', '2026-11-14'))
    await assertFails(write(TEACHER, [{ date: '2026-11-04', kind: 'restore', next: keep({ session_status: 'held' }) }]))
    await assertFails(write(TEACHER, [{ date: '2026-11-04', next: keep({ rescheduled_to: '2026-11-15' }) }]))
    await assertFails(write(TEACHER, [{ date: '2026-11-14', next: (c) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== 'rescheduled_from')) }]))
    await assertFails(write(TEACHER, [{ date: '2026-11-14', kind: 'cancel', next: keep({ session_status: 'cancelled' }) }]))
  })

  // What a modified client could send: the same audited batch as
  // writeAttendanceDays, WITHOUT its calendar check, so only the rules decide.
  const rawWrite = async (uid, changes) => {
    const db = ctx(uid)
    const batch = writeBatch(db)
    for (const c of changes) {
      const ref = doc(db, 'classes', 'class-1', 'attendance', c.date)
      const snap = await getDoc(ref)
      const current = snap.exists() ? snap.data() : null
      const aRef = doc(collection(db, 'classes', 'class-1', 'attendance_audit'))
      const next = { ...c.next(current), date: c.date, last_audit_id: aRef.id }
      batch.set(ref, next)
      batch.set(aRef, buildAuditEvent({ date: c.date, actorUid: uid, before: current, after: next, kind: c.kind }))
    }
    return batch.commit()
  }
  const rawMove = (uid, from, to, inDate = to) => rawWrite(uid, [
    { date: from, kind: 'reschedule_out', next: keep({ session_status: 'rescheduled', rescheduled_to: to }) },
    { date: inDate, kind: 'reschedule_in', next: () => ({ records: {}, session_status: 'held', rescheduled_from: from }) },
  ])

  it('owner decision 2026-11-22: refuses impossible attendance day ids from a client that skips the app check', async () => {
    const record = (date) => rawWrite(TEACHER, [{ date, next: () => ({ records: { [STUDENT]: P } }) }])
    await assertSucceeds(record('2026-11-05')) // the honest raw write passes, so each refusal is the date
    for (const bad of ['monday', '2026-02-30', '2026-04-31', '2026-06-31', '2026-02-29', '1900-02-29', '2026-13-01', '2026-00-10', '2026-11-00', '2026-01-32']) {
      await assertFails(record(bad))
    }
    await assertSucceeds(record('2024-02-29'))
    await assertSucceeds(record('2000-02-29'))
    // The app's own writer refuses before any request is sent.
    await expect(write(TEACHER, [{ date: '2026-02-30', next: () => ({ records: {} }) }])).rejects.toMatchObject({ userMessage: expect.stringMatching(/real calendar date/) })
  })

  it('owner decision 2026-11-22: checks both ends of a move -- an impossible make-up date lands neither half', async () => {
    await assertFails(rawMove(TEACHER, '2026-11-04', '2026-11-31'))
    await assertFails(rawMove(TEACHER, '2026-11-04', '2027-02-29'))
    // Each half names a real date, but the link on the origin is impossible.
    await assertFails(rawWrite(TEACHER, [
      { date: '2026-11-04', kind: 'reschedule_out', next: keep({ session_status: 'rescheduled', rescheduled_to: '2026-02-30' }) },
      { date: '2026-11-14', kind: 'reschedule_in', next: () => ({ records: {}, session_status: 'held', rescheduled_from: '2026-11-04' }) },
    ]))
    let origin
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      origin = (await getDoc(doc(admin.firestore(), 'classes', 'class-1', 'attendance', '2026-11-04'))).data()
    })
    expect(origin.session_status ?? 'held').toBe('held') // nothing landed
    await assertSucceeds(rawMove(TEACHER, '2026-11-04', '2028-02-29')) // a real leap day is fine
  })

  it('owner decision 2026-11-22: a day stored under an impossible id stays readable and is never written again', async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'classes', 'class-1', 'attendance', '2026-02-30'), { date: '2026-02-30', records: { [STUDENT]: P } })
    })
    await assertSucceeds(getDoc(day(TEACHER, '2026-02-30')))
    await assertSucceeds(getDoc(day(ADMIN, '2026-02-30')))
    await assertFails(rawWrite(TEACHER, [{ date: '2026-02-30', next: (c) => ({ ...c, records: { [STUDENT]: { status: 'absent', remarks: '' } } }) }]))
    await assertFails(deleteDoc(day(TEACHER, '2026-02-30')))
  })

  it('owner decision 2026-11-22: a make-up may land after the class end date, paired and audited, class teacher only', async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'classes', 'class-1'), { start_date: '2026-11-02', end_date: '2026-11-06' }, { merge: true })
    })
    await assertFails(move(FOREIGN_TEACHER, '2026-11-04', '2026-11-16'))
    await assertFails(move(ADMIN, '2026-11-04', '2026-11-16'))
    await assertFails(move(TEACHER, '2026-11-02', '2026-11-16')) // a marked meeting never moves
    await assertSucceeds(move(TEACHER, '2026-11-04', '2026-11-16')) // a Monday after the end
    await assertFails(move(TEACHER, '2026-11-09', '2026-11-16')) // unmarked origin, but the make-up date is taken now
    await assertSucceeds(write(TEACHER, [{ date: '2026-11-16', next: (c) => ({ ...c, records: { [STUDENT]: P } }) }]))
    let events = []
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      events = (await getDocs(collection(admin.firestore(), 'classes', 'class-1', 'attendance_audit'))).docs.map((d) => d.data())
    })
    expect(events.filter((e) => e.kind.startsWith('reschedule')).map((e) => [e.kind, e.date, e.related_date]).sort())
      .toEqual([['reschedule_in', '2026-11-16', '2026-11-04'], ['reschedule_out', '2026-11-04', '2026-11-16']])
  })
})

describe('academic policy 2026-11-22 · quiz excusals are the class teacher\'s alone', () => {
  const FOREIGN_TEACHER = 'teacher-foreign'
  const ex = (uid, patch) => setQuizExcusal(ctx(uid), 'class-1', uid, { quizId: 'quiz-1', studentId: STUDENT, excused: true, ...patch })

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', TEACHER), { role: 'teacher', first_name: 'T', last_name: 'R', school_id: 'school-1' })
      await setDoc(doc(db, 'users', FOREIGN_TEACHER), { role: 'teacher', school_id: 'school-2' })
      await setDoc(doc(db, 'users', ADMIN), { role: 'admin', school_id: 'school-1' })
      await setDoc(doc(db, 'quizzes', 'quiz-1'), { teacher_id: TEACHER, class_ids: ['class-1'], status: 'published' })
      await setDoc(doc(db, 'quizzes', 'quiz-other'), { teacher_id: TEACHER, class_ids: ['class-9'], status: 'published' })
    })
  })

  it('grants and revokes with an event each, never deleting anything', async () => {
    await assertSucceeds(ex(TEACHER, { reason: 'Medical certificate' }))
    await assertSucceeds(ex(TEACHER, { excused: false, reason: 'Certificate withdrawn' }))
    await assertSucceeds(ex(TEACHER, {}))
    const events = await fetchExcusalEvents(ctx(TEACHER), 'class-1')
    expect(events.map((e) => e.action).sort()).toEqual(['grant', 'grant', 'revoke'])
    await assertFails(deleteDoc(doc(ctx(TEACHER), 'classes', 'class-1', 'quiz_excusals', `quiz-1_${STUDENT}`)))
    await assertFails(deleteDoc(doc(ctx(TEACHER), 'classes', 'class-1', 'quiz_excusal_events', events[0].id)))
    await assertFails(updateDoc(doc(ctx(TEACHER), 'classes', 'class-1', 'quiz_excusal_events', events[0].id), { reason: 'x' }))
  })

  it('refuses a quiz not assigned to the class, a student not on its roster, and an unaudited write', async () => {
    await assertFails(ex(TEACHER, { quizId: 'quiz-other' }))
    await assertFails(ex(TEACHER, { studentId: 'stranger' }))
    await assertFails(setDoc(doc(ctx(TEACHER), 'classes', 'class-1', 'quiz_excusals', `quiz-1_${STUDENT}`), {
      quiz_id: 'quiz-1', student_id: STUDENT, excused: true, updated_by: TEACHER, updated_at: serverTimestamp(), last_event_id: 'nope',
    }))
  })

  it('C6: a same-school admin cannot grant, read excusals, or read their audit; a foreign teacher neither', async () => {
    await ex(TEACHER, { reason: 'note' })
    for (const uid of [ADMIN, FOREIGN_TEACHER, OTHER_STUDENT]) {
      await assertFails(ex(uid, { studentId: OTHER_STUDENT }))
      await assertFails(getDocs(collection(ctx(uid), 'classes', 'class-1', 'quiz_excusal_events')))
      await assertFails(getDoc(doc(ctx(uid), 'classes', 'class-1', 'quiz_excusals', `quiz-1_${STUDENT}`)))
    }
  })

  it('lets a student read only their own excusal state, never the events', async () => {
    await ex(TEACHER, {})
    expect([...(await fetchMyExcusals(ctx(STUDENT), 'class-1', STUDENT))]).toEqual(['quiz-1'])
    await assertFails(getDocs(collection(ctx(STUDENT), 'classes', 'class-1', 'quiz_excusals')))
    await assertFails(getDocs(collection(ctx(STUDENT), 'classes', 'class-1', 'quiz_excusal_events')))
  })
})

describe('academic policy 2026-11-22 · class dates and grading periods', () => {
  const base = { teacher_id: TEACHER, student_ids: [] }

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', TEACHER), { role: 'teacher', school_id: 'school-1' })
      await setDoc(doc(db, 'users', ADMIN), { role: 'admin', school_id: 'school-1' })
      await setDoc(doc(db, 'classes', 'legacy'), { teacher_id: TEACHER, student_ids: [], subject: 'Old' })
      await setDoc(doc(db, 'gradebooks', 'class-1'), { teacher_id: TEACHER, periods: [{ id: 'q1', name: 'Quarter 1' }], configured: true })
    })
  })

  it('requires a start date on a new class; end date optional and not before it', async () => {
    const t = ctx(TEACHER)
    await assertFails(setDoc(doc(t, 'classes', 'n1'), base))
    await assertFails(setDoc(doc(t, 'classes', 'n2'), { ...base, start_date: 'soon' }))
    await assertFails(setDoc(doc(t, 'classes', 'n3'), { ...base, start_date: '2026-08-10', end_date: '2026-08-01' }))
    await assertSucceeds(setDoc(doc(t, 'classes', 'n4'), { ...base, start_date: '2026-08-10' }))
    await assertSucceeds(setDoc(doc(t, 'classes', 'n5'), { ...base, start_date: '2026-08-10', end_date: '2026-12-18', semester: '1st' }))
  })

  it('keeps legacy classes editable without a date, lets the teacher add one, never remove it', async () => {
    const ref = doc(ctx(TEACHER), 'classes', 'legacy')
    await assertSucceeds(updateDoc(ref, { subject: 'Still old' }))
    await assertSucceeds(updateDoc(ref, { start_date: '2026-08-10' }))
    await assertSucceeds(updateDoc(ref, { start_date: '2026-08-17', end_date: null }))
    await assertFails(updateDoc(ref, { start_date: deleteField() }))
  })

  it('refuses impossible calendar days and reversed ranges, accepts real leap days (blocker fix)', async () => {
    const t = ctx(TEACHER)
    let n = 0
    const create = (dates) => setDoc(doc(t, 'classes', `cal-${n++}`), { ...base, ...dates })
    for (const bad of ['2026-02-30', '2026-02-29', '2026-04-31', '2026-06-31', '2026-09-31', '2026-11-31',
      '1900-02-29', '2026-00-10', '2026-13-01', '2026-01-00', '2026-01-32']) {
      await assertFails(create({ start_date: bad }))
      await assertFails(create({ start_date: '2026-01-05', end_date: bad }))
    }
    for (const good of ['2024-02-29', '2000-02-29', '2026-02-28', '2026-04-30', '2026-12-31', '2026-01-31']) {
      await assertSucceeds(create({ start_date: good }))
    }
    await assertSucceeds(create({ start_date: '2024-02-29', end_date: '2024-02-29' }))
    await assertFails(create({ start_date: '2026-03-01', end_date: '2026-02-28' }))
    // The same check on edit: a legacy class cannot be given an impossible day.
    const legacy = doc(t, 'classes', 'legacy')
    await assertFails(updateDoc(legacy, { start_date: '2026-02-30' }))
    await assertFails(updateDoc(legacy, { start_date: '2026-08-10', end_date: '2026-09-31' }))
    await assertSucceeds(updateDoc(legacy, { subject: 'Still dateless' }))
  })

  it('refuses class-date writes from anyone but the class teacher, valid dates or not', async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'users', FOREIGN_TEACHER), { role: 'teacher', school_id: 'school-2' })
      await setDoc(doc(admin.firestore(), 'users', STUDENT), { role: 'student' })
    })
    for (const who of [ADMIN, FOREIGN_TEACHER, STUDENT]) {
      await assertFails(updateDoc(doc(ctx(who), 'classes', 'legacy'), { start_date: '2024-02-29' }))
    }
    await assertFails(setDoc(doc(ctx(FOREIGN_TEACHER), 'classes', 'x1'), { ...base, start_date: '2024-02-29' }))
    await assertFails(setDoc(doc(testEnv.unauthenticatedContext().firestore(), 'classes', 'x2'), { ...base, start_date: '2024-02-29' }))
  })

  it('C1/C2: a school admin cannot create a class or set class dates', async () => {
    await assertFails(setDoc(doc(ctx(ADMIN), 'classes', 'a1'), { ...base, start_date: '2026-08-10' }))
    await assertFails(updateDoc(doc(ctx(ADMIN), 'classes', 'legacy'), { start_date: '2026-08-10' }))
    await assertSucceeds(updateDoc(doc(ctx(ADMIN), 'classes', 'legacy'), { subject: 'Admin rename' }))
  })

  it('C4: the teacher defines grading periods; a same-school admin cannot touch them', async () => {
    await assertSucceeds(updateDoc(doc(ctx(TEACHER), 'gradebooks', 'class-1'), { periods: [{ id: 'p1', name: 'Prelim' }] }))
    await assertFails(updateDoc(doc(ctx(ADMIN), 'gradebooks', 'class-1'), { periods: [] }))
    await assertFails(setDoc(doc(ctx(ADMIN), 'gradebooks', 'class-2'), { teacher_id: TEACHER, periods: [] }))
    await assertSucceeds(updateDoc(doc(ctx(ADMIN), 'gradebooks', 'class-1'), { configured: true }))
  })
})

describe('progressive remediation assessment content and attempts', () => {
  it('keeps applied assessment drafts readable and writable only by their class teacher', async () => {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'users', FOREIGN_TEACHER), { role: 'teacher' })
    })
    const draft = {
      plan_id: 'stage-plan', remediation_plan_id: 'stage-plan', class_id: 'class-1',
      teacher_id: TEACHER, remediation_stage: 'guided_practice', status: 'ready',
      questions: [{ id: 'q1', text: 'Draft question' }],
    }
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'remediation_assessment_drafts', 'private-draft'), draft)
    })
    await assertSucceeds(getDoc(doc(ctx(TEACHER), 'remediation_assessment_drafts', 'private-draft')))
    await assertFails(getDoc(doc(ctx(FOREIGN_TEACHER), 'remediation_assessment_drafts', 'private-draft')))
    await assertFails(getDoc(doc(ctx(STUDENT), 'remediation_assessment_drafts', 'private-draft')))
    await assertFails(getDocs(query(
      collection(ctx(STUDENT), 'remediation_assessment_drafts'), where('class_id', '==', 'class-1'),
    )))
    await assertFails(setDoc(doc(ctx(STUDENT), 'remediation_assessment_drafts', 'student-draft'), draft))
    await assertFails(setDoc(doc(ctx(TEACHER), 'remediation_assessment_drafts', 'forged-draft'), draft))
    await assertFails(updateDoc(doc(ctx(TEACHER), 'remediation_assessment_drafts', 'private-draft'), { status: 'ready' }))
  })

  it('requires each new or updated assignment target to remain enrolled in its class', async () => {
    const base = {
      kind: 'assignment', plan_id: 'stage-plan', class_id: 'class-1',
      student_id: STUDENT, status: 'published', progression_version: 1, stage_progress: {},
    }
    await assertFails(setDoc(doc(ctx(TEACHER), 'remediations', 'valid-assignment'), base))
    await assertFails(setDoc(doc(ctx(TEACHER), 'remediations', 'unrostered-assignment'), {
      ...base, student_id: 'student-not-enrolled',
    }))
    await assertFails(updateDoc(doc(ctx(TEACHER), 'remediations', 'valid-assignment'), {
      student_id: 'student-not-enrolled',
    }))
  })

  async function seedProgressiveAssessment() {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'remediations', 'stage-plan'), {
        kind: 'plan', class_id: 'class-1', status: 'published', progression_version: 1,
      })
      await setDoc(doc(db, 'remediations', 'stage-assignment'), {
        kind: 'assignment', plan_id: 'stage-plan', class_id: 'class-1',
        student_id: STUDENT, status: 'published', progression_version: 1,
        guided_practice_quiz_id: 'guided-q', independent_practice_quiz_id: 'independent-q',
        recommended_quiz_id: 'reassessment-q',
        stage_progress: {
          concept_review_complete: true, worked_example_complete: true,
          guided_attempt_ids: [], independent_attempt_ids: [], reassessment_attempt_ids: [],
        },
      })
      await setDoc(doc(db, 'quizzes', 'regular-q'), {
        teacher_id: TEACHER, status: 'published', class_ids: ['class-1'],
        questions: [{ id: 'regular-question', text: 'Regular question' }],
      })
      for (const [quizId, stage] of [
        ['guided-q', 'guided_practice'],
        ['independent-q', 'independent_practice'],
        ['reassessment-q', 'reassessment'],
      ]) {
        await setDoc(doc(db, 'remediation_assessments', quizId), {
          id: quizId, teacher_id: TEACHER, class_id: 'class-1', class_ids: ['class-1'],
          plan_id: 'stage-plan', remediation_plan_id: 'stage-plan', status: 'published',
          remediation_stage: stage, questions: [{ id: `${quizId}-question`, text: 'Protected stage question' }],
          assignment_ids: { [STUDENT]: 'stage-assignment' },
        })
        await setDoc(doc(db, 'quiz_keys', quizId), {
          quiz_id: quizId, teacher_id: TEACHER, keys: { q1: { answer_key: { value: 'secret' } } },
        })
      }
    })
  }

  const stageAttempt = (quizId, uid = STUDENT, stage = 'guided_practice') => setDoc(
    doc(ctx(uid), 'quiz_attempts', `attempt-${quizId}-${uid}-${stage}`), {
      quiz_id: quizId, class_id: 'class-1', student_id: uid, status: 'in_progress',
      remediation_context_request: { assignment_id: 'stage-assignment', stage },
    },
  )

  it('keeps protected stage shells private while regular class quiz queries continue to work', async () => {
    await seedProgressiveAssessment()
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', 'student-cross-class'), { role: 'student' })
      await setDoc(doc(db, 'classes', 'class-2'), { teacher_id: FOREIGN_TEACHER, student_ids: ['student-cross-class'] })
    })
    await assertFails(getDoc(doc(ctx(STUDENT), 'remediation_assessments', 'independent-q')))
    await assertSucceeds(getDoc(doc(ctx(STUDENT), 'remediation_assessments', 'guided-q')))
    await assertFails(getDoc(doc(ctx(OTHER_STUDENT), 'remediation_assessments', 'guided-q')))
    await assertFails(getDoc(doc(ctx('student-cross-class'), 'remediation_assessments', 'guided-q')))
    await assertFails(getDoc(doc(ctx(STUDENT), 'quiz_keys', 'guided-q')))
    const classQuizzes = await assertSucceeds(getDocs(query(
      collection(ctx(STUDENT), 'quizzes'), where('class_ids', 'array-contains', 'class-1'),
    )))
    expect(classQuizzes.docs.map((item) => item.id)).toEqual(['regular-q'])
    await assertSucceeds(getDoc(doc(ctx(TEACHER), 'remediation_assessments', 'guided-q')))
  })

  it('keeps migrated drafts private and still requires a published plan and assignment map', async () => {
    await seedProgressiveAssessment()
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await updateDoc(doc(db, 'remediation_assessments', 'guided-q'), { status: 'draft' })
    })
    await assertFails(getDoc(doc(ctx(STUDENT), 'remediation_assessments', 'guided-q')))

    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await updateDoc(doc(db, 'remediation_assessments', 'guided-q'), { status: 'published' })
      await updateDoc(doc(db, 'remediations', 'stage-plan'), { status: 'draft' })
    })
    await assertFails(getDoc(doc(ctx(STUDENT), 'remediation_assessments', 'guided-q')))

    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await updateDoc(doc(db, 'remediations', 'stage-plan'), { status: 'published' })
      await updateDoc(doc(db, 'remediation_assessments', 'guided-q'), { assignment_ids: {} })
    })
    await assertFails(getDoc(doc(ctx(STUDENT), 'remediation_assessments', 'guided-q')))
    await assertSucceeds(getDoc(doc(ctx(TEACHER), 'remediation_assessments', 'guided-q')))
  })

  it('blocks legacy direct remediation writes without changing regular quiz writes', async () => {
    await seedProgressiveAssessment()
    const ordinary = doc(ctx(TEACHER), 'quizzes', 'ordinary-new')
    await assertSucceeds(setDoc(ordinary, {
      teacher_id: TEACHER, class_ids: ['class-1'], status: 'draft', questions: [],
    }))
    await assertSucceeds(updateDoc(ordinary, { title: 'Regular quiz edit' }))
    await assertFails(setDoc(doc(ctx(TEACHER), 'quizzes', 'legacy-remediation-new'), {
      teacher_id: TEACHER, class_ids: ['class-1'], status: 'draft', questions: [],
      remediation_plan_id: 'legacy-plan', remediation_stage: 'legacy',
    }))
    await assertFails(updateDoc(doc(ctx(TEACHER), 'quizzes', 'regular-q'), {
      remediation_plan_id: 'legacy-plan', remediation_stage: 'legacy',
    }))
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'quizzes', 'historic-remediation'), {
        teacher_id: TEACHER, class_ids: ['class-1'], status: 'published',
        remediation_plan_id: 'legacy-plan', remediation_stage: 'legacy', questions: [],
      })
    })
    await assertSucceeds(updateDoc(doc(ctx(TEACHER), 'quizzes', 'historic-remediation'), { status: 'closed' }))
    await assertFails(updateDoc(doc(ctx(TEACHER), 'quizzes', 'historic-remediation'), {
      questions: [{ id: 'q1', text: 'Changed question' }],
    }))
    await assertFails(deleteDoc(doc(ctx(TEACHER), 'quizzes', 'historic-remediation')))
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'quizzes', 'draft-remediation'), {
        teacher_id: TEACHER, class_ids: ['class-1'], status: 'draft',
        remediation_plan_id: 'legacy-plan', remediation_stage: 'legacy', questions: [],
      })
    })
    await assertFails(updateDoc(doc(ctx(TEACHER), 'quizzes', 'draft-remediation'), { status: 'published' }))
  })

  it('limits direct teacher live settings writes to supported retry and availability controls', async () => {
    await seedProgressiveAssessment()
    await assertSucceeds(updateDoc(doc(ctx(TEACHER), 'remediation_assessments', 'guided-q'), {
      attempts_allowed: 3, closes_at: '2026-12-01T12:00',
    }))
    await assertFails(updateDoc(doc(ctx(TEACHER), 'remediation_assessments', 'guided-q'), { attempts_allowed: 11 }))
    await assertFails(updateDoc(doc(ctx(TEACHER), 'remediation_assessments', 'guided-q'), { status: 'draft' }))
    await assertFails(updateDoc(doc(ctx(TEACHER), 'remediation_assessments', 'guided-q'), {
      attempts_allowed: null, closes_at: null,
    }))
  })

  it('allows only the assigned student to start the currently unlocked stage with matching context', async () => {
    await seedProgressiveAssessment()
    await assertSucceeds(getDoc(doc(ctx(STUDENT), 'remediation_assessments', 'guided-q')))
    await assertSucceeds(stageAttempt('guided-q'))
    await assertFails(stageAttempt('guided-q', OTHER_STUDENT))
    await assertFails(stageAttempt('guided-q', STUDENT, 'reassessment'))
    await assertFails(stageAttempt('independent-q', STUDENT, 'independent_practice'))
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      await updateDoc(doc(admin.firestore(), 'remediation_assessments', 'guided-q'), { status: 'closed' })
    })
    await assertFails(stageAttempt('guided-q'))
    await assertFails(setDoc(doc(ctx(STUDENT), 'quiz_attempts', 'markerless-stage-attempt'), {
      quiz_id: 'guided-q', class_id: 'class-1', student_id: STUDENT, status: 'in_progress',
    }))
    await assertFails(setDoc(doc(ctx(STUDENT), 'quiz_attempts', 'forged-stage-marker'), {
      quiz_id: 'regular-q', class_id: 'class-1', student_id: STUDENT, status: 'in_progress',
      remediation_context_request: { assignment_id: 'stage-assignment', stage: 'guided_practice' },
    }))
  })

  it('does not let clients write server-authoritative stage progress', async () => {
    await seedProgressiveAssessment()
    await assertFails(updateDoc(doc(ctx(TEACHER), 'remediations', 'stage-assignment'), {
      'stage_progress.guided_practice_passed': true,
    }))
    await assertFails(setDoc(doc(ctx(TEACHER), 'remediations', 'forged-assignment'), {
      kind: 'assignment', plan_id: 'stage-plan', class_id: 'class-1', student_id: STUDENT,
      status: 'published', progression_version: 1,
      stage_progress: { concept_review_complete: true, worked_example_complete: true, guided_practice_passed: true },
    }))
  })
})

describe('published remediation snapshot protection', () => {
  const previousContent = {
    concept_review: 'Previously published review',
    worked_example: 'Previously published example',
  }
  const privateDraft = {
    concept_review: 'Teacher draft review',
    worked_example: 'Teacher draft example',
  }

  async function seedPlan(id, {
    status = 'published',
    includeStageContent = true,
    stageContent = previousContent,
    includeSnapshot = false,
    snapshot = undefined,
  } = {}) {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore()
      await setDoc(doc(db, 'users', 'other-plan-teacher'), { role: 'teacher' })
      const plan = {
        kind: 'plan', class_id: 'class-1', created_by: TEACHER,
        title: 'Test remediation', status, progression_version: 1,
      }
      if (includeStageContent) plan.stage_content = stageContent
      if (includeSnapshot) plan.published_stage_content = snapshot
      await setDoc(doc(db, 'remediations', id), plan)
    })
  }

  it('denies changing legacy published content without initializing a snapshot', async () => {
    await seedPlan('legacy-no-snapshot')
    await assertFails(updateDoc(doc(ctx(TEACHER), 'remediations', 'legacy-no-snapshot'), {
      stage_content: privateDraft,
    }))
  })

  it('allows atomic initialization from previous stored content while saving a private draft', async () => {
    await seedPlan('legacy-init')
    await assertSucceeds(updateDoc(doc(ctx(TEACHER), 'remediations', 'legacy-init'), {
      published_stage_content: previousContent,
      stage_content: privateDraft,
    }))
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const saved = await getDoc(doc(admin.firestore(), 'remediations', 'legacy-init'))
      expect(saved.data().published_stage_content).toEqual(previousContent)
      expect(saved.data().stage_content).toEqual(privateDraft)
    })
  })

  it('denies initializing the snapshot from newly edited content', async () => {
    await seedPlan('legacy-wrong-init')
    await assertFails(updateDoc(doc(ctx(TEACHER), 'remediations', 'legacy-wrong-init'), {
      published_stage_content: privateDraft,
      stage_content: privateDraft,
    }))
  })

  it('denies modification or removal of an existing populated snapshot', async () => {
    await seedPlan('snapshot-immutable', {
      includeSnapshot: true,
      snapshot: previousContent,
    })
    const planRef = doc(ctx(TEACHER), 'remediations', 'snapshot-immutable')
    await assertFails(updateDoc(planRef, { published_stage_content: privateDraft }))
    await assertFails(updateDoc(planRef, { published_stage_content: deleteField() }))
  })

  it.each([
    ['null', null],
    ['empty map', {}],
    ['malformed scalar', 'not-a-stage-map'],
  ])('preserves an existing %s snapshot and refuses to replace or remove it', async (label, snapshot) => {
    const id = `snapshot-${label.replaceAll(' ', '-')}`
    await seedPlan(id, { includeSnapshot: true, snapshot })
    const planRef = doc(ctx(TEACHER), 'remediations', id)
    // The snapshot remains present and unchanged while mutable teacher draft
    // content can still be edited. The serving reader fails closed for these
    // non-map snapshots instead of falling back to stage_content.
    await assertSucceeds(updateDoc(planRef, { stage_content: privateDraft }))
    await assertFails(updateDoc(planRef, { published_stage_content: deleteField() }))
    await assertFails(updateDoc(planRef, { published_stage_content: previousContent }))
  })

  it.each([
    ['null', null, true, {}],
    ['empty map', {}, true, {}],
    ['malformed scalar', 'legacy-malformed', true, 'legacy-malformed'],
  ])('safely initializes legacy published plans with %s stage content', async (label, stageContent, includeStageContent, snapshot) => {
    const id = `legacy-content-${label.replaceAll(' ', '-')}`
    await seedPlan(id, { includeStageContent, stageContent })
    await assertSucceeds(updateDoc(doc(ctx(TEACHER), 'remediations', id), {
      published_stage_content: snapshot,
      stage_content: privateDraft,
    }))
  })

  it('allows only an empty snapshot when legacy stage_content is absent, then freezes it', async () => {
    await seedPlan('legacy-missing-stage-content', { includeStageContent: false })
    const planRef = doc(ctx(TEACHER), 'remediations', 'legacy-missing-stage-content')
    await assertSucceeds(updateDoc(planRef, {
      published_stage_content: {},
      stage_content: privateDraft,
    }))
    await assertFails(updateDoc(planRef, { published_stage_content: previousContent }))
    await assertFails(updateDoc(planRef, { published_stage_content: deleteField() }))
  })

  it('denies non-empty snapshot initialization when legacy stage_content is absent', async () => {
    await seedPlan('legacy-missing-stage-content-nonempty', { includeStageContent: false })
    await assertFails(updateDoc(doc(ctx(TEACHER), 'remediations', 'legacy-missing-stage-content-nonempty'), {
      published_stage_content: previousContent,
      stage_content: privateDraft,
    }))
  })

  it('allows ordinary authorized private draft editing without a published snapshot', async () => {
    await seedPlan('private-plan', { status: 'draft' })
    await assertSucceeds(updateDoc(doc(ctx(TEACHER), 'remediations', 'private-plan'), {
      stage_content: privateDraft,
      guidance: 'Private teacher notes',
    }))
  })

  it('allows the compatible Phase 2 autosave payload and retains the prior published content', async () => {
    await seedPlan('phase2-autosave')
    // Mirrors updateRemediationPlan in reviewed web commit
    // d9fa764423f65ad2279793074433adbea149f271: copy the persisted content
    // into the snapshot in the same update, then save the edited draft fields.
    await assertSucceeds(updateDoc(doc(ctx(TEACHER), 'remediations', 'phase2-autosave'), {
      guidance: 'Private teacher guidance',
      stage_content: privateDraft,
      progression_version: 1,
      published_stage_content: previousContent,
      updated_at: serverTimestamp(),
    }))
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const saved = await getDoc(doc(admin.firestore(), 'remediations', 'phase2-autosave'))
      expect(saved.data().published_stage_content).toEqual(previousContent)
      expect(saved.data().stage_content).toEqual(privateDraft)
      expect(saved.data().guidance).toBe('Private teacher guidance')
    })
  })

  it('allows the Phase 2 autosave payload for a legacy plan with no stage_content field', async () => {
    await seedPlan('phase2-autosave-empty-legacy', { includeStageContent: false })
    const planRef = doc(ctx(TEACHER), 'remediations', 'phase2-autosave-empty-legacy')
    await assertSucceeds(updateDoc(planRef, {
      guidance: 'Private teacher guidance',
      stage_content: privateDraft,
      progression_version: 1,
      published_stage_content: {},
      updated_at: serverTimestamp(),
    }))
    await testEnv.withSecurityRulesDisabled(async (admin) => {
      const saved = await getDoc(doc(admin.firestore(), 'remediations', 'phase2-autosave-empty-legacy'))
      expect(saved.data().published_stage_content).toEqual({})
      expect(saved.data().stage_content).toEqual(privateDraft)
    })
  })

  it('denies converting a private plan or exposing it through an assignment student_id', async () => {
    await seedPlan('private-plan-kind-change', { status: 'draft' })
    const planRef = doc(ctx(TEACHER), 'remediations', 'private-plan-kind-change')
    await assertFails(updateDoc(planRef, {
      kind: 'assignment',
      student_id: STUDENT,
      plan_id: 'private-plan-kind-change',
      status: 'draft',
    }))
    await assertFails(updateDoc(planRef, {
      kind: 'plan',
      student_id: STUDENT,
    }))
  })

  it('denies updates by a student and a teacher who does not own the class', async () => {
    await seedPlan('unauthorized-plan')
    const path = 'remediations/unauthorized-plan'
    await assertFails(updateDoc(doc(ctx(STUDENT), path), {
      published_stage_content: previousContent,
      stage_content: privateDraft,
    }))
    await assertFails(updateDoc(doc(ctx('other-plan-teacher'), path), {
      published_stage_content: previousContent,
      stage_content: privateDraft,
    }))
  })
})

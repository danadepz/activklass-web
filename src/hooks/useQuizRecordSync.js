/**
 * Writing a published quiz, and its scores, into the class record.
 *
 * Owned by the logic lane (see OWNERSHIP.md). The rules live in
 * lib/quizToRecord.js; this file is only the Firestore half.
 *
 * The publish modal has always collected a component and a grading period per
 * class, and has always told the teacher it would "create score records in
 * their gradebooks". On Flask it did -- `POST /quizzes/<id>/publish` built an
 * `Assessment` row before flipping the status. After the move to Firestore the
 * mapping was written to `quizzes/{id}.class_mappings` and read by nothing, so
 * the promise in the dialog stopped being true and every quiz mark went back
 * to being typed in by hand on the record page.
 */
import { useEffect, useRef, useState } from 'react'
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { fetchUsersByIds } from '@/lib/roster'
import { assignedToStudent } from '@/lib/deliverables'
import { syncEntries } from '@/lib/gradebook'
import {
  assessmentFromQuiz,
  assessmentIdForQuiz,
  orphanedQuizAssessments,
  quizScoreCells,
  quizTotalPoints,
} from '@/lib/quizToRecord'

/** Attempts for one quiz in one class, keyed by student. */
async function attemptsByStudentFor(quizId, classId, firestore = db) {
  // Both fields in the query: the rules let a teacher read an attempt only
  // for a class they own, and they can prove that only from a class_id
  // filter on the query itself. The (quiz_id, class_id) composite index is
  // in the backend's firestore.indexes.json.
  const snap = await getDocs(
    query(collection(firestore, 'quiz_attempts'), where('quiz_id', '==', quizId), where('class_id', '==', classId)),
  )
  const byStudent = {}
  snap.docs.forEach((d) => {
    const a = d.data()
    if (a.class_id !== classId) return
    ;(byStudent[a.student_id] ??= []).push(a)
  })
  return byStudent
}

/**
 * Create or refresh one class's record row for a quiz, and post its scores.
 *
 * `setDoc(..., { merge: true })` on a derived id is what makes this safe to
 * call from both publish and the results tab: the second call updates the row
 * the first one made instead of adding a twin. Scores are merged key by key,
 * so a mark a teacher corrected by hand for a student who has no attempt
 * survives -- only students this sync actually has evidence for are touched.
 *
 * Returns the per-student counts for the toast, plus `skipped` when the
 * gradebook will not accept the row at all.
 */
export async function syncQuizToClassRecord({
  quiz, classId, mapping, firestore = db, loadStudents = fetchUsersByIds, updateEntries = syncEntries,
}) {
  const gbSnap = await getDoc(doc(firestore, 'gradebooks', classId))
  const gb = gbSnap.exists() ? gbSnap.data() : null
  const problem = mappingProblem(gb, mapping)
  if (problem) return { skipped: problem }

  const classSnap = await getDoc(doc(firestore, 'classes', classId))
  const studentIds = classSnap.exists() ? (classSnap.data().student_ids ?? []) : []
  const students = studentIds.length ? await loadStudents(studentIds) : []

  // The button always writes: pressing it is how a teacher re-posts on purpose.
  const result = await postQuizScores({ quiz, classId, mapping, students, firestore })

  // `entries` is the only grade document the student can read, and it is
  // derived from the assessments above. Without this the teacher sees the
  // posted scores and the student still sees the class as ungraded.
  try {
    await updateEntries(classId)
  } catch {
    /* Entries are derived; the next record save re-syncs them. Failing the
       whole post over this would lose scores that did land. */
  }

  return result
}

/** Why a quiz cannot post into this gradebook, or null when it can. */
function mappingProblem(gb, mapping) {
  if (!gb?.configured) return 'This class has no Grade Config yet.'
  const period = (gb.periods ?? []).find((p) => p.id === mapping?.grading_period_id)
  const component = (gb.components ?? []).find((c) => c.id === mapping?.component_id)
  if (!period || !component) return 'The grading period or component no longer exists.'
  // Matches the record page's own rule, and the Flask endpoint's before it: a
  // locked period is final. Writing into one would change a grade the teacher
  // has already declared finished, from a screen that does not show it.
  if (period.locked) return `${period.name} is locked — unlock it to post these scores.`
  return null
}

/* A merge leaves fields the new cell does not name where they are, so a cell
   is unchanged when every field it carries already holds that value. */
function sameScore(next, current) {
  return !!current && Object.entries(next).every(([k, v]) => current[k] === v)
}

/**
 * One quiz's column, for a class whose gradebook and roster are already
 * loaded. Shared by the Post scores button (one quiz) and the automatic post
 * (every quiz in a class, `syncClassQuizScores`).
 *
 * With `onlyIfChanged`, a column that already holds exactly what this would
 * write is left alone. The automatic post runs on every page open, and before
 * this it rewrote every column -- and then every student's entry -- even when
 * nothing had happened since the last visit.
 */
async function postQuizScores({ quiz, classId, mapping, students, firestore, onlyIfChanged = false }) {
  const totalPoints = quizTotalPoints(quiz)
  const assessmentRef = doc(firestore, 'gradebooks', classId, 'assessments', assessmentIdForQuiz(quiz.id))

  // Read before writing: a score a teacher typed, or a recovery already
  // applied, must never be recomputed from the attempt underneath it. The two
  // reads do not depend on each other, so they go out together.
  const [existingSnap, attemptsByStudent] = await Promise.all([
    getDoc(assessmentRef),
    attemptsByStudentFor(quiz.id, classId, firestore),
  ])
  const existing = existingSnap.exists() ? existingSnap.data() : null

  const { scores, pendingEssays, notTaken, versionMismatch, kept } = quizScoreCells({
    attemptsByStudent,
    // A quiz given to specific students is scored, and reported as not taken,
    // only for them -- the rest of the class was never asked to sit it.
    students: students.filter((s) => assignedToStudent(quiz, s.student_id ?? s.id)),
    totalPoints,
    // The teacher's choice, not this module's. It used to be hardcoded to the
    // best attempt, which quietly turned every retake into score-farming.
    scoringPolicy: quiz.scoring_attempt,
    existingScores: existing?.scores ?? {},
    existingRecovery: existing?.recovery ?? {},
  })

  const fields = assessmentFromQuiz({ quiz, mapping, totalPoints })
  const keptIds = new Set(kept)
  const changed = Object.keys(scores)
    .filter((id) => !keptIds.has(id) && !sameScore(scores[id], existing?.scores?.[id]))
    .length
  const upToDate = existing !== null && changed === 0
    && Object.entries(fields).every(([k, v]) => existing[k] === v)
  const wrote = !(onlyIfChanged && upToDate)

  if (wrote) {
    await setDoc(
      assessmentRef,
      {
        ...fields,
        // Every student with evidence, plus every kept student's score carried
        // forward unchanged (see quizScoreCells) -- Firestore's merge replaces
        // this whole nested field when the object has no keys at all, so a
        // kept-only sync still has to hand back a non-empty map to avoid
        // wiping the scores it exists to protect. Publishing before anyone has
        // taken the quiz is simply a row with an empty map, which is fine: the
        // field does not exist yet, so there is nothing to wipe.
        scores,
        created_at: serverTimestamp(),
        synced_at: serverTimestamp(),
      },
      { merge: true },
    )
  }

  return {
    // `scores` also carries the kept students' unchanged values (see
    // quizScoreCells), so they have to be subtracted back out here --
    // otherwise a kept score would be reported as newly "posted".
    written: Object.keys(scores).length - kept.length,
    // Of those, the ones that differ from what the record already held.
    changed,
    wrote,
    pendingEssays: pendingEssays.length,
    notTaken: notTaken.length,
    versionMismatch: versionMismatch.length,
    kept: kept.length,
  }
}

/**
 * Post every given quiz's scores into one class's record, in one pass.
 *
 * This is what the automatic post runs when a teacher opens the class record,
 * Performance or a quiz's results. It used to call `syncQuizToClassRecord`
 * once per quiz, one after another: each call read the gradebook, the class
 * and the roster again, wrote its column whether or not anything had changed,
 * and re-synced every student's entry -- about 17 round trips per quiz, which
 * is what kept the Performance tab on its loading screen for 20 seconds.
 *
 * Now the gradebook, class and roster are read once, the quizzes are posted
 * side by side, a column that already matches is not rewritten, and `entries`
 * is re-synced once at the end, only if a column was written. The rules are
 * the same ones `syncQuizToClassRecord` applies -- locked periods, kept
 * manual scores, the quiz's scoring policy -- and one quiz failing still
 * leaves the others posted.
 *
 * `written` counts the scores that changed, so "N posted just now" means
 * that; `wrote` says whether anything at all was written (a new column, a
 * renamed quiz), which is what a caller should refresh its view on.
 */
export async function syncClassQuizScores({
  classId, quizzes = [], firestore = db, loadStudents = fetchUsersByIds, updateEntries = syncEntries,
}) {
  const skipAll = (message) => ({
    written: 0, kept: 0, wrote: false, skipped: quizzes.map((q) => `${q.title}: ${message}`),
  })

  let gb
  let students
  try {
    const [gbSnap, classSnap] = await Promise.all([
      getDoc(doc(firestore, 'gradebooks', classId)),
      getDoc(doc(firestore, 'classes', classId)),
    ])
    gb = gbSnap.exists() ? gbSnap.data() : null
    if (!gb?.configured) return skipAll('This class has no Grade Config yet.')
    const studentIds = classSnap.exists() ? (classSnap.data().student_ids ?? []) : []
    students = studentIds.length ? await loadStudents(studentIds) : []
  } catch (err) {
    return skipAll(err.message)
  }

  const outcomes = await Promise.all(quizzes.map(async (quiz) => {
    const mapping = quiz.class_mappings?.[classId]
    const problem = mappingProblem(gb, mapping)
    if (problem) return { skipped: `${quiz.title}: ${problem}` }
    try {
      return await postQuizScores({ quiz, classId, mapping, students, firestore, onlyIfChanged: true })
    } catch (err) {
      return { skipped: `${quiz.title}: ${err.message}` }
    }
  }))

  const result = { written: 0, kept: 0, wrote: false, skipped: [] }
  for (const o of outcomes) {
    if (o.skipped) {
      result.skipped.push(o.skipped)
      continue
    }
    result.written += o.changed
    result.kept += o.kept
    if (o.wrote) result.wrote = true
  }

  if (result.wrote) {
    try {
      await updateEntries(classId)
    } catch {
      /* Entries are derived; the next record save re-syncs them. */
    }
  }
  return result
}

/**
 * Run the sync for every class the quiz is mapped to.
 *
 * Failures are collected, not thrown: with three classes mapped, the second
 * one having a locked period should not cost the first and third their
 * scores, and the teacher needs to be told which class was left out.
 */
export async function syncQuizToAllRecords({ quiz, classMappings }) {
  const totals = { written: 0, pendingEssays: 0, notTaken: 0, versionMismatch: 0, kept: 0 }
  const skipped = []

  for (const [classId, mapping] of Object.entries(classMappings ?? {})) {
    try {
      const result = await syncQuizToClassRecord({ quiz, classId, mapping })
      if (result.skipped) {
        skipped.push(result.skipped)
        continue
      }
      for (const key of Object.keys(totals)) totals[key] += result[key] ?? 0
    } catch (err) {
      skipped.push(err.message)
    }
  }

  return { ...totals, skipped }
}

/**
 * Undo what a publish did: delete the assessment row a quiz created in
 * every class it is mapped to, and re-sync entries so students stop reading
 * a score for a quiz that no longer exists.
 *
 * Checks every mapped class's period *before* deleting anything in any of
 * them. A quiz mapped to two classes where only one has a locked period
 * would otherwise leave the delete half-done -- one class's column gone,
 * the other's still there pointing at a quiz that no longer exists, with no
 * way to finish the job once the quiz doc itself is deleted. So this is all
 * or nothing: any locked period refuses the whole removal and names every
 * class it found locked, for the caller to say before touching Firestore.
 */
export async function removeQuizFromAllRecords({ quiz, classMappings }) {
  const entries = Object.entries(classMappings ?? {})

  const withPeriod = await Promise.all(
    entries.map(async ([classId, mapping]) => {
      const gbSnap = await getDoc(doc(db, 'gradebooks', classId))
      const gb = gbSnap.exists() ? gbSnap.data() : null
      const period = (gb?.periods ?? []).find((p) => p.id === mapping?.grading_period_id)
      return { classId, period }
    }),
  )

  const locked = withPeriod
    .filter(({ period }) => period?.locked)
    .map(({ classId, period }) => ({ classId, periodName: period.name }))
  if (locked.length) return { removed: [], locked }

  const removed = []
  for (const { classId } of withPeriod) {
    await deleteDoc(doc(db, 'gradebooks', classId, 'assessments', assessmentIdForQuiz(quiz.id)))
    try {
      await syncEntries(classId)
    } catch {
      /* Entries are derived; the next record save re-syncs them. */
    }
    removed.push(classId)
  }
  return { removed, locked: [] }
}

/**
 * Delete the columns `orphanedQuizAssessments` found for one class, the
 * same way a normal quiz delete would (see `removeQuizFromAllRecords`
 * above): refuse the ones whose grading period is locked, naming it, and
 * remove the rest, then re-sync `entries` once so the student stops
 * reading a grade for a quiz that is not there any more.
 *
 * `periods` is the class record bundle's own `periods` array -- the caller
 * already has it loaded, so this needs no extra read.
 */
export async function sweepOrphanedQuizColumns({ classId, orphans, periods = [] }) {
  if (!orphans.length) return { removed: [], locked: [] }

  const periodById = new Map(periods.map((p) => [p.id, p]))
  const removed = []
  const locked = []
  for (const a of orphans) {
    const period = periodById.get(a.period_id)
    if (period?.locked) {
      locked.push(`${period.name} is locked — unlock it to remove that column.`)
      continue
    }
    await deleteDoc(doc(db, 'gradebooks', classId, 'assessments', a.id))
    removed.push(a.id)
  }

  if (removed.length) {
    try {
      await syncEntries(classId)
    } catch {
      /* Entries are derived; the next record save re-syncs them. */
    }
  }

  return { removed, locked: [...new Set(locked)] }
}

/**
 * Sweep a class record, on open, for quiz columns whose quiz document was
 * deleted outside the Quizzes page -- every delete before `89c1200` left
 * exactly this behind, with nothing to clean it up after the fact (T-87,
 * triplecookiemonster-106). Runs alongside `useAutoPostScores`, on the
 * same page-open trigger, and its result is meant to be folded into that
 * same status line rather than a toast: the teacher did not press
 * anything.
 *
 * `quizzes` must be the teacher's full, unfiltered quiz list (`useQuizzes`,
 * not `quizzesToAutoPost`'s narrower one) -- `orphanedQuizAssessments`
 * itself refuses to call anything orphaned unless that list resolved with
 * at least one quiz in it, so pass the query's raw `data` through exactly
 * as `useQuizzes()` returns it: `undefined` while loading, `undefined` (or
 * stale data) on error, `[]` if the teacher truly has none yet. Do not
 * substitute `[]` for a loading/error state here -- that is the one thing
 * that would turn a broken query into "every quiz is gone".
 */
export function useSweepOrphanedQuizzes({ classId, assessments = [], periods = [], quizzes, enabled = true, onSwept }) {
  const [state, setState] = useState({ status: 'idle', removed: 0, locked: [] })
  const ranFor = useRef('')
  const orphans = orphanedQuizAssessments(assessments, quizzes)
  const key = `${classId}|${orphans.map((a) => a.id).sort().join(',')}`

  useEffect(() => {
    if (!enabled || !classId || orphans.length === 0 || ranFor.current === key) return
    ranFor.current = key
    let cancelled = false
    setState({ status: 'sweeping', removed: 0, locked: [] })
    ;(async () => {
      try {
        const result = await sweepOrphanedQuizColumns({ classId, orphans, periods })
        if (cancelled) return
        setState({ status: 'done', removed: result.removed.length, locked: result.locked })
        if (result.removed.length) onSwept?.()
      } catch {
        if (!cancelled) setState({ status: 'done', removed: 0, locked: [] })
      }
    })()
    return () => {
      cancelled = true
    }
    // `key` stands in for classId + the orphan ids found this render;
    // `periods` and `onSwept` may be rebuilt every render and must not
    // retrigger the sweep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, key])

  return state
}

/** How long a finished automatic post counts as current for its class. */
export const AUTO_POST_FRESH_MS = 2 * 60 * 1000

// Kept for the browser tab's lifetime; a reload starts over, which is fine --
// the sync is safe to repeat, this only stops it repeating needlessly.
const recentAutoPosts = new Map()

/** The last automatic post for `key`, if it finished within the window. */
export function recentAutoPost(key, now = Date.now()) {
  const hit = recentAutoPosts.get(key)
  return hit && now - hit.at < AUTO_POST_FRESH_MS ? hit.result : null
}

export function rememberAutoPost(key, result, now = Date.now()) {
  recentAutoPosts.set(key, { at: now, result })
}

/**
 * Post a class's quiz scores on their own, the moment a teacher looks.
 *
 * Owner decision 2026-09-13: quiz marks should reach the class record --
 * and so the student's grade, the Performance tab and the risk snapshot --
 * without a button. A student's device may not write the gradebook (the
 * rules let them read their own `entries` and nothing else), so the trigger
 * is the teacher's screen: the class record page and a quiz's results view
 * both run this on open. It is the same sync the Post scores button runs,
 * and the same rules hold -- a locked period is skipped and said so, an
 * essay stays blank until it is marked, the scoring policy is the quiz's.
 *
 * Runs once per (class, set of quizzes) per mount, so a record page that
 * refetches after the post does not post again; `syncEntries` inside the sync
 * is what makes the student read the new mark. Silent unless it wrote
 * something or had to skip a class -- both are returned for the caller to
 * show in a line, not a toast: the teacher did not press anything.
 *
 * And not again within `AUTO_POST_FRESH_MS` of the last run for the same
 * class and quizzes, on any page: going from the class record to Performance
 * and back used to post the same scores three times. The window is short on
 * purpose -- a student who submits after the teacher looked is picked up on
 * the next visit after it, and Post scores now posts at once.
 */
export function useAutoPostScores({ classId, quizzes = [], enabled = true, onPosted }) {
  const [state, setState] = useState({ status: 'idle', written: 0, kept: 0, skipped: [] })
  const ranFor = useRef('')
  const key = `${classId}|${quizzes.map((q) => q.id).sort().join(',')}`

  useEffect(() => {
    if (!enabled || !classId || quizzes.length === 0 || ranFor.current === key) return
    ranFor.current = key
    const recent = recentAutoPost(key)
    let cancelled = false
    setState({ status: 'posting', written: 0, kept: 0, skipped: [] })
    ;(async () => {
      if (recent) {
        // Runs before the first await, in the same tick as the line above, so
        // React batches the two and a class synced a moment ago never shows
        // the loading state. Nothing was posted just now, but a skipped class
        // is still worth saying.
        setState({ status: 'done', written: 0, kept: recent.kept, skipped: recent.skipped })
        return
      }
      const result = await syncClassQuizScores({ classId, quizzes })
      rememberAutoPost(key, result)
      const skipped = [...result.skipped]
      // A caller may invalidate/refetch its gradebook query here. Keep the
      // hook in `posting` until that refetch settles so Performance never
      // renders its pre-sync snapshot as if it were current. Called even if
      // the page was left meanwhile: the run above is now remembered, so the
      // next visit will not post again, and its cached view must not be the
      // pre-sync one.
      if (result.wrote) {
        try {
          await onPosted?.()
        } catch {
          skipped.push('Scores were posted, but the latest gradebook view could not be refreshed.')
        }
      }
      if (cancelled) return
      setState({ status: 'done', written: result.written, kept: result.kept, skipped })
    })()
    return () => {
      cancelled = true
    }
    // `key` stands in for classId + quizzes; onPosted is a callback the
    // caller may rebuild every render and must not retrigger the post.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, key])

  return state
}

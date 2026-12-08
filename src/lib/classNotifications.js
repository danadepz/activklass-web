/**
 * Telling a class's students something happened -- scores posted, a task
 * published, an announcement made -- through Flask (backend
 * app/api/class_notifications.py).
 *
 * Not `notifyStudents` (lib/notifications.js): since FINDING-12
 * firestore.rules refuses every client create on `notifications`, so those
 * browser writes were refused every time, and swallowed, and no student got
 * any of these. The server checks the caller teaches the class, reads what is
 * being announced, and words the message itself (the same words the web used).
 *
 * Every call is best-effort: the thing being announced is already saved, so
 * a failure is logged, never thrown.
 */
import { api } from './api'

async function post(path, body) {
  try {
    await api(path, { method: 'POST', ...(body ? { body } : {}) })
  } catch (err) {
    console.error('student notification failed', path, err)
  }
}

const seg = (v) => encodeURIComponent(String(v))

/** After a record save: the students whose scores or overrides changed. */
export function notifyScoresPosted(classId, studentIds, periodId) {
  if (!studentIds?.length) return Promise.resolve()
  return post(`/api/notify/scores/${seg(classId)}`, { student_ids: studentIds, period_id: periodId ?? null })
}

/** After a task is published: the class roster, once per task. */
export function notifyTaskPublished(taskId) {
  return post(`/api/notify/task/${seg(taskId)}`)
}

/** After an announcement is posted: its class roster, once per announcement. */
export function notifyAnnouncement(announcementId) {
  return post(`/api/notify/announcement/${seg(announcementId)}`)
}

/**
 * After a quiz is published: the students it is assigned to, in each of the
 * teacher's classes it is published to, once per quiz. Nothing announced a
 * published quiz before (tester report: "I posted a quiz but the student
 * didn't get it").
 */
export function notifyQuizPublished(quizId) {
  return post(`/api/notify/quiz/${seg(quizId)}`)
}

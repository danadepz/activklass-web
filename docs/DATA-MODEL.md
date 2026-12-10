# Data model — what the web client touches

**Scope: this document lists the Firestore paths `activklass-web` reads and writes, and
the rules the client must not break.** It is not the canonical field-by-field schema —
that is `../activklass-backend/docs/02-database-schema.md`, shared by all three repos, and
the authorization rules are `../activklass-backend/firestore.rules`. When the two disagree,
the rules file wins, because it is the only thing actually enforced.

Read this before writing any Firestore query. Every path below was derived from the call
sites in `src/`, not from memory.

---

## Top-level collections

| Collection | Written by the web client? | Notes |
|---|---|---|
| `users/{uid}` | yes (teacher edits roster, admin edits profiles, superadmin reviews verifications) | Holds `role` — the string the rules read for every authorization decision. `first_name`, `last_name`, `email`, `is_temp_password`. A self-registered teacher also carries `verification_status` (`pending` → `approved`/`rejected`, set only by the superadmin claim), `verification_id_type`/`_number`/`_link` (a share link — the ID check was built before file uploads and still takes one) and, on rejection, `verification_note`. On approval the console also calls `POST /api/superadmin/teachers/{uid}/notify-approval` (2026-09-18, cross-repo) to email the welcome notice, which stamps `verification_notice_sent_at` / `verification_notice_to` on success or `verification_notice_error` on failure — best-effort, after the Firestore write, so a mail outage never re-opens an approval that already happened; the review itself stays Firestore-direct. `ProtectedRoute` holds anyone not `approved` on `/pending-verification`; admin-issued teachers never have the field. Self-subscribed accounts also carry `subscription_status: 'trial'` and `trial_ends_at` (30 days — individual teachers only, stamped at registration; **an institution requester carries neither since 2026-12-07**, they have no trial). **Nothing enforces the expiry yet**; it is recorded so the gate can be built server-side. A school's representative waiting for approval carries `school_request_pending: true`, no `school_id`, and is still `role: 'teacher'` (the rules refuse a self-assigned admin); `pendingSchoolAdmin()` (`lib/schoolStatus.js`) reads that, and `ProtectedRoute` / `RoleHomeRedirect` send them to `/admin`, view only (`routes/admin/PendingAdminPreview.jsx`), never to the teacher portal. The approval sets `role: 'admin'` and `school_id` and clears the flag. A student a teacher provisions (`POST /api/classes/{id}/students/provision`, from the class page or the solo teacher's Students → Student accounts tab) also carries `login_id` and, when one was given, `personal_email`, and **always a `birthdate`** — since 2026-09-11 (T-50) every path that creates a student requires it, and the provision endpoint refuses a row without one, because the student's Profile derives "of legal age" from it for guardian access and a student may never write it themselves; students made before that date can still lack it, and the roster and Student accounts rows flag those; the login prefix is the school's `login_prefix` for an institution teacher and `teaching_school_id` (the `school_directory` id, e.g. `ucb`) for a solo teacher. `teaching_school_id` / `teaching_school_name` are affiliation only (never billing) and are what groups colleagues: the Account page's **Your school** card (`useSchoolColleagues`) lists every verified, active teacher with the same `teaching_school_id` — no group document, code, request or invite exists any more; a teacher without the field picks their school from the directory there and writes it onto their own profile. A **student** also carries `teacher_ids[]` — the `teacher_id` of every class they are on, **written only by Flask** (`services/roster_sync.py`, on every roster change) and the field the rules read to decide whether a teacher may see the student at all; no client may write it. |
| `schools/{schoolId}` | no — Flask only, the superadmin API | `name`, `login_prefix`, `contact_email`, `school_year_current` (ONE school year as `"2026-2027"` -- since 2026-12-05 chosen by the institution on step 3 of `/register`, carried on its `subscription_requests.school_year`, copied here by `POST /api/superadmin/requests/{id}/approve`, which refuses anything that is not two consecutive years; a school approved before that has none; nothing reads it yet -- the teacher class form is the next branch), `term_dates` (end dates for archiving, and since 2026-11-22 the matching `*_start` defaults a teacher is offered on the class form — written by `PUT /api/admin/school`, validated as dates with start ≤ end; since 2026-12-04 the admin's card asks only for the terms of the school's `academic_calendar` — copied from the registration request at approval; absent on schools made by the superadmin's direct onboarding, which keep all four — a **changed** end date must be today or later and within 2 years, with the semester ends in order, and a blank date clears it: `termDatesError` in `lib/validation.js`, enforced again by the endpoint), `academic_calendar` (`school_year` / `semestral` / `trimestral`; trimestral uses the semester dates until classes can be marked a third term), `curricula` (since 2026-12-10: a list of `deped_k12` / `ched_ge` / `ched_professional` / `general`, any number, chosen by the school admin on the console's Home tab through `PUT /api/admin/school`; read through `allowedCurricula` in `lib/schoolCurriculum.js`: one shows fixed in the teacher's Generate dialog, several give a dropdown of only those, none (absent or empty) blocks generation until the admin chooses. The first release that day stored `{ k12?, college? }`, read as its values), and `subscription_status` — a **mirror of `subscriptions/{schoolId}.status`** written by the superadmin API on approval and every status change. Any member of the school may read their own school document; none may read the subscription. `AuthContext` loads it with the profile as `school`. `ProtectedRoute` sends everyone in a `suspended`/`cancelled` school to `/suspended`, and — since 2026-09-26 (T-82, Option C) — everyone in an `approved_unpaid` school to `/pay-to-activate`, **except its admin** (2026-12-10, owner): the admin opens `/admin` greyed out and locked and pays from its Subscription tab, and a gateway checkout returns to `/admin?tab=subscription` (`lib/schoolStatus.js`'s `schoolSuspended` / `schoolApprovedUnpaid`; both checked in `ProtectedRoute` and `RoleHomeRedirect`, in that order). Superadmins are never gated by either; a school doc without the field never gates. `POST /api/superadmin/requests/{id}/approve` is the only place a school is created: it now confirms identity first and asks for money second (T-82, Option C, 2026-09-26 — reversed same-day from Option B below) — the batch creates `schools/{id}` and `subscriptions/{id}` at `status: 'approved_unpaid'`, **no `trial_ends_at`**, and promotes the requester to that school's admin immediately, exactly as every approval before T-82 did. The admin pays from the Subscription tab of `/admin` (`POST /api/subscription/{schoolId}/checkout`; since 2026-12-10 a gateway checkout returns to `/admin?tab=subscription&checkout_ref=…` — `/pay-to-activate` forwards an admin there with the reference — and every `GET /api/subscription/{id}` reconciles a still-pending payment against PayMongo before answering, T-68's existing self-healing, so the next subscription read — on the Subscription tab itself — picks up a payment PayMongo already confirmed whether or not the browser came back carrying a reference). Paying flips both `schools/{id}.subscription_status` and `.status` to `active` (`subscriptions.py`'s `_mark_paid`) — an Institution gets **no free trial** under Option C; a solo/individual sign-up keeps its 30-day trial exactly as before, that logic is unrelated and untouched (`register.jsx`). **Superseded the same day, kept for history:** Option B (pay at sign-up, shipped as 10 commits, reversed after `/verify` found every real sign-up 403ing) had a school exist **before approval**, at `status: 'pending'`, created by `POST /api/subscription/institution/pending-school` and paid for via `POST /api/subscription/{schoolId}/checkout` with `{ flow: 'institution_signup' }`. Both endpoints and the `pending`/`declined` statuses they produced are backend-only leftovers now — `register.jsx` no longer calls either, so the web client cannot create or pay for a `pending` school any more; a superadmin request declined under the old (pre-T-82) shape still gets `status: 'declined'` via the console's plain client-side `updateDoc`, unrelated to Option B's payment-refund path. |
| `classes/{classId}` | yes | `teacher_id`, `student_ids[]`, `subject`, `subject_code`, `section`, `grade_level`, `academic_year`, `syllabus_id`. A College class also carries `semester` (`1st` / `2nd` / `summer`, required by the form — `SEMESTERS` in `lib/validation.js`); K-12 classes store `null`, and `academicTerm()` in `lib/classForm.js` is the one label ("2026-2027 · 1st Sem") every list and header shows. The roster is the array — there is no join collection. **A client may no longer write `student_ids`, `teacher_id`, or delete a class**: roster changes go through `addToRoster` / `removeFromRoster` (`lib/roster.js` → `POST`/`DELETE /api/classes/{id}/roster`) and `deleteClassSection` (`lib/classes.js` → `DELETE /api/classes/{id}`), which rewrite each student's `teacher_ids` in the same request. A teacher creates a class empty. **Since 2026-11-22 (academic policy A1/C1/C2, rules not yet deployed)** a class carries `start_date` (`YYYY-MM-DD`, required on every new class by the form and the rules) and optional `end_date` (≥ start). A class made before that may stay without one, but once set it cannot be removed. Only the class's teacher sets them; a school admin may no longer create a class or touch either date. The class form offers the school's default start (`schools.term_dates.*_start`) — copied when the teacher saves, never read live. |
| `gradebooks/{classId}` | yes | Doc id **is** the class id. `configured`, `periods[]`, `components[]`, `grading_mode` (default `deped_k12`), `overrides{}`. Since 2026-09-11 (T-45) also `passing_percent` (whole number 1–99, default 75 — the lowest weighted percent that passes in the CHED modes; DepEd K-12 ignores it, DO 8 s. 2015 fixes 75) and `point_scale_direction` (`'ched'` default = 1.0 is highest, `'inverted'` = the reversed scale, 5.0 is highest; 3.0 passes either way). Both are written by `POST /api/grading-setup` beside `grading_mode` (also onto `grading_presets/{uid}`) and read through `gradePolicy()` in `lib/grading.js`, which fills the defaults — **a gradebook without the fields computes exactly as it did before**, and `grading.test.js` proves it. `syncEntries` stamps both onto every entry so the student's screens agree with the record. **Since 2026-10-31 also `grading_structure`** (`'lecture_only'` default, or `'lecture_lab'`) and `lab_weight_percent` (the laboratory's share of the combined period grade, 0 < x < 100; lecture takes the rest; absent or out of range reads as `100/3`), with each entry in `components[]` carrying an optional `track` (`'lecture'` default, or `'lab'`) and `required`. **`track` absent means lecture** — that, not the component's name, is its identity, and it is why an untouched gradebook computes exactly as it did (`gradingLab.test.js`). Weights total 100 **per track**, so a `lecture_lab` gradebook's `components` sum to 200; `POST /api/grading-setup` validates each track on its own and refuses laboratory components under `lecture_only`. All four ride on `gradePolicy()` like the two T-45 fields, so the record, reports, performance, student directory and the student's own screens were lab-aware with no call-site change. |
| `quizzes/{quizId}` | yes (teacher, through `lib/quizAnswerKey.js` for anything touching `questions`) | `class_ids[]` is the assignment. **Carries no answer since Group 7** — see `quiz_keys` below; reading this document alone tells you the questions and the options, never which option is right. A question an AI draft produced (`ai_generated: true`) also carries `objective` — the syllabus learning objective the model said it assesses — and, when that was not one of the objectives the model was given, `off_objective: true`; the quiz editor shows the flag and the teacher clears it (`tagObjectives` in `lib/ai.js`, since 2026-09-12). Hand-written questions carry neither. |
| `quiz_keys/{quizId}` | yes (teacher, only through `lib/quizAnswerKey.js`) | **The answers.** Since 2026-11-01 (Group 7, audit F-06) a quiz document no longer carries them: `splitQuestions` strips `options[].is_correct` and `answer_key` out of `quizzes/{quizId}.questions` and `writeQuizWithKey` writes both documents in **one batch**, so the key can never answer the previous paper. Shape: `{ quiz_id, teacher_id, school_id, class_ids, keys: { [questionId]: { id, qtype, correct_option_ids?, answer_key? } } }`, doc id **is** the quiz id. The rules scope every access off this document's own `teacher_id` (owner or same-school admin) and **`list` is `if false`** — every legitimate access is a direct `get`, so no query shape has to be provable, which is exactly what could not be arranged on `quizzes` (see the row above). **No student clause exists, deliberately**: grading is server-side (`POST /api/quiz_attempts/{id}/submit`, which reads the key through the Admin SDK) and a student reviewing a finished attempt gets the answers from `GET /api/quiz_attempts/{id}/review`, which first applies the release rule in `lib/quizFeedback.js` — ported server-side as `app/services/quiz_feedback.py`, the first time that rule is **enforced** rather than merely rendered. Granting a read here even "only after they submit" would hand over the key for every other item in the pool and every retake still to come. Two things stay in the quiz document on purpose: an essay's `rubric` (guidance, not an answer, and already shown on the feedback page) and, for matching, `questions[].matching: { lefts, rights }` — the terms **unpaired**, `rights` sorted rather than in pair order, because the player has to draw the rows and the choices. Legacy quizzes keep their keys inline until `scripts/migrate_quiz_answer_keys.py` is authorised to run; `hasInlineKeys` picks the storage, and the server's `questions_for_grading` does the same in the same order, so both sides of the migration grade identically. 15 rules cases in `lib/firestoreRules.test.js`, each proven to go red against a deliberately widened copy. |
| `quiz_attempts/{attemptId}` | yes (student) | See the lifecycle rule below. |
| `banked_questions/{id}` | yes | The question bank. Folder filtering is **client-side** on purpose — server-side would need a composite index per filter shape for a few hundred documents. |
| `remediations/{id}` | yes | AI-drafted recovery plans, teacher-approved. Since 2026-12-06 (same unmerged branch) a new `kind: 'plan'` document carries `curriculum_refs[]`: a snapshot of its topic's **confirmed** curriculum matches at creation, so a later syllabus edit does not rewrite what the plan was aimed at; it is sent to scaffold generation and is not copied onto student assignments. |
| `syllabi/{syllabusId}` | yes | Top-level. See the split below — this is not the only place a syllabus lives. Since 2026-12-06 (branch `feat/syllabus-curriculum-mapping`, not merged) each `modules[].topics[]` may carry `curriculum_refs[]`: the teacher's Confirm/Reject decisions on curriculum candidates from `POST /api/syllabus/validate` (`{ objective, decision, reference_id, version, document_id, document_title, issuing_authority, original_text, similarity, model_id, corpus_id, decided_at }`). Nothing is stored until the teacher clicks; a row whose `objective` is no longer on the topic is dropped at save (`lib/syllabusSave.js`) and never returned by `curriculumFor` (`lib/topicCurriculum.js`), the one lookup every consumer uses. `similarity` is a raw, uncalibrated score kept as evidence only. Absent on every older document, which reads as no decisions. No rules change: the owning teacher already writes the whole document. Since 2026-12-06 (same branch) each topic may also carry `related_topic_ids[]`: other topics of the SAME syllabus the teacher linked by confirming a suggestion from the syllabus-internal mapping (`internal` in the validate response; objective placement or related topics). Stored on both topics, nothing is moved, nothing is stored for a dismissed or unconfirmed suggestion; ids of deleted topics are dropped at save (`lib/topicRelations.js`). Only these confirmed links reach scaffold generation, as prerequisite context. |
| `announcements/{id}` | yes | |
| `notifications/{id}` | **no — Flask only** (the recipient may flip `read`) | Since FINDING-12 the rules refuse every client create (`allow create: if false`); the browser writes the contest, score, task and announcement screens used to make were refused and swallowed, so none reached a student until 2026-12-05. Each is now a Flask call that checks the caller teaches the class and words the notice itself: `lib/contestNotifications.js` → `POST /api/contests/{grade\|attendance}/{id}/notify`; `lib/classNotifications.js` → `POST /api/notify/scores/{classId}` (`{ student_ids, period_id }`, roster students only, every save), `/api/notify/task/{taskId}` (roster, once per published task) and `/api/notify/announcement/{id}` (roster, once). Shape: `user_id`, `class_id`, `created_by`, `type`, `message`, `link`, `read`, `created_at`. `notifyStudents` in `lib/notifications.js` is no longer called; `classNotifications.test.js` fails if anything calls it or writes a notification directly. |
| `guardian_links/{linkId}`, `guardian_codes/{code}` | yes | Parent pairing. Codes are single-use and rotated. Revoking deletes the link and adds the guardian's uid to the code's `revoked_guardian_uids`, which the link create rule refuses; since 2026-12-09 it also writes `revoked_guardians.{uid}` (`name`, `email`, `relationship_type`, `revoked_at`, display only) so the student's Profile can list **Removed Guardians**. **Allow to Reconnect** (`allowGuardianReconnect`) removes both; the guardian then redeems the current code and, for an adult student, waits for approval again. Both fields are carried forward on rotation, and the rules let only the code's student, their teacher or a same-school admin write them. Staff cannot list a student's code (a minor's code auto-approves whoever redeems it), so the teacher class page's **Removed Guardians** and a staff revoke after a rotation go through Flask: `GET`/`POST /api/students/{uid}/removed-guardians` and `DELETE …/removed-guardians/{guardianUid}` (`app/api/guardian_blocks.py`), which never return the code. Blocks recorded before 2026-12-09 carry no name until `scripts/backfill_revoked_guardian_names.py --apply` fills it from the guardian's profile. A pending link (`status !== 'approved'`) also shows in the student's bell as "wants to connect", read from the link, not a `notifications` document. |
| `consent_records/{uid}` | yes | RA 10173 parental consent. |
| `grade_contests/{id}`, `attendance_contests/{id}` | yes | Student disputes. |
| `grading_presets/{uid}` | yes | A teacher's saved grading setup. |
| `subscription_requests/{id}` | yes (create only, signed with own `uid`) | The "Institution" path on `/register`. The person creates a normal teacher account (`school_request_pending: true`) and leaves a request for the ActivKlass team — their details plus the seats they chose (`teacher_seats` 20–500, `students_per_teacher` 30–300, `student_seats` = the product, `academic_calendar` school_year/semestral/trimestral, `school_year` the year the school registers for as `"2026-2027"` (2026-12-05; optional in the rules so an older request or a cached page still writes, but `firestore.rules` refuses a span that is not exactly one year, e.g. 2026-2031); the page shows a per-school-year figure from `lib/pricing.js` — since 2026-09-26 (T-82) a charge, not an estimate). The rules pin the shape and only the superadmin tier can read it. Since T-82, `/register` also calls `POST /api/subscription/institution/pending-school` right after writing the request, which stamps `school_id` back onto this document (Flask, not the client — the rules do not let a client add fields outside the pinned create shape, and this is an update). The superadmin console's **School requests** tab lists pending ones, now showing a **Paid** badge and locking the seat inputs in the Approve dialog when `school_id` resolves to a school with `payment_status: 'paid'` (`fetchPendingRequests` in `queues.js` attaches `school_payment_status` per row — an extra `getDoc` per request with a `school_id`, superadmins only, small queue). Decline is a client update (`status: 'declined'`, `decision_note`) **only when nothing was paid**; a paid request's Decline instead calls `POST /api/superadmin/requests/{id}/decline` (Flask — `declineRequest` in `lib/superadmin.js`), which refunds through PayMongo before writing anything. Approve goes through Flask (`POST /api/superadmin/requests/{id}/approve`), which creates the school and subscription and promotes the requester to admin in one batch (or **confirms** an existing pending, possibly-paid one — see the `schools` row above) **and emails the welcome notice itself** (2026-09-18, T-69's Gmail sender reused; since T-82 the notice says the year is already paid for, not "your first 30 days are free", when it was), stamping `notice_sent_at` / `notice_to` on success or `notice_error` on failure — best-effort, so a mail outage never undoes the approval that already landed. The console's copy-to-clipboard dialog (`lib/approvalMessage.js`) is now the fallback: it shows whether the automatic send landed and lets a superadmin resend by hand when it didn't. A **Resend welcome email** button (same day) instead calls `POST /api/superadmin/requests/{id}/resend-notice`, which re-sends without touching `status` — it reads the school/subscription/admin the approval already wrote, since Approve itself refuses to run twice on the same request. A Super Admin purge that stopped partway (T-256) leaves the request carrying `purge_state: 'incomplete'` and `purge_step`; the queue shows **Purge incomplete** and **Retry purge…**, and the request is deleted only when the purge completes (the backend's `purge_operations` record, server-only). **Since 2026-12-06** the request may also carry `payment_option` (`'full'` or `'half'`), chosen in the registration popup before "Confirm Registration"; a request without it reads as Full Payment. The rules allow that one field on create, so **the rules must be deployed before this web change goes live**, or every school sign-up is refused. Nothing is paid at registration: the admin pays on the Subscription tab of `/admin` after approval (since 2026-12-10; it was `/pay-to-activate`) and may first change the seats or the option (`POST /api/subscription/{schoolId}/initial-setup`). Every Pay button records the payment in the app (`provider: 'no_gateway'`) and shows a "Payment Confirmed" popup. Backend `docs/08-subscriptions-and-groups.md` §6c. |
| `student_performance/{classId_studentId}`, `attendance_summaries/{classId_studentId}` | yes | Composite ids built by helper functions — never hand-assemble them. Since 2026-11-22 `student_performance` also carries `evidence` (meeting coverage, attendance marks vs held sessions, graded quizzes, due-work breakdown) — disclosure only, never an eligibility rule. |
| `class_tasks/{taskId}` | yes (teacher: create, update, delete via `lib/classTasks.js`) | Since 2026-09-13. An activity, assignment or paper exam a teacher publishes under a syllabus sub-module for **one** class, with an open time and a deadline: `class_id` (the field every rule reads), `teacher_id` (must equal the caller on create), `syllabus_id` / `module_id` / `topic_id` (nullable; the sub-module it hangs off), `kind` (`activity` / `assignment` / `exam` / `other`), `title` (≤ 120), `instructions_markdown`, `attachments[]` (`{ title, resource_type: 'file' \| 'link', url }`, the same shape as a syllabus material; files go to Storage under `task_files/{classId}/{taskId}/`), `opens_at` / `due_at` (nullable, the zone-less `YYYY-MM-DDTHH:mm` strings quizzes use — `parseWindowDate` in `lib/deliverables.js` reads both the same way `canStart` does), `points`, `component_id` / `grading_period_id` (nullable, since 2026-09-13 — the grade component and period the task counts toward; the dialog pre-fills them from the kind and the component's name through `suggestMapping` in `lib/recordMapping.js`; with both set **and** `points` > 0, publishing writes the record column `gradebooks/{classId}/assessments/task-{taskId}` (`source_task_id`, merged, never `scores`) through `syncTaskToRecord` in `lib/classTasks.js`, and every later save keeps it in step — scores are still typed on the record page; deleting the task leaves the column), `accepts_submissions` (boolean, since 2026-09-13 — the submission bin; `true` lets an enrolled student hand work in through the app, absent or `false` means nothing is submitted, which is what every task was; the `task_submissions` rule reads it), `status` (`draft` / `published`), `created_at` / `updated_at`. Quizzes are **not** copied here; `fromQuiz` / `fromTask` in `lib/deliverables.js` normalise both into the one shape the screens render. Nothing is submitted through the app, so a task past `due_at` is overdue, never closed. The teacher reads their own with `where('class_id', '==', classId)` (`useClassTasks`); the student's read is the two-field shape in rule 4 below (`useStudentDeliverables`). Publishing writes one `notifications` doc per student (`type: 'task_published'`, link to the class's Modules tab at the sub-module), best-effort. |
| `task_submissions/{taskId_studentId}` | yes (student: create and re-submit their own via `submitWork` in `lib/taskSubmissions.js`) | Since 2026-09-13 (the submission bin, `docs/plans/modules-content-and-deliverables.md` §9). A student's hand-in for one `class_tasks` document whose `accepts_submissions` is `true`. **The id is the pair, built only by `submissionId()`** — never hand-assembled — so a re-submit is a `setDoc` at the same id, which the rule judges as an update that may not change `task_id`, `class_id` or `student_id`. Fields: `task_id`, `class_id` (copied from the task — the field the teacher's rule reads), `student_id` (must equal the caller), `attachment` (one `{ title, resource_type: 'file' \| 'link', url }` — the material shape; a file goes to Storage at `task_files/{classId}/{taskId}/submissions/{studentId}/{fileName}`, `submissionFilePath()`, which only that student may write), `note` (≤ 500, `submissionNoteError` in `lib/validation.js`), `submitted_at` (server timestamp, re-stamped on every re-submit), `resubmitted_count`. **Late is derived, never stored** (`isLate`: `submitted_at` after the task's `due_at`, strict). **Nothing is graded here** — points stay in the class record. The teacher reads one task's bin with `useTaskSubmissions(classId, taskId)`; the student's own rows ride into `useStudentDeliverables`, which passes each task's one into `fromTask` so the deliverable reads `done` and its chip says "Submitted · Fri 19 Sep, 3:12 PM (· late)". Teachers never write a submission. |

## Subcollections

```
classes/{classId}/attendance/{YYYY-MM-DD}   one document per day
                                            since 2026-11-22 also session_status
                                            ('held' default | 'cancelled' | 'rescheduled'),
                                            rescheduled_to / rescheduled_from, cancel_reason,
                                            status_changed_by -- see lib/attendanceSessions.js.
                                            A cancelled or moved-away day holds no marks (rules);
                                            a move writes both days, which name each other.
                                            SINCE 2026-11-22 (policy A6/C3/C5, rules not yet
                                            deployed): written ONLY by the class's teacher, only
                                            through writeAttendanceDays (lib/attendanceAudit.js):
                                            one transaction per change with an attendance_audit
                                            event; the day carries last_audit_id; no client deletes.
classes/{classId}/attendance_audit/{id}     immutable events: date, kind (record | correction |
                                            cancel | restore | reschedule_out | reschedule_in),
                                            before/after records + status, student_ids, actor_uid,
                                            at (server time), reason?, related_date?. Rules check
                                            every field against the write. Read: class teacher and
                                            same-school admin. No update/delete for anyone.
classes/{classId}/quiz_excusals/{quizId_studentId}
                                            official quiz excusal (A4/C6): excused true/false,
                                            last_event_id, updated_by/at. Never deleted; nothing
                                            else changes. Teacher writes/reads; a student reads
                                            their own; an admin has no access.
classes/{classId}/quiz_excusal_events/{id}  grant/revoke events, immutable, teacher-only read.
classes/{classId}/syllabus/current          the per-class syllabus
gradebooks/{classId}/assessments/{id}       the columns a teacher grades
gradebooks/{classId}/entries/{studentId}    DERIVED — see below
```

---

## The four rules that break things silently

### 1. `entries` is derived, and it is the only grade a student may read
`gradebooks/{classId}/entries/{studentId}` is computed from `assessments`, not authored.
The rules let a student read their own entry and nothing else in the gradebook. So
**anything that changes a score must call `syncEntries` afterwards** (`lib/gradebook.js`)
— posting a quiz's scores, applying a remediation recovery, editing the record page. Skip
it and the teacher sees the new grade while the student keeps reading the old one, with no
error anywhere.

Since 2026-10-31 each `periods[]` entry also carries `tracks` — `{ lecture, lab,
lecture_weight_percent, lab_weight_percent }` on a Lecture-with-Laboratory class, `null`
on every other, absent on an entry written before this. **Stamped by `syncEntries`, never
recomputed by a reader.** The mobile parent and student apps read this document and
nothing else of the gradebook, so a breakdown they worked out themselves would be a second
implementation that can disagree with the teacher's record — the exact failure
`activklass-mobile/src/lib/parentRecords.ts` was written to end.

### 2. An attempt is created at Start, not at submit
`quiz_attempts` documents begin life as `status: 'in_progress'` with a server
`started_at`, and are updated on submit with `submitted_at`, `total_score`,
`per_question[]` and `attempt_number`. **Anything that counts attempts must count
*finished* ones** — use `finishedAttempts()` — or a student mid-sitting is locked out of
the attempt they are currently taking. The rules were widened to match, narrowly: a
student may update their own attempt only while it is still `in_progress`.

Score field: **`total_score`**, not `score`. Mobile once wrote `score`, and every teacher
view silently dropped those attempts from mastery calculations.

**T-236: the third tab switch locks the attempt (`status: 'locked'`), server-side only.**
The player reports each away period to `POST /api/quiz_attempts/{id}/violation`; the
teacher reopens through `POST /api/quiz_attempts/{id}/unlock` (`unlockAttempt` in
`hooks/useAttemptSession.js`). No client writes the lock fields or moves an attempt into
or out of `locked` — not even the class teacher, because the unlock endpoint is where the
responsible-teacher check, the paused-clock restore and the audit entry happen. A
student writes `expires_at_ms` once, never later than `started_at` + the time limit.
`canStart` lets an open attempt resume past the quiz's close only while its server-written
`resume_until_ms` lasts — the unlock no longer sets `student_access: 'open'`. Field list:
`../activklass-backend/docs/02-database-schema.md`, `quiz_attempts`.

### 3. Syllabi live in two places
Saving from the syllabus page writes `syllabi/{id}` **and** the class resolves through
`classes/{classId}.syllabus_id`; the seed script instead writes
`classes/{classId}/syllabus/current`. Both paths exist in the client. When you change how
a syllabus is resolved, check both, and check `classes.syllabus_id` — that is the field a
student actually reads a syllabus through. Since 2026-09-12 the two readers that matter
for scaffolding agree: `loadSyllabus` (`lib/studentData.js`, every student-side read) and
the teacher's Scaffold Topics page both take `syllabus_id` first and fall back to the
per-class document. Before that each read only one of the two, so a remediation's
`topic_id` could come from a document the student never opened, and on the other kind of
class the teacher was told there was no syllabus at all. The rules let an enrolled
student read either document.

### 4. A teacher reads only the students they handle — and the rules prove it from the query
Since 2026-08-31 `isTeacher()` no longer opens student data. A teacher may read a
student's profile, attempts, risk snapshot, remediations, grade entries, guardian
links and consent only for a student on a class they own, and the rules decide that
in two ways: `users.teacher_ids` (server-written, see the `users` row) for anything
keyed by the student, and `classes/{class_id}.teacher_id` for anything keyed by the
class. **A list query must carry the fact the rule needs**: every teacher-side read of
`quiz_attempts`, `student_performance` and `remediations` now includes
`where('class_id', '==', classId)` (a `quiz_id`-only query is refused even for the
owner — the engine cannot prove it), and the `(quiz_id, class_id)` /
`(plan_id, class_id)` composite indexes live in the backend's
`firestore.indexes.json`. `fetchUsersByIds` needs nothing extra: a `documentId() in`
query is judged per document. Looking up a student to enrol — someone the teacher
does not yet handle — goes through `GET /api/students/lookup` (exact number, LRN or
email; roster fields only; **since 2026-12-05 only students of the caller's own school** -- an institution teacher's school, or no school for a solo teacher -- and `POST /api/classes/{id}/roster` re-checks it, rejecting a student at another school). Verified in `lib/firestoreRules.test.js` under
`npm run test:rules`.

**`class_tasks` reads the same way, from the class side** (2026-09-13). The rule
proves a student's read from `classes/{class_id}.student_ids` and
`status == 'published'`, so the student's list query must carry **both** fields:
`where('class_id', 'in', chunk)` (chunked at `IN_CHUNK`) **and**
`where('status', '==', 'published')` — drop the status filter and the whole query is
refused, enrolled or not, because the engine cannot rule out a draft. The teacher's
`where('class_id', '==', classId)` is proved through `classes.teacher_id`; a foreign
teacher is refused every read and write. The `(class_id, status)` composite index is in
the backend's `firestore.indexes.json`. Both shapes and both refusals are in
`lib/firestoreRules.test.js`.

**`task_submissions` too** (2026-09-13). The teacher's read of one task's bin must carry
**both** `where('class_id', '==', classId)` and `where('task_id', '==', taskId)` — the rule
proves the teacher through `classes/{class_id}.teacher_id`, so a `task_id`-only query is
refused even for the owner (composite index `(class_id, task_id)`, backend
`firestore.indexes.json`). The student reads their own with `where('student_id', '==', uid)`
and nothing else. A student's create is judged from the row's own three ids plus one
`get()` on the task (published, `accepts_submissions`, same `class_id`) and one on the class
(`student_ids`); a foreign teacher is refused every read and the delete. Eight cases in
`lib/firestoreRules.test.js`, and removing the `accepts_submissions` condition from the rule
turns one red.

---

## Query conventions

- **Shared reads live in `src/hooks/`, never inline in a route.** `useTeacherClasses()`
  replaced the same query written by hand in eight pages.
- **TanStack Query keys are prefix-invalidated.** Class data is under `['fs-classes']`;
  existing `invalidateQueries` calls depend on that prefix. `['class-risk', classId, ids]`
  and `['fs-student-directory', teacherId]` (the cross-class Students page,
  `useTeacherStudents`) are the other shared keys — the latter is deliberately its own
  prefix, not `['fs-classes']`, since it reads far more per class (roster, gradebook,
  assessments, the `student_performance` risk snapshot) than the class list does.
  `['fs-class-tasks', classId]` (`useClassTasks`), `['fs-student-deliverables', uid]`
  (`useStudentDeliverables`) and `['fs-task-submissions', classId, taskId]`
  (`useTaskSubmissions`, `taskSubmissionsKey`) are their own prefixes too; a screen that
  saves a task invalidates `classTasksKey(classId)` itself, and one that submits work
  invalidates `taskSubmissionsKey` and `studentDeliverablesKey`.
- **No query uses `orderBy`.** All sorting is client-side. Fine at pilot scale; the
  composite indexes exist in the backend repo for when reads move server-side.
- **`in` queries chunk at 10 ids (`IN_CHUNK` in `lib/roster.js`), not Firestore's 30.**
  The rules engine judges a `documentId() in` query per document and the `users` rule
  spends lookups on each one: at 19 ids a teacher's roster read is refused outright
  (`permission-denied` on the whole query), at 18 it passes — measured live on
  2026-09-11 (T-57, a 21-student class blanked the Students page). `fetchUsersByIds` and
  the risk-snapshot read beside it chunk at 10 and also strip blank entries — one bad id
  in `student_ids` makes a `documentId()` query throw and takes the whole page down, and
  most callers do not catch.

## What is *not* in Firestore
These go through Flask (`lib/api.js`) because they need the Admin SDK or a model:
account provisioning, admin user management, AI generation, risk prediction,
subscriptions, teacher groups, institution invites. The Flask AI service uses the Admin
SDK and **bypasses the security rules entirely** — a rule is not a check on that path.

# Roadmap — ActivKlass web

Phase-level status for **this repo**. `[x]` done · `[~]` partial or deferred ·
`[ ]` not started. Each `[x]` carries the date and **how it was verified**.

This is the altitude view: what phase we are in and what the next milestone needs.
It deliberately does not track individual defects — those are logged elsewhere by the
panes, in their own words, and are not restated here.

**Current phase: Phase 7 — defense-demo readiness.**
**Definition of done for v1: the capstone defense demo runs end to end without a
recovery, on one machine, with Flask and Vite both up.** Not production hardening —
but the app **is** deployed (frontend on Vercel, API on Cloud Run — see README's
live links); that release is for the defense, not a substitute for the local-machine demo.

---

## Phase 0 — Foundations `[x]` 2026-06
React 19 + Vite SPA, Tailwind v4, Firebase Auth, role-gated routing.
*Verified:* every route in `src/App.jsx` resolves behind `ProtectedRoute`; the four
roles land on their own home via `RoleHomeRedirect`.

## Phase 1 — Teacher core records `[x]` 2026-06 → 07
Classes, roster, gradebook, assessments, attendance, and DepEd/CHED grade computation.
*Verified:* `grading.test.js` covers `computeFinalGrade` and `finalAcrossPeriods`;
the class screens under `routes/teacher/classes/$classId/**` are driven in walkthroughs.

## Phase 2 — AI layer `[x]` 2026-07 → 08
Quiz generation, syllabus generation, module generation, and Random-Forest risk
prediction — all through Flask, all with a manual path beside them.
*Verified:* `aiDrafts.test.js` and `ai.risk.test.js` cover the draft validator, the MELC
code checker and the risk shaping; `lib/ai.js` is the only file that calls those endpoints.

## Phase 3 — Student portal `[x]` 2026-08
Student dashboard, class detail, quiz player, quiz feedback, remediation.
*Verified:* `quizGrading.test.js`, `quizPool.test.js`, `quizFeedback.test.js` and
`quizAttempts.test.js`; the attempt lifecycle is covered end to end in `quizToRecord.test.js`.

## Phase 4 — Firestore becomes the system of record `[x]` 2026-08
The quiz domain, syllabi and announcements moved off SQL; the client reads Firestore
directly and `firestore.rules` became the authorization layer.
*Verified:* no SQL path remains in `src/`; `npm run test:rules` exercises the deployed
rules file against the emulator, including a deliberately weakened copy that proves the
suite would fail if the rules stopped enforcing.

## Phase 5 — Institutional layer `[x]` 2026-08
Admin console, superadmin console, subscriptions, teacher groups, institution invites.
*Verified:* `superadminAnalytics.test.js` and `AnalyticsBand.test.jsx`; the superadmin
gate is a Firebase custom claim, not a role string, and is re-checked server-side.

## Phase 6 — Automated checks `[x]` 2026-08
A real test suite where there was none, plus cross-repo parity with the mobile ports.
*Verified 2026-08-25:* `npm run test` → **446 tests in 18 files, all passing, 1.15s**.
`npm run build` → clean, 645ms. `portParity.test.js` holds the three shared modules in
step with `activklass-mobile`.

## Phase 7 — Defense-demo readiness `[~]` **← current**
Driving the whole product in a browser as a tester would, and fixing what that surfaces.
The 2026-08-24 pilot walkthrough was the first full pass and its feedback was addressed
on 2026-08-25 — validation now has one home in `lib/validation.js`, and the irreversible
deletes ask you to type `DELETE`.

Also closed 2026-08-25: **an account can no longer be worked on the password staff issued.**
`components/ProtectedRoute` sends anyone whose profile still carries `is_temp_password` to
`/change-password` ahead of every other route — not from the login redirect, which a
bookmark, a refresh or a deep link all skip. The superadmin onboarding endpoint, the one
account-creation path of six that never set the flag, now sets it **(cross-repo)**.
*Verified:* driven in a browser on a provisioned account — login, deep-link bypass attempt,
change, release, revisit — with the cleared flag and `password_changed_at` confirmed in
Firestore; `smoke_superadmin.py` asserts the flag on both branches of `POST /subscribers`
and fails without the fix.

Still open at this altitude:
- `[~]` **Client and server disagree on validation.** The client now rejects what the
  Flask provision endpoint and the rules still accept **(cross-repo)**.
- `[~]` **The CSV bulk-upload path was not re-audited** against the new password and name
  rules.
- `[ ]` **Student-facing forms** (contest evidence, profile) have not had a validation pass.
- `[~]` **Self-service registration and subscriptions** (2026-08-29): the six-step
  `/register` walk, seat sizing with a mock-up estimate, and the developer-reviewed ID
  check are built and pass build + tests. Open: the backend rules deploy **(cross-repo)**,
  trial expiry is recorded but not enforced, the payment gateway is undecided, and the
  browser walkthrough is owed. Details in `BACKLOG.md` (registration pane, 2026-08-29).
- `[~]` **Solo subscriber dashboard** (2026-08-30): a teacher on their own plan sees a
  Subscribed / Free trial chip beside their name and a status box on the dashboard
  (`describeSubscription` in `lib/subscription.js`, `useMySubscription`), the Students page
  gains a **Student accounts** tab — add one student, download the template, create
  accounts from a file, reset, deactivate — and a trial greys out the quiz bank and teacher
  groups with an "Available on a paid plan" hint. *Verified:* `subscription.test.js` (9),
  `npm run test` 498 passing, `npm run build` clean. **Browser walkthrough owed**; trial
  expiry still unenforced; the provision endpoint's prefix issue is **(cross-repo)**.
  Later the same day the **code-based teacher group was replaced by the school itself**:
  the Account page's **Your school** card lists every verified teacher who registered with
  the same `teaching_school_id` (`hooks/useSchoolColleagues`, `teacher/SchoolColleagues.jsx`)
  — nothing to create, share, request or approve; `lib/teacherGroups.js` is gone and the
  Flask group endpoints are unused **(cross-repo, left in place)**. *Verified:*
  `SchoolColleagues.test.jsx` (5), `npm run test` 528/528, `npm run build` clean; the
  browser walk is owed with the rest of the solo screens.
- `[~]` **Schools join by request** (2026-08-30, "Tier 2"): the superadmin console gets a
  **School requests** queue over `subscription_requests`; **Approve** creates the school
  and its trial subscription on the seats the school chose and promotes the requester to
  its admin in one Flask batch (`POST /api/superadmin/requests/{id}/approve`,
  **cross-repo**); the approval notice was a copy-ready message, sent by hand until
  2026-09-18 (below) — the queue's copy dialog is now the fallback, not the only path; a
  **suspended or cancelled school is suspended for everyone in it** (status mirrored onto
  `schools/{id}`, gated in `ProtectedRoute`, `/suspended` screen); the welcome page links a
  school to `/register?type=institution`. *Verified:* `npm run test` 523/523,
  `npm run build` clean, `tests/smoke_superadmin.py` covers the endpoint and the mirror.
  **Open:** the browser walk of the five-step demo (request → approve → notice → admin
  signs in → suspend/reactivate); seat prices still unconfirmed; trial expiry and seat
  limits still unenforced. Plan: the "Tier 2 Build Plan" artifact; decisions in
  `OPEN-QUESTIONS.md`.
- `[x]` **A college teacher sets the pass mark and which way the point scale runs, and
  can try a setup before saving it** (2026-09-11, T-45 Tiers 1 + 2 of maykel's CIT-U CMRS
  write-up; Tiers 3 and 4 are `OPEN-QUESTIONS.md` §9). Grade Config takes a passing score
  (1–99, default 75) and, on the point scale, 1.0-is-highest or 5.0-is-highest, with the
  generated ranges table; the record, performance, reports, students pages and the
  student's own screens all read the same `gradePolicy`; a Preview card simulates sample
  scores through the record's own function. `POST /api/grading-setup` forwards the two
  fields **(cross-repo, backend `76b5c69`)**. *Verified:* `grading.test.js` proves a
  gradebook without the fields computes exactly as before (five score sets × three modes);
  `gradeDisplay.test.js`, `validation.test.js`, `PreviewPanel.test.jsx`; `npm run test`
  800/800, build clean; `smoke_grading.py` asserts the fields land on the preset and the
  gradebook. Browser, as the seeded teacher on BSIT-C: both directions saved and read
  back, scores 90/55/62 read 4.50/1/3.25 inverted and 1.50/5/2.75 standard with the pass
  count flipping between "≥ 3.00" and "≤ 3.00"; the preview recomputed live. **Owed:** the
  click-through as one of BSIT-C's students (needs a student sign-in).
- `[x]` **Recovering a mark now recovers it to the class's own pass mark** (2026-09-12).
  Recover Marks on the Scaffold Topics page lifted a failing score to a hard-coded 75 in
  every class, so a college class with a different pass mark either recovered students to a
  mark that still failed, or past the mark that passes. `recoveryCap()` in
  `lib/remediationRecovery.js` reads the gradebook's `passing_percent` through the same
  `gradePolicy()` the record uses (DepEd K-12 stays at 75, as the record does), the
  Firestore half fills it in when no ceiling is given, and the dialog's Ceiling field
  starts at the class's pass mark and says so; a typed ceiling still overrides it.
  *Verified:* `remediationRecovery.test.js` (+4: CHED 80 and 60, DepEd pinned at 75,
  pre-T-45 gradebook falls back to 75), `npm run test` 886/886, `npm run build` clean.
  Browser, as the seeded teacher on BSIT-C (pass mark 60, point scale) against a
  temporary published plan and practice quiz that were deleted after: the dialog opened at
  60 with "60% is this class's pass mark from Grade Config", the preview read
  55/100 → 60/100 at practice 100% (it would have read 75 before), typing 80 moved the
  preview to 80 and the hint to "This class's pass mark is 60%". Apply was not pressed,
  so the T-45 walkthrough record is unchanged. **Owed:** the same dialog opened on a
  DepEd class in the browser (SCI9 Newton's plan was being reseeded by another pane at
  the time).
- `[x]` **A generated quiz stays inside what the module taught** (2026-09-12). The owner's
  concern: the AI could test something the syllabus never covered, and a student who studied
  the module would be right to be frustrated. Before this, neither the Quizzes page nor the
  remediation practice quiz sent the topic's learning objectives at all — the model had a
  title to go on and nothing else, and nothing told it to stop there. Now: both call sites
  send the objectives; the backend prompt fences generation to them, read narrowly, and asks
  each question to name the objective it assesses, word for word (`SCOPE_WITH_OBJECTIVES`
  in `services/ai/quiz_gen.py`, `objective` required on every drafted question,
  **cross-repo**); `tagObjectives()` in `lib/ai.js` flags a question whose objective is not
  one the model was given and `draftToQuestions` carries `objective` / `off_objective` onto
  the saved question; the quiz editor shows **Not tied to a listed objective — check this
  was taught** on a flagged AI question, with an **It was taught** button that clears it (a
  saveable change), and "Assesses: …" under every other; and the Generate dialog warns
  before generating when the picked topic has no objectives written, since that is the case
  with nothing to fence against. Nothing is dropped — the teacher decides, as before.
  *Verified:* `ai.objectives.test.js` (9), `npm run test` 899/899, `npm run build` clean;
  backend `tests/test_quiz_prompt.py` (10 checks). Browser, as the seeded teacher: a live
  10-question generation on BSIT-C's Sub-module 1.1 (four objectives) came back with every
  question naming one of the four, shown as "Assesses: …" in the editor and stored on the
  quiz document; a flag forced onto Q1 through the Admin SDK rendered the amber notice and
  **It was taught** cleared it and marked the draft unsaved; with the topic's objectives
  temporarily blanked, the dialog showed the no-objectives warning the moment the topic was
  picked. The walkthrough quiz, its banked questions and the blanked objectives were all
  restored or deleted afterwards. **Not covered:** a question the model genuinely drifted on
  — the fence held on the one live run, so the flag path was proven with a forced value.
- `[x]` **A teacher sees only the students they handle** (2026-08-31). The rules used to
  let *any* teacher read *any* student's profile, attempts, risk, remediations, grades,
  guardian links and consent — the screens were scoped, the database was not. Now
  `users.teacher_ids` (server-written from the rosters, `services/roster_sync.py`) and
  `classes.teacher_id` gate every one of those; a client can no longer write a roster,
  change an owner, delete a class, or touch `teacher_ids` — those five paths go through
  `POST`/`DELETE /api/classes/{id}/roster`, `DELETE /api/classes/{id}` and the provision
  endpoint **(cross-repo)**. *Verified:* `npm run test:rules` 46/46 against the real rules
  engine, including a foreign teacher denied on every collection and every forgery
  refused; `tests/test_roster_sync.py` (5) and `smoke_classes.py` assert `teacher_ids`
  lands on provision; the live project was backfilled (17 students), then the rules and
  indexes were **deployed 2026-08-31** (the owner ran it; the predeploy gate re-ran the
  46 rules tests first) and proven live through the Firestore REST API as Maria and as a
  second seeded teacher: 16/16 — own students readable, the other teacher's refused in
  both directions, every forgery (teacher_ids, student_ids, class delete, editing a
  foreign student) 403, an ordinary own-class edit still 200.
- `[x]` **Syllabus file upload, for real** (decided 2026-09-04, done 2026-09-12). The
  Firebase project is on Blaze, the default bucket `activklass1.firebasestorage.app`
  exists, and `firebase deploy --only storage` from the backend repo released
  `storage.rules` **(cross-repo)**. *Verified 2026-09-12:* in the browser as the seeded
  teacher, Upload File on the BSIT-C syllabus's sub-module took a test PDF with no error
  and Save Syllabus kept it; the Admin SDK then listed the object under
  `learning_materials/{syllabusId}/` (402 bytes, `application/pdf`) and the saved
  `syllabi/{id}` document carries its `firebasestorage.googleapis.com` download URL.
  The Blaze upgrade wizard's budget step showed an error but saved anyway: `activklass1`
  carries a $10/month Firebase budget (owner confirmed in the Cloud console,
  2026-09-12). The upload runs on the Firebase project,
  which is billed to the AI Gmail's billing account (the Firebase Gmail's own payment
  profile was closed by Google five times).
- `[~]` **A scaffold points back to the module it came from** (2026-09-12). Each review
  guide on the student's Scaffolded Learning page now carries a **Where this fits in your
  modules** card — Module *n* · title › Sub-module *n* · title, in the numbering the class
  page's Modules tab uses — and a **Read more in Modules** link that opens that tab with the
  sub-module scrolled into view and highlighted (`?tab=topics&topic=`); the Modules tab in
  turn marks a scaffolded sub-module with a **Review guide →** chip back to the guide. (A
  syllabus has modules and sub-modules; there is no separate lecture level — the sub-module
  is the unit a scaffold and its materials hang off.) Two things had to be true first, and
  were not: the teacher's Scaffold Topics page read only the seed's
  `classes/{id}/syllabus/current` and the student's pages only `syllabi/{syllabus_id}`, so on
  any class whose syllabus came from the syllabus page (BSIT-C) the teacher was told to
  "build a syllabus first", and on any seeded class (SCI9 Newton) the student's card could
  never find its module. Both readers now resolve `syllabus_id` first and fall back to the
  per-class document. A `file` material also opens now that Storage is live, instead of
  saying downloads are off. *Verified:* `scaffolding.test.js` (8) and `remediation.test.jsx`
  (4, the card and the class page rendered against a mocked read), `npm run test` 890/890,
  `npm run build` clean; browser, as the seeded teacher: BSIT-C's Scaffold Topics moved from
  "build a syllabus first" to "generate quizzes from syllabus topics", and SCI9 Newton's
  still lists its two tracked topics and published plan. **Owed:** the student click-through
  (open a review guide → Read more in Modules → the highlighted sub-module → Review guide
  chip) as Hana Lorenzo, who holds the seeded Atomic Structure guide — needs a student
  sign-in in the browser.
- `[x]` **Generating a syllabus asks for what the model actually needs** (2026-09-12).
  The curriculum was decided by a regex on the subject code's shape and never shown:
  `MATH10` aligned to DepEd, `Math 10` with a space fell to "general" and lost every MELC
  code, and the dialog said "aligns to DepEd MELCs" either way. Nothing asked which quarter
  a K-12 syllabus was for, so a 10-week request compressed Quarters 1–3 into it; nothing
  carried an SHS strand or a college program. Now the Generate dialog has a **Curriculum**
  select (DepEd K-12 / CHED GE / CHED Professional / No official standard, each with a
  one-line hint — the last one amber, "codes are left blank"), defaulted from a **For
  class** picker that also fills code, name and level, or from a typed "Grade N" / "Nth
  Year"; a **Coverage** quarter for K-12 (college is already a semester, so none there);
  **Strand** on Grades 11–12; **Program** on college. All four go to
  `POST /api/syllabus/generate` as real fields **(cross-repo, backend `cb75168`)**, where an
  explicit curriculum wins and an absent one still falls back to the guess. *Verified:*
  backend `tests/test_syllabus_prompt.py` (18), `npm run test` 899/899, `npm run build`
  clean; browser, as the seeded teacher: picking Newton filled SCI9 / Science 9 / Grade 9 /
  DepEd with Coverage shown, picking BSIT-C filled CHED Professional with Program shown and
  Coverage hidden; then `Math 10` (with the space), Grade 10, Quarter 2 returned 11 topics
  with every code in Quarter II (`M10AL-IIa-1` … `M10GE-IIi-j-1`) and the model titled
  the draft "Quarter 2: Polynomial Functions, Circles, and Coordinate Geometry". The draft
  was not saved. **Not covered:** a live SHS or college generation with strand/program set
  — the prompt lines are proven by the test, not by a model run.
- `[x]` **A quiz stays connected to its syllabus topic, and losing that link is a choice**
  (2026-09-12). Two gaps in the topic link that Scaffold Topics and the student's review
  guide run on. (1) The Generate Quiz dialog read only `syllabi/{syllabus_id}`, so on a
  seeded class (SCI9 Newton) the topic dropdown was empty and every quiz made there carried
  no `topic_id` — Scaffold Topics showed the topic with no quizzes and no mastery. It now
  reads the per-class document as a fallback, the same order Scaffold Topics reads
  (`7a05df1`, Quizzes pane's file at the owner's direction). (2) Removing a sub-module from
  the syllabus left its quizzes pointing at a topic that no longer existed — they vanished
  from Scaffold Topics with no warning while the page's linked-quiz count still included
  them. Now × on a sub-module (or a module) that has quizzes linked asks first — "N quizzes
  are linked to it. They keep every question and every score already in the class record —
  they just won't show under a topic on Scaffold Topics any more" — and Save sets those
  quizzes' `topic_id` to `null`, the state the quiz bank already shows as Uncategorized.
  **Grades are never touched**; the record is by assessment, not by topic. Decided against
  showing a removed topic as zero mastery: the quiz has real scores, so zero would be a
  false number. *Verified:* `npm run test` 899/899, `npm run build` clean; browser, as the
  seeded teacher: Newton's dropdown lists its five seeded topics, BSIT-C's still lists its
  sub-module; on a throwaway syllabus with a throwaway quiz linked to its one sub-module, ×
  raised the dialog with the exact wording, the quiz's `topic_id` was unchanged until Save
  and `null` after it with the quiz still present; the module-level dialog counted the same
  quiz re-pointed at BSIT-C's sub-module and was cancelled, leaving BSIT-C untouched; both
  throwaway documents were deleted after. **Not built:** a draft-level summary of
  `melcWarnings` (a code claimed by two topics) — still console-only.
- `[x]` **A teacher publishes activities, assignments and paper exams under a sub-module,
  with a file and a window, and the student sees what is due** (2026-09-13, the class-tasks
  convoy in `docs/plans/modules-content-and-deliverables.md`, Steps 1–5; verified by the
  Verify pane as Step 6). `class_tasks/{id}` is keyed by class (a syllabus is shared across
  sections, so a date cannot live on it); the teacher's new **Modules** tab on a class adds
  one under any sub-module with instructions, PDF/link attachments under
  `task_files/{classId}/{taskId}/`, `opens_at` / `due_at`, points, draft → publish; the
  student's dashboard gets **Up next** (Overdue · Due today · This week · Later · Finished,
  list or month calendar) over quizzes and tasks together, the class Modules tab shows each
  task under its sub-module with the same window chip, and publishing notifies the roster
  with a deep link that scrolls to and highlights the sub-module. *Verified 2026-09-13,
  all headless through `_tools/verify/drive.mjs` on the live project after the owner's
  deploy:* **teacher**, as Marites on SCI9 Newton — an assignment with a PDF saved as a
  draft (Firestore document `status: 'draft'`, attachment URL on `firebasestorage`, the
  303-byte `application/pdf` object listed under the task's path), edited, published
  (`status: 'published'`; 8 `task_published` notifications, one per student, each linking
  `?tab=topics&topic=t1`), two more published to land overdue and due-today, one left as a
  draft; a draft's delete is one click, a published task's asks for DELETE typed; **student**,
  as Carlo — Up next read *Overdue · 3 / Due today · 1 / This week · 1* with the right items
  and the draft nowhere; the calendar put a dot on each due day in five states; every row
  deep-linked to its sub-module; the Modules tab showed the three chips and the 📄 button
  opened the Storage URL in a new tab (`noopener`; the URL serves the PDF); the deep link
  highlighted `topic-t1` in gold for the 3.5 s the code promises; the bell listed the three;
  **rules**, `npm run test:rules` 56/56 including the `class_tasks` block, and with the
  draft condition removed from the rule two of its tests go red. Locks: the convoy's own
  (`classTasks.test.js`, `deliverables.test.js`, `UpNextPanel.test.jsx`,
  `deliverables.test.jsx`, `modules.test.jsx`, `useStudentDeliverables.test.js`), each
  broken and seen red; plus `lib/classTasksGuards.test.js` for the two things none of them
  read — the student query carrying `status == 'published'` in the suite that runs on
  every change, and DELETE-to-confirm only on a published task. `npm run test` 1035/1035,
  build clean. Everything created for the pass was deleted afterwards (the four tasks
  through the app's own Delete, the 24 notifications and the Storage object through the
  Admin SDK). **Not covered:** editing a task *after* publishing (the save-without-
  re-notifying path — unit-tested, not driven); a non-PDF attachment; BSIT-C (the plan's
  class — it has no student quick-login, so Newton was used and Carlo stood in for Hana);
  clicking the bell entry itself rather than its URL. **Noted, not fixed:** deleting a task
  leaves its file in Storage; `seed_demo.py`'s three demo tasks are committed but were never
  run, so the live project has no seeded tasks.
- `[x]` **Quiz scores reach the class record on their own** (2026-09-13, owner decision).
  Publishing already created the record column; the marks only landed when the teacher
  pressed **Post scores to class record**, so a student who finished a quiz stayed out of
  the grades, the Performance tab and their own `entries` until then. A student's device
  cannot write the gradebook (the rules let it read only its own entry), so "automatic"
  is *the next time the teacher looks*: the class record page and a quiz's results view
  both run the same sync on open (`useAutoPostScores` in `hooks/useQuizRecordSync.js`,
  over `quizzesToAutoPost` — published, assigned, mapped) and say what they posted or why
  a class was skipped (a locked period, no mapping); the button stays as **Post scores
  now** for the moment after an essay is marked. Same scoring policy, same locked-period
  refusal, same `syncEntries`. *Verified:* `quizToRecord.test.js` (+2), `npm run test`
  1037/1037, build clean; live, as the seeded teacher: Curie's Respiratory quiz had one
  graded attempt (Aquino, 11/29) and an empty record column from the day before — opening
  the class record posted it ("1 posted just now"), the column read 11 and the Prelim
  grade 69, and the Admin SDK showed the assessment's `scores` filled, `synced_at`
  re-stamped, and Aquino's `entries` document carrying Prelim 69 one second later; the
  quiz's results view showed the same line. **Not built:** posting at the moment of
  submit, which needs a Flask route (the student cannot write the record).
- `[x]` **A task counts toward a grade component, and the component is guessed from the
  kind** (2026-09-13, owner decision). A published activity, assignment or exam with points
  used to be typed a second time under **+ Add assessment** on the record; now the task
  dialog has **Counts toward** (grade component · grading period, or **Not graded**) and
  publishing creates the record column itself — `task-{id}`, title, points, component,
  period, the deadline's date, `source_task_id`, shown with a ◇ on the record — and later
  saves keep it in step. The pick is pre-filled by name from the kind (`lib/recordMapping.js`:
  a quiz → Quizzes / Written Works, an activity or assignment → Performance Tasks, an exam
  → Quarterly Assessment / Major Exam; the first unlocked period) and the quiz publish
  modal now opens on the same guess instead of whichever component is listed first. A
  stored per-kind default was deliberately not added — it would be a new gradebook field
  through `POST /api/grading-setup` (cross-repo, the T-45 trap) for a pre-fill a name
  match already gets. Scores are still typed on the record; deleting a task leaves its
  column and the confirm says so. *Verified:* `recordMapping.test.js` (11),
  `classTasks.test.js` (+3), `npm run test` 1051/1051, build clean; browser, as the seeded
  teacher on Newton (Quarter 1 locked): + Add → Assignment opened on Performance Tasks
  (50%) · Quarter 2, switching the kind to Exam moved it to Quarterly Assessments (20%)
  and back; a throwaway activity out of 20 due 20 Sep published, and the Admin SDK showed
  `task-{id}` under `pt` / `q2`, `total_points` 20, `date_given` 2026-09-20, no `scores`;
  the record's Quarter 2 tab showed the ◇ column under Performance Tasks with typeable
  cells. The task, its column and its 8 notifications were deleted after, and one
  record save re-synced the students' `entries`. **Not driven:** the quiz publish modal's
  pre-fill (the same tested function; the modal opens only on Publish).
- `[x]` **A task can open a submission bin, and the student hands work in through the app**
  (2026-09-13, the convoy in `docs/plans/modules-content-and-deliverables.md` §9 — the owner
  reversed D7 the same day the first convoy closed; S-1 to S-4 built here, S-5 is the Verify
  pane's). Per task, opt-in: the teacher ticks **Accept submissions through the app** (never
  offered on a paper exam) and the row gains a **"N of M submitted"** chip that unfolds every
  student on the roster — who handed in and when, late in red, their file or link and note,
  the rest greyed as *not yet* — with a link to the class record, where the mark is still
  typed; nothing is graded in the bin. The student's class page gets a **Hand in your work**
  box on such a task (one file to `task_files/{classId}/{taskId}/submissions/{uid}/` or one
  link, an optional note), then *Submitted · when* with **Replace** until the teacher unticks
  the box, after which it reads *Submissions are closed*; the deliverable turns `done`, so
  **Up next** files it under Finished with the same Submitted line. One row per student per
  task (`task_submissions/{taskId}_{studentId}`, the id built only by `submissionId()`),
  written only by that student, only onto a published task that accepts and lists them; the
  teacher reads through the class, so the list query carries `class_id` beside `task_id`;
  *late* is derived, never stored. Cross-repo: the rule block, the `(class_id, task_id)`
  index and the storage path (backend `6c67c45` … `44ce1d3`), **deployed by the owner
  2026-09-13**. *Verified:* `npm run test:rules` 64/64 (+8) — and with the
  `accepts_submissions` condition removed from the rule one goes red; `taskSubmissions.test.js`
  (13), `deliverables.test.js` (+2), `useStudentDeliverables.test.js` (+2),
  `classTasks.test.js` (+4), `modules.test.jsx` (+7), the student `deliverables.test.jsx` (+6);
  `npm run test` 1081/1081, build clean. Live, after the deploy: as the seeded teacher on
  Newton a throwaway activity published with the box ticked read **1 of 8 submitted** and
  unfolded Hana's row (time, link, note) over seven *not yet*; headless as Hana
  (`drive.mjs`, `page.login('Hana')`) the class page showed her submission with Replace,
  Replace with a new link and note re-submitted through the live rule (the Admin SDK showed
  the new url, a fresh `submitted_at` and the counter climbing), and the dashboard's
  Finished section listed the task as *Submitted · Sun 13 Sep, 10:34 PM*. The task, its
  submissions and its 8 notifications were deleted after. **Not driven:** a file upload
  through the box (the link path was; the file path is the same `AttachmentField` the
  syllabus and contest forms already prove, on a Storage path only that student may write);
  the seed's Hana submission (`seed_demo.py` has never been run on the live project).
  **S-5, same day, by the pane that built S-2 to S-4 (said so in `8354160`):** 20/20 through
  the live Firestore REST API as Hana, Marites, a second teacher and Carlo; the file path
  driven headless (a PDF landed under Hana's uid); the everyday-suite guard
  `taskSubmissionsGuards.test.js` proven to bite. Its two findings were fixed the same
  evening: a first submit no longer flashes the empty form (`5f339f9`, re-driven headless —
  Submitting… → Submitted with no frame between), and a task's **hand-out** folder now
  takes writes only from the class owner through a cross-service `firestore.get()`
  (backend `6364679`; the first `firebase deploy --only storage` did not take the IAM grant
  the lookup needs and refused the owner too — the second did, 7/7 live: student and
  foreign teacher refused, owner writes and deletes, the submissions path unchanged).
- `[x]` **The two approval notices go out on their own, not just as a copy-ready dialog**
  (2026-09-18). Both the school-request approval and the teacher ID-check approval used to
  end at a "copy this into an email" dialog — the queue's own docs called that the whole
  notification path, since no mail provider was wired in. T-69 wired one in for payment
  receipts (Gmail SMTP with an app password, `app/services/mail.py`, no new dependency), so
  both approvals now reuse it: `POST /api/superadmin/requests/{id}/approve` emails the
  school's welcome notice itself, in the same batch response, and stamps `notice_sent_at` /
  `notice_to` or `notice_error` on the request; `verifications.jsx` still approves
  Firestore-direct (unchanged — no plan or seat decision belongs in Flask for that path) and
  now calls the new `POST /api/superadmin/teachers/{uid}/notify-approval` right after,
  stamping the same three fields onto `verification_notice_*` on the teacher's profile. Both
  are best-effort: a mail outage never undoes an approval that already landed, it just means
  the copy dialog — still there, wording changed to say whether the email went out — is the
  way to send it by hand instead. *Verified:* `tests/smoke_superadmin.py` (+21: the
  requester's own inbox gets the letter with the right seat figures, the teacher's welcome
  email carries the trial end read off their own profile, and a forced mail failure on each
  path still returns 200/201 with the school or account already written and the failure
  recorded server-side, never in the client response); `npm run test` 1182/1182,
  `npm run build` clean. **Both sides confirmed live** (2026-09-18, via the Resend button
  below, not the original approval): a real teacher recipient (Maykel) reported receiving
  "Your ActivKlass account is verified", and a real recipient on one of the three Tabor
  Hill College test accounts reported receiving the school's "Your ActivKlass school
  account is ready" email — the server log (`notice_sent_at`, no `notice_error` on all
  three) was correct, delivery just took a look in the actual inbox to confirm rather than
  being assumed from a clean send.
- `[x]` **A superadmin can resend either welcome email on demand** (2026-09-18, same day,
  owner's request — needed to actually check a real inbox without re-running the approval
  each time). Approve refuses to run twice on the same request, on purpose: that guard is
  what stops a second school from being minted on a retry. So there was no way to confirm
  delivery after the fact, or retry a failed send, without the destructive dance of undoing
  the approval first. New `POST /api/superadmin/requests/{id}/resend-notice` reads the
  school, subscription and admin the approval itself wrote (never the stale request) and
  calls the same sender again; the teacher side needed nothing new; `POST
  /api/superadmin/teachers/{uid}/notify-approval` already had no re-approval guard to run
  into, so calling it again already was a resend. Both queues' **Recently approved** lists
  get a **Resend welcome email** button beside the existing copy-dialog one. Also added:
  `scripts/reset_for_retest.py` (backend, not wired into the app) — for the harder case of
  wanting to re-run Approve itself, not just resend, it rewinds a test teacher or request
  back to pending and deletes the school/subscription the approval created, dry-run by
  default. *Verified:* `tests/smoke_superadmin.py` (+10: resend is refused on an unapproved
  request and on a still-pending teacher, a school admin can't call it, a second call sends
  a second email without touching approval state); `npm run test` 1182/1182, `npm run build`
  clean. **Live 2026-09-18:** Resend was clicked in the browser against six real test
  accounts (three Tabor Hill College institution requests, three self-registered teachers);
  both sides have a confirmed real-world delivery now — a teacher (Maykel) and one of the
  three Tabor Hill College accounts — closing the browser gap the entry above used to leave
  open.
- `[x]` **Payment happens inside the website, on play money (T-68, dawny808-87)**
  (built 2026-09-17 → 09-19, this entry written 2026-09-26). Registration promised "We'll
  ask for payment details before it ends" and nothing ever did — there was no money path
  in either repo, and `trial_ends_at` was stamped and enforced nowhere. Owner decision:
  Option A, PayMongo test mode, hosted checkout. The Account page's Subscription card
  gets a **Pay for this school year** button whenever the account's own plan (never a
  school's — the admin pays for those) is on trial or expired; it calls
  `POST /api/subscription/{owner}/checkout`, which recomputes the amount server-side from
  the stored seats and sends the browser to PayMongo's hosted page **(cross-repo,
  `70846d6` web / backend)**. The register.jsx sentence now says what actually happens:
  "No card needed for the trial. Pay for the school year any time from your Account page."
  A first pass (`/verify` 2026-09-19) found the flow sound but not actually fixed: the
  return page was the *only* thing that ever flipped a payment, so a payer who closed the
  tab — maykel's real ₱3,600 test run among them — stayed on a trial forever even though
  PayMongo had taken the payment; T-80 (separately) fixed the return URL following the
  tester's own host instead of `localhost`. `reconcile_pending_payments()` closed the
  other half **(backend `0de59f2`)**: `GET /subscription/{owner}` now re-checks that
  owner's still-`pending` payments against PayMongo before answering, so a payer catches
  up the moment they open any screen reading their own subscription — no `checkout_ref`,
  no return trip required — and a new superadmin-only sweep
  (`POST /api/superadmin/payments/reconcile`) catches a payer who never reopens the app at
  all. Nothing here trusts the client: `_mark_paid` still re-reads the payment's own status
  from PayMongo before writing anything; this only decides *when* to ask.
  *Verified:* `tests/smoke_payments.py` (backend) — the exact shape `/verify` asked for: a
  paid session nobody returns from still ends active the next time its owner's
  subscription is read, a session PayMongo still calls unpaid never produces one, one
  owner's read never touches another's pending payment, and the superadmin sweep flips
  only what PayMongo actually confirms. `accountPayButton.test.jsx` locks when the button
  appears (trial, expired, the self-registered no-document path; never active or a
  school's plan). Read live against the real project (2026-09-26, read-only Admin SDK):
  maykel's own `subscriptions/{uid}` document is `status: 'active'`,
  `last_payment.reference` matches his real PayMongo payment id, and his `payments` doc
  carries `receipt_sent_at` with no `receipt_error` — the reconciliation genuinely
  recovered his write-off run, not just in the commit that claims it. **Browser, this
  session:** a fresh trial teacher, provisioned directly (the shared dev browser was mid
  in-flight test elsewhere), signed in, opened the Account page, saw "INDIVIDUAL TEACHER
  · Free trial — 20 days left" with the Pay button, clicked it, and landed on a real
  `checkout.paymongo.com` hosted page reading "ActivKlass — individual plan, one school
  year," Total Due ₱1,200.00 — the correct `estimateSolo` amount for that account's actual
  (zero) student count, proving the server priced it from real data rather than trusting
  the client. Stopped there on purpose — completing a PayMongo test payment through
  browser automation has been unreliable in past sessions and adds nothing the smoke
  suite and the live Firestore read above do not already prove. **Also fixed this
  session:** the "payment not yet confirmed" banner on the Account page named PayMongo by
  name ("If you completed it on PayMongo, refresh in a moment…"), breaking the
  never-name-a-vendor rule; reworded, and `accountPayButton.test.jsx` gained a check that
  none of the four checkout banners mention the gateway, watched red before the fix.
  `npm run test` 1296/1296, `npm run build` clean. **Not built:** enforcing
  `trial_ends_at` itself — recorded but nothing locks a lapsed trial out yet, a separate
  owner call.
- `[x]` **The registration phone check no longer refuses a returning person their own
  number, and now catches every format of the same number** (2026-09-26, T-94 then T-93,
  both `/verify`'s own findings while checking T-88, `andecobs-117`). T-94 first: the
  duplicate-phone check (T-88) ran before `createUserWithEmailAndPassword`, and therefore
  before the `getDoc(users/uid) → navigate('/portal')` branch that recognises a finished
  account resubmitting its own details — someone re-registering with their own email and
  phone was told their own number was already on another account instead of being sent to
  their portal. Fixed by reordering, not loosening: the existing-account branch (a
  different session already signed in, or this person's own half-made/finished
  registration) is settled first, and only a genuinely new registration reaches the phone
  check; a stranger's number is still refused with the same wording, and the endpoint
  still answers yes/no only, never whose account. T-93 next, now that the call site was
  settled: the check compared exact bytes, so `09434969549` (6 accounts, Derick's own
  screenshot) was refused, but `0943 496 9549`, `0943-496-9549` and `+639434969549` all
  sailed through — and the field's own placeholder is the spaced form, so the un-checked
  path was the default one. Owner's decision on 2026-09-21: a phone number belongs to one
  person only. `normalizePhone` in `lib/validation.js` strips spacing/punctuation and
  folds a leading `+63`/`63` to `0`; the backend's `_normalize_phone`
  (`app/api/auth.py`, **cross-repo**) mirrors it in Python and now reads every stored
  `users.phone` and normalises it there rather than an indexed exact-match query — chosen
  over a stored `phone_canonical` field specifically because a canonical field only helps
  rows written after it exists, and a backfill over the live accounts that already
  collide was ruled out under this card and flagged to the owner instead (`09154686377`
  on 3 accounts, `+639154686377` on a 4th, left untouched). *Verified:* a test beside
  `register.jsx` locking the new call order (red against the old order, confirmed by
  reverting the reorder and re-running); `normalizePhone` tests in
  `validation.test.js`; the backend's `smoke_phone_in_use.py` extended with four in-use
  format variants and three free-number variants, confirmed red first by reverting only
  `app/api/auth.py` and re-running (the four variant checks failed, everything else
  passed). `npm run test` 1301/1301, `npm run build` clean. Live against the real
  `activklass1` project: three full registrations driven in the browser (a new
  registration on a free number reached pending-verification as before; resubmitting the
  same email and phone as a pending account was recognised and sent back to that
  account's own status page instead of refused; a second account trying a number already
  on the first was refused with the unchanged wording) plus a direct check that
  `09434969549` now reads in-use in all three of the ticket's confirmed formats and that
  `0943 496 9549` — the placeholder's own format — is refused end to end through the form;
  every test account created for the passes was deleted afterward through the Admin SDK.
- `[~]` **An Institution sign-up pays for its seats at sign-up, not after approval**
  (2026-09-26, T-82 Option B — triplecookiemonster-107, Kristine's "mag add pag payment
  gateway here noh?"). T-82 was logged not-a-bug on 2026-09-19 (quote → approval → pay was
  the design) and the owner reversed that decision on 2026-09-26; this is the build. The
  backend half landed first, three commits in `activklass-backend` (`80fd35b`, `0a15838`,
  `260e200`, **cross-repo**): checkout now accepts a `schools/{id}` document that exists
  only as `status: 'pending'` (ownership traced through `subscription_requests/{id}.uid`,
  amount from that same request's own seats), `_mark_paid` stamps `payment_status: 'paid'`
  without ever creating a subscription or moving the school off `pending`, and a new
  `POST /requests/{id}/decline` refunds through PayMongo before declining. That pass left
  two loose ends flagged rather than guessed at (`docs/OPEN-QUESTIONS.md` Q8, backend repo):
  the register page's "your final quote follows" copy, now false under Option B, and three
  web surfaces that needed to move in step. Closed here, same day: `POST
  /api/subscription/institution/pending-school` (new, Flask — `schools` stays
  superadmin-only to write directly, so `/register` cannot create the pending document
  itself; idempotent, called right after the request write, before the profile write)
  gives `/register` something to check out against; the seat-picker card now says "Due
  today" and "Refunded in full if we decline your request" instead of "nothing to pay
  today"; submitting starts a PayMongo checkout with `flow: 'institution_signup'` (the
  return trip goes to `/register?checkout_ref=…&checkout_school=…`, not
  `/teacher/account` — the requester is not a member of anything yet, so the account page
  has nothing of theirs to show) and the requester stays signed in through the redirect,
  unlike every institution sign-up before this (the confirm call on return needs that same
  session); a failed-to-start checkout retries on its own next submit via
  `institutionSchoolId`, rather than re-running account creation into the existing-profile
  branch's navigate-to-portal. **A third finding, not in Q8, surfaced while reading the
  approve path closely:** `approve_request`'s CONFIRM branch always created a fresh 30-day
  trial regardless of `payment_status` — a school that already paid for the year still came
  out of approval as an ordinary trial, with nothing anywhere flipping it to what was
  actually paid for. Owner confirmed the fix (asked directly, not defaulted): approving a
  paid pending school now activates the subscription for the paid year (`status: 'active'`,
  `paid_through` from the payment's own timestamp, no `trial_ends_at`) instead of starting
  a trial; the welcome email says the year is already paid for instead of "your first 30
  days are free". The superadmin console now shows a **Paid** badge and locks the seat
  inputs in the Approve dialog for a request whose school already paid — editing seats
  after the fact would approve a count the payment does not match — and Decline branches to
  the new Flask endpoint only when a payment exists, keeping the old client-side write for
  everything filed before this shipped or never paid. *Verified:* backend —
  `tests/smoke_payments.py` (+2 sections: the new pending-school endpoint, idempotent, with
  the wrong caller and an unknown request both refused, and the flow-aware redirect
  checked byte-for-byte against `/register?checkout_ref=…&checkout_school=…`) and
  `tests/smoke_superadmin.py` (+1 section: a paid pending school approves to `active` with
  `paid_through` set, no `trial_ends_at`, the right PayMongo reference and amount on
  `last_payment`, and the welcome email's wording asserted directly); the full backend
  smoke suite (16 files) run directly, all green, no regressions. Web —
  `register.test.jsx` (+7: the pending-school call sits between the request write and the
  profile write, in that order; `logout()` no longer runs before the checkout redirect on
  the institution path; `startCheckout` is called with `flow: 'institution_signup'`; a
  failed checkout retries via `institutionSchoolId` before re-running account creation; the
  old "nothing to pay today" / "final quote" copy is gone and the new "Due today" /
  "Refunded in full" copy is present; the "sent" screen's copy no longer depends on `form`
  state a full-page PayMongo round trip does not preserve; the confirming/cancelled return
  screens render correctly off `checkout_ref`/`checkout_cancelled`/`checkout_school`) and a
  new `requests.test.jsx` (+6, the page's first test file: Decline branches on `paid`
  before deciding which path to take, the unpaid path is untouched, the seat inputs lock
  when paid, `fetchPendingRequests` attaches `school_payment_status`). `npm run test`
  1316/1316, `npm run build` clean. **Not done:** no browser walkthrough — a live PayMongo
  test payment through this flow was not driven (the account.jsx equivalent has repeatedly
  been unreliable through browser automation in past sessions; this needs a human pass,
  quote → pay → confirm → approve → decline-and-refund, end to end); `docs/DATA-MODEL.md`
  updated the same session, `docs/08-subscriptions-and-groups.md` and `OPEN-QUESTIONS.md`
  Q8 (backend repo) still read as the backend-only pass and want a follow-up note once the
  browser walk closes this out.
- `[x]` **T-82 reversed to Option C, same day (2026-09-26): confirm identity first, ask
  for money second — the web half.** Option B's live 403 (every real Institution sign-up
  failed) was made moot rather than fixed: `register.jsx`'s institution branch goes back to
  writing only `subscription_requests` then the profile, the shape it had before T-82 —
  `createPendingSchool`, `payForInstitution`, the checkout-return screens and the "Due
  today / Refunded in full" seat-picker copy are all gone, restoring "First 30 days free —
  nothing to pay today" and the original "Request access" button and confirmation screen.
  The backend half (already landed, `activklass-backend` `333b094`…`4ba0bac`) now creates
  `schools/{id}` and `subscriptions/{id}` at `status: 'approved_unpaid'` on approval, no
  `trial_ends_at` — identity confirmed, no money moved. New here: `lib/schoolStatus.js`
  gets `schoolApprovedUnpaid()` beside `schoolSuspended()`; `ProtectedRoute` and
  `RoleHomeRedirect` get a fourth gate, same shape as temp-password/unverified/suspended,
  sending anyone in such a school to a new `/pay-to-activate` screen instead of the real
  dashboard; that screen resolves the school's own subscription, shows the seat estimate,
  and reuses `POST /api/subscription/{id}/checkout` (the same endpoint and default return
  trip — `/teacher/account?checkout_ref=…` — a solo teacher's Pay button already uses) to
  start a real PayMongo test-mode checkout. `teacher/account.jsx` was **not** the reuse
  target the original brief suggested: it is role-gated to `teacher` only and its Pay
  button assumes `profile.id` is the subscription's own id, which 403s for an admin whose
  subscription is keyed by their school's id instead — a dedicated screen was the
  documented fallback, not a silent choice. Since every `GET /api/subscription/{id}`
  reconciles a still-pending payment against PayMongo before answering (T-68's existing
  self-healing), `/pay-to-activate` unlocks the dashboard the next time it (or anything
  else) reads the subscription, whether or not the browser ever comes back carrying a
  `checkout_ref` — which it structurally cannot, since an admin can never stay on
  `/teacher/account`. *Verified:* `schoolStatus.test.js` (+4), a new
  `ProtectedRoute.test.jsx` (10, the gate's first test file: both gates, the opt-out, the
  superadmin exemption, checked before the roles check), a new `payToActivate.test.jsx` (5:
  the Pay button and estimate for an admin, the "ask your administrator" copy for anyone
  else, both immediate-bounce cases), `register.test.jsx`'s T-82 block rewritten to pin the
  Option B machinery's *absence* instead of its presence (11 tests). `npm run test`
  1329/1329, `npm run build` clean. **Browser, this session, against the live project:** a
  fresh Institution sign-up (new school, new admin account) completed with the exact
  pre-T-82 copy and no payment step; approved through the real `/superadmin/requests`
  queue; signing in as the newly-promoted admin landed on `/pay-to-activate` (not
  `/admin`) reading "T82 Option C Verify School is approved" with the correct seat
  estimate (20 teachers × 2,400 students — ₱168,000, matching `pricing.js`); clicking **Pay
  for this school year** reached a real `checkout.paymongo.com` session (stopped there on
  purpose, per this project's standing note that completing a PayMongo test payment
  through browser automation has been unreliable in past sessions). The Admin SDK read
  confirmed `schools/{id}` carried `status` and `subscription_status` both
  `'approved_unpaid'` and a `payments` doc existed for the checkout attempt; the school,
  its subscription, the payment, the request and the test admin account (Firestore and
  Firebase Auth) were all deleted afterward. **Noted, not fixed (out of this brief's
  scope):** the superadmin Approve dialog's copy and the resulting welcome email still say
  "30-day trial" / "first 30 days are free" for an Institution approval — stale from before
  Option C, in `routes/superadmin/requests.jsx` (web) and the backend's approval email,
  neither of which this brief touched.

- `[x]` **A school admin cannot create another admin — anywhere the system let them**
  (2026-10-03, owner: "a school admin shouldn't be able to create another admin"). T-113
  (2026-10-02) had already dropped the Admin option from the web console's create-user form,
  per the owner's decision that day — but three other doors stayed open, found by tracing
  every place `role: 'admin'` could still reach a write. (1) `BulkUpload`'s CSV `role`
  column read straight off the row, independent of the form's own Teacher | Student choice,
  and a row saying `admin` (with an email) still created one. (2) The Users table's own
  re-role `<select>` on an *existing* teacher or student still listed Admin — promoting one
  is the same account as minting one. (3) `POST /api/admin/users` and `/users/bulk`
  (`app/api/admin.py`, **cross-repo**) still accepted `role: "admin"` directly, reachable
  without either screen. All three trace back to one list, `CREATABLE_ROLES` — now
  `['teacher', 'student']` on both sides of the repo boundary, with the web's re-role select
  locking an existing admin's row to a read-only pill the same way a parent's already was,
  and the backend naming the refusal plainly instead of falling through to "invalid role
  'admin'". The deepest door was Firestore itself: `firestore.rules`' `isAdmin()` branch of
  the `users/{uid}` update rule let an admin write *any* field on *any* profile, role
  included, with no Flask endpoint in front of it — closing the other three without this
  would still have left the Users table's write reachable by hand. `adminCannotGrantAdmin()`
  now refuses a write that sets `role: 'admin'` unless the document was already one, leaving
  every other admin edit (demoting, deactivating, editing any other field) untouched. The
  only surviving way to become an admin is the superadmin's school-approval flow
  (`api/superadmin.py`), through the Admin SDK, which bypasses the rules file entirely by
  design. *Verified:* `npm run test:rules` 76/76 (+4, including an admin editing an ordinary
  field on a teacher and on another admin to prove the block is role-scoped, not a blanket
  lockout) — confirmed to bite by reverting the rule clause alone and watching both new
  promotion tests fail, then restoring it and re-running green; `bulkUploadAdminRole.test.js`
  (new, 3 tests) confirmed to bite the same way against `CREATABLE_ROLES`; `npm run test`
  1461/1461; `npm run build` clean. Backend `tests/smoke_admin.py` (+3: admin creation
  refused with a named reason rather than a generic "invalid role", no Auth account minted;
  the same CSV-bypass row refused inside a bulk upload); the full backend smoke suite (16
  files) re-run clean, no regressions. Browser, as the seeded demo admin (San Roque
  National High School) against the live local project: filtering Users to **admin** showed
  every other admin's row locked to a plain `ADMIN` pill with no dropdown (Reset password /
  Deactivate only); a teacher's own role `<select>` (read via the accessibility tree, not
  just a screenshot) listed only `teacher` and `student`; Add User → Individual showed only
  **Teacher | Student** under the Bulk/Individual control, matching the form T-113 already
  shipped. **Also checked, not touched:** T-120 (a9697d9, same day) — confirmed still
  correct: all four `fail()` sites in `teacher/classes/$classId/index.jsx` route through
  `failWith`, which no longer calls `toast.error`, `noDuplicateToast.test.js` passes with
  its explicit toast-count assertion, and the one remaining `toast.error` in that file
  (guardian removal) has no paired inline banner, so it is not a duplicate.
- `[~]` **The DepEd transmutation table follows the current order, DO 015 s. 2026, not
  the 2015 one** (2026-10-29, QA pane — a tester's grading-config comparison report flagged
  it as an unconfirmed risk from news coverage; confirmed real and current by searching
  directly, and the owner supplied the official **Table 4, "Adjusted Transmutation Table"**
  as a screenshot). DepEd Order No. 015, s. 2026 (signed 2026-06-04) replaced DO 8, s.
  2015's table for SY 2026-2027 — the school year this app is being built for — as a
  transition step toward a zero-based grading system in SY 2027-2028. The passing
  transmuted grade is still 75, but it now takes an initial grade of **70.00**, not 60.00,
  to reach it: under the old table a raw 65 passed (transmuted 74 was actually failing too,
  but a raw 65 transmuted to 79 and passed); under the new one a raw 65 transmutes to 74 and
  fails. `DEPED_TRANSMUTATION_BANDS` in `lib/grading.js` now holds the 41-band table exactly
  as given in the owner's table image, with every citation across the client ("DepEd Order
  No. 8 s. 2015" in `grading.js`, `gradePreview.js`, `remediationRecovery.js`, `record.jsx`
  and the landing page's compliance badges) updated to "DepEd Order No. 015 s. 2026".
  *Verified:* every pinned DepEd transmutation expectation in `grading.test.js` (the
  weighting-path tests, all 13 band-edge cases, the malformed-data tests and the pre-T-45
  parity table) hand-recomputed against the new table and watched go red on the old table,
  green on the new one; `PreviewPanel.test.jsx` re-pinned to the Preview's own recomputed
  output (85/70 weighted sample now reads 82 "Satisfactory", not 86 "Very Satisfactory");
  `npm run test` 1867/1867, `npm run build` clean. **Not done:** a browser walkthrough (no
  class in the live project currently sits near the moved band to show the swing visually);
  whether DO 015 also changed the DepEd component weights (WW 30 / PT 50 / QA 20) or moved
  to a three-term structure is a separate, unconfirmed question — left untouched here, the
  preset and `DEPED_COMPONENT_PRESET` still cite DO 8 s. 2015 for the weight split only.
- `[x]` **An institution admin and a solo teacher can each buy more seats mid-year, on their
  own, without a superadmin** (2026-10-29, owner question: "is the number of teachers
  scalable... should we make it adjustable"). Before this, the only lever that ever raised
  `subscriptions/{id}.limits` after approval was the superadmin console's negotiated-seat
  editor (`updateSubscriber`, `PATCH /api/superadmin/subscribers/{id}`) — free, manual, no
  billing attached. Self-service had already been tried and deliberately shut off once:
  `change_plan`'s own comment records that a school admin could self-upgrade for free before
  it was locked to superadmin-only, "self-service plan changes belong behind billing, not
  behind a role every customer has." This builds the self-service path the right way instead
  of reopening that hole: a new `POST /api/subscription/<owner_id>/seats/checkout`
  **(cross-repo, `app/api/subscriptions.py`)** starts a PayMongo checkout for the delta only,
  **prorated to the months left until the plan's own renewal** (owner's refinement the same
  day, over Tagalog: "prorate to the months remaining na kasabay sa main subscription" — a
  seat added in month 8 of 10 costs roughly 2/10 of the annual rate, not the full year,
  because it still renews on the plan's *existing* date rather than buying a fresh year of
  its own; `_renewal_fraction` reads the fraction straight off `subscriptions.paid_through`,
  clamped to [0, 1], falling back to the full rate — never a guessed shorter one — for the
  rare subscription with no `paid_through` on file, e.g. one a superadmin provisioned
  directly rather than through checkout). This never touches `limits` itself; `_mark_paid` is
  the only thing that raises them, and only after PayMongo actually confirms, reusing T-68's
  existing checkout/confirm/reconcile machinery rather than a new money path. Increase-only:
  a decrease is refused with
  the exact phrase `change_plan`'s refusal already uses ("handled by ActivKlass support"), so
  the web client's existing `isSupportOnlyError` detection renders the mailto link with no
  new client logic. Institution admins can raise both teacher and student seats
  (`SeatIncreaseCard`, `routes/admin/SubscriptionTab.jsx`); a solo teacher can raise student
  seats only, their one teacher seat is fixed (`AddStudentSeatsControl`,
  `routes/teacher/account.jsx`) — both share one `useCheckoutReturn` poll-and-confirm hook,
  now lifted into `lib/subscription.js` instead of living twice. **A real gap found and fixed
  along the way:** a solo teacher's `subscriptions/{uid}.limits` was never written by
  `_mark_paid` at all — only an institution's `limits` ever got set (at `approve_request`,
  before any payment); a solo teacher's seat count lived only on `users.student_seats`, read
  once for the *first* checkout's amount and never again, so every usage meter silently read
  "unlimited" for every solo teacher and a second-year renewal would have under-charged to
  just the ₱1,200 teacher seat. Fixed in the same function: `_mark_paid` now backfills
  `limits` from the profile the moment a solo subscription is first created, and only then —
  a renewal never resets seats a since-confirmed increase already raised. *Verified:* backend
  `tests/smoke_payments.py`'s seat-increase section (38 checks): the delta-only prorated
  amount for both paths, the backfill itself, `limits` untouched until confirm, a decrease
  refused with the support phrase, no-op refused, foreign/wrong-admin refused, pre-activation
  refused, reconciliation catching an unreturned seat payment, **and** the three proration
  shapes added for the Tagalog refinement — half the school year left charges half the annual
  rate, no `paid_through` on file falls back to the full rate rather than a guessed shorter
  one, and a plan renewing within the hour is refused outright (409, pointed at the renewal)
  rather than charging a sliver of a peso; full backend smoke suite (16 files) re-run clean,
  no regressions. Web: `pricing.test.js` (+9, `renewalFraction`/`estimateProrated` pinned
  against hand-computed fractions), `accountPayButton.test.jsx` (+5, the solo control's
  visibility matrix) and new `seatIncreaseCard.test.jsx` (+4, institution-only and
  active-only); `npm run test` 1884/1884, `npm run build` clean. Browser, against the live
  project with two throwaway accounts (deleted after, Admin SDK) **before the proration
  refinement** — both accounts' `paid_through` was far enough out to clamp the fraction to 1,
  so this walkthrough exercises the full-rate edge of the formula, not a fractional one (the
  fractional math itself is backend-test-only, not re-driven live): as a throwaway
  institution admin, Add Seats pre-filled 5/300 (the school's real limits), raising to 8/350
  opened "Add 3 teacher seats and 50
  student seats? This charges ₱6,600 now..." and Pay landed on a real
  `checkout.paymongo.com` session reading "ActivKlass — seat increase, ₱6,600"; as a
  throwaway solo teacher on 40 student seats, raising to 55 opened "Add 15 student seats?
  …₱900 now" and reached a real checkout reading "ActivKlass — seat increase, ₱900.00" —
  both the exact delta, not the full plan price. Neither test payment was completed, per this
  project's standing note that finishing a PayMongo test payment through browser automation
  has been unreliable in past sessions. **Not built:** a self-service decrease (by design —
  refunding unused seats is a harder policy question than this card answers, so it stays a
  superadmin/support conversation); enforcing the new seat count anywhere (same as every
  other seat limit in this app — a display and a bill, never a block).

- `[~]` **A course can be graded as Lecture with Laboratory, with the two halves weighted
  separately and combined once** (2026-10-31, from the tester's
  `Grading_Configuration_Analysis_Reference_and_Ours.pdf` §2 — the reference LMS supports a
  lecture/laboratory structure and ActivKlass had no notion of one; a laboratory score could
  only be filed into an ordinary lecture component). **The course structure is a separate
  field from the grading standard**, deliberately: a DepEd class and a CHED class can each
  have a laboratory, and folding the two into six combined `grading_mode` values would have
  made every existing mode a special case. `gradebooks.grading_structure`
  (`'lecture_only'` default / `'lecture_lab'`) and `lab_weight_percent` ride on
  **`gradePolicy()`** — the same object the two T-45 fields ride on — which is why the class
  record, the cross-class reports, the performance tab, the student directory, the student's
  own screens and the parent/mobile app all became laboratory-aware with no change at their
  call sites. Each component carries a `track`; **absent means lecture**, so every gradebook
  written before this computes to the identical number, and the track (not the editable
  name) is the component's identity. `periodGrade` now weights each track among its own
  components, then combines the two **raw** results by the configured share, and the
  official conversion (DepEd transmutation / CHED percentage / CHED 1.0–5.0) runs **once**,
  on the combined number — never per track. A track with no recorded scores is left out and
  the other re-weighted, the rule an ungraded component has always followed, so **an
  unassessed laboratory is never read as a zero**; the record grid shows the state with an
  amber `!` and a per-cell explanation rather than an em dash. Grade Config gains a Course
  Structure card, a separate Laboratory Components editor (with `Lab Exercise` / `Lab Exam`
  locked against rename and delete), the ratio input and a combined-weight summary; the
  Preview spells out all three steps. **Publish Quiz no longer guesses the mapping**: it
  used to open on `suggestMapping`'s name match, which on a laboratory class silently filed
  a laboratory quiz into a lecture component — it now opens empty unless the quiz already
  carries a mapping for that class whose component *and* period still exist, offers
  laboratory components only to classes that have them (in a labelled `optgroup`), and
  validates each class's pick against that class's own gradebook. *Verified:*
  `lib/gradingLab.test.js` (23 — the PDF's own worked example at full precision: midterm
  laboratory 89.40, combined 84.7333…, finals 84.40 / 80.6666…, overall **82.70**, plus
  display rounding, custom ratios, perfect-score normalisation, the five missing-score
  states, and three "lecture-only is untouched" guards), `lib/gradebookLab.test.js` (7, the
  record/summary/entry path end to end), `lib/publishMappingSafety.test.js` (8),
  `routes/teacher/gradingLabConfig.test.jsx` (8). Cross-repo: `grade_service.py` got the
  same track rule and `tests/test_grade_service_lab.py` holds it against the **same**
  reference numbers, because `api/parent.py` recomputes grades rather than reading the saved
  entry — the second implementation `grade_service.py`'s own header warns about;
  `tests/smoke_grading.py` (+22) covers the new fields, the per-track weight check, and a
  pre-laboratory payload still saving unchanged; `grade_components` gained a nullable
  `track` column (migration `d3f1a90c4b27`, no backfill — NULL reads as lecture).
  `npm run test` **1951/1951**, `npm run build` clean, `npm run lint` unchanged at 104
  problems / 100 errors; the full backend suite re-run, all green. **Not done:** no browser
  walkthrough — nothing in the live project is configured with a laboratory yet, so the
  end-to-end click-through (configure → publish a laboratory quiz → record scores → check
  the student's and the parent's screens) is owed; the manual QA checklist for it is in the
  implementation report. **Known limitation, flagged in code:** the SQLite record path
  (`api/records.py` `/record`, `/final-grades`) computes lecture-only — the structure lives
  on the Firestore gradebook and no shipping client calls those endpoints, so they carry a
  `shortcut:` comment rather than a guessed ratio. **Left as the reference gave it:** the
  `College — Lecture with Laboratory` preset's lecture row named "Prelim Exam" (40/20/40 is
  the reference's split and is valid within a period, but components repeat in *every*
  period in this data model, so a school running Prelim as its own period should rename it —
  noted in the preset's own comment).
- [x] **One Student Number/LRN field in Add User, and one column in the student
  template** — 2026-12-04, branch `feat/student-id-lrn-field`, web only. The single field
  first shipped 2026-11-15 (947a009, "LRN/ID Number") and was split back into Student
  Number + LRN by f5a5c24 on 2026-11-19, which left `addUserLrnIdNumber.test.jsx` failing.
  Restored under the owner's label: Level decides what the value is — Grade 12 & below,
  the 12-digit LRN, sent as both `lrn` and `student_number`; College, the student number
  (6+ digits), sent as `student_number`. The server and its K-12-needs-an-LRN rule are
  unchanged. The student template's `student_number` and `lrn` columns become one
  `STUDENT_NUMBER/LRN` column read the same way (blank `student_level` → a 12-digit value
  counts as an LRN); older files with the two columns still upload. Personal email **stays
  optional** (owner decision 2026-12-04: many learners have no inbox), and its form helper
  and both bulk row hints now say what it is for — the Forgot password link is mailed there
  (backend T-139) — instead of claiming a staff reset is the only way back in.
  *Verified:* `addUserLrnIdNumber.test.jsx` (10, was 5 failing), `bulkStudentAccountColumns.test.js`
  (+8), `addUserTempPassword.test.jsx` and `titleCaseSweepFour.test.js` back to green;
  `npm run test` 22 failing, down from 29 on main, none new; `npm run build` clean; lint
  unchanged on the touched files. **Not done:** browser walkthrough (owner testing).

- [~] **Roster bulk upload takes one column, and enrolls only within the teacher's school (branch
  `feat/roster-upload-one-id`, with `activklass-backend` of the same name)** — 2026-12-05. The teacher's
  Bulk upload roster asked for `student_number`, `lrn`, names, `middle_name` and `email`, but the ID was
  always the only thing that decided the match -- names were labels nothing checked. Now **one
  column**, `student_number/lrn` (the admin's combined field): an Excel template with that column
  formatted as Text (Excel turns a typed LRN into 1.2E+11), and the upload reads Excel only, not CSV (owner: consistent with the admin, who now downloads Excel).
  Older multi-column Excel files still work, extra columns ignored, and a row that fills both ID columns
  is matched on either (it used to try the student number only, so a wrong number beside a right LRN
  failed). A number Excel already damaged to 1.2E+11 is named in the preview instead of "no student
  account". **Backend:** `GET /api/students/lookup` and `POST /api/classes/{id}/roster` now require the
  student's school to equal the teacher's (none = none): the lookup was platform-wide and the web's
  school tiebreak never worked (`school_id` was not in the response), so a single match at ANY school
  was accepted. A student at another school is "not found", like one that does not exist.
  **Admin Users table** (same branch): *Export CSV* is now **Export Excel** (text-formatted Login / ID / LRN columns), and a new **Download Student Number/LRN** button saves the active students matching the search as an Excel file whose first column is the teacher upload's own `STUDENT_NUMBER/LRN`, with names beside it, so the admin hands the teacher a file that uploads as it is. The Class Overview export is still CSV. *Verified:* `lib/rosterUpload.test.js` (20), `admin/userExports.test.js` (9, including the admin file read straight back through the teacher's parser), `UsersTab.test.jsx` (+2), `bulkUploadModalT161.test.jsx` (rewritten for one
  column), `tests/smoke_roster_scope.py` (backend, 23 checks, which fail on the old code), the
  neighbouring backend smoke suites unchanged, `npm run test` unchanged from main, build clean,
  modal rendered with sample data. **Not done:** no browser walkthrough with a real file and
  login; deploy. **Known limit:** a solo teacher can still enroll another solo teacher's student
  (no creator field to tell them apart).

- [~] **At-risk card simplified; topic mastery measured against the class pass mark** —
  2026-12-07, branch `feat/at-risk-clarity` (mobile `feat/mastery-threshold`), not merged.
  The Performance page's risk card leads with the flagged students and a plain "Why:" line;
  the score, inputs and caveats sit behind "Show the data behind this" / "About this score",
  and the lost failure message and Not-scored list are back. Topic mastery uses one threshold,
  the class pass mark (`lib/mastery.js`, DepEd 75); Developing is the 15 points below it.
  Scaffold Topics shows "x / y mastered" per topic and each student on request; a topic is
  Mastered when 75% of the students with a score reach the threshold.
  **Known limits, not decided:** (1) the Needs scaffolding / Developing line for a topic —
  under 50% of students mastered — is a working placeholder (`CLASS_DEVELOPING_SHARE`), not an
  owner decision; (2) the mobile app bands every class against 75 because no mobile screen
  passes the class pass mark yet (`activklass-mobile/src/lib/scaffolding.ts`), so a CHED class
  with another pass mark can read differently on mobile and web.
  *Verified:* `npm run test` (no new failures), build clean; browser against isolated
  emulators (demo project, fictional class passing at 60): risk card collapsed/expanded,
  Scaffold Topics bands and student lists, focus banner, two student accounts' topic bands.

- [~] **Institution registers its school year (branch `feat/registration-school-year`, with
  `activklass-backend` of the same name)** — 2026-12-05, first of four steps. Registration step
  3 had a fixed, greyed-out "S.Y. 2026 – 2027" written into `register.jsx`, and step 5 asked
  for the year again in a box nothing saved. Now step 3 has two linked dropdowns, always one
  year apart, five years at a time (choosing the fifth slides the list forward), starting at the
  school year in progress so no past year is offered; step 5 drops the repeat; the choice is
  saved as `subscription_requests.school_year`. Approval copies it to `schools.school_year_current`
  (the dialog starts on it and may correct it); `firestore.rules` and the backend both refuse
  anything but two consecutive years. *Verified:* `lib/schoolYear.test.js` (13), `register.test.jsx`
  (98, three outdated pins rewritten), `smoke_superadmin.py` (+12), `npm run test:rules` **370/370**
  with three new cases that go red when the rule is broken; `npm run test` 29 failing, the same
  29 as main; build clean. **Not done:** rules not deployed; no browser walkthrough; nothing reads
  `school_year_current` yet. **Next (own branches):** superadmin edits it on Manage, Home card shows
  it, teacher class form reads it and limits Start/End to it, renewal asks again.
- [x] **Class Overview's attendance change history is a table** — 2026-12-04, branch
  `feat/attendance-history-table`, web only (admin lane). It was one monospace sentence per
  change: two unlabelled dates in two formats, every student of a whole-class recording
  inline, the reason and the teacher tacked on the end. Now one row per change, newest
  first, with Class Day / Changed On / Action / Students / Reason / By columns; students who
  got the same change are grouped ("10 students: Not marked → Absent", names under it);
  moves say where ("to 11-30-2026", "for 11-25-2026"); both dates read MM-DD-YYYY. Filters
  for class day, action and student (offering only values in this history; a student filter
  also narrows each row to that student), ten rows a page with Previous / Next. Colour, at
  the owner's request and with meaning only: a navy header row; each mark as a pill in the
  colours the teacher's register and the student's class page already give it (held to the
  student page by a test); Recorded / Corrected / session events as navy / violet / slate
  tags, kept off the four mark colours; faint alternate-row tint; a filter in use outlined in
  navy. The events,
  the rules and the teacher's per-day history (`teacher/classes/$classId/attendance.jsx`,
  Class setup lane) are unchanged. *Verified:* `routes/admin/attendanceHistory.test.js`
  (19: grouping, labels, dates, the action words held to `describeAuditEvent`'s, the mark colours held to the register's, filters,
  paging and clamping) and `attendanceHistoryTable.test.jsx` (11: columns, colours, filters, pager
  states, filtered and empty views); full suite unchanged at 29 failing, all pre-existing;
  `npm run build` clean; lint clean on the touched files; rendered with sample data and
  checked by eye. **Not done:** browser walkthrough on live data (owner testing).
  **Found, not fixed here:** the teacher's attendance day picker accepts any real past date,
  so days like 11-25-1000 exist in live data; the table shows them as recorded.

- [x] **Institution sign-up no longer ends in "Reference: permission-denied", and a failed sign-up can be finished** — 2026-12-09, branch `fix/registration-permission-denied` (web and backend). Cause: the web sends `subscription_requests.payment_option` / `school_year`, which only the not-yet-deployed rules allow, so the request write was refused after the Auth account existed. The retry was broken too: a signed-in account with no profile got a 3-step Individual-only walk (no ID, no seats) with an empty email, so `signedInAsSomeoneElse` refused every retry. Now that walk is the full path the person picks, minus Sign-in details, with the email taken from the session. The verification ID number is checked the same way in the form and in `firestore.rules` (school/employee ID 3–40 characters with a digit; PRC 7 digits), on sign-up, the rejected-ID resubmit and the Account page form. *Verified:* `registrationRules.test.js` (14, replays register.jsx's writes against the real rules; the Institution cases fail on the pre-2026-12-07 rules, the ID cases on origin/main's), `register.test.jsx` (+3) and `validation.test.js` (+1), each seen failing first; `npm run test:rules` 402/402; `npm run test` same failures as main; build clean. Browser, against the Auth + Firestore emulators: Individual sign-up with bad then good IDs; the live error reproduced word for word under the old rules, then finished by reload (Institution, sign-in step skipped) and from a fresh browser with the same password; both ID forms on existing accounts. **Owed:** the rules deploy (the actual live fix).

## The school admin chooses the curriculum; an institution teacher no longer picks it — 2026-12-10 (branch `feat/admin-curriculum-view`, with `activklass-backend` `feat/school-curriculum`, not merged)
- [~] Owner: "the teacher under the institution should not have a dropdown because it is already chosen by their admin." The admin console's Home tab gains a **Curriculum** card: one select for K-12 classes and one for College (DepEd K-12, CHED GE, CHED Professional or No official standard; owner, same day: only these four, no "Teachers choose" — a level the admin has not saved yet leaves teachers choosing), saved as `schools/{id}.curricula = { k12?, college? }` through `PUT /api/admin/school` **(cross-repo)**, which refuses anything outside the generator's four presets and lets a blank clear a level. The teacher's **Generate Syllabus with AI** dialog then shows the school's choice as fixed text ("Set by your school admin") instead of the Curriculum dropdown, picked by the class's level; a school that set only one level uses it for every class. A solo teacher (owner: their dropdown stays) has no `school_id`, so no school document is read, and keeps the dropdown, as does a school whose admin has not chosen yet. The list itself moved to `lib/schoolCurriculum.js` so both screens offer the same one. **Not enforced server-side:** `POST /api/syllabus/generate` still takes whatever curriculum it is sent; the dialog is the only lock, and what comes back is a draft the teacher reviews.
- Verified: `syllabusSchoolCurriculum.test.jsx` (4) and `curriculumCard.test.jsx` (3), each seen failing with the source changes reverted; backend `tests/smoke_admin.py` (+6, the first fails without the endpoint change). Admin and teacher route tests: the same 13 failures as origin/main a0763ad (usersTableLayout, AccountMenu, studentAccountsNavigation, the two capacity files), none new; build clean; lint unchanged on the touched files. Browser, against the Auth and Firestore emulators (demo project, fictional school) with a local Flask: as the admin, Home tab → Curriculum set to DepEd K-12 / CHED General Education and saved (the school document carried both); as a teacher of that school, Generate with AI showed no Curriculum dropdown, a K-12 class read "DepEd K-12 (MELCs) · Set by your school admin" with Coverage, a College class "CHED General Education" with Program. Generate itself was not pressed (no AI key in the isolated stack).

## The admin's Change Password moves into My Profile — 2026-12-10 (same branch)
- [x] Owner: change password belongs in the admin's profile, not on the first page. The header's account menu gains **My Profile**, which opens the My Account card (view-only, Reset Password) and the Change Password form (`routes/admin/ProfilePanel.jsx`); the Home tab now holds only the school's settings (School & Login Prefix, Term End Dates, Curriculum). Not a tab; picking any tab closes it. Not offered to a representative whose school is still pending.
- Verified: `adminHome.test.jsx` and `AccountMenu.test.jsx` rewritten for the new place (4 fail with the source reverted; the menu wiring test that failed on origin/main now passes); admin route tests leave only the 5 failures origin/main already has; build clean. Browser on the emulators as the admin: Home shows only the school cards; the account menu lists My Profile and Sign Out; My Profile shows My Account and Change Password; Home returns to the school settings.

## The admin chooses the curricula, several allowed; teachers never choose — 2026-12-10 (web `feat/admin-curriculum-four`, backend `feat/school-curricula-list`, not merged)
- [~] Owner: "the admin should choose a curriculum not the teachers, and they can choose multiple." Replaces the per-level selects above. The Curriculum card is four checkboxes (DepEd K-12, CHED GE, CHED Professional, No official standard), saved as the list `schools/{id}.curricula` through `PUT /api/admin/school` **(cross-repo)**, which refuses a non-list or an unknown value and drops repeats. An institution teacher's Generate dialog: one chosen shows fixed ("Set by your school admin"); several give a dropdown of only those (owner's pick); none chosen yet shows "Your school admin has not chosen a curriculum yet" and Generate is disabled (owner's pick). A solo teacher keeps the full dropdown. A school saved in the morning's `{ k12, college }` shape reads as its values on both sides. **Not enforced server-side:** `POST /api/syllabus/generate` still takes whatever it is sent.
- Verified: `curriculumCard.test.jsx` (4) and `syllabusSchoolCurriculum.test.jsx` (5), 7 of the 9 fail with the source reverted; backend `tests/smoke_admin.py` (8 curricula checks; the non-list check fails on main's endpoint). Admin and teacher route tests: only the 12 failures origin/main already has; build clean; lint unchanged on the touched files. Browser, against the Auth and Firestore emulators (demo project, fictional school) with this backend branch: as the admin, the card showed four checkboxes and "None chosen yet"; ticking CHED GE and CHED Professional saved the list `[ched_ge, ched_professional]` on the school document; as a teacher of that school, Generate with AI offered only those two (picking CHED Professional showed Program, hid Coverage); with the list emptied, the dialog showed the ask-your-admin note, no curriculum select and a disabled Generate; with only DepEd K-12, it read "DepEd K-12 (MELCs) · Set by your school admin" with Generate enabled. Generate itself was not pressed (no AI key in the isolated stack).

## Quiz deadline per class — 2026-12-12 (branch `feat/quiz-deadline-per-class` in web, mobile and backend, not merged)
- [~] One quiz assigned to several classes can give each class its own deadline. The quiz editor (draft builder and the live Quiz Settings panel) offers **Different deadline per class** under Closes when two or more classes are assigned. Unticked, there is one Closes date, as before. Ticked, Closes is replaced by one date per class (a blank class has no deadline); ticking starts every class on the Closes date already typed. One place sets the deadline, never both (owner, same day: the first version showed Closes and the per-class rows together, which read as redundant). Saved as `closes_at` with an empty map, or `class_deadlines` per class with `closes_at: null` (`deadlineFields`). Changing one class's date writes only that class's entry. Questions, attempts, scoring and every other setting are unchanged, and a quiz without the map reads exactly as before. The student's start gate, due date, Up next and calendar, results released after close, the risk inputs and the publish notice read the student's own class (`classDeadline`); the teacher's Ongoing/Completed tabs read the last class to close; the quiz card says "Deadline differs by class" with each class in its tooltip; Reopen clears a class deadline already passed, as it does the shared one. Unlimited attempts still needs the shared Closes date. Mobile ports the read helpers (`portParity.test.js`). Backend **(cross-repo)**: `class_closes_at()` for the review endpoint's release rule, the class risk indicators and the quiz-published notice. No rules change (ordinary quiz updates have no field list).
- Verified: `classDeadlines.test.js` (18, 11 fail with the library change reverted), per-class parity block in `portParity.test.js`; `npm run test` only the failures main already has; build clean; lint unchanged on the touched files; mobile jest 180/180, vitest only the README test main already fails; backend `tests/test_quiz_class_deadlines.py` (14) plus `test_class_risk_closes_at.py` and `test_class_notifications.py`. **Owed:** the owner's browser pass.

## A quiz can be given to specific students, also after publishing — 2026-12-12 (same branch, web only)
- [~] Owner: "I should be able to edit the quiz also when it's published, assign it to specific students only." The editor and the published Quiz Settings panel gain **Assign To**: everyone in the assigned classes, or **Specific students only**, picked from those classes' rosters (searchable, grouped by class, dropped students left out). Stored in the existing `quizzes.assigned_to` (`'all'` or uids, `lib/quizAssignment.js`), which every reader already honoured — start gate (client and server), Up next, class page, results, publish notice, risk — but nothing let a teacher set. Publishing or saving refuses Specific students with nobody chosen; a student no longer on an assigned class is dropped on save. Changing the list on a published quiz re-sends the publish notice, which the server skips for anyone already told, so only newly added students hear of it. The class record sync scores and counts as not taken only the listed students. The header reads "· N students only". `classNotifications.test.js` now looks for the notice call after the publish write (the settings panel, earlier in the file, also calls it).
- Verified: `quizAssignment.test.js`, `quizAssignTo.test.js` (fails with the screen change reverted); web suites only the failures main already has; build clean; no new lint errors. **Owed:** the owner's browser pass.

## Quiz management redesign — 2026-12-12 (branch `feat/quiz-management-redesign`, web only, not merged)
- [~] Owner: "It looks too generic." Prototyped first (design canvas), then built to it ("follow everything in the artifact", owner, same day), except the Quizzes page header, which stays as it was. **Quizzes list:** count tiles (Open Now, Closing in 48 Hours, Essays to Mark, Drafts) with a line under each (`quizListNotes`); filter pills with counts, search and a class filter; each quiz a row with a status colour and pill (Open, Opens Soon, Closed, Completed, Draft), subject and topic, chips (classes or **No Class Yet**, Deadline Differs by Class, N Students Only, "N Questions · N pts", Unlimited Attempts, N to Mark), one figure with its bar (Submitted x of y while open, Opens In before, Class Average after, **Ready to Publish d of 4** for a draft, `draftReadiness`), the window or last edit, and **Edit Settings / Results** (Results opens the published quiz at its results, `#results`) or **Delete / Continue** for a draft. Progress reads `quiz_attempts` one class at a time (`where('class_id','==',id)`, the shape rule 4 allows, cached 60 s, `hooks/useQuizListAttempts.js`) with the record's own scoring helpers (`lib/quizListStats.js`). "Essays to Mark" counts attempts waiting on essay marking, not single essays. **Generate Questions with AI:** steps 1 Class (searchable picker, `QuizClassPicker.jsx`; the rest stays locked until one is chosen) and 2 What to Ask; Number of Questions is a −/+ stepper from 1 to 30 (the endpoint's clamp); Title Case type chips; **Thinking Levels (Bloom's Taxonomy)** tiles with "N Levels Selected"; Question Split with a bar and −/+ in Manual; notes on question types as a list; the Generate button reads **Choose a Class First** or **Generate N Questions**. The folded "How to get a good draft" block is gone; its guidance sits in each step. Extra Context, the Quiz Bank checkbox and Clear Form are kept. **Quiz editor (draft):** a navy header with the breadcrumb, counts and Preview / Save Draft / Publish Quiz; jump links; six numbered sections (Details, Who Takes It, When It's Open, Attempts & Rules, Results, Questions) with class cards, switch rows, an attempts stepper with **Unlimited Until It Closes**, release choices as tiles, a per-class deadline table; a Bloom's panel ("N of M Tagged", a tile per level that filters the list); each question a folded row (number, type, level, points) that opens into the full editor, four at a time; a side panel with **What a Student Sees**, **Ready to Publish?** (`lib/quizEditorChecks.js`, the same checks Publish makes) and **At a Glance**. The published quiz's page gets the same header. The prototype's per-class deadline timeline was dropped after the browser look (owner: with no Opens date it drew the first class as an empty bar); the table is Class and Closes. **Quiz Password card** rebuilt to the owner's mockup (same day; its own file, `routes/teacher/QuizPasswordCard.jsx`, details in the entry below). Every other field, check and write of the redesign is unchanged. **Not built:** the prototype's "Generate with AI" button inside the editor (adding AI questions to an existing quiz does not exist).
- Verified: `quizListStats.test.js` (16), `quizClassPicker.test.js` (4), `quizListRedesign.test.jsx` (10), `quizEditorChecks.test.js`, `quizEditorRedesign.test.jsx` (12); pins re-pointed only where the wording or layout changed on purpose: `quizzes.test.jsx` (size chip, class chip, No Class Yet, the guide, the level heading, the Generate button), `quizzesWindow.test.jsx` (dialog title, Open pill, row links), `quizzesBloomsMultiSelect.test.jsx`, `quizAddToBank.test.jsx`, `quizAssignTo.test.js`, `quizPublishValidation.test.jsx`, `titleCaseSweepFour.test.js`, `quizEditorLayout.test.js` (draft Opens/Closes row and the attempts stepper). `npm run test` 17 failing in 8 files, none a quiz file, all failing on main; build clean; lint unchanged on the touched files. **Owed:** the owner's browser pass.

## Quiz password: every attempt, a password per class, auto-expire, and the mockup card — 2026-12-12 (web `feat/quiz-management-redesign`, backend and mobile `feat/quiz-deadline-per-class`, not merged, rules NOT deployed)
- [~] Owner: "lets make this" (the Quiz Password mockup), then "Add this three". **Teacher card** (`routes/teacher/QuizPasswordCard.jsx`): a header with an **Active / Expired / Off** pill, what a student meets, an **ON/OFF** switch (saves at once; with no password yet it opens the card and turns on with Save) and a chevron; the password with the eye inside the field, **Copy**, **Generate New** and **Display Fullscreen**; **Security & Class Settings** with **Require Password for Every Attempt**, **Set a Unique Password per Class Section** (a password row per assigned class) and **Auto-Expire Password After** (15 minutes to 4 hours, or Never; shows when entry closes, with **Restart Clock**); **Access Tracking** ("N unlocked · M failed attempts", Refresh, a card per student with Unlocked / Failed / Paused 15 Min, **View Full Log (N)**); and **Cancel Changes**, **Save Password Settings** (sends only what changed, `settingsBody` in `lib/quizPassword.js`; changing a password on a live quiz asks first) and **Display to Class** (the saved password, or each class's, full screen). **Backend (cross-repo):** `PUT /api/quizzes/{id}/password` takes `class_passwords`, `per_class`, `every_attempt`, `expire_minutes`, `restart_expiry`; the unlock uses the class's password when per class, refuses after `expires_at` ("Password entry for this quiz has closed. Ask your teacher."), and on every-attempt quizzes returns `attempt_id`; new `GET /api/quizzes/{id}/pass?class_id=` says whether this sitting needs the password. **Rules:** the attempt create counts a pass only in its own mode, at the current version (the class's when per class, and only in that class), and on every-attempt quizzes only for the attempt id ending in the pass's nonce. **Student (web and mobile):** the start page asks the server first, so a student who already got in is not asked again (unless every attempt), and says when entry has closed; the attempt is created at the returned id. Auto-expire is enforced by Flask only: entry closes, students already in carry on.
- Verified: `quizPassword.test.js` (16), `quizPasswordCard.test.jsx` (13), student `quizPassword.test.jsx` (9), `useAttemptSession.test.js` (+1), mobile `attemptSession.test.ts` (+3); `npm run test:rules` **408/408**, with 6 new cases, and ignoring the nonce or the pass's class in the rule each turns one red; backend `tests/test_quiz_password_settings.py` (breaking expiry, the per-class mode check or `attempt_id` each turns it red) and `test_quiz_password.py`, `test_quiz_submit_access.py`, `test_school_scope_purge.py`, `test_quiz_class_deadlines.py` pass. `npm run test` 17 failing in 8 files, the same as main; build clean; lint unchanged on the touched files; mobile jest 180/180, vitest only the README test main already fails. **Owed:** the rules deploy and the backend release before it works live; a mobile release before anyone turns on every attempt (an older build creates the attempt at a random id, which the rules then refuse; the other two settings work on older builds); the owner's browser pass.
- Review fixes (2026-12-15, backend #54, web #81, mobile #31): a quiz saved with only `class_id` can use per-class passwords (`quizClassIds` / `assigned_classes`); a class with no password of its own (one assigned later) enters with the shared password under its own class version, and the card shows its row as "Uses the shared password" instead of blocking Save; re-sending a password that is already saved no longer bumps a version or restarts auto-expire; a second entry on an every-attempt quiz before that attempt starts keeps the same attempt id; Save no longer sends class passwords hidden by switching per class off; and a Start the database refuses on a password quiz says "The quiz could not start. Enter the password again." with the field back (web and mobile). Not changed: "the settings check still requires a shared closing date" -- the only such check left is the remediation assessment's (`_remediation_settings_problem`), which has one class and cannot carry per-class deadlines; the quiz editor's unlimited-attempts and results checks already read the per-class deadline (`latestDeadline`). *Verified:* backend `test_quiz_password_settings.py` (11 new checks, all failing on the pushed code), the other password, submit, purge and deadline suites; web `quizPassword.test.js` (20), `quizPasswordCard.test.jsx` (14), student `quizPassword.test.jsx` (11), `npm run test:rules` 409/409; mobile `attemptSession.test.ts` (18).

## Phase 8 — After the defense `[ ]` not started
Deliberately not built now. Recorded so it does not get started early:
~~deployment and a real host~~ (**pulled forward 2026-09-14 — the defense requires a
deployed system; the audit and the decisions it waits on are
`../activklass-backend/docs/09-deployment-readiness.md`**); server-side validation parity; splitting the 654 kB main
chunk; retiring the placeholder training data behind the risk model; the lint backlog;
a real account-deletion path (see `OPEN-QUESTIONS.md` §8 — deactivate is the answer for
now, and RA 10173 erasure is the reason it will not stay the answer).

---

## What "done" is not
- **Deployed, but not production-hardened.** Frontend on Vercel, API on Cloud Run
  (`activklass1` — see README's live links); Blaze only for Storage's free allowance,
  seeded pilot data.
- **Not feature-complete.** A capstone demo shows the system working, not every feature
  a school would eventually want.


## T-228 implementation check — 2026-11-02
- [x] Explicit template save and active-template indicator implemented. Saving the
  copy targets its ID; rejected saves report an error without success; other-row
  saves preserve the active selection and sharing scope.
- Local evidence: 218 test files / 2,179 tests pass; production build passes;
  focused 8-test suite passes. Deliberately directing the save to the original ID
  fails the copy-isolation assertion; restoring the code passes.
- Headless Chrome exercised duplicate, load, edit, save and reopen against fixture
  storage (original 40/60, copy 70/30), plus a rejected save. This isolated component
  fixture does not establish full-page styling or production document integrity.
- [ ] Independent teacher-session verification against actual stored templates and
  deployment remain pending. The tester's original data-corruption report is not
  yet resolved by live evidence.

## Risk evidence and attendance sessions — 2026-11-22 (branch `codex/risk-evidence-20261122`, not merged)
- [~] A teacher can cancel a planned meeting, or move it to a make-up date, from the
  attendance page; cancelled and moved-away dates hold no marks and stop counting, a move
  writes both dates in one batch that name each other, and the Whole Term grid labels them.
  Unrecorded meetings are shown as unconfirmed, never read as present or absent.
- [~] The risk inputs the web sends are computed from evidence, not presence: attendance rate
  from recorded marks on held sessions only; quiz average and trend over distinct quizzes
  (best attempt each, zeros kept); and each flagged student shows what the score is based on.
  Directory bands are labelled provisional; the 0.35/0.50 cutoffs and the backend's
  six-input insufficient-data contract (SHA 27bb796) are unchanged.
- Verified locally only: `npm run test` 2641 passed / 3 skipped, `npm run build` clean,
  `npm run test:rules` 285/285 (12 new attendance cases; 8 fail against origin/main rules),
  lint unchanged at 190; browser walk against the local emulators with synthetic data
  (cancel, refused cancel of a recorded day, refused duplicate move, move, recording the
  make-up, term grid). **Not deployed:** the `firestore.rules` change is in the backend
  branch only. Full report: `C:\CAPSTONE\ACTIVKLASS_RISK_EVIDENCE_IMPLEMENTATION_REPORT.md`.

## Final academic policy — 2026-11-22 (same branch, not merged, rules NOT deployed)
- [~] Class `start_date` (required on new classes, legacy classes unchanged) and optional
  `end_date`; the school admin's term-date card now holds default *start* dates the class
  form offers and the teacher confirms. Attendance is teacher-only and every write is an
  audited transaction (`lib/attendanceAudit.js`, immutable `attendance_audit` events; the
  day page and the admin's class row show the history; the admin cannot write). Official
  quiz excusals (`lib/quizExcusals.js`) from the quiz results table, teacher-only, with
  history; excused quizzes leave missing work. Quiz trend orders quizzes by due date and
  has no trend without dates; the period grade reaches the model only with valid graded
  work behind it, and students without a full input set are listed as Insufficient Data
  with their record described. Thresholds, model and the six-input contract unchanged.
- Verified locally only: `npm run test` 2661 passed / 3 skipped, build clean, lint 190,
  `npm run test:rules` 292/292 (17 new cases fail against the 88c6bca rules). No browser
  walk of these screens yet. Full report:
  `C:\CAPSTONE\ACTIVKLASS_FINAL_ACADEMIC_POLICY_IMPLEMENTATION_REPORT.md`.

## Term End Dates by academic calendar — 2026-12-04 (branch `feat/term-dates-by-calendar` in web and backend, not merged)
- [~] The school admin's **Term End Dates & Automatic Archiving** card asks only for the
  terms of the school's `academic_calendar`: Full School Year (DepEd K-12) → School Year
  End; Semestral and Trimestral → 1st Semester, 2nd Semester and Midyear/Summer End
  (trimestral says why — classes cannot be marked a third term yet); no calendar on record
  → all four, as before. A **changed** end date must be today or later and within 2 years,
  and the semester ends must run in order, in the card (`termDatesError`) and in
  `PUT /api/admin/school` **(cross-repo)**. Only the shown dates are sent; a blank one now
  clears the saved date (it used to come back on reload), and a save never writes an empty
  `term_dates` map, which under a merge wiped every date. The card no longer claims that
  classes "still in use with recent activity are kept active" — nothing records that
  activity, so auto-archiving (client-side, when a teacher opens My Classes) ignores it.
- Verified locally only: `npm run test` has the same 29 failures as `main` and none new
  (19 more passing: `validation.test.js` +9, new `termDatesByCalendar.test.jsx` 10);
  build clean; lint unchanged at 192. Backend `tests/smoke_admin.py` +21 checks with
  "today" pinned. Removing the calendar filter, the submit check, the visible-only
  payload, the past-date rule and the blank-clears handling each turned a test red.
  **Owed:** the owner's browser pass — note the local app calls the live API, so the
  server-side checks apply only once the backend branch is deployed.

## Share to Teachers — 2026-12-07 (branch `feat/share-template-to-teachers` in web and backend, not merged)
- [~] **Saved Templates' "Share with school" is replaced by Share to Teachers.** The old
  button was refused for every account made through the app ("Only a teacher who belongs
  to a school can share a template school-wide"): the server read the teacher's school
  from the legacy SQL user, whose school is always the placeholder, never from the
  Firestore profile. Now the owner of a template picks colleagues in a popup (the same
  teachers the Account page's **Your School** card lists, `useSchoolColleagues`), and each
  gets a **copy** as it is now, not a live link. The colleague sees it under **Shared with
  you** on Grade Configuration, and in the teacher bell, with **Save Template** (becomes
  their own private template; a name clash is saved as "Name (from Sender)") or **Decline &
  Remove**. A template already marked school-wide keeps **Make private**. Server half
  **(cross-repo)**: `POST /api/grading-templates/{id}/share`,
  `GET /api/grading-templates/shares`, `POST …/shares/{id}/accept`,
  `DELETE …/shares/{id}`, over a new server-only `grading_template_shares` collection
  (closed to clients by the rules' catch-all, so no rules change); the recipients are
  checked against the Your School rule from the Firestore profile, all or nothing; a
  school purge removes shares sent by or to its staff.
- Verified locally only: new `templateSharing.test.jsx` (15); `npm run test` 20 failures
  in 11 files, the same files that fail on `main`, none touched here; build clean; lint 0
  errors on the touched files. Backend: new `tests/smoke_template_sharing.py` (fails
  against `main`'s `grading.py`), `tests/test_school_scope_purge.py` (+3 documents; fails
  without the `school_scope.py` change), `smoke_grading_templates.py` and
  `smoke_grading.py` unchanged and passing. Browser (owner, 2026-12-07): the popup opened
  on a template and listed the school's teachers with the checkbox and "Share with 1".
  **Owed:** pressing Share end to end — the local app reached the deployed API, which does
  not have the new routes yet, and a local Flask needs the service-account key to verify
  sign-ins. Test share → bell → Save / Decline once the backend branch is deployed.
## Syllabus: View, Drafts and a save-or-discard popup — 2026-12-07 (branch `feat/syllabus-view-and-drafts`, web only, not merged)
- [x] Each syllabus card gains **View**, a read-only page (details, applied classes,
  modules, objectives, MELC codes, materials) with Edit and Delete. A new syllabus, or a
  saved draft, can be kept with **Save as Draft** (`status: 'draft'` on `syllabi/{id}`; no
  `status` reads as published, so nothing migrates). A draft needs no title, is applied to
  no class (ticked classes are stored and applied on Save Syllabus), lists under a
  **Drafts** tab, and is hidden from the Quizzes pages' syllabus lists. Leaving the editor
  with something to lose (Back, Cancel, any link, tab close) asks Keep Editing / Discard /
  Save as Draft, or Save Changes / Discard Changes on a published syllabus, which is never
  offered as a draft. It replaces the T-102 prompt that only covered an unsaved AI draft.
- Verified: `syllabusStatus.test.js`, `syllabusLeave.test.js`,
  `syllabusViewAndDrafts.test.jsx` (38); `npm run test` has the same 22 failures as `main`
  and none new; lint has no new errors; build clean. Browser, by the owner on localhost:
  the Syllabi / Drafts tabs, View on each card and the Save This Syllabus? popup.
## Performance tab opens in about 3 seconds, not 20 — 2026-12-07 (branch `fix/performance-tab-load`, web only, not merged)
- [x] The automatic quiz-score post (`useAutoPostScores`) ran `syncQuizToClassRecord` once
  per quiz, in sequence: each re-read the gradebook, class and roster, rewrote its column
  even when nothing had changed and re-ran `syncEntries` — about 17 round trips per quiz,
  on every visit. `syncClassQuizScores` now does one pass per class: shared reads once,
  quizzes posted side by side, an up-to-date column left alone, `syncEntries` once and only
  if something was written, and no repeat for the same class within 2 minutes
  (`AUTO_POST_FRESH_MS`). Performance reads its data in two parallel rounds, starts the
  quiz list at once and has its own cache key under `['fs-record', classId]`;
  `fetchUsersByIds` sends its 10-id chunks together and `fetchQuizzes` reads quizzes and
  classes together. The Post scores button is unchanged. Record's "N posted just now"
  now counts changed scores only.
- Verified: 20 new tests, each seen failing first; `npm run test` has the same 22 failures
  as `main` and none new; lint clean on the changed files; build clean. Browser, by the
  owner on localhost: MATH101 · 3A's Performance tab loaded in about 3 s (it took 20–22 s).
## At-risk panel: accuracy, subject, severity tiers, View details — 2026-12-08 (web only, owner-approved; replaces the 2026-12-07 "Students to check on" card above)
- [x] The Performance tab's panel is **Predicted at risk · {subject}** with a **Model
  accuracy: 87.25%** pill: held-out accuracy of `risk-rf-v1` on synthetic data, from
  `C:\CAPSTONE\ACTIVKLASS_RISK_MODEL_ACCURACY_REPORT.md`, reproduced twice with identical
  output by `scripts/evaluate_risk_model.py`. It is shown only while the backend reports that
  model version and source; any other model reads "not measured". Students are listed as
  **High risk** (≥ 0.50, the backend flag) in red or **Moderate risk** (0.35–0.50) in amber,
  with the score at two decimals. **Why:** chips hold only the risk factors, grade and quiz
  first; the record counts sit on a muted line under them. Each student links to Scaffold
  Topics for their topic mastery (**View details →**). Not-scored students sit in a
  collapsed list with what is missing. The plain error message (d49754c) is kept. The word
  "provisional" is gone from the app: the Students page badges read High/Moderate/Low risk
  and the Grade Config preview says "not final". No threshold or model change.
- Verified: `PredictedRisk.test.jsx` 15/15 (10 fail against the old panel),
  `studentsRiskBadge.test.jsx`, `PreviewPanel.test.jsx`; `npm run test` on origin/main
  f76c580 has the same 36 failures with and without this change, none new; build clean;
  lint has no new errors. Browser: the panel and badges rendered in headless Chrome with
  synthetic students and the app's built CSS. **Not driven** on the live Performance tab,
  because there the prediction call writes `student_performance` and can send real
  guardians HIGH RISK notifications.

## Institution payment choice, no payment gateway — 2026-12-07 (branch `feat/institution-payment-choice`, not merged, rules NOT deployed)
- [~] A school picks Full Payment or 50% Down Payment in a popup at the end of
  `/register` ("Confirm Registration"; nothing is charged). The Super Admin sees the
  option and the amounts on the request and in the Approve dialog. After approval the
  admin may change the seats or the option on `/pay-to-activate` with no second
  approval, and the Subscribers list shows the new amount. PayMongo is no longer used:
  every Pay button (first payment, the 50% balance, a seat increase, a solo teacher's
  plan, the refund on a declined paid request) confirms in a popup and applies at once.
  An institution's first payment ends with **Confirm**, which signs the admin out to sign
  in again. Institutions get no trial and the hand-copy welcome letter no longer promises
  one; individual accounts keep their 30-day trial. Owner decision 2026-12-06 (backend
  `docs/OPEN-QUESTIONS.md`, DECIDED). **Cross-repo:** the rules accept
  `subscription_requests.payment_option`, and they must be deployed before this web
  change goes live, or every school sign-up is refused.
- Verified locally: `npm run test` 3377 passed / 29 failed (the same 29 tests fail on
  main `cda90b6`), build clean, lint 193 (same findings as main); backend
  `test_no_gateway_payments.py`, `smoke_payments.py`, `test_subscription_payment_checkout.py`
  (83) and `smoke_superadmin.py` all pass. Browser walk against the local emulators with
  synthetic accounts: register → popup → approve → change seats/option → pay → Payment
  Confirmed → sign out; the 50% balance; a school's seat increase; a solo teacher's
  payment and student-seat increase. That walk found and fixed three things: seat
  increases were refused for lack of a Terms acceptance (backend), a solo teacher's
  Add Seats asked for "0 teachers" and was refused (`confirmSeatIncrease`), and the
  health check reported the server down without a payment key (backend). **Owner's own
  browser test, 2026-12-07**, on the same local emulator setup: a school registered with
  20 teachers × 120 students and chose 50% Down Payment in the popup (₱51,000 now of
  ₱102,000); the request screen and the pending banner showed; the Super Admin's Approve
  popup and the Subscribers row (Awaiting Payment) both showed the option, ₱51,000 due now,
  ₱51,000 balance and the ₱102,000 total; the admin's pay page, the Confirm Your
  Subscription popup and "Payment Confirmed" (₱51,000, balance due 6 January 2027, Confirm
  signs out) all worked. **Owed:** the rules deploy.
## A school's representative sees the admin console while waiting for approval — 2026-12-07 (branch `feat/pending-admin-view-only`, not merged)
- [~] Someone who registers an institution used to land in an ordinary **teacher workspace**
  (with a banner saying so) while the ActivKlass team reviewed the request, and carried the
  individual teacher's 30-day trial. Now they are sent to `/admin`, **view only**: the same
  Home, Users, Class Overview and Subscription sections, every action shown disabled, and a
  banner saying the request is with the team and that they become the school's admin once it
  is approved. The teacher portal is closed to them. Their profile stays `role: 'teacher'`
  until the approval promotes them (the rules refuse a self-assigned admin, deliberately), so
  this is a routing rule keyed on `school_request_pending` (`pendingSchoolAdmin`, a fifth gate
  in `ProtectedRoute`), not a role change, and nothing on that screen can write as an admin.
  The panels are static because the school does not exist until approval; the real tabs read
  its users, classes and subscription. An institution requester's profile no longer gets
  `subscription_status: 'trial'` / `trial_ends_at` at registration; profiles created before
  this keep theirs (nothing reads them for a pending school).
- Verified locally: new tests for the helper, the gate (including `/` and the unchanged
  teacher and admin paths), the view-only panels (every button disabled) and the register
  profile shape (each watched fail first); `npm run test` 29 failed, the same 29 that fail on
  `main`; build clean; lint unchanged in the files touched. **Owed: the owner's browser test**
  (register an institution, sign in before approval, then approve and sign in again).
- Left as is: `teacher/account.jsx` still has a "request is still being reviewed" line for a
  pending school on its payment card; a pending requester can no longer reach that page.
## Edit Remediation as a two-pane step dialog — 2026-12-04 (branch `feat/remediation-editor-two-pane`, not merged)
- [~] The Edit Remediation popup on Scaffold Topics is a step list (How to build / What
  students get / Why and who, each with a status line) beside one panel, with a fixed
  footer that always shows Save draft / Save & publish and why publishing is held back.
  Edit steps carry a live "What students see" preview; Why this review is suggested is a
  student list beside a per-question table, one heading row per quiz and topic; Who
  receives it marks students with recorded gaps on the topic as Flagged and lists them
  first. Presentation only for all of that: same handlers, same saved fields, same publish
  rules. Web only — no Firestore, rules, Flask or mobile change.
- [~] **The Enable Five-Stage Scaffold switch works both ways** (owner decision 2026-12-04;
  it only ever turned on before). Switching a *published* five-stage plan off asks first —
  re-publishing it clears students' unlocked stages and withdraws the stage quizzes, and
  the server refuses while a student is mid-quiz; a draft switches without asking. Stage
  text is kept for switching back on. Autosave now records the off state as it already did
  the on state, because the apply endpoint checks the plan's *saved* mode, and Apply
  flushes autosave first. The five-stage Reassessment left linked after switching off is
  no longer offered as the practice quiz: the server refuses it at publish, so the editor
  now says so and holds Save & publish (`isFiveStageQuiz` in `practiceQuizBlocker`).
- Verified locally only: editor and remediation tests 53/53, including
  `remediationEditorLayout.test.jsx` (8) and `remediationScaffoldSwitch.test.jsx` (5),
  which press the real switch; removing the confirmation, the off-state autosave and the
  five-stage-quiz check each turned a test red. `npm run test` has the same 29 failures as
  `main` and no new ones; build clean; lint unchanged. Rendered with sample data and the
  built CSS in a browser at 1440 and 820 wide. **Owed:** a signed-in click-through on a
  throwaway plan — switch a published five-stage plan off, generate and apply a practice
  quiz, re-publish, switch back on — since the local app writes to the live project.
## At-risk panel: shorter list, level filters and a View popup — 2026-12-08 (branch `feat/at-risk-panel-redesign`, web only, not merged; owner's mock-up)
- [~] The Performance tab's forecast panel moves up, straight under Grade Distribution and
  Component Averages. It is now **At-risk students** ("Forecast from attendance, quizzes,
  and missing work"), the subject is gone from the title, and the accuracy pill stays,
  smaller. Each student is one row: name, ID number, one plain line (up to three factors in
  the backend's order, e.g. "Attendance 44% · 4 missing items · Quiz scores dropping"; the
  grade is left for the popup), the score in the level's colour (e.g. 75.78%), a
  **High / Moderate / Low** badge and **View**. Filter
  buttons **All · High · Moderate · Low** carry counts; All is High plus Moderate, and
  low-risk students (under 0.35) now show under Low. **View** opens the shared Modal with
  the level and score, the current grade, **Why** and **Records** as lists, the early-guide
  warning, and **Open topic mastery →** (the old View details link). The not-scored list
  reads "N students don't have enough records yet". Levels, thresholds, model and inputs
  unchanged; the wording and levels live in `lib/riskPanel.js`.
- Verified: `riskPanel.test.js` (11), `PredictedRiskDetails.test.jsx` (9),
  `PredictedRisk.test.jsx` (rewritten for the new layout), `performanceRiskPlacement.test.js`
  (2), each seen failing first; `npm run test` has the same 19 failures as main 499d3c7 and
  none new; lint clean on the changed files; build clean. **Owed:** the owner's browser pass.
## Performance tab: the owner's layout guide — 2026-12-08 (branch `feat/performance-layout-guide`, web only, not merged)
- [~] New order: header and period, the four summary cards, **At-Risk Students**, then
  **Below Very Satisfactory** beside **Top Performers**, then Grade Distribution and Component
  Averages at the bottom. The Below VS summary card is replaced by an **At-Risk Students** card
  (red tint, e.g. "3 · 1 high · 1 moderate · 1 low", follows the period); it and the section
  call `useClassRisk` with the same arguments, so they share one request and never disagree.
  Levels follow the guide: listed at 50% or more, **Low 50–64, Moderate 65–79, High 80+**,
  sorted High → Moderate → Low (`summarizeRisk` in `lib/riskPanel.js`); students without
  enough records stay out of the counts. The percentage stays on each row (owner). Reasons are
  plain, e.g. "Absent 3 of 5 sessions" (the attendance evidence now carries present / late /
  absent). A student also on Below VS is tagged "Also below VS". The Below VS list now says
  "grades already marked, not a forecast". The tooltip and the coverage line drop "model
  score", "uncalibrated" and "insufficient data". The Records line no longer counts a quiz
  twice when its scores were posted to the class record (`workEvidence` skips a column whose
  `source_quiz_id` is a listed quiz — display only; the backend computes its own rate). Kept
  from b217a0e: the early-guide note on the panel, rows that wrap on a phone, popup bullets.
  Model, thresholds sent to the backend and inputs unchanged. **Not changed:** the Students
  page still bands at 0.35 / 0.50. The early-guide note and the Students page badge no longer
  say the forecast uses sample data or an uncalibrated model (owner: misleading).
- Verified: `riskPanel.test.js`, `riskSignals.test.js` (+2), `useClassRisk.evidence.test.js`,
  `PredictedRisk.test.jsx`, `PredictedRiskDetails.test.jsx` (one student per level plus
  not-flagged and not-scored), `performanceRiskPlacement.test.js` (order),
  `performanceRiskTooltip.test.jsx`, `performanceScale.test.jsx`, the page ones seen failing
  first; `npm run test` has the same 19 failing tests as main 9e92afa and none new (the two
  rules files that timed out under load pass alone, 375/375); lint clean on the changed files;
  build clean. **Owed:** the owner's browser pass.

## Registration names what is taken on its own step — 2026-12-10 (web + backend, not committed)
- [~] **School Year** on step 3 is no longer chosen: it is the school year in progress through the
  next (`currentSchoolYearStart`), greyed out and read-only. **Already taken is named on the step
  that asked for it:** step 2 refuses a phone already on an account, step 3 a taken abbreviation and,
  for an Institution, a school already on ActivKlass or waiting in a pending request (approval's own
  rule — same normalized name, same campus or no campus on either side), step 4 an email that is
  already a sign-in. Each warning is short and direct (owner): "Phone number is already taken.", "Abbreviation is already taken.", "School is already registered.", "Email is already taken.", "Seats must be whole numbers." The submit-time checks are unchanged, and
  a pre-check that cannot get an answer lets the person through. **Seat counts are whole numbers**
  (`wholeSeats` in `lib/validation.js`; "." and "e" are refused in the box; the last step re-checks).
  Cross-repo: `POST /api/auth/register/school-registered` and `/register/email-in-use` (yes/no only;
  email shares the phone check's per-IP limit). *Verified:* `registerStepChecks.test.jsx` (14; each
  of three deliberate breaks turned a test red), `register.test.jsx` (old pins re-pointed),
  `validation.test.js`; backend `tests/smoke_registration_prechecks.py` (fails without the
  endpoints); full web suite has no failures outside files that already failed. Browser, local site
  against a local backend on live data: a known-used phone stopped step 2, "San Roque National High
  School" stopped step 3, a new school and free email reached the seats step, "25.7" typed held 25.
  No account was created. **Owed:** a taken email in the browser (no known address was read);
  the backend release.

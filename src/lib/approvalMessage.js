/**
 * The message a school receives when its access request is approved.
 *
 * Sent automatically now (T-69's Gmail sender, reused server-side in
 * app/api/superadmin.py -- cross-repo): approving a request emails this
 * same letter without a click. This copy is what the console still renders
 * for a superadmin to read, copy, or resend by hand when the automatic send
 * fails or an older approval needs a second copy -- so it has to carry
 * everything the school needs to get in and get started on its own, same as
 * when it was the only path (owner's decision, 2026-08-30, superseded).
 *
 * Pure: no Firestore, no window. Callers pass the sign-in URL so the same
 * text is right on a forwarded port and on a real host.
 */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/* "29 September 2026" -- spelled out by hand rather than through toLocale-
   DateString, whose en-PH output differs between browsers and Node, and a
   date in a letter should read the same on every machine that copies it. */
function fmtDate(value) {
  const d = value?.toDate?.() ?? (value instanceof Date ? value : value ? new Date(value) : null)
  if (!d || Number.isNaN(d.getTime())) return null
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

function n(v) {
  return Number(v ?? 0).toLocaleString('en-PH')
}

/**
 * @param {object} p
 * @param {string} p.schoolName
 * @param {string} [p.campus]
 * @param {string} [p.firstName]   the admin's first name, for the greeting
 * @param {string} p.email         what they sign in with
 * @param {number} p.teacherSeats
 * @param {number} p.studentSeats
 * @param {Date|{toDate:Function}|string|null} [p.trialEndsAt]
 * @param {string} [p.status]       the subscription's status
 * @param {string} p.signInUrl
 * @returns {{ subject: string, body: string }}
 */
export function approvalMessage({
  schoolName,
  campus,
  firstName,
  email,
  teacherSeats,
  studentSeats,
  trialEndsAt,
  status,
  signInUrl,
}) {
  const school = campus ? `${schoolName}, ${campus}` : schoolName
  const until = fmtDate(trialEndsAt)
  /* Owner decision 2026-12-06: an institution has no free trial. Approval
     leaves the school `approved_unpaid` with no trial end, and the admin pays
     after signing in -- the same thing the server's own approval email says.
     Only a school approved before that, which really carries a trial end,
     is still told about its trial. */
  const trialLine = until
    ? `Your first 30 days are free, until ${until}. We will send the invoice for the school year before then; nothing is due today.`
    : status === 'active'
      ? 'Your payment for the school year is on file.'
      : 'There is no free trial. Sign in to check your seats and the payment option you chose (you can still change either one), then confirm the payment to activate your school. Nothing is charged until you do.'

  const subject = `Your ActivKlass school account is ready — ${schoolName}`
  const body = [
    `Hi ${firstName || 'there'},`,
    '',
    `Good news: ${school} has been approved on ActivKlass, and your account is now its admin.`,
    '',
    `Sign in: ${signInUrl}`,
    `Email: ${email}`,
    'Password: the one you chose when you registered.',
    '',
    `Your plan: ${n(teacherSeats)} teacher seats and ${n(studentSeats)} student seats. ${trialLine}`,
    '',
    'First steps once you are in:',
    '1. Set your school’s login prefix (Users tab, "Login prefix" card). Every teacher and student login starts with it.',
    // Audit F-03: this used to name the starting password in full. The mail
    // goes out over SMTP to an address we have not verified, and the same
    // sentence is mirrored in the backend's own template
    // (services/email_templates.py) -- so the credential every provisioned
    // teacher starts on was published to anyone who saw the message. The
    // admin is shown it in the app when they create the account; the mail
    // only has to say that it exists.
    '2. Add your teachers, one at a time or from a file. Each gets a login of prefix-last 6 digits of their employee ID, plus a starting password the app shows you once when the account is created, which they change on first sign-in.',
    '3. Add students the same way, using the last 6 digits of the LRN (or student number for college).',
    '',
    'Reply to this email if anything does not look right.',
    '',
    '— The ActivKlass team',
  ].join('\n')

  return { subject, body }
}

/**
 * The message a teacher receives after being absorbed into a school's
 * subscription (T-71).
 *
 * The one thing this letter has to be completely unambiguous about: the
 * teacher's old email sign-in STOPS WORKING the moment the batch runs --
 * Firebase Auth holds one email per account, and this move renamed it to
 * the issued login. Everything else about their account is unchanged: same
 * password, same classes, same quizzes, same records. Getting this wrong in
 * either direction is bad -- understating it locks someone out with no
 * warning, overstating it (implying data was touched) worries a teacher
 * about students and grades that were never at risk.
 *
 * @param {object} p
 * @param {string} p.schoolName
 * @param {string} [p.firstName]     for the greeting
 * @param {string} p.loginId         the new issued login, e.g. "ucb-123456"
 * @param {string} p.oldEmail        what they used to sign in with
 * @param {string} p.signInUrl
 * @returns {{ subject: string, body: string }}
 */
export function absorbMessage({ schoolName, firstName, loginId, oldEmail, signInUrl }) {
  const subject = `Your ActivKlass sign-in has changed — ${schoolName}`
  const body = [
    `Hi ${firstName || 'there'},`,
    '',
    `${schoolName} has added you to its ActivKlass subscription. Every class, quiz, syllabus and record you already have is still yours -- nothing about your work was touched.`,
    '',
    `Sign in: ${signInUrl}`,
    `Login: ${loginId}`,
    'Password: the one you already use. We did not change it.',
    '',
    `Your old sign-in, ${oldEmail}, stops working from now on -- an account can only hold one sign-in address, and this is the new one. Use ${loginId} instead.`,
    '',
    'Reply to this email if anything does not look right.',
    '',
    '— The ActivKlass team',
  ].join('\n')

  return { subject, body }
}

/**
 * The message a self-registered teacher receives when their ID check passes.
 *
 * Sent automatically now, the same way as the school notice above, but a
 * different letter, because a solo teacher arrives differently: nobody
 * issued them anything. They made the account and chose the password
 * themselves and have been sitting on /pending-verification since, so the
 * two questions this has to answer are "am I in?" and "what do I sign in
 * with?" -- and the answer to the second is nothing new. Saying so
 * explicitly is the point: the schools letter can talk about credentials we
 * created, and this one must not, or a teacher goes looking for a password
 * that was never sent.
 *
 * @param {object} p
 * @param {string} [p.firstName]  for the greeting
 * @param {string} p.email        what they registered with, and sign in with
 * @param {Date|{toDate:Function}|string|null} [p.trialEndsAt]
 * @param {string} p.signInUrl
 * @returns {{ subject: string, body: string }}
 */
export function teacherApprovalMessage({ firstName, email, trialEndsAt, signInUrl }) {
  const until = fmtDate(trialEndsAt)
  const trialLine = until
    ? `Your first 30 days are free, until ${until}. Nothing is due today; we will send the invoice before then.`
    : 'Your first 30 days are free. Nothing is due today; we will send the invoice before then.'

  const subject = 'Your ActivKlass account is verified'
  const body = [
    `Hi ${firstName || 'there'},`,
    '',
    'We have checked the ID you sent us, and your ActivKlass account is now open.',
    '',
    `Sign in: ${signInUrl}`,
    `Email: ${email}`,
    'Password: the one you chose when you registered. We did not change it, and there is no activation link to click.',
    '',
    trialLine,
    '',
    'First steps once you are in:',
    '1. Create your first class on the Classes page -- subject, section, and school year.',
    '2. Add your students on the Students page, one at a time or from a file. Each one gets a login and a starting password for you to hand out.',
    '3. Set up the gradebook for that class before you enter any scores.',
    '',
    'The question bank stays locked during the free trial; everything else is open.',
    '',
    'Reply to this email if anything does not look right.',
    '',
    '— The ActivKlass team',
  ].join('\n')

  return { subject, body }
}

import { Clock } from '@/components/icons'
import Button from '@/components/ui/Button'
import { Panel } from '@/components/ui/Card'
import { ink, goldDeep, muted, faint, navy } from '@/theme'

/**
 * What a school's representative sees while the ActivKlass team is still
 * reviewing their request: the admin console, view only.
 *
 * Their profile is still role 'teacher' until the approval promotes them
 * (firestore.rules refuse a self-assigned admin), and the school itself does
 * not exist yet, so there is nothing to read and nothing they could write.
 * That is why this is a set of static panels rather than the real tabs: the
 * real ones query the school's users, classes and subscription, which are
 * not there before approval. Every action is shown, disabled, so the person
 * can see what the console will let them do. The gate is
 * `pendingSchoolAdmin` (lib/schoolStatus.js), applied in ProtectedRoute.
 */

/** The notice at the top of every tab. */
export function PendingApprovalBanner({ profile }) {
  const school = profile?.teaching_school_name || 'your school'
  return (
    <div
      role="status"
      className="mb-5 flex items-start gap-3"
      style={{ padding: '12px 16px', borderRadius: 12, background: 'rgba(245,197,24,0.16)', border: '1px solid rgba(245,197,24,0.45)' }}
    >
      <span style={{ display: 'inline-grid', placeItems: 'center', width: 30, height: 30, borderRadius: 9, background: 'rgba(245,197,24,0.28)', color: goldDeep, flexShrink: 0 }}>
        <Clock className="h-4 w-4" />
      </span>
      <div style={{ lineHeight: 1.45 }}>
        <p style={{ fontSize: 13.5, fontWeight: 700, color: ink, margin: 0 }}>
          Your request to set up {school} is with the ActivKlass team.
        </p>
        <p style={{ fontSize: 13, color: muted, margin: '2px 0 0' }}>
          You can look around, but nothing here works yet. You become the school&apos;s admin once it&apos;s approved.
        </p>
      </div>
    </div>
  )
}

function Empty({ children }) {
  return <p style={{ fontSize: 13.5, color: muted, margin: 0, lineHeight: 1.55 }}>{children}</p>
}

function Row({ label, children }) {
  return (
    <div style={{ display: 'flex', gap: 16, padding: '8px 0', borderBottom: '1px solid rgba(14,42,92,0.06)', fontSize: 13.5 }}>
      <span style={{ width: 150, color: faint, flexShrink: 0 }}>{label}</span>
      <span style={{ color: ink, fontWeight: 600 }}>{children}</span>
    </div>
  )
}

const PANELS = {
  home: ({ profile }) => {
    const name = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ')
    return (
      <Panel title="Your Account" sub="This is what ActivKlass has on file for you.">
        {name ? <Row label="Name">{name}</Row> : null}
        {profile?.email ? <Row label="Email">{profile.email}</Row> : null}
        <Row label="School">{profile?.teaching_school_name || '—'}</Row>
        <Row label="Status">Waiting for approval</Row>
      </Panel>
    )
  },
  users: () => (
    <Panel
      title="Users"
      sub="Create, upload, enable and disable accounts."
      action={
        <span style={{ display: 'inline-flex', gap: 8 }}>
          <Button size="sm" variant="ghost" disabled>Upload Users</Button>
          <Button size="sm" disabled>Add User</Button>
        </span>
      }
    >
      <Empty>
        No users yet. Once your school is approved, you create the teacher and student accounts here,
        one at a time or from a file.
      </Empty>
    </Panel>
  ),
  classes: () => (
    <Panel title="Class Overview" sub="All classes, records and school statistics.">
      <Empty>
        No classes yet. Once your school is approved and your teachers create classes, every class,
        its records and the school-wide statistics appear here.
      </Empty>
    </Panel>
  ),
  subscription: () => (
    <Panel title="Subscription" sub="Plan, seat usage and storage.">
      <Empty>
        Your plan and seats are set up after approval. You then check the seats and the payment option
        you chose when you registered, and pay to activate your school.
      </Empty>
      <div style={{ marginTop: 14 }}>
        <Button size="sm" disabled style={{ color: navy }}>Pay for This School Year</Button>
      </div>
    </Panel>
  ),
}

export default function PendingAdminPreview({ tab, profile }) {
  const Panelled = PANELS[tab] ?? PANELS.home
  return (
    <>
      <PendingApprovalBanner profile={profile} />
      <Panelled profile={profile} />
    </>
  )
}

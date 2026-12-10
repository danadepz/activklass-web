import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '@/context/useAuth'
import { Lock } from '@/components/icons'
import Button from '@/components/ui/Button'
import { navy, gold, cream, faint, sansFamily as sans, serif } from '@/theme'
import AccountMenu from './AccountMenu'
import UsersTab from './UsersTab'
import ClassesTab from './ClassesTab'
import SubscriptionTab from './SubscriptionTab'
import HomeTab from './HomeTab'
import ProfilePanel from './ProfilePanel'
import PendingAdminPreview from './PendingAdminPreview'
import { pendingSchoolAdmin, schoolApprovedUnpaid } from '@/lib/schoolStatus'

/**
 * Admin console.
 *
 * Covers the Admin column of the module list: User Management (create, bulk
 * upload, enable/disable) and Class Oversight (all classes, class records,
 * school-wide statistics), with CSV export on both tables.
 *
 * Subscription Management covers plan status, seat usage and storage. Seat
 * usage is counted live from the users collection; nothing is enforced.
 */
const TABS = [
  { key: 'home', label: 'Home', hint: 'Your school’s settings' },
  { key: 'users', label: 'Users', hint: 'Create, upload, enable and disable accounts' },
  { key: 'classes', label: 'Class Overview', hint: 'All classes, records and school statistics' },
  { key: 'subscription', label: 'Subscription', hint: 'Plan, seat usage and storage' },
]

export default function AdminPage() {
  const { profile, school, isSuperAdmin } = useAuth()
  const preview = pendingSchoolAdmin(profile)
  // Approved but not yet paid for the year: everything but Subscription is
  // shown greyed out and locked, pointing there to pay (owner, 2026-12-10).
  const locked = !preview && schoolApprovedUnpaid(school, isSuperAdmin)
  // A PayMongo seat-increase checkout returns to /admin?tab=subscription --
  // read once on mount so that lands on the Subscription tab instead of the
  // Users default, which would never mount SubscriptionTab to poll the
  // pending payment. Not a full URL-synced tab system -- clicking a tab
  // afterward does not write the URL, same as before this.
  const [searchParams] = useSearchParams()
  const [tab, setTabRaw] = useState(() => {
    const requested = searchParams.get('tab')
    return TABS.some((t) => t.key === requested) ? requested : 'home'
  })
  const active = TABS.find((t) => t.key === tab) ?? TABS[0]
  // My Profile (2026-12-10, owner): the admin's own account and Change
  // Password, opened from the account menu -- not a tab, not on Home.
  const [showProfile, setShowProfile] = useState(false)

  // F-2: scroll to top when switching tabs so the new panel starts in view
  const setTab = (key) => {
    setShowProfile(false)
    setTabRaw(key)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // ref for the tab panel so the active tabpanel is correctly associated
  const panelId = (key) => `admin-panel-${key}`
  const tabId = (key) => `admin-tab-${key}`
  // Keep the scrollbar track present on every tab. Tabs differ in height, so
  // without this the scrollbar appears and disappears as you switch and the
  // whole bar (title, account menu, tabs) jumps sideways by its width.
  useEffect(() => {
    const root = document.documentElement
    const before = root.style.overflowY
    root.style.overflowY = 'scroll'
    return () => { root.style.overflowY = before }
  }, [])
  return (
    <div style={{ minHeight: '100vh', background: cream, fontFamily: sans }}>
      {/* Title bar and sub navbar stay pinned while the page scrolls. */}
      <div style={{ position: 'sticky', top: 0, zIndex: 30 }}>
      <header style={{ background: navy, color: cream, padding: '12px 28px', position: 'relative' }}>
        {/* T-184 (andecobs-293): navy edge-to-edge filler beside the header;
            absolutely positioned inside it so it tracks the header's own box
            and scrolls away with it. */}
        <div aria-hidden="true" style={{ position: 'absolute', top: 0, bottom: 0, right: -24, width: 24, background: navy, pointerEvents: 'none' }} />
        {/* 1440 (was 1100): the Users table's seven columns did not fit at
            1100 and scrolled sideways. Header, sub navbar and main share the
            width so their edges line up. */}
        <div style={{ maxWidth: 1440, margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ ...serif, fontSize: 32, lineHeight: 1.1 }}>
            ActivKlass <span style={{ color: gold }}>School Admin</span>
          </div>
          {/* Who is signed in, and Sign Out inside its menu. */}
          <div style={{ marginRight: -16 }}>
            <AccountMenu profile={profile} onProfile={preview ? undefined : () => { setShowProfile(true); window.scrollTo({ top: 0 }) }} />
          </div>
        </div>
      </header>

      {/* Sub navbar: the console's sections live here, so a new section is one
          more entry in TABS and the title bar above never has to change. */}
      <nav aria-label="Admin sections" style={{ background: '#FFFFFF', borderBottom: '1px solid rgba(14,42,92,0.08)', padding: '0 28px' }}>
        <div
          role="tablist"
          aria-label="Admin sections"
          style={{ maxWidth: 1440, margin: '0 auto', display: 'flex', gap: 4, overflowX: 'auto' }}
        >
          {TABS.map((t) => {
            const on = !showProfile && t.key === tab
            const tabLocked = locked && t.key !== 'subscription'
            return (
              <button
                key={t.key}
                role="tab"
                id={tabId(t.key)}
                aria-selected={on}
                aria-controls={panelId(t.key)}
                onClick={() => setTab(t.key)}
                className="whitespace-nowrap transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#1E6FB0]"
                style={{
                  padding: '13px 16px 11px', fontSize: 14, fontWeight: 700, fontFamily: sans,
                  color: tabLocked ? '#A3AEC4' : on ? navy : '#5B6B8C',
                  background: 'transparent', border: 'none', cursor: 'pointer',
                  borderBottom: on ? `3px solid ${gold}` : '3px solid transparent',
                  display: 'inline-flex', alignItems: 'center', gap: 6,
                }}
              >
                {tabLocked && <Lock className="w-3.5 h-3.5" aria-label="Locked" />}
                {t.label}
              </button>
            )
          })}
        </div>
      </nav>
      </div>

      <main style={{ maxWidth: 1440, margin: '0 auto', padding: '22px 24px 60px' }}>
        {showProfile && (
          <>
            <p style={{ fontSize: 13, color: faint, margin: '0 0 18px' }}>Your account and the password you sign in with</p>
            <ProfilePanel />
          </>
        )}
        {!showProfile && <p style={{ fontSize: 13, color: faint, margin: '0 0 18px' }}>{active.hint}</p>}
        {!showProfile && TABS.map((t) => (
          <div
            key={t.key}
            role="tabpanel"
            id={panelId(t.key)}
            aria-labelledby={tabId(t.key)}
            hidden={tab !== t.key}
          >
            {/* A representative whose school is not approved yet gets the
                same sections, view only: the real tabs read a school that
                does not exist until the approval. */}
            {preview && tab === t.key && <PendingAdminPreview tab={t.key} profile={profile} />}
            {!preview && tab === t.key && t.key === 'subscription' && <SubscriptionTab />}
            {!preview && tab === t.key && t.key !== 'subscription' && (
              locked
                ? <LockedPanel schoolName={school?.name} onGo={() => setTab('subscription')}>{panelFor(t.key)}</LockedPanel>
                : panelFor(t.key)
            )}
          </div>
        ))}
      </main>
    </div>
  )
}

function panelFor(key) {
  if (key === 'home') return <HomeTab />
  if (key === 'users') return <UsersTab />
  if (key === 'classes') return <ClassesTab />
  return null
}

/* The real tab, greyed out and inert under a card that sends the admin to
   Subscription. Workflow lock, not security -- firestore.rules decide access. */
function LockedPanel({ schoolName, onGo, children }) {
  return (
    <div style={{ position: 'relative', minHeight: 420 }}>
      <div
        inert
        aria-hidden="true"
        style={{ opacity: 0.45, filter: 'grayscale(1)', pointerEvents: 'none', userSelect: 'none', maxHeight: '70vh', overflow: 'hidden' }}
      >
        {children}
      </div>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: 72 }}>
        <div
          role="status"
          style={{
            background: '#FFFFFF', border: '1px solid rgba(14,42,92,0.12)', borderRadius: 16,
            boxShadow: '0 12px 40px rgba(14,42,92,0.16)', padding: '26px 28px', maxWidth: 440, textAlign: 'center',
          }}
        >
          <Lock className="w-7 h-7" style={{ color: navy, margin: '0 auto 10px' }} aria-hidden="true" />
          <div style={{ ...serif, fontSize: 22, color: navy, marginBottom: 8 }}>Your Dashboard Is Locked</div>
          <p style={{ fontSize: 14, color: '#5B6B8C', lineHeight: 1.5, margin: '0 0 18px' }}>
            {schoolName ?? 'Your school'} is approved. Pay for the school year on the Subscription
            page to unlock it for you and everyone you add.
          </p>
          <Button onClick={onGo}>Go to Subscription</Button>
        </div>
      </div>
    </div>
  )
}

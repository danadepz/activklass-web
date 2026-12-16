import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '@/context/useAuth'
import { BarChart, ChevronLeft, ChevronRight, Lock, School, ShieldCheck, Users, X } from '@/components/icons'
import Button from '@/components/ui/Button'
import { navy, navyDeep, gold, cream, ink, faint, line, sansFamily as sans, serif } from '@/theme'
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
 *
 * Layout (2026-12-16, owner): a navy sidebar holds the sections -- it folds to
 * icons on a desktop and slides in as a drawer on a narrow screen -- and a
 * light banner above the page names the section, the school and the account.
 */
const TABS = [
  { key: 'home', label: 'Home', hint: 'Your school’s settings', Icon: School },
  { key: 'users', label: 'Users', hint: 'Create, upload, enable and disable accounts', Icon: Users },
  { key: 'classes', label: 'Class Overview', hint: 'All classes, records and school statistics', Icon: BarChart },
  { key: 'subscription', label: 'Subscription', hint: 'Plan, seat usage and storage', Icon: ShieldCheck },
]

const COLLAPSED_KEY = 'ak-admin-sidebar-collapsed'

function readCollapsed() {
  try { return window.localStorage.getItem(COLLAPSED_KEY) === '1' } catch { return false }
}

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
  // Desktop: the sidebar folds to icons, remembered across visits.
  // Narrow screens: it is a drawer, closed until the menu button opens it.
  const [collapsed, setCollapsedRaw] = useState(readCollapsed)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const setCollapsed = (next) => {
    setCollapsedRaw(next)
    try { window.localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0') } catch { /* private mode */ }
  }

  // F-2: scroll to top when switching tabs so the new panel starts in view
  const setTab = (key) => {
    setShowProfile(false)
    setTabRaw(key)
    setDrawerOpen(false)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // ref for the tab panel so the active tabpanel is correctly associated
  const panelId = (key) => `admin-panel-${key}`
  const tabId = (key) => `admin-tab-${key}`

  // Up / Down (and Home / End) move between sections, as a vertical tablist should.
  const onTabKey = (e) => {
    const keys = TABS.map((t) => t.key)
    const at = keys.indexOf(tab)
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: keys.length - 1 }[e.key]
    if (next === undefined) return
    e.preventDefault()
    const key = keys[(next + keys.length) % keys.length]
    setTab(key)
    document.getElementById(tabId(key))?.focus()
  }

  // Keep the scrollbar track present on every tab. Tabs differ in height, so
  // without this the scrollbar appears and disappears as you switch and the
  // whole page jumps sideways by its width.
  useEffect(() => {
    const root = document.documentElement
    const before = root.style.overflowY
    root.style.overflowY = 'scroll'
    return () => { root.style.overflowY = before }
  }, [])

  // The drawer closes on Escape.
  useEffect(() => {
    if (!drawerOpen) return undefined
    const onKey = (e) => { if (e.key === 'Escape') setDrawerOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawerOpen])

  const schoolName = school?.name ?? (preview ? 'Awaiting approval' : 'Your school')
  const title = showProfile ? 'My Profile' : active.label
  const hint = showProfile ? 'Your account and the password you sign in with' : active.hint

  return (
    <div style={{ minHeight: '100vh', background: cream, fontFamily: sans, display: 'flex' }}>
      {/* Narrow screens: a dimmed backdrop behind the open drawer. */}
      {drawerOpen && (
        <div
          aria-hidden="true"
          onClick={() => setDrawerOpen(false)}
          className="fixed inset-0 z-40 lg:hidden"
          style={{ background: 'rgba(6,24,64,0.45)' }}
        />
      )}

      <aside
        className={[
          'fixed inset-y-0 left-0 z-50 flex flex-col transition-[transform,width] duration-200 ease-out',
          'lg:sticky lg:top-0 lg:z-30 lg:h-screen lg:translate-x-0',
          drawerOpen ? 'translate-x-0' : '-translate-x-full',
          collapsed ? 'w-[264px] lg:w-[76px]' : 'w-[264px]',
        ].join(' ')}
        style={{ background: `linear-gradient(180deg, ${navy} 0%, ${navyDeep} 100%)`, color: cream, flexShrink: 0 }}
      >
        {/* Brand */}
        <div
          className={collapsed ? 'lg:justify-center lg:px-0' : ''}
          style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '20px 18px 18px', minHeight: 76 }}
        >
          <span aria-hidden="true" style={{
            width: 40, height: 40, borderRadius: 10, background: gold, color: navy, flexShrink: 0,
            display: 'grid', placeItems: 'center', ...serif, fontSize: 17, letterSpacing: '-0.02em',
          }}>
            AK
          </span>
          <div className={collapsed ? 'lg:hidden' : ''} style={{ minWidth: 0, flex: 1 }}>
            <div style={{ ...serif, fontSize: 19, lineHeight: 1.1 }}>ActivKlass</div>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', color: gold, marginTop: 3 }}>
              School Admin
            </div>
          </div>
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            aria-label="Close menu"
            className="lg:hidden rounded-md p-1.5 transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C518]"
            style={{ background: 'transparent', border: 'none', color: cream, cursor: 'pointer' }}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* The school this console runs */}
        <div className={collapsed ? 'lg:hidden' : ''} style={{ padding: '0 14px 14px' }}>
          <div style={{ background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.10)', borderRadius: 10, padding: '10px 12px' }}>
            <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', opacity: 0.6 }}>School</div>
            <div style={{ fontSize: 13.5, fontWeight: 600, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={schoolName}>
              {schoolName}
            </div>
          </div>
        </div>

        {/* The console's sections: a new section is one more entry in TABS. */}
        <nav aria-label="Admin sections" style={{ flex: 1, overflowY: 'auto', padding: '4px 10px' }}>
          <div className={collapsed ? 'lg:hidden' : ''} style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', opacity: 0.55, padding: '6px 10px 8px' }}>
            Menu
          </div>
          <div role="tablist" aria-label="Admin sections" aria-orientation="vertical" onKeyDown={onTabKey} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {TABS.map((t) => {
              const on = !showProfile && t.key === tab
              const tabLocked = locked && t.key !== 'subscription'
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  id={tabId(t.key)}
                  aria-selected={on}
                  aria-controls={panelId(t.key)}
                  tabIndex={on || (showProfile && t.key === tab) ? 0 : -1}
                  title={collapsed ? t.label : undefined}
                  onClick={() => setTab(t.key)}
                  className={[
                    'group relative flex items-center gap-3 rounded-lg text-left transition',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C518]',
                    on ? '' : 'hover:bg-white/[0.07]',
                    collapsed ? 'lg:justify-center lg:px-0' : '',
                  ].join(' ')}
                  style={{
                    padding: '10px 12px', fontSize: 14, fontWeight: on ? 700 : 500, fontFamily: sans,
                    color: tabLocked ? 'rgba(250,250,246,0.45)' : on ? cream : 'rgba(250,250,246,0.78)',
                    background: on ? 'rgba(255,255,255,0.12)' : 'transparent',
                    border: 'none', cursor: 'pointer', width: '100%',
                  }}
                >
                  {/* The gold bar marks the open section. */}
                  <span aria-hidden="true" style={{
                    position: 'absolute', left: -10, top: 8, bottom: 8, width: 4, borderRadius: '0 4px 4px 0',
                    background: on ? gold : 'transparent', transition: 'background 150ms',
                  }} />
                  <t.Icon className="w-5 h-5 shrink-0" style={{ color: on ? gold : 'currentColor' }} />
                  <span className={collapsed ? 'lg:hidden' : ''} style={{ flex: 1, whiteSpace: 'nowrap' }}>{t.label}</span>
                  {tabLocked && (
                    <Lock
                      className={collapsed ? 'w-3.5 h-3.5 lg:absolute lg:right-2 lg:top-2' : 'w-3.5 h-3.5'}
                      aria-label="Locked"
                    />
                  )}
                </button>
              )
            })}
          </div>
        </nav>

        {/* Desktop only: fold the sidebar to icons and back. */}
        <div className="hidden lg:block" style={{ padding: 10, borderTop: '1px solid rgba(255,255,255,0.10)' }}>
          <button
            type="button"
            onClick={() => setCollapsed(!collapsed)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={`flex w-full items-center gap-3 rounded-lg transition hover:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C518] ${collapsed ? 'justify-center' : ''}`}
            style={{ padding: '9px 12px', background: 'transparent', border: 'none', color: 'rgba(250,250,246,0.78)', cursor: 'pointer', fontFamily: sans, fontSize: 13, fontWeight: 500 }}
          >
            {collapsed ? <ChevronRight className="w-5 h-5" /> : <ChevronLeft className="w-5 h-5" />}
            {!collapsed && <span>Collapse</span>}
          </button>
        </div>
      </aside>

      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        {/* Banner: pinned while the page scrolls. */}
        <div style={{ position: 'sticky', top: 0, zIndex: 30 }}>
          <header style={{ background: 'rgba(255,255,255,0.92)', backdropFilter: 'saturate(180%) blur(8px)', borderBottom: `1px solid ${line}`, padding: '14px 28px', position: 'relative' }}>
            {/* T-184: filler beside the banner, so the scrollbar gutter index.css
                reserves on <html> does not show as a pale strip. */}
            <div aria-hidden="true" style={{ position: 'absolute', top: 0, bottom: 0, right: -24, width: 24, background: '#FFFFFF', pointerEvents: 'none' }} />
            <div style={{ maxWidth: 1440, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 14 }}>
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Open menu"
                aria-expanded={drawerOpen}
                className="lg:hidden rounded-lg p-2 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E6FB0]"
                style={{ background: 'transparent', border: `1px solid ${line}`, color: navy, cursor: 'pointer' }}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                  <path d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: faint, fontWeight: 500 }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{schoolName}</span>
                  <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                  <span style={{ color: navy, fontWeight: 600, whiteSpace: 'nowrap' }}>{title}</span>
                </div>
                <h1 style={{ ...serif, fontSize: 24, lineHeight: 1.2, color: ink, margin: '2px 0 0' }}>{title}</h1>
                <p className="hidden sm:block" style={{ fontSize: 13, color: faint, margin: '2px 0 0' }}>{hint}</p>
              </div>
              {/* Who is signed in, and Sign Out inside its menu. */}
              <AccountMenu profile={profile} onProfile={preview ? undefined : () => { setShowProfile(true); setDrawerOpen(false); window.scrollTo({ top: 0 }) }} tone="light" />
            </div>
          </header>
        </div>

        <main style={{ width: '100%', maxWidth: 1440, margin: '0 auto', padding: '24px 24px 60px', boxSizing: 'border-box' }}>
          {showProfile && <ProfilePanel />}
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

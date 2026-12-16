/** Shared chrome for the admin console tabs. */
import { navyDeep, ink, line, sansFamily as sans, navy } from '@/theme'

export const ROLES = ['admin', 'teacher', 'student', 'parent']
// What the console may CREATE (and re-role someone into). Parents are absent
// deliberately: a parent registers themselves and claims a student's
// invitation code -- the school does not issue or manage their account.
// Admin is absent too (2026-10-03, owner: "a school admin shouldn't be able
// to create another admin") -- both for a brand-new account (T-113 already
// dropped it from CreateUserForm; CREATABLE_ROLES is what let BulkUpload's
// CSV `role` column and UserRow's re-role <select> still offer it) and for
// turning an *existing* teacher or student into one. The only way to become
// an admin is the superadmin's school-approval flow. The backend
// (app/api/admin.py, cross-repo) and firestore.rules both enforce this too
// -- this list is the UI half, not the only one.
export const CREATABLE_ROLES = ['teacher', 'student']
export const MIN_PASSWORD = 8

// Card (2026-12-16, owner: enhance the cards): a thin blue-to-gold strip along the
// top edge, the sidebar's colours, and a soft layered shadow. The strip is a
// background layer, so it follows the rounded corners and a card that sets its
// own borderColor keeps it.
export const card = {
  background: 'linear-gradient(90deg, #1F4E99 0%, #3F7BD6 55%, #F5C518 100%) top / 100% 3px no-repeat, #FFFFFF',
  border: `1px solid ${line}`,
  borderRadius: 18,
  boxShadow: '0 1px 2px rgba(14,42,92,0.05), 0 14px 32px -20px rgba(14,42,92,0.28)',
}

export const field = {
  width: '100%', padding: '10px 12px', fontSize: 14, fontFamily: sans, color: ink,
  background: '#FFFFFF', border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 10,
}

// Buttons (2026-12-16, owner): the sidebar's blue-to-navy gradient and a soft
// lift instead of the hard 3px ledge; room for a leading icon.
export const btnPrimary = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
  padding: '11px 20px', fontSize: 14, fontWeight: 700, fontFamily: sans, color: '#FAFAF6',
  background: 'linear-gradient(180deg, #1F4E99 0%, #0E2A5C 100%)', border: `1px solid ${navyDeep}`, borderRadius: 10, cursor: 'pointer',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.18), 0 6px 14px -6px rgba(14,42,92,0.55)',
}

/* The same key for the shared <Button>: its size and press lift stay, this
   swaps the flat navy for the admin gradient. Pass as style={btnKey}. */
export const btnKey = {
  gap: 8,
  background: 'linear-gradient(180deg, #1F4E99 0%, #0E2A5C 100%)', border: `1px solid ${navyDeep}`,
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.18), 0 6px 14px -6px rgba(14,42,92,0.55)',
}

export const btnGhost = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
  padding: '7px 12px', fontSize: 13, fontWeight: 600, fontFamily: sans, color: navy,
  background: '#FFFFFF', border: '1px solid rgba(14,42,92,0.18)', borderRadius: 9,
  boxShadow: '0 1px 2px rgba(14,42,92,0.06)', cursor: 'pointer',
}

export const th = {
  textAlign: 'left', padding: '10px 14px', fontSize: 11, fontWeight: 700,
  letterSpacing: '0.06em', textTransform: 'uppercase',
}

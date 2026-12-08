import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import Button from '@/components/ui/Button'
import Modal from '@/components/ui/Modal'
import { toast } from '@/components/ui/toast'
import { useSchoolColleagues } from '@/hooks/useSchoolColleagues'
import { shownAccountLogin } from '@/lib/logins'
import {
  TEMPLATE_SHARES_KEY,
  acceptShare,
  declineShare,
  describeShareResult,
  describeTemplate,
  filterColleagues,
  listShares,
  shareTemplate,
} from '@/lib/gradingTemplates'
import { navy, ink, gold, muted, faint, red, line, sansFamily as sans } from '@/theme'

/*
 * Share to Teachers (owner request 2026-12-07).
 *
 * The owner of a template picks colleagues -- the teachers the Account page's
 * Your School card lists -- and each gets a copy to Save or Decline. It
 * replaced "Share with school", which the server refused for every account
 * made through the app.
 */

const fullName = (c) => `${c.first_name ?? ''} ${c.last_name ?? ''}`.trim() || shownAccountLogin(c) || 'A teacher'

export function ShareTemplateDialog({ template, onClose }) {
  const { schoolName, colleagues, isLoading, isError } = useSchoolColleagues()
  const [picked, setPicked] = useState([])
  const [search, setSearch] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState(null)
  const shown = filterColleagues(colleagues, search)

  const toggle = (id) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))

  async function send() {
    if (!picked.length) return
    setSending(true)
    setError(null)
    try {
      const res = await shareTemplate(template.id, picked)
      const names = colleagues.filter((c) => picked.includes(c.id)).map(fullName)
      toast.success(describeShareResult(res?.shared ?? picked.length, names))
      onClose()
    } catch (err) {
      setError(err.message)
      setSending(false)
    }
  }

  return (
    <Modal
      open
      onClose={() => { if (!sending) onClose() }}
      closeOnBackdrop={!sending}
      title={`Share “${template.name}”`}
      subtitle="Each teacher you pick gets a copy to save or decline. Later changes to your template do not reach their copy."
      size="md"
      footer={
        <>
          <Button variant="quiet" radius={12} onClick={onClose} disabled={sending} style={{ flex: 1 }}>
            Cancel
          </Button>
          <Button variant="primary" radius={12} onClick={send} disabled={sending || picked.length === 0} style={{ flex: 1 }}>
            {sending ? 'Sharing…' : picked.length ? `Share with ${picked.length}` : 'Share'}
          </Button>
        </>
      }
    >
      {error && (
        <p role="alert" style={{ margin: '0 0 10px', fontSize: 13, color: red }}>{error}</p>
      )}
      {isLoading ? (
        <p style={{ margin: 0, fontSize: 13, color: faint }}>Loading teachers at your school…</p>
      ) : isError ? (
        <p role="alert" style={{ margin: 0, fontSize: 13, color: red }}>
          Could not load the teachers at your school. Try again in a moment.
        </p>
      ) : colleagues.length === 0 ? (
        <p style={{ margin: 0, fontSize: 13, color: muted }}>
          No other teachers from {schoolName || 'your school'} yet. Teachers listed under Your School on your
          Account page can receive a template.
        </p>
      ) : (
        <>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search teachers"
            aria-label="Search teachers"
            style={{
              width: '100%', padding: '9px 12px', fontSize: 13, fontFamily: sans, color: ink,
              border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 9, marginBottom: 10,
            }}
          />
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6, maxHeight: 320, overflowY: 'auto' }}>
            {shown.map((c) => {
              const checked = picked.includes(c.id)
              return (
                <li key={c.id}>
                  <label
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 10,
                      cursor: 'pointer',
                      background: checked ? 'rgba(245,197,24,0.10)' : 'rgba(14,42,92,0.035)',
                      border: checked ? `1px solid ${gold}` : '1px solid transparent',
                    }}
                  >
                    <input type="checkbox" checked={checked} onChange={() => toggle(c.id)} disabled={sending} />
                    <span style={{ fontSize: 14, color: ink, flex: 1 }}>{c.last_name}, {c.first_name}</span>
                    <span style={{ fontSize: 12, color: muted }}>{shownAccountLogin(c)}</span>
                  </label>
                </li>
              )
            })}
            {shown.length === 0 && (
              <li style={{ fontSize: 13, color: faint, padding: '6px 2px' }}>No teacher matches “{search}”.</li>
            )}
          </ul>
        </>
      )}
    </Modal>
  )
}

/**
 * Templates colleagues sent this teacher, each waiting for Save Template or
 * Decline & Remove. Renders nothing when there are none.
 */
export function SharedWithYou({ onSaved }) {
  const queryClient = useQueryClient()
  const { data } = useQuery({ queryKey: TEMPLATE_SHARES_KEY, queryFn: listShares })
  const shares = data?.shares ?? []
  const [working, setWorking] = useState(null) // { id, action }

  if (!shares.length) return null

  async function decide(share, action) {
    setWorking({ id: share.id, action })
    try {
      if (action === 'save') {
        const res = await acceptShare(share.id)
        toast.success(`Saved “${res?.name ?? share.template?.name}” to your templates.`)
        onSaved?.()
      } else {
        await declineShare(share.id)
        toast.success(`Declined “${share.template?.name}”.`)
      }
      queryClient.invalidateQueries({ queryKey: TEMPLATE_SHARES_KEY })
    } catch (err) {
      toast.error(err.message)
    } finally {
      setWorking(null)
    }
  }

  return (
    <div data-testid="shared-with-you" style={{ marginBottom: 14 }}>
      <h4 style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: navy, margin: '0 0 8px' }}>
        Shared with you
      </h4>
      <div className="flex flex-col gap-2.5">
        {shares.map((s) => {
          const busy = working?.id === s.id
          return (
            <div
              key={s.id}
              style={{ border: `1.5px solid ${gold}`, borderRadius: 12, padding: '12px 14px', background: 'rgba(245,197,24,0.06)' }}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div style={{ minWidth: 0 }}>
                  <span style={{ fontSize: 14, fontWeight: 800, color: ink }}>{s.template?.name}</span>
                  <span style={{ fontSize: 12, color: muted }}> · from {s.from_name}</span>
                  {s.template?.description && (
                    <p style={{ fontSize: 12, color: muted, margin: '3px 0 0' }}>{s.template.description}</p>
                  )}
                  <p style={{ fontSize: 11.5, color: faint, margin: '3px 0 0' }}>{describeTemplate(s.template ?? {})}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2" style={{ flexShrink: 0 }}>
                  <Button size="sm" radius={9} onClick={() => decide(s, 'save')} disabled={!!working}>
                    {busy && working.action === 'save' ? 'Saving…' : 'Save Template'}
                  </Button>
                  <Button size="sm" variant="danger" radius={9} onClick={() => decide(s, 'decline')} disabled={!!working}>
                    {busy && working.action === 'decline' ? 'Removing…' : 'Decline & Remove'}
                  </Button>
                </div>
              </div>
            </div>
          )
        })}
      </div>
      <div style={{ height: 1, background: line, margin: '14px 0 0' }} />
    </div>
  )
}

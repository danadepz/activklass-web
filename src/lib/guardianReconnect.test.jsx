/**
 * A removed guardian can be let back in -- by the student, on purpose
 * (2026-12-09, owner). Before this, revoking blocked the guardian for good: the
 * code document carried a bare uid list nobody could read a name off, and the
 * student had no way to undo it.
 *
 * Now revoking records who the guardian was beside the uid, the Profile lists
 * them under Removed Guardians, and Allow to Reconnect takes them off both. It
 * lifts the block only: they redeem the current code and wait for Approve.
 * The rules half is in firestoreRules.test.js ("a student lets a removed
 * guardian reconnect").
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const fs = vi.hoisted(() => ({
  docs: {},
  listIds: [],
  listError: null,
  updates: [],
  sets: [],
  deletes: [],
  api: [],
  apiError: null,
  apiResult: null,
}))

vi.mock('firebase/firestore', async (load) => ({
  ...(await load()),
  doc: (_db, col, id) => ({ col, id, path: `${col}/${id}` }),
  collection: () => ({}),
  query: () => ({}),
  where: () => ({}),
  getDoc: vi.fn(async (ref) => ({
    exists: () => ref.path in fs.docs,
    data: () => fs.docs[ref.path],
  })),
  getDocs: vi.fn(async () => {
    if (fs.listError) throw fs.listError
    return { docs: fs.listIds.map((id) => ({ id })) }
  }),
  updateDoc: vi.fn(async (ref, data) => { fs.updates.push({ path: ref.path, data }) }),
  setDoc: vi.fn(async (ref, data) => { fs.sets.push({ path: ref.path, data }) }),
  deleteDoc: vi.fn(async (ref) => { fs.deletes.push(ref.path) }),
  arrayUnion: (v) => ({ op: 'union', v }),
  arrayRemove: (v) => ({ op: 'remove', v }),
  deleteField: () => ({ op: 'delete' }),
  serverTimestamp: () => ({ op: 'now' }),
}))
vi.mock('@/lib/firebase', () => ({ db: {} }))
vi.mock('@/lib/api', () => ({
  api: vi.fn(async (path, opts) => {
    fs.api.push([path, opts])
    if (fs.apiError) throw fs.apiError
    return fs.apiResult
  }),
}))

import {
  allowGuardianReconnect,
  listRemovedGuardiansForStudent,
  removedGuardiansFrom,
  revokeGuardianLink,
  rotateMyGuardianCode,
  staffAllowGuardianReconnect,
} from './guardianCodes'
import ParentalAccessPanel from '@/components/ParentalAccessPanel'

const LINK = {
  student_uid: 'stu-1',
  guardian_uid: 'par-1',
  guardian_name: 'Rosa Dela Cruz',
  guardian_email: 'rosa@example.test',
  relationship_type: 'Mother',
  code: 'ABC234',
}

beforeEach(() => {
  fs.docs = {}
  fs.listIds = []
  fs.listError = null
  fs.updates = []
  fs.sets = []
  fs.deletes = []
  fs.api = []
  fs.apiError = null
  fs.apiResult = null
})

describe('revoking records who was removed', () => {
  it('writes the name, email and relationship beside the uid, then deletes the link', async () => {
    fs.docs['guardian_links/L1'] = LINK
    fs.docs['guardian_codes/ABC234'] = { student_uid: 'stu-1' }
    await revokeGuardianLink('L1')

    expect(fs.updates).toHaveLength(1)
    const { path, data } = fs.updates[0]
    expect(path).toBe('guardian_codes/ABC234')
    expect(data.revoked_guardian_uids).toEqual({ op: 'union', v: 'par-1' })
    expect(data['revoked_guardians.par-1']).toMatchObject({
      name: 'Rosa Dela Cruz',
      email: 'rosa@example.test',
      relationship_type: 'Mother',
    })
    expect(fs.deletes).toEqual(['guardian_links/L1'])
  })

  it('records the block on the CURRENT code when the student rotated since the guardian joined', async () => {
    fs.docs['guardian_links/L1'] = LINK // redeemed ABC234, which is gone now
    fs.listIds = ['XYZ789']
    await revokeGuardianLink('L1')
    expect(fs.updates.map((u) => u.path)).toEqual(['guardian_codes/XYZ789'])
    expect(fs.deletes).toEqual(['guardian_links/L1'])
  })

  it('has the server record the block when staff cannot look up the current code', async () => {
    fs.docs['guardian_links/L1'] = LINK
    fs.listError = Object.assign(new Error('denied'), { code: 'permission-denied' })
    await revokeGuardianLink('L1')
    expect(fs.updates).toEqual([])
    expect(fs.api).toEqual([
      ['/students/stu-1/removed-guardians', { method: 'POST', body: { guardian_uid: 'par-1' } }],
    ])
    // Recorded first, deleted after: the server names the guardian from the link.
    expect(fs.deletes).toEqual(['guardian_links/L1'])
  })

  it('keeps the guardian attached when the server cannot record the block', async () => {
    fs.docs['guardian_links/L1'] = LINK
    fs.listError = Object.assign(new Error('denied'), { code: 'permission-denied' })
    fs.apiError = new Error('offline')
    await expect(revokeGuardianLink('L1')).rejects.toThrow('offline')
    expect(fs.deletes).toEqual([])
  })

  it('staff list and lift a block through the server, never reading the code', async () => {
    fs.apiResult = { removed: [{ uid: 'par-1', name: 'Rosa' }] }
    expect(await listRemovedGuardiansForStudent('stu-1')).toEqual([{ uid: 'par-1', name: 'Rosa' }])
    await staffAllowGuardianReconnect('stu-1', 'par-1')
    expect(fs.api).toEqual([
      ['/students/stu-1/removed-guardians', undefined],
      ['/students/stu-1/removed-guardians/par-1', { method: 'DELETE' }],
    ])
    expect(fs.updates).toEqual([])
  })

  it('carries the names forward when the code is rotated', async () => {
    fs.docs['users/stu-1'] = { first_name: 'A', last_name: 'B' }
    fs.listIds = ['ABC234']
    fs.docs['guardian_codes/ABC234'] = {
      revoked_guardian_uids: ['par-1'],
      revoked_guardians: { 'par-1': { name: 'Rosa Dela Cruz' } },
    }
    await rotateMyGuardianCode('stu-1')
    expect(fs.sets).toHaveLength(1)
    expect(fs.sets[0].data.revoked_guardian_uids).toEqual(['par-1'])
    expect(fs.sets[0].data.revoked_guardians).toEqual({ 'par-1': { name: 'Rosa Dela Cruz' } })
  })
})

describe('the Removed Guardians list and Allow to Reconnect', () => {
  it('lists every blocked uid, with a name when one was kept, newest first', () => {
    const list = removedGuardiansFrom({
      revoked_guardian_uids: ['old', 'par-1', 'par-2'],
      revoked_guardians: {
        'par-1': { name: 'Rosa', relationship_type: 'Mother', revoked_at: { seconds: 10 } },
        'par-2': { name: null, email: 'ben@example.test', revoked_at: { seconds: 20 } },
      },
    })
    expect(list.map((r) => r.uid)).toEqual(['par-2', 'par-1', 'old'])
    expect(list[0].name).toBe('ben@example.test')
    expect(list[2].name).toBeNull()
  })

  it('Allow to Reconnect takes the uid and the name off the code, and nothing else', async () => {
    await allowGuardianReconnect('ABC234', 'par-1')
    expect(fs.updates).toEqual([
      {
        path: 'guardian_codes/ABC234',
        data: { revoked_guardian_uids: { op: 'remove', v: 'par-1' }, 'revoked_guardians.par-1': { op: 'delete' } },
      },
    ])
  })

  const REMOVED = [
    { uid: 'par-1', name: 'Rosa Dela Cruz', email: 'rosa@example.test', relationship_type: 'Mother' },
    { uid: 'old', name: null, email: null, relationship_type: null },
  ]

  it('shows the section with an Allow to Reconnect button per guardian for an adult', () => {
    const html = renderToStaticMarkup(<ParentalAccessPanel removedGuardians={REMOVED} canManage />)
    expect(html).toContain('Removed Guardians (2)')
    expect(html).toContain('Rosa Dela Cruz')
    expect(html).toContain('A guardian you removed')
    expect(html).toContain('aria-label="Allow Rosa Dela Cruz to reconnect"')
    expect(html).toContain('you still choose whether to approve them')
  })

  it('shows a minor who was removed, but offers no button', () => {
    const html = renderToStaticMarkup(<ParentalAccessPanel removedGuardians={REMOVED} canManage={false} />)
    expect(html).toContain('Removed Guardians (2)')
    expect(html).not.toContain('Allow to Reconnect')
  })

  it('hides the section when nobody was removed', () => {
    expect(renderToStaticMarkup(<ParentalAccessPanel canManage />)).not.toContain('Removed Guardians')
  })
})

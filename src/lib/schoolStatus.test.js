import { describe, expect, it } from 'vitest'
import { pendingSchoolAdmin, schoolApprovedUnpaid, schoolSuspended } from './schoolStatus'

/* A school's representative who has registered but not yet been approved. Their
   profile is still a teacher (the rules refuse a self-assigned admin), so the
   flag is what tells the app to show them the admin console, view only. */
describe('pendingSchoolAdmin', () => {
  const requester = { role: 'teacher', school_request_pending: true }

  it('is true for a teacher whose school request is waiting and who has no school yet', () => {
    expect(pendingSchoolAdmin(requester)).toBe(true)
  })

  it('is false once approved: the approval sets school_id and clears the flag', () => {
    expect(pendingSchoolAdmin({ ...requester, school_id: 'sch-1' })).toBe(false)
    expect(pendingSchoolAdmin({ role: 'admin', school_id: 'sch-1', school_request_pending: false })).toBe(false)
  })

  it('is false for an ordinary or solo teacher, and for any other role', () => {
    expect(pendingSchoolAdmin({ role: 'teacher' })).toBe(false)
    expect(pendingSchoolAdmin({ role: 'teacher', school_request_pending: false })).toBe(false)
    expect(pendingSchoolAdmin({ role: 'student', school_request_pending: true })).toBe(false)
    expect(pendingSchoolAdmin({ role: 'admin', school_request_pending: true })).toBe(false)
  })

  it('is false with no profile', () => {
    expect(pendingSchoolAdmin(null)).toBe(false)
    expect(pendingSchoolAdmin(undefined)).toBe(false)
  })
})

describe('schoolSuspended', () => {
  it('gates on suspended and cancelled only', () => {
    expect(schoolSuspended({ subscription_status: 'suspended' }, false)).toBe(true)
    expect(schoolSuspended({ subscription_status: 'cancelled' }, false)).toBe(true)
    expect(schoolSuspended({ subscription_status: 'active' }, false)).toBe(false)
    expect(schoolSuspended({ subscription_status: 'trial' }, false)).toBe(false)
  })

  it('never gates someone with no school, or a school with no status yet', () => {
    // Solo teachers carry no school_id; older school docs predate the mirror.
    expect(schoolSuspended(null, false)).toBe(false)
    expect(schoolSuspended(undefined, false)).toBe(false)
    expect(schoolSuspended({ name: 'Old School' }, false)).toBe(false)
  })

  it('never gates the superadmin, who is the one who reactivates', () => {
    expect(schoolSuspended({ subscription_status: 'suspended' }, true)).toBe(false)
  })
})

/* T-82, Option C: a school a superadmin approved but that has not yet paid
   for its year. Distinct from schoolSuspended -- an approved_unpaid school
   was never switched off, so it must never fall into SCHOOL_OFF's set. */
describe('schoolApprovedUnpaid', () => {
  it('gates on approved_unpaid only', () => {
    expect(schoolApprovedUnpaid({ subscription_status: 'approved_unpaid' }, false)).toBe(true)
    expect(schoolApprovedUnpaid({ subscription_status: 'active' }, false)).toBe(false)
    expect(schoolApprovedUnpaid({ subscription_status: 'trial' }, false)).toBe(false)
    expect(schoolApprovedUnpaid({ subscription_status: 'pending' }, false)).toBe(false)
    expect(schoolApprovedUnpaid({ subscription_status: 'declined' }, false)).toBe(false)
  })

  it('does not double-gate a suspended or cancelled school', () => {
    expect(schoolApprovedUnpaid({ subscription_status: 'suspended' }, false)).toBe(false)
    expect(schoolApprovedUnpaid({ subscription_status: 'cancelled' }, false)).toBe(false)
  })

  it('never gates someone with no school, or a school with no status yet', () => {
    expect(schoolApprovedUnpaid(null, false)).toBe(false)
    expect(schoolApprovedUnpaid(undefined, false)).toBe(false)
    expect(schoolApprovedUnpaid({ name: 'Old School' }, false)).toBe(false)
  })

  it('never gates the superadmin', () => {
    expect(schoolApprovedUnpaid({ subscription_status: 'approved_unpaid' }, true)).toBe(false)
  })
})

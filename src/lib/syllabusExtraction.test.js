import { describe, expect, it, vi } from 'vitest'

vi.mock('./firebase', () => ({ auth: { currentUser: null } }))
vi.mock('./api', () => ({
  ApiError: class extends Error {},
  normalizeApiPath: (path) => path,
}))

import { MAX_SYLLABUS_FILE_BYTES, validateSyllabusFile } from './syllabusExtraction'

describe('validateSyllabusFile', () => {
  it('accepts PDF and DOCX names', () => {
    expect(validateSyllabusFile({ name: 'Syllabus.pdf', size: 10 })).toBeNull()
    expect(validateSyllabusFile({ name: 'Syllabus.DOCX', size: 10 })).toBeNull()
  })

  it('rejects legacy .doc with a useful message', () => {
    expect(validateSyllabusFile({ name: 'Syllabus.doc', size: 10 })).toContain('Legacy .doc')
  })

  it('rejects other extensions', () => {
    expect(validateSyllabusFile({ name: 'Syllabus.txt', size: 10 })).toContain('Only PDF and DOCX')
  })

  it('rejects empty and oversized files before the request', () => {
    expect(validateSyllabusFile({ name: 'Syllabus.pdf', size: 0 })).toContain('empty')
    expect(
      validateSyllabusFile({ name: 'Syllabus.pdf', size: MAX_SYLLABUS_FILE_BYTES + 1 }),
    ).toContain('too large')
  })
})

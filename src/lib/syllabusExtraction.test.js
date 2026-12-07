import { describe, expect, it, vi } from 'vitest'

vi.mock('./firebase', () => ({ auth: { currentUser: null } }))
vi.mock('./api', () => ({
  ApiError: class extends Error {},
  normalizeApiPath: (path) => path,
}))

import {
  MAX_SYLLABUS_FILE_BYTES,
  UNSUPPORTED_SYLLABUS_MESSAGE,
  syllabusTemplateUrl,
  validateSyllabusFile,
} from './syllabusExtraction'

describe('validateSyllabusFile', () => {
  it('lets a .docx through to the server, which checks the template itself', () => {
    expect(validateSyllabusFile({ name: 'Syllabus.DOCX', size: 10 })).toBeNull()
  })

  it.each(['Syllabus.pdf', 'Syllabus.doc', 'Syllabus.txt', 'Syllabus'])(
    'refuses %s with the official-template message',
    (name) => {
      expect(validateSyllabusFile({ name, size: 10 })).toBe(
        `${UNSUPPORTED_SYLLABUS_MESSAGE} Upload the completed template as a .docx file.`,
      )
    },
  )

  it('rejects empty and oversized files before the request', () => {
    expect(validateSyllabusFile({ name: 'Syllabus.docx', size: 0 })).toContain('empty')
    expect(
      validateSyllabusFile({ name: 'Syllabus.docx', size: MAX_SYLLABUS_FILE_BYTES + 1 }),
    ).toContain('too large')
  })
})

describe('syllabusTemplateUrl', () => {
  it('points at the public template download route', () => {
    expect(syllabusTemplateUrl()).toBe('/api/syllabus/template')
  })
})

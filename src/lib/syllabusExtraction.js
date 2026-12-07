/**
 * Upload a completed official ActivKlass syllabus template (.docx).
 *
 * The official template is the only accepted upload format. The server is
 * authoritative: it checks the file's signature, size and archive limits, then
 * the template's Template ID line and headings, and rejects anything else. The
 * client checks the name here only so an obviously wrong file gets an
 * immediate message instead of a round trip. Reading never saves a syllabus;
 * it returns a draft for the existing editor.
 */
import { auth } from './firebase'
import { ApiError, normalizeApiPath } from './api'

const BASE_URL = import.meta.env.VITE_API_URL ?? ''
export const MAX_SYLLABUS_FILE_BYTES = 8 * 1024 * 1024
export const UNSUPPORTED_SYLLABUS_MESSAGE =
  'Unsupported syllabus format. Please download and use the official ActivKlass syllabus template.'
// Public: a blank form with no user data, so a plain download link works.
export function syllabusTemplateUrl() {
  return `${BASE_URL}${normalizeApiPath('/api/syllabus/template')}`
}

export function validateSyllabusFile(file) {
  const name = (file?.name ?? '').trim()
  if (!name) return 'Choose your completed syllabus template (.docx).'
  if (!name.toLowerCase().endsWith('.docx')) {
    return `${UNSUPPORTED_SYLLABUS_MESSAGE} Upload the completed template as a .docx file.`
  }
  if (!Number.isFinite(file?.size) || file.size <= 0) {
    return 'That file is empty.'
  }
  if (file.size > MAX_SYLLABUS_FILE_BYTES) {
    return 'That file is too large. The limit is 8 MB.'
  }
  return null
}

export async function extractSyllabusFile(file) {
  const problem = validateSyllabusFile(file)
  if (problem) throw new Error(problem)

  const user = auth.currentUser
  if (!user) throw new ApiError(401, 'no_session', 'Not signed in')

  const form = new FormData()
  form.append('file', file)
  let response
  try {
    response = await fetch(`${BASE_URL}${normalizeApiPath('/api/syllabus/extract')}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await user.getIdToken()}` },
      body: form,
    })
  } catch (cause) {
    throw new ApiError(
      0,
      'unreachable',
      'Cannot reach the ActivKlass server. It may not be running - ask whoever ' +
        'set up your environment to start the API, then try again.',
      null,
      cause,
    )
  }

  const raw = await response.text()
  let data = null
  if (raw) {
    try {
      data = JSON.parse(raw)
    } catch {
      data = null
    }
  }
  if (!response.ok) {
    throw new ApiError(
      response.status,
      data?.error ?? 'unknown',
      data?.message ?? 'That file could not be read.',
      data,
    )
  }
  if (!data?.extraction) {
    throw new Error('The server returned no extracted syllabus.')
  }
  return data.extraction
}

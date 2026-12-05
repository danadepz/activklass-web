/**
 * Upload a PDF/DOCX syllabus for text extraction.
 *
 * The server is authoritative: it checks the actual signature, size, archive
 * and extraction limits. The client checks here only so a wrong file gets an
 * immediate message instead of a round trip. Extraction never saves a syllabus;
 * it returns a draft for the existing editor.
 */
import { auth } from './firebase'
import { ApiError, normalizeApiPath } from './api'

const BASE_URL = import.meta.env.VITE_API_URL ?? ''
export const MAX_SYLLABUS_FILE_BYTES = 8 * 1024 * 1024

export function validateSyllabusFile(file) {
  const name = (file?.name ?? '').trim()
  const lower = name.toLowerCase()
  if (!name) return 'Choose a PDF or DOCX file.'
  if (lower.endsWith('.doc')) {
    return 'Legacy .doc files are not supported. Save the document as .docx or PDF.'
  }
  if (!lower.endsWith('.pdf') && !lower.endsWith('.docx')) {
    return 'Only PDF and DOCX syllabus files are accepted.'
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

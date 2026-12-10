/**
 * An institution teacher does not choose the curriculum; their admin did
 * (2026-12-10, owner: "the teacher under the institution should not have a
 * dropdown because it is already chosen by their admin"). The admin sets one
 * for K-12 and one for College on the console's Home tab
 * (`schools/{id}.curricula`); the Generate dialog shows the matching one as
 * fixed text. A solo teacher, or a school whose admin has not chosen, keeps
 * the dropdown.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { allowedCurricula } from '@/lib/schoolCurriculum'

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock('@/lib/firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), deleteDoc: vi.fn(), doc: vi.fn(), getDocs: vi.fn(), query: vi.fn(),
  where: vi.fn(), writeBatch: vi.fn(), serverTimestamp: vi.fn(), setDoc: vi.fn(),
}))
vi.mock('@/lib/ai', () => ({ generateSyllabus: vi.fn(), MELC_STATUS_LABEL: {} }))
vi.mock('@/context/useAuth', () => ({ useAuth: () => ({ profile: { id: 'T1', role: 'teacher' } }) }))
vi.mock('@/hooks/useTeacherClasses', () => ({ useTeacherClasses: () => ({ data: [] }) }))
vi.mock('@/hooks/useSyllabi', () => ({ useSyllabi: () => ({ data: [], isLoading: false }) }))
vi.mock('./GenerateModuleModal', () => ({ default: () => null }))
vi.mock('@/lib/attachments', () => ({ uploadAttachment: vi.fn(), isSafeLink: () => true }))
vi.mock('@/components/AttachmentField', () => ({ default: () => null }))
vi.mock('@/components/ui/dialogs', () => ({ confirmDialog: vi.fn(async () => true) }))
vi.mock('@/components/ui/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/ui/Skeleton', () => ({ SkeletonList: () => null }))
vi.mock('@/components/ui/useAsyncAction', () => ({ useAsyncAction: (fn) => [fn, false] }))
vi.mock('@/components/ui/useDialogBehavior', () => ({
  useDialogBehavior: () => ({ overlayProps: {}, panelProps: {} }),
}))

import { GenerateModal } from './syllabus.jsx'

const open = (schoolCurricula) => renderToStaticMarkup(
  <GenerateModal classes={[]} schoolCurricula={schoolCurricula} onClose={() => {}} onDraft={() => {}} />,
)
const hasCurriculumSelect = (html) => html.includes('Choose a Curriculum…')

describe('Generate dialog: the curricula an institution admin chose', () => {
  it('one chosen: shown as fixed text, no dropdown', () => {
    const html = open(['deped_k12'])
    expect(html).toContain('data-testid="school-curriculum"')
    expect(html).toContain('DepEd K-12 (MELCs)')
    expect(html).toContain('Set by your school admin.')
    expect(html).not.toContain('<select value="" class')
    expect(hasCurriculumSelect(html)).toBe(false)
  })

  it('several chosen: a dropdown of only those', () => {
    const html = open(['ched_ge', 'ched_professional'])
    const sel = html.match(/<select[^>]*data-testid="school-curriculum-select"[\s\S]*?<\/select>/)[0]
    const offered = [...sel.matchAll(/<option value="([a-z0-9_]+)"/g)].map((m) => m[1])
    expect(offered).toEqual(['ched_ge', 'ched_professional'])
    expect(sel).not.toContain('DepEd')
  })

  it('none chosen yet: no dropdown, a note to ask the admin, Generate disabled', () => {
    const html = open([])
    expect(html).toContain('data-testid="school-curriculum-missing"')
    expect(html).toContain('Your school admin has not chosen a curriculum yet')
    expect(hasCurriculumSelect(html)).toBe(false)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*Generate/)
  })

  it('a solo teacher (no school) keeps the full dropdown', () => {
    const html = open(null)
    expect(hasCurriculumSelect(html)).toBe(true)
    expect(html).toContain('Other / institution-specific framework')
  })
})

describe('allowedCurricula', () => {
  it('null for no school; the list, known values only; the old { k12, college } as values', () => {
    expect(allowedCurricula(null)).toBe(null)
    expect(allowedCurricula({})).toEqual([])
    expect(allowedCurricula({ curricula: ['ched_ge', 'bogus', 'ched_ge'] })).toEqual(['ched_ge'])
    expect(allowedCurricula({ curricula: { k12: 'deped_k12', college: '' } })).toEqual(['deped_k12'])
  })
})

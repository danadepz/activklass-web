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
import { schoolCurriculum } from '@/lib/schoolCurriculum'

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

describe('Generate dialog: the curriculum an institution admin chose', () => {
  it('shows the school curriculum as fixed text, with no dropdown', () => {
    const html = open({ k12: 'deped_k12', college: 'ched_ge' })
    expect(html).toContain('data-testid="school-curriculum"')
    expect(html).toContain('DepEd K-12 (MELCs)')
    expect(html).toContain('Set by your school admin.')
    expect(hasCurriculumSelect(html)).toBe(false)
  })

  it('a school with only College set shows it for every class', () => {
    const html = open({ college: 'ched_professional' })
    expect(html).toContain('CHED Professional / Program')
    expect(hasCurriculumSelect(html)).toBe(false)
  })

  it('keeps the dropdown for a solo teacher or an admin who has not chosen', () => {
    expect(hasCurriculumSelect(open(null))).toBe(true)
    expect(hasCurriculumSelect(open({}))).toBe(true)
  })
})

describe('schoolCurriculum', () => {
  it('picks by level when both are set, and the one set otherwise', () => {
    const both = { k12: 'deped_k12', college: 'ched_ge' }
    expect(schoolCurriculum(both, false)).toBe('deped_k12')
    expect(schoolCurriculum(both, true)).toBe('ched_ge')
    expect(schoolCurriculum({ k12: 'deped_k12' }, true)).toBe('deped_k12')
    expect(schoolCurriculum({ college: 'ched_ge' }, false)).toBe('ched_ge')
    expect(schoolCurriculum(undefined, false)).toBe(null)
    expect(schoolCurriculum({ k12: '', college: '' }, true)).toBe(null)
  })
})

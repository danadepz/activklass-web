/**
 * View, Drafts and the leave popup on the Syllabus page (owner request
 * 2026-12-07).
 *
 * - Each syllabus card gets a View button: the syllabus read-only, with Edit
 *   inside it, so a teacher can look before deciding to change anything.
 * - The page gets a Drafts tab. A draft is saved but applied to no class and
 *   offered in no syllabus picker until it is saved as a syllabus.
 * - Leaving the editor with something to lose asks Save / Discard / Keep
 *   Editing (syllabusLeave.js), from every way out.
 *
 * Static markup, the house pattern; the wiring that a click would exercise is
 * pinned from the source, as the other syllabus tests do.
 */
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const data = vi.hoisted(() => ({ syllabi: [] }))

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/lib/firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), deleteDoc: vi.fn(), doc: vi.fn(), getDocs: vi.fn(), query: vi.fn(),
  where: vi.fn(), writeBatch: vi.fn(), serverTimestamp: vi.fn(), setDoc: vi.fn(),
}))
vi.mock('@/lib/ai', () => ({ generateSyllabus: vi.fn(), MELC_STATUS_LABEL: {} }))
vi.mock('@/context/useAuth', () => ({ useAuth: () => ({ profile: { id: 'T1', role: 'teacher' } }) }))
vi.mock('@/hooks/useTeacherClasses', () => ({
  useTeacherClasses: () => ({ data: [{ id: 'c3a', section: '3A', subject: 'Mathematics', syllabus_id: 'pub' }] }),
}))
vi.mock('@/hooks/useSyllabi', () => ({ useSyllabi: () => ({ data: data.syllabi, isLoading: false, refetch: vi.fn() }) }))
vi.mock('./GenerateModuleModal', () => ({ default: () => null }))
vi.mock('./SyllabusValidationPanel', () => ({ default: () => null }))
vi.mock('@/components/AttachmentField', () => ({ default: () => null }))
vi.mock('@/components/ui/dialogs', () => ({ confirmDialog: vi.fn(async () => true) }))
vi.mock('@/components/ui/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/ui/Skeleton', () => ({ SkeletonList: () => null }))
vi.mock('@/components/ui/useAsyncAction', () => ({ useAsyncAction: (fn) => [fn, false] }))

const { default: SyllabusIndexPage, SyllabusEditor, toDraftState } = await import('./syllabus.jsx')
const { default: SyllabusView } = await import('./SyllabusView.jsx')
const { default: SaveOrDiscardSyllabusDialog } = await import('./SaveOrDiscardSyllabusDialog.jsx')
const { syllabusLeaveChoice } = await import('./syllabusLeave.js')

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const page = read('./syllabus.jsx')
const noop = () => {}

const PUBLISHED = {
  id: 'pub',
  teacher_id: 'T1',
  title: 'MATH101: Introduction to Mathematics (Grade 3)',
  description: 'Whole numbers up to 10 000.',
  source: 'ai_generated',
  scope: { subject: 'Mathematics', grade_level: 'Grade 3' },
  modules: [
    {
      id: 'm1',
      title: 'Numbers and Number Sense',
      description: 'Reading and writing numbers.',
      published: true,
      topics: [
        {
          id: 't1',
          title: 'Place Value',
          melc_code: 'M3NS-Ia-1',
          learning_objectives: ['Identify the place value of each digit', 'Read numbers up to 10 000'],
          resources: [
            { id: 'r1', title: 'Place value video', resource_type: 'link', url: 'https://example.com/place-value' },
            { id: 'r2', title: 'Bad link', resource_type: 'link', url: 'javascript:alert(1)' },
            { id: 'r3', title: 'Teacher notes', resource_type: 'rich_text', content_markdown: 'Start with bundles of ten.' },
          ],
        },
      ],
    },
    { id: 'm2', title: 'Fractions', published: false, topics: [] },
  ],
}

const DRAFT = { id: 'drf', teacher_id: 'T1', title: 'Grade 7 Mathematics (draft)', status: 'draft', modules: [] }

describe('View — the syllabus read-only, before deciding to edit it', () => {
  const html = renderToStaticMarkup(
    <SyllabusView syllabus={PUBLISHED} classes={[{ id: 'c3a', section: '3A', syllabus_id: 'pub' }]} onBack={noop} onEdit={noop} onDelete={noop} />,
  )

  it('shows the title, description, details and every module and sub-module', () => {
    expect(html).toContain('MATH101: Introduction to Mathematics (Grade 3)')
    expect(html).toContain('Whole numbers up to 10 000.')
    expect(html).toContain('Grade 3')
    expect(html).toContain('Numbers and Number Sense')
    expect(html).toContain('Place Value')
    expect(html).toContain('M3NS-Ia-1')
    expect(html).toContain('Identify the place value of each digit')
    expect(html).toContain('Fractions')
  })

  it('says which module is hidden from students, in words that are not "Draft"', () => {
    expect(html).toContain('Hidden from students')
  })

  it('lists the classes it is applied to', () => {
    expect(html).toContain('3A')
  })

  it('opens a safe material link in a new tab, and never renders an unsafe one as a link', () => {
    expect(html).toMatch(/<a[^>]+href="https:\/\/example\.com\/place-value"[^>]+target="_blank"[^>]+rel="noopener noreferrer"/)
    expect(html).not.toContain('href="javascript:')
    expect(html).toContain('Bad link')
    expect(html).toContain('Start with bundles of ten.')
  })

  it('has Edit, Delete and a way back, and nothing to type into', () => {
    expect(html).toContain('Edit')
    expect(html).toContain('Delete')
    expect(html).toContain('Back to Syllabus List')
    expect(html).not.toMatch(/<input|<textarea|<select/)
  })

  it('marks a draft as one and says no class sees it', () => {
    const draftHtml = renderToStaticMarkup(
      <SyllabusView syllabus={DRAFT} classes={[]} onBack={noop} onEdit={noop} onDelete={noop} />,
    )
    expect(draftHtml).toContain('Draft')
    expect(draftHtml).toMatch(/not shown to any class/i)
  })
})

describe('the list — Syllabi and Drafts tabs, and View on every card', () => {
  data.syllabi = [PUBLISHED, DRAFT]
  const html = renderToStaticMarkup(<SyllabusIndexPage />)

  it('has both tabs, each with its count', () => {
    expect(html).toMatch(/Syllabi[^<]*<[^>]*>[^<]*1/)
    expect(html).toMatch(/Drafts[^<]*<[^>]*>[^<]*1/)
  })

  it('opens on the Syllabi tab, without the drafts', () => {
    expect(html).toContain('MATH101: Introduction to Mathematics (Grade 3)')
    expect(html).not.toContain('Grade 7 Mathematics (draft)')
  })

  it('gives each card View beside Edit and Delete', () => {
    expect(html).toContain('View')
    expect(html).toContain('Edit')
    expect(html).toContain('aria-label="Delete syllabus"')
  })

  it('splits the list by status and keeps a tab and a viewing state', () => {
    expect(page).toContain('splitSyllabi(')
    expect(page).toMatch(/const \[tab, setTab\] = useState\('published'\)/)
    expect(page).toMatch(/const \[viewing, setViewing\] = useState\(null\)/)
    expect(page).toContain('<SyllabusView')
  })
})

describe('the popup', () => {
  const choice = syllabusLeaveChoice({ isNew: true, dirty: true })
  const html = renderToStaticMarkup(
    <SaveOrDiscardSyllabusDialog open choice={choice} onSave={noop} onDiscard={noop} onStay={noop} />,
  )

  it('asks with the three choices', () => {
    expect(html).toContain('Save This Syllabus?')
    expect(html).toContain('Save as Draft')
    expect(html).toContain('Discard')
    expect(html).toContain('Keep Editing')
  })

  it('locks every button while a choice is being carried out', () => {
    const busy = renderToStaticMarkup(
      <SaveOrDiscardSyllabusDialog open choice={choice} busy="save" onSave={noop} onDiscard={noop} onStay={noop} />,
    )
    expect(busy).toContain('Saving…')
    expect(busy.match(/<button[^>]*disabled=""/g)?.length).toBe(3)
  })
})

function editorHtml({ isNewDraft = false, status } = {}) {
  const initial = {
    ...toDraftState({ title: 'Grade 3 Math', status, modules: [] }, 'manual'),
    status,
    teacher_id: 'T1',
  }
  return renderToStaticMarkup(
    <SyllabusEditor
      syllabusId="s1"
      initial={initial}
      isAiDraft={false}
      isNewDraft={isNewDraft}
      classes={[{ id: 'c3a', section: '3A', subject: 'Mathematics' }]}
      onSaved={noop}
      onCancel={noop}
    />,
  )
}

describe('the editor — Save as Draft for a new syllabus or a draft, never for a published one', () => {
  it('offers Save as Draft beside Save Syllabus for a new syllabus', () => {
    const html = editorHtml({ isNewDraft: true })
    expect(html).toContain('Save as Draft')
    expect(html).toContain('Save Syllabus')
  })

  it('offers it for a saved draft too', () => {
    expect(editorHtml({ status: 'draft' })).toContain('Save as Draft')
  })

  it('does not offer it for a published syllabus', () => {
    const html = editorHtml({})
    expect(html).not.toContain('Save as Draft')
    expect(html).toContain('Save Syllabus')
  })

  it('tells a draft that the ticked classes apply only when it is saved as a syllabus', () => {
    expect(editorHtml({ isNewDraft: true })).toMatch(/not shown to any class/i)
    expect(editorHtml({})).not.toMatch(/not shown to any class/i)
  })

  it('carries its own way back, which goes through the same leave check', () => {
    expect(editorHtml({})).toContain('Back to Syllabus List')
  })
})

describe('the writes behind the two save buttons', () => {
  const editor = page.slice(page.indexOf('export function SyllabusEditor'))
  const save = editor.slice(editor.indexOf('async function save()'), editor.indexOf('async function saveDraft()'))
  const saveDraft = editor.slice(editor.indexOf('async function saveDraft()'), editor.indexOf('function appendGeneratedModule'))

  it('Save Syllabus marks the syllabus published and applies it to the ticked classes', () => {
    expect(save).toContain("status: 'published'")
    expect(save).toContain('batch.update(classRef, { syllabus_id: syllabusId })')
  })

  it('Save as Draft marks it a draft, keeps the ticked classes for later and applies it to none', () => {
    expect(saveDraft).toContain("status: 'draft'")
    expect(saveDraft).toContain('title: draftTitle(tree.title)')
    expect(saveDraft).toContain('class_ids: assignedClassIds')
    expect(saveDraft).not.toContain("'classes'")
    expect(saveDraft).not.toContain('syllabus_id')
    expect(saveDraft).not.toContain("setError('Syllabus title is required')")
  })
})

describe('leaving the editor', () => {
  const editor = page.slice(page.indexOf('export function SyllabusEditor'), page.indexOf('export default function SyllabusIndexPage'))
  const index = page.slice(page.indexOf('export default function SyllabusIndexPage'))

  it('decides from what changed, not only from whether the syllabus came from AI', () => {
    expect(editor).toContain('syllabusLeaveChoice({')
    expect(editor).toContain('editorSnapshot({')
  })

  it('arms the tab-close warning and the link guard on that decision', () => {
    expect(editor).toContain("window.addEventListener('beforeunload'")
    expect(editor).toContain("document.addEventListener('click'")
    expect(editor).toContain('<SaveOrDiscardSyllabusDialog')
  })

  it('no longer asks the old two-button question anywhere', () => {
    expect(page).not.toContain('UNSAVED_DRAFT_LEAVE_PROMPT')
    expect(index).not.toContain("window.addEventListener('beforeunload'")
  })
})

describe('drafts stay out of the quiz pages', () => {
  it('the quiz bank and the quiz editor offer published syllabi only', () => {
    expect(read('./quizzes.jsx')).toContain('publishedSyllabi(')
    expect(read('./quizzes.$quizId.jsx')).toContain('publishedSyllabi(')
  })
})

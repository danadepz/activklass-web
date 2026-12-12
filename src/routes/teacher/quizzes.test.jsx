/**
 * The Quizzes list card counts what the quiz actually holds (T-37, andecobs-53).
 *
 * The card read two stored fields, `question_count` and `total_points`, that
 * nothing in this client ever writes: quizzes are Firestore-direct here, and
 * the only writer of `question_count` in the project is the Flask model, which
 * this path never touches. So every card fell through to `?? 0` and reported a
 * published five-question quiz as ITEMS 0 / POINTS 0 — permanently, for every
 * quiz made in the web app. It surfaced in the tester's screenshot of a
 * different report rather than as a complaint of its own.
 *
 * The list query already returns whole documents, so `questions` is on the
 * object the card renders. What is pinned here is the card counting them, and
 * still preferring a stored value when the backend did write one.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const state = { quizzes: [], classes: [] }

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isLoading: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock('react-router-dom', () => ({
  Link: ({ children }) => children,
  useNavigate: () => () => {},
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
}))
vi.mock('@/lib/firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(), getDoc: vi.fn(), serverTimestamp: vi.fn(), setDoc: vi.fn(), deleteDoc: vi.fn(),
}))
vi.mock('@/context/useAuth', () => ({ useAuth: () => ({ profile: { id: 'T1', role: 'teacher' } }) }))
vi.mock('@/hooks/useQuizzes', () => ({
  quizzesKey: () => ['fs-quizzes'],
  useQuizzes: () => ({ data: state.quizzes, isLoading: false, refetch: vi.fn() }),
}))
vi.mock('@/hooks/useTeacherClasses', () => ({ useTeacherClasses: () => ({ data: state.classes }) }))
vi.mock('@/hooks/useSyllabi', () => ({ useSyllabi: () => ({ data: [] }) }))
vi.mock('@/hooks/useMySubscription', () => ({ useMySubscription: () => ({ locks: {} }) }))
vi.mock('@/components/ui/dialogs', () => ({ confirmDialog: vi.fn(async () => true) }))
vi.mock('@/components/ui/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/ui/useDialogBehavior', () => ({
  useDialogBehavior: () => ({ overlayProps: {}, panelProps: {} }),
}))
vi.mock('@/lib/ai', () => ({ draftToQuestions: vi.fn(), generateQuiz: vi.fn(), QUIZ_TYPES: [] }))

import QuizzesIndexPage, { GenerateQuizModal } from './quizzes.jsx'

const q = (over) => ({
  id: 'q1', title: 'Chapter 5 Quiz', status: 'published', class_ids: [], ...over,
})

/** The question count and points as the card renders them. Since the
 *  2026-12-12 redesign they share one chip, "5 Questions · 7 pts", where
 *  there were two cells (Items, Points). */
function counts(quiz) {
  state.quizzes = [quiz]
  const html = renderToStaticMarkup(<QuizzesIndexPage />)
  const m = html.match(/data-chip="size"[^>]*>(\d+) Questions? · (\d+) pts</)
  expect(m, 'no size chip rendered').toBeTruthy()
  return { items: m[1], points: m[2] }
}

describe('Quizzes list card counts (T-37)', () => {
  it('counts the questions on the quiz, not a field nothing writes', () => {
    // The tester's quiz: five questions, seven points, card said 0 / 0.
    const questions = [
      { points: 2 }, { points: 1 }, { points: 1 }, { points: 2 }, { points: 1 },
    ]
    expect(counts(q({ questions }))).toEqual({ items: '5', points: '7' })
  })

  it('still shows zero for a quiz that genuinely has no questions', () => {
    expect(counts(q({ questions: [] }))).toEqual({ items: '0', points: '0' })
  })

  it('does not fall over on a quiz with no questions field at all', () => {
    expect(counts(q({}))).toEqual({ items: '0', points: '0' })
  })

  it('prefers a stored count when the backend actually wrote one', () => {
    // A quiz that came through Flask carries its own counts; those win.
    const stored = q({ questions: [{ points: 1 }], question_count: 9, total_points: 40 })
    expect(counts(stored)).toEqual({ items: '9', points: '40' })
  })

  it('treats a question with no points as zero rather than NaN', () => {
    expect(counts(q({ questions: [{ points: 3 }, {}] }))).toEqual({ items: '2', points: '3' })
  })
})

/**
 * The card names the class and its subject (T-36, andecobs-53).
 *
 * The second half of the same ticket that produced T-37, and visible in the
 * same screenshot: the chip read "Newton" while `subject` sat unused on the
 * class object beside `section`. He asked for both, "morag ma same same pud sa
 * atong LMS sa UC". The Assign modal in this very file already wrote them
 * together, so the wording was settled before the fix.
 *
 * The header half of the ticket is locked in `quizAssignmentLabel.test.js`.
 */

/** The assignment chips as the card renders them. */
function chips(quiz, classes) {
  state.quizzes = [quiz]
  state.classes = classes
  const html = renderToStaticMarkup(<QuizzesIndexPage />)
  return [...html.matchAll(/<span data-chip="class"[^>]*>([^<]*)<\/span>/g)]
    .map((m) => m[1].trim())
}

const klass = (id, section, subject) => ({ id, section, subject, teacher_id: 'T1' })

describe('Quizzes list card names the class (T-36)', () => {
  it('carries the section and the subject, not the section alone', () => {
    // His screenshot: a chip reading just "Newton".
    const got = chips(q({ class_ids: ['c1'] }), [klass('c1', 'Newton', 'Science 9')])
    expect(got).toContain('Newton · Science 9')
    expect(got).not.toContain('Newton')
  })

  it('uses the separator this product already uses, not a comma or brackets', () => {
    const got = chips(q({ class_ids: ['c1'] }), [klass('c1', 'Newton', 'Science 9')])
    expect(got.join(' ')).not.toMatch(/Newton,|Newton \(/)
  })

  it('keeps one chip per class when a quiz is assigned to several', () => {
    const got = chips(q({ class_ids: ['c1', 'c2'] }), [
      klass('c1', 'Newton', 'Science 9'),
      klass('c2', 'Curie', 'Physics 11'),
    ])
    expect(got).toEqual(expect.arrayContaining(['Newton · Science 9', 'Curie · Physics 11']))
  })

  it('shows the section alone when the class has no subject on it', () => {
    // Seeded and older classes can lack the field; "Newton · undefined" would
    // be worse than what he complained about.
    const got = chips(q({ class_ids: ['c1'] }), [klass('c1', 'Newton', undefined)])
    expect(got).toContain('Newton')
    expect(got.join(' ')).not.toMatch(/undefined/)
  })

  // "Not assigned" became the prototype's "No Class Yet" (2026-12-12).
  it('says "No Class Yet" when the quiz has no class', () => {
    expect(chips(q({ class_ids: [] }), [])).toContain('No Class Yet')
  })
})

/**
 * The Generate Quiz with AI dialog walks a first-time teacher through it, and
 * no longer names a model (T-59, andecobs-78).
 *
 * The sister of T-58 on the syllabus dialog. His screenshot was the dialog
 * as it opened -- class picked, Topic Description empty, 10 questions,
 * "Apply", Multiple choice -- and one paragraph of guidance that was both
 * wrong ("local Llama 3, with a math fallback": the backend had been on
 * another model for weeks) and a vendor name in text a teacher reads, which
 * CLAUDE.md forbids outright. Nothing said the topic list comes from the
 * picked class, that a syllabus topic fences the questions to its learning
 * objectives, what "Bloom's level" means, or that the draft opens in the
 * editor to be reviewed before it is published.
 *
 * Pinned: the guide block, folded, with its four steps; the relabelled
 * thinking-level select and its hint; and no model or vendor named. The
 * modal is exported for this -- it opens on a click, which a static render
 * cannot do (the same reason register.jsx lifted WrongPathNudge).
 */
const openGenerate = (classes = [klass('c1', 'Curie', 'Special Science Program')], initialClassId = '') =>
  renderToStaticMarkup(<GenerateQuizModal classes={classes} onClose={() => {}} initialClassId={initialClassId} />)

const guideOf = (html) => html.match(/<details[^>]*>[\s\S]*?<\/details>/)?.[0] ?? ''

describe('Generate Quiz with AI — the guide a first-time teacher opens on to (T-59)', () => {
  it('names no model or vendor anywhere in the dialog', () => {
    // The sentence he read said "local Llama 3". The backend is not on it,
    // and a teacher-facing string names no vendor either way.
    expect(openGenerate()).not.toMatch(/llama|gemini|openai|anthropic|claude|firebase|math fallback/i)
  })

  // The folded "How to get a good draft" block is gone (2026-12-12, owner:
  // follow the prototype). Its four steps now sit where they apply: the class
  // step says its topics fill the list, the topic note says a syllabus topic
  // keeps questions to the lesson, and the header says nothing reaches
  // students before review and publish.
  it('says what each step does where it is asked, not in a folded guide', () => {
    const html = openGenerate()
    expect(html).not.toContain('<details')
    expect(html).toContain('Pick one class. The quiz is drafted for it, and its syllabus topics fill the list below.')
    expect(html).toContain('questions stay inside its learning objectives')
    expect(html).toContain('reaches students until you review and publish it.')
  })

  it('heads the levels "Thinking Levels (Bloom\'s Taxonomy)" and says what they mean', () => {
    const html = openGenerate()
    expect(html).toContain('Thinking Levels (Bloom&#x27;s Taxonomy)')
    expect(html).not.toMatch(/>Bloom&#x27;s level</)
    expect(html).toContain('Lower levels check recall; higher levels ask students to reason and create.')
  })

  /* The other two pieces of help were to stay as they were: the no-syllabus
     Tip when the class has no topics to offer. Both classes here have none
     (useSyllabi is stubbed empty), so the Tip must still show under the
     guide, not be replaced by it. Since 2026-09-13 a class has to be picked
     before the Tip means anything, so this opens with one picked. */
  it('keeps the "build a syllabus first" tip for a class with no topics', () => {
    expect(openGenerate(undefined, 'c1')).toContain('build a syllabus first')
  })
})

/**
 * The class comes first (2026-09-13, owner request). The dialog used to open
 * with the first class already picked, so a quiz landed on it by default and
 * the topic list was that class's before the teacher had chosen anything.
 * Now it opens on "Choose a class", and everything below the class select
 * sits in a disabled <fieldset> -- greyed, inert -- with Generate draft
 * disabled too, until a class is picked. A class the URL carried (the class
 * page's "+ Add -> Quiz") still arrives picked, and then nothing is gated.
 */
describe('Generate Quiz with AI — the class is picked first', () => {
  // Since 2026-12-12 the class is one choice in a searchable picker grouped by
  // subject (QuizClassPicker), not a <select>; it still opens on nothing picked.
  it('opens on "Choose a Class" with the rest of the form disabled', () => {
    const html = openGenerate()
    expect(html).toMatch(/<button[^>]*aria-haspopup="listbox"[^>]*>[\s\S]*?Choose a Class/)
    expect(html).toMatch(/<fieldset disabled/)
    expect(html).toContain('unlock the rest of the form')
    expect(html).not.toContain('build a syllabus first')
    const generate = html.match(/<button[^>]*>Choose a Class First/)?.[0]
    expect(generate).toContain(' disabled=""')
  })

  it('opens ungated when the class arrived on the URL', () => {
    const html = openGenerate(undefined, 'c1')
    expect(html).not.toMatch(/<fieldset disabled/)
    expect(html).not.toContain('unlock the rest of the form')
    const generate = html.match(/<button[^>]*>Generate 10 Questions/)?.[0]
    expect(generate).toBeTruthy()
    expect(generate).not.toContain(' disabled=""')
  })
})

/**
 * Clear Form (2026-09-13, owner request) -- the same control as the Generate
 * Syllabus dialog. Static render, so: present, disabled on open, type="button"
 * (this dialog is a <form>, so anything else would submit), ahead of Cancel.
 */
describe('Generate Quiz with AI — Clear Form', () => {
  it('opens with a disabled "Clear Form" button ahead of Cancel', () => {
    const html = openGenerate()
    const clear = html.match(/<button[^>]*>Clear Form<\/button>/)?.[0]
    expect(clear).toBeTruthy()
    expect(clear).toContain('type="button"')
    expect(clear).toContain(' disabled=""')
    expect(html.indexOf('Clear Form')).toBeLessThan(html.indexOf('>Cancel<'))
  })
})

import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { collection, deleteDoc, doc, getDocs, query, where, writeBatch, serverTimestamp, setDoc } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { generateSyllabus, MELC_STATUS_LABEL } from '@/lib/ai'
import { useAuth } from '@/context/useAuth'
import { Plus, Trash, Edit, Eye, Sparkles } from '@/components/icons'
import { ink, heading } from '@/theme'
import { useTeacherClasses } from '@/hooks/useTeacherClasses'
import { classEducationLevel } from '@/lib/classForm'
import { CURRICULA, allowedCurricula } from '@/lib/schoolCurriculum'
import { useSyllabi } from '@/hooks/useSyllabi'
import { normalizeScope, resolveSyllabusScope } from '@/lib/syllabusScope'
import { applyClassIdsForDraft, classesForSubject, subjectKey, subjectLabel } from '@/lib/subjectMatch'
import GenerateModuleModal from './GenerateModuleModal'
import SyllabusScopeFields from './SyllabusScopeFields'
import SyllabusValidationPanel from './SyllabusValidationPanel'
import GenerationProgress from '@/components/ui/GenerationProgress'
import { uploadAttachment, isSafeLink } from '@/lib/attachments'
import { extractSyllabusFile, syllabusTemplateUrl, validateSyllabusFile } from '@/lib/syllabusExtraction'
import { toSavedModules } from '@/lib/syllabusSave'
import { setTopicLink } from '@/lib/topicRelations'
import {
  confirmImportBeforeSave,
  effectiveImportStatus,
  importReview,
  needsImportAcknowledgement,
} from '@/lib/syllabusImportReview'
import AttachmentField from '@/components/AttachmentField'
import { confirmDialog } from '@/components/ui/dialogs'
import { toast } from '@/components/ui/toast'
import { SkeletonList } from '@/components/ui/Skeleton'
import { useAsyncAction } from '@/components/ui/useAsyncAction'
import { useDialogBehavior } from '@/components/ui/useDialogBehavior'
import { draftTitle, isDraftSyllabus, splitSyllabi } from '@/lib/syllabusStatus'
import { editorSnapshot, syllabusLeaveChoice } from './syllabusLeave'
import SaveOrDiscardSyllabusDialog from './SaveOrDiscardSyllabusDialog'
import SyllabusView from './SyllabusView'

let keyCounter = 0
const newKey = () => `k${++keyCounter}`
const newId = () =>
  globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random().toString(36).slice(2)}`

/**
 * The `source` a save writes. An uploaded draft, and any reopened syllabus that
 * was uploaded, stays 'uploaded'; AI keeps 'ai_generated'; everything else is
 * 'manual'. Without this a re-save silently relabelled uploads as typed.
 */
export function syllabusSaveSource({ isAiDraft = false, isUploadedDraft = false, treeSource } = {}) {
  if (isAiDraft || treeSource === 'ai_generated') return 'ai_generated'
  if (isUploadedDraft || treeSource === 'uploaded') return 'uploaded'
  return 'manual'
}

export function toDraftState(tree, source) {
  return {
    title: tree.title ?? '',
    description: tree.description ?? '',
    source,
    // The assignment travels with the rest of the state, or the editor opens
    // with every class unticked and save writes that emptiness back as fact
    // (T-39). A generated tree has none; the draft path sets it explicitly.
    class_ids: tree.class_ids ?? [],
    // Optional and additive. Documents saved before D-03 have no scope and
    // open with an empty object; nothing here is inferred from the title,
    // class, subject code, grade or institution.
    scope: normalizeScope(tree.scope),
    modules: (tree.modules ?? []).map((m) => ({
      _key: newKey(),
      id: m.id ?? null,
      title: m.title ?? '',
      description: m.description ?? '',
      published: m.published !== false,
      topics: (m.topics ?? []).map((t) => ({
        _key: newKey(),
        id: t.id ?? null,
        title: t.title ?? '',
        // Kept, not dropped: the status beside a code is the only thing that
        // tells a teacher whether it was ever checked (see MelcCode below).
        melc_code: t.melc_code ?? '',
        melc_status: t.melc_status ?? null,
        objectivesText: (t.learning_objectives ?? t.objectives ?? []).join('\n'),
        // Teacher-decided curriculum matches (lib/topicCurriculum.js). Carried
        // through untouched; stale rows are dropped at save, not here.
        curriculum_refs: Array.isArray(t.curriculum_refs) ? t.curriculum_refs : [],
        // Teacher-confirmed links to other sub-modules (lib/topicRelations.js).
        related_topic_ids: Array.isArray(t.related_topic_ids) ? t.related_topic_ids : [],
        related_topic_links: Array.isArray(t.related_topic_links) ? t.related_topic_links : [],
        resources: (t.resources ?? []).map((r) => ({
          _key: newKey(),
          id: r.id ?? null,
          title: r.title ?? '',
          resource_type: r.resource_type ?? 'file',
          url: r.url ?? '',
          content_markdown: r.content_markdown ?? '',
        })),
      })),
    })),
  }
}

/**
 * Whether an in-app click should be intercepted and confirmed before it
 * navigates away. T-102 (triplecookiemonster-130) armed it for an unsaved AI
 * draft only; since 2026-12-07 `isAiDraft` is simply "the editor has something
 * to lose" (syllabusLeaveChoice), and what it asks is the Save / Discard /
 * Keep Editing popup. Exported so the targeting is provable without a browser
 * -- the capture-phase listener in `SyllabusEditor` builds this same shape of
 * event.
 *
 * React Router's own `useBlocker` needs a data router and `main.jsx` mounts
 * `<BrowserRouter>` (same constraint as `quizzes.$quizId.jsx`'s dirty-quiz
 * guard), so in-app navigation is caught by intercepting the click instead.
 */
export function draftLeaveTarget({ isAiDraft, event, currentPathname }) {
  if (!isAiDraft) return null
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return null
  }
  const anchor = event.target?.closest?.('a[href]')
  if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return null
  const href = anchor.getAttribute('href')
  // In-app routes only: '//host' is another origin, and a link back to this
  // same page is not leaving.
  if (!href?.startsWith('/') || href.startsWith('//') || href === currentPathname) return null
  return href
}

function emptyTopic() {
  return { _key: newKey(), id: null, title: '', objectivesText: '', resources: [] }
}

function emptyModule() {
  return { _key: newKey(), id: null, title: '', description: '', published: true, topics: [emptyTopic()] }
}

/**
 * What we actually know about a generated topic's competency code.
 *
 * Only a generated topic carries `melc_status`; one a teacher typed has none
 * and shows nothing. The wording is `MELC_STATUS_LABEL` verbatim -- the AI lane
 * owns what we are entitled to claim about a code, and restating it in our own
 * words here is exactly how the page and the checker drift apart.
 *
 * A bare code reads as DepEd-confirmed, because nothing beside it says otherwise.
 */
function MelcCode({ code, status }) {
  // No label means a status this page has no wording for. Showing the code
  // alone is the bug being fixed, so show nothing at all instead.
  const label = status ? MELC_STATUS_LABEL[status] : null
  if (!label) return null
  const tone = {
    unverified: 'bg-amber-50 border-amber-200 text-amber-900',
    grade_mismatch: 'bg-amber-50 border-amber-200 text-amber-900',
    malformed: 'bg-red-50 border-red-200 text-red-700',
    absent: 'bg-slate-100 border-slate-200 text-slate-500',
  }[status]
  return (
    <div className={`mt-2 flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${tone}`}>
      {code && <span className="font-mono font-semibold tracking-tight">{code}</span>}
      <span>{label}</span>
    </div>
  )
}

export function TopicResourceEditor({ syllabusId, topic, onChange }) {
  const [addingType, setAddingType] = useState(null) // null, 'file', 'link', 'rich_text'
  const [title, setTitle] = useState('')
  const [url, setUrl] = useState('')
  const [contentMarkdown, setContentMarkdown] = useState('')
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState(null)

  const resources = topic.resources ?? []

  const handleAdd = () => {
    if (!title.trim()) {
      setError('Title is required')
      return
    }
    if (addingType === 'link' && !isSafeLink(url)) {
      // Pilot feedback: "1" was accepted as a link. http(s) URLs only -- same
      // rule AttachmentField applies to pasted links.
      setError(url.trim() ? 'That is not a valid link. It should start with https://' : 'URL is required')
      return
    }
    if (addingType === 'rich_text' && !contentMarkdown.trim()) {
      setError('Content markdown is required')
      return
    }

    const newRes = {
      _key: newKey(),
      id: null,
      title: title.trim(),
      resource_type: addingType,
      url: addingType === 'rich_text' ? '' : url.trim(),
      content_markdown: addingType === 'rich_text' ? contentMarkdown : '',
    }

    onChange([...resources, newRes])
    resetForm()
  }

  const resetForm = () => {
    setAddingType(null)
    setTitle('')
    setUrl('')
    setContentMarkdown('')
    setError(null)
  }

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return

    setUploading(true)
    setError(null)
    try {
      const downloadUrl = await uploadAttachment(
        `learning_materials/${syllabusId}/${newId()}-${file.name}`,
        file,
      )

      const newRes = {
        _key: newKey(),
        id: null,
        title: title.trim() || file.name,
        resource_type: 'file',
        url: downloadUrl,
        content_markdown: '',
      }

      onChange([...resources, newRes])
      resetForm()
    } catch (err) {
      setError(err.message)
    } finally {
      setUploading(false)
    }
  }

  const handleRemove = (resKey) => {
    onChange(resources.filter(r => r._key !== resKey))
  }

  return (
    <div className="mt-4 border-t border-slate-200/80 pt-3 space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Learning Materials</span>
        {!addingType && (
          <div className="flex gap-2">
            <button
              onClick={() => { setAddingType('file'); setTitle(''); }}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-800 transition flex items-center gap-1 bg-indigo-50 px-2 py-1 rounded"
            >
              📄 Upload File
            </button>
            <button
              onClick={() => { setAddingType('link'); setTitle(''); setUrl(''); }}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-800 transition flex items-center gap-1 bg-indigo-50 px-2 py-1 rounded"
            >
              🔗 Add Link
            </button>
            <button
              onClick={() => { setAddingType('rich_text'); setTitle(''); setContentMarkdown(''); }}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-800 transition flex items-center gap-1 bg-indigo-50 px-2 py-1 rounded"
            >
              ✍️ Write Note
            </button>
          </div>
        )}
      </div>

      {error && (
        <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded px-2 py-1">{error}</p>
      )}

      {/* Add Resource Forms */}
      {addingType === 'file' && (
        <div className="bg-white border border-indigo-100 rounded-lg p-3 space-y-3 shadow-sm">
          <div className="flex justify-between items-center">
            <span className="text-xs font-bold text-slate-700">📄 Upload File</span>
            <button onClick={resetForm} title="Cancel" aria-label="Cancel adding this resource" className="text-slate-400 hover:text-slate-600 font-bold text-sm">×</button>
          </div>
          <input
            type="text"
            placeholder="Display title (optional, defaults to filename)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded border border-slate-300 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
          <div className="flex items-center gap-2">
            <input
              type="file"
              disabled={uploading}
              onChange={handleFileUpload}
              className="block w-full text-xs text-slate-500 file:mr-2 file:py-1 file:px-2 file:rounded file:border-0 file:text-xs file:font-semibold file:bg-slate-100 file:text-slate-700 hover:file:bg-slate-200 cursor-pointer"
            />
            {uploading && <span className="text-xs text-indigo-600 animate-pulse">Uploading...</span>}
          </div>
          <div className="border-t border-slate-200/70 pt-2">
            <p className="text-[11px] text-slate-500 mb-1.5">
              Or attach it by link instead.
            </p>
            <AttachmentField
              compact
              label=""
              storagePath={`learning_materials/${syllabusId}`}
              onAttached={(url, meta) => {
                onChange([...resources, {
                  _key: newKey(),
                  id: null,
                  title: title.trim() || meta?.name || 'Attachment',
                  // A pasted link is stored as a link resource, not a file: the
                  // reader renders them the same but only 'file' implies we hold
                  // the bytes, and we do not.
                  resource_type: meta?.kind === 'file' ? 'file' : 'link',
                  url,
                  content_markdown: '',
                }])
                resetForm()
              }}
            />
          </div>
        </div>
      )}

      {addingType === 'link' && (
        <div className="bg-white border border-indigo-100 rounded-lg p-3 space-y-2 shadow-sm">
          <div className="flex justify-between items-center">
            <span className="text-xs font-bold text-slate-700">🔗 Add Link</span>
            <button onClick={resetForm} title="Cancel" aria-label="Cancel adding this resource" className="text-slate-400 hover:text-slate-600 font-bold text-sm">×</button>
          </div>
          <input
            type="text"
            placeholder="Link title (e.g. Lecture Slides)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded border border-slate-300 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
          <input
            type="url"
            placeholder="Link URL (e.g. https://slides.com/...)"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="w-full rounded border border-slate-300 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
          <div className="flex justify-end gap-2 pt-1">
            <button onClick={resetForm} className="px-2 py-1 text-xs text-slate-500 hover:bg-slate-100 rounded">Cancel</button>
            <button onClick={handleAdd} className="px-2 py-1 text-xs text-white bg-indigo-600 hover:bg-indigo-700 rounded font-semibold">Save Link</button>
          </div>
        </div>
      )}

      {addingType === 'rich_text' && (
        <div className="bg-white border border-indigo-100 rounded-lg p-3 space-y-2 shadow-sm">
          <div className="flex justify-between items-center">
            <span className="text-xs font-bold text-slate-700">✍️ Write Note (Markdown)</span>
            <button onClick={resetForm} title="Cancel" aria-label="Cancel adding this resource" className="text-slate-400 hover:text-slate-600 font-bold text-sm">×</button>
          </div>
          <input
            type="text"
            placeholder="Note title (e.g. Week 1 Instructions)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded border border-slate-300 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
          <textarea
            rows={3}
            placeholder="Write markdown here..."
            value={contentMarkdown}
            onChange={(e) => setContentMarkdown(e.target.value)}
            className="w-full rounded border border-slate-300 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500 font-mono"
          />
          <div className="flex justify-end gap-2 pt-1">
            <button onClick={resetForm} className="px-2 py-1 text-xs text-slate-500 hover:bg-slate-100 rounded">Cancel</button>
            <button onClick={handleAdd} className="px-2 py-1 text-xs text-white bg-indigo-600 hover:bg-indigo-700 rounded font-semibold">Save Note</button>
          </div>
        </div>
      )}

      {/* Resources List */}
      {resources.length > 0 && (
        <div className="space-y-1.5">
          {resources.map((res) => {
            let icon = '📄'
            if (res.resource_type === 'link') icon = '🔗'
            if (res.resource_type === 'rich_text') icon = '✍️'

            return (
              <div key={res._key} className="bg-white border border-slate-150 rounded px-2.5 py-1.5 text-xs shadow-sm">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-sm">{icon}</span>
                    <span className="font-semibold text-slate-700 truncate">{res.title}</span>
                    {res.resource_type === 'link' && (
                      <span className="text-[10px] text-slate-400 truncate max-w-[120px]">({res.url})</span>
                    )}
                  </div>
                  <button
                    onClick={() => handleRemove(res._key)}
                    className="text-slate-400 hover:text-red-500 font-bold ml-2 text-sm"
                    title="Remove resource"
                  >
                    ×
                  </button>
                </div>
                {/* T-249: a note -- typed or AI-generated -- is read and edited here
                    before Save; nothing reaches students until the syllabus is saved. */}
                {res.resource_type === 'rich_text' && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-[11px] text-slate-500">Read and Edit</summary>
                    <textarea
                      aria-label={`Edit ${res.title}`}
                      rows={6}
                      value={res.content_markdown ?? ''}
                      onChange={(e) => onChange(resources.map((r) => (
                        r._key === res._key ? { ...r, content_markdown: e.target.value } : r
                      )))}
                      className="mt-1 w-full border border-slate-200 rounded px-2 py-1 text-xs text-slate-700"
                    />
                  </details>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function move(list, index, delta) {
  const next = [...list]
  const target = index + delta
  if (target < 0 || target >= next.length) return list
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}

const QUARTERS = [
  { value: '', label: 'Whole school year' },
  { value: '1', label: 'Quarter 1' },
  { value: '2', label: 'Quarter 2' },
  { value: '3', label: 'Quarter 3' },
  { value: '4', label: 'Quarter 4' },
]

/** "Grade 11" / "G12" → 11 / 12; anything else → null. */
function gradeNumber(gradeLevel) {
  const m = /(?:grade|g)\s*(\d{1,2})\b/i.exec(gradeLevel ?? '')
  return m ? Number(m[1]) : null
}

// PDF upload flag: flipping it only changes this copy and the picker's accept list.
// validateSyllabusFile (lib/syllabusExtraction.js) and POST /api/syllabus/extract
// still accept .docx only, so turn this on together with those.
const SYLLABUS_PDF_UPLOAD = false
const UPLOAD_SYLLABUS_SUBTITLE = SYLLABUS_PDF_UPLOAD
  ? 'ActivKlass only accepts syllabi that follow the provided template format. Download the template, complete it, and then attach the file (.docx or .pdf only).'
  : 'ActivKlass only accepts syllabi that follow the provided template format. Download the template, complete it, then attach the file (.docx only).'
const UPLOAD_SYLLABUS_ACCEPT = SYLLABUS_PDF_UPLOAD
  ? '.docx,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf'
  : '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export function UploadSyllabusModal({ onClose, onAttach }) {
  const { overlayProps, panelProps } = useDialogBehavior(onClose, { label: 'Manually Upload Syllabus' })
  return (
    <div {...overlayProps} className="fixed inset-0 bg-slate-900/50 flex items-center justify-center px-4 z-50">
      <div {...panelProps} className="bg-white rounded-xl p-6 w-full max-w-md space-y-4 shadow-2xl">
        <div>
          <h3 className="text-lg font-semibold text-slate-800">Manually Upload Syllabus</h3>
          <p className="text-sm text-slate-500 mt-1">{UPLOAD_SYLLABUS_SUBTITLE}</p>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <a
            href={syllabusTemplateUrl()}
            download
            className="flex items-center gap-1.5 rounded-lg border border-sky-200 text-sky-700 bg-white px-4 py-2 text-sm font-medium hover:bg-sky-50"
          >
            Download Template
          </a>
          <button
            type="button"
            onClick={onAttach}
            className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium transition hover:brightness-110"
            style={{ background: '#0E2A5C', color: '#FAFAF6', border: 'none', cursor: 'pointer' }}
          >
            Attach File
          </button>
        </div>
      </div>
    </div>
  )
}

export function GenerateModal({ classes = [], schoolCurricula = null, onClose, onDraft }) {
  const { overlayProps, panelProps } = useDialogBehavior(onClose, { label: 'Generate a syllabus with AI', closeOnBackdrop: false })
  const [classId, setClassId] = useState('')
  const [subjectCode, setSubjectCode] = useState('')
  const [subjectDesc, setSubjectDesc] = useState('')
  const [gradeLevel, setGradeLevel] = useState('')
  const [curriculum, setCurriculum] = useState('')
  const [customCurriculum, setCustomCurriculum] = useState('')
  const [curriculumVersion, setCurriculumVersion] = useState('')
  const [curriculumFamily, setCurriculumFamily] = useState('')
  const [quarter, setQuarter] = useState('')
  const [strand, setStrand] = useState('')
  const [program, setProgram] = useState('')
  const [courseCode, setCourseCode] = useState('')
  const [educationLevel, setEducationLevel] = useState('')
  const [yearLevel, setYearLevel] = useState('')
  const [trainingLevel, setTrainingLevel] = useState('')
  const [qualificationLevel, setQualificationLevel] = useState('')
  const [institutionId, setInstitutionId] = useState('')
  const [country, setCountry] = useState('')
  const [jurisdiction, setJurisdiction] = useState('')
  const [durationWeeks, setDurationWeeks] = useState(10)
  const [notes, setNotes] = useState('')
  const [error, setError] = useState(null)
  const [generating, setGenerating] = useState(false)

  const clazz = classes.find((c) => c.id === classId) ?? null
  // An institution's admin chooses the curricula, not the teacher (owner,
  // 2026-12-10). null = no school (solo): the full dropdown. Otherwise one
  // shows fixed, several give a dropdown of only those, none blocks Generate.
  const allowed = schoolCurricula
  const schoolPick = allowed
    ? (allowed.length === 1 ? allowed[0] : allowed.includes(curriculum) ? curriculum : '')
    : null
  const blocked = allowed?.length === 0
  const chosen = schoolPick ?? curriculum
  const isCollege = clazz
    ? classEducationLevel(clazz) === 'College'
    : chosen.startsWith('ched') || educationLevel.trim() === 'College'
  const effectiveCurriculum = schoolPick ?? (curriculum === 'custom' ? customCurriculum.trim() : curriculum)

  // Picking a class fills five fields at once, so a wrong pick used to mean
  // emptying each by hand (or Cancel and reopen, which nobody guesses). Clear
  // puts the form back to how it opened; no confirm, it is a reset, not a
  // delete. Disabled while nothing has been entered so it never looks broken.
  const isBlank =
    !classId && !subjectCode && !subjectDesc && !gradeLevel && !curriculum &&
    !customCurriculum && !curriculumVersion && !curriculumFamily &&
    !quarter && !strand && !program && !courseCode && !educationLevel &&
    !yearLevel && !trainingLevel && !qualificationLevel && !institutionId &&
    !country && !jurisdiction && durationWeeks === 10 && !notes
  function clearForm() {
    setClassId('')
    setSubjectCode('')
    setSubjectDesc('')
    setGradeLevel('')
    setCurriculum('')
    setCustomCurriculum('')
    setCurriculumVersion('')
    setCurriculumFamily('')
    setQuarter('')
    setStrand('')
    setProgram('')
    setCourseCode('')
    setEducationLevel('')
    setYearLevel('')
    setTrainingLevel('')
    setQualificationLevel('')
    setInstitutionId('')
    setCountry('')
    setJurisdiction('')
    setDurationWeeks(10)
    setNotes('')
    setError(null)
  }
  const grade = gradeNumber(gradeLevel)
  const isSeniorHigh = !isCollege && (grade === 11 || grade === 12)
  const curriculumHint = CURRICULA.find((c) => c.value === chosen)?.hint

  const inputCls =
    'rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-white w-full'

  /* A class already knows its code, name and level -- the teacher was retyping
     all three. Picking one fills them and the curriculum; every field stays
     editable after, and "none" leaves whatever is typed alone. */
  function pickClass(id) {
    setClassId(id)
    const c = classes.find((x) => x.id === id)
    if (!c) return
    setSubjectCode(c.subject_code ?? '')
    setSubjectDesc(c.subject ?? '')
    setGradeLevel(c.grade_level ?? '')
    setEducationLevel(c.education_level ?? '')
    // A class supplies subject/level data, but no framework is inferred from
    // it. The teacher chooses a framework explicitly; empty remains neutral.
    setCurriculum('')
    setCustomCurriculum('')
    if (classEducationLevel(c) === 'College') setQuarter('')
  }

  function typeGradeLevel(value) {
    setGradeLevel(value)
    // Never select an official framework from a typed level. The teacher
    // chooses one, or leaves it empty for framework-neutral generation.
  }

  /**
   * Both the banner and the toast, on purpose.
   *
   * This panel is `max-h-[90vh] overflow-y-auto` and the banner renders above
   * the fields and a notes textarea, with "✨ Generate" below all of them. The
   * banner alone is therefore only reliable while the panel fits the viewport
   * -- and the fields are `grid-cols-1 sm:grid-cols-2`, so below 640px they
   * stack and the panel is at its tallest exactly when the viewport is at its
   * shortest. On a narrow or short screen the teacher scrolls down to press
   * Generate, the button drops back to its idle label, and the reason is
   * off-screen above: the failure reads as nothing having happened. Same shape
   * as the quiz-builder publish bug (BACKLOG 25).
   *
   * The toast is what makes it viewport-independent; the banner stays for the
   * detail and for anyone who never scrolled.
   */
  function fail(message) {
    setError(message)
    toast.error(message)
  }

  async function generate() {
    if (blocked) {
      fail('Your school admin has not chosen a curriculum yet. Ask them to choose one first.')
      return
    }
    if (allowed && !schoolPick) {
      fail('Choose one of your school’s curricula.')
      return
    }
    if (!subjectCode.trim() && !subjectDesc.trim()) {
      fail('Please provide a subject code or description')
      return
    }
    // No curriculum is a valid choice: the backend generates framework-neutral
    // content. Selecting the custom option requires an identifier, but an empty
    // identifier still means "no framework", not DepEd/CHED.
    if (curriculum === 'custom' && !customCurriculum.trim()) {
      fail('Enter the framework identifier, or choose No official standard.')
      return
    }
    setGenerating(true)
    setError(null)
    try {
      const draft = await generateSyllabus({
        subjectCode,
        subjectDescription: subjectDesc,
        gradeLevel,
        durationWeeks,
        notes,
        curriculum: effectiveCurriculum || undefined,
        curriculumVersion,
        curriculumFamily,
        quarter: !isCollege && quarter ? Number(quarter) : undefined,
        strand: strand || undefined,
        program: program || undefined,
        courseCode,
        educationLevel: educationLevel || clazz?.education_level,
        yearLevel,
        trainingLevel,
        qualificationLevel,
        institutionId,
        country,
        jurisdiction,
      })
      // The picked class and every class of the same subject and grade open
      // ticked under Apply to Classes (owner, 2026-12-16): an English 6 draft
      // is applied to the teacher's English 6 sections, never to Math or Grade 7.
      onDraft(draft, applyClassIdsForDraft(classes, subjectCode, classId, gradeLevel), {
        curriculum: effectiveCurriculum || undefined,
        curriculum_version: curriculumVersion.trim() || undefined,
        curriculum_family: curriculumFamily.trim() || undefined,
        subject: subjectDesc.trim(),
        subject_code: subjectCode.trim(),
        course_code: courseCode.trim() || undefined,
        education_level: (educationLevel || clazz?.education_level || '').trim() || undefined,
        grade_level: gradeLevel.trim(),
        year_level: yearLevel.trim() || undefined,
        training_level: trainingLevel.trim() || undefined,
        qualification_level: qualificationLevel.trim() || undefined,
        institution_id: institutionId.trim() || undefined,
        country: country.trim() || undefined,
        jurisdiction: jurisdiction.trim() || undefined,
        strand: strand.trim() || undefined,
        program: program.trim() || undefined,
        quarter: !isCollege && quarter ? Number(quarter) : undefined,
      })
    } catch (err) {
      fail(err.message)
      setGenerating(false)
    }
  }

  return (
    <div {...overlayProps} className="fixed inset-0 bg-slate-900/50 flex items-center justify-center px-4 z-50">
      <div {...panelProps} className="bg-white rounded-xl p-6 w-full max-w-5xl space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl">
        <h3 className="text-lg font-semibold text-slate-800">Generate Syllabus with AI</h3>
        <p className="text-sm text-slate-500">
          Pick a class or type the subject details. The draft follows the framework you choose below, or stays framework-neutral if you choose none - check it before you save.
        </p>

        {/* T-58: a first-time teacher filled the bare form, got a thin draft and
            generated again -- each run spends one of the day's generations.
            A native <details>, folded by default (owner, 2026-09-13: it
            pushed the form down on every open) -- the summary line stays
            visible so a first-timer can unfold it; no state, no component. Line 3 says what duration_weeks really does in the
            backend prompt (modules for an N-week term, about one topic a
            week), not what a teacher might assume (a date range). */}
        <details className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          <summary className="cursor-pointer select-none font-medium text-slate-700">How to get a good draft</summary>
          <ol className="mt-1.5 list-decimal space-y-1 pl-4 leading-snug">
            <li>Pick your class first - it fills the code, name and level for you, and the draft opens already applied to it. Other classes can be ticked in the editor.</li>
            <li>
              Check the curriculum. DepEd K-12 gives every topic a MELC code; "No official standard" (or no
              selection) leaves codes blank. Then pick the quarter (K-12), strand (Grades 11-12) or program
              (college). Use Additional context for TVET, institution-specific or international details.
            </li>
            <li>
              Duration sets how much the draft covers — it plans about one topic per week over that many weeks.
              Notes are where you say what to focus on or leave out; the more specific, the closer the draft.
            </li>
            <li>Generate makes a draft, not a syllabus: read it, edit it, then Save Syllabus.</li>
          </ol>
        </details>

        {error && (
          <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
        )}

        {classes.length > 0 && (
          <div>
            <label className="block text-sm font-medium text-slate-700">
              For class <span className="font-normal text-slate-400">(optional — fills in the details and applies the draft to this class and your other classes of the same subject and grade)</span>
            </label>
            <select value={classId} onChange={(e) => pickClass(e.target.value)} className={inputCls}>
              <option value="">— none —</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {[c.subject_code, c.subject, c.section].filter(Boolean).join(' · ')}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-medium text-slate-700">Subject Code</label>
            <input
              type="text"
              placeholder="e.g. MATH10 or GE-MMW"
              value={subjectCode}
              onChange={(e) => setSubjectCode(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">Subject Name</label>
            <input
              type="text"
              placeholder="e.g. Mathematics"
              value={subjectDesc}
              onChange={(e) => setSubjectDesc(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">Grade / Year Level</label>
            <input
              type="text"
              placeholder="e.g. Grade 10 or 2nd Year"
              value={gradeLevel}
              onChange={(e) => typeGradeLevel(e.target.value)}
              className={inputCls}
            />
            <p className="mt-1 text-xs text-slate-500">Decides which level fields show below. It does not select a framework.</p>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">Duration (Weeks)</label>
            <input
              type="number"
              min="1"
              max="40"
              value={durationWeeks}
              onChange={(e) => setDurationWeeks(Number(e.target.value))}
              className={inputCls}
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-700">Curriculum</label>
          {blocked ? (
            <p className="mt-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800" data-testid="school-curriculum-missing">
              Your school admin has not chosen a curriculum yet. Ask them to choose one before you generate a syllabus.
            </p>
          ) : allowed?.length === 1 ? (
            <>
              <p className={inputCls} data-testid="school-curriculum">
                {CURRICULA.find((c) => c.value === schoolPick)?.label ?? schoolPick}
              </p>
              <p className="mt-1 text-xs text-slate-500">Set by your school admin. {curriculumHint}</p>
            </>
          ) : allowed ? (
            <>
              <select value={schoolPick} onChange={(e) => setCurriculum(e.target.value)} className={inputCls} data-testid="school-curriculum-select">
                <option value="" disabled>Choose a Curriculum…</option>
                {CURRICULA.filter((c) => allowed.includes(c.value)).map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
              <p className="mt-1 text-xs text-slate-500">
                {curriculumHint ? `Chosen by your school admin. ${curriculumHint}` : 'Your school admin chose these curricula.'}
              </p>
            </>
          ) : (<>
          <select value={curriculum} onChange={(e) => setCurriculum(e.target.value)} className={inputCls}>
            <option value="">Choose a Curriculum…</option>
            {CURRICULA.map((c) => (
              <option key={c.value} value={c.value}>{c.label}</option>
            ))}
          </select>
          <p className={`mt-1 text-xs ${curriculum === 'general' ? 'text-amber-700' : 'text-slate-500'}`}>
            {curriculumHint ?? 'Choose a framework, or leave blank for no official standard.'}
          </p>
          {curriculum === 'custom' && (
            <div className="mt-2">
              <label className="block text-sm font-medium text-slate-700">
                Framework identifier
              </label>
              <input
                type="text"
                placeholder="e.g. TESDA Training Regulations, institution framework, IB, Cambridge"
                value={customCurriculum}
                onChange={(e) => setCustomCurriculum(e.target.value)}
                className={inputCls}
              />
            </div>
          )}
          </>)}
        </div>

        {!isCollege && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-slate-700">Coverage</label>
              <select value={quarter} onChange={(e) => setQuarter(e.target.value)} className={inputCls}>
                {QUARTERS.map((q) => (
                  <option key={q.value} value={q.value}>{q.label}</option>
                ))}
              </select>
              <p className="mt-1 text-xs text-slate-500">A quarter keeps the draft to that quarter's competencies.</p>
            </div>
            {isSeniorHigh && (
              <div>
                <label className="block text-sm font-medium text-slate-700">Strand / Track</label>
                <input
                  type="text"
                  placeholder="e.g. STEM, HUMSS, ABM, TVL-ICT"
                  value={strand}
                  onChange={(e) => setStrand(e.target.value)}
                  className={inputCls}
                />
              </div>
            )}
          </div>
        )}

        {isCollege && (
          <div>
            <label className="block text-sm font-medium text-slate-700">
              Program <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              type="text"
              placeholder="e.g. BSIT, BSCS, BSEd"
              value={program}
              onChange={(e) => setProgram(e.target.value)}
              className={inputCls}
            />
          </div>
        )}

        <details className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <summary className="cursor-pointer select-none text-sm font-medium text-slate-700">
            Additional context (optional)
          </summary>
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-slate-700">Course Code</label>
              <input type="text" value={courseCode} onChange={(e) => setCourseCode(e.target.value)} className={inputCls} placeholder="Optional" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Education Level</label>
              <input type="text" value={educationLevel} onChange={(e) => setEducationLevel(e.target.value)} className={inputCls} placeholder="e.g. High School, College, TVET" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Year Level</label>
              <input type="text" value={yearLevel} onChange={(e) => setYearLevel(e.target.value)} className={inputCls} placeholder="e.g. 2nd Year" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Training Level</label>
              <input type="text" value={trainingLevel} onChange={(e) => setTrainingLevel(e.target.value)} className={inputCls} placeholder="e.g. TVET" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Qualification Level</label>
              <input type="text" value={qualificationLevel} onChange={(e) => setQualificationLevel(e.target.value)} className={inputCls} placeholder="e.g. NC II" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Institution ID</label>
              <input type="text" value={institutionId} onChange={(e) => setInstitutionId(e.target.value)} className={inputCls} placeholder="Optional stable identifier" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Curriculum Version</label>
              <input type="text" value={curriculumVersion} onChange={(e) => setCurriculumVersion(e.target.value)} className={inputCls} placeholder="Optional version or edition" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Curriculum Family</label>
              <input type="text" value={curriculumFamily} onChange={(e) => setCurriculumFamily(e.target.value)} className={inputCls} placeholder="Optional broad family" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Country</label>
              <input type="text" value={country} onChange={(e) => setCountry(e.target.value)} className={inputCls} placeholder="Optional" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Jurisdiction</label>
              <input type="text" value={jurisdiction} onChange={(e) => setJurisdiction(e.target.value)} className={inputCls} placeholder="Optional state, region or system" />
            </div>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Optional. Nothing here is inferred from the subject, code or grade.
          </p>
        </details>

        <div>
          <label className="block text-sm font-medium text-slate-700">Additional Instructions (Notes)</label>
          <textarea
            rows="3"
            placeholder="e.g. Focus on quadratic equations and sequences..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className={inputCls}
          />
          <p className="mt-1 text-xs text-slate-500">
            Optional. Topics to emphasise or skip, a textbook you follow, a school-specific requirement.
          </p>
        </div>

        <div className="flex items-center gap-3 justify-end pt-2">
          <button
            type="button"
            onClick={clearForm}
            disabled={generating || isBlank}
            className="mr-auto text-sm text-slate-500 underline-offset-2 hover:text-slate-700 hover:underline disabled:opacity-40 disabled:hover:no-underline"
          >
            Clear Form
          </button>
          <button
            onClick={onClose}
            disabled={generating}
            className="rounded-lg border border-slate-300 px-4 py-2 text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={generate}
            disabled={generating || blocked}
            className="rounded-lg px-4 py-2 font-medium transition hover:brightness-110 disabled:opacity-50"
            style={{ background: '#0E2A5C', color: '#FAFAF6', border: 'none', cursor: 'pointer' }}
          >
            {generating ? 'Generating draft...' : '✨ Generate'}
          </button>
        </div>
        {generating && (
          <GenerationProgress
            title="Creating Your Syllabus"
            description="Organizing your subject into modules, topics, and learning objectives."
          />
        )}
      </div>
    </div>
  )
}

/**
 * Quizzes still pointing at these syllabus topics. `topic_id` is the only
 * link between a quiz and a sub-module, and it is what Scaffold Topics and the
 * student's review guide use to find a quiz's mastery -- so a sub-module going
 * away is something the teacher should hear about before, not discover as a
 * blank on that page. Only a saved topic can have any; a draft's ids are null.
 */
async function quizzesLinkedTo(topicIds) {
  const ids = topicIds.filter(Boolean)
  const snaps = await Promise.all(
    ids.map((id) => getDocs(query(collection(db, 'quizzes'), where('topic_id', '==', id)))),
  )
  return snaps.flatMap((snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() })))
}

/** "PDF", "DOCX" or "a file", from the uploaded file's name. */
function importedKind(extraction) {
  const ext = (extraction?.source?.filename ?? '').split('.').pop()?.toLowerCase()
  return ext === 'pdf' || ext === 'docx' ? ext.toUpperCase() : 'a file'
}

/** What a warning says about n linked quizzes. Grades are untouched, and it says so. */
function linkedQuizNote(n) {
  if (!n) return ''
  const they = n === 1 ? 'It keeps' : 'They keep'
  const it = n === 1 ? 'it' : 'they'
  return `${n} quiz${n === 1 ? ' is' : 'zes are'} linked to it. ${they} every question and every score already in the class record — ${it} just won't show under a topic on Scaffold Topics any more.`
}

export function SyllabusEditor({ syllabusId, initial, isAiDraft, isNewDraft, classes, onSaved, onCancel, validationScope, autoCheck = false, isUploadedDraft = false, extraction = null }) {
  const [tree, setTree] = useState(initial)
  const [genModule, setGenModule] = useState(false)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [assignedClassIds, setAssignedClassIds] = useState(initial.class_ids ?? [])
  // ASIS S3: local to this editor instance only, never saved. Once the teacher
  // accepts an incomplete or partly readable import, later saves do not ask.
  const [importAcknowledged, setImportAcknowledged] = useState(false)
  // `scope` is the explicit, teacher-owned context saved on this syllabus.
  // `resolvedScope` is only the request-time view: explicit values first,
  // then an unambiguous class fallback. Class-derived values are never written
  // back into `scope` by save().
  const [initialScope] = useState(() => {
    const fromInitial = normalizeScope(initial.scope)
    return Object.keys(fromInitial).length ? fromInitial : normalizeScope(validationScope)
  })
  const [scope, setScope] = useState(initialScope)

  // ---- Leaving (owner request 2026-12-07) --------------------------------
  // What a save would write when the editor opened, so "changed" is a
  // comparison. A new syllabus (isNewDraft) or a saved draft can be kept as
  // a draft; a published one can only be saved or left as it was.
  const [baseline] = useState(() => editorSnapshot({ tree: initial, scope: initialScope, classIds: initial.class_ids ?? [] }))
  const isSavedDraft = initial.status === 'draft'
  const draftMode = !!isNewDraft || isSavedDraft
  const dirty = editorSnapshot({ tree, scope, classIds: assignedClassIds }) !== baseline
  const leaveChoice = syllabusLeaveChoice({
    isNew: !!isNewDraft,
    isDraft: isSavedDraft,
    dirty,
    hasContent: !!(isAiDraft || isUploadedDraft),
  })
  const armed = !!leaveChoice
  // null, or { href } -- where the teacher was going (null: back to the list).
  const [leave, setLeave] = useState(null)
  const [leaving, setLeaving] = useState(null)

  // Tab close / refresh. The browser shows its own wording; assigning
  // returnValue is what still arms it in Chrome.
  useEffect(() => {
    if (!armed) return
    const warn = (e) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [armed])

  // In-app navigation -- the nav shell, a breadcrumb, any <Link> on the page.
  // Capture phase, so this runs before the <Link> handler and can stop the
  // navigation rather than undo it.
  useEffect(() => {
    if (!armed) return
    const intercept = (e) => {
      const href = draftLeaveTarget({ isAiDraft: armed, event: e, currentPathname: window.location.pathname })
      if (!href) return
      e.preventDefault()
      e.stopPropagation()
      setLeave({ href })
    }
    document.addEventListener('click', intercept, true)
    return () => document.removeEventListener('click', intercept, true)
  }, [armed])

  // Back to Syllabus List and Cancel both come here, so every way out asks
  // the same question.
  function requestLeave() {
    if (armed) setLeave({ href: null })
    else onCancel(null)
  }

  function leaveWithoutSaving() {
    const href = leave?.href ?? null
    setLeave(null)
    onCancel(href)
  }

  async function leaveAfterSaving() {
    const href = leave?.href ?? null
    setLeaving('save')
    const ok = leaveChoice?.kind === 'published' ? await save() : await saveDraft()
    if (ok) {
      // Saving already closed the editor; this only carries on to the link
      // the teacher clicked, if any.
      if (href) onCancel(href)
      return
    }
    // The save said why it could not (the error box above the form).
    setLeaving(null)
    setLeave(null)
  }

  const review = useMemo(() => (isUploadedDraft ? importReview(extraction) : null), [isUploadedDraft, extraction])
  const liveImportStatus = review ? effectiveImportStatus(extraction, tree) : null

  // Apply to Classes offers only the syllabus's own subject (lib/subjectMatch).
  const applyClasses = classesForSubject(classes ?? [], scope.subject_code, assignedClassIds)

  const resolvedScope = useMemo(
    () => resolveSyllabusScope(scope, classes ?? [], assignedClassIds),
    [scope, classes, assignedClassIds],
  )

  // Context for Generate Module. It is deliberately derived from real scope
  // only: no framework is guessed from the subject code or grade here. If the
  // syllabus has no explicit curriculum, the backend receives none and uses
  // framework-neutral generation.
  const moduleSubject = useMemo(() => ({
    code: resolvedScope.subject_code || '',
    description: resolvedScope.subject || tree.title || '',
    gradeLevel: resolvedScope.grade_level || resolvedScope.year_level || '',
    curriculum: resolvedScope.curriculum || '',
    curriculumVersion: resolvedScope.curriculum_version || '',
    curriculumFamily: resolvedScope.curriculum_family || '',
    strand: resolvedScope.strand || '',
    program: resolvedScope.program || '',
    courseCode: resolvedScope.course_code || '',
    educationLevel:
      resolvedScope.education_level ||
      resolvedScope.training_level ||
      resolvedScope.qualification_level ||
      '',
    trainingLevel: resolvedScope.training_level || '',
    qualificationLevel: resolvedScope.qualification_level || '',
    institutionId: resolvedScope.institution_id || '',
    country: resolvedScope.country || '',
    jurisdiction: resolvedScope.jurisdiction || '',
  }), [resolvedScope, tree.title])

  const setModules = (modules) => setTree((t) => ({ ...t, modules }))
  const updateModule = (mIdx, patch) =>
    setModules(tree.modules.map((m, i) => (i === mIdx ? { ...m, ...patch } : m)))
  const updateTopic = (mIdx, tIdx, patch) =>
    updateModule(mIdx, {
      topics: tree.modules[mIdx].topics.map((t, i) => (i === tIdx ? { ...t, ...patch } : t)),
    })

  // A Confirm/Reject on a curriculum candidate (SyllabusValidationPanel).
  // Functional update: two quick clicks must not overwrite each other.
  const updateCurriculumRefs = (mIdx, tIdx, change) =>
    setTree((t) => ({
      ...t,
      modules: t.modules.map((m, i) => (i !== mIdx ? m : {
        ...m,
        topics: m.topics.map((tp, j) => (j !== tIdx ? tp : { ...tp, curriculum_refs: change(tp.curriculum_refs ?? []) })),
      })),
    }))

  // Confirm/Undo on a suggested sub-module link. Never moves anything.
  const updateTopicLink = (a, b, linked, objective = null) =>
    setTree((t) => ({ ...t, modules: setTopicLink(t.modules, a, b, linked, newId, objective) }))

  const toggleClass = (classId) => {
    if (assignedClassIds.includes(classId)) {
      setAssignedClassIds(assignedClassIds.filter((id) => id !== classId))
    } else {
      setAssignedClassIds([...assignedClassIds, classId])
    }
  }

  // Save Syllabus: publishes it (a draft stops being one) and applies it to
  // the ticked classes. Returns whether it saved.
  async function save() {
    if (!tree.title.trim()) {
      setError('Syllabus title is required')
      return false
    }
    if (needsImportAcknowledgement({ isUploadedDraft, extraction, tree, acknowledged: importAcknowledged })) {
      const status = effectiveImportStatus(extraction, tree)
      if (!(await confirmImportBeforeSave({ status, confirm: confirmDialog }))) return false
      setImportAcknowledged(true)
    }
    setSaving(true)
    setError(null)
    try {
      const modules = toSavedModules(tree.modules, newId)

      // Persist only teacher-owned/explicit scope. Do not write
      // `resolvedScope`: a class-derived value must never become a saved
      // syllabus claim just because the syllabus happens to be assigned.
      const payload = {
        title: tree.title,
        description: tree.description,
        source: syllabusSaveSource({ isAiDraft, isUploadedDraft, treeSource: tree.source }),
        modules,
        class_ids: assignedClassIds,
        scope: normalizeScope(scope),
      }

      // merge:true protects fields this client does not know about and makes
      // the scope write additive with the existing document. It does not
      // protect against an already-open older client that calls setDoc()
      // without merge; that documented limitation is accepted in D-03.
      await setDoc(doc(db, 'syllabi', syllabusId), {
        ...payload,
        id: syllabusId,
        teacher_id: initial.teacher_id,
        status: 'published',
        updated_at: serverTimestamp(),
      }, { merge: true })

      // Update Firestore class documents to set or clear syllabus_id
      const batch = writeBatch(db)
      // A sub-module removed in this edit takes its quizzes' link with it: the
      // quiz stays, its scores stay, its topic_id becomes null -- the state the
      // quiz bank already shows as Uncategorized. Left pointing at a topic that
      // no longer exists, it vanished from Scaffold Topics with no trace while
      // the page's linked-quiz count still included it. Only quizzes this
      // teacher owns: the rules refuse an update on anyone else's and a single
      // refusal would fail the whole batch, syllabus included.
      const kept = new Set(tree.modules.flatMap((m) => m.topics.map((t) => t.id)).filter(Boolean))
      const removedTopicIds = (initial.modules ?? [])
        .flatMap((m) => (m.topics ?? []).map((t) => t.id))
        .filter((id) => id && !kept.has(id))
      if (removedTopicIds.length) {
        const orphaned = (await quizzesLinkedTo(removedTopicIds)).filter((q) => q.teacher_id === initial.teacher_id)
        for (const q of orphaned) batch.update(doc(db, 'quizzes', q.id), { topic_id: null })
      }
      for (const clazz of classes) {
        const classRef = doc(db, 'classes', clazz.id)
        if (assignedClassIds.includes(clazz.id)) {
          batch.update(classRef, { syllabus_id: syllabusId })
        } else if (clazz.syllabus_id === syllabusId) {
          batch.update(classRef, { syllabus_id: null })
        }
      }
      await batch.commit()

      onSaved()
      return true
    } catch (err) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  // Save as Draft: kept to finish later, applied to no class. The ticked
  // classes are stored with it and applied when it is saved as a syllabus.
  // No title needed yet, and no import acknowledgement -- both are asked
  // for when it is published.
  async function saveDraft() {
    setSaving(true)
    setError(null)
    try {
      await setDoc(doc(db, 'syllabi', syllabusId), {
        title: draftTitle(tree.title),
        description: tree.description,
        source: syllabusSaveSource({ isAiDraft, isUploadedDraft, treeSource: tree.source }),
        modules: toSavedModules(tree.modules, newId),
        class_ids: assignedClassIds,
        scope: normalizeScope(scope),
        id: syllabusId,
        teacher_id: initial.teacher_id,
        status: 'draft',
        updated_at: serverTimestamp(),
      }, { merge: true })
      onSaved('draft')
      return true
    } catch (err) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  // Reuses toDraftState so a generated module arrives in exactly the shape the
  // editor already manipulates -- _key for React, ids null until first save,
  // objectives as newline text rather than an array.
  function appendGeneratedModule(draft) {
    const asTree = toDraftState({ title: tree.title, modules: [draft] }, tree.source)
    setModules([...tree.modules, ...asTree.modules])
  }

  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={requestLeave}
        className="text-indigo-600 font-bold hover:underline flex items-center gap-1 max-w-6xl mx-auto w-full"
      >
        ← Back to Syllabus List
      </button>
      <SaveOrDiscardSyllabusDialog
        open={leave !== null}
        choice={leaveChoice}
        busy={leaving}
        onSave={leaveAfterSaving}
        onDiscard={leaveWithoutSaving}
        onStay={() => setLeave(null)}
      />
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 max-w-6xl mx-auto pb-12">
      {genModule && (
        <GenerateModuleModal
          tree={tree}
          subject={moduleSubject}
          onAppend={appendGeneratedModule}
          onClose={() => setGenModule(false)}
        />
      )}
      <div className="lg:col-span-2 space-y-4">
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-lg font-bold text-slate-800">Syllabus Details</h3>
          {isAiDraft && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2">
              <p className="text-sm text-indigo-800">
                <strong>Not saved yet.</strong> Review the AI draft below, then save.
              </p>
              <button
                type="button"
                onClick={save}
                disabled={saving}
                className="shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
                style={{ background: '#0E2A5C' }}
              >
                {saving ? 'Saving...' : 'Save Syllabus'}
              </button>
            </div>
          )}
          {isUploadedDraft && (
            <div data-import-status={liveImportStatus ?? undefined} className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
              Imported from {importedKind(extraction)}. Please review the extracted content before saving.
              {/* The full import report stays internal; only what the teacher must act on shows here. */}
              {liveImportStatus === 'incomplete' && review?.required.length > 0 && (
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-amber-900">
                  {review.required.map((item, i) => <li key={`r${i}`}>{item.message}</li>)}
                </ul>
              )}
              {liveImportStatus === 'partially_readable' && (
                <p className="mt-1 text-xs text-amber-900">Some text in the file could not be read. Compare the draft with the original.</p>
              )}
            </div>
          )}
          {error && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
          )}

          <label className="block">
            <span className="text-sm font-medium text-slate-700">Syllabus Title</span>
            <input
              value={tree.title}
              onChange={(e) => setTree((t) => ({ ...t, title: e.target.value }))}
              placeholder="e.g. Grade 10 Mathematics Syllabus"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Description</span>
            <textarea
              rows={2}
              value={tree.description}
              onChange={(e) => setTree((t) => ({ ...t, description: e.target.value }))}
              placeholder="e.g. Course objectives, policies, and overview."
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </label>
          <SyllabusScopeFields scope={scope} onChange={setScope} />
        </div>

        <SyllabusValidationPanel tree={tree} scope={resolvedScope} autoCheck={autoCheck} onCurriculumChange={updateCurriculumRefs} onTopicLinkChange={updateTopicLink} />

        {tree.modules.map((module, mIdx) => (
          <div key={module._key} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
            <div className="flex items-start gap-2">
              <span className="rounded-lg bg-indigo-100 text-indigo-700 text-xs font-bold px-2 py-1 mt-2">
                M{mIdx + 1}
              </span>
              <div className="flex-1 space-y-2">
                <input
                  placeholder="Module title"
                  value={module.title}
                  onChange={(e) => updateModule(mIdx, { title: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <textarea
                  rows={Math.max(2, (module.description || '').split('\n').length)}
                  placeholder="Module description (optional)"
                  value={module.description}
                  onChange={(e) => updateModule(mIdx, { description: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div className="flex flex-col gap-1">
                <button
                  onClick={() => updateModule(mIdx, { published: module.published === false })}
                  title={module.published === false ? 'Publish this module to students' : 'Unpublish — hides it from students'}
                  className="px-1 text-xs font-semibold"
                  style={{ color: module.published === false ? '#9AA6BD' : '#1F8A5B' }}
                >
                  {module.published === false ? 'Draft' : 'Live'}
                </button>
                <button onClick={() => setModules(move(tree.modules, mIdx, -1))} title="Move up" className="text-slate-400 hover:text-slate-600 px-1">↑</button>
                <button onClick={() => setModules(move(tree.modules, mIdx, 1))} title="Move down" className="text-slate-400 hover:text-slate-600 px-1">↓</button>
                <button
                  onClick={async () => {
                    const linked = await quizzesLinkedTo(module.topics.map((t) => t.id)).catch(() => [])
                    if (await confirmDialog({
                      title: `Remove module "${module.title || mIdx + 1}"?`,
                      message: [
                        'Its sub-modules go with it.',
                        linkedQuizNote(linked.length).replace('linked to it', 'linked to its sub-modules'),
                        'Nothing is written until you save the syllabus, so leaving without saving still undoes this.',
                      ].filter(Boolean).join(' '),
                      confirmLabel: 'Remove Module',
                      tone: 'danger',
                    })) {
                      setModules(tree.modules.filter((_, i) => i !== mIdx))
                    }
                  }}
                  title="Remove module"
                  className="text-slate-400 hover:text-red-600 px-1"
                >
                  ×
                </button>
              </div>
            </div>

            <div className="mt-3 space-y-3 pl-9">
              {module.topics.map((topic, tIdx) => (
                <div key={topic._key} className="rounded-lg border border-slate-200 p-3 bg-slate-50">
                  <div className="flex items-center gap-2">
                    <input
                      placeholder={`Sub-module ${tIdx + 1} title`}
                      value={topic.title}
                      onChange={(e) => updateTopic(mIdx, tIdx, { title: e.target.value })}
                      className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <button onClick={() => updateModule(mIdx, { topics: move(module.topics, tIdx, -1) })} title="Move up" className="text-slate-400 hover:text-slate-600">↑</button>
                    <button onClick={() => updateModule(mIdx, { topics: move(module.topics, tIdx, 1) })} title="Move down" className="text-slate-400 hover:text-slate-600">↓</button>
                    <button
                      onClick={async () => {
                        const remove = () => updateModule(mIdx, { topics: module.topics.filter((_, i) => i !== tIdx) })
                        if (!topic.id) return remove()
                        const linked = await quizzesLinkedTo([topic.id]).catch(() => [])
                        if (!linked.length) return remove()
                        if (await confirmDialog({
                          title: `Remove "${topic.title || `Sub-module ${tIdx + 1}`}"?`,
                          message: `${linkedQuizNote(linked.length)} Nothing is written until you save the syllabus.`,
                          confirmLabel: 'Remove Sub-Module',
                          tone: 'danger',
                        })) remove()
                      }}
                      title="Remove sub-module"
                      className="text-slate-400 hover:text-red-600"
                    >
                      ×
                    </button>
                  </div>
                  <MelcCode code={topic.melc_code} status={topic.melc_status} />
                  <textarea
                    rows={Math.max(2, topic.objectivesText.split('\n').length)}
                    placeholder={'Learning objectives — one per line\ne.g. Identify proper and improper fractions'}
                    value={topic.objectivesText}
                    onChange={(e) => updateTopic(mIdx, tIdx, { objectivesText: e.target.value })}
                    className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
                  />
                  <TopicResourceEditor
                    syllabusId={syllabusId}
                    topic={topic}
                    onChange={(resources) => updateTopic(mIdx, tIdx, { resources })}
                  />
                </div>
              ))}
              <button
                onClick={() => updateModule(mIdx, { topics: [...module.topics, emptyTopic()] })}
                className="text-sm text-indigo-600 font-medium hover:underline flex items-center gap-1"
              >
                + Add sub-module
              </button>
            </div>
          </div>
        ))}

        <div className="flex justify-between items-center bg-white p-4 rounded-xl border border-slate-200">
          <div className="flex flex-wrap gap-2 items-center">
            <button
              onClick={() => setModules([...tree.modules, emptyModule()])}
              className="rounded-lg border border-indigo-200 text-indigo-700 px-4 py-2 text-sm font-medium hover:bg-indigo-50"
            >
              + Add Module
            </button>
            <button
              onClick={() => setGenModule(true)}
              className="rounded-lg border border-indigo-200 text-indigo-700 px-4 py-2 text-sm font-medium hover:bg-indigo-50 inline-flex items-center gap-1.5"
            >
              <Sparkles className="h-4 w-4" /> Generate Module
            </button>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={requestLeave}
              className="rounded-lg border border-slate-300 px-4 py-2 text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
            {draftMode && (
              <button
                type="button"
                onClick={saveDraft}
                disabled={saving}
                className="rounded-lg border border-indigo-200 px-4 py-2 font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save as Draft'}
              </button>
            )}
            <button
              onClick={save}
              disabled={saving}
              className="rounded-lg px-5 py-2 font-medium hover:opacity-90 transition"
              style={{ background: '#0E2A5C', color: '#FAFAF6', border: 'none', cursor: 'pointer' }}
            >
              {saving ? 'Saving...' : 'Save Syllabus'}
            </button>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <h3 className="text-lg font-bold text-slate-800 mb-1">Apply to Classes</h3>
          <p className="text-xs text-slate-500 mb-4">
            {subjectKey(scope.subject_code)
              ? <>Showing {subjectLabel(scope.subject_code)} classes only. Tick the sections that will share this syllabus.</>
              : 'Select which class sections will share this syllabus.'}
          </p>
          {draftMode && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-4">
              A draft is not shown to any class. The classes ticked here are applied when you save the syllabus.
            </p>
          )}
          {applyClasses.length === 0 ? (
            <p className="text-sm text-slate-400">
              {subjectKey(scope.subject_code) ? `No ${subjectLabel(scope.subject_code)} classes found.` : 'No classes found.'}
            </p>
          ) : (
            <div className="space-y-2">
              {applyClasses.map((clazz) => {
                const checked = assignedClassIds.includes(clazz.id)
                return (
                  <label
                    key={clazz.id}
                    className="flex items-center gap-3 p-3 rounded-lg border border-slate-100 hover:bg-slate-50 cursor-pointer transition"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleClass(clazz.id)}
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 h-4 w-4"
                    />
                    <div>
                      <div className="text-sm font-semibold text-slate-800">{clazz.section}</div>
                      <div className="text-xs text-slate-500">{clazz.subject}</div>
                    </div>
                  </label>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
    </div>
  )
}

export default function SyllabusIndexPage() {
  const queryClient = useQueryClient()
  const { profile, school } = useAuth()
  const navigate = useNavigate()
  const [editingSyllabus, setEditingSyllabus] = useState(null)
  const [draft, setDraft] = useState(null)
  const [showGenerate, setShowGenerate] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState(null)
  const [showUpload, setShowUpload] = useState(false)
  const uploadInputRef = useRef(null)

  // Fetch SQLite class data
  const { data: classes } = useTeacherClasses()

  // Fetch SQLite syllabi
  const { data: sqliteSyllabiData = [], isLoading: syllabiLoading, refetch } = useSyllabi()

  const [runDelete, deleting] = useAsyncAction(handleDelete)

  // The list's two tabs and the read-only view (owner request 2026-12-07).
  const [tab, setTab] = useState('published')
  const [viewing, setViewing] = useState(null)
  const { published, drafts } = splitSyllabi(sqliteSyllabiData)
  const shown = tab === 'drafts' ? drafts : published

  const isAiDraft = !!draft?.ai

  // The editor decides whether leaving needs asking (SaveOrDiscardSyllabusDialog);
  // by the time this runs the teacher has already chosen. `href` is where they
  // were going when they clicked a link elsewhere on the page.
  function exitEditor(href = null) {
    setEditingSyllabus(null)
    setDraft(null)
    if (href) navigate(href)
  }

  function afterSave(kind) {
    setEditingSyllabus(null)
    setDraft(null)
    refetch()
    queryClient.invalidateQueries({ queryKey: ['fs-classes'] })
    setTab(kind === 'draft' ? 'drafts' : 'published')
  }

  async function handleSyllabusUpload(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setShowUpload(false)
    const problem = validateSyllabusFile(file)
    if (problem) {
      setUploadError(problem)
      return
    }
    setUploading(true)
    setUploadError(null)
    try {
      const extraction = await extractSyllabusFile(file)
      const newSyllId = newId()
      setEditingSyllabus({
        id: newSyllId,
        title: extraction.tree?.title ?? '',
        description: extraction.tree?.description ?? '',
        source: 'uploaded',
        modules: extraction.tree?.modules ?? [],
        class_ids: [],
        isNew: true,
      })
      setDraft({
        ai: false,
        uploaded: true,
        tree: extraction.tree,
        extraction,
        scope: {},
      })
    } catch (err) {
      setUploadError(err?.message || 'That file could not be read.')
    } finally {
      setUploading(false)
    }
  }

  // Resolves true when the syllabus was deleted, so the view can close.
  async function handleDelete(syllabusId) {
    const target = sqliteSyllabiData.find((s) => s.id === syllabusId)
    if (!(await confirmDialog(isDraftSyllabus(target)
      ? {
        title: 'Delete This Draft?',
        message: 'A draft is not shown to any class, so no student loses anything. This cannot be undone.',
        confirmLabel: 'Delete Draft',
        tone: 'danger',
        typeToConfirm: 'DELETE',
      }
      : {
        title: 'Delete This Syllabus?',
        message: 'Every class currently linked to it loses that link, and students stop seeing it. This cannot be undone.',
        confirmLabel: 'Delete Syllabus',
        tone: 'danger',
        typeToConfirm: 'DELETE',
      }))) return false
    try {
      await deleteDoc(doc(db, 'syllabi', syllabusId))

      // Clear syllabus_id on any classes pointing to this syllabus in Firestore
      const batch = writeBatch(db)
      for (const clazz of (classes ?? [])) {
        if (clazz.syllabus_id === syllabusId) {
          batch.update(doc(db, 'classes', clazz.id), { syllabus_id: null })
        }
      }
      await batch.commit()

      refetch()
      queryClient.invalidateQueries({ queryKey: ['fs-classes'] })
      return true
    } catch (err) {
      toast.error(`Could not delete the syllabus: ${err.message}`)
      return false
    }
  }

  if (syllabiLoading) {
    return <SkeletonList count={4} height={96} label="Loading syllabi" />
  }

  if (editingSyllabus) {
    const initial = draft
      ? toDraftState(
        { ...draft.tree, scope: draft.scope ?? draft.tree?.scope },
        draft.ai ? 'ai_generated' : draft.uploaded ? 'uploaded' : 'manual',
      )
      : toDraftState(editingSyllabus, editingSyllabus.source)

    if (draft) {
      initial.class_ids = editingSyllabus.class_ids ?? []
    }

    return (
      <SyllabusEditor
        key={editingSyllabus.id}
        syllabusId={editingSyllabus.id}
        initial={{ ...initial, status: editingSyllabus.status ?? null, teacher_id: profile.id }}
        isAiDraft={isAiDraft}
        isNewDraft={!!editingSyllabus.isNew}
        autoCheck={!!draft}
        isUploadedDraft={!!draft?.uploaded}
        extraction={draft?.extraction ?? null}
        validationScope={draft?.scope ?? {}}
        classes={classes ?? []}
        onSaved={afterSave}
        onCancel={exitEditor}
      />
    )
  }

  if (viewing) {
    return (
      <SyllabusView
        syllabus={viewing}
        classes={classes ?? []}
        deleting={deleting}
        onBack={() => setViewing(null)}
        onEdit={() => {
          setEditingSyllabus(viewing)
          setViewing(null)
        }}
        onDelete={async () => {
          if (await runDelete(viewing.id)) setViewing(null)
        }}
      />
    )
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-[clamp(28px,4vw,36px)]" style={{ ...heading, color: ink }}>Syllabus & LMS Manager</h2>
          <p className="text-slate-500 mt-1">
            Create modules globally, attach learning materials, and share them across your classes.
          </p>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <input
            ref={uploadInputRef}
            type="file"
            accept={UPLOAD_SYLLABUS_ACCEPT}
            className="hidden"
            onChange={handleSyllabusUpload}
          />
          <button
            onClick={() => {
              setUploadError(null)
              setShowUpload(true)
            }}
            disabled={uploading}
            className="flex items-center gap-1.5 rounded-lg border border-sky-200 text-sky-700 bg-white px-4 py-2 text-sm font-medium hover:bg-sky-50 disabled:opacity-50"
          >
            {uploading ? 'Reading template...' : 'Upload File'}
          </button>
          <button
            onClick={() => {
              setUploadError(null)
              const newSyllId = newId()
              setEditingSyllabus({
                id: newSyllId,
                title: '',
                description: '',
                source: 'manual',
                modules: [{ title: '', description: '', topics: [{ title: '', objectives: [] }] }],
                class_ids: [],
                isNew: true,
              })
              setDraft(null)
            }}
            className="flex items-center gap-1.5 rounded-lg border border-indigo-200 text-indigo-700 bg-white px-4 py-2 text-sm font-medium hover:bg-indigo-50"
          >
            <Plus className="h-4 w-4" /> Create Syllabus
          </button>
          <button
            onClick={() => {
              setUploadError(null)
              setShowGenerate(true)
            }}
            className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium transition hover:brightness-110"
            style={{ background: '#0E2A5C', color: '#FAFAF6', border: 'none', cursor: 'pointer' }}
          >
            ✨ Generate with AI
          </button>
        </div>
      </div>

      {uploadError && (
        <p role="status" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {uploadError} You can still type a syllabus, generate one, or upload a completed template.
        </p>
      )}

      <div role="tablist" aria-label="Syllabus lists" className="flex gap-1 border-b border-slate-200">
        {[
          { key: 'published', label: 'Syllabi', count: published.length },
          { key: 'drafts', label: 'Drafts', count: drafts.length },
        ].map((t) => {
          const active = tab === t.key
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.key)}
              className={`-mb-px flex items-center gap-2 border-b-2 px-4 py-2 text-sm font-semibold transition ${active ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
            >
              {t.label}<span className={`rounded-full px-2 py-0.5 text-xs ${active ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-500'}`}>{t.count}</span>
            </button>
          )
        })}
      </div>

      {shown.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-12 text-center">
          {tab === 'drafts' ? (
            <>
              <p className="text-slate-500">You have no drafts.</p>
              <p className="text-xs text-slate-400 mt-1">Use Save as Draft in the editor to keep a syllabus you are not ready to apply to a class.</p>
            </>
          ) : (
            <>
              <p className="text-slate-500">You haven't created any shared syllabi yet.</p>
              <p className="text-xs text-slate-400 mt-1">Click one of the buttons above to build one.</p>
            </>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {shown.map((syllabus) => {
            const moduleCount = syllabus.modules?.length ?? 0
            const topicCount = (syllabus.modules ?? []).reduce((sum, m) => sum + (m.topics?.length ?? 0), 0)
            const assignedClasses = (classes ?? []).filter((c) => c.syllabus_id === syllabus.id)
            const isDraft = isDraftSyllabus(syllabus)

            return (
              <div key={syllabus.id} className="bg-white rounded-xl border border-slate-200 p-5 flex flex-col justify-between hover:shadow-md transition">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-bold text-lg text-slate-800 leading-snug">{syllabus.title}</h3>
                    {isDraft && (
                      <span className="text-xs font-semibold text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">Draft</span>
                    )}
                  </div>
                  {syllabus.description && (
                    <p className="text-sm text-slate-500 mt-1 line-clamp-2">{syllabus.description}</p>
                  )}

                  <div className="flex gap-4 mt-4 text-xs text-slate-400">
                    <div>
                      <span className="font-semibold text-slate-600">{moduleCount}</span> Modules
                    </div>
                    <div>
                      <span className="font-semibold text-slate-600">{topicCount}</span> Sub-modules
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-1.5">
                    {isDraft ? (
                      <span className="text-xs text-slate-400 bg-slate-50 px-2 py-0.5 rounded border border-slate-100">Not shown to any class</span>
                    ) : assignedClasses.length === 0 ? (
                      <span className="text-xs text-slate-400 bg-slate-50 px-2 py-0.5 rounded border border-slate-100">Not assigned</span>
                    ) : (
                      assignedClasses.map((c) => (
                        <span key={c.id} className="text-xs font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                          {c.section}
                        </span>
                      ))
                    )}
                  </div>
                </div>

                <div className="mt-6 pt-4 border-t border-slate-100 flex justify-end gap-2">
                  <button
                    onClick={() => runDelete(syllabus.id)}
                    disabled={deleting}
                    title="Delete syllabus"
                    aria-label="Delete syllabus"
                    className="p-2 border border-red-200 text-red-600 rounded-lg hover:bg-red-50 disabled:opacity-40"
                  >
                    <Trash className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => setViewing(syllabus)}
                    className="flex items-center gap-1 px-4 py-2 border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium text-sm"
                  >
                    <Eye className="h-4 w-4" /> View
                  </button>
                  <button
                    onClick={() => setEditingSyllabus(syllabus)}
                    className="flex items-center gap-1 px-4 py-2 border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium text-sm"
                  >
                    <Edit className="h-4 w-4" /> Edit
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {showUpload && (
        <UploadSyllabusModal
          onClose={() => setShowUpload(false)}
          onAttach={() => uploadInputRef.current?.click()}
        />
      )}

      {showGenerate && (
        <GenerateModal
          classes={classes ?? []}
          schoolCurricula={allowedCurricula(school)}
          onClose={() => setShowGenerate(false)}
          onDraft={(d, classIds = [], scope = {}) => {
            setShowGenerate(false)
            const newSyllId = newId()
            setEditingSyllabus({
              id: newSyllId,
              title: d.title ?? '',
              description: d.description ?? '',
              source: 'ai_generated',
              modules: d.modules ?? [],
              class_ids: classIds,
              isNew: true,
            })
            setDraft({ ai: true, tree: d, scope: normalizeScope(scope) })
          }}
        />
      )}
    </div>
  )
}

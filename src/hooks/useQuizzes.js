/**
 * The signed-in teacher's quizzes, from Firestore.
 *
 * Owned by the logic lane (see OWNERSHIP.md). The quizzes page listed these
 * via GET /api/quizzes -- the Flask/SQLite copy -- while the questions, status
 * and class links it displayed all lived in Firestore. Two stores, written in
 * sequence with no transaction, so a failed second write left them disagreeing.
 *
 * Firestore is the system of record: mobile talks to it directly and never
 * calls Flask, and student attempts are written there.
 */
import { useQuery } from '@tanstack/react-query'
import { collection, getDocs, query, where } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { useAuth } from '@/context/useAuth'

export const quizzesKey = (teacherId) => ['fs-quizzes', teacherId]

export async function fetchQuizzes(teacherId) {
  // Independent reads, so they go out together.
  const [snap, classSnap] = await Promise.all([
    getDocs(query(collection(db, 'quizzes'), where('teacher_id', '==', teacherId))),
    getDocs(query(collection(db, 'classes'), where('teacher_id', '==', teacherId))),
  ])
  const protectedReads = await Promise.all(classSnap.docs.flatMap((classDoc) => [
    getDocs(query(collection(db, 'remediation_assessment_drafts'),
      where('teacher_id', '==', teacherId), where('class_id', '==', classDoc.id))),
    getDocs(query(collection(db, 'remediation_assessments'),
      where('teacher_id', '==', teacherId), where('class_id', '==', classDoc.id))),
  ]))
  const draftDocs = protectedReads.filter((_snap, index) => index % 2 === 0).flatMap((item) => item.docs)
  const protectedDocs = protectedReads.filter((_snap, index) => index % 2 === 1).flatMap((item) => item.docs)
  return [
    ...snap.docs.map((d) => {
      const data = d.data()
      const remediation = typeof data.remediation_plan_id === 'string'
        || typeof data.remediation_stage === 'string'
      return { id: d.id, ...data, ...(remediation ? { _protectedRemediationAssessment: true } : {}) }
    }),
    ...draftDocs.map((d) => ({ id: d.id, ...d.data(), status: 'draft', remediation_status: 'ready' })),
    ...protectedDocs.map((d) => ({ id: d.id, ...d.data(), _protectedRemediationAssessment: true })),
  ]
}

export function useQuizzes(options = {}) {
  const { profile } = useAuth()
  const teacherId = profile?.id
  return useQuery({
    ...options,
    queryKey: quizzesKey(teacherId),
    queryFn: () => fetchQuizzes(teacherId),
    enabled: !!teacherId && (options.enabled ?? true),
  })
}

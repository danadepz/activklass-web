/**
 * Every attempt in the teacher's classes, for the Quizzes list's progress bars
 * and counts (2026-12-12, quiz management redesign).
 *
 * One query per class, not one per quiz: `where('class_id', '==', id)` is the
 * shape the rules can prove from `classes/{class_id}.teacher_id` (DATA-MODEL
 * rule 4, the same read `useClassRisk` makes), and a teacher has far fewer
 * classes than quizzes. The reads go out together, and a class whose read fails
 * is left out rather than blanking the page -- its quizzes then show no
 * progress, which `quizProgress` reads as nobody having submitted yet.
 *
 * Cached for a minute so moving between tabs does not re-read.
 */
import { useQuery } from '@tanstack/react-query'
import { collection, getDocs, query, where } from 'firebase/firestore'
import { db } from '@/lib/firebase'

export const quizListAttemptsKey = (classIds) => ['fs-quiz-list-attempts', classIds]

export async function fetchClassAttempts(classIds) {
  const snaps = await Promise.all(classIds.map((id) =>
    getDocs(query(collection(db, 'quiz_attempts'), where('class_id', '==', id))).catch((err) => {
      console.error('Quizzes list: attempts for a class did not load', err?.code ?? '', err?.message ?? err)
      return null
    }),
  ))
  return snaps.flatMap((snap) => (snap ? snap.docs.map((d) => ({ id: d.id, ...d.data() })) : []))
}

export function useQuizListAttempts(classes) {
  const classIds = (classes ?? []).map((c) => c.id).filter(Boolean).sort()
  return useQuery({
    queryKey: quizListAttemptsKey(classIds),
    queryFn: () => fetchClassAttempts(classIds),
    enabled: classIds.length > 0,
    staleTime: 60_000,
  })
}

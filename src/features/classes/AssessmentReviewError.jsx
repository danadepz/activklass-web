export default function AssessmentReviewError({ message }) {
  if (!message) return null
  return <p role="alert" className="mx-7 mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{message}</p>
}

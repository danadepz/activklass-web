import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/context/useAuth'
import { adminSchoolKey, fetchSchoolSettings } from '@/lib/admin'
import { LoginPrefixCard, TermDatesCard } from './UsersTab'
import CurriculumCard from './CurriculumCard'

/**
 * The admin's home: the school's own settings (login prefix, term dates and
 * curriculum). The signed-in admin's own account and Change Password moved to
 * My Profile in the header's account menu (2026-12-10, owner).
 */
export default function HomeTab() {
  const { school } = useAuth()
  const qc = useQueryClient()
  const {
    data: settings, isPending: schoolPending, error: schoolError, refetch: refetchSchool,
  } = useQuery({ queryKey: adminSchoolKey, queryFn: fetchSchoolSettings })
  const refreshSchool = () => qc.invalidateQueries({ queryKey: adminSchoolKey })

  return (
    <div style={{ display: 'grid', gap: 22 }}>
      {/* The school's own settings: School & Login Prefix across the full width,
          then Term End Dates and Curriculum side by side (they stack on a narrow
          screen). Moved here from the Users tab. */}
      <LoginPrefixCard settings={settings} pending={schoolPending} error={schoolError}
                       onRetry={refetchSchool} onSaved={refreshSchool} />
      <div style={{ display: 'grid', gap: 22, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 480px), 1fr))' }}>
        {/* The academic calendar the school registered with decides which term
            dates the card asks for; it is on the school document AuthContext
            already loaded, not in the settings endpoint's reply. */}
        <TermDatesCard settings={settings} pending={schoolPending} error={schoolError}
                       calendar={school?.academic_calendar}
                       onRetry={refetchSchool} onSaved={refreshSchool} />
        <CurriculumCard settings={settings} pending={schoolPending} error={schoolError}
                        onRetry={refetchSchool} onSaved={refreshSchool} />
      </div>
    </div>
  )
}

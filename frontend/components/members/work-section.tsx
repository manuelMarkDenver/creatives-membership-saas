import { useState } from 'react'
import { toast } from 'react-toastify'
import { Section } from '@/components/members/section'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { membersApi } from '@/lib/api/gym-members'
import { nameOf, Person, usePersonAction } from '@/lib/hooks/use-people'
import { apiError } from '@/lib/hooks/use-staff'
import { manilaDate } from '@/lib/utils/manila-day'

/**
 * What a place keeps about someone who works there. The code and dates are changed under Edit details.
 * Flexible hours is built into Tap1k and does the same everywhere: a place only picks who has it.
 */
export function WorkSection({ person, canChange }: { person: Person; canChange: boolean }) {
  const action = usePersonAction()
  const profile = person.gymMemberProfile
  // What was just picked shows right away, before the list is loaded again
  const [picked, setPicked] = useState<boolean | null>(null)
  const flexible = picked ?? !!profile?.flexibleHours
  const rows = [
    ['Employee code', profile?.externalMemberId ?? 'None yet'],
    ['Start date', profile?.joinedDate ? manilaDate(profile.joinedDate) : 'Not set'],
    ...(profile?.endedOn ? [['Last day', manilaDate(`${profile.endedOn}T00:00:00Z`)]] : []),
  ]
  const change = (flexibleHours: boolean) => {
    setPicked(flexibleHours)
    action.mutate(() => membersApi.updateMember(person.id, { flexibleHours }), {
      onSuccess: () => toast.success(flexibleHours ? `${nameOf(person)} has flexible hours` : `${nameOf(person)} has normal hours`),
      onError: (error) => {
        setPicked(null)
        toast.error(apiError(error, 'Could not save'))
      },
    })
  }

  return (
    <Section title="Work">
      <dl className="space-y-2">
        {rows.map(([term, value]) => (
          <div key={term} className="grid grid-cols-[7rem_1fr] gap-3">
            <dt className="text-sm text-muted-foreground">{term}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex min-h-11 items-center justify-between gap-4 border-t pt-3">
        <Label htmlFor="flexible-hours" className="block min-w-0 flex-1 leading-normal">
          Flexible hours
          <span id="flexible-about" className="block text-sm font-normal text-muted-foreground">
            They tap when they like, see their activities on the first tap, and nothing counts against them.
          </span>
        </Label>
        <Switch
          id="flexible-hours"
          aria-describedby="flexible-about"
          checked={flexible}
          disabled={!canChange || action.isPending}
          onCheckedChange={change}
        />
      </div>
    </Section>
  )
}

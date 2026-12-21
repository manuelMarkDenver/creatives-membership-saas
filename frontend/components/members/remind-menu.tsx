import { toast } from 'react-toastify'
import { fieldsOf } from '@/components/members/edit-person-dialog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { Person } from '@/lib/hooks/use-people'
import { manilaDate, manilaDaysUntil } from '@/lib/utils/manila-day'

/** Opens a text or an email with the reminder written. The person at the desk sends it. */
export function RemindMenu({ person, endDate }: { person: Person; endDate: string }) {
  const { phoneNumber, email } = fieldsOf(person)
  const place = person.tenant?.name
  const over = manilaDaysUntil(endDate) < 0
  const message =
    `Hi ${person.firstName}, your pass${place ? ` at ${place}` : ''} ${over ? 'ended' : 'ends'} on ${manilaDate(endDate)}. ` +
    `Renew at the front desk to ${over ? 'come back' : 'keep coming'}.`
  const text = encodeURIComponent(message)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline">Remind</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {phoneNumber && (
          <DropdownMenuItem asChild>
            <a href={`sms:${phoneNumber.replace(/[^\d+]/g, '')}?&body=${text}`}>Text</a>
          </DropdownMenuItem>
        )}
        {email && (
          <DropdownMenuItem asChild>
            <a href={`mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent('Your pass')}&body=${text}`}>Email</a>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onSelect={() =>
            navigator.clipboard.writeText(message).then(
              () => toast.success('Message copied'),
              () => toast.error('Could not copy the message'),
            )
          }
        >
          Copy message
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

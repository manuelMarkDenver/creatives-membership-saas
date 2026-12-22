'use client'

import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { toast } from 'react-toastify'
import { AvatarPicker } from '@/components/members/avatar-picker'
import MemberAvatar from '@/components/members/member-avatar'
import PhotoUpload from '@/components/members/photo-upload'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { membersApi } from '@/lib/api/gym-members'
import { nameOf, Person, usePersonAction, useRefreshPeople } from '@/lib/hooks/use-people'
import { apiError } from '@/lib/hooks/use-staff'

/** Someone's picture. For those who may change it, a click opens the choices. */
export function FaceButton({ person, canChange }: { person: Person; canChange: boolean }) {
  const [open, setOpen] = useState(false)
  const face = (
    <MemberAvatar
      photoUrl={person.photoUrl}
      avatar={person.gymMemberProfile?.avatar}
      firstName={person.firstName}
      lastName={person.lastName}
      size="xl"
    />
  )
  if (!canChange) return face
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Change the picture of ${nameOf(person)}`}
        title="Change picture"
        className="relative rounded-full hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {face}
        <span className="absolute -bottom-1 -right-1 rounded-full border bg-card p-1 text-foreground">
          <Pencil className="h-3.5 w-3.5" />
        </span>
      </button>
      {open && <FaceDialog person={person} onClose={() => setOpen(false)} />}
    </>
  )
}

function FaceDialog({ person, onClose }: { person: Person; onClose: () => void }) {
  const saved = person.gymMemberProfile?.avatar ?? ''
  const [picked, setPicked] = useState(saved)
  const action = usePersonAction()
  const refresh = useRefreshPeople()

  const pick = (avatar: string) => {
    if (avatar === picked || action.isPending) return
    setPicked(avatar)
    action.mutate(() => membersApi.updateMember(person.id, { avatar: avatar || null }), {
      onSuccess: () => toast.success('Saved'),
      onError: (error) => {
        setPicked(saved)
        toast.error(apiError(error, 'Could not save'))
      },
    })
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Picture of {nameOf(person)}</DialogTitle>
          <DialogDescription>Changes are saved right away.</DialogDescription>
        </DialogHeader>
        <PhotoUpload
          memberId={person.id}
          currentPhotoUrl={person.photoUrl}
          onUploadComplete={refresh}
          onUploadError={(message) => toast.error(message)}
        />
        <AvatarPicker value={picked} onChange={pick} />
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

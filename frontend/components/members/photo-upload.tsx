'use client'

import { useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import { Camera, User } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { gymMemberPhotosApi } from '@/lib/api/gym-member-photos'
import { shrinkPhoto } from '@/lib/utils/shrink-photo'

/** Someone's photo. With `temporaryMode` the picture is handed back instead of uploaded. */
export default function PhotoUpload(props: {
  memberId?: string
  currentPhotoUrl?: string | null
  onUploadComplete?: (photoUrl: string | null) => void
  onUploadError?: (error: string) => void
  onFileChange?: (file: File | null, previewUrl: string | null) => void
  temporaryMode?: boolean
}) {
  const { memberId, currentPhotoUrl, onUploadComplete, onUploadError, onFileChange, temporaryMode } = props
  const input = useRef<HTMLInputElement>(null)
  const [shown, setShown] = useState<string | null>(currentPhotoUrl || null)
  const [busy, setBusy] = useState(false)

  useEffect(() => setShown(currentPhotoUrl || null), [currentPhotoUrl])

  const fail = (error: unknown) => onUploadError?.(error instanceof Error ? error.message : 'Could not save the photo')

  const pick = async (chosen?: File) => {
    if (!chosen) return
    const file = await shrinkPhoto(chosen)
    const check = gymMemberPhotosApi.validateImageFile(file)
    if (!check.isValid) return fail(new Error(check.error))
    if (temporaryMode) return onFileChange?.(file, await gymMemberPhotosApi.createPreviewUrl(file))
    if (!memberId) return
    setBusy(true)
    try {
      const { photoUrl } = await gymMemberPhotosApi.uploadPhoto(memberId, file)
      setShown(photoUrl)
      onUploadComplete?.(photoUrl)
    } catch (error) {
      fail(error)
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (temporaryMode) return onFileChange?.(null, null)
    if (!memberId) return
    setBusy(true)
    try {
      await gymMemberPhotosApi.deletePhoto(memberId)
      setShown(null)
      onUploadComplete?.(null)
    } catch (error) {
      fail(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex items-center gap-4">
      <div className="relative flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full border bg-muted">
        {shown ? (
          <Image src={shown} alt="Photo" fill className="object-cover" sizes="80px" unoptimized />
        ) : (
          <User className="h-8 w-8 text-muted-foreground" />
        )}
      </div>
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
            <Camera />
            {busy ? 'Saving...' : shown ? 'Change photo' : 'Add photo'}
          </Button>
          {shown && (
            <Button type="button" variant="ghost" disabled={busy} onClick={remove}>
              Remove
            </Button>
          )}
        </div>
        <p className="text-sm text-muted-foreground">JPG, PNG, GIF or WebP.</p>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        aria-label="Photo file"
        className="hidden"
        onChange={(e) => {
          pick(e.target.files?.[0])
          e.target.value = ''
        }}
      />
    </div>
  )
}

'use client'

import { useState } from 'react'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { authApi } from '@/lib/api/client'

const WAIT_MS = 2 * 60 * 1000

/** Sends the "confirm your email" link again, at most once every 2 minutes. */
export function ResendLink({ email }: { email: string }) {
  const [state, setState] = useState<'ready' | 'sending' | 'sent'>('ready')
  const send = async () => {
    setState('sending')
    try {
      await authApi.resendVerification(email)
      toast.success('Sent. Check your email.')
      setState('sent')
      setTimeout(() => setState('ready'), WAIT_MS)
    } catch (error) {
      toast.error((error as Error).message || 'Could not send it. Try again.')
      setState('ready')
    }
  }
  return (
    <Button type="button" variant="outline" className="w-full" disabled={!email || state !== 'ready'} onClick={send}>
      {state === 'sending' ? 'Sending...' : state === 'sent' ? 'Sent. You can ask again in 2 minutes' : 'Send the link again'}
    </Button>
  )
}

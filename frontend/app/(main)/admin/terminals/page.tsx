'use client'

import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { QRCodeSVG } from 'qrcode.react'
import { MoreVertical, Plus, Power, QrCode, Trash2 } from 'lucide-react'
import { toast } from 'react-toastify'
import { BranchPicker, PlacePicker, usePickedPlace } from '@/components/admin/place-picker'
import { SuperOnly } from '@/components/admin/super-only'
import { PageHeader } from '@/components/layout/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { apiClient } from '@/lib/api/client'
import { APP_NAME } from '@/lib/branding'
import { apiError } from '@/lib/hooks/use-staff'
import { manilaDate, manilaTime } from '@/lib/utils/manila-day'
import type { Branch } from '@/types'

interface Tablet {
  id: string
  name: string
  isActive: boolean
  lastSeenAt: string | null
  lastSyncAt: string | null
  gym?: { name: string }
}
interface Pairing {
  code: string
  expiresAt: string
  tabletName: string
}

/** Off for a week: probably put away or replaced. */
const unusedSince = (t: Tablet) =>
  t.isActive && t.lastSyncAt && Date.now() - Date.parse(t.lastSyncAt) >= 7 * 86_400_000 ? t.lastSyncAt : null

const CONFIGURED_API_URL = process.env.NEXT_PUBLIC_API_URL || ''
const TABLET_HOST_KEY = 'gymboss.tabletServerHost'

const isLocalHost = (host: string) => ['localhost', '127.0.0.1', '::1', '[::1]', ''].includes(host) || host.startsWith('127.')

function hostOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

/** "192.168.1.7" or "http://192.168.1.7:5000/api/v1" -> a full API base URL. */
function apiFromTyped(value: string): string {
  const v = value.trim().replace(/\/+$/, '')
  if (!v) return ''
  if (/^https?:\/\//i.test(v)) return v
  return `http://${v}:5000/api/v1`
}

/**
 * The API address a tablet should use. Production: the configured URL. Local dev: "localhost" means the
 * tablet itself, so use the address this page was opened on, or one the admin typed once (remembered).
 */
function useTabletApiUrl() {
  const [typedHost, setTypedHost] = useState('')
  const [pageHost, setPageHost] = useState('')
  useEffect(() => {
    setPageHost(window.location.hostname)
    setTypedHost(localStorage.getItem(TABLET_HOST_KEY) ?? '')
  }, [])
  const saveTypedHost = (value: string) => {
    setTypedHost(value)
    localStorage.setItem(TABLET_HOST_KEY, value)
  }

  let url = ''
  let needsTypedHost = false
  if (CONFIGURED_API_URL && !isLocalHost(hostOf(CONFIGURED_API_URL))) {
    url = CONFIGURED_API_URL
  } else if (pageHost && !isLocalHost(pageHost)) {
    url = `http://${pageHost}:5000/api/v1`
  } else {
    needsTypedHost = true
    url = apiFromTyped(typedHost)
  }
  return { url, needsTypedHost, typedHost, saveTypedHost }
}

/** One link for every pairing method: the app's QR scanner, the tablet's camera app, or tapping a sent link. */
function pairingLink(code: string, apiUrl: string): string {
  return `gymbosslab://pair?code=${encodeURIComponent(code.replace('-', ''))}&api=${encodeURIComponent(apiUrl)}`
}

export default function TabletsPage() {
  return (
    <SuperOnly>
      <Tablets />
    </SuperOnly>
  )
}

function Tablets() {
  const queryClient = useQueryClient()
  const { place, branches } = usePickedPlace()
  const [adding, setAdding] = useState(false)
  const [asking, setAsking] = useState<{ tablet: Tablet; to: 'pair' | 'off' | 'remove' } | null>(null)
  const [pairing, setPairing] = useState<Pairing | null>(null)

  const key = ['tablets', place?.id]
  const { data, isLoading, isError } = useQuery({
    queryKey: key,
    queryFn: async (): Promise<Tablet[]> =>
      (await apiClient.get('/admin/terminals', { params: { tenantId: place!.id } })).data,
    enabled: !!place,
  })
  const tablets = data ?? []
  const refresh = () => queryClient.invalidateQueries({ queryKey: key })

  const pair = useMutation({
    mutationFn: async (tablet: Tablet) => {
      const { data } = await apiClient.post(`/admin/terminals/${tablet.id}/pairing-code`, { tenantId: place!.id })
      return { code: data.code, expiresAt: data.expiresAt, tabletName: tablet.name }
    },
    onSuccess: (made) => {
      setAsking(null)
      setPairing(made)
    },
    onError: (error) => toast.error(apiError(error, 'Could not make a code. Try again.')),
  })
  const turn = useMutation({
    mutationFn: ({ tablet, on }: { tablet: Tablet; on: boolean }) =>
      apiClient.patch(`/admin/terminals/${tablet.id}`, { tenantId: place!.id, isActive: on }),
    onSuccess: (_, { tablet, on }) => {
      setAsking(null)
      toast.success(`${tablet.name} is ${on ? 'on' : 'off'}`)
    },
    onError: (error) => toast.error(apiError(error, 'Could not change the device. Try again.')),
    onSettled: refresh,
  })
  const remove = useMutation({
    mutationFn: (tablet: Tablet) => apiClient.delete(`/admin/terminals/${tablet.id}`, { params: { tenantId: place!.id } }),
    onSuccess: (_, tablet) => {
      setAsking(null)
      toast.success(`${tablet.name} is removed`)
    },
    onError: (error) => toast.error(apiError(error, 'Could not remove the device. Try again.')),
    onSettled: refresh,
  })

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Devices"
        about="The tablets, phones and other devices people tap their cards on."
        action={
          place && (
            <Button onClick={() => setAdding(true)} disabled={branches.length === 0}>
              <Plus />
              Add device
            </Button>
          )
        }
      />
      <div className="max-w-sm">
        <PlacePicker />
      </div>

      {!place ? (
        <p className="text-muted-foreground">Pick a place to see its devices.</p>
      ) : isLoading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : isError ? (
        <p className="text-destructive">Could not load the devices. Refresh the page to try again.</p>
      ) : tablets.length === 0 ? (
        <p className="text-muted-foreground">No devices here yet.</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {tablets.map((tablet) => (
            <li key={tablet.id} className="flex min-h-16 items-center justify-between gap-3 py-2 pl-4 pr-2">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 break-words font-semibold">
                  {tablet.name}
                  {!tablet.isActive && <Badge variant="secondary">Turned off</Badge>}
                </p>
                <p className="break-words text-sm text-muted-foreground">
                  {[
                    tablet.gym?.name,
                    tablet.lastSeenAt
                      ? `Last online ${manilaDate(tablet.lastSeenAt)}, ${manilaTime(tablet.lastSeenAt)}`
                      : 'Never online',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {unusedSince(tablet) && (
                  <p className="text-sm">
                    Not used since {manilaDate(unusedSince(tablet)!)}.{' '}
                    <button type="button" className="font-semibold text-primary underline" onClick={() => setAsking({ tablet, to: 'remove' })}>
                      Remove it?
                    </button>
                  </p>
                )}
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label={`More for ${tablet.name}`}>
                    <MoreVertical />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    // One that was never online has nothing to lose
                    onSelect={() => (tablet.lastSeenAt ? setAsking({ tablet, to: 'pair' }) : pair.mutate(tablet))}
                  >
                    <QrCode />
                    Pair
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => (tablet.isActive ? setAsking({ tablet, to: 'off' }) : turn.mutate({ tablet, on: true }))}
                  >
                    <Power />
                    {tablet.isActive ? 'Turn off' : 'Turn on'}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setAsking({ tablet, to: 'remove' })}>
                    <Trash2 />
                    Remove
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      )}

      {adding && place && (
        <AddTablet
          key={place.id}
          tenantId={place.id}
          branches={branches}
          onClose={() => setAdding(false)}
          onAdded={(made) => {
            setAdding(false)
            setPairing(made)
            refresh()
          }}
        />
      )}
      {asking && (
        <Dialog open onOpenChange={(open) => !open && setAsking(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {asking.to === 'pair'
                  ? `Pair a device as ${asking.tablet.name}?`
                  : asking.to === 'off'
                    ? `Turn off ${asking.tablet.name}?`
                    : `Remove ${asking.tablet.name}?`}
              </DialogTitle>
              <DialogDescription>
                {asking.to === 'pair'
                  ? 'Once a device uses the new code, the one paired now stops sending its taps.'
                  : asking.to === 'off'
                    ? 'It can no longer send taps or get changes until you turn it on again.'
                    : 'It stops working, and you can’t undo this. To use the device again, add it and pair it. Taps it already sent stay.'}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setAsking(null)}>
                Cancel
              </Button>
              {asking.to === 'pair' ? (
                <Button disabled={pair.isPending} onClick={() => pair.mutate(asking.tablet)}>
                  Make a code
                </Button>
              ) : (
                <Button
                  variant="destructive"
                  disabled={turn.isPending || remove.isPending}
                  onClick={() => (asking.to === 'off' ? turn.mutate({ tablet: asking.tablet, on: false }) : remove.mutate(asking.tablet))}
                >
                  {asking.to === 'off' ? 'Turn off' : 'Remove'}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {pairing && <PairDialog pairing={pairing} onClose={() => setPairing(null)} />}
    </div>
  )
}

function AddTablet(props: {
  tenantId: string
  branches: Branch[]
  onClose: () => void
  onAdded: (pairing: Pairing) => void
}) {
  const [branchId, setBranchId] = useState(props.branches.length === 1 ? props.branches[0].id : '')
  const [name, setName] = useState('')
  const add = useMutation({
    mutationFn: async () =>
      (await apiClient.post('/admin/terminals', { tenantId: props.tenantId, branchId, name: name.trim() })).data,
    onSuccess: (made) =>
      props.onAdded({ code: made.pairingCode, expiresAt: made.pairingCodeExpiresAt, tabletName: made.name }),
    onError: (error) => toast.error(apiError(error, 'Could not add the device. Try again.')),
  })
  const ready = !!branchId && !!name.trim()
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready) add.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>Add device</DialogTitle>
            <DialogDescription>Next you get a code to pair it.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="tablet-name">Name</Label>
            <Input id="tablet-name" value={name} placeholder="Front desk" onChange={(e) => setName(e.target.value)} />
          </div>
          <BranchPicker id="tablet-branch" branches={props.branches} value={branchId} onChange={setBranchId} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={props.onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || add.isPending}>
              Add device
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function PairDialog({ pairing, onClose }: { pairing: Pairing; onClose: () => void }) {
  const tabletApi = useTabletApiUrl()
  const link = tabletApi.url ? pairingLink(pairing.code, tabletApi.url) : ''
  const copy = (text: string, name: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast.success(`${name} copied`),
      () => toast.error('Could not copy'),
    )
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Pair {pairing.tabletName}</DialogTitle>
          <DialogDescription>Works once, until {manilaTime(pairing.expiresAt)}.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-center">
          {link && (
            <div className="mx-auto w-fit rounded-lg bg-white p-3">
              <QRCodeSVG value={link} size={208} level="M" />
            </div>
          )}
          <div>
            <p className="text-sm text-muted-foreground">Code</p>
            <p className="font-mono text-3xl font-bold tracking-widest">{pairing.code}</p>
          </div>
        </div>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>On the device, open {APP_NAME} and tap Scan QR.</li>
          <li>No camera? Type the code instead.</li>
          <li>Or send the link to the device and tap it there.</li>
        </ol>
        {tabletApi.needsTypedHost && (
          <div className="space-y-1.5">
            <Label htmlFor="tablet-host">This computer&apos;s Wi-Fi address (for testing)</Label>
            <Input
              id="tablet-host"
              placeholder="192.168.1.7"
              value={tabletApi.typedHost}
              onChange={(e) => tabletApi.saveTypedHost(e.target.value)}
            />
          </div>
        )}
        <p className="break-all text-sm text-muted-foreground">Server: {tabletApi.url || 'not set yet'}</p>
        <DialogFooter>
          <Button variant="outline" onClick={() => copy(pairing.code, 'Code')}>
            Copy code
          </Button>
          <Button variant="outline" disabled={!link} onClick={() => copy(link, 'Link')}>
            Copy link
          </Button>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

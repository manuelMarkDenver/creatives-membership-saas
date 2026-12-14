'use client'

import { useEffect, useState } from 'react'
import { AlertCircle, Crown, Monitor, QrCode } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useProfile } from '@/lib/hooks/use-gym-users'
import { useTenants } from '@/lib/hooks/use-tenants'
import { useBranchesByTenant } from '@/lib/hooks/use-branches'
import { apiClient } from '@/lib/api/client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Branch, Tenant } from '@/types'
import { SearchableDropdown } from '@/components/ui/searchable-dropdown'

const CONFIGURED_API_URL = process.env.NEXT_PUBLIC_API_URL || ''
const TABLET_HOST_KEY = 'gymboss.tabletServerHost'

type Pairing = { code: string; expiresAt: string; terminalName: string }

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

export default function AdminTerminalsPage() {
  const { data: profile } = useProfile()
  const tabletApi = useTabletApiUrl()
  const [tenantId, setTenantId] = useState('')
  const [branchId, setBranchId] = useState('')
  const [terminals, setTerminals] = useState<any[] | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [browseError, setBrowseError] = useState<string | null>(null)
  const [createError, setCreateError] = useState<string | null>(null)
  const [actionsError, setActionsError] = useState<string | null>(null)

  const [newBranchId, setNewBranchId] = useState('')
  const [newName, setNewName] = useState('')
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [isCreating, setIsCreating] = useState(false)

  if (!profile || profile.role !== 'SUPER_ADMIN') {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Crown className="h-5 w-5" />
            Access Denied
          </CardTitle>
          <CardDescription>You need Super Admin privileges to manage terminals.</CardDescription>
        </CardHeader>
      </Card>
    )
  }

  const { data: tenantsData, isLoading: tenantsLoading } = useTenants(undefined, {
    enabled: profile?.role === 'SUPER_ADMIN',
  })
  const tenants: Tenant[] = Array.isArray(tenantsData)
    ? tenantsData
    : (tenantsData as any)?.data || []

  const { data: branchesData, isLoading: branchesLoading } = useBranchesByTenant(tenantId)
  const branches: Branch[] = Array.isArray(branchesData)
    ? branchesData
    : (branchesData as any)?.data || []

  const load = async () => {
    setBrowseError(null)
    setActionsError(null)
    setPairing(null)
    setTerminals(null)

    if (!tenantId.trim()) {
      setBrowseError('Tenant is required')
      return
    }

    setIsLoading(true)
    try {
      const res = await apiClient.get('/admin/terminals', {
        params: {
          tenantId: tenantId.trim(),
          ...(branchId.trim() ? { branchId: branchId.trim() } : {}),
        },
      })
      setTerminals(res.data)
    } catch (e) {
      setBrowseError((e as any)?.message || 'Failed to load terminals')
    } finally {
      setIsLoading(false)
    }
  }

  const create = async () => {
    setCreateError(null)
    setPairing(null)

    if (!tenantId.trim() || !newBranchId.trim() || !newName.trim()) {
      setCreateError('Tenant, branch, and terminal name are required')
      return
    }

    setIsCreating(true)
    try {
      const res = await apiClient.post('/admin/terminals', {
        tenantId: tenantId.trim(),
        branchId: newBranchId.trim(),
        name: newName.trim(),
      })
      if (res.data?.pairingCode) {
        setPairing({ code: res.data.pairingCode, expiresAt: res.data.pairingCodeExpiresAt, terminalName: res.data.name })
      }
      await load()
    } catch (e) {
      setCreateError((e as any)?.message || 'Failed to create terminal')
    } finally {
      setIsCreating(false)
    }
  }

  const pairTablet = async (terminalId: string, terminalName: string) => {
    setActionsError(null)
    setPairing(null)
    if (!tenantId.trim()) {
      setActionsError('Tenant is required')
      return
    }
    try {
      const res = await apiClient.post(`/admin/terminals/${terminalId}/pairing-code`, { tenantId: tenantId.trim() })
      setPairing({ code: res.data.code, expiresAt: res.data.expiresAt, terminalName })
    } catch (e) {
      setActionsError((e as Error)?.message || 'Failed to create a pairing code')
    }
  }

  const toggleActive = async (terminalId: string, isActive: boolean) => {
    setActionsError(null)
    if (!tenantId.trim()) {
      setActionsError('Tenant is required')
      return
    }

    try {
      await apiClient.patch(`/admin/terminals/${terminalId}`, {
        tenantId: tenantId.trim(),
        isActive,
      })
      await load()
    } catch (e) {
      setActionsError((e as any)?.message || 'Failed to update terminal')
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Terminals</h1>
        <p className="text-sm text-muted-foreground">
          Register kiosks (tablet terminals), rotate secrets, and deactivate lost devices.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Browse</CardTitle>
          <CardDescription>Load terminals by tenant (optional: filter by branch).</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Tenant ID</Label>
              <SearchableDropdown
                value={tenantId}
                onValueChange={(v) => {
                  setTenantId(v)
                  setBranchId('')
                  setNewBranchId('')
                  setTerminals(null)
                  setPairing(null)
                  setBrowseError(null)
                  setCreateError(null)
                  setActionsError(null)
                }}
                items={tenants.map((t) => ({
                  value: t.id,
                  label: t.name,
                  description: t.category,
                }))}
                placeholder={tenantsLoading ? 'Loading tenants…' : 'Select tenant'}
                label="Tenants"
                disabled={tenantsLoading}
                searchPlaceholder="Search tenants…"
                emptyText="No tenants found"
              />
            </div>
            <div className="space-y-2">
              <Label>Branch ID (optional)</Label>
              <SearchableDropdown
                value={branchId || '__ALL__'}
                onValueChange={(v) => {
                  setBranchId(v === '__ALL__' ? '' : v)
                  setTerminals(null)
                }}
                items={[
                  { value: '__ALL__', label: 'All branches' },
                  ...branches.map((b) => ({
                    value: b.id,
                    label: b.name,
                    description: b.address || undefined,
                  })),
                ]}
                placeholder={!tenantId ? 'Select tenant first' : branchesLoading ? 'Loading branches…' : 'All branches'}
                label="Branches"
                disabled={!tenantId || branchesLoading}
                searchPlaceholder="Search branches…"
                emptyText="No branches found"
              />
            </div>
          </div>

          {browseError && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertTitle>Something went wrong</AlertTitle>
              <AlertDescription>{browseError}</AlertDescription>
            </Alert>
          )}

          <Button onClick={load} disabled={isLoading}>
            <Monitor className="h-4 w-4 mr-2" />
            {isLoading ? 'Loading…' : 'Load terminals'}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Create Terminal</CardTitle>
          <CardDescription>
            After creating, scan the QR or type the pairing code on the tablet.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {createError && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertTitle>Something went wrong</AlertTitle>
              <AlertDescription>{createError}</AlertDescription>
            </Alert>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Branch ID</Label>
              <SearchableDropdown
                value={newBranchId}
                onValueChange={(v) => {
                  setNewBranchId(v)
                  setPairing(null)
                }}
                items={branches.map((b) => ({
                  value: b.id,
                  label: b.name,
                  description: b.address || undefined,
                }))}
                placeholder={!tenantId ? 'Select tenant first' : branchesLoading ? 'Loading branches…' : 'Select branch'}
                label="Branches"
                disabled={!tenantId || branchesLoading}
                searchPlaceholder="Search branches…"
                emptyText="No branches found"
              />
            </div>
            <div className="space-y-2">
              <Label>Terminal Name</Label>
              <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Front Desk Kiosk" />
            </div>
          </div>

          <Button onClick={create} disabled={isCreating}>
            {isCreating ? 'Creating…' : 'Create terminal'}
          </Button>
        </CardContent>
      </Card>

      {pairing && (
        <Card>
          <CardHeader>
            <CardTitle>Pair a tablet with “{pairing.terminalName}”</CardTitle>
            <CardDescription>
              Valid until {new Date(pairing.expiresAt).toLocaleTimeString()} and works once. Pairing gives the tablet a
              new secret, so a tablet paired before stops working.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-6 md:flex-row md:items-start">
            <div className="space-y-2 self-start">
              {tabletApi.url ? (
                <div className="rounded-lg bg-white p-3">
                  <QRCodeSVG value={pairingLink(pairing.code, tabletApi.url)} size={220} level="M" />
                </div>
              ) : (
                <div className="flex h-[244px] w-[244px] items-center justify-center rounded-lg border p-4 text-center text-sm text-muted-foreground">
                  Enter the server address for the tablet to show the QR.
                </div>
              )}
              {tabletApi.needsTypedHost && (
                <div className="space-y-1">
                  <Label htmlFor="tablet-host" className="text-xs">Server address for the tablet (this PC&apos;s Wi-Fi IP)</Label>
                  <Input
                    id="tablet-host"
                    placeholder="e.g. 192.168.1.7"
                    value={tabletApi.typedHost}
                    onChange={(e) => tabletApi.saveTypedHost(e.target.value)}
                    className="h-8 w-[244px]"
                  />
                </div>
              )}
              <p className="max-w-[244px] break-all text-xs text-muted-foreground">
                Tablet connects to: {tabletApi.url || '(not set)'}
              </p>
            </div>
            <div className="space-y-4">
              <div>
                <p className="text-sm text-muted-foreground">Pairing code</p>
                <p className="font-mono text-4xl font-bold tracking-widest">{pairing.code}</p>
              </div>
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                <li>On the tablet, open GymBossLab Access and tap <strong>Scan QR</strong>, or point the tablet&apos;s camera at the QR.</li>
                <li>No camera? Type the pairing code on the tablet.</li>
                <li>Or copy the link below and send it to the tablet (Messenger, email), then tap it there.</li>
              </ol>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => tabletApi.url && navigator.clipboard?.writeText(pairingLink(pairing.code, tabletApi.url))}>
                  Copy pairing link
                </Button>
                <Button variant="outline" size="sm" onClick={() => navigator.clipboard?.writeText(pairing.code)}>
                  Copy code
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {terminals && (
        <Card>
          <CardHeader>
            <CardTitle>Terminals</CardTitle>
            <CardDescription>{terminals.length} total</CardDescription>
          </CardHeader>
          <CardContent>
            {actionsError && (
              <div className="mb-4">
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" />
                  <AlertTitle>Something went wrong</AlertTitle>
                  <AlertDescription>{actionsError}</AlertDescription>
                </Alert>
              </div>
            )}

            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>id</TableHead>
                  <TableHead>name</TableHead>
                  <TableHead>branch</TableHead>
                  <TableHead>active</TableHead>
                  <TableHead>lastSeenAt</TableHead>
                  <TableHead>actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {terminals.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell className="font-mono">{t.id}</TableCell>
                    <TableCell>{t.name}</TableCell>
                    <TableCell>
                      <div className="font-mono text-xs">{t.gymId}</div>
                      <div className="text-xs text-muted-foreground">{t.gym?.name || ''}</div>
                    </TableCell>
                    <TableCell>
                      <span className={t.isActive ? 'text-emerald-600' : 'text-muted-foreground'}>
                        {t.isActive ? 'active' : 'inactive'}
                      </span>
                    </TableCell>
                    <TableCell>
                      {t.lastSeenAt ? new Date(t.lastSeenAt).toLocaleString() : ''}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Button variant="outline" size="sm" onClick={() => pairTablet(t.id, t.name)}>
                          <QrCode className="h-4 w-4 mr-2" />
                          Pair a tablet
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => toggleActive(t.id, !t.isActive)}>
                          {t.isActive ? 'Deactivate' : 'Activate'}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

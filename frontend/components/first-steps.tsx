'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AuthCard } from '@/components/auth/auth-card'
import { NewPasswordFields, PasswordField, useNewPassword } from '@/components/auth/password-fields'
import { KindSelect } from '@/components/places/kind-select'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PhoneInput } from '@/components/ui/phone-input'
import { branchesApi } from '@/lib/api'
import { authApi } from '@/lib/api/client'
import { onboardingApi } from '@/lib/api/onboarding'
import { tenantsApi } from '@/lib/api/tenants'
import { authManager } from '@/lib/auth/auth-utils'
import { useBillingStatus } from '@/lib/hooks/use-billing'
import { useChangePassword } from '@/lib/hooks/use-gym-users'
import { usePlaceConfig } from '@/lib/place-types'
import { useTenantContext } from '@/lib/providers/tenant-context'
import type { Branch, Tenant } from '@/types'

interface Me {
  authProvider?: string
  emailVerificationToken?: string | null
  tenant?: Tenant | null
}

/** What a new owner does once, before anything else. Everyone else goes straight through. */
export function FirstSteps({ tenantId, children }: { tenantId: string; children: React.ReactNode }) {
  const queryClient = useQueryClient()
  const { currentTenant, setCurrentTenant } = useTenantContext()
  const status = useQuery({
    queryKey: ['first-steps', tenantId],
    queryFn: () => onboardingApi.getStatus(tenantId),
    staleTime: 30 * 1000,
  })
  const unfinished = status.data?.isOnboardingComplete === false
  const { data: me } = useQuery({
    queryKey: ['first-steps', 'me'],
    queryFn: async (): Promise<Me> => (await authApi.getMe()).user,
    enabled: unfinished,
  })
  const { data: branches } = useQuery({
    queryKey: ['first-steps', 'branches', tenantId],
    queryFn: (): Promise<Branch[]> => branchesApi.getByTenant(tenantId),
    enabled: unfinished,
  })
  const billing = useBillingStatus(unfinished)
  const [placeDone, setPlaceDone] = useState(false)

  if (status.isError) {
    return (
      <AuthCard title="Could not load your place">
        <p className="text-muted-foreground">Check your internet, then try again.</p>
        <Button className="w-full" onClick={() => status.refetch()}>
          Try again
        </Button>
        <LogOut />
      </AuthCard>
    )
  }
  if (!status.data) return <p className="p-6 text-muted-foreground">Loading...</p>
  if (!unfinished) return <>{children}</>
  // These steps can't be saved once the plan has ended, and must not stand between the owner and Billing.
  if (billing.data?.state === 'ended') return <>{children}</>
  if (!me || !branches || billing.isLoading) return <p className="p-6 text-muted-foreground">Loading...</p>

  // Google sign-ups never saw our form, so the place still has a made-up name and no kind
  const google = me.authProvider === 'GOOGLE'
  const total = 2
  const finish = async () => {
    await onboardingApi.completeOnboarding(tenantId)
    await queryClient.invalidateQueries()
  }

  if (!google && !status.data.hasChangedPassword) {
    return (
      <PasswordStep
        step={`Step 1 of ${total}`}
        linkToken={localStorage.getItem('verification_token') || me.emailVerificationToken || null}
        onDone={async () => {
          localStorage.removeItem('verification_token')
          await onboardingApi.markPasswordChanged(tenantId)
          await status.refetch()
        }}
      />
    )
  }
  if (google && !placeDone) {
    return (
      <PlaceStep
        step={`Step 1 of ${total}`}
        place={me.tenant ?? currentTenant}
        onDone={(place) => {
          setCurrentTenant({ ...currentTenant, ...place })
          setPlaceDone(true)
        }}
      />
    )
  }
  const branch = branches.find((b) => b.isMainBranch) ?? branches[0]
  return <BranchStep step={`Step ${total} of ${total}`} branch={branch} onDone={finish} />
}

function LogOut() {
  return (
    <Button type="button" variant="ghost" className="w-full" onClick={() => authManager.logout()}>
      Log out
    </Button>
  )
}

/** One step: a title, its fields, and one button. Says what went wrong under the fields. */
function Step(props: {
  step: string
  title: string
  about: string
  button: string
  ready: boolean
  save: () => Promise<unknown>
  children: React.ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const save = async () => {
    setBusy(true)
    setProblem('')
    try {
      await props.save()
    } catch (error) {
      setProblem((error as Error).message || 'Could not save. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <AuthCard title={props.title}>
      <p className="text-muted-foreground">
        {props.step}. {props.about}
      </p>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (props.ready) save()
        }}
      >
        {props.children}
        {problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        <Button type="submit" className="w-full" disabled={!props.ready || busy}>
          {busy ? 'Saving...' : props.button}
        </Button>
      </form>
      <LogOut />
    </AuthCard>
  )
}

/** With the emailed link nothing else is needed. Without it, they came with a password Tap1k gave them. */
function PasswordStep(props: { step: string; linkToken: string | null; onDone: () => Promise<void> }) {
  const [given, setGiven] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const { rules, ready } = useNewPassword(password, again)
  const change = useChangePassword()
  return (
    <Step
      step={props.step}
      title="Pick a password"
      about="You use it with your email to sign in."
      button="Next"
      ready={ready && (!!props.linkToken || !!given)}
      save={async () => {
        if (props.linkToken) await authApi.setInitialPassword(props.linkToken, password)
        else await change.mutateAsync({ currentPassword: given, newPassword: password })
        await props.onDone()
      }}
    >
      {!props.linkToken && (
        <PasswordField
          id="given-password"
          label="Password you were given"
          autoComplete="current-password"
          value={given}
          onChange={setGiven}
        />
      )}
      <NewPasswordFields password={password} again={again} rules={rules} onPassword={setPassword} onAgain={setAgain} />
    </Step>
  )
}

function PlaceStep(props: { step: string; place: Tenant | null; onDone: (place: Tenant) => void }) {
  const [name, setName] = useState('')
  const [kind, setKind] = useState('')
  return (
    <Step
      step={props.step}
      title="About your place"
      about="The kind decides which pages and words you get."
      button="Next"
      ready={!!name.trim() && !!kind}
      save={async () => props.onDone(await tenantsApi.updateCurrent({ name: name.trim(), placeType: kind }))}
    >
      <div className="space-y-1.5">
        <Label htmlFor="step-name">Name of your place</Label>
        <Input id="step-name" autoComplete="organization" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="step-kind">Kind of place</Label>
        <KindSelect id="step-kind" value={kind} onChange={setKind} />
      </div>
    </Step>
  )
}

function BranchStep(props: { step: string; branch?: Branch; onDone: () => Promise<void> }) {
  const { config } = usePlaceConfig()
  const { branch } = props
  const [name, setName] = useState(branch?.name ?? '')
  const [address, setAddress] = useState(branch?.address ?? '')
  const [phone, setPhone] = useState(branch?.phoneNumber ?? '')
  return (
    <Step
      step={props.step}
      title="Where is it?"
      about="This is your first branch. You can add more later."
      button="Finish"
      ready={!branch || (!!name.trim() && !!address.trim())}
      save={async () => {
        if (branch) {
          await branchesApi.update(branch.id, {
            name: name.trim(),
            address: address.trim(),
            phoneNumber: phone.trim() || undefined,
          })
        }
        await props.onDone()
      }}
    >
      {branch && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="step-branch">Branch name</Label>
            <Input id="step-branch" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="step-address">Address</Label>
            <Input id="step-address" autoComplete="street-address" value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="step-phone">Phone (optional)</Label>
            <PhoneInput
              id="step-phone"
              autoComplete="tel"
              value={phone}
              saved={branch.phoneNumber}
              country={config.country}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
        </>
      )}
    </Step>
  )
}

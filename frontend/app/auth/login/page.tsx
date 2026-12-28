'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { FcGoogle } from 'react-icons/fc'
import { Logo } from '@/components/auth/auth-card'
import { LoginHero } from '@/components/auth/login-hero'
import { PasswordField } from '@/components/auth/password-fields'
import { ResendLink } from '@/components/auth/resend-link'
import { KindSelect } from '@/components/places/kind-select'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PhoneInput } from '@/components/ui/phone-input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { authApi } from '@/lib/api/client'
import { useStartSession } from '@/lib/auth/use-start-session'
import { APP_NAME } from '@/lib/branding'
import { loginPresetFor } from '@/lib/login-presets'
import { usePlaceTypes } from '@/lib/place-types'

export default function LoginPage() {
  // Left side: ?for=<place> picks one, otherwise NEXT_PUBLIC_LOGIN_PRESET (default: all places)
  const [presetKey, setPresetKey] = useState<string | null>(null)
  useEffect(() => setPresetKey(new URLSearchParams(window.location.search).get('for')), [])
  const preset = useMemo(() => loginPresetFor(presetKey), [presetKey])

  return (
    <div className="flex min-h-screen">
      <LoginHero preset={preset} />
      <main className="flex w-full items-center justify-center p-4 sm:p-6 2xl:w-1/2">
        <div className="w-full max-w-md space-y-6 py-6">
          <div className="flex justify-center 2xl:hidden">
            <Logo className="h-12" />
          </div>
          <h1 className="sr-only">{APP_NAME}</h1>
          <Tabs defaultValue="login" className="space-y-4">
            <TabsList className="w-full">
              <TabsTrigger value="login">Sign in</TabsTrigger>
              <TabsTrigger value="signup">New here</TabsTrigger>
            </TabsList>
            <div className="rounded-xl border bg-card p-5 sm:p-6">
              <TabsContent value="login">
                <SignIn />
              </TabsContent>
              <TabsContent value="signup">
                <SignUp preset={presetKey} />
              </TabsContent>
            </div>
          </Tabs>
          <p className="text-center text-sm text-muted-foreground">
            © {new Date().getFullYear()} {APP_NAME}
          </p>
        </div>
      </main>
    </div>
  )
}

function Problem({ text }: { text: string }) {
  return text ? (
    <p role="alert" className="text-sm text-destructive">
      {text}
    </p>
  ) : null
}

function GoogleButton() {
  const [going, setGoing] = useState(false)
  return (
    <Button
      type="button"
      variant="outline"
      className="w-full"
      disabled={going}
      onClick={() => {
        setGoing(true)
        window.location.href = `${process.env.NEXT_PUBLIC_API_URL}/auth/google`
      }}
    >
      <FcGoogle />
      Continue with Google
    </Button>
  )
}

function Or() {
  return (
    <div className="flex items-center gap-3 text-sm text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      or
      <span className="h-px flex-1 bg-border" />
    </div>
  )
}

function SignIn() {
  const router = useRouter()
  const startSession = useStartSession()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')

  useEffect(() => {
    const saved = localStorage.getItem('remember_email')
    if (saved && localStorage.getItem('remember_me') === 'true') {
      setEmail(saved)
      setRemember(true)
    }
  }, [])

  const signIn = async () => {
    setBusy(true)
    setProblem('')
    try {
      const { data } = await authApi.login(email.trim(), password)
      if (remember) {
        localStorage.setItem('remember_email', email.trim())
        localStorage.setItem('remember_me', 'true')
      } else {
        localStorage.removeItem('remember_email')
        localStorage.removeItem('remember_me')
      }
      startSession(data.user, data.token)
      router.push('/dashboard')
    } catch (error) {
      const said = (error as Error).message
      setProblem(said === 'Invalid credentials' ? 'Wrong email or password.' : said || 'Could not sign in. Try again.')
      setBusy(false)
    }
  }
  const unconfirmed = /verify your email/i.test(problem)

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        // Never greyed out: browsers fill in saved passwords without telling the page
        if (email.trim() && password) signIn()
        else setProblem('Type your email and password.')
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="login-email">Email</Label>
        <Input id="login-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <PasswordField
        id="login-password"
        label="Password"
        autoComplete="current-password"
        value={password}
        onChange={setPassword}
      />
      <Label htmlFor="remember-me" className="flex min-h-11 cursor-pointer items-center gap-3 font-normal">
        <Checkbox id="remember-me" checked={remember} onCheckedChange={(on) => setRemember(on === true)} />
        Remember my email
      </Label>
      <Problem text={unconfirmed ? 'Confirm your email first: open the link we sent you.' : problem} />
      {unconfirmed && <ResendLink email={email.trim()} />}
      <Button type="submit" className="w-full" disabled={busy}>
        {busy ? 'Signing in...' : 'Sign in'}
      </Button>
      <Or />
      <GoogleButton />
    </form>
  )
}

function SignUp({ preset }: { preset: string | null }) {
  const { data: kinds } = usePlaceTypes()
  const [form, setForm] = useState({ name: '', firstName: '', lastName: '', email: '', phone: '' })
  const [picked, setPicked] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [sent, setSent] = useState(false)

  // Someone who came from the page about their kind of place has it picked already
  const kind = picked || (kinds?.types.some((t) => t.key === preset) ? preset! : '')
  const email = form.email.trim().toLowerCase()
  const ready = !!kind && !!form.name.trim() && !!form.firstName.trim() && !!form.lastName.trim() && !!email

  if (sent) {
    return (
      <div className="space-y-4">
        <h2 className="text-xl font-bold">Check your email</h2>
        <p className="break-words text-muted-foreground">
          We sent a link to <strong className="text-foreground">{email}</strong>. Open it to start. Not there? Look in spam.
        </p>
        <ResendLink email={email} />
      </div>
    )
  }

  const signUp = async () => {
    setBusy(true)
    setProblem('')
    try {
      await authApi.registerTenant({
        name: form.name.trim(),
        // Every kind of place uses this; placeType says what it really is.
        category: 'GYM',
        placeType: kind,
        ownerFirstName: form.firstName.trim(),
        ownerLastName: form.lastName.trim(),
        ownerEmail: email,
        ownerPhoneNumber: form.phone.trim() || undefined,
      })
      setSent(true)
    } catch (error) {
      setProblem((error as Error).message || 'Could not sign up. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const field = (key: keyof typeof form, label: string, autoComplete: string, type = 'text') => (
    <div className="space-y-1.5">
      <Label htmlFor={`signup-${key}`}>{label}</Label>
      <Input
        id={`signup-${key}`}
        type={type}
        autoComplete={autoComplete}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      />
    </div>
  )

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (ready) signUp()
      }}
    >
      {field('name', 'Name of your place', 'organization')}
      <div className="space-y-1.5">
        <Label htmlFor="signup-kind">Kind of place</Label>
        <KindSelect id="signup-kind" value={kind} onChange={setPicked} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {field('firstName', 'Your first name', 'given-name')}
        {field('lastName', 'Your last name', 'family-name')}
      </div>
      {field('email', 'Your email', 'email', 'email')}
      <div className="space-y-1.5">
        <Label htmlFor="signup-phone">Phone (optional)</Label>
        <PhoneInput
          id="signup-phone"
          autoComplete="tel"
          value={form.phone}
          onChange={(e) => setForm({ ...form, phone: e.target.value })}
        />
      </div>
      <Problem text={problem} />
      <Button type="submit" className="w-full" disabled={busy || !ready}>
        {busy ? 'One moment...' : 'Start free'}
      </Button>
      <p className="text-center text-sm text-muted-foreground">Free to try. No card needed.</p>
      <Or />
      <GoogleButton />
    </form>
  )
}

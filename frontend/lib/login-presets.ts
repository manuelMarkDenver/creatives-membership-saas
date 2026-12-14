/**
 * Login page left-panel content per niche. The plain login URL shows DEFAULT_LOGIN_PRESET;
 * `/auth/login?for=<key>` shows another preset (send prospects of that niche that link).
 * To add a niche, add one entry here: a headline, a photo, feature chips and stats.
 */
export type LoginPreset = {
  headline: string
  highlight: string
  subline: string
  imageUrl: string
  chips: string[]
  stats: { value: string; label: string }[]
}

export const LOGIN_PRESETS = {
  gym: {
    headline: 'Elevate Your',
    highlight: 'Gym Business',
    subline: 'Complete management solution for Filipino gyms and fitness centers.',
    imageUrl:
      'https://images.unsplash.com/photo-1571902943202-507ec2618e8f?q=80&w=2075&auto=format&fit=crop',
    chips: ['💪 Member Management', '📊 Analytics Dashboard', '💳 Payment Tracking'],
    stats: [
      { value: '100+', label: 'Active Gyms' },
      { value: '5K+', label: 'Happy Members' },
      { value: '99%', label: 'Uptime' },
    ],
  },
} satisfies Record<string, LoginPreset>

export type LoginPresetKey = keyof typeof LOGIN_PRESETS
export const DEFAULT_LOGIN_PRESET: LoginPresetKey = 'gym'

export function loginPresetFor(key: string | null | undefined): LoginPreset {
  return (key && key in LOGIN_PRESETS ? LOGIN_PRESETS[key as LoginPresetKey] : LOGIN_PRESETS[DEFAULT_LOGIN_PRESET])
}

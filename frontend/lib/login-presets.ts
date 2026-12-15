/**
 * Login page left-panel content.
 *
 * Which one shows:
 *   /auth/login?for=gym         the gym demo: one fixed gym photo and gym wording
 *   /auth/login?for=all         rotates through every kind of place below (niche-agnostic)
 *   /auth/login?for=study-hub   one place only (any key from PLACES)
 *   /auth/login                 NEXT_PUBLIC_LOGIN_PRESET (Vercel env / .env.local), else 'all'
 *
 * To add a kind of place, add one PLACES entry. A place without a photo shows its emoji
 * on the brand gradient until one is added.
 */
export type LoginSlide = {
  /** The coloured line of the headline, e.g. "Study Hubs". */
  highlight: string
  imageUrl?: string
  emoji: string
}

export type LoginPreset = {
  headline: string
  subline: string
  slides: LoginSlide[]
  chips: string[]
  stats: { value: string; label: string }[]
}

const GYM_PHOTO =
  'https://images.unsplash.com/photo-1571902943202-507ec2618e8f?q=80&w=2075&auto=format&fit=crop'

/** The 31 kinds of places from the "Tap access beyond gyms" study, in its order. */
export const PLACES = {
  gym: { highlight: 'Gyms & Fitness Centers', emoji: '🏋️', imageUrl: GYM_PHOTO },
  'martial-arts': { highlight: 'Martial Arts & Boxing Gyms', emoji: '🥋' },
  crossfit: { highlight: 'CrossFit & Training Boxes', emoji: '🤸' },
  dance: { highlight: 'Dance Studios', emoji: '💃' },
  yoga: { highlight: 'Yoga & Pilates Studios', emoji: '🧘' },
  pool: { highlight: 'Swimming Pools', emoji: '🏊' },
  climbing: { highlight: 'Climbing Gyms', emoji: '🧗' },
  courts: { highlight: 'Badminton & Pickleball Courts', emoji: '🏸' },
  'sports-club': { highlight: 'Sports Clubs & Leagues', emoji: '⚽' },
  'study-hub': { highlight: 'Study Hubs', emoji: '📚' },
  coworking: { highlight: 'Coworking Spaces', emoji: '💻' },
  'review-center': { highlight: 'Review Centers', emoji: '📝' },
  tutorial: { highlight: 'Tutorial & Learning Centers', emoji: '✏️' },
  library: { highlight: 'Libraries', emoji: '📖' },
  office: { highlight: 'Small Offices', emoji: '🕘' },
  'staff-shifts': { highlight: 'Clinics & Shops with Shifts', emoji: '🩺' },
  construction: { highlight: 'Construction Sites & Warehouses', emoji: '🏗️' },
  farm: { highlight: 'Farms & Plantations', emoji: '🌾' },
  dorm: { highlight: 'Dorms & Boarding Houses', emoji: '🛏️' },
  subdivision: { highlight: 'Subdivision Gates', emoji: '🏘️' },
  condo: { highlight: 'Condo Amenities', emoji: '🏢' },
  school: { highlight: 'Private Schools & Daycare', emoji: '🎒' },
  'driving-school': { highlight: 'Driving Schools', emoji: '🚗' },
  therapy: { highlight: 'Therapy & Rehab Clinics', emoji: '🏥' },
  'community-center': { highlight: 'Senior & Community Centers', emoji: '🤝' },
  resort: { highlight: 'Resorts & Beach Clubs', emoji: '🏖️' },
  billiards: { highlight: 'Billiard Halls & Game Centers', emoji: '🎱' },
  parking: { highlight: 'Monthly Parking', emoji: '🅿️' },
  'internet-cafe': { highlight: 'Internet Cafes', emoji: '🖥️' },
  church: { highlight: 'Churches & Organizations', emoji: '⛪' },
  events: { highlight: 'Season-Pass Events', emoji: '🎟️' },
} satisfies Record<string, LoginSlide>

export type PlaceKey = keyof typeof PLACES

/** Niche-agnostic wording, used by 'all' and by the single-place presets. */
const ANY_PLACE: Omit<LoginPreset, 'slides'> = {
  headline: 'One tap at the door for',
  subline:
    'Members tap their card. Tap1k checks they are paid up and keeps the door log, renewals and payments for you.',
  chips: ['🪪 Tap-card access', '📶 Works offline', '💳 Renewals & payments'],
  stats: [
    { value: '31', label: 'Kinds of places' },
    { value: '1 tap', label: 'To get in' },
    { value: 'Offline', label: 'Still works' },
  ],
}

export const LOGIN_PRESETS: Record<string, LoginPreset> = {
  // The gym demo, unchanged from the GymBossLab login page.
  gym: {
    headline: 'Elevate Your',
    subline: 'Complete management solution for Filipino gyms and fitness centers.',
    slides: [{ highlight: 'Gym Business', emoji: '🏋️', imageUrl: GYM_PHOTO }],
    chips: ['💪 Member Management', '📊 Analytics Dashboard', '💳 Payment Tracking'],
    stats: [
      { value: '100+', label: 'Active Gyms' },
      { value: '5K+', label: 'Happy Members' },
      { value: '99%', label: 'Uptime' },
    ],
  },
  all: { ...ANY_PLACE, slides: Object.values(PLACES) },
}

export const DEFAULT_LOGIN_PRESET = process.env.NEXT_PUBLIC_LOGIN_PRESET || 'all'

export function loginPresetFor(key: string | null | undefined): LoginPreset {
  const pick = (k: string): LoginPreset | undefined =>
    LOGIN_PRESETS[k] ?? (k in PLACES ? { ...ANY_PLACE, slides: [PLACES[k as PlaceKey]] } : undefined)
  return (key && pick(key)) || pick(DEFAULT_LOGIN_PRESET) || LOGIN_PRESETS.all
}

/**
 * Login page left-panel content.
 *
 * Which one shows:
 *   /auth/login?for=gym         the gym demo: one fixed gym photo and gym wording
 *   /auth/login?for=all         rotates through every kind of place below (niche-agnostic)
 *   /auth/login?for=study-hub   one place only (any key from PLACES)
 *   /auth/login                 NEXT_PUBLIC_LOGIN_PRESET (Vercel env / .env.local), else 'all'
 *
 * To add a kind of place, add one PLACES entry. Photos are hotlinked from Unsplash with the
 * photographer credited; a place without a photo shows its emoji on the brand gradient.
 */
export type LoginSlide = {
  /** The coloured line of the headline, e.g. "Study Hubs". */
  highlight: string
  imageUrl?: string
  emoji: string
  /** Unsplash photographer, shown as the photo credit Unsplash asks for. */
  credit?: { name: string; username: string }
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
  'martial-arts': { highlight: 'Martial Arts & Boxing Gyms', emoji: '🥋',
    imageUrl: 'https://images.unsplash.com/photo-1716307043003-dbe6a5cc496e?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwxfHxib3hpbmclMjBneW18ZW58MXwwfHx8MTc5NzMzNzA2MXww&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Temple Noble Art', username: 'templenobleart' } },
  crossfit: { highlight: 'CrossFit & Training Boxes', emoji: '🤸',
    imageUrl: 'https://images.unsplash.com/photo-1623874514711-0f321325f318?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwxfHxjcm9zc2ZpdCUyMGd5bXxlbnwxfDB8fHwxNzk3MzM3MDYyfDA&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Samuel Girven', username: 'samuelgirven' } },
  dance: { highlight: 'Dance Studios', emoji: '💃',
    imageUrl: 'https://images.unsplash.com/photo-1524594152303-9fd13543fe6e?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwxfHxkYW5jZSUyMHN0dWRpb3xlbnwxfDB8fHwxNzk3MzM3MDYzfDA&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Danielle Cerullo', username: 'dncerullo' } },
  yoga: { highlight: 'Yoga & Pilates Studios', emoji: '🧘',
    imageUrl: 'https://images.unsplash.com/photo-1651077837628-52b3247550ae?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwxfHx5b2dhJTIwc3R1ZGlvJTIwY2xhc3N8ZW58MXwwfHx8MTc5NzMzNzA2NHww&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'David Whipple', username: 'iamdavidwhipple' } },
  pool: { highlight: 'Swimming Pools', emoji: '🏊',
    imageUrl: 'https://images.unsplash.com/photo-1730244548329-4ae2f4fcaa7c?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwzfHxzd2ltbWluZyUyMHBvb2wlMjBsYW5lc3xlbnwxfDB8fHwxNzk3MzM3MDY1fDA&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Mariusz Smenzyk', username: 'msmenzyk' } },
  climbing: { highlight: 'Climbing Gyms', emoji: '🧗',
    imageUrl: 'https://images.unsplash.com/photo-1730659071194-4c833ac5da4e?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHw0fHxib3VsZGVyaW5nJTIwZ3ltfGVufDF8MHx8fDE3OTczMzcwNjZ8MA&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Nathan Cima', username: 'nathan_cima' } },
  courts: { highlight: 'Badminton & Pickleball Courts', emoji: '🏸',
    imageUrl: 'https://images.unsplash.com/photo-1626224583764-f87db24ac4ea?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwxfHxiYWRtaW50b24lMjBjb3VydHxlbnwxfDB8fHwxNzk3MzM3MDY3fDA&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Muktasim Azlan', username: 'muktasimazlan' } },
  'sports-club': { highlight: 'Sports Clubs & Leagues', emoji: '⚽',
    imageUrl: 'https://images.unsplash.com/photo-1739550635585-484633b21450?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwxfHxmb290YmFsbCUyMHRlYW0lMjB0cmFpbmluZ3xlbnwxfDB8fHwxNzk3MzM3MDY4fDA&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Omar Ramadan', username: 'omarvellous14' } },
  'study-hub': { highlight: 'Study Hubs', emoji: '📚',
    imageUrl: 'https://images.unsplash.com/photo-1522202176988-66273c2fd55f?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwxfHxzdHVkZW50cyUyMHN0dWR5aW5nJTIwdG9nZXRoZXJ8ZW58MXwwfHx8MTc5NzMzNzA2OXww&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Brooke Cagle', username: 'brookecagle' } },
  coworking: { highlight: 'Coworking Spaces', emoji: '💻',
    imageUrl: 'https://images.unsplash.com/photo-1527192491265-7e15c55b1ed2?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwyfHxjb3dvcmtpbmclMjBzcGFjZXxlbnwxfDB8fHwxNzk3MzM3MDcwfDA&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Shridhar Gupta', username: 'shridhar' } },
  'review-center': { highlight: 'Review Centers', emoji: '📝',
    imageUrl: 'https://images.unsplash.com/photo-1524178232363-1fb2b075b655?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHw0fHxjbGFzc3Jvb20lMjBzdHVkZW50cyUyMGxlY3R1cmV8ZW58MXwwfHx8MTc5NzMzNzA3MXww&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Quilia', username: 'heyquilia' } },
  tutorial: { highlight: 'Tutorial & Learning Centers', emoji: '✏️',
    imageUrl: 'https://images.unsplash.com/photo-1587323655395-b1c77a12c89a?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwzfHx0dXRvciUyMGNoaWxkJTIwaG9tZXdvcmt8ZW58MXwwfHx8MTc5NzMzNzA3Mnww&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Gabe Pierce', username: 'gaberce' } },
  library: { highlight: 'Libraries', emoji: '📖',
    imageUrl: 'https://images.unsplash.com/photo-1758885698366-47d44c6ec6ba?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwxfHxsaWJyYXJ5JTIwcmVhZGluZyUyMHJvb218ZW58MXwwfHx8MTc5NzMzNzA3M3ww&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Jim Petkiewicz', username: 'pecko' } },
  office: { highlight: 'Small Offices', emoji: '🕘',
    imageUrl: 'https://images.unsplash.com/photo-1622675363311-3e1904dc1885?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHw2fHxzbWFsbCUyMG9mZmljZSUyMHRlYW18ZW58MXwwfHx8MTc5NzMzNzA3NXww&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Mapbox', username: 'mapbox' } },
  'staff-shifts': { highlight: 'Clinics & Shops with Shifts', emoji: '🩺',
    imageUrl: 'https://images.unsplash.com/photo-1606318313647-137d1f3b4d3c?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHw1fHxjbGluaWMlMjByZWNlcHRpb258ZW58MXwwfHx8MTc5NzMzNzA3NXww&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Cdn Pages', username: 'cdnpagesca' } },
  construction: { highlight: 'Construction Sites & Warehouses', emoji: '🏗️',
    imageUrl: 'https://images.unsplash.com/photo-1768926968986-a88590ce5025?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwyfHxjb25zdHJ1Y3Rpb24lMjB3b3JrZXJzJTIwc2l0ZXxlbnwxfDB8fHwxNzk3MzM3MDc2fDA&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Wasif Ali', username: 'wasifboi' } },
  farm: { highlight: 'Farms & Plantations', emoji: '🌾',
    imageUrl: 'https://images.unsplash.com/photo-1624647133066-a3eab2ff0e4d?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwzfHxyaWNlJTIwZmllbGQlMjBmYXJtZXJ8ZW58MXwwfHx8MTc5NzMzNzA3N3ww&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Alejandro Rugama', username: 'alejandro_rugama' } },
  dorm: { highlight: 'Dorms & Boarding Houses', emoji: '🛏️',
    imageUrl: 'https://images.unsplash.com/photo-1767884162402-683fdd430046?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwzfHxkb3JtaXRvcnklMjByb29tJTIwYnVua3xlbnwxfDB8fHwxNzk3MzM3MDc4fDA&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Adem Percem', username: 'adempercem' } },
  subdivision: { highlight: 'Subdivision Gates', emoji: '🏘️',
    imageUrl: 'https://images.unsplash.com/photo-1775112077888-8fa36e9bbc51?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwzfHxyZXNpZGVudGlhbCUyMGdhdGUlMjBndWFyZCUyMGhvdXNlfGVufDF8MHx8fDE3OTczMzcwNzl8MA&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Long Chung', username: 'chungj07' } },
  condo: { highlight: 'Condo Amenities', emoji: '🏢',
    imageUrl: 'https://images.unsplash.com/photo-1694694314752-14a25e3cfdec?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwyfHxjb25kb21pbml1bSUyMHN3aW1taW5nJTIwcG9vbHxlbnwxfDB8fHwxNzk3MzM3MDgxfDA&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Lia Angg', username: 'lia_angg9' } },
  school: { highlight: 'Private Schools & Daycare', emoji: '🎒',
    imageUrl: 'https://images.unsplash.com/photo-1567746455504-cb3213f8f5b8?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwyfHxraW5kZXJnYXJ0ZW4lMjBjbGFzc3Jvb218ZW58MXwwfHx8MTc5NzMzNzA4M3ww&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Gautam Arora', username: 'gautamarora1991' } },
  'driving-school': { highlight: 'Driving Schools', emoji: '🚗',
    imageUrl: 'https://images.unsplash.com/photo-1553782097-130fef5d3e27?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwzfHxkcml2aW5nJTIwbGVzc29ufGVufDF8MHx8fDE3OTczMzcwODR8MA&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Orkun Azap', username: 'denizen' } },
  therapy: { highlight: 'Therapy & Rehab Clinics', emoji: '🏥',
    imageUrl: 'https://images.unsplash.com/photo-1649751361457-01d3a696c7e6?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwxfHxwaHlzaWNhbCUyMHRoZXJhcHl8ZW58MXwwfHx8MTc5NzMzNzA4NXww&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'yury kirillov', username: 'relievemassage' } },
  'community-center': { highlight: 'Senior & Community Centers', emoji: '🤝',
    imageUrl: 'https://images.unsplash.com/photo-1791298043138-3b9f4dd6a181?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwyfHxzZW5pb3JzJTIwY29tbXVuaXR5JTIwY2VudGVyfGVufDF8MHx8fDE3OTczMzcwODZ8MA&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Centre for Ageing Better', username: 'ageing_better' } },
  resort: { highlight: 'Resorts & Beach Clubs', emoji: '🏖️',
    imageUrl: 'https://images.unsplash.com/photo-1584132967334-10e028bd69f7?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwyfHxiZWFjaCUyMHJlc29ydHxlbnwxfDB8fHwxNzk3MzM3MDg3fDA&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Sasha Kaunas', username: 'akaunas' } },
  billiards: { highlight: 'Billiard Halls & Game Centers', emoji: '🎱',
    imageUrl: 'https://images.unsplash.com/photo-1770120971750-1acb39382c4b?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHw0fHxiaWxsaWFyZHMlMjBoYWxsfGVufDF8MHx8fDE3OTczMzcwODh8MA&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'taha siddiqui', username: 'xxtahaxx' } },
  parking: { highlight: 'Monthly Parking', emoji: '🅿️',
    imageUrl: 'https://images.unsplash.com/photo-1604063165585-e17e9c3c3f0b?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwyfHxwYXJraW5nJTIwZ2FyYWdlfGVufDF8MHx8fDE3OTczMzcwODl8MA&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Sven Mieke', username: 'sxoxm' } },
  'internet-cafe': { highlight: 'Internet Cafes', emoji: '🖥️',
    imageUrl: 'https://images.unsplash.com/photo-1758410473735-c76baff30a79?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwxfHxnYW1pbmclMjBjYWZlJTIwY29tcHV0ZXJzfGVufDF8MHx8fDE3OTczMzcwOTB8MA&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Raman Shaunia', username: 'romasha' } },
  church: { highlight: 'Churches & Organizations', emoji: '⛪',
    imageUrl: 'https://images.unsplash.com/photo-1529070538774-1843cb3265df?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwxfHxjaHVyY2glMjBjb25ncmVnYXRpb258ZW58MXwwfHx8MTc5NzMzNzA5MXww&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Sincerely Media', username: 'sincerelymedia' } },
  events: { highlight: 'Season-Pass Events', emoji: '🎟️',
    imageUrl: 'https://images.unsplash.com/photo-1459749411175-04bf5292ceea?ixid=M3wyMzM1MTB8MHwxfHNlYXJjaHwxfHxjb25jZXJ0JTIwY3Jvd2R8ZW58MXwwfHx8MTc5NzMzNzA5Mnww&ixlib=rb-4.1.0&w=1920&q=75&auto=format&fit=crop',
    credit: { name: 'Nainoa Shizuru', username: 'nainoa' } },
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

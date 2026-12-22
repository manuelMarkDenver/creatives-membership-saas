/**
 * Our own drawings for people without a photo. Plain shapes only, so the website and the tablet app
 * draw them the same way. The same file is in both: frontend/lib/avatars.ts and, in the tablet app,
 * src/ui/avatars.ts. The server has only the names (backend/src/modules/sync/avatars.ts).
 */
const face = (background: string, inside: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="${background}"/>${inside}</svg>`
const eyes = (y = 52, gap = 14, r = 4.5, color = '#22272e') =>
  `<circle cx="${50 - gap}" cy="${y}" r="${r}" fill="${color}"/><circle cx="${50 + gap}" cy="${y}" r="${r}" fill="${color}"/>`
const smile = (y = 65, w = 9, color = '#22272e') =>
  `<path d="M${50 - w} ${y} Q50 ${y + w} ${50 + w} ${y}" stroke="${color}" stroke-width="3.5" fill="none" stroke-linecap="round"/>`
const ears = (color: string, inner: string) =>
  `<circle cx="24" cy="30" r="14" fill="${color}"/><circle cx="76" cy="30" r="14" fill="${color}"/><circle cx="24" cy="30" r="7" fill="${inner}"/><circle cx="76" cy="30" r="7" fill="${inner}"/>`
const pointed = (color: string, inner: string) =>
  `<path d="M20 50 L20 14 L48 32 Z" fill="${color}"/><path d="M80 50 L80 14 L52 32 Z" fill="${color}"/><path d="M26 38 L26 24 L38 32 Z" fill="${inner}"/><path d="M74 38 L74 24 L62 32 Z" fill="${inner}"/>`
const head = (color: string) => `<circle cx="50" cy="55" r="33" fill="${color}"/>`
const nose = (color = '#22272e', y = 61) => `<ellipse cx="50" cy="${y}" rx="5" ry="3.8" fill="${color}"/>`
const mouth = `<path d="M42 68 Q46 73 50 68 Q54 73 58 68" stroke="#22272e" stroke-width="3" fill="none" stroke-linecap="round"/>`

/** Without a photo or a picked avatar. */
export const PLAIN_AVATAR = face(
  '#cfd8dc',
  '<circle cx="50" cy="40" r="17" fill="#78909c"/><path d="M16 100 C16 74 32 64 50 64 C68 64 84 74 84 100 Z" fill="#78909c"/>',
)

/** In the order they are offered. */
export const AVATARS: Record<string, { name: string; svg: string }> = {
  boy: {
    name: 'Boy',
    svg: face(
      '#bbdefb',
      `<path d="M18 100 C18 86 32 82 50 82 C68 82 82 86 82 100 Z" fill="#1e88e5"/><circle cx="50" cy="52" r="29" fill="#f0c19a"/><path d="M20 52 C16 22 38 14 52 16 C74 16 84 32 80 52 C74 42 66 36 56 36 C46 40 30 38 20 52 Z" fill="#4e342e"/>${eyes(55, 11, 4)}${smile(65, 8)}`,
    ),
  },
  girl: {
    name: 'Girl',
    svg: face(
      '#f8bbd0',
      `<path d="M18 92 C10 40 24 14 50 14 C76 14 90 40 82 92 Z" fill="#5d4037"/><path d="M24 100 C24 88 36 84 50 84 C64 84 76 88 76 100 Z" fill="#ec407a"/><circle cx="50" cy="54" r="27" fill="#f0c19a"/><path d="M23 52 C26 32 40 28 52 28 C66 28 74 38 77 52 C66 48 58 44 54 34 C48 44 36 50 23 52 Z" fill="#5d4037"/>${eyes(57, 11, 4)}${smile(66, 8)}<circle cx="74" cy="28" r="6" fill="#ffca28"/>`,
    ),
  },
  panda: {
    name: 'Panda',
    svg: face(
      '#a5d6a7',
      `${ears('#263238', '#263238')}${head('#ffffff')}<ellipse cx="36" cy="52" rx="9" ry="11" fill="#263238"/><ellipse cx="64" cy="52" rx="9" ry="11" fill="#263238"/>${eyes(51, 13, 3.6, '#ffffff')}${nose()}${mouth}`,
    ),
  },
  dragon: {
    name: 'Dragon',
    svg: face(
      '#ffccbc',
      `<path d="M30 30 L22 6 L44 24 Z" fill="#ffb300"/><path d="M70 30 L78 6 L56 24 Z" fill="#ffb300"/><path d="M40 24 L50 8 L60 24 Z" fill="#c62828"/><path d="M18 60 L4 44 L22 42 Z" fill="#2e7d32"/><path d="M82 60 L96 44 L78 42 Z" fill="#2e7d32"/><circle cx="50" cy="50" r="31" fill="#43a047"/><ellipse cx="50" cy="70" rx="25" ry="17" fill="#81c784"/>${eyes(46, 13, 7, '#fff59d')}<rect x="35" y="40" width="4" height="12" rx="2" fill="#22272e"/><rect x="61" y="40" width="4" height="12" rx="2" fill="#22272e"/><circle cx="42" cy="65" r="2.6" fill="#1b5e20"/><circle cx="58" cy="65" r="2.6" fill="#1b5e20"/>${smile(73, 11, '#1b5e20')}<path d="M41 76 L45 76 L43 81 Z" fill="#ffffff"/><path d="M59 76 L55 76 L57 81 Z" fill="#ffffff"/>`,
    ),
  },
  cat: {
    name: 'Cat',
    svg: face(
      '#fff59d',
      `${pointed('#ff9800', '#ffcc80')}${head('#ff9800')}<path d="M50 23 L50 34 M41 25 L43 34 M59 25 L57 34" stroke="#e65100" stroke-width="4" stroke-linecap="round"/>${eyes(52)}${nose('#d84315')}${mouth}<path d="M8 58 L26 61 M8 70 L26 67 M92 58 L74 61 M92 70 L74 67" stroke="#22272e" stroke-width="2.4" stroke-linecap="round"/>`,
    ),
  },
  dog: {
    name: 'Dog',
    svg: face(
      '#b3e5fc',
      `${head('#d7a86e')}<path d="M22 30 C6 34 8 66 20 70 C28 62 30 44 34 30 Z" fill="#795548"/><path d="M78 30 C94 34 92 66 80 70 C72 62 70 44 66 30 Z" fill="#795548"/><ellipse cx="50" cy="68" rx="16" ry="13" fill="#f5e1c8"/>${eyes(50)}${nose('#22272e', 62)}<path d="M45 73 L55 73 L55 79 C55 85 45 85 45 79 Z" fill="#ef5350"/>${mouth}`,
    ),
  },
  fox: {
    name: 'Fox',
    svg: face(
      '#c5cae9',
      `${pointed('#f4511e', '#3e2723')}${head('#f4511e')}<path d="M18 60 C30 56 42 62 50 72 C58 62 70 56 82 60 C78 80 64 88 50 88 C36 88 22 80 18 60 Z" fill="#ffffff"/>${eyes(52)}${nose('#22272e', 71)}`,
    ),
  },
  bear: {
    name: 'Bear',
    svg: face(
      '#ffe0b2',
      `${ears('#8d6e63', '#d7ccc8')}${head('#8d6e63')}<ellipse cx="50" cy="67" rx="16" ry="13" fill="#d7ccc8"/>${eyes(50)}${nose()}${mouth}`,
    ),
  },
  robot: {
    name: 'Robot',
    svg: face(
      '#d1c4e9',
      `<rect x="48" y="10" width="4" height="16" fill="#546e7a"/><circle cx="50" cy="10" r="6" fill="#ef5350"/><rect x="10" y="46" width="10" height="20" rx="3" fill="#78909c"/><rect x="80" y="46" width="10" height="20" rx="3" fill="#78909c"/><rect x="18" y="26" width="64" height="58" rx="12" fill="#90a4ae"/><rect x="26" y="38" width="48" height="20" rx="8" fill="#263238"/>${eyes(48, 13, 5, '#4dd0e1')}<rect x="34" y="66" width="32" height="9" rx="3" fill="#eceff1"/><path d="M42 66 V75 M50 66 V75 M58 66 V75" stroke="#78909c" stroke-width="2.5"/>`,
    ),
  },
  gamer: {
    name: 'Gamer',
    svg: face(
      '#b2dfdb',
      `<path d="M18 100 C18 86 32 82 50 82 C68 82 82 86 82 100 Z" fill="#37474f"/><circle cx="50" cy="52" r="28" fill="#e0ac84"/><path d="M22 48 C22 24 38 16 50 16 C62 16 78 24 78 48 C68 38 60 40 50 34 C42 40 32 38 22 48 Z" fill="#212121"/><path d="M18 54 C16 6 84 6 82 54" stroke="#7e57c2" stroke-width="6" fill="none"/><rect x="11" y="46" width="13" height="22" rx="6" fill="#7e57c2"/><rect x="76" y="46" width="13" height="22" rx="6" fill="#7e57c2"/><path d="M20 66 C24 76 32 78 38 76" stroke="#7e57c2" stroke-width="3.5" fill="none" stroke-linecap="round"/><circle cx="40" cy="75" r="3.5" fill="#212121"/>${eyes(54, 11, 4)}${smile(65, 8)}`,
    ),
  },
}

/** The drawing for a name; the plain one for none, or one this version doesn't know. */
export const avatarSvg = (key: string | null | undefined): string => (key && AVATARS[key]?.svg) || PLAIN_AVATAR

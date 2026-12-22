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
  battle: {
    name: 'Battle',
    svg: face(
      '#b71c1c',
      '<g transform="rotate(45 50 50)"><path d="M46 12 L50 4 L54 12 V64 H46 Z" fill="#eceff1"/><path d="M50 6 V64" stroke="#90a4ae" stroke-width="2"/><rect x="36" y="64" width="28" height="7" rx="3" fill="#ffb300"/><rect x="46" y="71" width="8" height="16" rx="3" fill="#4e342e"/></g><g transform="rotate(-45 50 50)"><path d="M46 12 L50 4 L54 12 V64 H46 Z" fill="#eceff1"/><path d="M50 6 V64" stroke="#90a4ae" stroke-width="2"/><rect x="36" y="64" width="28" height="7" rx="3" fill="#ffb300"/><rect x="46" y="71" width="8" height="16" rx="3" fill="#4e342e"/></g>',
    ),
  },
  princess: {
    name: 'Princess',
    svg: face(
      '#fce4ec',
      `<path d="M18 94 C10 44 24 20 50 20 C76 20 90 44 82 94 Z" fill="#f6c453"/><path d="M24 100 C24 88 36 84 50 84 C64 84 76 88 76 100 Z" fill="#ab47bc"/><circle cx="50" cy="56" r="26" fill="#f0c19a"/><path d="M24 54 C26 36 40 32 50 32 C60 32 74 36 76 54 C66 50 58 44 50 38 C42 44 34 50 24 54 Z" fill="#f6c453"/><path d="M30 30 L27 12 L39 21 L50 8 L61 21 L73 12 L70 30 Z" fill="#ffb300"/><circle cx="50" cy="23" r="3.2" fill="#ec407a"/>${eyes(57, 11, 4)}${smile(67, 8, '#c2185b')}`,
    ),
  },
  prince: {
    name: 'Prince',
    svg: face(
      '#c8e6c9',
      `<path d="M18 100 C18 86 32 82 50 82 C68 82 82 86 82 100 Z" fill="#c62828"/><path d="M42 82 L50 92 L58 82 Z" fill="#ffffff"/><circle cx="50" cy="55" r="27" fill="#e0ac84"/><path d="M23 54 C21 34 36 28 50 28 C64 28 79 34 77 54 C70 44 60 42 50 42 C40 42 30 44 23 54 Z" fill="#4e342e"/><path d="M30 30 L27 12 L39 21 L50 8 L61 21 L73 12 L70 30 Z" fill="#ffb300"/><circle cx="50" cy="23" r="3.2" fill="#1e88e5"/>${eyes(57, 11, 4)}${smile(67, 8)}`,
    ),
  },
  crown: {
    name: 'Crown',
    svg: face(
      '#5e35b1',
      `<path d="M20 72 L14 32 L34 48 L50 22 L66 48 L86 32 L80 72 Z" fill="#ffca28"/><rect x="20" y="72" width="60" height="10" rx="3" fill="#ffb300"/><circle cx="14" cy="31" r="5" fill="#ffca28"/><circle cx="50" cy="21" r="5" fill="#ffca28"/><circle cx="86" cy="31" r="5" fill="#ffca28"/><circle cx="50" cy="60" r="5.5" fill="#e53935"/><circle cx="32" cy="62" r="4" fill="#29b6f6"/><circle cx="68" cy="62" r="4" fill="#29b6f6"/>`,
    ),
  },
  chess: {
    name: 'Chess',
    svg: face(
      '#d7ccc8',
      `<path d="M34 76 C34 58 48 54 48 44 C42 50 34 54 27 54 C22 52 21 46 24 42 C30 34 34 24 44 20 L46 10 L55 19 C72 24 78 44 72 76 Z" fill="#3e2723"/><path d="M58 24 C70 34 72 54 67 74" stroke="#8d6e63" stroke-width="3.5" fill="none" stroke-linecap="round"/><circle cx="43" cy="32" r="3" fill="#ffffff"/><rect x="28" y="76" width="50" height="8" rx="3" fill="#3e2723"/><rect x="22" y="84" width="62" height="8" rx="3" fill="#3e2723"/>`,
    ),
  },
  queen: {
    name: 'Chess queen',
    svg: face(
      '#b0bec5',
      `<path d="M32 74 L20 32 L37 50 L41 24 L50 48 L59 24 L63 50 L80 32 L68 74 Z" fill="#fafafa"/><circle cx="20" cy="30" r="5" fill="#fafafa"/><circle cx="41" cy="22" r="5" fill="#fafafa"/><circle cx="59" cy="22" r="5" fill="#fafafa"/><circle cx="80" cy="30" r="5" fill="#fafafa"/><path d="M34 66 H66" stroke="#78909c" stroke-width="3"/><rect x="28" y="74" width="44" height="8" rx="3" fill="#fafafa"/><rect x="22" y="83" width="56" height="8" rx="3" fill="#fafafa"/>`,
    ),
  },
  unicorn: {
    name: 'Unicorn',
    svg: face(
      '#e1bee7',
      `<path d="M44 26 L50 2 L56 26 Z" fill="#ffca28"/>${pointed('#ffffff', '#f8bbd0')}${head('#ffffff')}<path d="M50 20 C34 18 20 30 16 54 C26 50 34 42 38 32 C42 38 48 36 50 20 Z" fill="#f06292"/><path d="M50 20 C62 18 74 26 78 38 C68 38 56 34 50 20 Z" fill="#7e57c2"/><ellipse cx="50" cy="73" rx="17" ry="12" fill="#f8bbd0"/>${eyes(54)}<circle cx="44" cy="71" r="2.2" fill="#ad1457"/><circle cx="56" cy="71" r="2.2" fill="#ad1457"/>${smile(76, 7, '#ad1457')}`,
    ),
  },
  lion: {
    name: 'Lion',
    svg: face(
      '#ffecb3',
      `<circle cx="50" cy="53" r="42" fill="#bf6516"/>${ears('#ffb74d', '#bf6516')}<circle cx="50" cy="55" r="29" fill="#ffb74d"/><ellipse cx="50" cy="68" rx="14" ry="11" fill="#fff3e0"/>${eyes(50, 12)}${nose('#5d4037')}${mouth}`,
    ),
  },
  rabbit: {
    name: 'Rabbit',
    svg: face(
      '#b3e5fc',
      `<ellipse cx="36" cy="24" rx="9" ry="22" fill="#ffffff"/><ellipse cx="64" cy="24" rx="9" ry="22" fill="#ffffff"/><ellipse cx="36" cy="25" rx="4.5" ry="15" fill="#f8bbd0"/><ellipse cx="64" cy="25" rx="4.5" ry="15" fill="#f8bbd0"/><circle cx="50" cy="62" r="29" fill="#ffffff"/>${eyes(57, 12)}${nose('#ec407a', 66)}<rect x="45" y="75" width="10" height="9" rx="2" fill="#ffffff" stroke="#90a4ae" stroke-width="1.6"/><path d="M50 75 V84" stroke="#90a4ae" stroke-width="1.6"/><path d="M42 72 Q46 77 50 72 Q54 77 58 72" stroke="#22272e" stroke-width="3" fill="none" stroke-linecap="round"/>`,
    ),
  },
  ninja: {
    name: 'Ninja',
    svg: face(
      '#ffcdd2',
      `<path d="M76 40 L96 30 L90 46 L98 56 L76 50 Z" fill="#c62828"/>${head('#263238')}<rect x="21" y="44" width="58" height="19" rx="9.5" fill="#f0c19a"/><path d="M19 43 C28 38 72 38 81 43 L80 34 C68 29 32 29 20 34 Z" fill="#c62828"/>${eyes(53, 13)}<path d="M29 46 L42 49 M71 46 L58 49" stroke="#22272e" stroke-width="3" stroke-linecap="round"/>`,
    ),
  },
  hero: {
    name: 'Hero',
    svg: face(
      '#ffe082',
      `<path d="M14 100 C14 84 30 80 50 80 C70 80 86 84 86 100 Z" fill="#d32f2f"/><path d="M50 84 L53 90 L60 91 L55 95 L56 100 H44 L45 95 L40 91 L47 90 Z" fill="#ffca28"/><circle cx="50" cy="50" r="28" fill="#f0c19a"/><path d="M22 46 C22 24 36 14 54 16 C70 18 80 30 78 46 C68 40 62 36 56 28 C48 38 34 38 22 46 Z" fill="#212121"/><path d="M21 48 C32 42 42 46 50 50 C58 46 68 42 79 48 C78 62 62 64 50 57 C38 64 22 62 21 48 Z" fill="#1565c0"/><ellipse cx="37" cy="52" rx="6" ry="4.5" fill="#ffffff"/><ellipse cx="63" cy="52" rx="6" ry="4.5" fill="#ffffff"/>${eyes(52, 13, 2.8)}${smile(66, 8)}`,
    ),
  },
  astronaut: {
    name: 'Astronaut',
    svg: face(
      '#1a237e',
      `<circle cx="16" cy="20" r="2" fill="#ffffff"/><circle cx="84" cy="14" r="2.4" fill="#ffffff"/><circle cx="91" cy="38" r="1.8" fill="#ffffff"/><path d="M16 100 C16 86 32 82 50 82 C68 82 84 86 84 100 Z" fill="#eceff1"/><circle cx="50" cy="50" r="36" fill="#eceff1"/><rect x="9" y="42" width="9" height="18" rx="4" fill="#ef6c00"/><rect x="82" y="42" width="9" height="18" rx="4" fill="#ef6c00"/><rect x="22" y="28" width="56" height="44" rx="21" fill="#263238"/><circle cx="50" cy="51" r="18" fill="#e0ac84"/>${eyes(49, 7, 3)}${smile(57, 6)}`,
    ),
  },
  football: {
    name: 'Football',
    svg: face(
      '#81c784',
      `<circle cx="50" cy="50" r="36" fill="#ffffff" stroke="#22272e" stroke-width="3"/><path d="M50 36 L63 46 L58 61 H42 L37 46 Z" fill="#22272e"/><path d="M50 36 V20 M63 46 L79 41 M58 61 L68 75 M42 61 L32 75 M37 46 L21 41" stroke="#22272e" stroke-width="3"/><path d="M40 16 L50 22 L60 16 M85 42 L79 41 L78 54 M74 77 L68 75 L58 84 M26 77 L32 75 L42 84 M15 42 L21 41 L22 54" stroke="#22272e" stroke-width="5" fill="none" stroke-linejoin="round"/>`,
    ),
  },
}

/** The drawing for a name; the plain one for none, or one this version doesn't know. */
export const avatarSvg = (key: string | null | undefined): string => (key && AVATARS[key]?.svg) || PLAIN_AVATAR

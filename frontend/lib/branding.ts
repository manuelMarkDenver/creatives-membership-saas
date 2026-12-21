/**
 * Product name shown in the web app. Set NEXT_PUBLIC_APP_NAME (Vercel env / .env.local) to rename
 * without code changes; defaults to Tap1k (formerly GymBossLab).
 */
export const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || 'Tap1k'
/** The symbol alone (card + tap waves), square, transparent: favicon and small square spots. */
export const APP_LOGO = '/brand/tap1k-mark.png'
/** Full logo (symbol + "Tap1k"). Light = dark text for light backgrounds; dark = white text for dark backgrounds. */
export const APP_WORDMARK_LIGHT = '/brand/tap1k-logo-light.png'
export const APP_WORDMARK_DARK = '/brand/tap1k-logo-dark.png'

/**
 * Tap1k (formerly GymBossLab) theme configuration
 * 
 * Brand colors matching the Tap1k logo's green (#0E9F63)
 * Includes light and dark mode variants
 */

export const themeConfig = {
  // Primary brand colors (emerald/green/teal; keys kept for old callers)
  colors: {
    primary: {
      light: 'from-emerald-600 via-green-600 to-teal-500',
      dark: 'from-emerald-500 via-green-500 to-teal-400',
      hover: {
        light: 'from-emerald-700 via-green-700 to-teal-600',
        dark: 'from-emerald-600 via-green-600 to-teal-500',
      },
      // Solid colors for specific uses
      solid: {
        pink: {
          light: 'bg-emerald-600',
          dark: 'bg-emerald-500',
          text: {
            light: 'text-emerald-600',
            dark: 'text-emerald-400',
          },
          border: {
            light: 'border-emerald-600',
            dark: 'border-emerald-500',
          },
        },
        purple: {
          light: 'bg-green-600',
          dark: 'bg-green-500',
          text: {
            light: 'text-green-600',
            dark: 'text-green-400',
          },
          border: {
            light: 'border-green-600',
            dark: 'border-green-500',
          },
        },
        orange: {
          light: 'bg-teal-500',
          dark: 'bg-teal-400',
          text: {
            light: 'text-teal-500',
            dark: 'text-teal-400',
          },
          border: {
            light: 'border-teal-500',
            dark: 'border-teal-400',
          },
        },
      },
    },
    // Secondary/accent colors
    secondary: {
      light: 'from-green-600 to-teal-600',
      dark: 'from-green-500 to-teal-500',
    },
    // Success (keep green for positive actions)
    success: {
      light: 'bg-emerald-600',
      dark: 'bg-emerald-500',
      text: {
        light: 'text-emerald-600',
        dark: 'text-emerald-400',
      },
    },
    // Danger (keep red for destructive actions)
    danger: {
      light: 'bg-red-600',
      dark: 'bg-red-500',
      text: {
        light: 'text-red-600',
        dark: 'text-red-400',
      },
    },
  },
  
  // Common component styles
  components: {
    button: {
      primary: 'bg-gradient-to-r from-emerald-600 via-green-600 to-teal-500 hover:from-emerald-700 hover:via-green-700 hover:to-teal-600 dark:from-emerald-500 dark:via-green-500 dark:to-teal-400 dark:hover:from-emerald-600 dark:hover:via-green-600 dark:hover:to-teal-500 text-white',
      outline: 'border-2 border-emerald-600 dark:border-emerald-500 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/20',
    },
    badge: {
      primary: 'bg-gradient-to-r from-emerald-600 to-green-600 dark:from-emerald-500 dark:to-green-500 text-white',
      outline: 'border border-emerald-600 dark:border-emerald-500 text-emerald-600 dark:text-emerald-400',
    },
    input: {
      focus: 'focus:border-emerald-500 focus:ring-emerald-500/20 dark:focus:border-emerald-400 dark:focus:ring-emerald-400/20',
    },
    link: {
      primary: 'text-emerald-600 hover:text-green-600 dark:text-emerald-400 dark:hover:text-green-400',
    },
  },
  
  // Brand name
  brand: {
    name: 'Tap1k',
    tagline: 'One tap at the door, for any place that charges for access',
    logo: '/brand/tap1k-mark.png',
  },
} as const

// Helper function to get gradient classes
export const getPrimaryGradient = (isDark: boolean = false) => {
  return `bg-gradient-to-r ${isDark ? themeConfig.colors.primary.dark : themeConfig.colors.primary.light}`
}

// Helper function to get hover gradient classes
export const getPrimaryHoverGradient = (isDark: boolean = false) => {
  return `${isDark ? themeConfig.colors.primary.hover.dark : themeConfig.colors.primary.hover.light}`
}

// Helper for text gradient
export const getPrimaryTextGradient = () => {
  return 'bg-gradient-to-r from-emerald-600 via-green-600 to-teal-500 dark:from-emerald-400 dark:via-green-400 dark:to-teal-400 bg-clip-text text-transparent'
}

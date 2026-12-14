import type { Config } from 'tailwindcss';

export default {
  content: ['./src/**/*.{ts,tsx}'],
  // No element uses Tailwind's `container`; pages size themselves with
  // `container-tight` (globals.css). Off, so test code that names a
  // `container` variable doesn't put an unused rule in the stylesheet.
  corePlugins: { container: false },
  theme: {
    extend: {
      colors: {
        ink: {
          DEFAULT: '#0b1220',
          muted: '#5b6474',
          // Lightest tone that still meets WCAG AA 4.5:1 for small text on
          // both `surface` (#fff) and `surface.raised` (#f7f8fa).
          soft: '#667085',
        },
        brand: {
          DEFAULT: '#1f6feb',
          // Blue buttons darken to this on hover: white on it is 6.5:1.
          // Brightening them instead drops white text below 4.5:1.
          hover: '#1658c4',
          soft: '#dbe7ff',
        },
        surface: {
          DEFAULT: '#ffffff',
          raised: '#f7f8fa',
          sunk: '#eef1f5',
        },
        // Dark enough for 4.5:1 as small text on their own 10% tint, as in
        // StatusPill, over `surface.raised` as well as white.
        success: '#187544',
        warn: '#a64c08',
        danger: '#be123c',
      },
      fontFamily: {
        sans: [
          'var(--font-inter)',
          'ui-sans-serif',
          'system-ui',
          '-apple-system',
          'Segoe UI',
          'Roboto',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
        ],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      borderRadius: {
        lg: '14px',
        xl: '18px',
      },
      boxShadow: {
        card: '0 1px 2px rgba(11,18,32,0.04), 0 4px 16px rgba(11,18,32,0.06)',
      },
      // A slot editor's fields (SlotEditor): as many columns as fit, each at
      // least 160px, or 240px where a Time field is among them. A Time cell
      // holds two lists, start and end, which need about 230px side by side
      // in English and Swedish; in the 204px columns four fields get on a
      // computer, the end went under the start.
      gridTemplateColumns: {
        'slot-fields': 'repeat(auto-fit, minmax(160px, 1fr))',
        'slot-fields-timed': 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))',
      },
      transitionDuration: {
        180: '180ms',
      },
      transitionTimingFunction: {
        emphasized: 'cubic-bezier(0.2, 0.7, 0.2, 1)',
      },
      keyframes: {
        'check-draw': {
          from: { strokeDashoffset: '24' },
          to: { strokeDashoffset: '0' },
        },
        rise: {
          from: { opacity: '0', transform: 'translateY(10px)' },
          to: { opacity: '1', transform: 'none' },
        },
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'grow-in': {
          from: { opacity: '0', maxHeight: '0' },
          // In rem, so the cap grows with the text and never clips the row mid-animation.
          to: { opacity: '1', maxHeight: '3.5rem' },
        },
      },
      animation: {
        'spin-720': 'spin 720ms linear infinite',
        'check-draw': 'check-draw 360ms cubic-bezier(0.2, 0.7, 0.2, 1) forwards',
        // Magic Compose's questions arriving in the drafting frame.
        rise: 'rise 320ms cubic-bezier(0.2, 0.7, 0.2, 1) both',
        'fade-in': 'fade-in 240ms ease-out both',
        // backwards, not both: the row's height cap goes once it has grown in.
        'grow-in': 'grow-in 280ms ease-out backwards',
      },
    },
  },
} satisfies Config;

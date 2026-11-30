/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  // hover: styles only apply on devices that can really hover, so a tap on
  // iPhone doesn't leave a card "stuck" lifted/highlighted.
  future: { hoverOnlyWhenSupported: true },
  content: [
    './index.html',
    './src/**/*.{js,jsx}',
  ],
  theme: {
    extend: {
      // Brand accent. Every accent-* class in the app reads from here.
      // Greys read CSS variables: Tailwind's cool grey in light mode, a neutral
      // (zinc) grey in dark mode so surfaces don't turn navy. Set in index.css.
      colors: {
        gray: Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]
          .map(k => [k, `rgb(var(--gray-${k}) / <alpha-value>)`])),
        accent: {
          50:  '#faf5ff',
          100: '#f3e8ff',
          200: '#e9d5ff',
          300: '#d8b4fe',
          400: '#c084fc',
          500: '#a855f7',
          600: '#9333ea',
          700: '#7e22ce',
          800: '#6b21a8',
          900: '#581c87',
          950: '#3b0764',
        },
      },
      // Type scale — five steps, used everywhere instead of ad-hoc sizes.
      fontSize: {
        'display': ['28px', { lineHeight: '32px', letterSpacing: '-0.02em', fontWeight: '600' }],
        'title':   ['17px', { lineHeight: '24px', letterSpacing: '-0.01em', fontWeight: '600' }],
        'body':    ['13.5px', { lineHeight: '20px' }],
        'meta':    ['12px', { lineHeight: '16px' }],
        'label':   ['10.5px', { lineHeight: '14px', letterSpacing: '0.08em' }],
      },
      fontFamily: {
        sans: ['"Geist Variable"', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'sans-serif'],
        mono: ['"SF Mono"', 'ui-monospace', 'Menlo', 'monospace'],
      },
      keyframes: {
        slideUp: {
          '0%':   { transform: 'translateY(100%)', opacity: '0' },
          '100%': { transform: 'translateY(0)',    opacity: '1' },
        },
        scaleIn: {
          '0%':   { transform: 'scale(0.95)', opacity: '0' },
          '100%': { transform: 'scale(1)',    opacity: '1' },
        },
        fadeIn: {
          '0%':   { opacity: '0' },
          '100%': { opacity: '1' },
        },
        fadeUp: {
          '0%':   { transform: 'translateY(6px)', opacity: '0' },
          '100%': { transform: 'translateY(0)',   opacity: '1' },
        },
        slideRight: {
          '0%':   { transform: 'translateX(20px)', opacity: '0' },
          '100%': { transform: 'translateX(0)',    opacity: '1' },
        },
        popIn: {
          '0%':   { transform: 'scale(0.92) translateY(-4px)', opacity: '0' },
          '100%': { transform: 'scale(1) translateY(0)',        opacity: '1' },
        },
      },
      animation: {
        'slide-up':    'slideUp 0.38s cubic-bezier(0.32, 0.72, 0, 1) both',
        'scale-in':    'scaleIn 0.22s cubic-bezier(0.16, 1, 0.3, 1) both',
        'fade-in':     'fadeIn 0.18s ease both',
        'fade-up':     'fadeUp 0.2s cubic-bezier(0.16, 1, 0.3, 1) both',
        'slide-right': 'slideRight 0.25s cubic-bezier(0.16, 1, 0.3, 1) both',
        'pop-in':      'popIn 0.18s cubic-bezier(0.16, 1, 0.3, 1) both',
      },
    },
  },
  plugins: [
    // `can-hover:` — only on devices with a real hover pointer. Use it for
    // controls that are hidden until hover, so touch screens (iPad, iPhone in
    // landscape ≥768px) always see them.
    ({ addVariant }) => addVariant('can-hover', '@media (hover: hover) and (pointer: fine)'),
  ],
}

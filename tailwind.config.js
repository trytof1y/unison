/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#f7f6f3',
        surface: 'rgba(247, 246, 243, 0.72)',
        elevated: '#eeede9',
        hover: 'rgba(10, 10, 12, 0.055)',
        border: 'rgba(10, 10, 12, 0.11)',
        accent: '#0a0a0c',
        'accent-soft': 'rgba(10, 10, 12, 0.075)',
        ink: '#0a0a0c',
      },
      fontFamily: {
        sans: ['var(--unison-font)', 'Segoe UI', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#0d0d10',
        surface: '#141418',
        elevated: '#1c1c22',
        hover: '#24242c',
        border: '#27272f',
        accent: '#eab308',
        'accent-soft': 'rgba(234, 179, 8, 0.14)',
        yandex: '#ffcc00',
        youtube: '#ff4d4f',
        soundcloud: '#ff7a1a',
        spotify: '#1db954',
        vk: '#3b82f6',
      },
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};

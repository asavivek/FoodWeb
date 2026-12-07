/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: '#F15A24',
          50: '#FFF4E8',
          100: '#FFE4CA',
          200: '#FFC694',
          300: '#FFA059',
          400: '#FF7526',
          500: '#F15A24',
          600: '#D94312',
          700: '#B4320F',
          800: '#902814',
          900: '#752414',
        },
        cream: '#FFF4E8',
        charcoal: '#242424',
        canvas: '#FAFAF8',
        success: '#16A34A',
        danger: '#DC2626',
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
        display: ['"Outfit"', '"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        card: '0 2px 12px rgba(36, 36, 36, 0.06)',
        'card-hover': '0 10px 28px rgba(36, 36, 36, 0.10)',
      },
    },
  },
  plugins: [],
};

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'] },
      colors: {
        slate: {
          50: '#f6f8fc', 100: '#edf0f7', 200: '#e2e6f0', 300: '#c4ccdf',
          400: '#8792ab', 500: '#606b81', 600: '#49536a', 700: '#3d465f',
          800: '#2b344d', 900: '#181e32', 950: '#101424',
        },
        emerald: {
          50: '#eef1ff', 100: '#e1e6ff', 200: '#c5cfff', 300: '#a4afff',
          400: '#8996ff', 500: '#5a6af8', 600: '#4054ef', 700: '#3043c8',
          800: '#263598', 900: '#283777', 950: '#1b214d',
        },
      },
      boxShadow: {
        sm: '0 2px 4px rgb(31 43 95 / 0.025)',
        md: '0 5px 16px rgb(31 43 95 / 0.07)',
        lg: '0 6px 24px rgb(31 43 95 / 0.09)',
      },
    },
  },
};

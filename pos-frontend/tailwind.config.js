/** Palette: deep pine (primary), brass (accent/highlight), cool paper neutrals. */
module.exports = {
  content: ['./src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['"Figtree Variable"', 'system-ui', 'sans-serif'] },
      colors: {
        pine: { 50: '#eef6f4', 100: '#d5e9e4', 200: '#a9d2c8', 300: '#74b3a5', 400: '#44917f', 500: '#2b7565', 600: '#1f5d50', 700: '#194b41', 800: '#143c35', 900: '#0e2b26' },
        brass: { 50: '#fdf8ea', 100: '#faeec6', 200: '#f4dc8b', 300: '#ecc450', 400: '#e2ab27', 500: '#c78d16', 600: '#a06a10' },
        paper: { DEFAULT: '#f4f6f7', 2: '#eaeef0' },
        ink: { DEFAULT: '#18242b', 2: '#46555e', 3: '#78868e' },
        line: '#dde3e6',
        danger: { 50: '#fdf0ee', 500: '#c23b2e', 600: '#a52f24' },
      },
      boxShadow: { pop: '0 12px 32px -8px rgba(14,43,38,.28)' },
    },
  },
  plugins: [],
};

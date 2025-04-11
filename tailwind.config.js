//tailwind.config.js
module.exports = {
  purge: {
    enabled: true,
    content: [
      './**/*.svelte',
      './**/*.html'
    ],
  },
  darkMode: false, // or 'media' or 'class'
  theme: {
    extend: {},
  },
  variants: {
    extend: {},
  },
  plugins: [],
}

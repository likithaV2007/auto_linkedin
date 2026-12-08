/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        surface: '#0B0D17',
        sidebar: '#101321',
        panel: '#151A2B',
        elevated: '#1B2034',
        border: '#292F45',
        fg: '#F8FAFC',
        muted: '#94A3B8',
        purple: '#8B5CF6',
        purpleSoft: '#A78BFA',
        linkedin: '#0A66C2',
        linkedinHover: '#004182',
        accent: '#8B5CF6',
        accentHover: '#7C3AED',
        success: '#22C55E',
        warning: '#F59E0B',
        danger: '#EF4444',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
    },
  },
  plugins: [],
};

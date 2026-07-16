import { heroui } from '@heroui/theme';

const monoStack = ['JetBrains Mono', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', 'monospace'];

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx,mdx}',
    './node_modules/@heroui/theme/dist/**/*.{js,ts,jsx,tsx}',
  ],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: monoStack,
        mono: monoStack,
      },
      gridColumn: {
        '13': 'span 13 / span 13',
        '14': 'span 14 / span 14',
        '15': 'span 15 / span 15',
        '16': 'span 16 / span 16',
      },
      gridTemplateColumns: {
        '13': 'repeat(13, minmax(0, 1fr))',
        '14': 'repeat(14, minmax(0, 1fr))',
        '15': 'repeat(15, minmax(0, 1fr))',
        '16': 'repeat(16, minmax(0, 1fr))',
      },
    },
  },
  plugins: [
    heroui({
      defaultTheme: 'light',
      themes: {
        light: {
          colors: {
            primary: {
              DEFAULT: '#F21260',
              foreground: '#fff',
              50: '#FEF0F5',
              100: '#FDE1EB',
              200: '#FBC4D8',
              300: '#F99EBE',
              400: '#F76D9D',
              500: '#F21260',
              600: '#CF1053',
              700: '#A01143',
              800: '#7C1137',
              900: '#4E0D24',
            },
            secondary: {
              DEFAULT: '#9353D4',
              foreground: '#fff',
              50: '#F7F2FB',
              100: '#EDE2F7',
              200: '#DBC5F0',
              300: '#C6A5E8',
              400: '#AD7CDE',
              500: '#9353D4',
              600: '#7A30C3',
              700: '#60269B',
              800: '#471C72',
              900: '#2D1249',
            },
            tertiary: {
              DEFAULT: '#88C0D0',
              foreground: '#003040',
              50: '#F0F7F9',
              100: '#DEEDF1',
              200: '#C1DEE6',
              300: '#9CCAD7',
              400: '#78B7C9',
              500: '#53A4BA',
              600: '#3E889C',
              700: '#2F6878',
              800: '#214853',
              900: '#12292F',
            },
            danger: {
              DEFAULT: '#DB3693',
              foreground: '#fff',
            },
            success: {
              DEFAULT: '#17C864',
              foreground: '#fff',
            },
            warning: {
              DEFAULT: '#F5A424',
              foreground: '#000',
            },
            background: '#FFF8FA',
            foreground: '#1A0E1A',
            content1: '#FFFFFF',
            content2: '#FFF4F7',
            content3: '#FFE9EF',
            content4: '#FFDDE6',
          },
        },
        dark: {
          colors: {
            primary: {
              DEFAULT: '#F21260',
              foreground: '#fff',
              50: '#4E0D24',
              100: '#7C1137',
              200: '#A01143',
              300: '#CF1053',
              400: '#F21260',
              500: '#F21260',
              600: '#F76D9D',
              700: '#F99EBE',
              800: '#FBC4D8',
              900: '#FDE1EB',
            },
            secondary: {
              DEFAULT: '#7827C8',
              foreground: '#fff',
            },
            tertiary: {
              DEFAULT: '#78B7C9',
              foreground: '#003040',
            },
            danger: {
              DEFAULT: '#DB3693',
              foreground: '#fff',
            },
            success: {
              DEFAULT: '#17C864',
              foreground: '#fff',
            },
            warning: {
              DEFAULT: '#F5A424',
              foreground: '#000',
            },
            background: '#0D0014',
            foreground: '#EBE7ED',
            content1: '#1D0F28',
            content2: '#2B1C3A',
            content3: '#443559',
            content4: '#5A4870',
          },
        },
      },
    }),
  ],
};

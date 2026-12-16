import type { Config } from 'tailwindcss';
import tailwindcssAnimate from 'tailwindcss-animate';

const config: Config = {
  darkMode: ['class'],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        sidebar: 'rgb(var(--sidebar-bg-rgb) / <alpha-value>)',
        navy: 'rgb(var(--navy-rgb) / <alpha-value>)',
        gold: 'rgb(var(--gold-rgb) / <alpha-value>)',
        'table-head': 'rgb(var(--table-head-rgb) / <alpha-value>)',
        'table-head-text': 'rgb(var(--table-head-text-rgb) / <alpha-value>)',
        'row-alt': 'rgb(var(--row-alt-rgb) / <alpha-value>)',
        'row-total': 'rgb(var(--row-total-rgb) / <alpha-value>)',
        'line-soft': 'rgb(var(--line-soft-rgb) / <alpha-value>)',
        brand: {
          DEFAULT: 'rgb(var(--brand-rgb) / <alpha-value>)',
          hover: 'rgb(var(--brand-hover-rgb) / <alpha-value>)',
          soft: 'rgb(var(--brand-soft-rgb) / <alpha-value>)',
          tint: 'rgb(var(--brand-tint-rgb) / <alpha-value>)',
          border: 'rgb(var(--brand-border-rgb) / <alpha-value>)',
        },
        surface: 'rgb(var(--surface-rgb) / <alpha-value>)',
        canvas: 'rgb(var(--bg-rgb) / <alpha-value>)',
        line: 'rgb(var(--line-rgb) / <alpha-value>)',
        ink: 'rgb(var(--ink-rgb) / <alpha-value>)',
        muted: 'rgb(var(--muted-rgb) / <alpha-value>)',
        success: 'rgb(var(--green-rgb) / <alpha-value>)',
        warning: 'rgb(var(--red-rgb) / <alpha-value>)',
        danger: 'rgb(var(--danger-rgb) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['Inter', 'Arial', 'sans-serif'],
        urdu: ['"ERP Latin"', '"Jameel Noori Nastaleeq"', '"Jameel Noori Nastaleeq Kasheeda"', 'serif'],
      },
      borderRadius: {
        lg: '9px',
        md: '7px',
        sm: '5px',
      },
    },
  },
  plugins: [tailwindcssAnimate],
};

export default config;

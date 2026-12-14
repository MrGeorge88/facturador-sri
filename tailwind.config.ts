import type { Config } from 'tailwindcss';

// Paleta de la tienda: blanco, acento rojo de marca y neutros cálidos.
// ok / aviso / peligro son semánticos y NO se parecen al rojo de marca:
// peligro es vino (más oscuro y violáceo) y siempre va con texto o icono.
const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        marca: { DEFAULT: '#C8102E', oscuro: '#A30D25', claro: '#FCE8EB' },
        tinta: '#1F1B18',
        suave: '#5C5249',
        tenue: '#8A7F74',
        borde: { DEFAULT: '#E4DDD5', fuerte: '#B9AEA2' },
        fondo: { DEFAULT: '#FFFFFF', suave: '#FAF7F3', hundido: '#F1ECE6' },
        ok: { DEFAULT: '#18794E', claro: '#E3F4EA', oscuro: '#0F5A38' },
        aviso: { DEFAULT: '#9A5B00', claro: '#FFF1D1', oscuro: '#6F4100' },
        peligro: { DEFAULT: '#8A1538', claro: '#F9E5EC', oscuro: '#640F28' },
        info: { DEFAULT: '#1D5FA8', claro: '#E4EEFA' },
      },
      fontFamily: {
        display: ['var(--font-display)', 'Arial Narrow', 'system-ui', 'sans-serif'],
        cuerpo: ['var(--font-cuerpo)', 'system-ui', 'sans-serif'],
      },
      fontSize: {
        base: ['1.0625rem', { lineHeight: '1.5' }], // 17px
        lg: ['1.1875rem', { lineHeight: '1.45' }],
        xl: ['1.375rem', { lineHeight: '1.35' }],
        '2xl': ['1.75rem', { lineHeight: '1.2' }],
        '3xl': ['2.25rem', { lineHeight: '1.1' }],
      },
      minHeight: { control: '48px', 'control-lg': '56px', 'control-xl': '64px' },
      boxShadow: {
        tarjeta: '0 1px 2px rgba(31,27,24,.06), 0 1px 1px rgba(31,27,24,.04)',
        elevada: '0 12px 32px rgba(31,27,24,.18), 0 2px 6px rgba(31,27,24,.08)',
      },
      keyframes: {
        subir: { from: { transform: 'translateY(24px)', opacity: '0' }, to: { transform: 'none', opacity: '1' } },
        aparecer: { from: { opacity: '0' }, to: { opacity: '1' } },
        girar: { to: { transform: 'rotate(360deg)' } },
      },
      animation: {
        subir: 'subir .18s ease-out',
        aparecer: 'aparecer .15s ease-out',
        girar: 'girar .8s linear infinite',
      },
    },
  },
  plugins: [],
};
export default config;

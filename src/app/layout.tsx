import type { Metadata, Viewport } from 'next';
import { Barlow, Barlow_Condensed } from 'next/font/google';
import type { ReactNode } from 'react';
import { Proveedores } from './proveedores';
import './globals.css';

const display = Barlow_Condensed({
  subsets: ['latin'], weight: ['700', '800'], style: ['normal', 'italic'], variable: '--font-display', display: 'swap',
});
const cuerpo = Barlow({
  subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--font-cuerpo', display: 'swap',
});

export const metadata: Metadata = {
  title: { default: 'Facturador SRI · Punto de venta', template: '%s · Facturador SRI' },
  description: 'Punto de venta, inventario y facturación para pequeños negocios en Ecuador.',
  applicationName: 'Facturador SRI',
  icons: { icon: '/favicon.svg', apple: '/icons/apple-touch-icon.png' },
  appleWebApp: { capable: true, title: 'Facturador SRI', statusBarStyle: 'default' },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#C8102E',
};

export default function LayoutRaiz({ children }: { children: ReactNode }) {
  return (
    <html lang="es-EC" className={`${display.variable} ${cuerpo.variable}`}>
      <body>
        <Proveedores>{children}</Proveedores>
      </body>
    </html>
  );
}

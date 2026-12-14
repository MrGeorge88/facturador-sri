'use client';
import type { ReactNode } from 'react';
import { ToastProvider } from '../components/ui';
import { SesionProvider } from '../lib/sesion';

export function Proveedores({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <SesionProvider>{children}</SesionProvider>
    </ToastProvider>
  );
}

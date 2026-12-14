'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Boton, Campo, Modal, useToast } from '@/components/ui';
import { SelectorCliente } from '@/components/clientes/SelectorCliente';
import type { ClienteBasico } from '@/components/clientes/FormularioCliente';
import { cuentaAbrir, mensajeDe } from '@/lib/datos';
import type { FilaCuenta } from './consultas';

/** Abrir una cuenta: el cliente es obligatorio. Si ya tiene una abierta, lleva a esa. */
export function AbrirCuenta({ abierto, onCerrar, abiertas }: { abierto: boolean; onCerrar: () => void; abiertas: FilaCuenta[] }) {
  const router = useRouter();
  const toast = useToast();
  const [cliente, setCliente] = useState<ClienteBasico | null>(null);
  const [nota, setNota] = useState('');
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (abierto) { setCliente(null); setNota(''); setError(null); } }, [abierto]);
  const existente = cliente ? abiertas.find((c) => c.cliente_id === cliente.id) : undefined;

  const confirmar = async () => {
    if (!cliente) return;
    if (existente) { toast.info('Este cliente ya tenía una cuenta abierta. Aquí está.'); router.push(`/cuentas/${existente.id}`); return; }
    setTrabajando(true);
    setError(null);
    try {
      const r = await cuentaAbrir(cliente.id, nota.trim() || null);
      toast.ok(`Cuenta abierta para ${cliente.nombre}`);
      router.push(`/cuentas/${r.cuenta_id}`);
    } catch (e) {
      const msg = mensajeDe(e);
      const m = /cuenta abierta \(N\.º (\d+)\)/.exec(msg);
      if (m) { toast.info('Este cliente ya tenía una cuenta abierta. Aquí está.'); router.push(`/cuentas/${m[1]}`); return; }
      setError(msg);
    } finally {
      setTrabajando(false);
    }
  };

  return (
    <Modal
      abierto={abierto} onCerrar={onCerrar} titulo="Abrir cuenta" ancho="lg"
      pie={cliente ? (
        <>
          <Boton variante="secundario" onClick={onCerrar}>Cancelar</Boton>
          <Boton tamano="lg" cargando={trabajando} onClick={confirmar} data-testid="confirmar-abrir">{existente ? 'Ir a su cuenta' : 'Abrir cuenta'}</Boton>
        </>
      ) : undefined}
    >
      {!cliente ? (
        <div className="space-y-3">
          <p className="text-base text-suave">¿Para quién es la cuenta? Todo cliente con cuenta debe estar identificado (no se usa consumidor final).</p>
          <SelectorCliente onElegir={setCliente} />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border-2 border-borde p-4">
            <p className="text-xl font-semibold">{cliente.nombre}</p>
            <p className="text-base text-suave">{cliente.identificacion}{cliente.telefono ? ` · ${cliente.telefono}` : ''}</p>
            <Boton variante="fantasma" onClick={() => setCliente(null)} className="-ml-4 mt-1">Cambiar cliente</Boton>
          </div>
          {existente ? (
            <p role="status" className="rounded-lg bg-aviso-claro px-4 py-3 text-base font-medium text-aviso-oscuro">
              Este cliente ya tiene la cuenta N.º {existente.id} abierta. Solo se permite una por cliente: se abrirá esa.
            </p>
          ) : (
            <Campo label="Nota (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} ayuda="Por ejemplo: taller de la esquina, placa del carro." autoComplete="off" data-testid="nota-cuenta" />
          )}
          {error ? <p role="alert" className="rounded-lg bg-peligro-claro px-4 py-3 text-base font-medium text-peligro-oscuro">{error}</p> : null}
        </div>
      )}
    </Modal>
  );
}

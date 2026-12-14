'use client';
// Campo inteligente de cliente: escriba nombre, cédula o RUC (búsqueda local, sin red) y elija con
// ↑ ↓ Enter o con el dedo. Si es nuevo, se crea ahí mismo.
import { useMemo, useState } from 'react';
import { Boton, Buscador, useNavegacionLista } from '@/components/ui';
import { useClientes } from '@/lib/datos';
import { limpiarIdentificacion } from '@/lib/formato';
import { FormularioCliente, type ClienteBasico } from './FormularioCliente';

export function SelectorCliente({ onElegir, autoEnfocar = true }: { onElegir: (c: ClienteBasico) => void; autoEnfocar?: boolean }) {
  const { buscar, version } = useClientes();
  const [q, setQ] = useState('');
  const [creando, setCreando] = useState(false);
  const res = useMemo(() => (q.trim() ? buscar(q, 8).filter((c) => c.activo !== false) : []), [q, buscar, version]);
  const elegir = (i: number) => {
    const c = res[i];
    if (c) onElegir({ id: c.id, identificacion: c.identificacion, nombre: c.nombre, telefono: c.telefono });
  };
  const lista = useNavegacionLista(res.length, elegir, q);

  if (creando) {
    const soloDigitos = /^[\d\s-]+$/.test(q.trim());
    return (
      <div className="rounded-xl border-2 border-borde p-4">
        <p className="mb-3 font-display text-xl font-bold uppercase tracking-wide">Cliente nuevo</p>
        <FormularioCliente
          identInicial={soloDigitos ? limpiarIdentificacion(q) : ''}
          nombreInicial={soloDigitos ? '' : q.trim()}
          textoGuardar="Crear y elegir"
          onGuardado={onElegir}
          onCancelar={() => setCreando(false)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <Buscador valor={q} onCambio={setQ} placeholder="Nombre, cédula o RUC del cliente" autoEnfocar={autoEnfocar} aria-label="Buscar cliente" data-testid="sel-cliente" {...lista.props} />
      {q.trim() && res.length === 0 ? <p className="text-base text-suave">No hay clientes con “{q.trim()}”.</p> : null}
      {res.length > 0 ? (
        <ul role="listbox" aria-label="Clientes encontrados" className="overflow-hidden rounded-xl border-2 border-borde">
          {res.map((c, i) => (
            <li key={c.id} role="option" aria-selected={i === lista.indice}>
              <button
                type="button" onClick={() => elegir(i)}
                className={`flex min-h-[56px] w-full flex-col items-start justify-center border-b border-borde px-4 py-2 text-left last:border-b-0 hover:bg-fondo-suave ${i === lista.indice ? 'bg-marca-claro' : ''}`}
              >
                <span className="text-lg font-semibold">{c.nombre}</span>
                <span className="text-base text-suave">{c.identificacion}{c.telefono ? ` · ${c.telefono}` : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Boton variante="secundario" icono="agregar" onClick={() => setCreando(true)} data-testid="cliente-nuevo-inline">
        {q.trim() ? 'No está: crear cliente nuevo' : 'Crear cliente nuevo'}
      </Boton>
    </div>
  );
}

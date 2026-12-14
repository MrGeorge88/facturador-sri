'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Boton, Chips, Dinero, EncabezadoPagina, Pildora, Tabla, Vacio, useToast, type Columna } from '@/components/ui';
import { mensajeDe } from '@/lib/datos';
import { dinero, fechaCorta } from '@/lib/formato';
import { AbrirCuenta } from './AbrirCuenta';
import { cargarAbiertas, cargarCerradas, type FilaCuenta, type PaginaCerradas } from './consultas';
import { estadoAntiguedad, textoDias } from './util';

const TAM = 20;

const Cliente = (c: FilaCuenta) => (
  <span className="block">
    <span className="block text-lg font-semibold leading-tight">{c.cliente_nombre}</span>
    <span className="block text-base font-normal text-suave">{c.cliente_identificacion}</span>
  </span>
);

export function ListaCuentas() {
  const router = useRouter();
  const toast = useToast();
  const [vista, setVista] = useState<'abiertas' | 'cerradas'>('abiertas');
  const [abiertas, setAbiertas] = useState<FilaCuenta[] | null>(null);
  const [cerradas, setCerradas] = useState<PaginaCerradas | null>(null);
  const [pagina, setPagina] = useState(0);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [abriendo, setAbriendo] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true);
    setError(null);
    try {
      if (vista === 'abiertas') setAbiertas(await cargarAbiertas());
      else setCerradas(await cargarCerradas(pagina, TAM));
    } catch (e) {
      setError(mensajeDe(e));
      toast.error(e);
    } finally {
      setCargando(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vista, pagina]);
  useEffect(() => { void cargar(); }, [cargar]);

  // La lista de abiertas también hace falta al abrir una cuenta (para ir a la existente).
  useEffect(() => { if (abriendo && !abiertas) void cargarAbiertas().then(setAbiertas).catch(() => undefined); }, [abriendo, abiertas]);

  const ir = (f: FilaCuenta) => router.push(`/cuentas/${f.id}`);
  const totalDebido = (abiertas ?? []).reduce((s, c) => s + c.saldo, 0);

  const colsAbiertas: Columna<FilaCuenta>[] = [
    { clave: 'cliente', titulo: 'Cliente', principal: true, render: Cliente },
    { clave: 'n_items', titulo: 'Artículos', numerica: true, ocultarMovil: true },
    { clave: 'total', titulo: 'Total con IVA', numerica: true, render: (c) => dinero(c.total) },
    { clave: 'abonado', titulo: 'Abonado', numerica: true, render: (c) => dinero(c.abonado) },
    { clave: 'saldo', titulo: 'Saldo', numerica: true, render: (c) => <span className="text-2xl font-extrabold tabular-nums text-tinta">{dinero(c.saldo)}</span> },
    { clave: 'dias', titulo: 'Abierta hace', alinear: 'der', render: (c) => <Pildora estado={estadoAntiguedad(c.dias_abierta)}>{textoDias(c.dias_abierta)}</Pildora> },
  ];
  const colsCerradas: Columna<PaginaCerradas['filas'][number]>[] = [
    { clave: 'cliente', titulo: 'Cliente', principal: true, render: Cliente },
    { clave: 'factura', titulo: 'Factura', render: (c) => c.numero_factura ?? '—' },
    { clave: 'cerrada', titulo: 'Cerrada', render: (c) => fechaCorta(c.cerrada_en) },
    { clave: 'total', titulo: 'Total con IVA', numerica: true, render: (c) => dinero(c.total) },
  ];

  const paginas = cerradas ? Math.max(1, Math.ceil(cerradas.total / TAM)) : 1;

  return (
    <>
      <EncabezadoPagina
        titulo="Cuentas abiertas"
        subtitulo="Los talleres llevan sus repuestos ahora y pagan después. Una cuenta por taller."
        acciones={<Boton tamano="lg" icono="agregar" onClick={() => setAbriendo(true)} data-testid="abrir-cuenta">Abrir cuenta</Boton>}
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Chips
          etiqueta="Estado de las cuentas" valor={vista}
          onCambio={(v) => { setVista(v); setPagina(0); }}
          opciones={[{ valor: 'abiertas', etiqueta: 'Abiertas' }, { valor: 'cerradas', etiqueta: 'Cerradas' }]}
        />
        {vista === 'abiertas' && abiertas ? (
          <p className="text-lg" data-testid="totales-abiertas">
            <span className="font-semibold">{abiertas.length}</span> {abiertas.length === 1 ? 'cuenta' : 'cuentas'} · deben <Dinero valor={totalDebido} grande />
          </p>
        ) : null}
      </div>

      {error ? <p role="alert" className="mb-4 rounded-lg bg-peligro-claro px-4 py-3 text-base font-medium text-peligro-oscuro">{error}</p> : null}

      {vista === 'abiertas' ? (
        <Tabla
          columnas={colsAbiertas} filas={abiertas ?? []} idFila={(c) => c.id} onFila={ir} cargando={cargando && !abiertas}
          filaResaltada={(c) => c.dias_abierta > 30}
          vacio={<Vacio icono="cuentas" titulo="No hay cuentas abiertas" texto="Abra una cuenta cuando un taller se lleve repuestos para pagar después." />}
        />
      ) : (
        <>
          <Tabla
            columnas={colsCerradas} filas={cerradas?.filas ?? []} idFila={(c) => c.id} onFila={ir} cargando={cargando && !cerradas}
            vacio={<Vacio icono="cuentas" titulo="Todavía no hay cuentas cerradas" />}
          />
          {cerradas && cerradas.total > TAM ? (
            <div className="mt-4 flex items-center justify-between gap-3">
              <Boton variante="secundario" disabled={pagina === 0 || cargando} onClick={() => setPagina((p) => p - 1)}>Anteriores</Boton>
              <span className="text-base text-suave">Página {pagina + 1} de {paginas}</span>
              <Boton variante="secundario" disabled={pagina + 1 >= paginas || cargando} onClick={() => setPagina((p) => p + 1)}>Siguientes</Boton>
            </div>
          ) : null}
        </>
      )}

      <AbrirCuenta abierto={abriendo} onCerrar={() => setAbriendo(false)} abiertas={abiertas ?? []} />
    </>
  );
}

'use client';
// Catálogo visual del kit de interfaz (sin sesión ni datos). Sirve para revisar el aspecto de cada
// componente en escritorio y teléfono. No está en el menú: abra /kit.
import { useMemo, useState, type ReactNode } from 'react';
import {
  Boton, Buscador, Campo, CampoNumero, Cargando, Casilla, Chips, Confirmacion, Dinero, EncabezadoPagina, Logo,
  Modal, Pildora, Selector, Tabla, Tarjeta, Vacio, useNavegacionLista, useToast, type Columna,
} from '../../components/ui';
import { dinero } from '../../lib/formato';
import { pvp, redondearPvp } from '../../lib/datos/precio';

interface Fila { id: number; codigo: string; nombre: string; stock: number; precio: number; estado: 'ok' | 'aviso' | 'peligro' }
const FILAS: Fila[] = [
  { id: 1, codigo: 'AB-1001', nombre: 'Pastilla de freno delantera Kia Pregio', stock: 12, precio: 18.5, estado: 'ok' },
  { id: 2, codigo: 'CD-2040', nombre: 'Filtro de aceite universal', stock: 2, precio: 6.25, estado: 'aviso' },
  { id: 3, codigo: 'EF-3377', nombre: 'Amortiguador trasero Chevrolet LUV', stock: 0, precio: 54, estado: 'peligro' },
];

function Seccion({ titulo, children }: { titulo: string; children: ReactNode }) {
  return <Tarjeta titulo={titulo}><div className="flex flex-col gap-4">{children}</div></Tarjeta>;
}

export default function Kit() {
  const toast = useToast();
  const [modal, setModal] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const [num, setNum] = useState<number | null>(12.5);
  const [cant, setCant] = useState<number | null>(2);
  const [metodo, setMetodo] = useState<string>('efectivo');
  const [margen, setMargen] = useState<number | null>(35);
  const [marcada, setMarcada] = useState(true);
  const [q, setQ] = useState('pas');
  const res = useMemo(() => FILAS.filter((f) => f.nombre.toLowerCase().includes(q.toLowerCase()) || f.codigo.toLowerCase().includes(q.toLowerCase())), [q]);
  const lista = useNavegacionLista(res.length, (i) => toast.ok(`Eligió ${res[i].codigo}`), q);
  const columnas: Columna<Fila>[] = [
    { clave: 'codigo', titulo: 'Código', principal: true },
    { clave: 'nombre', titulo: 'Nombre' },
    { clave: 'stock', titulo: 'Stock', numerica: true },
    { clave: 'precio', titulo: 'PVP', numerica: true, render: (f) => <Dinero valor={pvp(f.precio, 15)} /> },
    { clave: 'estado', titulo: 'Estado', render: (f) => <Pildora estado={f.estado}>{f.estado === 'ok' ? 'Disponible' : f.estado === 'aviso' ? 'Poco stock' : 'Agotado'}</Pildora> },
  ];

  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-6">
      <Logo />
      <EncabezadoPagina titulo="Kit de interfaz" subtitulo="Todos los componentes en un solo lugar" acciones={<Boton icono="agregar">Nuevo</Boton>} />

      <Seccion titulo="Botones">
        <div className="flex flex-wrap gap-3">
          <Boton>Facturar</Boton><Boton variante="secundario">Buscar</Boton><Boton variante="peligro">Anular venta</Boton>
          <Boton variante="fantasma">Cancelar</Boton><Boton cargando>Guardando</Boton><Boton disabled>Deshabilitado</Boton>
        </div>
        <div className="flex flex-wrap items-center gap-3"><Boton tamano="lg" icono="vender">Cobrar</Boton><Boton tamano="xl" icono="check">Facturar $35.00</Boton></div>
      </Seccion>

      <Seccion titulo="Campos">
        <div className="grid gap-4 sm:grid-cols-2">
          <Campo label="Nombre" placeholder="Nombre del cliente" requerido ayuda="Como aparece en la factura" />
          <Campo label="Correo" type="email" defaultValue="mal@" error="Escriba un correo válido." />
          <CampoNumero label="Precio sin IVA" valor={num} onCambio={setNum} ayuda={`PVP ${dinero(redondearPvp(pvp(num ?? 0, 15)))}`} />
          <CampoNumero label="Cantidad" prefijo="" decimales={2} fijo={false} valor={cant} onCambio={setCant} sufijo="und" />
          <Selector label="Método de pago" opciones={[{ valor: 'efectivo', etiqueta: 'Efectivo' }, { valor: 'tarjeta', etiqueta: 'Tarjeta' }]} valor={metodo} onCambio={setMetodo} />
          <Campo label="Observación" lineas={3} claseContenedor="sm:col-span-2" />
        </div>
        <Casilla marcada={marcada} onCambio={setMarcada} etiqueta="Devuelve stock" descripcion="Suma de nuevo al inventario" />
        <Chips etiqueta="Margen" opciones={[{ valor: 30, etiqueta: '30%' }, { valor: 35, etiqueta: '35%' }, { valor: 40, etiqueta: '40%' }]} valor={margen} onCambio={setMargen} />
      </Seccion>

      <Seccion titulo="Buscador">
        <Buscador valor={q} onCambio={setQ} placeholder="Código o nombre" {...lista.props} />
        <ul className="flex flex-col gap-1">
          {res.map((f, i) => (
            <li key={f.id} className={`rounded-lg px-4 py-3 text-lg ${i === lista.indice ? 'bg-marca-claro font-semibold' : ''}`}>{f.codigo} · {f.nombre}</li>
          ))}
        </ul>
      </Seccion>

      <Seccion titulo="Tabla (tarjetas en el teléfono)">
        <Tabla columnas={columnas} filas={FILAS} idFila={(f) => f.id} onFila={(f) => toast.info(`Abrir ${f.codigo}`)} filaResaltada={(f) => f.stock === 0} />
      </Seccion>

      <Seccion titulo="Estados">
        <div className="flex flex-wrap gap-2"><Pildora estado="ok">Autorizada</Pildora><Pildora estado="aviso">Pendiente</Pildora><Pildora estado="peligro">Rechazada</Pildora><Pildora>Anulada</Pildora></div>
        <p className="text-lg">Total: <Dinero valor={1234.5} grande /> · Saldo: <Dinero valor={-20} negativoEnVino /></p>
        <div className="grid gap-4 sm:grid-cols-2"><Tarjeta realce="aviso" titulo="Realce aviso">Contenido</Tarjeta><Tarjeta realce="peligro" titulo="Realce peligro">Contenido</Tarjeta></div>
        <Cargando texto="Buscando…" />
        <Vacio icono="cuentas" titulo="Sin cuentas abiertas" texto="Abra una desde Clientes." accion={<Boton variante="secundario">Ir a Clientes</Boton>} />
      </Seccion>

      <Seccion titulo="Ventanas y avisos">
        <div className="flex flex-wrap gap-3">
          <Boton variante="secundario" onClick={() => setModal(true)}>Abrir ventana</Boton>
          <Boton variante="secundario" onClick={() => setConfirmar(true)}>Pedir confirmación</Boton>
          <Boton variante="secundario" onClick={() => toast.ok('Venta 001-102-000000123 guardada')}>Aviso ok</Boton>
          <Boton variante="secundario" onClick={() => toast.error('Precio por debajo de lo permitido')}>Aviso error</Boton>
          <Boton variante="secundario" onClick={() => toast.aviso('Stock negativo en AB-1001')}>Aviso</Boton>
        </div>
        {confirmar ? <Confirmacion peligro verbo="Anular venta" titulo="¿Anular la venta 001-102-000000123?" mensaje="Se devolverá el stock. Esto no se puede deshacer." onConfirmar={() => { setConfirmar(false); toast.ok('Venta anulada'); }} onCancelar={() => setConfirmar(false)} /> : null}
      </Seccion>

      <Modal abierto={modal} onCerrar={() => setModal(false)} titulo="Cobrar"
        pie={<><Boton variante="secundario" onClick={() => setModal(false)}>Volver</Boton><Boton tamano="lg" onClick={() => setModal(false)}>Facturar</Boton></>}>
        <div className="flex flex-col gap-4">
          <Campo label="Cédula o RUC" />
          <CampoNumero label="Recibido" valor={num} onCambio={setNum} />
          <Chips etiqueta="Método" opciones={[{ valor: 'efectivo', etiqueta: 'Efectivo' }, { valor: 'tarjeta', etiqueta: 'Tarjeta' }]} valor={metodo} onCambio={setMetodo} />
        </div>
      </Modal>
    </main>
  );
}

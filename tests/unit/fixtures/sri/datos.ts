/**
 * Datos de prueba compartidos por los tests de src/lib/sri.
 * Emisor, comprador y productos son inventados: ninguno corresponde a una
 * persona o empresa real.
 */
import type { DatosFactura, DatosNotaCredito } from '../../../../src/lib/sri';

export const EMISOR = {
  ruc: '1711111110001',
  razonSocial: 'PEREZ LOPEZ MARIA',
  nombreComercial: 'FERRETERIA EJEMPLO',
  dirMatriz: 'Av. Ejemplo N00-00, Quito',
  obligadoContabilidad: false,
  leyendaRimpe: 'RIMPE',
};

/** Factura con líneas 15 % y 0 %, descuentos y caracteres a escapar. */
export function facturaMixta(): DatosFactura {
  return {
    ambiente: 1,
    emisor: { ...EMISOR },
    establecimiento: '001',
    puntoEmision: '102',
    secuencial: 123,
    fechaEmision: '2026-11-14',
    comprador: {
      tipoIdentificacion: '05',
      identificacion: '1712345675',
      razonSocial: 'PEÑA & HIJOS <TALLER> "EL ÑAÑO"',
      direccion: 'Av. 10 de Agosto N25-12',
      email: 'taller@ejemplo.ec',
      telefono: '0991234567',
    },
    items: [
      // 2 × 12.3456 = 24.6912 → 24.69 − 1.00 = 23.69 ; IVA 3.5535 → 3.55
      { codigo: 'FIL-001', codigoAuxiliar: '11674=PROMESA', descripcion: 'Filtro de aceite Kia Pregio & Hyundai', cantidad: 2, precioUnitario: 12.3456, descuento: 1, ivaPct: 15 },
      // 1.5 × 3.1 = 4.65 ; IVA 0.6975 → 0.70
      { codigo: 'ACE-20W50', descripcion: 'Aceite 20W50 <granel>', cantidad: 1.5, precioUnitario: 3.1, ivaPct: 15 },
      // 0 %: 3 × 2.5 = 7.50 − 0.50 = 7.00
      { codigo: 'LIB-01', descripcion: 'Libro técnico de motores', cantidad: 3, precioUnitario: 2.5, descuento: 0.5, ivaPct: 0 },
    ],
    pagos: [
      { metodo: 'efectivo', total: 20 },
      { metodo: 'transferencia', total: 19.59 }, // base 15 % 28.34, IVA 4.25, base 0 % 7.00 → 39.59
    ],
    rucProveedorSistema: '1792222222001',
  };
}

export function consumidorFinal(): DatosFactura {
  return {
    ambiente: 1,
    emisor: { ...EMISOR, leyendaRimpe: null },
    establecimiento: '001',
    puntoEmision: '102',
    secuencial: 124,
    fechaEmision: '2026-11-14',
    comprador: { tipoIdentificacion: '07' },
    items: [{ codigo: 'BUJ-01', descripcion: 'Bujía NGK', cantidad: 4, precioUnitario: 2.25, ivaPct: 15 }],
    pagos: [{ metodo: 'efectivo', total: 20 }], // incluye vuelto
  };
}

export function notaCredito(): DatosNotaCredito {
  const f = facturaMixta();
  return {
    ambiente: 1,
    emisor: f.emisor,
    establecimiento: '001',
    puntoEmision: '102',
    secuencial: 7,
    fechaEmision: '2026-11-20',
    comprador: f.comprador,
    items: [f.items[1]],
    docModificado: { numero: '001-102-000000123', fechaEmision: '2026-11-14' },
    motivo: 'Devolución: aceite equivocado',
    rucProveedorSistema: f.rucProveedorSistema,
  };
}

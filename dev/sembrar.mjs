// Datos de prueba para la pila local. Va por los mismos caminos que producción:
// usuarios por la API admin de auth (service role), propietario por reclamar_propietario,
// demás perfiles como /api/usuarios (service role), y el resto por las RPC del propietario.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(
  fs.readFileSync(path.join(DIR, 'claves.env'), 'utf8').split('\n')
    .filter((l) => l && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const URL = env.NEXT_PUBLIC_SUPABASE_URL;
const opciones = { auth: { persistSession: false, autoRefreshToken: false } };
const servicio = createClient(URL, env.SUPABASE_SERVICE_ROLE_KEY, opciones);
const CLAVE = 'facturador1234';

const ok = ({ data, error }, que) => {
  if (error) throw new Error(`${que}: ${error.message}`);
  return data;
};

// ---------------------------------------------------------------- usuarios
const usuarios = [
  { email: 'propietario@facturador.test', nombre: 'Propietario de prueba', rol: 'propietario' },
  { email: 'cajero@facturador.test', nombre: 'Cajero de prueba', rol: 'cajero' },
  { email: 'contadora@facturador.test', nombre: 'Contadora de prueba', rol: 'contadora' },
];
const existentes = ok(await servicio.auth.admin.listUsers({ perPage: 1000 }), 'listar usuarios').users;
for (const u of usuarios) {
  const ya = existentes.find((x) => x.email === u.email);
  u.id = ya ? ya.id : ok(await servicio.auth.admin.createUser({
    email: u.email, password: CLAVE, email_confirm: true, user_metadata: { nombre: u.nombre },
  }), `crear ${u.email}`).user.id;
}

// Igual que instalar.sql en producción: el correo del propietario se fija al instalar (solo él reclama).
ok(await servicio.from('config').update({ propietario_email: usuarios[0].email }).eq('id', 1), 'correo del propietario');
const dueno = createClient(URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opciones);
ok(await dueno.auth.signInWithPassword({ email: usuarios[0].email, password: CLAVE }), 'login propietario');
ok(await dueno.rpc('reclamar_propietario', { p_nombre: usuarios[0].nombre }), 'reclamar_propietario');
for (const u of usuarios.slice(1)) {
  ok(await servicio.from('perfiles').upsert({ id: u.id, nombre: u.nombre, rol: u.rol, activo: true }), `perfil ${u.email}`);
}

// ---------------------------------------------------------------- config
ok(await dueno.rpc('config_guardar', { p: {
  razon_social: 'FERRETERIA EJEMPLO',
  nombre_comercial: 'Ferretería Ejemplo',
  ruc: '1711111110001',
  direccion: 'Av. Ejemplo N00-00, Quito',
  telefono: null, email: null,
  establecimiento: '001', punto_emision: '102',
  iva_pct: 15, margenes: [30, 35, 40], margen_defecto: 35,
  descuento_max_cajero: 5, permitir_stock_negativo: true,
  ambiente_sri: 1, obligado_contabilidad: false,
} }), 'config_guardar');

// ---------------------------------------------------------------- productos
// [codigo, nombre, alterno, aplicacion, categoria, unidad, precio, stock, costo, vendido_anio]
const P = [
  ['FA-1001', 'FILTRO DE ACEITE', '11674=PROMESA', 'KIA PREGIO - BUSETAS', 'FILTROS', 'UND', 4.35, 24, 2.80, 61],
  ['FA-1002', 'FILTRO DE ACEITE', 'W712/75=MANN', 'CHEVROLET AVEO 1.6', 'FILTROS', 'UND', 3.90, 30, 2.45, 88],
  ['FA-1003', 'FILTRO DE AIRE', 'CA-9358=FRAM', 'HYUNDAI ACCENT 2012-2017', 'FILTROS', 'UND', 9.50, 8, 6.10, 22],
  ['FA-1004', 'FILTRO DE COMBUSTIBLE', 'FC-208', 'MAZDA BT-50 DIESEL', 'FILTROS', 'UND', 12.80, 5, 8.20, 14],
  ['FR-2001', 'PASTILLAS DE FRENO DELANTERAS', 'D1185=BOSCH', 'CHEVROLET SAIL', 'FRENOS', 'JGO', 18.50, 12, 11.40, 35],
  ['FR-2002', 'PASTILLAS DE FRENO DELANTERAS', 'GDB3369', 'TOYOTA HILUX 2006-2015', 'FRENOS', 'JGO', 26.00, 6, 16.90, 18],
  ['FR-2003', 'ZAPATAS DE FRENO POSTERIORES', 'K2287', 'SUZUKI FORSA', 'FRENOS', 'JGO', 15.20, 0, 9.80, 9],
  ['FR-2004', 'LIQUIDO DE FRENOS DOT 4 500ML', null, 'UNIVERSAL', 'FRENOS', 'UND', 5.20, 40, 3.10, 74],
  ['FR-2005', 'DISCO DE FRENO DELANTERO', 'DF-4402', 'KIA RIO 2012-2017', 'FRENOS', 'UND', 32.00, 4, 21.50, 6],
  ['SU-3001', 'AMORTIGUADOR DELANTERO', '334474=KYB', 'CHEVROLET AVEO', 'SUSPENSION', 'UND', 45.00, 4, 30.00, 10],
  ['SU-3002', 'TERMINAL DE DIRECCION', 'ES3471', 'NISSAN SENTRA B13', 'SUSPENSION', 'UND', 11.60, 10, 7.20, 27],
  ['SU-3003', 'ROTULA INFERIOR', 'SB-7342', 'TOYOTA COROLLA 2009', 'SUSPENSION', 'UND', 14.30, 0, 9.00, 12],
  ['SU-3004', 'BUJE DE BARRA ESTABILIZADORA', null, 'HYUNDAI TUCSON', 'SUSPENSION', 'UND', 3.40, 20, 1.90, 40],
  ['MO-4001', 'BANDA DE DISTRIBUCION', '5552XS=GATES', 'CHEVROLET CORSA 1.4', 'MOTOR', 'UND', 22.50, 7, 14.60, 16],
  ['MO-4002', 'KIT DE DISTRIBUCION CON TENSOR', 'K015552XS', 'CHEVROLET AVEO 1.6', 'MOTOR', 'KIT', 68.00, 3, 46.00, 5],
  ['MO-4003', 'BOMBA DE AGUA', 'GWD-46A', 'DAEWOO / CHEVROLET 1.6', 'MOTOR', 'UND', 38.00, 2, 25.00, 4],
  ['MO-4004', 'EMPAQUE DE CABEZOTE', 'HS-1138', 'MAZDA 323 1.6', 'MOTOR', 'UND', 19.80, 0, 12.50, 3],
  ['MO-4005', 'TERMOSTATO 82 GRADOS', null, 'UNIVERSAL', 'MOTOR', 'UND', 7.90, 11, 4.70, 19],
  ['MO-4006', 'BANDA ACCESORIOS 6PK1035', '6PK1035', 'KIA SPORTAGE', 'MOTOR', 'UND', 13.50, 9, 8.40, 21],
  ['EL-5001', 'BUJIA IRIDIUM', 'IFR6T11=NGK', 'UNIVERSAL', 'ELECTRICO', 'UND', 8.60, 48, 5.30, 120],
  ['EL-5002', 'BUJIA COBRE BPR6ES', 'BPR6ES=NGK', 'UNIVERSAL', 'ELECTRICO', 'UND', 2.10, 100, 1.20, 210],
  ['EL-5003', 'FOCO H4 12V 60/55W', 'H4=PHILIPS', 'UNIVERSAL', 'ELECTRICO', 'UND', 3.80, 35, 2.20, 64],
  ['EL-5004', 'FOCO 1157 DOS CONTACTOS', '1157', 'UNIVERSAL', 'ELECTRICO', 'UND', 0.90, 80, 0.45, 150],
  ['EL-5005', 'RELAY 12V 4 PINES', null, 'UNIVERSAL', 'ELECTRICO', 'UND', 3.20, 15, 1.80, 33],
  ['EL-5006', 'CABLE AUTOMOTRIZ #14 ROJO', null, 'UNIVERSAL', 'ELECTRICO', 'CM', 0.0060, 15000, 0.0035, 4200],
  ['EL-5007', 'BATERIA 12V 55AH', 'NS60', 'UNIVERSAL', 'ELECTRICO', 'UND', 95.00, 2, 68.00, 7],
  ['EL-5008', 'FUSIBLE TIPO CUCHILLA 15A', null, 'UNIVERSAL', 'ELECTRICO', 'UND', 0.25, 0, 0.10, 90],
  ['LU-6001', 'ACEITE 20W50 GALON', 'HELIX HX3', 'UNIVERSAL', 'LUBRICANTES', 'GLN', 24.50, 18, 17.20, 95],
  ['LU-6002', 'ACEITE 10W30 SINTETICO CUARTO', null, 'UNIVERSAL', 'LUBRICANTES', 'UND', 7.80, 36, 5.10, 130],
  ['LU-6003', 'REFRIGERANTE VERDE GALON', null, 'UNIVERSAL', 'LUBRICANTES', 'GLN', 9.90, 12, 6.30, 41],
  ['LU-6004', 'GRASA MULTIPROPOSITO 1 LB', null, 'UNIVERSAL', 'LUBRICANTES', 'UND', 4.60, 10, 2.90, 15],
  ['LU-6005', 'ACEITE DE TRANSMISION 80W90 LITRO', null, 'UNIVERSAL', 'LUBRICANTES', 'UND', 6.40, 0, 4.00, 11],
  ['AC-7001', 'MANGUERA DE COMBUSTIBLE 5/16', null, 'UNIVERSAL', 'ACCESORIOS', 'CM', 0.0350, 2000, 0.0190, 680],
  ['AC-7002', 'ABRAZADERA METALICA 1/2', null, 'UNIVERSAL', 'ACCESORIOS', 'UND', 0.45, 120, 0.20, 300],
  ['AC-7003', 'PLUMAS LIMPIAPARABRISAS 18"', null, 'UNIVERSAL', 'ACCESORIOS', 'PAR', 8.90, 6, 5.20, 13],
  ['AC-7004', 'TAPA DE RADIADOR 0.9 BAR', null, 'UNIVERSAL', 'ACCESORIOS', 'UND', 4.20, 0, 2.40, 8],
  ['AC-7005', 'SILICON GRIS ALTA TEMPERATURA', 'ULTRA GREY', 'UNIVERSAL', 'ACCESORIOS', 'UND', 6.75, 14, 4.10, 37],
  ['TR-8001', 'KIT DE EMBRAGUE', 'K-0712', 'SUZUKI GRAND VITARA 2.0', 'TRANSMISION', 'KIT', 125.00, 1, 88.00, 2],
  ['TR-8002', 'CRUCETA DE CARDAN', 'GUT-21', 'TOYOTA HILUX', 'TRANSMISION', 'UND', 16.40, 3, 10.20, 5],
  ['TR-8003', 'GUARDAPOLVO DE PUNTA DE EJE', null, 'CHEVROLET SPARK', 'TRANSMISION', 'UND', 5.30, 9, 3.20, 17],
];
const imp = ok(await dueno.rpc('importacion_abrir', { p_tipo: 'productos', p_archivo: 'semilla-dev' }), 'importacion_abrir');
const filas = P.map(([codigo, nombre, alterno, aplicacion, categoria, unidad, precio, stock, costo, vendido], i) => ({
  codigo, nombre, alterno, aplicacion, categoria, unidad, precio, stock,
  costo_ultimo: costo, costo_promedio: Math.round(costo * (i % 3 === 0 ? 0.97 : 1) * 10000) / 10000,
  costo_confiable: codigo !== 'SU-3004',          // uno con costo estimado
  costo_fuente: codigo === 'SU-3004' ? 'estimado' : 'kohinor',
  vendido_anio: vendido, ultima_venta: vendido > 0 ? '2026-11-0' + (1 + (i % 9)) : null,
}));
const rp = ok(await dueno.rpc('importar_productos', { p_importacion_id: imp.importacion_id, p: filas }), 'importar_productos');

// Precios con IVA 0 (ejemplo) y una oferta de liquidación
const ids = Object.fromEntries(ok(await dueno.from('productos').select('id, codigo'), 'leer productos').map((x) => [x.codigo, x.id]));
ok(await dueno.rpc('producto_guardar', { p: { id: ids['LU-6004'], iva_pct: 0 } }), 'iva 0');
ok(await dueno.rpc('oferta_fijar', { p: [{ producto_id: ids['SU-3001'], precio_oferta: 39.0 }] }), 'oferta');

// ---------------------------------------------------------------- proveedores
const rv = ok(await dueno.rpc('importar_proveedores', { p_importacion_id: imp.importacion_id, p: [
  { ruc: '1793333338001', nombre: 'IMPORTADORA DE REPUESTOS ANDINA S.A.', telefono: '022555100' },
  { ruc: '1791234567001', nombre: 'DISTRIBUIDORA FRENOS DEL NORTE CIA. LTDA.', telefono: '022444200' },
  { ruc: '0991234560001', nombre: 'LUBRICANTES DEL PACIFICO S.A.', email: 'ventas@lubripac.test' },
] }), 'importar_proveedores');
ok(await dueno.rpc('importacion_cerrar', { p_importacion_id: imp.importacion_id, p_resumen: { productos: rp, proveedores: rv } }), 'cerrar');

// ---------------------------------------------------------------- clientes (cliente_guardar)
const cedula = (base9) => {
  const s = [...base9].reduce((a, ch, i) => { let d = Number(ch) * (i % 2 === 0 ? 2 : 1); if (d > 9) d -= 9; return a + d; }, 0);
  return base9 + ((10 - (s % 10)) % 10);
};
const C = [
  ['171234567', 'MARIA FERNANDA LOPEZ TORRES', '0991234567'],
  ['172345678', 'LUIS ALBERTO CHILUISA PILATAXI', '0987654321'],
  ['170987654', 'CARLOS ANDRES MOREJON VACA', '0998877665'],
  ['171122334', 'ROSA ELENA GUAMAN QUISHPE', null],
  ['050123456', 'JOSE MIGUEL TOAPANTA CAIZA', '0984455667'],
  ['100234567', 'ANA LUCIA RUALES BENALCAZAR', '0961122334'],
  ['180345678', 'DIEGO FERNANDO ALTAMIRANO PAREDES', null],
  ['060456789', 'PATRICIA ISABEL YEPEZ CEVALLOS', '0973344556'],
  ['171555666', 'JORGE ENRIQUE CALDERON MENA', '0995566778'],
  ['172777888', 'SILVIA MARCELA ANDRADE ROSERO', null],
];
let nClientes = 0;
for (const [b, nombre, telefono] of C) {
  ok(await dueno.rpc('cliente_guardar', { p: { identificacion: cedula(b), nombre, telefono, direccion: 'Quito' } }), `cliente ${nombre}`);
  nClientes++;
}
// Talleres con RUC de persona natural (cédula + 001) y sociedades (tercer dígito 9)
const T = [
  [cedula('171888999') + '001', 'TALLER MECANICO EL CHINO', '022601234'],
  [cedula('170111222') + '001', 'MECANICA AUTOMOTRIZ HERMANOS PILCO', '022612345'],
  ['1792345678001', 'SERVICIO AUTOMOTRIZ LA MARISCAL CIA. LTDA.', '022623456'],
  ['1793456789001', 'FRENOS EJEMPLO S.A.', '022634567'],
];
for (const [identificacion, nombre, telefono] of T) {
  ok(await dueno.rpc('cliente_guardar', { p: { identificacion, nombre, telefono, direccion: 'Quito', email: null } }), `cliente ${nombre}`);
  nClientes++;
}
ok(await dueno.rpc('cliente_guardar', { p: { identificacion: 'AB123456', tipo_id: 'pasaporte', nombre: 'JOHN SMITH', telefono: null } }), 'pasaporte');
nClientes++;

console.log(`[sembrar] usuarios: ${usuarios.length}, productos: ${JSON.stringify(rp)}, proveedores: ${JSON.stringify(rv)}, clientes: ${nClientes}`);

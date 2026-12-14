/**
 * Clave de acceso: generación, validación módulo 11 y desarme.
 *   node --import tsx --test tests/unit/sriClave.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  digitoVerificadorModulo11,
  formatearClave,
  generarClaveAcceso,
  partesClave,
  validarClaveAcceso,
} from '../../src/lib/sri/claveAcceso';
import { fechaEcuador } from '../../src/lib/sri/comun';

// Clave de ejemplo con la forma de una factura real de un proveedor grande
// (serie 237-105, ambiente de producción). RUC y números inventados; el dígito
// verificador es el correcto (módulo 11).
const CLAVE_EJEMPLO = '2508202601179333333800122371050000379350180003117';

test('la clave de ejemplo valida y se desarma en sus campos', () => {
  assert.equal(validarClaveAcceso(CLAVE_EJEMPLO), true);
  const p = partesClave(CLAVE_EJEMPLO)!;
  assert.equal(p.fechaEmision, '2026-08-25');
  assert.equal(p.tipoComprobante, '01');
  assert.equal(p.ruc, '1793333338001');
  assert.equal(p.ambiente, '2');
  assert.equal(p.establecimiento, '237');
  assert.equal(p.puntoEmision, '105');
  assert.equal(p.secuencial, '000037935');
  assert.equal(p.numero, '237-105-000037935');
  assert.equal(p.codigoNumerico, '01800031');
  assert.equal(p.tipoEmision, '1');
  assert.equal(p.digitoVerificador, '7');
  assert.equal(p.valida, true);
});

test('regenerar la clave de ejemplo desde sus partes da exactamente la misma', () => {
  const c = generarClaveAcceso({
    fecha: '2026-08-25',
    tipoComprobante: '01',
    ruc: '1793333338001',
    ambiente: 2,
    establecimiento: '237',
    puntoEmision: '105',
    secuencial: 37935,
    codigoNumerico: '01800031',
  });
  assert.equal(c, CLAVE_EJEMPLO);
});

test('módulo 11: casos borde 11→0 y 10→1, calculados a mano', () => {
  // "1": suma 1·2 = 2 → 11-2 = 9
  assert.equal(digitoVerificadorModulo11('1'), 9);
  // "6": 6·2 = 12 → resto 1 → 10 → 1
  assert.equal(digitoVerificadorModulo11('6'), 1);
  // "0": suma 0 → resto 0 → 11 → 0
  assert.equal(digitoVerificadorModulo11('0'), 0);
  // pesos cíclicos: "1000000" → el 1 cae en el 7º peso desde la derecha = 2 → 9
  assert.equal(digitoVerificadorModulo11('1000000'), 9);
  // "100000": el 1 con peso 7 → 7 → 4
  assert.equal(digitoVerificadorModulo11('100000'), 4);
  assert.equal(digitoVerificadorModulo11('12a'), -1);
});

test('ida y vuelta: generar → validar → partes devuelve los mismos datos (200 casos)', () => {
  let semilla = 42;
  const rnd = (n: number) => ((semilla = (semilla * 1103515245 + 12345) % 2 ** 31), semilla % n);
  for (let k = 0; k < 200; k++) {
    const fecha = `20${String(20 + rnd(10))}-${String(1 + rnd(12)).padStart(2, '0')}-${String(1 + rnd(28)).padStart(2, '0')}`;
    const tipo = ['01', '04', '05', '07'][rnd(4)];
    const ruc = `${String(rnd(1e9)).padStart(9, '0')}${rnd(10)}001`;
    const amb = (1 + rnd(2)) as 1 | 2;
    const estab = String(1 + rnd(999)).padStart(3, '0');
    const pto = String(1 + rnd(999)).padStart(3, '0');
    const sec = 1 + rnd(999_999_999);
    const clave = generarClaveAcceso({ fecha, tipoComprobante: tipo, ruc, ambiente: amb, establecimiento: estab, puntoEmision: pto, secuencial: sec });
    assert.match(clave, /^\d{49}$/);
    assert.ok(validarClaveAcceso(clave), clave);
    const p = partesClave(clave)!;
    assert.equal(p.fechaEmision, fecha);
    assert.equal(p.tipoComprobante, tipo);
    assert.equal(p.ruc, ruc);
    assert.equal(p.ambiente, String(amb));
    assert.equal(p.numero, `${estab}-${pto}-${String(sec).padStart(9, '0')}`);
    // Cambiar el dígito verificador siempre invalida.
    const dv = +clave[48];
    assert.equal(validarClaveAcceso(clave.slice(0, 48) + String((dv + 1) % 10)), false);
  }
});

test('el código numérico por defecto es determinista (reintento = misma clave) y cambia con el secuencial', () => {
  const p = { fecha: '2026-11-14', tipoComprobante: '01', ruc: '1711111110001', ambiente: 1 as const, establecimiento: '001', puntoEmision: '102', secuencial: 123 };
  assert.equal(generarClaveAcceso(p), generarClaveAcceso({ ...p }));
  assert.notEqual(generarClaveAcceso(p).slice(39, 47), generarClaveAcceso({ ...p, secuencial: 124 }).slice(39, 47));
});

test('la fecha es la de Ecuador: 23:30 en Quito del 14 sigue siendo 14 aunque en UTC ya sea 15', () => {
  const instante = new Date('2026-11-15T04:30:00Z'); // 23:30 del 14 en Quito
  assert.deepEqual(fechaEcuador(instante), { dd: '14', mm: '11', aaaa: '2026' });
  const clave = generarClaveAcceso({ fecha: instante, tipoComprobante: '01', ruc: '1711111110001', ambiente: 1, establecimiento: '001', puntoEmision: '102', secuencial: 1 });
  assert.equal(clave.slice(0, 8), '14112026');
  // 00:30 del 15 en Quito = 05:30 UTC del 15
  assert.equal(fechaEcuador(new Date('2026-11-15T05:30:00Z')).dd, '15');
});

test('errores claros en español para datos inválidos', () => {
  const base = { fecha: '2026-11-14', tipoComprobante: '01', ruc: '1711111110001', ambiente: 1 as const, establecimiento: '001', puntoEmision: '102', secuencial: 1 };
  assert.throws(() => generarClaveAcceso({ ...base, ruc: '171111111' }), /RUC del emisor inválido/);
  assert.throws(() => generarClaveAcceso({ ...base, establecimiento: '1' }), /Establecimiento inválido/);
  assert.throws(() => generarClaveAcceso({ ...base, secuencial: 0 }), /Secuencial inválido/);
  assert.throws(() => generarClaveAcceso({ ...base, secuencial: 1_000_000_000 }), /Secuencial inválido/);
  assert.throws(() => generarClaveAcceso({ ...base, ambiente: 3 as any }), /Ambiente inválido/);
  assert.throws(() => generarClaveAcceso({ ...base, fecha: '2026-02-30' }), /Fecha inválida/);
  assert.throws(() => generarClaveAcceso({ ...base, codigoNumerico: '123' }), /Código numérico inválido/);
  assert.equal(partesClave('123'), null);
  assert.equal(validarClaveAcceso(CLAVE_EJEMPLO.slice(0, 48)), false);
});

test('formato en grupos para el RIDE', () => {
  assert.equal(formatearClave(CLAVE_EJEMPLO), '2508 2026 0117 9333 3338 0012 2371 0500 0037 9350 1800 0311 7');
});

// ---------------------------------------------------------------- navegador
test('sha256 puro coincide con node:crypto (la clave de acceso no cambia al quitar node:crypto)', async () => {
  const { createHash } = await import('node:crypto');
  const { sha256 } = await import('../../src/lib/sri/sha256');
  const casos = ['', 'a', 'abc', '1711111110001|01|001102|000000123|1', 'ñandú €', 'x'.repeat(55), 'y'.repeat(56), 'z'.repeat(64), 'w'.repeat(1000)];
  for (let i = 0; i < 200; i++) casos.push(Math.random().toString(36).repeat(1 + (i % 7)));
  for (const c of casos) {
    assert.equal(Buffer.from(sha256(c)).toString('hex'), createHash('sha256').update(c).digest('hex'), JSON.stringify(c));
  }
});

test('lectura de comprobantes y clave de acceso no importan nada exclusivo de Node (se usan en el navegador)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const dir = path.resolve(__dirname, '../../src/lib/sri');
  const visitados = new Set<string>();
  const prohibidos: string[] = [];
  const recorrer = (archivo: string) => {
    if (visitados.has(archivo)) return;
    visitados.add(archivo);
    const src = fs.readFileSync(archivo, 'utf8');
    for (const m of src.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]/gm)) {
      const dep = m[1];
      if (dep.startsWith('./')) recorrer(path.join(dir, dep.slice(2) + '.ts'));
      else if (dep.startsWith('node:') || dep === 'node-forge' || dep === 'crypto') prohibidos.push(`${path.basename(archivo)} → ${dep}`);
    }
  };
  recorrer(path.join(dir, 'recibidos.ts'));
  recorrer(path.join(dir, 'claveAcceso.ts'));
  assert.deepEqual(prohibidos, []);
  assert.ok(!visitados.has(path.join(dir, 'firma.ts')) && !visitados.has(path.join(dir, 'envio.ts')), 'sin firma ni envío');
});

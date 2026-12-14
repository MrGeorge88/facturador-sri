// CSV: nada que Excel ejecute como fórmula (revisión de seguridad H13).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textoSeguroCsv } from '../../src/lib/csv';
import { aCsv } from '../../src/components/reportes/csv';

test('neutraliza = + - @ tabulador y retorno al inicio, deja los números', () => {
  for (const s of ['=HYPERLINK("http://x")', '+1+1', '-2+3', '@SUM(A1)', '\t=1', '\r=1']) assert.ok(textoSeguroCsv(s).startsWith("'"), s);
  for (const s of ['-5.00', '12', '0.5', 'FILTRO', 'a=b']) assert.equal(textoSeguroCsv(s), s);
  assert.equal(aCsv(['x'], [['=1+1'], ['-3.50']]), "x\r\n'=1+1\r\n-3.50\r\n");
});

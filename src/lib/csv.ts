// Protección contra "inyección de fórmulas" al abrir un CSV en Excel/LibreOffice: un texto que
// empieza con = + - @ tabulador o retorno se ejecutaría como fórmula. Se antepone un apóstrofo.
// Un número escrito como texto ("-5.00") se deja tal cual para que siga siendo número.
const PELIGROSO = /^[=+\-@\t\r]/;
const NUMERO = /^-?\d+(\.\d+)?$/;

export function textoSeguroCsv(s: string): string {
  return PELIGROSO.test(s) && !NUMERO.test(s) ? `'${s}` : s;
}

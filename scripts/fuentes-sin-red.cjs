// Solo para compilar SIN internet (contenedores sin acceso a Google Fonts).
// next/font/google admite NEXT_FONT_GOOGLE_MOCKED_RESPONSES: un módulo que, dada la URL de CSS de
// Google Fonts, devuelve el CSS. Aquí se genera un @font-face por cada peso/estilo pedido, con
// archivos ficticios (en modo simulado Next no los descarga). El navegador no puede usar esos
// archivos y cae a la fuente de respaldo: sirve para probar, NO para publicar.
// La configuración de producción (src/app/layout.tsx) sigue usando Barlow y Barlow Condensed reales.
module.exports = new Proxy({}, {
  get(_destino, url) {
    if (typeof url !== 'string' || !url.startsWith('https://fonts.googleapis.com/')) return undefined;
    const u = new URL(url);
    const familia = (u.searchParams.get('family') || '').split(':')[0];
    const eje = (u.searchParams.get('family') || '').split(':')[1] || '';
    // Formatos: "ital,wght@0,700;1,700" o "wght@400;700"
    const [ejes, valores = ''] = eje.split('@');
    const nombres = ejes.split(',');
    let css = '';
    for (const v of valores.split(';').filter(Boolean)) {
      const partes = v.split(',');
      const ital = nombres[0] === 'ital' ? partes[0] === '1' : false;
      const peso = partes[nombres.indexOf('wght')] || '400';
      css += `/* latin */\n@font-face {\n  font-family: '${familia}';\n  font-style: ${ital ? 'italic' : 'normal'};\n  font-weight: ${peso};\n  font-display: swap;\n  src: url(https://fonts.gstatic.com/s/mock/${familia.replace(/ /g, '')}-${peso}${ital ? 'i' : ''}.woff2) format('woff2');\n  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;\n}\n`;
    }
    return css;
  },
});

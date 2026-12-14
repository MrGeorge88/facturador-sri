/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Las pantallas de cliente importan solo las partes de `@/lib/sri` que corren en el navegador
  // (`@/lib/sri/recibidos`, `@/lib/sri/claveAcceso`); firma y envío quedan en el servidor.
};
export default config;

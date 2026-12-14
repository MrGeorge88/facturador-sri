/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Las pantallas de cliente importan solo las partes de `@/lib/sri` que corren en el navegador
  // (`@/lib/sri/recibidos`, `@/lib/sri/claveAcceso`); firma y envío quedan en el servidor.
  experimental: {
    // /api/instalar lee supabase/instalar.sql en tiempo de ejecución: que viaje con la función
    // (Vercel solo copia los archivos que el rastreo encuentra). `pg` ya es externo por defecto en Next 14.
    outputFileTracingIncludes: {
      '/api/instalar': ['./supabase/instalar.sql'],
    },
  },
};
export default config;

// Elige el backend: Supabase si hay variables de entorno; si no, la demo local.
export async function iniciarBackend(onProgreso) {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const clave = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (url && clave && import.meta.env.VITE_POS_DEMO !== 'true') {
    const { crearBackendSupabase } = await import('./backends/supabase.js');
    return crearBackendSupabase(url, clave);
  }
  const { crearBackendDemo } = await import('./backends/demo.js');
  return crearBackendDemo(onProgreso);
}


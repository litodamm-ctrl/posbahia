import { createClient } from '@supabase/supabase-js';

export const DOMINIO_USUARIOS = 'pos.bahiapadel.local';

export function crearBackendSupabase(url, clave) {
  const sb = createClient(url, clave, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'bahia-pos-auth' },
  });
  const correo = (u) => (u.includes('@') ? u.trim().toLowerCase() : `${u.trim().toLowerCase()}@${DOMINIO_USUARIOS}`);
  return {
    modo: 'supabase',
    async sesionActual() {
      const { data } = await sb.auth.getSession();
      return data.session ? { email: data.session.user.email } : null;
    },
    async ingresar(usuario, clave) {
      const { error } = await sb.auth.signInWithPassword({ email: correo(usuario), password: clave });
      if (error) {
        if (/invalid/i.test(error.message)) throw new Error('Usuario o clave incorrectos.');
        throw new Error(error.message);
      }
    },
    async salir() { await sb.auth.signOut(); },
    async cambiarClave(nueva) {
      const { error } = await sb.auth.updateUser({ password: nueva });
      if (error) throw new Error(error.message);
      await this.rpc('bpos_clave_cambiada');
    },
    async rpc(nombre, args = {}) {
      const { data, error } = await sb.rpc(nombre, args);
      if (error) {
        if (error.code === 'PGRST202') throw new Error('Falta ejecutar supabase/schema.sql en tu proyecto de Supabase.');
        throw new Error(error.message || 'No pudimos conectar con el POS.');
      }
      return data;
    },
  };
}

import { createClient } from '@supabase/supabase-js';
import { esSinConexion, errorSinConexion } from '../lib/sinConexion.js';

// Si el internet está «conectado» pero no responde, a los 15 s se toma como sin conexión.
// Sin internet, Supabase reintenta renovar la sesión hasta por 30 s antes de cada llamada: no se espera tanto.
const conPlazo = (promesa, ms) => new Promise((ok, mal) => {
  const t = setTimeout(() => mal(errorSinConexion()), ms);
  promesa.then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); mal(e); });
});
const desconectado = () => typeof navigator !== 'undefined' && navigator.onLine === false;
const sesionGuardada = () => {
  try {
    const g = JSON.parse(localStorage.getItem('bahia-pos-auth') || 'null');
    return g?.refresh_token && g.user?.email ? { email: g.user.email, sinConexion: true } : null;
  } catch { return null; }
};

const fetchConPlazo = (input, init = {}) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  if (init.signal) {
    if (init.signal.aborted) ctrl.abort();
    else init.signal.addEventListener('abort', () => ctrl.abort(), { once: true });
  }
  return fetch(input, { ...init, signal: ctrl.signal }).finally(() => clearTimeout(t));
};

export const DOMINIO_USUARIOS = 'pos.bahiapadel.local';

export function crearBackendSupabase(url, clave) {
  const sb = createClient(url, clave, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'bahia-pos-auth' },
    global: { fetch: fetchConPlazo },
  });
  // Mientras se sabe que no hay red, cada llamada espera poco (5 s) antes de rendirse.
  let sinRed = false;
  // Llama una función de Netlify con la sesión del usuario.
  async function llamarFuncion(nombre, datos) {
    const { data } = await sb.auth.getSession();
    let r;
    try {
      r = await fetch(`/.netlify/functions/${nombre}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: `Bearer ${data.session?.access_token || ''}` },
        body: JSON.stringify(datos),
      });
    } catch { throw errorSinConexion(); }
    const j = await r.json().catch(() => ({}));
    if (r.status === 404 && !j.error) throw new Error(`La función ${nombre} no está publicada en Netlify.`);
    if (!r.ok) { const e = new Error(j.error || 'No se pudo completar.'); e.cuenta = j.cuenta; throw e; }
    return j;
  }
  const correo = (u) => (u.includes('@') ? u.trim().toLowerCase() : `${u.trim().toLowerCase()}@${DOMINIO_USUARIOS}`);
  return {
    modo: 'supabase',
    async sesionActual() {
      // Sin internet la sesión vencida no se puede renovar, pero sigue guardada: se entra igual
      // (modo sin conexión) y se renueva sola cuando vuelva el internet.
      if (desconectado()) { sinRed = true; return sesionGuardada(); }
      try {
        const { data, error } = await conPlazo(sb.auth.getSession(), 6000);
        if (data.session) return { email: data.session.user.email };
        if (!esSinConexion(error)) return null;
      } catch (e) {
        if (!esSinConexion(e)) throw e;
      }
      sinRed = true;
      return sesionGuardada();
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
    async gestionUsuarios(datos) { return llamarFuncion('usuarios', datos); },
    async facturacion(datos) { return llamarFuncion('facturacion', datos); },
    async leerFactura(datos) {
      const j = await llamarFuncion('leer-factura', datos);
      if (j.error) throw new Error(j.error);
      return j;
    },
    async rpc(nombre, args = {}) {
      if (desconectado()) { sinRed = true; throw errorSinConexion(); }
      let r;
      try {
        r = await conPlazo(sb.rpc(nombre, args), sinRed ? 5000 : 20000);
      } catch (e) {
        if (esSinConexion(e)) sinRed = true;
        throw e;
      }
      const { data, error } = r;
      if (error) {
        if (!error.code && esSinConexion(error)) { sinRed = true; throw errorSinConexion(); }
        if (error.code === 'PGRST202') throw new Error('Falta ejecutar supabase/schema.sql en tu proyecto de Supabase.');
        throw new Error(error.message || 'No pudimos conectar con el POS.');
      }
      sinRed = false;
      return data;
    },
  };
}

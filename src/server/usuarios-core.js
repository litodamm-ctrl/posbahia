// Lógica de la función de Netlify que crea usuarios del POS y restablece claves.
// Usa la clave secreta de Supabase (solo en el servidor) y exige que quien llama sea administrador del POS.
export const DOMINIO_USUARIOS = 'pos.bahiapadel.local';

export function claveTemporal() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return 'Bp-' + [...bytes].map((b) => abc[b % abc.length]).join('');
}

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});
const sinSesion = { persistSession: false, autoRefreshToken: false };

export function crearHandler({ env, createClient }) {
  return async (req) => {
    if (req.method !== 'POST') return json(405, { error: 'Método no permitido.' });
    const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL;
    const publica = env.SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY;
    const secreta = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !publica) return json(500, { error: 'Faltan VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY en Netlify.' });
    if (!secreta) {
      return json(501, { error: 'Para crear usuarios desde la app agrega SUPABASE_SECRET_KEY en Netlify (Supabase → API Keys → Secret key). Mientras tanto usa el SQL Editor.' });
    }
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!token) return json(401, { error: 'Vuelve a ingresar al POS.' });

    // Quien llama debe ser administrador activo del POS (se verifica con su propia sesión).
    const comoQuienLlama = createClient(url, publica, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: sinSesion });
    const { data: estado, error: errSesion } = await comoQuienLlama.rpc('bpos_estado');
    if (errSesion || estado?.yo?.rol !== 'admin') return json(403, { error: 'Solo un administrador puede gestionar usuarios.' });

    let body;
    try { body = await req.json(); } catch { return json(400, { error: 'Solicitud inválida.' }); }
    const usuario = String(body?.usuario || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{2,40}$/.test(usuario)) {
      return json(400, { error: 'Usuario inválido: usa de 2 a 40 letras minúsculas, números, punto o guion.' });
    }
    const admin = createClient(url, secreta, { auth: sinSesion });
    const clave = claveTemporal();

    if (body.accion === 'crear') {
      const rol = body.rol === 'admin' || body.rol === 'cajero' ? body.rol : null;
      if (!rol) return json(400, { error: 'Rol no válido.' });
      const { data, error } = await admin.auth.admin.createUser({
        email: `${usuario}@${DOMINIO_USUARIOS}`, password: clave, email_confirm: true, user_metadata: { bpos_usuario: usuario },
      });
      if (error) {
        return json(400, { error: /already|registered|exists/i.test(error.message) ? 'Ese usuario ya existe. Usa «Restablecer clave».' : error.message });
      }
      const { data: u, error: errReg } = await admin.rpc('bpos__registrar_usuario', {
        p_user: data.user.id, p_usuario: usuario, p_nombre: String(body.nombre || '').trim() || usuario, p_rol: rol,
      });
      if (errReg) {
        await admin.auth.admin.deleteUser(data.user.id);
        return json(400, { error: errReg.message });
      }
      return json(200, { usuario: u, clave_temporal: clave });
    }

    if (body.accion === 'clave') {
      if (!body.user_id) return json(400, { error: 'Falta el usuario.' });
      if (body.user_id === estado.yo.user_id) return json(400, { error: 'Tu propia clave se cambia con «Cambiar mi clave».' });
      const { error } = await admin.auth.admin.updateUserById(body.user_id, { password: clave });
      if (error) return json(400, { error: error.message });
      const { error: errReg } = await admin.rpc('bpos__registrar_usuario', { p_user: body.user_id, p_usuario: usuario, p_nombre: null, p_rol: null });
      if (errReg) return json(400, { error: errReg.message });
      return json(200, { clave_temporal: clave });
    }
    return json(400, { error: 'Acción no válida.' });
  };
}

// Lógica de la función de Netlify «facturas-correo». La llama el script de Google instalado en el correo de facturas
// (socialpadelclubsas@gmail.com). Con {accion: 'emparejar'} pide la conexión (la base guarda la huella de la clave del
// script y devuelve el código que el administrador aprueba en la app). Si no, manda los XML de cada correo: aquí se
// leen y se dejan en la bandeja de la app (Gastos → Facturas de la DIAN). No usa la clave secreta de Supabase.
import { leerXmlDian, esRecibido } from '../lib/dian.js';

const MAX_CUERPO = 8 * 1024 * 1024;
const MAX_XML = 5 * 1024 * 1024;
const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});
const sinSesion = { persistSession: false, autoRefreshToken: false };

export function crearHandler({ env, createClient }) {
  return async (req) => {
    if (req.method !== 'POST') return json(405, { error: 'Método no permitido.' });
    const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL;
    const publica = env.SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY;
    if (!url || !publica) return json(500, { error: 'Faltan VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY en Netlify.' });
    const clave = (req.headers.get('x-clave') || '').trim();
    if (!/^[0-9a-f]{64,200}$/.test(clave)) return json(401, { error: 'Falta la clave del script: ejecuta «instalar» otra vez.' });
    if (Number(req.headers.get('content-length') || 0) > MAX_CUERPO) return json(413, { error: 'El correo es muy grande.' });

    let body;
    try { body = await req.json(); } catch { return json(400, { error: 'Solicitud inválida.' }); }
    const db = createClient(url, publica, { auth: sinSesion });
    if (body?.accion === 'emparejar') {
      const { data, error } = await db.rpc('bpos_dian_correo_solicitar', { p_clave: clave, p_cuenta: String(body.cuenta || '').slice(0, 120) || null });
      if (error) return json(400, { error: error.message });
      return json(200, data);
    }
    const xmls = Array.isArray(body?.xmls) ? body.xmls.filter((x) => typeof x === 'string' && x.length <= MAX_XML).slice(0, 40) : [];
    const docs = [];
    let omitidos = 0;
    for (const x of xmls) {
      let d = null;
      try { d = leerXmlDian(x); } catch { d = null; }
      if (!esRecibido(d)) { omitidos += 1; continue; }
      if (docs.some((o) => o.cufe === d.cufe)) continue;
      docs.push({
        cufe: d.cufe, tipo: d.tipo, numero: d.numero, prefijo: d.prefijo, folio: d.folio, fecha: d.fecha, nit: d.nit,
        nombre: d.nombre, comercial: d.comercial, iva: d.iva, total: d.total, lineas: d.lineas,
      });
    }
    if (!docs.length) return json(200, { recibidas: 0, repetidas: 0, omitidos });

    const { data, error } = await db.rpc('bpos_dian_correo_recibir', {
      p_clave: clave, p_docs: docs.slice(0, 50),
      p_mensaje: String(body.mensaje || '').slice(0, 200) || null, p_asunto: String(body.asunto || '').slice(0, 300) || null,
    });
    if (error) return json(/clave/i.test(error.message) ? 401 : 400, { error: error.message });
    return json(200, { ...data, omitidos });
  };
}

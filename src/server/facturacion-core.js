// Facturación electrónica con Siigo Nube (API v1), desde una función de Netlify.
// Las credenciales de Siigo y la clave secreta de Supabase solo viven en el servidor.
//
// Acciones (POST JSON):
//   { accion: 'estado' }                    ¿hay credenciales de Siigo en Netlify?
//   { accion: 'catalogos' }                 (admin) documentos FV, vendedores, impuestos y medios de pago de Siigo
//   { accion: 'enviar', cuenta_id }         crea la factura en Siigo y la envía a la DIAN
//   { accion: 'consultar', cuenta_id }      actualiza el estado DIAN de una factura ya creada
//   { accion: 'pdf', cuenta_id }            PDF de la factura (base64)

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});
const sinSesion = { persistSession: false, autoRefreshToken: false };
const lista = (j) => (Array.isArray(j) ? j : Array.isArray(j?.results) ? j.results : []);

export class ErrorSiigo extends Error {
  constructor(mensaje, respuesta = null, status = 0) { super(mensaje); this.respuesta = respuesta; this.status = status; }
}
export class NoAplica extends Error {}

export function mensajeSiigo(j, status) {
  const errs = j?.Errors || j?.errors;
  if (Array.isArray(errs) && errs.length) {
    return errs.map((e) => {
      const params = e.Params ?? e.params ?? e.Param;
      return [e.Code || e.code, e.Message || e.message].filter(Boolean).join(': ') + (params ? ` (${[].concat(params).join(', ')})` : '');
    }).join(' · ');
  }
  if (status === 429) return 'Siigo limitó las solicitudes: intenta de nuevo en un minuto.';
  if (status === 401) return 'Siigo rechazó la sesión: revisa SIIGO_USERNAME y SIIGO_ACCESS_KEY.';
  return `Siigo respondió con error ${status || 'de conexión'}.`;
}

export function crearSiigo({ env, fetchImpl = fetch, timeoutMs = 25000 }) {
  const base = String(env.SIIGO_API_URL || 'https://api.siigo.com').replace(/\/$/, '');
  const partner = String(env.SIIGO_PARTNER_ID || 'BahiaPadelPOS').replace(/[^A-Za-z0-9]/g, '').slice(0, 100) || 'BahiaPadelPOS';
  let token = null;
  async function llamar(url, opciones) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try { return await fetchImpl(url, { ...opciones, signal: ctrl.signal }); }
    catch (e) { throw new ErrorSiigo(e?.name === 'AbortError' ? 'Siigo tardó demasiado en responder.' : 'No se pudo conectar con Siigo.'); }
    finally { clearTimeout(t); }
  }
  async function auth() {
    if (!env.SIIGO_USERNAME || !env.SIIGO_ACCESS_KEY) throw new ErrorSiigo('Faltan SIIGO_USERNAME y SIIGO_ACCESS_KEY en Netlify.');
    const r = await llamar(`${base}/auth`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'Partner-Id': partner },
      body: JSON.stringify({ username: env.SIIGO_USERNAME, access_key: env.SIIGO_ACCESS_KEY }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw new ErrorSiigo(r.status === 401 || r.status === 400 ? mensajeSiigo(j, 401) : mensajeSiigo(j, r.status), j, r.status);
    token = j.access_token;
  }
  async function pedir(method, path, body, headers = {}) {
    if (!token) await auth();
    const r = await llamar(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'Partner-Id': partner, Authorization: `Bearer ${token}`, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const texto = await r.text();
    let j = null;
    try { j = texto ? JSON.parse(texto) : null; } catch { j = texto; }
    if (!r.ok) throw new ErrorSiigo(mensajeSiigo(j, r.status), j, r.status);
    return j;
  }
  return { pedir, partner };
}

/** Dígito de verificación DIAN para un NIT. */
export function digitoVerificacion(nit) {
  const pesos = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
  const d = String(nit).replace(/\D/g, '').split('').reverse();
  const suma = d.reduce((a, x, i) => a + Number(x) * pesos[i], 0);
  const r = suma % 11;
  return String(r > 1 ? 11 - r : r);
}

/** "900123456-7" o "900123456" → NIT; "1047382910" → cédula. */
export function leerDocumento(doc) {
  const s = String(doc || '').trim();
  if (!s) return null;
  const m = s.replace(/[.\s]/g, '').match(/^(\d{5,15})(?:-(\d))?$/);
  if (!m) return { numero: s.replace(/\D/g, ''), tipo: '13', nit: false };
  const nit = Boolean(m[2]) || (m[1].length === 9 && /^[89]/.test(m[1]));
  return nit ? { numero: m[1], dv: m[2] || digitoVerificacion(m[1]), tipo: '31', nit: true } : { numero: m[1], tipo: '13', nit: false };
}

const fmtCant = (q) => (Number.isInteger(q) ? String(q) : String(Math.round(q * 100) / 100).replace('.', ','));

/** Arma el cuerpo de POST /v1/invoices a partir de lo que devuelve bpos__fe_tomar. */
export function armarFactura(t, cfg) {
  const c = t.cuenta;
  const faltan = [];
  if (!cfg.documento_id) faltan.push('tipo de documento');
  if (!cfg.vendedor_id) faltan.push('vendedor');
  if (faltan.length) throw new Error(`Falta configurar en Ajustes → Facturación electrónica: ${faltan.join(' y ')}.`);
  const subtotal = t.items.reduce((a, i) => a + Number(i.importe), 0);
  const descuento = Math.min(Number(c.descuento) || 0, subtotal);
  const total = subtotal - descuento;
  if (total <= 0) throw new NoAplica('La cuenta no tiene valor a facturar (cortesía).');

  // El descuento se reparte en las líneas (pesos enteros, el sobrante a las fracciones mayores).
  let finales = t.items.map((i) => Number(i.importe));
  if (descuento > 0) {
    const brutos = t.items.map((i) => (Number(i.importe) * total) / subtotal);
    finales = brutos.map(Math.floor);
    let resto = total - finales.reduce((a, b) => a + b, 0);
    const orden = brutos.map((b, k) => [b - Math.floor(b), k]).sort((a, b) => b[0] - a[0]);
    for (let n = 0; resto > 0; n++, resto--) finales[orden[n % orden.length][1]]++;
  }

  const sinCodigo = [], sinImpuesto = new Set();
  const conImpuesto = cfg.precios_con_impuesto !== false;
  const items = t.items.map((i, k) => {
    const valor = finales[k];
    const q = Number(i.cantidad);
    const entera = !i.manual && Number.isInteger(q) && q > 0 && valor % q === 0;
    const cantidad = entera ? q : 1;
    const unitario = valor / cantidad;
    const code = i.codigo_siigo || cfg.codigos_area?.[i.area] || cfg.codigo_generico;
    if (!code) sinCodigo.push(i.nombre);
    const pct = Number(i.impuesto_pct) || 0;
    const claveImp = `${i.impuesto} ${pct}`;
    const impId = pct > 0 ? cfg.impuestos?.[claveImp] : null;
    if (pct > 0 && !impId) sinImpuesto.add(`${i.impuesto} ${pct}%`);
    const descripcion = entera || i.manual || q === 1 ? i.nombre : `${fmtCant(q)} x ${i.nombre}`;
    const item = { code, description: String(descripcion).slice(0, 100), quantity: cantidad };
    if (conImpuesto) item.taxed_price = unitario;
    else item.price = Math.round((unitario / (1 + pct / 100)) * 100) / 100;
    if (impId) item.taxes = [{ id: Number(impId) }];
    return item;
  });
  if (sinCodigo.length) {
    throw new Error(`Sin código de Siigo: ${[...new Set(sinCodigo)].slice(0, 5).join(', ')}. Pon el código en Inventario o un código genérico en Ajustes.`);
  }
  if (sinImpuesto.size) throw new Error(`Falta elegir en Ajustes el impuesto de Siigo para: ${[...sinImpuesto].join(', ')}.`);

  // Pagos: la propina no se factura; se descuenta primero del efectivo y luego de los demás.
  const porMetodo = {};
  for (const p of c.pagos || []) porMetodo[p.metodo] = (porMetodo[p.metodo] || 0) + Number(p.monto);
  let quitar = Math.max(0, (Object.values(porMetodo).reduce((a, b) => a + b, 0)) - total);
  const orden = Object.keys(porMetodo).sort((a, b) => (a === 'efectivo' ? -1 : b === 'efectivo' ? 1 : porMetodo[b] - porMetodo[a]));
  for (const m of orden) { const q = Math.min(quitar, porMetodo[m]); porMetodo[m] -= q; quitar -= q; }
  const porId = new Map();
  const sinPago = new Set();
  for (const m of orden) {
    if (porMetodo[m] <= 0) continue;
    const id = cfg.pagos?.[m] || cfg.pagos?.otro || cfg.pagos?.efectivo;
    if (!id) { sinPago.add(m); continue; }
    porId.set(Number(id), (porId.get(Number(id)) || 0) + porMetodo[m]);
  }
  if (sinPago.size) throw new Error(`Falta elegir en Ajustes el medio de pago de Siigo para: ${[...sinPago].join(', ')}.`);
  const payments = [...porId.entries()].map(([id, value]) => ({ id, value, due_date: t.cerrada_local }));
  if (!payments.length) payments.push({ id: Number(cfg.pagos?.efectivo), value: total, due_date: t.cerrada_local });
  const suma = payments.reduce((a, p) => a + p.value, 0);
  if (suma !== total) payments[0].value += total - suma;

  const doc = leerDocumento(c.cliente_doc);
  const email = t.cliente_email || c.cliente_email || null;
  return {
    total,
    doc,
    email,
    cuerpo: {
      document: { id: Number(cfg.documento_id) },
      date: t.cerrada_local,
      customer: { identification: doc?.numero || String(cfg.consumidor_final || '222222222222'), branch_office: 0 },
      seller: Number(cfg.vendedor_id),
      observations: `POS Bahía Pádel · comprobante ${c.numero ?? ''} · ${c.cliente_nombre || c.nombre}`.slice(0, 250),
      items,
      payments,
      stamp: { send: cfg.enviar_dian !== false },
      mail: { send: cfg.enviar_correo !== false && Boolean(email) && Boolean(doc) },
    },
  };
}

/** Cliente para Siigo: nombres y apellidos de una persona, o razón social de una empresa. */
export function clienteSiigo({ doc, nombre, apellido, telefono, email, cfg }) {
  const limpio = String(nombre || '').trim().replace(/\s+/g, ' ') || 'Cliente';
  const ape = String(apellido || '').trim().replace(/\s+/g, ' ');
  // Con el apellido de la base de clientes se usa tal cual; si no, se parte el nombre completo por la mitad.
  const partes = limpio.split(' ');
  const mitad = Math.max(1, Math.ceil(partes.length / 2));
  const nombres = ape ? limpio : partes.slice(0, mitad).join(' ');
  const apellidos = ape || partes.slice(mitad).join(' ') || nombres;
  const cuerpo = {
    type: 'Customer',
    person_type: doc.nit ? 'Company' : 'Person',
    id_type: doc.tipo,
    identification: doc.numero,
    name: doc.nit ? [limpio] : [nombres, apellidos],
    branch_office: 0,
    active: true,
    vat_responsible: false,
    fiscal_responsibilities: [{ code: 'R-99-PN' }],
    address: {
      address: cfg.direccion_clientes || 'Cartagena',
      city: { country_code: cfg.ciudad?.pais || 'Co', state_code: cfg.ciudad?.departamento || '13', city_code: cfg.ciudad?.ciudad || '13001' },
    },
    contacts: [{ first_name: doc.nit ? limpio : nombres, last_name: doc.nit ? '.' : apellidos, ...(email ? { email } : {}) }],
  };
  if (doc.nit) cuerpo.check_digit = doc.dv;
  const tel = String(telefono || '').replace(/\D/g, '');
  if (tel.length >= 7) cuerpo.phones = [{ indicative: tel.length > 10 ? tel.slice(0, tel.length - 10) : '57', number: tel.slice(-10) }];
  return cuerpo;
}

function leerEstado(fact, enviarDian) {
  const st = fact?.stamp || {};
  const s = String(st.status || fact?.stamp_status || '').toLowerCase();
  const estado = /accept|aceptad|valid/.test(s) ? 'aceptada' : /reject|rechaz/.test(s) ? 'rechazada' : 'enviada';
  return {
    estado: enviarDian ? estado : 'enviada',
    numero: fact?.name || (fact?.number != null ? String(fact.number) : null),
    cufe: st.cufe || fact?.cufe || null,
  };
}

export function crearHandlerFacturacion({ env, createClient, fetchImpl = fetch }) {
  return async (req) => {
    if (req.method !== 'POST') return json(405, { error: 'Método no permitido.' });
    const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL;
    const publica = env.SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY;
    const secreta = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !publica) return json(500, { error: 'Faltan VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY en Netlify.' });
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!token) return json(401, { error: 'Vuelve a ingresar al POS.' });
    const comoUsuario = createClient(url, publica, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: sinSesion });
    const { data: estado, error: errSesion } = await comoUsuario.rpc('bpos_estado');
    if (errSesion || !estado?.yo) return json(403, { error: 'Sesión del POS no válida.' });

    let body;
    try { body = await req.json(); } catch { return json(400, { error: 'Solicitud inválida.' }); }
    const credenciales = Boolean(env.SIIGO_USERNAME && env.SIIGO_ACCESS_KEY);

    if (body.accion === 'estado') {
      return json(200, { configurado: credenciales && Boolean(secreta), credenciales_siigo: credenciales, clave_supabase: Boolean(secreta) });
    }
    if (!credenciales) return json(501, { error: 'Faltan SIIGO_USERNAME y SIIGO_ACCESS_KEY (y SIIGO_PARTNER_ID) en las variables de Netlify.' });
    const { data: catalogo } = await comoUsuario.rpc('bpos_catalogo');
    const cfgProveedor = catalogo?.config?.facturacion || {};
    if (body.accion === 'enviar' && (!cfgProveedor.activa || cfgProveedor.proveedor !== 'siigo')) {
      return json(409, { error: 'La factura sigue pendiente: selecciona y conecta el proveedor en Facturación.' });
    }
    const siigo = crearSiigo({ env, fetchImpl });

    try {
      if (body.accion === 'catalogos') {
        if (estado.yo.rol !== 'admin') return json(403, { error: 'Solo un administrador configura la facturación.' });
        const [docs, pagos, impuestos, usuarios] = await Promise.all([
          siigo.pedir('GET', '/v1/document-types?type=FV'),
          siigo.pedir('GET', '/v1/payment-types?document_type=FV'),
          siigo.pedir('GET', '/v1/taxes'),
          siigo.pedir('GET', '/v1/users?page_size=100'),
        ]);
        return json(200, {
          documentos: lista(docs).filter((d) => d.active !== false).map((d) => ({
            id: d.id, nombre: [d.code, d.name || d.description].filter(Boolean).join(' · '), electronico: Boolean(d.electronic_type || d.electronic) })),
          pagos: lista(pagos).filter((p) => p.active !== false).map((p) => ({ id: p.id, nombre: p.name, tipo: p.type })),
          impuestos: lista(impuestos).filter((x) => x.active !== false).map((x) => ({ id: x.id, nombre: x.name, tipo: x.type, porcentaje: x.percentage })),
          vendedores: lista(usuarios).filter((u) => u.active !== false).map((u) => ({
            id: u.id, nombre: [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || u.email })),
        });
      }

      if (!body.cuenta_id) return json(400, { error: 'Falta la cuenta.' });

      if (body.accion === 'consultar' || body.accion === 'pdf') {
        const { data: cuenta, error } = await comoUsuario.rpc('bpos_cuenta', { p_cuenta: body.cuenta_id });
        if (error || !cuenta) return json(404, { error: 'Cuenta no encontrada.' });
        if (!cuenta.fe_id) return json(400, { error: 'Esta cuenta todavía no tiene factura en Siigo.' });
        if (body.accion === 'pdf') {
          const pdf = await siigo.pedir('GET', `/v1/invoices/${encodeURIComponent(cuenta.fe_id)}/pdf`);
          return json(200, { base64: pdf?.base64 || pdf?.Base64 || null });
        }
        if (!secreta) return json(501, { error: 'Falta SUPABASE_SECRET_KEY en Netlify.' });
        const admin = createClient(url, secreta, { auth: sinSesion });
        const fact = await siigo.pedir('GET', `/v1/invoices/${encodeURIComponent(cuenta.fe_id)}`);
        const e = leerEstado(fact, true);
        let error2 = null;
        if (e.estado === 'rechazada') {
          try { error2 = mensajeSiigo(await siigo.pedir('GET', `/v1/invoices/${encodeURIComponent(cuenta.fe_id)}/stamp/errors`), 0); } catch { /* sin detalle */ }
        }
        const { data: c2 } = await admin.rpc('bpos__fe_resultado', { p_cuenta: cuenta.id, p_estado: e.estado, p_numero: e.numero, p_cufe: e.cufe, p_error: error2 });
        return json(200, { cuenta: c2 });
      }

      if (body.accion !== 'enviar') return json(400, { error: 'Acción no válida.' });
      if (!secreta) return json(501, { error: 'Falta SUPABASE_SECRET_KEY en Netlify.' });
      const admin = createClient(url, secreta, { auth: sinSesion });
      const { data: t, error: errTomar } = await admin.rpc('bpos__fe_tomar', { p_cuenta: body.cuenta_id });
      if (errTomar) return json(409, { error: errTomar.message });
      if (t.ya_facturada) return json(200, { cuenta: t.cuenta });
      const cfg = t.config || {};
      const guardar = async (estadoFe, datos = {}) => {
        const { data } = await admin.rpc('bpos__fe_resultado', { p_cuenta: body.cuenta_id, p_estado: estadoFe, ...datos });
        return data;
      };

      try {
        let fact;
        if (t.fe_id) {
          // Ya existe en Siigo (rechazada o con error al enviar a la DIAN): se reenvía.
          await siigo.pedir('POST', `/v1/invoices/${encodeURIComponent(t.fe_id)}/stamp`, {});
          fact = await siigo.pedir('GET', `/v1/invoices/${encodeURIComponent(t.fe_id)}`);
        } else {
          const armada = armarFactura(t, cfg);
          if (armada.doc && cfg.crear_clientes !== false) {
            const existentes = lista(await siigo.pedir('GET', `/v1/customers?identification=${encodeURIComponent(armada.doc.numero)}`));
            if (!existentes.length) {
              // Si la cuenta está ligada a un cliente de la base con ese documento, se usan su nombre, apellido y teléfono.
              const k = t.cuenta.cliente;
              const mismo = k && String(k.documento || '').replace(/\D/g, '').startsWith(String(armada.doc.numero));
              await siigo.pedir('POST', '/v1/customers', clienteSiigo({
                doc: armada.doc, email: armada.email, cfg,
                nombre: mismo ? k.nombre : (t.cuenta.cliente_nombre || t.cuenta.nombre),
                apellido: mismo ? k.apellido : null,
                telefono: mismo ? k.telefono : null,
              }));
            }
          }
          const clave = `BP${String(t.cuenta.id).replace(/-/g, '').slice(0, 28)}`;
          fact = await siigo.pedir('POST', '/v1/invoices', armada.cuerpo, { 'Idempotency-Key': clave });
        }
        const e = leerEstado(fact, cfg.enviar_dian !== false);
        let detalle = null;
        if (e.estado === 'rechazada' && fact?.id) {
          try { detalle = mensajeSiigo(await siigo.pedir('GET', `/v1/invoices/${encodeURIComponent(fact.id)}/stamp/errors`), 0); } catch { /* sin detalle */ }
        }
        const cuenta = await guardar(e.estado, {
          p_id: fact?.id ? String(fact.id) : null, p_numero: e.numero, p_cufe: e.cufe, p_error: detalle,
          p_respuesta: { id: fact?.id, name: fact?.name, total: fact?.total, stamp: fact?.stamp || null },
        });
        return json(200, { cuenta });
      } catch (err) {
        if (err instanceof NoAplica) {
          const { data } = await admin.rpc('bpos__fe_resultado', { p_cuenta: body.cuenta_id, p_estado: 'error', p_error: err.message });
          return json(200, { cuenta: data, aviso: err.message });
        }
        const cuenta = await guardar('error', { p_error: err.message, p_respuesta: err.respuesta ? { error: err.respuesta } : null });
        return json(502, { error: err.message, cuenta });
      }
    } catch (err) {
      return json(err instanceof ErrorSiigo ? 502 : 500, { error: err.message || 'Error inesperado.' });
    }
  };
}


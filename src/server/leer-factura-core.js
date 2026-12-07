// Lee la foto (o el PDF) de una factura de compra o de un gasto con IA y devuelve sus datos para
// llenar el formulario. No registra nada: el usuario revisa y confirma en la app.
// Variables en Netlify (secretas), la que haya:
//   CHATGPT_API_KEY u OPENAI_API_KEY → ChatGPT (OpenAI). Opcional: OPENAI_MODEL.
//   ANTHROPIC_API_KEY → Claude (Anthropic). Opcional: ANTHROPIC_MODEL.
// Si están las dos, se usa la de ChatGPT; LECTOR_FACTURAS = 'claude' o 'chatgpt' lo fija.

export const MODELO = 'claude-sonnet-5-5';
export const MODELO_OPENAI = 'gpt-6.1-terra';
export const TIPOS = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'];
export const MAX_ARCHIVOS = 4;
export const MAX_BASE64 = 5_000_000; // ~3,7 MB entre todas las fotos
export const CATEGORIAS = ['nomina', 'arriendo', 'servicios', 'proveedores', 'mantenimiento', 'impuestos', 'publicidad', 'otros'];

const texto = { type: ['string', 'null'] };
const numero = { type: ['number', 'null'] };
export const ESQUEMA = {
  type: 'object',
  properties: {
    legible: { type: 'boolean', description: 'false si no es una factura o recibo, o si no se puede leer.' },
    tipo: { type: 'string', enum: ['compra', 'gasto'], description: 'compra: productos que el negocio revende o usa en el bar, la cafetería o el pro shop (bebidas, licores, comida, insumos, pelotas, palas). gasto: servicios, arriendo, mantenimiento, publicidad, impuestos, honorarios y demás.' },
    proveedor: { ...texto, description: 'Razón social o nombre de quien vende o cobra.' },
    proveedor_nit: { ...texto, description: 'NIT o cédula del proveedor, con dígito de verificación si aparece (ej. 860005224-6).' },
    factura: { ...texto, description: 'Número de la factura, con su prefijo (ej. FE-12345).' },
    fecha: { ...texto, description: 'Fecha de expedición, AAAA-MM-DD.' },
    vence: { ...texto, description: 'Fecha de vencimiento, AAAA-MM-DD, si aparece.' },
    forma_pago: { type: 'string', enum: ['contado', 'credito', 'desconocido'] },
    medio_pago: { type: 'string', enum: ['efectivo', 'transferencia', 'tarjeta', 'otro', 'desconocido'] },
    items: {
      type: 'array',
      description: 'Renglones de la factura en el mismo orden.',
      items: {
        type: 'object',
        properties: {
          descripcion: { type: 'string' },
          cantidad: { type: 'number', description: 'Cantidad facturada en la unidad de la factura (cajas, canastas, unidades, kilos).' },
          unidades_por_empaque: { type: 'number', description: 'Si la unidad facturada trae varias unidades de venta (caja x 24, canasta x 30, paca x 12), ese número; si no, 1.' },
          valor_unitario: { type: 'number', description: 'Valor unitario antes de impuestos, en pesos, por la unidad facturada.' },
          valor_total: { type: 'number', description: 'Valor total del renglón antes de impuestos, en pesos.' },
          codigo_producto: { ...texto, description: 'Código del producto del POS si el renglón es claramente ese producto; si no, null.' },
        },
        required: ['descripcion', 'cantidad', 'valor_unitario', 'valor_total'],
      },
    },
    subtotal: { ...numero, description: 'Suma de los renglones antes de impuestos y descuentos.' },
    descuento: { ...numero, description: 'Descuento total de la factura (0 si no hay).' },
    impuestos: { ...numero, description: 'Total de impuestos cobrados (IVA, impoconsumo u otros). 0 si los precios ya los incluyen y no se discriminan.' },
    total: { type: 'number', description: 'Total a pagar de la factura.' },
    categoria_gasto: { type: 'string', enum: CATEGORIAS },
    descripcion_gasto: { ...texto, description: 'Qué se pagó, en pocas palabras (ej. "Energía noviembre", "Mantenimiento aire acondicionado").' },
    observaciones: { ...texto, description: 'Lo que no se pudo leer bien o algo que el administrador deba revisar. Corto.' },
  },
  required: ['legible', 'tipo', 'items', 'total'],
};

export function instrucciones(productos = []) {
  const lista = productos.length
    ? productos.map((p) => `${p.codigo} · ${p.nombre}`).join('\n')
    : '(sin productos)';
  return [
    'Lees facturas, recibos y cuentas de cobro colombianas para el POS de Bahía Pádel (bar, cafetería, pro shop y canchas de pádel en Cartagena).',
    'Copia los datos tal como aparecen; no inventes. Si un dato no aparece o no se lee, déjalo en null.',
    'Valores en pesos colombianos enteros: "$ 1.234.567,00" es 1234567. El punto separa miles.',
    'Los renglones deben sumar el subtotal, y subtotal − descuento + impuestos = total. Si la factura trae los precios con impuestos incluidos y no los discrimina, pon impuestos 0 y los valores como aparecen.',
    'Si la factura tiene varias páginas o fotos, únelas en una sola.',
    'Para cada renglón, si corresponde claramente a uno de estos productos del POS, pon su código en codigo_producto:',
    lista,
  ].join('\n');
}

const limpio = (v, max = 160) => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  return s ? s.slice(0, max) : null;
};
const pesos = (v) => {
  const n = typeof v === 'string' ? Number(v.replace(/[^\d,-]/g, '').replace(',', '.')) : Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
};
const fecha = (v, hoy) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T12:00:00Z`);
  if (Number.isNaN(d.getTime()) || v < '2020-01-01' || v > hoy) return null;
  return v;
};
const fechaVence = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T12:00:00Z`).getTime()) ? v : null);

/** Deja los datos leídos listos y seguros para el formulario. */
export function normalizarFactura(x, productos = [], hoy = new Date().toISOString().slice(0, 10)) {
  const codigos = new Map(productos.map((p) => [String(p.codigo).toLowerCase(), p.codigo]));
  const items = (Array.isArray(x?.items) ? x.items : []).slice(0, 200).map((i) => {
    const cantidad = Number(i?.cantidad) > 0 ? Math.round(Number(i.cantidad) * 10000) / 10000 : 1;
    const empaque = Number(i?.unidades_por_empaque) >= 1 ? Math.round(Number(i.unidades_por_empaque) * 10000) / 10000 : 1;
    const total = Math.max(0, pesos(i?.valor_total) ?? 0);
    let unitario = Math.max(0, pesos(i?.valor_unitario) ?? 0);
    if (!unitario && total) unitario = Math.round(total / cantidad);
    const codigo = codigos.get(String(i?.codigo_producto || '').toLowerCase()) || null;
    return { descripcion: limpio(i?.descripcion) || 'Sin descripción', cantidad, empaque, costo_unit: unitario, total, codigo_producto: codigo };
  }).filter((i) => i.total > 0 || i.costo_unit > 0);
  const nit = limpio(x?.proveedor_nit, 30);
  return {
    legible: x?.legible !== false,
    tipo: x?.tipo === 'gasto' ? 'gasto' : 'compra',
    proveedor: limpio(x?.proveedor, 120),
    proveedor_nit: nit ? nit.replace(/[^\dA-Za-z-]/g, '') || null : null,
    factura: limpio(x?.factura, 40),
    fecha: fecha(x?.fecha, hoy),
    vence: fechaVence(x?.vence),
    forma_pago: ['contado', 'credito'].includes(x?.forma_pago) ? x.forma_pago : 'desconocido',
    medio_pago: ['efectivo', 'transferencia', 'tarjeta', 'otro'].includes(x?.medio_pago) ? x.medio_pago : 'desconocido',
    items,
    subtotal: Math.max(0, pesos(x?.subtotal) ?? items.reduce((a, i) => a + i.total, 0)),
    descuento: Math.max(0, pesos(x?.descuento) ?? 0),
    impuestos: Math.max(0, pesos(x?.impuestos) ?? 0),
    total: Math.max(0, pesos(x?.total) ?? 0),
    categoria_gasto: CATEGORIAS.includes(x?.categoria_gasto) ? x.categoria_gasto : 'otros',
    descripcion_gasto: limpio(x?.descripcion_gasto, 200),
    observaciones: limpio(x?.observaciones, 300),
  };
}

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});
const sinSesion = { persistSession: false, autoRefreshToken: false };

/** Qué servicio lee las facturas según las llaves que haya en Netlify. null si no hay ninguna. */
export function elegirLector(env) {
  const limpia = (v) => String(v || '').trim().replace(/^["']|["']$/g, '').trim();
  const oaiVar = limpia(env.CHATGPT_API_KEY) ? 'CHATGPT_API_KEY' : limpia(env.OPENAI_API_KEY) ? 'OPENAI_API_KEY' : null;
  const ant = limpia(env.ANTHROPIC_API_KEY);
  const openai = (variable, llave) => ({ proveedor: 'openai', nombre: 'ChatGPT', variable, llave, modelo: limpia(env.OPENAI_MODEL) || MODELO_OPENAI });
  const claude = { proveedor: 'anthropic', nombre: 'Claude', variable: 'ANTHROPIC_API_KEY', llave: ant, modelo: limpia(env.ANTHROPIC_MODEL) || MODELO };
  const pref = String(env.LECTOR_FACTURAS || '').toLowerCase();
  if (pref === 'claude' && ant) return claude;
  if (oaiVar) return openai(oaiVar, limpia(env[oaiVar]));
  // Una llave de OpenAI puesta por error en ANTHROPIC_API_KEY también sirve.
  if (ant && /^sk-/.test(ant) && !/^sk-ant-/.test(ant)) return openai('ANTHROPIC_API_KEY', ant);
  return ant ? claude : null;
}

/** El texto que devuelve la API de Respuestas de OpenAI. */
const textoOpenai = (j) => (typeof j?.output_text === 'string' && j.output_text)
  || (j?.output || []).filter((o) => o.type === 'message').flatMap((o) => o.content || [])
    .filter((c) => c.type === 'output_text').map((c) => c.text).join('');

/**
 * POST { destino: 'compra' | 'gasto', archivos: [{ tipo, datos (base64) }] }. Compras: administradores; gastos: cualquier usuario del POS.
 * Responde con una corriente (espacios mientras Claude lee, luego el JSON) para no pasar el límite de 10 s.
 */
export function crearHandlerLeerFactura({ env, createClient, fetchImpl = fetch }) {
  return async (req) => {
    if (req.method !== 'POST') return json(405, { error: 'Método no permitido.' });
    const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL;
    const publica = env.SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY;
    if (!url || !publica) return json(500, { error: 'Faltan VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY en Netlify.' });
    const lector = elegirLector(env);
    if (!lector) {
      return json(501, { error: 'La lectura de facturas con foto no está activada: falta CHATGPT_API_KEY (o ANTHROPIC_API_KEY) en Netlify.' });
    }
    const token = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') || '')?.[1] || '';
    if (!token) return json(401, { error: 'Vuelve a ingresar al POS.' });
    const comoQuienLlama = createClient(url, publica, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: sinSesion });
    let body;
    try { body = await req.json(); } catch { return json(400, { error: 'Solicitud inválida.' }); }
    // Compras: solo administradores. Gastos: también los cajeros (los pagan con el efectivo de la caja).
    const destino = body?.destino === 'gasto' ? 'gasto' : 'compra';
    const { data: estado, error: errSesion } = await comoQuienLlama.rpc('bpos_estado');
    const rol = errSesion ? null : estado?.yo?.rol;
    if (!rol) return json(401, { error: 'Vuelve a ingresar al POS.' });
    if (destino === 'compra' && rol !== 'admin') return json(403, { error: 'Solo un administrador registra compras.' });
    const archivos = Array.isArray(body?.archivos) ? body.archivos : [];
    if (!archivos.length) return json(400, { error: 'Toma o sube la foto de la factura.' });
    if (archivos.length > MAX_ARCHIVOS) return json(400, { error: `Máximo ${MAX_ARCHIVOS} fotos por factura.` });
    let peso = 0;
    for (const a of archivos) {
      if (!TIPOS.includes(a?.tipo) || typeof a?.datos !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(a.datos)) {
        return json(400, { error: 'Usa fotos JPG o PNG, o un PDF.' });
      }
      peso += a.datos.length;
    }
    if (peso > MAX_BASE64) return json(413, { error: 'Las fotos pesan mucho. Toma la foto más cerca o sube menos páginas.' });

    // Productos del POS para reconocer cada renglón
    const { data: cat } = await comoQuienLlama.rpc('bpos_catalogo');
    const productos = (cat?.productos || [])
      .filter((p) => p.activo && p.codigo && !p.es_cancha)
      .slice(0, 400)
      .map((p) => ({ codigo: p.codigo, nombre: p.nombre }));

    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    const sistema = instrucciones(productos);
    const pide = 'Lee esta factura y entrega sus datos en el formato pedido.';

    // Cada servicio: { url, headers, body } y cómo sacar los datos leídos de su respuesta.
    const servicio = lector.proveedor === 'openai' ? {
      url: 'https://api.openai.com/v1/responses',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${lector.llave}` },
      body: {
        model: lector.modelo,
        ...(/^(gpt-[5-9]|o\d)/.test(lector.modelo) ? { reasoning: { effort: 'low' } } : {}),
        max_output_tokens: 8000,
        store: false,
        instructions: sistema,
        input: [{
          role: 'user',
          content: [
            ...archivos.map((a, i) => (a.tipo === 'application/pdf'
              ? { type: 'input_file', filename: `factura-${i + 1}.pdf`, file_data: `data:application/pdf;base64,${a.datos}` }
              : { type: 'input_image', image_url: `data:${a.tipo};base64,${a.datos}`, detail: 'high' })),
            { type: 'input_text', text: pide },
          ],
        }],
        text: { format: { type: 'json_schema', name: 'registrar_factura', schema: ESQUEMA, strict: false } },
      },
      datos: (j) => { try { return JSON.parse(textoOpenai(j)); } catch { return null; } },
      error: (r, j) => {
        const m = `${j?.error?.code || ''} ${j?.error?.type || ''} ${j?.error?.message || ''}`;
        if (r.status === 401) return `La llave ${lector.variable} de Netlify no es válida.`;
        if (/insufficient_quota|billing|quota/i.test(m)) return 'La cuenta de OpenAI no tiene saldo para leer facturas (se recarga en platform.openai.com → Billing).';
        if (r.status === 429 || r.status >= 500) return 'El servicio de lectura está ocupado. Intenta de nuevo en un momento.';
        if (/model/i.test(m) && r.status === 404) return `El modelo ${lector.modelo} no está disponible para esta llave.`;
        return null;
      },
    } : {
      url: 'https://api.anthropic.com/v1/messages',
      headers: { 'content-type': 'application/json', 'x-api-key': lector.llave, 'anthropic-version': '2023-06-01' },
      body: {
        model: lector.modelo,
        max_tokens: 8000,
        system: sistema,
        tools: [{ name: 'registrar_factura', description: 'Datos leídos de la factura.', input_schema: ESQUEMA }],
        tool_choice: { type: 'tool', name: 'registrar_factura' },
        messages: [{
          role: 'user',
          content: [
            ...archivos.map((a) => (a.tipo === 'application/pdf'
              ? { type: 'document', source: { type: 'base64', media_type: a.tipo, data: a.datos } }
              : { type: 'image', source: { type: 'base64', media_type: a.tipo, data: a.datos } })),
            { type: 'text', text: 'Lee esta factura y entrega sus datos con la herramienta registrar_factura.' },
          ],
        }],
      },
      datos: (j) => (j.content || []).find((c) => c.type === 'tool_use' && c.name === 'registrar_factura')?.input || null,
      error: (r, j) => {
        if (r.status === 401) return `La llave ${lector.variable} de Netlify no es válida.`;
        if (r.status === 429 || r.status === 529) return 'El servicio de lectura está ocupado. Intenta de nuevo en un momento.';
        if (r.status === 400 && /credit|billing/i.test(j?.error?.message || '')) return 'La cuenta de Anthropic no tiene saldo para leer facturas.';
        return null;
      },
    };

    const leer = async () => {
      const ctrl = new AbortController();
      const reloj = setTimeout(() => ctrl.abort(), 55_000);
      try {
        const r = await fetchImpl(servicio.url, {
          method: 'POST', signal: ctrl.signal, headers: servicio.headers, body: JSON.stringify(servicio.body),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
          console.error('leer-factura', lector.proveedor, r.status, j?.error?.code || j?.error?.type || '', (j?.error?.message || '').slice(0, 200));
          return { error: servicio.error(r, j) || 'No se pudo leer la factura. Intenta con otra foto.' };
        }
        const datos = servicio.datos(j);
        if (!datos || typeof datos !== 'object') return { error: 'No se pudo leer la factura. Intenta con otra foto.' };
        const factura = normalizarFactura(datos, productos, hoy);
        if (!factura.legible) return { error: factura.observaciones || 'No parece una factura o no se lee bien. Toma la foto más de frente y con buena luz.' };
        return { factura };
      } catch (e) {
        return { error: e?.name === 'AbortError' ? 'La lectura tardó demasiado. Intenta de nuevo.' : 'No se pudo conectar con el servicio de lectura.' };
      } finally {
        clearTimeout(reloj);
      }
    };

    // Espacios cada 2 s mantienen viva la respuesta (el JSON los ignora).
    const cod = new TextEncoder();
    const corriente = new ReadableStream({
      async start(c) {
        const latido = setInterval(() => c.enqueue(cod.encode(' ')), 2000);
        try {
          const res = await leer();
          c.enqueue(cod.encode(JSON.stringify(res)));
        } finally {
          clearInterval(latido);
          c.close();
        }
      },
    });
    return new Response(corriente, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
  };
}

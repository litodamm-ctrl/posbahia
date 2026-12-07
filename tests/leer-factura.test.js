// Pruebas de la lectura de facturas con un Claude y un Supabase simulados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearHandlerLeerFactura, normalizarFactura, instrucciones, ESQUEMA, elegirLector } from '../src/server/leer-factura-core.js';

const PRODUCTOS = [{ codigo: 'BAR-001', nombre: 'Cerveza nacional' }, { codigo: 'BAR-012', nombre: 'Gaseosa' }];
const LEIDA = {
  legible: true, tipo: 'compra', proveedor: '  Bavaria   S.A. ', proveedor_nit: '860.005.224-6', factura: 'FE-88213', fecha: '2026-12-01', vence: '2026-12-31',
  forma_pago: 'credito', medio_pago: 'desconocido',
  items: [
    { descripcion: 'Águila canasta x 30', cantidad: 2, unidades_por_empaque: 30, valor_unitario: '78.000', valor_total: 156000, codigo_producto: 'bar-001' },
    { descripcion: 'Hielo', cantidad: 0, valor_unitario: 0, valor_total: 12000, codigo_producto: 'NO-EXISTE' },
    { descripcion: 'Renglón vacío', cantidad: 1, valor_unitario: 0, valor_total: 0 },
  ],
  subtotal: 168000, descuento: 0, impuestos: 31920, total: 199920, categoria_gasto: 'proveedores', observaciones: null,
};

test('normalizar: pesos enteros, códigos del POS, fechas válidas y renglones útiles', () => {
  const f = normalizarFactura(LEIDA, PRODUCTOS, '2026-12-05');
  assert.equal(f.proveedor, 'Bavaria S.A.');
  assert.equal(f.proveedor_nit, '860005224-6');
  assert.deepEqual(f.items, [
    { descripcion: 'Águila canasta x 30', cantidad: 2, empaque: 30, costo_unit: 78000, total: 156000, codigo_producto: 'BAR-001' },
    { descripcion: 'Hielo', cantidad: 1, empaque: 1, costo_unit: 12000, total: 12000, codigo_producto: null },
  ]);
  assert.deepEqual([f.subtotal, f.impuestos, f.total, f.forma_pago, f.fecha, f.vence], [168000, 31920, 199920, 'credito', '2026-12-01', '2026-12-31']);
  assert.equal(normalizarFactura({ ...LEIDA, fecha: '2027-03-01' }, PRODUCTOS, '2026-12-05').fecha, null, 'fecha futura no');
  assert.equal(normalizarFactura({ ...LEIDA, categoria_gasto: 'fiesta' }).categoria_gasto, 'otros');
  assert.equal(normalizarFactura({ tipo: 'gasto', items: [], total: 'x' }).total, 0);
  assert.match(instrucciones(PRODUCTOS), /BAR-001 · Cerveza nacional/);
  assert.ok(ESQUEMA.required.includes('items'));
});

const supabase = (rol = 'admin') => () => ({
  rpc: async (nombre) => (nombre === 'bpos_estado'
    ? { data: { yo: { rol } }, error: null }
    : { data: { productos: [{ codigo: 'BAR-001', nombre: 'Cerveza nacional', activo: true }, { codigo: 'CAN-001', nombre: 'Cancha', activo: true, es_cancha: true }] }, error: null }),
});
const ENV = { VITE_SUPABASE_URL: 'https://x.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'pub', ANTHROPIC_API_KEY: 'k' };
const pedir = (body, token = 'tok') => new Request('https://pos/.netlify/functions/leer-factura', {
  method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
});
const FOTO = { tipo: 'image/jpeg', datos: 'aGVsbG8=' };

test('función: compras solo administradores, gastos cualquier usuario; con llave y fotos válidas', async () => {
  const sinLlave = crearHandlerLeerFactura({ env: { ...ENV, ANTHROPIC_API_KEY: '' }, createClient: supabase() });
  assert.equal((await sinLlave(pedir({ archivos: [FOTO] }))).status, 501);
  const cajero = crearHandlerLeerFactura({ env: ENV, createClient: supabase('cajero'), fetchImpl: () => assert.fail('no llama a Claude') });
  assert.equal((await cajero(pedir({ archivos: [FOTO] }))).status, 403, 'compras: solo administrador');
  assert.equal((await cajero(pedir({ destino: 'compra', archivos: [FOTO] }))).status, 403);
  assert.equal((await cajero(pedir({ destino: 'gasto', archivos: [] }))).status, 400, 'gastos: el cajero sí pasa');
  const sinUsuario = crearHandlerLeerFactura({ env: ENV, createClient: supabase(null), fetchImpl: () => assert.fail('no llama a Claude') });
  assert.equal((await sinUsuario(pedir({ destino: 'gasto', archivos: [FOTO] }))).status, 401);
  const h = crearHandlerLeerFactura({ env: ENV, createClient: supabase(), fetchImpl: () => assert.fail('no llama a Claude') });
  assert.equal((await h(pedir({ archivos: [] }))).status, 400);
  assert.equal((await h(pedir({ archivos: [{ tipo: 'text/html', datos: 'aGVsbG8=' }] }))).status, 400);
  assert.equal((await h(pedir({ archivos: [{ tipo: 'image/png', datos: '<script>' }] }))).status, 400);
  assert.equal((await h(pedir({ archivos: Array(5).fill(FOTO) }))).status, 400);
  assert.equal((await h(pedir({ archivos: [FOTO] }, ''))).status, 401);
});

test('función: le pasa la foto y los productos a Claude y devuelve la factura normalizada', async () => {
  let enviado;
  const fetchImpl = async (url, opts) => {
    enviado = { url, opts, body: JSON.parse(opts.body) };
    return new Response(JSON.stringify({ content: [{ type: 'tool_use', name: 'registrar_factura', input: LEIDA }] }), { status: 200 });
  };
  const h = crearHandlerLeerFactura({ env: ENV, createClient: supabase(), fetchImpl });
  const r = await h(pedir({ archivos: [FOTO, { tipo: 'application/pdf', datos: 'JVBERi0=' }] }));
  assert.equal(r.status, 200);
  const j = JSON.parse(await r.text());
  assert.equal(j.factura.proveedor, 'Bavaria S.A.');
  assert.equal(j.factura.items[0].codigo_producto, 'BAR-001');
  assert.equal(enviado.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(enviado.opts.headers['x-api-key'], 'k');
  assert.equal(enviado.body.model, 'claude-sonnet-5-5');
  assert.deepEqual(enviado.body.tool_choice, { type: 'tool', name: 'registrar_factura' });
  assert.deepEqual(enviado.body.messages[0].content.slice(0, 2).map((c) => c.type), ['image', 'document']);
  assert.match(enviado.body.system, /BAR-001 · Cerveza nacional/);
  assert.doesNotMatch(enviado.body.system, /CAN-001/, 'las canchas no se compran');
});

test('función: errores de Claude con mensajes claros', async () => {
  const con = (status, body) => crearHandlerLeerFactura({ env: ENV, createClient: supabase(), fetchImpl: async () => new Response(JSON.stringify(body), { status }) });
  const leer = async (h) => JSON.parse(await (await h(pedir({ archivos: [FOTO] }))).text());
  assert.match((await leer(con(401, {}))).error, /no es válida/);
  assert.match((await leer(con(529, {}))).error, /ocupado/);
  assert.match((await leer(con(400, { error: { message: 'Your credit balance is too low' } }))).error, /saldo/);
  assert.match((await leer(con(200, { content: [{ type: 'tool_use', name: 'registrar_factura', input: { legible: false, tipo: 'gasto', items: [], total: 0, observaciones: 'Es una foto de un perro.' } }] }))).error, /perro/);
});

test('lector: usa la llave de ChatGPT si está; la de Claude si no', () => {
  assert.equal(elegirLector({}), null);
  assert.equal(elegirLector({ ANTHROPIC_API_KEY: 'sk-ant-x' }).proveedor, 'anthropic');
  const g = elegirLector({ CHATGPT_API_KEY: ' "sk-proj-abc" ', ANTHROPIC_API_KEY: 'sk-ant-x' });
  assert.deepEqual([g.proveedor, g.variable, g.llave, g.modelo], ['openai', 'CHATGPT_API_KEY', 'sk-proj-abc', 'gpt-6.1-terra']);
  assert.equal(elegirLector({ OPENAI_API_KEY: 'sk-1', OPENAI_MODEL: 'gpt-6-luna' }).modelo, 'gpt-6-luna');
  assert.equal(elegirLector({ CHATGPT_API_KEY: 'sk-1', ANTHROPIC_API_KEY: 'sk-ant-x', LECTOR_FACTURAS: 'claude' }).proveedor, 'anthropic');
  const mal = elegirLector({ ANTHROPIC_API_KEY: 'sk-proj-xyz' });
  assert.deepEqual([mal.proveedor, mal.variable], ['openai', 'ANTHROPIC_API_KEY'], 'llave de OpenAI puesta en la variable de Claude');
});

test('función con ChatGPT: le pasa fotos y PDF a la API de Respuestas y lee el JSON', async () => {
  let enviado;
  const fetchImpl = async (url, opts) => {
    enviado = { url, opts, body: JSON.parse(opts.body) };
    return new Response(JSON.stringify({
      output: [{ type: 'reasoning', summary: [] }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(LEIDA) }] }],
    }), { status: 200 });
  };
  const env = { ...ENV, ANTHROPIC_API_KEY: '', CHATGPT_API_KEY: 'sk-proj-123' };
  const h = crearHandlerLeerFactura({ env, createClient: supabase('cajero'), fetchImpl });
  const r = await h(pedir({ destino: 'gasto', archivos: [FOTO, { tipo: 'application/pdf', datos: 'JVBERi0=' }] }));
  const j = JSON.parse(await r.text());
  assert.equal(j.factura.proveedor, 'Bavaria S.A.');
  assert.equal(enviado.url, 'https://api.openai.com/v1/responses');
  assert.equal(enviado.opts.headers.authorization, 'Bearer sk-proj-123');
  assert.equal(enviado.body.model, 'gpt-6.1-terra');
  assert.deepEqual(enviado.body.reasoning, { effort: 'low' });
  assert.equal(enviado.body.text.format.type, 'json_schema');
  assert.deepEqual(enviado.body.input[0].content.map((c) => c.type), ['input_image', 'input_file', 'input_text']);
  assert.equal(enviado.body.input[0].content[0].image_url, 'data:image/jpeg;base64,aGVsbG8=');
  assert.equal(enviado.body.input[0].content[1].file_data, 'data:application/pdf;base64,JVBERi0=');
  assert.match(enviado.body.instructions, /BAR-001 · Cerveza nacional/);

  const con = (status, body) => crearHandlerLeerFactura({ env, createClient: supabase(), fetchImpl: async () => new Response(JSON.stringify(body), { status }) });
  const leer = async (hh) => JSON.parse(await (await hh(pedir({ archivos: [FOTO] }))).text());
  assert.match((await leer(con(401, { error: { message: 'Incorrect API key' } }))).error, /CHATGPT_API_KEY de Netlify no es válida/);
  assert.match((await leer(con(429, { error: { code: 'insufficient_quota', message: 'You exceeded your current quota' } }))).error, /no tiene saldo/);
  assert.match((await leer(con(429, { error: { code: 'rate_limit_exceeded' } }))).error, /ocupado/);
  assert.match((await leer(con(200, { output_text: 'no es json' }))).error, /No se pudo leer/);
});

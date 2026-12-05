// Pruebas de la facturación con Siigo usando un Siigo y un Supabase simulados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { armarFactura, leerDocumento, digitoVerificacion, crearHandlerFacturacion, clienteSiigo, mensajeSiigo } from '../src/server/facturacion-core.js';

const CFG = {
  proveedor: 'siigo', activa: true, documento_id: 24, vendedor_id: 629, consumidor_final: '222222222222', precios_con_impuesto: true,
  enviar_dian: true, enviar_correo: true, crear_clientes: true,
  impuestos: { 'INC 8': 7081, 'IVA 19': 13156 }, pagos: { efectivo: 5636, tarjeta: 5637, nequi: 5638 }, codigos_area: { canchas: 'SERV-CANCHA' },
};
const tomada = (extra = {}) => ({
  ya_facturada: false, fe_id: null, cerrada_local: '2026-12-03', cliente_email: 'juan@correo.com',
  cuenta: {
    id: '3f1c2b9a-1111-4222-8333-944455566677', numero: 41, nombre: 'Juan Pérez', cliente_nombre: 'Juan Pérez', cliente_doc: '1047382910',
    descuento: 0, propina: 21000,
    pagos: [{ metodo: 'tarjeta', monto: 150000 }, { metodo: 'efectivo', monto: 101000 }],
    ...extra.cuenta,
  },
  items: [
    { nombre: 'Cancha 1 · 18:00–19:30', precio: 210000, cantidad: 0.3333, importe: 70000, manual: true, impuesto: 'IVA', impuesto_pct: 19, codigo: 'CAN-001', codigo_siigo: null, area: 'canchas' },
    { nombre: 'Cerveza nacional', precio: 8000, cantidad: 5, importe: 40000, manual: false, impuesto: 'INC', impuesto_pct: 8, codigo: 'BAR-001', codigo_siigo: 'CERV01', area: 'bar' },
    { nombre: 'Clase con profesor', precio: 150000, cantidad: 1, importe: 120000, manual: true, impuesto: 'IVA', impuesto_pct: 19, codigo: 'CAN-010', codigo_siigo: 'CLASE', area: 'canchas' },
  ],
  config: CFG,
  ...extra,
});

test('documento: cédula, NIT con y sin dígito de verificación', () => {
  assert.deepEqual(leerDocumento('1.047.382.910'), { numero: '1047382910', tipo: '13', nit: false });
  assert.equal(digitoVerificacion('900123456'), '8');
  assert.deepEqual(leerDocumento('900123456'), { numero: '900123456', dv: '8', tipo: '31', nit: true });
  assert.deepEqual(leerDocumento('800197268-4'), { numero: '800197268', dv: '4', tipo: '31', nit: true });
  assert.equal(leerDocumento(''), null);
});

test('factura: precios con impuesto, propina fuera, pagos cuadrados y códigos de Siigo', () => {
  const { cuerpo, total } = armarFactura(tomada(), CFG);
  assert.equal(total, 230000);
  assert.deepEqual(cuerpo.document, { id: 24 });
  assert.equal(cuerpo.seller, 629);
  assert.deepEqual(cuerpo.customer, { identification: '1047382910', branch_office: 0 });
  assert.deepEqual(cuerpo.items[0], { code: 'SERV-CANCHA', description: 'Cancha 1 · 18:00–19:30', quantity: 1, taxed_price: 70000, taxes: [{ id: 13156 }] });
  assert.deepEqual(cuerpo.items[1], { code: 'CERV01', description: 'Cerveza nacional', quantity: 5, taxed_price: 8000, taxes: [{ id: 7081 }] });
  assert.equal(cuerpo.items[2].taxed_price, 120000);
  // la propina (21.000) sale del efectivo
  assert.deepEqual(cuerpo.payments, [{ id: 5636, value: 80000, due_date: '2026-12-03' }, { id: 5637, value: 150000, due_date: '2026-12-03' }]);
  assert.equal(cuerpo.payments.reduce((a, p) => a + p.value, 0), total);
  assert.deepEqual(cuerpo.stamp, { send: true });
  assert.deepEqual(cuerpo.mail, { send: true });
});

test('factura: descuento repartido en pesos exactos y consumidor final', () => {
  const t = tomada({ cuenta: { descuento: 23001, propina: 0, cliente_doc: null, pagos: [{ metodo: 'nequi', monto: 206999 }] } });
  const { cuerpo, total } = armarFactura(t, CFG);
  assert.equal(total, 206999);
  const suma = cuerpo.items.reduce((a, i) => a + i.taxed_price * i.quantity, 0);
  assert.equal(suma, total, 'las líneas suman el total exacto');
  assert.equal(cuerpo.customer.identification, '222222222222');
  assert.deepEqual(cuerpo.mail, { send: false });
  assert.deepEqual(cuerpo.payments, [{ id: 5638, value: 206999, due_date: '2026-12-03' }]);
});

test('factura: explica lo que falta configurar', () => {
  assert.throws(() => armarFactura(tomada(), { ...CFG, documento_id: null }), /tipo de documento/);
  assert.throws(() => armarFactura(tomada(), { ...CFG, codigos_area: {} }), /Sin código de Siigo: Cancha 1/);
  assert.throws(() => armarFactura(tomada(), { ...CFG, impuestos: { 'INC 8': 1 } }), /IVA 19%/);
  assert.throws(() => armarFactura(tomada({ cuenta: { pagos: [{ metodo: 'daviplata', monto: 251000 }] } }), { ...CFG, pagos: {} }), /medio de pago/);
});

test('cliente nuevo en Siigo: persona y empresa', () => {
  const p = clienteSiigo({ doc: leerDocumento('1047382910'), nombre: 'Juan Carlos Pérez Gómez', email: 'j@x.co', cfg: CFG });
  assert.deepEqual(p.name, ['Juan Carlos', 'Pérez Gómez']);
  assert.equal(p.person_type, 'Person');
  assert.equal(p.address.city.city_code, '13001');
  const e = clienteSiigo({ doc: leerDocumento('900123456-8'), nombre: 'Padel SAS', cfg: CFG });
  assert.equal(e.person_type, 'Company');
  assert.equal(e.check_digit, '8');
  assert.deepEqual(e.name, ['Padel SAS']);
  // Con el cliente de la base: nombre y apellido tal cual, y su celular.
  const k = clienteSiigo({ doc: leerDocumento('1047382910'), nombre: 'Juan Carlos', apellido: 'Pérez Gómez de la Hoz', telefono: '573001234567', cfg: CFG });
  assert.deepEqual(k.name, ['Juan Carlos', 'Pérez Gómez de la Hoz']);
  assert.deepEqual(k.phones, [{ indicative: '57', number: '3001234567' }]);
  assert.equal(p.phones, undefined);
});

test('mensajes de error de Siigo', () => {
  assert.equal(mensajeSiigo({ Errors: [{ Code: 'invalid_total_payments', Message: 'Los pagos no suman', Params: ['payments'] }] }, 400),
    'invalid_total_payments: Los pagos no suman (payments)');
  assert.match(mensajeSiigo(null, 429), /un minuto/);
});

// ---------- handler completo con Siigo y Supabase simulados ----------
function simulacion({ rol = 'cajero', siigo = {}, tomar = tomada() } = {}) {
  const llamadas = [];
  const guardados = [];
  const createClient = (url, key) => ({
    rpc: async (fn, args) => {
      llamadas.push(['rpc', key, fn]);
      if (fn === 'bpos_catalogo') return { data: { config: { facturacion: tomar.config } } };
      if (fn === 'bpos_estado') return { data: { yo: { rol, user_id: 'u1' } } };
      if (fn === 'bpos__fe_tomar') return { data: tomar };
      if (fn === 'bpos__fe_resultado') { guardados.push(args); return { data: { id: args.p_cuenta, fe_estado: args.p_estado, fe_numero: args.p_numero ?? null, fe_error: args.p_error ?? null } }; }
      if (fn === 'bpos_cuenta') return { data: { id: 'c1', fe_id: 'guid-9' } };
      return { error: { message: 'no' } };
    },
  });
  const fetchImpl = async (url, op) => {
    const ruta = url.replace('https://api.siigo.com', '');
    llamadas.push([op.method, ruta, op.headers?.['Idempotency-Key'] || null, op.headers?.['Partner-Id']]);
    const responder = (status, cuerpo) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } });
    if (ruta === '/auth') return responder(200, { access_token: 'tok', expires_in: 86400 });
    if (siigo[`${op.method} ${ruta}`]) return siigo[`${op.method} ${ruta}`](op);
    if (ruta.startsWith('/v1/customers?')) return responder(200, { results: [] });
    if (ruta === '/v1/customers') return responder(201, { id: 'cli-1' });
    if (ruta === '/v1/invoices') return responder(201, { id: 'guid-1', name: 'FV-2-881', total: 230000, stamp: { status: 'Accepted', cufe: 'cufe-abc' } });
    return responder(404, {});
  };
  const env = { VITE_SUPABASE_URL: 'https://x.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'pub', SUPABASE_SECRET_KEY: 'sec', SIIGO_USERNAME: 'u', SIIGO_ACCESS_KEY: 'k', SIIGO_PARTNER_ID: 'Bahia Padel POS!' };
  const h = crearHandlerFacturacion({ env, createClient, fetchImpl });
  const pedir = (body) => h(new Request('http://x/.netlify/functions/facturacion', { method: 'POST', headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  return { pedir, llamadas, guardados };
}

test('enviar: crea el cliente, la factura con idempotencia y guarda el número', async () => {
  const s = simulacion();
  const r = await s.pedir({ accion: 'enviar', cuenta_id: 'c1' });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.cuenta.fe_estado, 'aceptada');
  assert.equal(j.cuenta.fe_numero, 'FV-2-881');
  const factura = s.llamadas.find((l) => l[0] === 'POST' && l[1] === '/v1/invoices');
  assert.equal(factura[2], 'BP3f1c2b9a111142228333944455566677'.slice(0, 30));
  assert.equal(factura[3], 'BahiaPadelPOS', 'Partner-Id sin espacios ni símbolos');
  assert.ok(s.llamadas.some((l) => l[0] === 'POST' && l[1] === '/v1/customers'));
  assert.equal(s.guardados[0].p_cufe, 'cufe-abc');
});

test('enviar: si Siigo rechaza los datos queda en error con el mensaje', async () => {
  const s = simulacion({ siigo: { 'POST /v1/invoices': () => new Response(JSON.stringify({ Status: 400, Errors: [{ Code: 'invalid_payment', Message: 'Medio de pago inválido' }] }), { status: 400 }) } });
  const r = await s.pedir({ accion: 'enviar', cuenta_id: 'c1' });
  assert.equal(r.status, 502);
  const j = await r.json();
  assert.match(j.error, /invalid_payment/);
  assert.equal(s.guardados.at(-1).p_estado, 'error');
});

test('enviar: una factura rechazada por la DIAN se reenvía sin crear otra', async () => {
  const s = simulacion({
    tomar: tomada({ fe_id: 'guid-7' }),
    siigo: {
      'POST /v1/invoices/guid-7/stamp': () => new Response('{}', { status: 200 }),
      'GET /v1/invoices/guid-7': () => new Response(JSON.stringify({ id: 'guid-7', name: 'FV-2-870', stamp: { status: 'Accepted', cufe: 'c7' } }), { status: 200 }),
    },
  });
  const r = await s.pedir({ accion: 'enviar', cuenta_id: 'c1' });
  assert.equal(r.status, 200);
  assert.ok(!s.llamadas.some((l) => l[0] === 'POST' && l[1] === '/v1/invoices'), 'no crea una factura nueva');
  assert.equal(s.guardados[0].p_numero, 'FV-2-870');
});

test('catálogos solo para administrador y sin credenciales explica qué falta', async () => {
  let s = simulacion();
  let r = await s.pedir({ accion: 'catalogos' });
  assert.equal(r.status, 403);
  s = simulacion({ rol: 'admin', siigo: {
    'GET /v1/document-types?type=FV': () => new Response(JSON.stringify([{ id: 24, code: '1', name: 'Factura electrónica', active: true, electronic_type: 'ElectronicInvoice' }])),
    'GET /v1/payment-types?document_type=FV': () => new Response(JSON.stringify([{ id: 5636, name: 'Efectivo', type: 'Cartera', active: true }])),
    'GET /v1/taxes': () => new Response(JSON.stringify([{ id: 13156, name: 'IVA 19%', type: 'IVA', percentage: 19, active: true }])),
    'GET /v1/users?page_size=100': () => new Response(JSON.stringify({ results: [{ id: 629, first_name: 'David', last_name: 'M', active: true }] })),
  } });
  r = await s.pedir({ accion: 'catalogos' });
  const j = await r.json();
  assert.equal(j.documentos[0].id, 24);
  assert.equal(j.vendedores[0].nombre, 'David M');
  assert.equal(j.impuestos[0].porcentaje, 19);
});


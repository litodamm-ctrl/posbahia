// Pruebas del esquema completo sobre Postgres real (PGlite), con el mismo SQL que va a Supabase.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { prepararEsquema, crearRpc, DEMO_USUARIOS } from '../src/backends/pglite-core.js';

const shimSql = readFileSync(new URL('../src/backends/demo-shim.sql', import.meta.url), 'utf8');
const schemaSql = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const [ADMIN, CAJERO] = DEMO_USUARIOS;

async function nuevaBase() {
  const db = await PGlite.create();
  await prepararEsquema(db, { shimSql, schemaSql });
  const { rpc, comoUsuario } = crearRpc(db);
  return { db, rpc, comoUsuario };
}

const rechaza = (p, re) => assert.rejects(p, (e) => { assert.match(e.message, re); return true; });

test('el esquema se puede ejecutar dos veces sin perder datos', async () => {
  const { db, rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(ADMIN.id);
  const cat = await rpc('bpos_catalogo');
  const n = cat.productos.length;
  assert.ok(n > 20);
  await db.exec(schemaSql);
  const cat2 = await rpc('bpos_catalogo');
  assert.equal(cat2.productos.length, n);
  assert.equal(cat2.config.canchas.franjas.length, 4);
});

test('sin sesión no se puede usar el POS', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(null);
  await rechaza(rpc('bpos_estado'), /sesión del POS no es válida/);
  await comoUsuario('00000000-0000-4000-8000-0000000000ff');
  await rechaza(rpc('bpos_estado'), /sesión del POS no es válida/);
});

test('flujo completo de una cuenta de cancha con pagos divididos', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(CAJERO.id);
  const cat = await rpc('bpos_catalogo');
  const prod = (codigo) => cat.productos.find((p) => p.codigo === codigo);

  // Stock inicial para la cerveza (como administrador)
  await comoUsuario(ADMIN.id);
  await rpc('bpos_entrada_stock', { p_producto: prod('BAR-001').id, p_cantidad: 24, p_costo: 3500, p_motivo: 'Compra' });
  await comoUsuario(CAJERO.id);

  let c = await rpc('bpos_abrir_cuenta', { p_nombre: '  Juan   Pérez ', p_doc: '1047' });
  assert.equal(c.nombre, 'Juan Pérez');
  assert.equal(c.cliente_doc, '1047');
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: prod('CAN-001').id, p_cantidad: 1, p_precio: 210000, p_nombre: 'Cancha 1 · 18:00–19:30' });
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: prod('BAR-001').id });
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: prod('BAR-001').id, p_cantidad: 3 });
  assert.equal(c.items.length, 2, 'la cerveza se suma en la misma línea');
  assert.equal(Number(c.items[1].cantidad), 4);
  assert.equal(c.total, 210000 + 4 * 8000);

  // Un producto sin precio libre ignora el precio enviado
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: prod('CAN-020').id, p_precio: 1 });
  assert.equal(c.items.at(-1).precio, 15000);

  await rechaza(rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'nequi', p_monto: 1000 }), /Abre la caja/);
  await rpc('bpos_abrir_turno', { p_base: 200000 });

  const total = c.total; // 257000
  await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'nequi', p_monto: 64250, p_referencia: 'M123' });
  await rechaza(rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'tarjeta', p_monto: total }), /supera el saldo/);
  await rechaza(rpc('bpos_cerrar_cuenta', { p_cuenta: c.id }), /Falta cobrar/);
  c = await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'tarjeta', p_monto: 64250 });
  c = await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'efectivo', p_monto: c.saldo, p_recibido: 150000 });
  assert.equal(c.saldo, 0);
  assert.equal(c.pagos.at(-1).cambio, 150000 - (total - 128500));

  c = await rpc('bpos_cerrar_cuenta', { p_cuenta: c.id, p_cliente_nombre: 'Juan Pérez', p_ref_factura: 'POS-881' });
  assert.equal(c.estado, 'pagada');
  assert.ok(c.numero >= 1);
  assert.equal(c.ref_factura, 'POS-881');
  assert.equal(c.cliente_doc, '1047', 'conserva el documento dado al abrir');

  const cat2 = await rpc('bpos_catalogo');
  assert.equal(Number(cat2.productos.find((p) => p.codigo === 'BAR-001').stock), 20, 'descuenta 4 cervezas');

  const estado = await rpc('bpos_estado');
  assert.equal(estado.cuentas.length, 0);
  assert.equal(estado.yo.rol, 'cajero');

  const res = await rpc('bpos_turno_resumen');
  assert.equal(res.pagos.efectivo, total - 128500);
  assert.equal(res.efectivo_esperado, 200000 + total - 128500);
  assert.equal(res.cuentas_cerradas, 1);
});

test('mover ítems a otra cuenta y dividir una línea', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(CAJERO.id);
  const cat = await rpc('bpos_catalogo');
  const cerveza = cat.productos.find((p) => p.codigo === 'BAR-001');
  const agua = cat.productos.find((p) => p.codigo === 'BAR-010');
  let a = await rpc('bpos_abrir_cuenta', { p_nombre: 'Grupo Ana' });
  a = await rpc('bpos_agregar_item', { p_cuenta: a.id, p_producto: cerveza.id, p_cantidad: 4 });
  a = await rpc('bpos_agregar_item', { p_cuenta: a.id, p_producto: agua.id, p_cantidad: 1 });
  const lineaCerveza = a.items.find((i) => i.producto_id === cerveza.id);
  const r = await rpc('bpos_mover_items', { p_origen: a.id, p_items: [{ id: lineaCerveza.id, cantidad: 1 }], p_nombre: 'Pedro' });
  assert.equal(r.destino.nombre, 'Pedro');
  assert.equal(r.destino.total, 8000);
  assert.equal(r.origen.total, 3 * 8000 + 5000);

  // No se puede dejar el origen con pagos mayores al total
  await rpc('bpos_abrir_turno', { p_base: 0 });
  await rpc('bpos_pagar', { p_cuenta: a.id, p_metodo: 'nequi', p_monto: 29000 });
  await rechaza(rpc('bpos_mover_items', { p_origen: a.id, p_items: [{ id: lineaCerveza.id }], p_destino: r.destino.id }), /ya tiene pagos/);
  await rechaza(rpc('bpos_quitar_item', { p_item: lineaCerveza.id }), /ya tiene pagos/);

  const estado = await rpc('bpos_estado');
  assert.equal(estado.cuentas.length, 2);
});

test('descuentos: el cajero tiene tope, el administrador no', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(CAJERO.id);
  const cat = await rpc('bpos_catalogo');
  const clase = cat.productos.find((p) => p.codigo === 'CAN-010');
  let c = await rpc('bpos_abrir_cuenta', {});
  assert.match(c.nombre, /^Venta rápida \d\d:\d\d$/);
  const otra = await rpc('bpos_abrir_cuenta', {});
  assert.match(otra.nombre, /^Venta rápida \d\d:\d\d( · 2)?$/);
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: clase.id });
  await rechaza(rpc('bpos_descuento', { p_cuenta: c.id, p_monto: 15000 }), /motivo/);
  c = await rpc('bpos_descuento', { p_cuenta: c.id, p_monto: 15000, p_motivo: 'Miembro Elite' });
  assert.equal(c.total, 135000);
  await rechaza(rpc('bpos_descuento', { p_cuenta: c.id, p_monto: 30000, p_motivo: 'amigo' }), /descuento máximo/);
  await comoUsuario(ADMIN.id);
  c = await rpc('bpos_descuento', { p_cuenta: c.id, p_monto: 150000, p_motivo: 'Cortesía' });
  assert.equal(c.total, 0);
  c = await rpc('bpos_propina', { p_cuenta: c.id, p_monto: 0 });
  await rpc('bpos_abrir_turno', { p_base: 0 });
  c = await rpc('bpos_cerrar_cuenta', { p_cuenta: c.id });
  assert.equal(c.estado, 'pagada', 'una cortesía al 100% se puede cerrar sin pagos');
});

test('anulación: el cajero no anula cobradas; el administrador sí y devuelve inventario', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(ADMIN.id);
  const cat = await rpc('bpos_catalogo');
  const bolas = cat.productos.find((p) => p.codigo === 'TIE-001');
  await rpc('bpos_ajustar_stock', { p_producto: bolas.id, p_stock_real: 10, p_motivo: 'Conteo inicial' });
  await rpc('bpos_abrir_turno', { p_base: 50000 });

  await comoUsuario(CAJERO.id);
  let c = await rpc('bpos_abrir_cuenta', { p_nombre: 'Tienda' });
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: bolas.id, p_cantidad: 2 });
  c = await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'efectivo', p_monto: 80000 });
  c = await rpc('bpos_cerrar_cuenta', { p_cuenta: c.id });
  await rechaza(rpc('bpos_anular_cuenta', { p_cuenta: c.id, p_motivo: 'error de cobro' }), /Solo un administrador/);

  await comoUsuario(ADMIN.id);
  let res = await rpc('bpos_turno_resumen');
  assert.equal(res.efectivo_esperado, 130000);
  c = await rpc('bpos_anular_cuenta', { p_cuenta: c.id, p_motivo: 'error de cobro' });
  assert.equal(c.estado, 'anulada');
  res = await rpc('bpos_turno_resumen');
  assert.equal(res.efectivo_esperado, 50000, 'el pago anulado sale del efectivo esperado');
  assert.equal(res.cuentas_anuladas, 1);
  const k = await rpc('bpos_kardex', { p_producto: bolas.id });
  assert.deepEqual(k.map((m) => m.tipo), ['anulacion', 'venta', 'ajuste']);
  assert.equal(Number(k[0].stock_resultante), 10);

  // Cuenta abierta vacía: el cajero sí la puede anular
  await comoUsuario(CAJERO.id);
  const vacia = await rpc('bpos_abrir_cuenta', { p_nombre: 'Error' });
  const an = await rpc('bpos_anular_cuenta', { p_cuenta: vacia.id, p_motivo: 'abierta por error' });
  assert.equal(an.estado, 'anulada');
});

test('caja: salidas, cierre con diferencia e historial', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(CAJERO.id);
  await rpc('bpos_abrir_turno', { p_base: 100000 });
  await rechaza(rpc('bpos_abrir_turno', { p_base: 0 }), /Ya hay una caja abierta/);
  await rechaza(rpc('bpos_mov_caja', { p_tipo: 'salida', p_monto: 150000, p_motivo: 'Hielo' }), /supera el efectivo/);
  let res = await rpc('bpos_mov_caja', { p_tipo: 'salida', p_monto: 20000, p_motivo: 'Hielo' });
  res = await rpc('bpos_mov_caja', { p_tipo: 'entrada', p_monto: 5000, p_motivo: 'Sencillo' });
  assert.equal(res.efectivo_esperado, 85000);
  res = await rpc('bpos_cerrar_turno', { p_contado: 84000, p_notas: 'Faltaron mil' });
  assert.equal(res.diferencia, -1000);
  assert.ok(res.cerrado_en);
  const hist = await rpc('bpos_turnos', { p_limite: 5 });
  assert.equal(hist.length, 1);
  assert.equal(hist[0].efectivo_contado, 84000);
  const estado = await rpc('bpos_estado');
  assert.equal(estado.turno, null);
});

test('reportes e importación solo para administrador', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(CAJERO.id);
  const hoy = new Date(Date.now() - 6 * 3600000).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  await rechaza(rpc('bpos_reporte', { p_desde: hoy, p_hasta: hoy }), /administrador/);
  await rechaza(rpc('bpos_guardar_producto', { p: { nombre: 'X' } }), /administrador/);

  await comoUsuario(ADMIN.id);
  const imp = await rpc('bpos_importar_productos', { p_filas: [
    { codigo: 'SG-1', nombre: 'Club Colombia', categoria: 'Cervezas', precio: '9000', impuesto: 'INC', stock: '48' },
    { codigo: 'BAR-002', nombre: 'Cerveza importada', categoria: 'Cervezas', precio: '13000' },
    { codigo: 'SG-2', nombre: 'Hamburguesa', categoria: 'Cocina', area: 'cafeteria', precio: '32000', impuesto: 'INC' },
  ] });
  assert.deepEqual(imp, { creados: 2, actualizados: 1 });
  const cat = await rpc('bpos_catalogo');
  const club = cat.productos.find((p) => p.codigo === 'SG-1');
  assert.equal(Number(club.stock), 48);
  assert.equal(club.controla_stock, true);
  assert.equal(cat.productos.find((p) => p.codigo === 'BAR-002').precio, 13000);
  assert.equal(cat.categorias.find((c) => c.nombre === 'Cocina').area, 'cafeteria');

  const nuevo = await rpc('bpos_guardar_producto', { p: { codigo: 'BAR-099', nombre: 'Soda', precio: 6000, impuesto: 'INC', impuesto_pct: 8, controla_stock: true, stock_inicial: 12 } });
  assert.equal(Number(nuevo.stock), 12);
  await rechaza(rpc('bpos_guardar_producto', { p: { codigo: 'BAR-099', nombre: 'Otra' } }), /Ya existe/);

  await rpc('bpos_abrir_turno', { p_base: 0 });
  let c = await rpc('bpos_abrir_cuenta', { p_nombre: 'Mesa 3' });
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: club.id, p_cantidad: 2 });
  const canc = cat.productos.find((p) => p.codigo === 'CAN-001');
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: canc.id, p_precio: 100000, p_nombre: 'Cancha 2 · 07:00–08:00' });
  c = await rpc('bpos_propina', { p_cuenta: c.id, p_monto: 11800 });
  c = await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'tarjeta', p_monto: c.saldo });
  await rpc('bpos_cerrar_cuenta', { p_cuenta: c.id });

  const rep = await rpc('bpos_reporte', { p_desde: hoy, p_hasta: hoy });
  assert.equal(rep.cuentas, 1);
  assert.equal(rep.subtotal, 118000);
  assert.equal(rep.propinas, 11800);
  assert.equal(rep.por_metodo.tarjeta, 129800);
  assert.equal(rep.por_area.find((a) => a.area === 'canchas').total, 100000);
  // Solo impoconsumo: la cancha también va con INC 8 %
  assert.equal(rep.impuestos.find((i) => i.impuesto === 'IVA'), undefined);
  const inc = rep.impuestos.find((i) => i.impuesto === 'INC');
  assert.equal(inc.valor, (18000 - Math.round(18000 / 1.08)) + (100000 - Math.round(100000 / 1.08)));
  const det = await rpc('bpos_ventas_detalle', { p_desde: hoy, p_hasta: hoy });
  assert.equal(det.length, 2);
  const cerradas = await rpc('bpos_cuentas_cerradas', { p_desde: hoy, p_hasta: hoy });
  assert.equal(cerradas[0].metodos, 'tarjeta');

  const usuarios = await rpc('bpos_usuarios_lista');
  assert.equal(usuarios.length, 2);
  await rechaza(rpc('bpos_guardar_usuario', { p_user: ADMIN.id, p_nombre: 'David', p_rol: 'cajero', p_activo: true }), /ti mismo/);
  await rpc('bpos_guardar_usuario', { p_user: CAJERO.id, p_nombre: 'Caja', p_rol: 'cajero', p_activo: false });
  await comoUsuario(CAJERO.id);
  await rechaza(rpc('bpos_estado'), /sesión del POS no es válida/);
});

test('cuentas por cliente: una sola pre-cuenta, sin nombres repetidos y factura con el cliente', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(CAJERO.id);
  const cat = await rpc('bpos_catalogo');
  const cerveza = cat.productos.find((p) => p.codigo === 'BAR-001');
  let c = await rpc('bpos_abrir_cuenta', { p_nombre: 'Laura Gómez' });
  await rechaza(rpc('bpos_abrir_cuenta', { p_nombre: 'laura gómez ' }), /Ya hay una cuenta abierta para/);
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: cerveza.id, p_cantidad: 2 });
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: cerveza.id });
  assert.equal(c.items.length, 1, 'todo queda en una sola pre-cuenta');
  assert.equal(Number(c.items[0].cantidad), 3);
  assert.equal(c.precuentas, undefined);

  const otra = await rpc('bpos_abrir_cuenta', { p_nombre: 'Andrés' });
  await rechaza(rpc('bpos_editar_cuenta', { p_cuenta: otra.id, p_nombre: 'Laura Gómez' }), /Ya hay una cuenta abierta/);
  await rechaza(rpc('bpos_mover_items', { p_origen: c.id, p_items: [{ id: c.items[0].id }] }), /nombre del cliente/);

  await rpc('bpos_abrir_turno', { p_base: 0 });
  c = await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'nequi', p_monto: c.saldo });
  c = await rpc('bpos_cerrar_cuenta', { p_cuenta: c.id });
  assert.equal(c.cliente_nombre, 'Laura Gómez');
  const nueva = await rpc('bpos_abrir_cuenta', { p_nombre: 'Laura Gómez' });
  assert.equal(nueva.estado, 'abierta', 'cerrada la cuenta, se puede abrir otra con el mismo nombre');
  const recientes = await rpc('bpos_clientes_recientes');
  assert.ok(recientes.some((x) => x.nombre === 'Laura Gómez'));
});

test('cambiar el valor de una línea: bajarlo pide motivo y queda en el reporte', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(CAJERO.id);
  const cat = await rpc('bpos_catalogo');
  const clase = cat.productos.find((p) => p.codigo === 'CAN-010');
  let c = await rpc('bpos_abrir_cuenta', { p_nombre: 'Sofía' });
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: clase.id });
  const linea = c.items[0];
  await rechaza(rpc('bpos_valor_item', { p_item: linea.id, p_importe: 120000 }), /motivo/);
  c = await rpc('bpos_valor_item', { p_item: linea.id, p_importe: 120000, p_motivo: 'Paquete de 4 clases' });
  assert.equal(c.items[0].importe, 120000);
  assert.equal(c.items[0].importe_lista, 150000);
  assert.equal(c.total, 120000);
  await rechaza(rpc('bpos_cantidad_item', { p_item: linea.id, p_cantidad: 2 }), /valor modificado/);
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: clase.id });
  assert.equal(c.items.length, 2, 'no se mezcla con la línea de valor modificado');
  c = await rpc('bpos_valor_item', { p_item: c.items[1].id, p_importe: 150000 });
  assert.equal(c.items[1].importe_manual, null, 'volver al precio de lista limpia el valor manual');
  await rpc('bpos_abrir_turno', { p_base: 0 });
  c = await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'tarjeta', p_monto: c.saldo });
  c = await rpc('bpos_cerrar_cuenta', { p_cuenta: c.id });
  assert.equal(c.total, 270000);
  await comoUsuario(ADMIN.id);
  const hoy = new Date(Date.now() - 6 * 3600000).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const rep = await rpc('bpos_reporte', { p_desde: hoy, p_hasta: hoy });
  assert.deepEqual(rep.valores_bajados, { n: 1, total: 30000 });
  assert.equal(rep.subtotal, 270000);
});

test('dividir el valor de la cancha entre las pre-cuentas de varios clientes', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(ADMIN.id);
  const cat = await rpc('bpos_catalogo');
  const cancha = cat.productos.find((p) => p.codigo === 'CAN-001');
  const bolas = cat.productos.find((p) => p.codigo === 'TIE-001');
  await rpc('bpos_ajustar_stock', { p_producto: bolas.id, p_stock_real: 10, p_motivo: 'Conteo' });
  await comoUsuario(CAJERO.id);
  let juan = await rpc('bpos_abrir_cuenta', { p_nombre: 'Juan Pérez' });
  let pedro = await rpc('bpos_abrir_cuenta', { p_nombre: 'Pedro Ruiz' });
  juan = await rpc('bpos_agregar_item', { p_cuenta: juan.id, p_producto: cancha.id, p_precio: 210000, p_nombre: 'Cancha 1 · 18:00–19:30' });
  const linea = juan.items[0];

  await rechaza(rpc('bpos_dividir_item', { p_item: linea.id, p_partes: [{ cuenta_id: pedro.id, monto: 210000 }] }), /deben sumar menos/);
  await rechaza(rpc('bpos_dividir_item', { p_item: linea.id, p_partes: [{ cuenta_id: juan.id, monto: 1000 }] }), /ya está incluido/);
  await rechaza(rpc('bpos_dividir_item', { p_item: linea.id, p_partes: [{ cuenta_id: pedro.id, monto: 1000 }, { nombre: 'pedro ruiz', monto: 1000 }] }), /repetido/);

  const r = await rpc('bpos_dividir_item', { p_item: linea.id, p_partes: [
    { cuenta_id: pedro.id, monto: 52500 }, { nombre: 'Ana Torres', monto: 52500 }, { nombre: 'Carlos', monto: 52500 },
  ] });
  assert.equal(r.origen.total, 52500);
  assert.equal(r.destinos.length, 3);
  assert.deepEqual(r.destinos.map((d) => d.nombre), ['Pedro Ruiz', 'Ana Torres', 'Carlos']);
  assert.ok(r.destinos.every((d) => d.total === 52500 && d.items[0].nota === 'Compartido con Juan Pérez'));
  assert.equal(r.origen.items[0].nota, 'Dividido entre 4');
  const estado = await rpc('bpos_estado');
  assert.equal(estado.cuentas.length, 4, 'Ana y Carlos quedaron con su cuenta abierta');
  const cantidades = estado.cuentas.flatMap((c) => c.items).reduce((a, i) => a + Number(i.cantidad), 0);
  assert.equal(Math.round(cantidades * 10000) / 10000, 1);

  // Un tubo de bolas compartido entre 3: el inventario baja exactamente 1 al cerrar las tres cuentas
  juan = await rpc('bpos_agregar_item', { p_cuenta: juan.id, p_producto: bolas.id });
  const tubo = juan.items.find((i) => i.producto_id === bolas.id);
  const r2 = await rpc('bpos_dividir_item', { p_item: tubo.id, p_partes: [{ cuenta_id: pedro.id, monto: 13333 }, { nombre: 'Carlos', monto: 13333 }] });
  assert.equal(r2.origen.items.find((i) => i.producto_id === bolas.id).importe, 13334);
  await rpc('bpos_abrir_turno', { p_base: 0 });
  for (const c of (await rpc('bpos_estado')).cuentas) {
    let x = c;
    if (x.saldo > 0) x = await rpc('bpos_pagar', { p_cuenta: x.id, p_metodo: 'nequi', p_monto: x.saldo });
    await rpc('bpos_cerrar_cuenta', { p_cuenta: x.id });
  }
  const cat2 = await rpc('bpos_catalogo');
  assert.equal(Number(cat2.productos.find((p) => p.id === bolas.id).stock), 9);
  const res = await rpc('bpos_turno_resumen');
  assert.equal(res.total_pagos, 210000 + 40000);
});

test('la caja sigue abierta después de medianoche y la venta de madrugada cuenta en la jornada', async () => {
  const { db, rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(ADMIN.id);
  const cat = await rpc('bpos_catalogo');
  const cerveza = cat.productos.find((p) => p.codigo === 'BAR-001');
  const t = await rpc('bpos_abrir_turno', { p_base: 100000 });
  // La caja se abrió ayer a las 6 pm (hora de Bogotá)
  await db.query(`update bpos_turnos set abierto_en = '2026-12-03 18:00:00-05' where id = $1`, [t.id]);
  const venta = async (nombre, cuando) => {
    let c = await rpc('bpos_abrir_cuenta', { p_nombre: nombre });
    c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: cerveza.id, p_cantidad: 2 });
    c = await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'efectivo', p_monto: c.saldo });
    c = await rpc('bpos_cerrar_cuenta', { p_cuenta: c.id });
    await db.query(`update bpos_cuentas set cerrada_en = $2 where id = $1`, [c.id, cuando]);
  };
  await venta('Noche', '2026-12-03 22:30:00-05');
  await venta('Madrugada', '2026-12-04 01:30:00-05');

  let rep = await rpc('bpos_reporte', { p_desde: '2026-12-03', p_hasta: '2026-12-03' });
  assert.equal(rep.cuentas, 2, 'la venta de la 1:30 am pertenece a la jornada del 3');
  rep = await rpc('bpos_reporte', { p_turno: t.id });
  assert.equal(rep.cuentas, 2);
  assert.equal(rep.turno.numero, t.numero);
  const lista = await rpc('bpos_cuentas_cerradas', { p_turno: t.id });
  assert.equal(lista.length, 2);

  await rpc('bpos_guardar_config', { p_clave: 'jornada_corte', p_valor: '00:00' });
  rep = await rpc('bpos_reporte', { p_desde: '2026-12-03', p_hasta: '2026-12-03' });
  assert.equal(rep.cuentas, 1, 'con corte a medianoche se va al día 4');
  await rechaza(rpc('bpos_guardar_config', { p_clave: 'jornada_corte', p_valor: '6am' }), /HH:MM/);

  // Cierre rápido con conteo por billetes y apertura de la siguiente caja
  const res = await rpc('bpos_turno_resumen');
  assert.equal(res.efectivo_esperado, 132000);
  await rechaza(rpc('bpos_cerrar_turno', { p_contado: 130000, p_base_siguiente: 200000 }), /base de la siguiente caja/);
  const cierre = await rpc('bpos_cerrar_turno', { p_contado: 130000, p_conteo: { 50000: 2, 10000: 3 }, p_base_siguiente: 100000 });
  assert.equal(cierre.diferencia, -2000);
  assert.deepEqual(cierre.conteo, { 50000: 2, 10000: 3 });
  assert.equal(cierre.siguiente.base, 100000);
  const estado = await rpc('bpos_estado');
  assert.equal(estado.turno.id, cierre.siguiente.id);
  assert.equal(estado.turno.base, 100000);
});

test('migración: el esquema nuevo corre sobre una base de la versión 2 con datos', async () => {
  const schemaV2 = readFileSync(new URL('./schema-v2.sql', import.meta.url), 'utf8');
  const db = await PGlite.create();
  await prepararEsquema(db, { shimSql, schemaSql: schemaV2 });
  let { rpc, comoUsuario } = crearRpc(db);
  await comoUsuario(CAJERO.id);
  const cat = await rpc('bpos_catalogo');
  const cerveza = cat.productos.find((p) => p.codigo === 'BAR-001');
  let c = await rpc('bpos_abrir_cuenta', { p_nombre: 'Cliente v2' });
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: cerveza.id, p_cantidad: 2 });
  await rpc('bpos_guardar_precuenta', { p_cuenta: c.id });
  c = (await rpc('bpos_estado')).cuentas[0];
  assert.equal(c.precuentas.length, 1);

  await db.exec(schemaSql);
  ({ rpc, comoUsuario } = crearRpc(db));
  await comoUsuario(CAJERO.id);
  c = (await rpc('bpos_estado')).cuentas[0];
  assert.equal(c.precuentas, undefined);
  assert.equal(c.total, 16000, 'los productos de la pre-cuenta se conservan');
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: cerveza.id });
  assert.equal(Number(c.items[0].cantidad), 3);
  await rechaza(rpc('bpos_guardar_precuenta', { p_cuenta: c.id }), /Función desconocida/);
});

test('registrar usuarios: solo la clave secreta (service_role) puede', async () => {
  const { db } = await nuevaBase();
  await db.query(`insert into auth.users (id, email) values ('00000000-0000-4000-8000-000000000003', 'nuevo@pos')`);
  await db.exec('set role authenticated');
  await assert.rejects(db.query(`select public.bpos__registrar_usuario('00000000-0000-4000-8000-000000000003', 'nuevo', 'Nuevo', 'cajero')`), /permission denied/);
  await db.exec('reset role');
  await db.exec('set role service_role');
  const r = await db.query(`select public.bpos__registrar_usuario('00000000-0000-4000-8000-000000000003', 'Nuevo', 'Mesero nuevo', 'cajero') as r`);
  assert.equal(r.rows[0].r.usuario, 'nuevo');
  await db.exec('reset role');
});

test('facturación electrónica: interruptor, cola de envío y resultado', async () => {
  const { db, rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(ADMIN.id);
  const cat = await rpc('bpos_catalogo');
  assert.equal(cat.config.facturacion.activa, false, 'arranca apagada');
  const cerveza = cat.productos.find((p) => p.codigo === 'BAR-001');
  await rpc('bpos_guardar_producto', { p: { ...cerveza, codigo_siigo: 'CERV01' } });
  await rechaza(rpc('bpos_guardar_config', { p_clave: 'facturacion', p_valor: { activa: true } }), /tipo de documento/);
  await rpc('bpos_abrir_turno', { p_base: 0 });

  const vender = async (nombre, fe) => {
    let c = await rpc('bpos_abrir_cuenta', { p_nombre: nombre, p_doc: '1047382910' });
    c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: cerveza.id, p_cantidad: 2 });
    c = await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'efectivo', p_monto: c.saldo });
    return rpc('bpos_cerrar_cuenta', { p_cuenta: c.id, p_cliente_email: 'Juan@Correo.com ', p_fe: fe ?? null });
  };
  let apagada = await vender('Con la FE apagada');
  assert.equal(apagada.fe_estado, 'no_aplica');
  assert.equal(apagada.cliente_email, 'juan@correo.com');

  const cfg = { ...cat.config.facturacion, activa: true, documento_id: 24, vendedor_id: 629, pagos: { efectivo: 5636 }, impuestos: { 'INC 8': 7081 } };
  await rechaza(rpc('bpos_guardar_config', { p_clave: 'facturacion', p_valor: cfg }), /Datáfono/);
  cfg.pagos.tarjeta = 5637;
  await rpc('bpos_guardar_config', { p_clave: 'facturacion', p_valor: cfg });
  await comoUsuario(CAJERO.id);
  const c = await vender('Juan Pérez', true);
  assert.equal(c.fe_estado, 'pendiente');

  // La función de Netlify (service_role) la toma y guarda el resultado
  await db.exec('set role service_role');
  const tomada = (await db.query(`select public.bpos__fe_tomar($1) as r`, [c.id])).rows[0].r;
  assert.equal(tomada.ya_facturada, false);
  assert.equal(tomada.items[0].codigo_siigo, 'CERV01');
  assert.equal(tomada.config.documento_id, 24);
  await assert.rejects(db.query(`select public.bpos__fe_tomar($1)`, [c.id]), /se está enviando/);
  const r = (await db.query(`select public.bpos__fe_resultado($1, 'aceptada', 'guid-1', 'FV-1-881', 'cufe123') as r`, [c.id])).rows[0].r;
  assert.equal(r.fe_numero, 'FV-1-881');
  assert.equal(r.ref_factura, 'FV-1-881');
  const otra = (await db.query(`select public.bpos__fe_tomar($1) as r`, [c.id])).rows[0].r;
  assert.equal(otra.ya_facturada, true, 'no se factura dos veces');
  await db.exec('reset role');

  // El navegador no puede llamar las funciones internas
  await db.exec('set role authenticated');
  await assert.rejects(db.query(`select public.bpos__fe_resultado($1, 'aceptada')`, [c.id]), /permission denied/);
  await db.exec('reset role');

  // Cuenta cerrada con la FE apagada: solo el admin la manda a facturar
  await rechaza(rpc('bpos_fe_reintentar', { p_cuenta: apagada.id }), /administrador/);
  await comoUsuario(ADMIN.id);
  const re = await rpc('bpos_fe_reintentar', { p_cuenta: apagada.id });
  assert.equal(re.fe_estado, 'pendiente');
  await rechaza(rpc('bpos_fe_reintentar', { p_cuenta: c.id }), /ya tiene factura/);
  const lista = await rpc('bpos_cuentas_cerradas', { p_turno: (await rpc('bpos_estado')).turno.id });
  assert.ok(lista.some((x) => x.fe_numero === 'FV-1-881'));
});

// ---------- v5: historial de cancelaciones ----------
async function cuentaCon(rpc, nombre, productos) {
  const cat = await rpc('bpos_catalogo');
  const prod = (codigo) => cat.productos.find((p) => p.codigo === codigo);
  let c = await rpc('bpos_abrir_cuenta', { p_nombre: nombre });
  for (const [codigo, q] of productos) c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: prod(codigo).id, p_cantidad: q });
  return c;
}

test('cancelar una pre-cuenta sin pagar pide motivo, guarda lo que tenía y sale en el cierre de caja', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(CAJERO.id);
  await rpc('bpos_abrir_turno', { p_base: 100000 });
  const c = await cuentaCon(rpc, 'Mesa del fondo', [['BAR-001', 3], ['CAF-002', 2]]);
  await rechaza(rpc('bpos_anular_cuenta', { p_cuenta: c.id, p_motivo: 'se fue' }), /mínimo 10 letras/);
  const an = await rpc('bpos_anular_cuenta', { p_cuenta: c.id, p_motivo: '  El cliente se fue sin consumir nada ' });
  assert.equal(an.estado, 'anulada');

  const r = await rpc('bpos_turno_resumen');
  assert.equal(r.cancelaciones.length, 1);
  const x = r.cancelaciones[0];
  assert.equal(x.tipo, 'precuenta');
  assert.equal(x.cuenta, 'Mesa del fondo');
  assert.equal(x.valor, c.total);
  assert.equal(x.motivo, 'El cliente se fue sin consumir nada');
  assert.equal(x.por, 'Caja bar');
  assert.deepEqual(x.items.map((i) => [i.nombre, Number(i.cantidad)]), c.items.map((i) => [i.nombre, Number(i.cantidad)]));
  assert.deepEqual(r.cancelaciones_resumen.precuenta, { n: 1, valor: c.total });

  // El cierre guarda el historial de la caja
  const cierre = await rpc('bpos_cerrar_turno', { p_contado: 100000 });
  assert.equal(cierre.cancelaciones.length, 1);
  assert.equal(cierre.cancelaciones_resumen.precuenta.n, 1);

  // El historial por fechas o por caja es del administrador
  await rechaza(rpc('bpos_cancelaciones', { p_turno: cierre.id }), /administrador/);
  await comoUsuario(ADMIN.id);
  const h = await rpc('bpos_cancelaciones', { p_turno: cierre.id });
  assert.equal(h.length, 1);
  assert.equal(h[0].caja, cierre.numero);
  const rep = await rpc('bpos_reporte', { p_turno: cierre.id });
  assert.deepEqual(rep.cancelaciones.precuenta, { n: 1, valor: c.total });
});

test('quitar productos o bajar cantidades de una pre-cuenta no pide motivo ni deja rastro', async () => {
  const { db, rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(CAJERO.id);
  await rpc('bpos_abrir_turno', { p_base: 0 });
  let c = await cuentaCon(rpc, 'Pedro', [['BAR-001', 5], ['CAF-002', 1]]);
  const antes = (await db.query('select count(*)::int as n from public.bpos_auditoria')).rows[0].n;

  c = await rpc('bpos_cantidad_item', { p_item: c.items[0].id, p_cantidad: 2 });
  assert.equal(Number(c.items[0].cantidad), 2);
  await comoUsuario(ADMIN.id);
  c = await rpc('bpos_quitar_item', { p_item: c.items[1].id });
  assert.equal(c.items.length, 1);
  await rechaza(rpc('bpos_quitar_item', { p_item: c.items[0].id, p_motivo: 'x' }), /Parámetro desconocido/);

  const r = await rpc('bpos_turno_resumen');
  assert.equal(r.cancelaciones.length, 0, 'no va al historial ni al cierre');
  const lineas = (await db.query(`select count(*)::int as n from public.bpos_items where cuenta_id = $1`, [c.id])).rows[0].n;
  assert.equal(lineas, 1, 'la línea quitada se borra');
  const aud = (await db.query(`select count(*)::int as n from public.bpos_auditoria where accion in ('quitar_item', 'reducir_item')`)).rows[0].n;
  assert.equal(aud, 0);
  assert.equal((await db.query('select count(*)::int as n from public.bpos_auditoria')).rows[0].n, antes);

  // Cancelar la pre-cuenta completa sí queda en el historial, con lo que tenía en ese momento
  await rpc('bpos_anular_cuenta', { p_cuenta: c.id, p_motivo: 'El cliente se fue sin pagar nada' });
  const x = (await rpc('bpos_turno_resumen')).cancelaciones;
  assert.equal(x.length, 1);
  assert.equal(x[0].valor, 16000);
});

test('lo que se cancela con la caja cerrada entra en el cierre de la siguiente caja', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(CAJERO.id);
  const c = await cuentaCon(rpc, 'Madrugada', [['BAR-001', 2]]);
  await rpc('bpos_anular_cuenta', { p_cuenta: c.id, p_motivo: 'Cuenta repetida por error' });
  const t = await rpc('bpos_abrir_turno', { p_base: 50000 });
  assert.equal(t.cancelaciones.length, 1);
  assert.equal(t.cancelaciones[0].cuenta, 'Madrugada');
  assert.equal(t.cancelaciones[0].valor, 16000);
});

// ---------- v5: clientes ----------
test('clientes: se crean sin duplicar, se buscan y quedan ligados a lo que se factura', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(CAJERO.id);
  const laura = await rpc('bpos_guardar_cliente', { p: {
    nombre: ' Laura ', apellido: 'Gómez  Díaz', documento: '1.047.382.910', telefono: '300 123 4567',
    email: 'Laura@Correo.com', fecha_nacimiento: '1990-05-12' } });
  assert.equal(laura.nombre_completo, 'Laura Gómez Díaz');
  assert.equal(laura.documento, '1047382910');
  assert.equal(laura.telefono, '573001234567');
  assert.equal(laura.email, 'laura@correo.com');
  assert.equal(laura.existia, false);

  // Mismo teléfono = mismo cliente; al facturar solo completa
  const otra = await rpc('bpos_guardar_cliente', { p: { nombre: 'Laura', telefono: '+57 300-123-4567', completar: true } });
  assert.equal(otra.id, laura.id);
  assert.equal(otra.existia, true);
  assert.equal(otra.documento, '1047382910');
  assert.equal(otra.fecha_nacimiento, '1990-05-12');

  const pedro = await rpc('bpos_guardar_cliente', { p: { nombre: 'Pedro', apellido: 'Ruiz', telefono: '3015550000' } });
  await rechaza(rpc('bpos_guardar_cliente', { p: { id: pedro.id, nombre: 'Pedro', documento: '1047382910' } }), /ya es de otro cliente/);
  await rechaza(rpc('bpos_guardar_cliente', { p: { nombre: 'X', email: 'malo@' } }), /correo/);
  await rechaza(rpc('bpos_guardar_cliente', { p: { nombre: 'X', fecha_nacimiento: '2999-01-01' } }), /nacimiento/);
  await rechaza(rpc('bpos_guardar_cliente', { p: { nombre: 'X', telefono: '12' } }), /teléfono/);
  await rechaza(rpc('bpos_guardar_cliente', { p: { nombre: '  ' } }), /nombre/);

  // Búsqueda sin tildes, por teléfono o por cédula
  assert.equal((await rpc('bpos_clientes_buscar', { p_q: 'laura gomez' }))[0].id, laura.id);
  assert.equal((await rpc('bpos_clientes_buscar', { p_q: '1234567' }))[0].id, laura.id);
  assert.equal((await rpc('bpos_clientes_buscar', { p_q: '104738' }))[0].id, laura.id);
  assert.deepEqual(await rpc('bpos_clientes_buscar', { p_q: 'zzz' }), []);

  // Cuenta del cliente: nombre, documento y correo salen de la base
  await rpc('bpos_abrir_turno', { p_base: 0 });
  const cat = await rpc('bpos_catalogo');
  let c = await rpc('bpos_abrir_cuenta', { p_cliente: laura.id });
  assert.equal(c.nombre, 'Laura Gómez Díaz');
  assert.equal(c.cliente_doc, '1047382910');
  assert.equal(c.cliente.id, laura.id);
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: cat.productos.find((p) => p.codigo === 'BAR-001').id, p_cantidad: 2 });
  c = await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'nequi', p_monto: c.saldo });
  c = await rpc('bpos_cerrar_cuenta', { p_cuenta: c.id });
  assert.equal(c.cliente_nombre, 'Laura Gómez Díaz');
  assert.equal(c.cliente_email, 'laura@correo.com');

  // Al facturar a un cliente elegido en el cobro
  let c2 = await rpc('bpos_abrir_cuenta', {});
  c2 = await rpc('bpos_agregar_item', { p_cuenta: c2.id, p_producto: cat.productos.find((p) => p.codigo === 'BAR-001').id });
  c2 = await rpc('bpos_pagar', { p_cuenta: c2.id, p_metodo: 'efectivo', p_monto: c2.saldo });
  c2 = await rpc('bpos_cerrar_cuenta', { p_cuenta: c2.id, p_cliente: pedro.id });
  assert.equal(c2.cliente_nombre, 'Pedro Ruiz');
  assert.equal(c2.cliente_id, pedro.id);

  const lista = await rpc('bpos_clientes');
  const l = lista.clientes.find((x) => x.id === laura.id);
  assert.equal(l.pos_compras, 1);
  assert.equal(l.pos_total, 16000);
  assert.equal(lista.clientes.find((x) => x.id === pedro.id).pos_total, 8000);

  // Editar la cuenta sin cliente lo desliga
  let c3 = await rpc('bpos_abrir_cuenta', { p_cliente: pedro.id });
  c3 = await rpc('bpos_editar_cuenta', { p_cuenta: c3.id, p_nombre: 'Pedro y amigos' });
  assert.equal(c3.cliente_id, null);
});

test('importa clientes del Padel Manager (directorio y reservas pagadas) sin duplicar ni pisar lo del POS', async () => {
  const { db, rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(ADMIN.id);
  await rechaza(rpc('bpos_clientes_importar_pm'), /No encontré la base del Padel Manager/);

  await db.exec(`create table public.kv (key text primary key, value text, updated_at timestamptz default now(), version int default 1)`);
  const slot = (o) => ({ bookingType: 'cancha', ...o });
  const g1 = slot({ groupId: 'g1', name: 'Ana Ruiz', phone: '3001112222', price: 210000, paidAmount: 210000, paymentStatus: 'paid' });
  await db.query('insert into public.kv (key, value) values ($1, $2), ($3, $4), ($5, $6), ($7, $8)', [
    'clientes-directorio', JSON.stringify([
      { nombre: 'Ana', apellido: 'Ruiz', phone: '+57 300 111 2222', email: 'ana@x.co' },
      { nombre: 'Carlos', apellido: 'Vélez', phone: '573002223333', email: '' },
      { nombre: 'Sin', apellido: 'Teléfono', phone: '', email: 's@x.co' },
    ]),
    'cancha:2026-01-10', JSON.stringify({
      '18:00|Cancha 1': g1, '18:30|Cancha 1': g1, '19:00|Cancha 1': g1,
      '07:00|Cancha 2': slot({ groupId: 'g2', name: 'Pedro Pablo León', phone: '3009998888', price: 150000, paymentStatus: 'paid' }),
      '08:00|Cancha 2': slot({ groupId: 'g3', bookingType: 'bloqueo', name: 'Mantenimiento', phone: '3110000000', price: 0 }),
    }),
    'cancha:2099-01-01', JSON.stringify({ '10:00|Cancha 1': slot({ groupId: 'g4', bookingType: 'clase', name: 'Ana Ruiz', phone: '3001112222', price: 100000 }) }),
    'cancha:2026-01-11', '{roto',
  ]);
  // Ana ya estaba en el POS con otro nombre y su cédula
  await rpc('bpos_guardar_cliente', { p: { nombre: 'Ana María', documento: '22333444', telefono: '3001112222' } });

  await comoUsuario(CAJERO.id);
  await rechaza(rpc('bpos_clientes_importar_pm'), /administrador/);
  await comoUsuario(ADMIN.id);
  const r = await rpc('bpos_clientes_importar_pm');
  assert.equal(r.nuevos, 2);
  assert.equal(r.actualizados, 1);
  assert.equal(r.directorio, 2);
  assert.equal(r.solo_reservas, 1);
  assert.equal(r.total, 3);

  const { clientes, importacion } = await rpc('bpos_clientes');
  assert.equal(importacion.nuevos, 2);
  const por = (tel) => clientes.find((k) => k.telefono === tel);
  const ana = por('573001112222');
  assert.equal(ana.nombre, 'Ana María', 'no pisa el nombre del POS');
  assert.equal(ana.apellido, 'Ruiz');
  assert.equal(ana.documento, '22333444');
  assert.equal(ana.email, 'ana@x.co');
  assert.equal(ana.pm_reservas, 1, 'la reserva de 3 bloques cuenta una vez y la futura no');
  assert.equal(ana.pm_facturado, 210000);
  assert.equal(ana.pm_ultima, '2026-01-10');
  const pedro = por('573009998888');
  assert.deepEqual([pedro.nombre, pedro.apellido, pedro.origen, pedro.pm_facturado], ['Pedro', 'Pablo León', 'reserva', 150000]);
  assert.equal(por('573002223333').origen, 'padel_manager');
  assert.equal(por('573110000000'), undefined, 'los bloqueos no son clientes');

  const r2 = await rpc('bpos_clientes_importar_pm');
  assert.equal(r2.nuevos, 0);
  assert.equal(r2.actualizados, 3);
});

test('el catálogo trae los productos más vendidos: por cuentas en que aparecen, sin inactivos', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(ADMIN.id);
  let cat = await rpc('bpos_catalogo');
  assert.deepEqual(cat.mas_vendidos, [], 'sin ventas no hay lista');
  const prod = (codigo) => cat.productos.find((p) => p.codigo === codigo);
  await rpc('bpos_abrir_turno', { p_base: 0 });
  const vender = async (items) => {
    let c = await rpc('bpos_abrir_cuenta', {});
    for (const [codigo, q] of items) c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: prod(codigo).id, p_cantidad: q });
    c = await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'efectivo', p_monto: c.saldo });
    await rpc('bpos_cerrar_cuenta', { p_cuenta: c.id });
  };
  await vender([['BAR-001', 8], ['CAF-002', 1]]);            // jarra: 8 cervezas en una cuenta
  await vender([['CAF-002', 1], ['CAF-010', 1]]);
  await vender([['CAF-002', 2], ['CAF-010', 1], ['BAR-012', 1]]);
  let c = await rpc('bpos_abrir_cuenta', { p_nombre: 'Abierta' });
  await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: prod('BAR-001').id, p_cantidad: 20 }); // sin cobrar: no cuenta
  cat = await rpc('bpos_catalogo');
  const nombres = (l) => l.map((t) => cat.productos.find((p) => p.id === t.id).codigo);
  assert.deepEqual(nombres(cat.mas_vendidos), ['CAF-002', 'CAF-010', 'BAR-001', 'BAR-012']);
  assert.deepEqual([cat.mas_vendidos[0].veces, Number(cat.mas_vendidos[0].unidades)], [3, 4]);

  await rpc('bpos_guardar_producto', { p: { ...prod('CAF-010'), activo: false } });
  cat = await rpc('bpos_catalogo');
  assert.ok(!nombres(cat.mas_vendidos).includes('CAF-010'), 'los inactivos no salen');
});

test('renombrar un usuario cambia con qué entra y su nombre, sin tocar la clave', async () => {
  const { db, rpc, comoUsuario } = await nuevaBase();
  // Lo mínimo de Supabase Auth que toca la función
  await db.exec(`alter table auth.users add column if not exists raw_user_meta_data jsonb, add column if not exists updated_at timestamptz,
                   add column if not exists encrypted_password text;
                 create table if not exists auth.identities (user_id uuid, provider text, identity_data jsonb, updated_at timestamptz);`);
  await db.query(`update auth.users set email = 'caja@pos.bahiapadel.local', encrypted_password = 'hash-x' where id = $1`, [CAJERO.id]);
  await db.query(`insert into auth.identities values ($1, 'email', '{"email":"caja@pos.bahiapadel.local","sub":"x"}', now())`, [CAJERO.id]);
  const r = (await db.query(`select bpos_admin.renombrar_usuario('Caja', 'tania', 'Tania') as r`)).rows[0].r;
  assert.equal(r, 'Usuario caja ahora es tania');
  const u = (await db.query(`select u.email, u.encrypted_password, u.raw_user_meta_data->>'bpos_usuario' as meta, i.identity_data->>'email' as ie,
                                    b.usuario, b.nombre, b.rol
                               from auth.users u join auth.identities i on i.user_id = u.id join public.bpos_usuarios b on b.user_id = u.id
                              where u.id = $1`, [CAJERO.id])).rows[0];
  assert.deepEqual(u, { email: 'tania@pos.bahiapadel.local', encrypted_password: 'hash-x', meta: 'tania', ie: 'tania@pos.bahiapadel.local',
                        usuario: 'tania', nombre: 'Tania', rol: 'cajero' });
  await comoUsuario(CAJERO.id);
  assert.equal((await rpc('bpos_estado')).yo.usuario, 'tania', 'la sesión sigue funcionando');
  await assert.rejects(db.query(`select bpos_admin.renombrar_usuario('tania', 'david')`), /Ya existe el usuario david/);
  await assert.rejects(db.query(`select bpos_admin.renombrar_usuario('tania', 'caja 3')`), /Usuario inválido/);
  await assert.rejects(db.query(`select bpos_admin.renombrar_usuario('nadie', 'otro')`), /No existe el usuario/);
});

test('solo impoconsumo: no se pone IVA a un producto y lo importado con IVA entra como INC 8 %', async () => {
  const { db, rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(ADMIN.id);
  const cat = await rpc('bpos_catalogo');
  assert.ok(cat.productos.every((p) => p.impuesto !== 'IVA'), 'los productos de ejemplo vienen con INC');
  assert.equal(cat.config.impuestos.solo_inc, true);
  await rechaza(rpc('bpos_guardar_producto', { p: { nombre: 'Raqueta', precio: 300000, impuesto: 'IVA', impuesto_pct: 19 } }), /solo cobra impoconsumo: usa INC 8 % o sin/);
  await rpc('bpos_importar_productos', { p_filas: [{ codigo: 'SG-9', nombre: 'Pala Pro', precio: '450000', impuesto: 'IVA', impuesto_pct: '19' }] });
  const pala = (await rpc('bpos_catalogo')).productos.find((p) => p.codigo === 'SG-9');
  assert.deepEqual([pala.impuesto, Number(pala.impuesto_pct)], ['INC', 8]);

  // Con la opción apagada sí se puede usar IVA
  await rpc('bpos_guardar_config', { p_clave: 'impuestos', p_valor: { solo_inc: false } });
  const r = await rpc('bpos_guardar_producto', { p: { nombre: 'Raqueta', precio: 300000, impuesto: 'IVA', impuesto_pct: 19 } });
  assert.equal(r.impuesto, 'IVA');

  // Migración de una base que ya tenía productos con IVA: pasa a INC una sola vez
  await db.query(`update public.bpos_config set valor = '{"solo_inc":true}' where clave = 'impuestos'`);
  await db.exec(schemaSql);
  const despues = (await rpc('bpos_catalogo')).productos.find((p) => p.nombre === 'Raqueta');
  assert.deepEqual([despues.impuesto, Number(despues.impuesto_pct)], ['INC', 8]);
  assert.equal((await rpc('bpos_catalogo')).config.impuestos.migrado_inc, true);

  // Apagado de nuevo, con un producto con IVA: al prenderlo desde Ajustes pasa a INC 8 %
  await rpc('bpos_guardar_config', { p_clave: 'impuestos', p_valor: { solo_inc: false } });
  await rpc('bpos_guardar_producto', { p: { nombre: 'Overgrip', precio: 15000, impuesto: 'IVA', impuesto_pct: 19 } });
  await db.exec(schemaSql);
  assert.equal((await rpc('bpos_catalogo')).productos.find((p) => p.nombre === 'Overgrip').impuesto, 'IVA', 'apagado, correr el esquema no lo cambia');
  let c = await rpc('bpos_abrir_cuenta', { p_nombre: 'Mesa IVA' });
  await rpc('bpos_abrir_turno', { p_base: 0 });
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: (await rpc('bpos_catalogo')).productos.find((p) => p.nombre === 'Overgrip').id, p_cantidad: 1 });
  assert.equal(c.items[0].impuesto, 'IVA');
  const cfg = await rpc('bpos_guardar_config', { p_clave: 'impuestos', p_valor: { solo_inc: true } });
  assert.equal(cfg.impuestos.migrado_inc, true);
  const og = (await rpc('bpos_catalogo')).productos.find((p) => p.nombre === 'Overgrip');
  assert.deepEqual([og.impuesto, Number(og.impuesto_pct), og.precio], ['INC', 8, 15000]);
  assert.equal((await rpc('bpos_estado')).cuentas.find((x) => x.id === c.id).items[0].impuesto, 'INC');
  await rechaza(rpc('bpos_guardar_config', { p_clave: 'impuestos', p_valor: true }), /impuestos inválida/);
});

// ---------- v6: pagos mixtos, turnos de cajero y gastos ----------
test('pago mixto: varios medios en un paso, todo o nada', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(CAJERO.id);
  await rpc('bpos_abrir_turno', { p_base: 50000 });
  let c = await cuentaCon(rpc, 'Mesa 2', [['BAR-001', 10]]); // 80.000
  await rechaza(rpc('bpos_pagar_mixto', { p_cuenta: c.id, p_pagos: [{ metodo: 'efectivo', monto: 50000 }, { metodo: 'nequi', monto: 40000 }] }), /suman \$90\.000 y el saldo es \$80\.000/);
  await rechaza(rpc('bpos_pagar_mixto', { p_cuenta: c.id, p_pagos: [{ metodo: 'efectivo', monto: 10000 }, { metodo: 'efectivo', monto: 10000 }] }), /un solo pago/);
  await rechaza(rpc('bpos_pagar_mixto', { p_cuenta: c.id, p_pagos: [{ metodo: 'nequi', monto: 50000 }, { metodo: 'bitcoin', monto: 30000 }] }), /Medio de pago no válido/);
  assert.equal((await rpc('bpos_estado')).cuentas[0].pagado, 0, 'si uno falla no queda ninguno');
  c = await rpc('bpos_pagar_mixto', { p_cuenta: c.id, p_pagos: [
    { metodo: 'efectivo', monto: 30000, recibido: 50000 }, { metodo: 'nequi', monto: 35000, referencia: '4455' }, { metodo: 'tarjeta', monto: 15000 }] });
  assert.equal(c.saldo, 0);
  assert.deepEqual(c.pagos.map((p) => [p.metodo, p.monto, p.cambio]), [['efectivo', 30000, 20000], ['nequi', 35000, 0], ['tarjeta', 15000, 0]]);
  const r = await rpc('bpos_turno_resumen');
  assert.equal(r.efectivo_esperado, 80000);
});

test('turnos de cajero: cada uno abre y cierra su turno con lo que cobró y el efectivo que entrega', async () => {
  const { db, rpc, comoUsuario } = await nuevaBase();
  // Un segundo cajero
  const SHAIRA = '33333333-3333-3333-3333-333333333333';
  await db.query(`insert into auth.users (id, email) values ($1, 'shaira@pos.bahiapadel.local')`, [SHAIRA]);
  await db.query(`insert into public.bpos_usuarios (user_id, usuario, nombre, rol) values ($1, 'shaira', 'Shaira', 'cajero')`, [SHAIRA]);

  await comoUsuario(CAJERO.id);
  await rechaza(rpc('bpos_abrir_mi_turno', {}), /Abre la caja primero/);
  await rpc('bpos_abrir_turno', { p_base: 100000 });
  let e = await rpc('bpos_estado');
  assert.ok(e.mi_turno, 'quien abre la caja empieza su turno');
  await rechaza(rpc('bpos_abrir_mi_turno', {}), /Ya tienes un turno abierto/);
  let c = await cuentaCon(rpc, 'Mesa 1', [['BAR-001', 5]]); // 40.000
  await rpc('bpos_pagar_mixto', { p_cuenta: c.id, p_pagos: [{ metodo: 'efectivo', monto: 25000 }, { metodo: 'nequi', monto: 15000 }] });
  await rpc('bpos_cerrar_cuenta', { p_cuenta: c.id });
  await rpc('bpos_mov_caja', { p_tipo: 'salida', p_monto: 5000, p_motivo: 'Hielo' });

  // Llega Shaira y recibe la caja contando
  await comoUsuario(SHAIRA);
  const t2 = await rpc('bpos_abrir_mi_turno', { p_contado: 120000 });
  assert.equal(t2.efectivo_inicial, 120000);
  assert.equal(t2.contado_inicial, 120000);
  e = await rpc('bpos_estado');
  assert.deepEqual(e.turnos_abiertos.map((t) => t.cajero), ['Caja bar', 'Shaira']);

  // Tania entrega con conteo (le faltan 2.000)
  await comoUsuario(CAJERO.id);
  await rechaza(rpc('bpos_cerrar_mi_turno', {}), /efectivo/);
  const t1 = await rpc('bpos_cerrar_mi_turno', { p_contado: 118000, p_conteo: { 50000: 2, 10000: 1, 2000: 4 }, p_notas: 'Todo en orden' });
  assert.deepEqual([t1.total_cobrado, t1.efectivo_cobrado, t1.pagos.nequi, t1.cuentas_cerradas, t1.salidas], [40000, 25000, 15000, 1, 5000]);
  assert.deepEqual([t1.efectivo_inicial, t1.efectivo_esperado, t1.efectivo_contado, t1.diferencia], [100000, 120000, 118000, -2000]);
  assert.ok(t1.cerrado_en);
  await rechaza(rpc('bpos_cerrar_mi_turno', { p_contado: 1 }), /No tienes un turno abierto/);

  // Shaira cobra: es suyo; cobrar abre el turno si no lo tenía (Tania vuelve)
  await comoUsuario(SHAIRA);
  c = await cuentaCon(rpc, 'Mesa 5', [['CAF-002', 1]]);
  await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'efectivo', p_monto: c.saldo });
  await rpc('bpos_cerrar_cuenta', { p_cuenta: c.id });
  await comoUsuario(CAJERO.id);
  c = await cuentaCon(rpc, 'Mesa 6', [['CAF-002', 1]]);
  await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'tarjeta', p_monto: c.saldo });
  assert.ok((await rpc('bpos_estado')).mi_turno, 'cobrar sin turno lo abre');

  // El administrador cierra la caja: todos los turnos abiertos se cierran con ella
  await comoUsuario(ADMIN.id);
  await rechaza(rpc('bpos_cerrar_turno_cajero', { p_turno: t2.id }).then(() => rpc('bpos_cerrar_turno_cajero', { p_turno: t2.id })), /ya está cerrado/);
  const cierre = await rpc('bpos_cerrar_turno', { p_contado: 130000 });
  assert.equal(cierre.turnos.length, 3);
  assert.ok(cierre.turnos.every((t) => t.cerrado_en));
  assert.equal(cierre.turnos.find((t) => t.cajero === 'Shaira').efectivo_cobrado, 8000);
  assert.equal((await rpc('bpos_estado')).turnos_abiertos.length, 0);
  // Un cajero no cierra turnos ajenos
  await comoUsuario(CAJERO.id);
  await rechaza(rpc('bpos_cerrar_turno_cajero', { p_turno: t2.id }), /administrador/);
});

test('gastos: nómina, arriendo y demás; si salen de la caja cuadran en el arqueo', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(CAJERO.id);
  await rechaza(rpc('bpos_guardar_gasto', { p: { categoria: 'nomina', descripcion: 'x', valor: 1 } }), /administrador/);
  await comoUsuario(ADMIN.id);
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  await rechaza(rpc('bpos_guardar_gasto', { p: { categoria: 'luz', descripcion: 'x', valor: 1 } }), /categoría/);
  await rechaza(rpc('bpos_guardar_gasto', { p: { categoria: 'nomina', descripcion: '  ', valor: 1 } }), /qué se pagó/);
  await rechaza(rpc('bpos_guardar_gasto', { p: { categoria: 'nomina', descripcion: 'Quincena', valor: 0 } }), /valor/);
  await rechaza(rpc('bpos_guardar_gasto', { p: { categoria: 'proveedores', descripcion: 'Hielo', valor: 20000, medio: 'caja' } }), /caja debe estar abierta/);

  const nomina = await rpc('bpos_guardar_gasto', { p: { fecha: hoy, categoria: 'nomina', descripcion: 'Quincena Tania', beneficiario: 'Tania', valor: 900000, medio: 'transferencia', referencia: 'Bancolombia 123' } });
  assert.equal(nomina.categoria_nombre, 'Nómina');
  await rpc('bpos_guardar_gasto', { p: { categoria: 'arriendo', descripcion: 'Arriendo diciembre', valor: 4500000 } });

  await rpc('bpos_abrir_turno', { p_base: 100000 });
  await rechaza(rpc('bpos_guardar_gasto', { p: { categoria: 'proveedores', descripcion: 'Hielo', valor: 200000, medio: 'caja' } }), /no alcanza/);
  const hielo = await rpc('bpos_guardar_gasto', { p: { categoria: 'proveedores', descripcion: 'Hielo', valor: 20000, medio: 'caja' } });
  assert.equal(hielo.caja_abierta, true);
  let r = await rpc('bpos_turno_resumen');
  assert.equal(r.efectivo_esperado, 80000);
  assert.equal(r.movimientos.at(-1).motivo, 'Gasto · Proveedores y compras: Hielo');
  await rechaza(rpc('bpos_guardar_gasto', { p: { ...hielo, valor: 25000 } }), /anúlalo y regístralo de nuevo/);
  const ed = await rpc('bpos_guardar_gasto', { p: { ...hielo, descripcion: 'Hielo y limones' } });
  assert.equal(ed.descripcion, 'Hielo y limones');

  // Editar uno que no salió de caja
  const n2 = await rpc('bpos_guardar_gasto', { p: { ...nomina, valor: 950000 } });
  assert.equal(n2.valor, 950000);

  // Anular el de caja: el dinero vuelve a la caja
  await rechaza(rpc('bpos_anular_gasto', { p_gasto: hielo.id, p_motivo: 'x' }), /por qué/);
  const an = await rpc('bpos_anular_gasto', { p_gasto: hielo.id, p_motivo: 'Lo pagó el proveedor' });
  assert.equal(an.anulado, true);
  r = await rpc('bpos_turno_resumen');
  assert.equal(r.efectivo_esperado, 100000);

  // Resumen del periodo con ventas
  let c = await cuentaCon(rpc, 'Mesa 1', [['BAR-001', 5]]);
  await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'tarjeta', p_monto: c.saldo });
  await rpc('bpos_cerrar_cuenta', { p_cuenta: c.id });
  const g = await rpc('bpos_gastos', { p_desde: hoy, p_hasta: hoy });
  assert.equal(g.gastos.length, 3, 'nómina, arriendo (sin fecha va a hoy) y el hielo, que se ve anulado');
  assert.equal(g.gastos.filter((x) => x.anulado).length, 1);
  assert.equal(g.total, 950000 + 4500000);
  assert.deepEqual(g.por_categoria, { nomina: 950000, arriendo: 4500000 });
  assert.equal(g.ventas_netas, 40000);
  await rechaza(rpc('bpos_gastos', { p_desde: '2025-01-01', p_hasta: '2026-12-31' }), /400 días/);
});

test('gastos desde la caja: el cajero los registra, salen del efectivo y los ve el administrador', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(CAJERO.id);
  await rechaza(rpc('bpos_gasto_caja', { p: { categoria: 'proveedores', descripcion: 'Hielo', valor: 1000 } }), /Abre la caja/);
  await rpc('bpos_abrir_turno', { p_base: 50000 });
  await rechaza(rpc('bpos_gasto_caja', { p: { categoria: 'nomina', descripcion: 'Quincena', valor: 1000 } }), /categoría/);
  await rechaza(rpc('bpos_gasto_caja', { p: { categoria: 'proveedores', descripcion: ' ', valor: 1000 } }), /qué se pagó/);
  await rechaza(rpc('bpos_gasto_caja', { p: { categoria: 'proveedores', descripcion: 'Hielo', valor: 'x' } }), /valor/);
  await rechaza(rpc('bpos_gasto_caja', { p: { categoria: 'proveedores', descripcion: 'Hielo', valor: 60000 } }), /no alcanza/);
  const r = await rpc('bpos_gasto_caja', { p: { categoria: 'proveedores', descripcion: 'Hielo  y limones', beneficiario: 'Tienda La 30', valor: 18000, referencia: 'Fact. 77' } });
  assert.equal(r.gasto.medio, 'caja');
  assert.equal(r.gasto.descripcion, 'Hielo y limones');
  assert.equal(r.gasto.por, 'Caja bar');
  assert.equal(r.resumen.efectivo_esperado, 32000);
  assert.equal(r.resumen.movimientos.at(-1).motivo, 'Gasto · Proveedores y compras: Hielo y limones');
  // Quedó en su turno de cajero
  const mio = (await rpc('bpos_estado')).mi_turno;
  assert.ok(mio, 'registrar el gasto abre el turno del cajero');
  // El cajero no ve ni anula la lista de gastos; el administrador sí
  await rechaza(rpc('bpos_anular_gasto', { p_gasto: r.gasto.id, p_motivo: 'Equivocado' }), /administrador/);
  await comoUsuario(ADMIN.id);
  const g = await rpc('bpos_gastos', { p_desde: r.gasto.fecha, p_hasta: r.gasto.fecha });
  assert.equal(g.gastos.length, 1);
  assert.equal(g.gastos[0].beneficiario, 'Tienda La 30');
  assert.equal(g.gastos[0].caja_abierta, true);
  await rpc('bpos_anular_gasto', { p_gasto: r.gasto.id, p_motivo: 'Equivocado' });
  assert.equal((await rpc('bpos_turno_resumen')).efectivo_esperado, 50000);
});

// ---------- v7: factura electrónica por cuenta, compras, nómina y resultado ----------
test('factura electrónica: apagada en cada cuenta, salvo que el cliente la pida o pague con datáfono', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(ADMIN.id);
  const cat = await rpc('bpos_catalogo');
  await rpc('bpos_abrir_turno', { p_base: 0 });
  const vender = async (nombre, pagos, fe) => {
    let c = await cuentaCon(rpc, nombre, [['BAR-001', 2]]);
    c = await rpc('bpos_pagar_mixto', { p_cuenta: c.id, p_pagos: pagos(c.saldo) });
    return rpc('bpos_cerrar_cuenta', { p_cuenta: c.id, p_fe: fe });
  };
  // Con el módulo apagado nunca se factura, ni con datáfono
  assert.equal((await vender('Apagada', (v) => [{ metodo: 'tarjeta', monto: v }])).fe_estado, 'no_aplica');
  await rpc('bpos_guardar_config', { p_clave: 'facturacion', p_valor: { ...cat.config.facturacion, activa: true, documento_id: 24, vendedor_id: 629, pagos: { efectivo: 1, tarjeta: 2 }, impuestos: { 'INC 8': 7081 } } });
  await comoUsuario(CAJERO.id);
  assert.equal((await vender('Efectivo', (v) => [{ metodo: 'efectivo', monto: v }])).fe_estado, 'no_aplica', 'por defecto, apagada');
  assert.equal((await vender('Nequi pide FE', (v) => [{ metodo: 'nequi', monto: v }], true)).fe_estado, 'pendiente');
  const dat = await vender('Datáfono', (v) => [{ metodo: 'tarjeta', monto: v }], false);
  assert.equal(dat.fe_estado, 'pendiente', 'con datáfono siempre va factura electrónica');
  assert.equal((await vender('Mixto', (v) => [{ metodo: 'efectivo', monto: v - 5000 }, { metodo: 'tarjeta', monto: 5000 }])).fe_estado, 'pendiente');

  // Pedida desde la pre-cuenta
  let c = await cuentaCon(rpc, 'Pide en la mesa', [['BAR-001', 1]]);
  assert.equal(c.fe_solicitada, false);
  c = await rpc('bpos_cuenta_fe', { p_cuenta: c.id, p_fe: true });
  assert.equal(c.fe_solicitada, true);
  c = await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'efectivo', p_monto: c.saldo });
  assert.equal(c.fe_datafono, false);
  assert.equal((await rpc('bpos_cerrar_cuenta', { p_cuenta: c.id })).fe_estado, 'pendiente');
  c = await cuentaCon(rpc, 'Pago con tarjeta', [['BAR-001', 1]]);
  c = await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'tarjeta', p_monto: c.saldo });
  assert.equal(c.fe_datafono, true);
});

test('compras: la factura del proveedor sube existencias y costo, se paga de contado, de caja o a crédito', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(CAJERO.id);
  await rechaza(rpc('bpos_guardar_compra', { p: { proveedor: 'x', items: [] } }), /administrador/);
  await comoUsuario(ADMIN.id);
  const cat = await rpc('bpos_catalogo');
  const cerveza = cat.productos.find((p) => p.codigo === 'BAR-001');
  const tubo = cat.productos.find((p) => p.codigo === 'TIE-001');
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  await rechaza(rpc('bpos_guardar_compra', { p: { proveedor: ' ', items: [{ descripcion: 'x', cantidad: 1, costo_unit: 1 }] } }), /proveedor/);
  await rechaza(rpc('bpos_guardar_compra', { p: { proveedor: 'Bavaria', items: [] } }), /productos o conceptos/);
  await rechaza(rpc('bpos_guardar_compra', { p: { proveedor: 'Bavaria', items: [{ producto_id: cerveza.id, cantidad: 0, costo_unit: 1 }] } }), /renglón 1/);

  // 2 canastas x 30 a $75.000 + hielo, descuento 10.000, IVA 19.000 → total 159.000
  const f = await rpc('bpos_guardar_compra', { p: {
    fecha: hoy, proveedor: 'Bavaria S.A.', proveedor_nit: '860005224-6', factura: 'FE-9921', medio: 'transferencia', referencia: 'Bancolombia',
    descuento: 10000, impuestos: 19000,
    items: [{ producto_id: cerveza.id, cantidad: 2, empaque: 30, costo_unit: 75000 }, { descripcion: 'Bolsa de hielo', cantidad: 5, costo_unit: 0 }] } });
  assert.deepEqual([f.numero, f.subtotal, f.descuento, f.impuestos, f.total, f.pagada], [1, 150000, 10000, 19000, 159000, true]);
  assert.equal(f.items[0].unidades, 60);
  assert.equal(f.items[0].descripcion, 'Cerveza nacional');
  let p = (await rpc('bpos_catalogo')).productos.find((x) => x.id === cerveza.id);
  assert.equal(Number(p.stock), 60);
  assert.equal(p.costo, Math.round(150000 * 159000 / 150000 / 60), 'costo por cerveza con impuestos y descuento');
  const k = await rpc('bpos_kardex', { p_producto: cerveza.id });
  assert.match(k[0].motivo, /Compra N° 1 · Bavaria/);
  await rechaza(rpc('bpos_guardar_compra', { p: { proveedor: 'bavaria s.a.', factura: 'fe-9921', items: [{ descripcion: 'x', cantidad: 1, costo_unit: 1 }] } }), /ya está registrada \(compra N° 1\)/);

  // De la caja: sale como salida de caja
  await rechaza(rpc('bpos_guardar_compra', { p: { proveedor: 'ODEA', medio: 'caja', items: [{ producto_id: tubo.id, cantidad: 3, costo_unit: 25000 }] } }), /caja debe estar abierta/);
  await rpc('bpos_abrir_turno', { p_base: 100000 });
  const deCaja = await rpc('bpos_guardar_compra', { p: { proveedor: 'ODEA', medio: 'caja', items: [{ producto_id: tubo.id, cantidad: 3, costo_unit: 25000 }] } });
  assert.equal(deCaja.caja_abierta, true);
  assert.equal((await rpc('bpos_turno_resumen')).efectivo_esperado, 25000);
  await rechaza(rpc('bpos_guardar_compra', { p: { proveedor: 'ODEA', medio: 'caja', items: [{ descripcion: 'Pelotas', cantidad: 1, costo_unit: 30000 }] } }), /no alcanza/);

  // A crédito: queda por pagar; luego se paga
  const cred = await rpc('bpos_guardar_compra', { p: { proveedor: 'Postobón', medio: 'credito', vence: hoy, items: [{ descripcion: 'Gaseosas', cantidad: 48, costo_unit: 1500 }] } });
  assert.equal(cred.pagada, false);
  let lista = await rpc('bpos_compras', { p_desde: hoy, p_hasta: hoy });
  assert.equal(lista.total, 159000 + 75000 + 72000);
  assert.equal(lista.por_pagar_total, 72000);
  assert.deepEqual(lista.proveedores.map((x) => x.nombre).sort(), ['Bavaria S.A.', 'ODEA', 'Postobón']);
  const pagada = await rpc('bpos_pagar_compra', { p_compra: cred.id, p_medio: 'transferencia', p_referencia: 'Davivienda 77' });
  assert.deepEqual([pagada.pagada, pagada.pago_medio, pagada.referencia], [true, 'transferencia', 'Davivienda 77']);
  await rechaza(rpc('bpos_pagar_compra', { p_compra: cred.id, p_medio: 'caja' }), /ya está pagada/);

  // Corregir datos de la factura (no los renglones)
  const ed = await rpc('bpos_guardar_compra', { p: { ...f, factura: 'FE-9922', items: undefined } });
  assert.equal(ed.factura, 'FE-9922');
  assert.equal(ed.total, 159000);

  // Anular: devuelve existencias y el dinero a la caja abierta
  await rechaza(rpc('bpos_anular_compra', { p_compra: deCaja.id, p_motivo: 'x' }), /por qué/);
  await rpc('bpos_anular_compra', { p_compra: deCaja.id, p_motivo: 'Llegaron defectuosos' });
  p = (await rpc('bpos_catalogo')).productos.find((x) => x.id === tubo.id);
  assert.equal(Number(p.stock), 0);
  assert.equal((await rpc('bpos_turno_resumen')).efectivo_esperado, 100000);
  lista = await rpc('bpos_compras', { p_desde: hoy, p_hasta: hoy });
  assert.equal(lista.total, 159000 + 72000);
  assert.equal(lista.compras.length, 3);
});

test('nómina desde archivo: revisa sin guardar, registra todo o nada y no repite empleado y periodo', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const fila = (fila, empleado, valor, extra = {}) => ({
    fila, fecha: hoy, descripcion: `Pago de nómina Nov · ${empleado}`, beneficiario: empleado, valor, medio: 'transferencia',
    detalle: { tipo: 'pago', empleado, documento: '1.047-000 01', periodo: 'Noviembre 2026', dias: 30, devengado: valor + 80000, deducciones: 80000 }, ...extra,
  });
  await comoUsuario(CAJERO.id);
  await rechaza(rpc('bpos_guardar_nomina_lote', { p_filas: [fila(2, 'Tania', 900000)] }), /administrador/);
  await comoUsuario(ADMIN.id);
  await rechaza(rpc('bpos_guardar_nomina_lote', { p_filas: [] }), /no trae pagos/);
  await rechaza(rpc('bpos_guardar_nomina_lote', { p_filas: Array(301).fill(fila(2, 'X', 1)) }), /300/);

  const filas = [fila(2, 'Tania', 900000), fila(3, 'Shaira', 850000), fila(4, ' tania ', 100000), fila(5, 'Caja3', 0), fila(6, 'Pago caja', 5000, { medio: 'caja' })];
  let r = await rpc('bpos_guardar_nomina_lote', { p_filas: filas });
  assert.equal(r.registrado, false);
  assert.equal(r.errores, 3);
  const err = Object.fromEntries(r.filas.filter((x) => !x.ok).map((x) => [x.fila, x.error]));
  assert.match(err[4], /Ya está registrado: tania · Noviembre 2026/, 'repetido dentro del mismo archivo');
  assert.match(err[5], /valor/);
  assert.match(err[6], /caja debe estar abierta/);
  assert.equal((await rpc('bpos_gastos', { p_desde: hoy, p_hasta: hoy })).gastos.length, 0, 'revisar no guarda nada');

  // Con errores, registrar tampoco guarda nada
  r = await rpc('bpos_guardar_nomina_lote', { p_filas: filas, p_registrar: true });
  assert.equal(r.registrado, false);
  assert.equal((await rpc('bpos_gastos', { p_desde: hoy, p_hasta: hoy })).gastos.length, 0);

  r = await rpc('bpos_guardar_nomina_lote', { p_filas: filas.slice(0, 2), p_registrar: true });
  assert.equal(r.registrado, true);
  assert.equal(r.total, 1750000);
  const g = await rpc('bpos_gastos', { p_desde: hoy, p_hasta: hoy });
  assert.equal(g.gastos.length, 2);
  const tania = g.gastos.find((x) => x.beneficiario === 'Tania');
  assert.equal(tania.categoria, 'nomina');
  assert.deepEqual(tania.detalle, { tipo: 'pago', empleado: 'Tania', documento: '1047-00001', periodo: 'Noviembre 2026', dias: 30, devengado: 980000, deducciones: 80000 });

  // Subir el mismo archivo otra vez: todo sale repetido
  r = await rpc('bpos_guardar_nomina_lote', { p_filas: filas.slice(0, 2), p_registrar: true });
  assert.equal(r.registrado, false);
  assert.ok(r.filas.every((x) => /Ya está registrado/.test(x.error)));
  // Otro tipo (prima) del mismo periodo sí entra
  r = await rpc('bpos_guardar_nomina_lote', { p_filas: [fila(2, 'Tania', 450000, { detalle: { tipo: 'prestaciones', empleado: 'Tania', periodo: 'Noviembre 2026' } })], p_registrar: true });
  assert.equal(r.registrado, true);
});

test('nómina con detalle y resultado del periodo: ventas sin impoconsumo menos compras y gastos', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(ADMIN.id);
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const n = await rpc('bpos_guardar_gasto', { p: { fecha: hoy, categoria: 'nomina', descripcion: 'Quincena 1-15', valor: 650000, medio: 'transferencia',
    detalle: { tipo: 'pago', empleado: 'Tania Gómez', cargo: 'Cajera', periodo: '1-15 dic', dias: 15, devengado: 712000, deducciones: 62000, otra: 'no' } } });
  assert.deepEqual(n.detalle, { tipo: 'pago', empleado: 'Tania Gómez', cargo: 'Cajera', periodo: '1-15 dic', dias: 15, devengado: 712000, deducciones: 62000 });
  assert.equal(n.beneficiario, 'Tania Gómez');
  await rechaza(rpc('bpos_guardar_gasto', { p: { categoria: 'nomina', descripcion: 'x', valor: 1, detalle: { devengado: 'mucho' } } }), /nómina/);
  const otro = await rpc('bpos_guardar_gasto', { p: { categoria: 'servicios', descripcion: 'Luz', valor: 300000, detalle: { empleado: 'x' } } });
  assert.equal(otro.detalle, null, 'el detalle es solo para nómina');

  await rpc('bpos_abrir_turno', { p_base: 0 });
  const c = await cuentaCon(rpc, 'Mesa 1', [['BAR-001', 27]]); // 216.000 con INC
  await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'tarjeta', p_monto: c.saldo });
  await rpc('bpos_cerrar_cuenta', { p_cuenta: c.id });
  await rpc('bpos_guardar_compra', { p: { proveedor: 'Bavaria', medio: 'credito', items: [{ descripcion: 'Cerveza', cantidad: 1, costo_unit: 100000 }] } });
  const r = await rpc('bpos_resultado', { p_desde: hoy, p_hasta: hoy });
  const inc = 216000 - Math.round(216000 / 1.08);
  assert.deepEqual([r.ventas, r.impoconsumo, r.impuestos, r.ventas_sin_impuestos], [216000, inc, inc, 216000 - inc]);
  assert.deepEqual([r.compras, r.gastos, r.gastos_por_categoria.nomina], [100000, 950000, 650000]);
  assert.equal(r.resultado, 216000 - inc - 100000 - 950000);
  assert.equal(r.por_pagar_total, 100000);
  assert.deepEqual(r.por_mes, []);
  const larga = await rpc('bpos_resultado', { p_desde: '2026-10-15', p_hasta: '2026-12-31' });
  assert.deepEqual(larga.por_mes.map((m) => [m.desde, m.hasta]), [['2026-10-15', '2026-10-31'], ['2026-11-01', '2026-11-30'], ['2026-12-01', '2026-12-31']]);
  const turnos = await rpc('bpos_turnos_cajero', { p_desde: hoy, p_hasta: hoy });
  assert.equal(turnos.length, 1);
});

// ---------- Ventas sin conexión ----------
test('ventas sin conexión: cobradas se cierran en la caja, sin cobrar se suman a la cuenta y no se suben dos veces', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(ADMIN.id);
  const cat = await rpc('bpos_catalogo');
  const prod = (codigo) => cat.productos.find((p) => p.codigo === codigo);
  await rpc('bpos_entrada_stock', { p_producto: prod('BAR-001').id, p_cantidad: 50, p_costo: 3500, p_motivo: 'Compra' });
  await comoUsuario(CAJERO.id);
  const id = () => crypto.randomUUID();
  const cerveza = (cantidad, precio = 8000) => ({ producto_id: prod('BAR-001').id, nombre: 'Cerveza nacional', precio, cantidad });
  const venta = { id: id(), numero_local: 'SC-AB1-0001', nombre: 'Mesa 4', hecha_en: new Date().toISOString(), hecha_por: 'Tania',
    cobrada: true, propina: 2400, pago: { metodo: 'efectivo', monto: 26400, recibido: 30000 }, items: [cerveza(3)] };
  await rechaza(rpc('bpos_venta_sin_conexion', { p: venta }), /Abre la caja/);
  await rpc('bpos_abrir_turno', { p_base: 100000 });
  await rechaza(rpc('bpos_venta_sin_conexion', { p: { ...venta, id: 'x' } }), /inválida/);
  await rechaza(rpc('bpos_venta_sin_conexion', { p: { ...venta, items: [] } }), /no tiene productos/);
  await rechaza(rpc('bpos_venta_sin_conexion', { p: { ...venta, pago: { metodo: 'bitcoin', monto: 26400 } } }), /Medio de pago/);
  await rechaza(rpc('bpos_venta_sin_conexion', { p: { ...venta, pago: { metodo: 'efectivo', monto: 20000 } } }), /no coincide/);

  // Ya hay una cuenta abierta «Mesa 4»: la cobrada no choca con ella
  let abierta = await cuentaCon(rpc, 'Mesa 4', [['BAR-001', 1]]);
  let r = await rpc('bpos_venta_sin_conexion', { p: venta });
  assert.equal(r.ya_estaba, false);
  assert.equal(r.cuenta.estado, 'pagada');
  assert.equal(r.cuenta.nombre, 'Mesa 4 · sin conexión');
  assert.equal(r.cuenta.total, 26400);
  assert.equal(r.cuenta.propina, 2400);
  assert.match(r.cuenta.notas, /^Venta sin conexión SC-AB1-0001 · \d\d\/\d\d \d\d:\d\d · Tania$/);
  assert.ok(r.cuenta.numero > 0, 'lleva consecutivo');
  const res = await rpc('bpos_turno_resumen');
  assert.equal(res.efectivo_esperado, 100000 + 26400);
  const kardex = await rpc('bpos_catalogo');
  assert.equal(Number(kardex.productos.find((p) => p.codigo === 'BAR-001').stock), 47);

  // Subirla otra vez no duplica
  const again = await rpc('bpos_venta_sin_conexion', { p: venta });
  assert.equal(again.ya_estaba, true);
  assert.equal(again.cuenta.id, r.cuenta.id);
  assert.equal((await rpc('bpos_turno_resumen')).efectivo_esperado, 126400);

  // Sin cobrar: se suma a la cuenta abierta del mismo nombre (sin importar mayúsculas)
  r = await rpc('bpos_venta_sin_conexion', { p: { id: id(), numero_local: 'SC-AB1-0002', nombre: ' mesa  4 ', cobrada: false, items: [cerveza(2), { producto_id: 'no-existe', nombre: 'Empanada', precio: 3000, cantidad: 2 }] } });
  assert.equal(r.cuenta.id, abierta.id);
  assert.equal(r.cuenta.estado, 'abierta');
  assert.equal(r.cuenta.total, 8000 + 16000 + 6000);
  assert.equal(r.cuenta.items.filter((i) => i.nota === 'Sin conexión SC-AB1-0002').length, 2);
  // Sin cobrar y sin cuenta: se abre
  r = await rpc('bpos_venta_sin_conexion', { p: { id: id(), nombre: 'Andrés', cobrada: false, items: [cerveza(1)] } });
  assert.equal(r.cuenta.nombre, 'Andrés');
  assert.equal(r.cuenta.estado, 'abierta');
  // Una hora fuera de la caja (reloj del equipo mal) queda con la hora de subida
  r = await rpc('bpos_venta_sin_conexion', { p: { ...venta, id: id(), nombre: '', hecha_en: '2020-01-01T00:00:00Z', propina: 0, pago: { metodo: 'tarjeta', monto: 24000 } } });
  assert.equal(r.cuenta.nombre, 'Venta sin conexión');
  assert.ok(Date.now() - new Date(r.cuenta.cerrada_en).getTime() < 60000);
});

test('sin conexión: las pre-cuentas abiertas se cierran con lo que tenían y lo agregado, y avisan si cambiaron en otro equipo', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(ADMIN.id);
  const cat = await rpc('bpos_catalogo');
  const cerv = cat.productos.find((p) => p.codigo === 'BAR-001');
  await rpc('bpos_entrada_stock', { p_producto: cerv.id, p_cantidad: 50, p_costo: 3500, p_motivo: 'Compra' });
  await comoUsuario(CAJERO.id);
  await rpc('bpos_abrir_turno', { p_base: 50000 });
  const id = () => crypto.randomUUID();
  const precio = Number(cerv.precio);
  const nueva = (q = 1) => ({ producto_id: cerv.id, nombre: cerv.nombre, precio, cantidad: q });
  const sc = (c, extra) => ({ id: id(), numero_local: 'SC-ZZ9-0001', nombre: c.nombre, cuenta_id: c.id, hecha_en: new Date().toISOString(), hecha_por: 'Tania', ...extra });

  // 1. Mesa 7 tenía 2 cervezas; sin conexión le suman 1 y la cobran mixto
  const m7 = await cuentaCon(rpc, 'Mesa 7', [['BAR-001', 2]]);
  const debe7 = m7.total + precio;
  let r = await rpc('bpos_venta_sin_conexion', { p: sc(m7, { cobrada: true, propina: null, items: [nueva()],
    pagos: [{ metodo: 'efectivo', monto: debe7 - 10000, recibido: debe7 - 10000 }, { metodo: 'nequi', monto: 10000, referencia: '1234' }] }) });
  assert.equal(r.existente, true);
  assert.equal(r.quedo_abierta, false);
  assert.equal(r.cuenta.id, m7.id, 'se cierra la misma pre-cuenta');
  assert.equal(r.cuenta.estado, 'pagada');
  assert.equal(r.cuenta.nombre, 'Mesa 7');
  assert.equal(r.cuenta.total, debe7);
  assert.deepEqual(r.cuenta.items.map((i) => [Number(i.cantidad), i.nota || null]), [[2, null], [1, 'Sin conexión SC-ZZ9-0001']]);
  assert.deepEqual(r.cuenta.pagos.map((p) => p.metodo).sort(), ['efectivo', 'nequi']);
  assert.equal(r.cuenta.fe_estado, 'no_aplica');
  assert.equal(Number((await rpc('bpos_catalogo')).productos.find((p) => p.codigo === 'BAR-001').stock), 47);

  // 2. Solo se cobró (sin agregar nada) y ya tenía un abono hecho antes de caer el internet
  let m6 = await cuentaCon(rpc, 'Mesa 6', [['BAR-001', 3]]);
  m6 = await rpc('bpos_pagar', { p_cuenta: m6.id, p_metodo: 'efectivo', p_monto: 5000 });
  r = await rpc('bpos_venta_sin_conexion', { p: sc(m6, { cobrada: true, propina: null, items: [], pagos: [{ metodo: 'tarjeta', monto: m6.saldo }] }) });
  assert.equal(r.cuenta.estado, 'pagada');
  assert.equal(r.cuenta.pagado, m6.total);

  // 3. La cerraron en otro equipo: conflicto, y el admin la registra como venta aparte
  const m8 = await cuentaCon(rpc, 'Mesa 8', [['BAR-001', 1]]);
  await rpc('bpos_pagar', { p_cuenta: m8.id, p_metodo: 'efectivo', p_monto: m8.saldo });
  await rpc('bpos_cerrar_cuenta', { p_cuenta: m8.id });
  const p8 = sc(m8, { cobrada: true, propina: null, items: [], pagos: [{ metodo: 'efectivo', monto: m8.total }] });
  await rechaza(rpc('bpos_venta_sin_conexion', { p: p8 }), /^Conflicto: la cuenta «Mesa 8» ya no estaba abierta/);
  r = await rpc('bpos_venta_sin_conexion', { p: { ...p8, aparte: true, items: [{ producto_id: null, nombre: 'Cobro sin conexión de «Mesa 8»', precio: m8.total, cantidad: 1 }] } });
  assert.notEqual(r.cuenta.id, m8.id);
  assert.equal(r.cuenta.estado, 'pagada');
  assert.equal(r.cuenta.total, m8.total);

  // 4. En otro equipo le sumaron consumo: se registra lo cobrado y queda abierta con el resto
  const m9 = await cuentaCon(rpc, 'Mesa 9', [['BAR-001', 1]]);
  const cobrado9 = m9.saldo;
  await rpc('bpos_agregar_item', { p_cuenta: m9.id, p_producto: cerv.id, p_cantidad: 1 });
  r = await rpc('bpos_venta_sin_conexion', { p: sc(m9, { cobrada: true, propina: null, items: [], pagos: [{ metodo: 'efectivo', monto: cobrado9 }], fe: true }) });
  assert.equal(r.quedo_abierta, true);
  assert.equal(r.cuenta.estado, 'abierta');
  assert.equal(r.cuenta.saldo, precio);
  assert.equal(r.cuenta.fe_solicitada, true, 'el cliente pidió factura: queda marcada');

  // 5. En otro equipo ya le cobraron una parte: no se cobra dos veces
  let m10 = await cuentaCon(rpc, 'Mesa 10', [['BAR-001', 2]]);
  const saldo10 = m10.saldo;
  await rpc('bpos_pagar', { p_cuenta: m10.id, p_metodo: 'efectivo', p_monto: 5000 });
  await rechaza(rpc('bpos_venta_sin_conexion', { p: sc(m10, { cobrada: true, propina: null, items: [], pagos: [{ metodo: 'efectivo', monto: saldo10 }] }) }),
    /^Conflicto: «Mesa 10» cambió en otro equipo/);
  m10 = await rpc('bpos_cuenta', { p_cuenta: m10.id });
  assert.equal(m10.estado, 'abierta', 'el intento fallido no deja nada a medias');
  assert.equal(m10.pagado, 5000);

  // 6. Sin cobrar: lo agregado sin conexión se suma a su pre-cuenta
  const m11 = await cuentaCon(rpc, 'Mesa 11', [['BAR-001', 1]]);
  r = await rpc('bpos_venta_sin_conexion', { p: sc(m11, { cobrada: false, items: [nueva(2)] }) });
  assert.equal(r.cuenta.id, m11.id);
  assert.equal(r.cuenta.estado, 'abierta');
  assert.equal(r.cuenta.total, m11.total + 2 * precio);
});

test('sin conexión con factura electrónica: apagada por defecto, siempre con datáfono, y a mano si el cliente la pide', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(ADMIN.id);
  const cat = await rpc('bpos_catalogo');
  const cerv = cat.productos.find((p) => p.codigo === 'BAR-001');
  await rpc('bpos_guardar_config', { p_clave: 'facturacion', p_valor: { ...cat.config.facturacion, activa: true, documento_id: 24, vendedor_id: 629, pagos: { efectivo: 1, tarjeta: 2 }, impuestos: { 'INC 8': 7081 } } });
  await comoUsuario(CAJERO.id);
  await rpc('bpos_abrir_turno', { p_base: 0 });
  const precio = Number(cerv.precio);
  const venta = (extra) => ({ id: crypto.randomUUID(), nombre: 'Barra', hecha_en: new Date().toISOString(), cobrada: true, propina: 0,
    items: [{ producto_id: cerv.id, nombre: cerv.nombre, precio, cantidad: 1 }], pagos: [{ metodo: 'efectivo', monto: precio }], ...extra });

  let r = await rpc('bpos_venta_sin_conexion', { p: venta() });
  assert.equal(r.cuenta.fe_estado, 'no_aplica', 'por defecto, apagada');
  r = await rpc('bpos_venta_sin_conexion', { p: venta({ fe: false, pagos: [{ metodo: 'tarjeta', monto: precio }] }) });
  assert.equal(r.cuenta.fe_estado, 'pendiente', 'con datáfono siempre');
  r = await rpc('bpos_venta_sin_conexion', { p: venta({ fe: true, cliente_nombre: 'Laura Gómez', cliente_doc: '1047382910', cliente_email: 'Laura@Correo.com' }) });
  assert.equal(r.cuenta.fe_estado, 'pendiente', 'el cliente la pidió');
  assert.equal(r.cuenta.cliente_doc, '1047382910');
  assert.equal(r.cuenta.cliente_nombre, 'Laura Gómez');
  assert.equal(r.cuenta.cliente_email, 'laura@correo.com');

  // Pre-cuenta en la que el cliente pidió factura antes de caer el internet; sin conexión no se cambia: sigue pedida
  let c = await cuentaCon(rpc, 'Mesa FE', [['BAR-001', 1]]);
  c = await rpc('bpos_cuenta_fe', { p_cuenta: c.id, p_fe: true });
  r = await rpc('bpos_venta_sin_conexion', { p: { id: crypto.randomUUID(), nombre: c.nombre, cuenta_id: c.id, cobrada: true, propina: null, items: [], fe: null, pagos: [{ metodo: 'efectivo', monto: c.saldo }] } });
  assert.equal(r.cuenta.fe_estado, 'pendiente');
  // …y si sin conexión la apagaron (no pagó con datáfono), no va
  c = await cuentaCon(rpc, 'Mesa sin FE', [['BAR-001', 1]]);
  c = await rpc('bpos_cuenta_fe', { p_cuenta: c.id, p_fe: true });
  r = await rpc('bpos_venta_sin_conexion', { p: { id: crypto.randomUUID(), nombre: c.nombre, cuenta_id: c.id, cobrada: true, propina: null, items: [], fe: false, pagos: [{ metodo: 'efectivo', monto: c.saldo }] } });
  assert.equal(r.cuenta.fe_estado, 'no_aplica');
});

test('histórico de Siigo: importa las facturas sin duplicar, suma los clientes nuevos y da reportes por día, turno y vendedor', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  const f = (n, fecha, extra = {}) => ({
    comprobante: `FV-4-${n}`, turno: 10, fecha, tipo: 'Factura de venta', estado: 'Aprobado', cliente_doc: '222222222222',
    cliente_nombre: 'Consumidor Final', vendedor: 'Tania  De La Hoz', caja: 'Caja principal',
    efectivo: 0, tarjetas: 0, pagos_linea: 0, otros: 0, credito: 0, devoluciones: 0, total: 0, ...extra,
  });
  const filas = [
    f(1, '2026-01-11T14:20:00-05:00', { efectivo: 12000, total: 12000 }),
    f(2, '2026-01-11T23:50:00-05:00', { tarjetas: 50000.5, total: 50000.5, cliente_doc: '43028637', cliente_nombre: 'tomas capria' }),
    f(3, '2026-01-12T00:10:00-05:00', { turno: 11, efectivo: 10000, tarjetas: 5000, total: 15000, vendedor: 'Shaira' }),
    f(4, '2026-01-12T09:00:00-05:00', { turno: 11, credito: 7000, total: 7000, estado: 'Rechazado', cliente_doc: '901618944', cliente_nombre: 'Vadar sas', vendedor: 'Shaira' }),
    { ...f(1, '2026-03-04T07:39:00-05:00', { otros: 9000, total: 9000 }), comprobante: 'FV-2-1', tipo: 'Doc. de ingreso', estado: 'Guardado' },
    f(5, '2026-01-12T10:00:00-05:00', { turno: 11, efectivo: 1000, total: 1000, cliente_doc: '1', cliente_nombre: 'Cliente Ejemplo' }),
  ];
  // Vadar ya estaba con el dígito de verificación: no se repite
  await comoUsuario(ADMIN.id);
  await rpc('bpos_guardar_cliente', { p: { nombre: 'Vadar SAS', documento: '901618944-1' } });

  await comoUsuario(CAJERO.id);
  await rechaza(rpc('bpos_siigo_importar', { p_filas: filas }), /administrador/);
  await rechaza(rpc('bpos_siigo_reporte', {}), /administrador/);
  await rechaza(rpc('bpos_siigo_facturas', {}), /administrador/);
  await comoUsuario(ADMIN.id);
  await rechaza(rpc('bpos_siigo_importar', { p_filas: [] }), /No hay facturas/);
  await rechaza(rpc('bpos_siigo_importar', { p_filas: [{ ...filas[0], comprobante: 'Total General' }] }), /no tiene número, fecha o total/);
  await rechaza(rpc('bpos_siigo_importar', { p_filas: [{ ...filas[0], fecha: '06/12/2026' }] }), /FV-4-1 no tiene número, fecha o total/);

  let r = await rpc('bpos_siigo_importar', { p_filas: filas });
  assert.deepEqual([r.recibidas, r.nuevas, r.actualizadas, r.sin_cambios, r.clientes_nuevos, r.total_facturas], [6, 6, 0, 0, 1, 6]);
  assert.equal(Number(r.total), 12000 + 50000.5 + 15000 + 7000 + 9000 + 1000);

  // El mismo archivo otra vez no duplica; si Siigo cambió una factura, se actualiza
  r = await rpc('bpos_siigo_importar', { p_filas: filas });
  assert.deepEqual([r.nuevas, r.actualizadas, r.sin_cambios, r.clientes_nuevos, r.total_facturas], [0, 0, 6, 0, 6]);
  r = await rpc('bpos_siigo_importar', { p_filas: [{ ...filas[3], estado: 'Aprobado' }, f(6, '2026-01-13T12:00:00-05:00', { turno: 12, efectivo: 3000, total: 3000 })] });
  assert.deepEqual([r.nuevas, r.actualizadas, r.sin_cambios, r.total_facturas], [1, 1, 0, 7]);

  const { clientes } = await rpc('bpos_clientes');
  const tomas = clientes.find((k) => k.documento === '43028637');
  assert.deepEqual([tomas.nombre, tomas.origen], ['Tomas Capria', 'siigo']);
  assert.equal(clientes.filter((k) => (k.documento || '').startsWith('901618944')).length, 1);
  assert.equal(clientes.find((k) => k.documento === '222222222222'), undefined, 'el consumidor final no es cliente');
  assert.equal(clientes.find((k) => k.documento === '1'), undefined);

  const rep = await rpc('bpos_siigo_reporte', {});
  assert.equal(rep.hay_datos, true);
  assert.equal(rep.facturas, 7);
  assert.equal(Number(rep.efectivo), 12000 + 10000 + 1000 + 3000);
  assert.equal(Number(rep.tarjetas), 55000.5);
  assert.equal(rep.turnos, 3);
  // Por día en hora de Colombia: la de las 23:50 es del 11 y la de las 00:10, del 12
  const dia = Object.fromEntries(rep.por_dia.map((d) => [d.dia, d]));
  assert.equal(dia['2026-01-11'].facturas, 2);
  assert.equal(dia['2026-01-12'].facturas, 3);
  const t11 = rep.por_turno.find((t) => t.turno === 11);
  assert.deepEqual([t11.facturas, Number(t11.total), t11.vendedores], [3, 23000, ['Shaira', 'Tania De La Hoz']], 'quien más vendió en el turno, primero');
  assert.equal(rep.por_turno[0].turno, 12, 'el turno más reciente primero');
  assert.equal(rep.por_mes.length, 2);
  assert.equal(rep.por_vendedor.find((v) => v.vendedor === 'Tania De La Hoz').facturas, 5, 'los espacios dobles del nombre se juntan');
  assert.ok(rep.por_tipo.some((t) => t.tipo === 'Doc. de ingreso' && t.estado === 'Guardado'));

  const enero = await rpc('bpos_siigo_reporte', { p_desde: '2026-01-12', p_hasta: '2026-01-12' });
  assert.equal(enero.facturas, 3);
  assert.equal(enero.total_facturas, 7, 'el total guardado no depende del periodo');

  // Facturas: por número, por documento, por nombre (sin tildes) y por turno
  let b = await rpc('bpos_siigo_facturas', { p_q: '3' });
  assert.deepEqual(b.filas.map((x) => x.comprobante), ['FV-4-3']);
  b = await rpc('bpos_siigo_facturas', { p_q: 'fv-2-1' });
  assert.deepEqual(b.filas.map((x) => x.comprobante), ['FV-2-1']);
  b = await rpc('bpos_siigo_facturas', { p_q: '4302' });
  assert.deepEqual(b.filas.map((x) => x.comprobante), ['FV-4-2']);
  b = await rpc('bpos_siigo_facturas', { p_q: 'Tomás' });
  assert.deepEqual(b.filas.map((x) => x.comprobante), ['FV-4-2']);
  b = await rpc('bpos_siigo_facturas', { p_turno: 11, p_limite: 2 });
  assert.equal(b.encontradas, 3);
  assert.equal(Number(b.total), 23000);
  assert.deepEqual(b.filas.map((x) => x.comprobante), ['FV-4-5', 'FV-4-4'], 'la más reciente primero, hasta el límite');
  assert.equal(b.filas[0].importado_por, undefined);

  // El resumen del periodo suma las ventas de Siigo; sin el libro auxiliar no hay impuestos ni propinas
  let res = await rpc('bpos_resultado', { p_desde: '2026-01-01', p_hasta: '2026-01-31' });
  const siigoEnero = Math.round(12000 + 50000.5 + 15000 + 7000 + 1000 + 3000);
  assert.deepEqual([res.siigo.facturas, res.siigo.ventas, res.siigo.impoconsumo, res.siigo.sin_contable], [6, siigoEnero, 0, 6]);
  assert.equal(res.ventas, siigoEnero);
  // Con la contabilidad de Siigo Nube: impuestos reales y la propina sale de las ventas
  await comoUsuario(CAJERO.id);
  await rechaza(rpc('bpos_siigo_importar_contable', { p_filas: [{ comprobante: 'FV-4-2', fecha: '2026-01-11' }] }), /administrador/);
  await comoUsuario(ADMIN.id);
  const c = await rpc('bpos_siigo_importar_contable', { p_filas: [
    { comprobante: 'fv-4-2', fecha: '2026-01-11', base_productos: 42593, base_servicios: 0, inc: 3407.5, iva: 0, propina: 4000, descuentos: 0 },
    { comprobante: 'FV-4-3', fecha: '2026-01-12', base_productos: 0, base_servicios: 15000, inc: 0, iva: 0, propina: 0, descuentos: 0 },
  ] });
  assert.equal(c.guardadas, 2);
  res = await rpc('bpos_resultado', { p_desde: '2026-01-01', p_hasta: '2026-01-31' });
  assert.deepEqual([res.siigo.ventas, res.siigo.propinas, res.siigo.impoconsumo, res.siigo.sin_contable], [siigoEnero - 4000, 4000, 3408, 4]);
  assert.equal(res.ventas_sin_impuestos, siigoEnero - 4000 - 3408);
  assert.equal(res.resultado, siigoEnero - 4000 - 3408);
  const rc = await rpc('bpos_siigo_reporte', { p_desde: '2026-01-01', p_hasta: '2026-01-31' });
  assert.deepEqual([rc.con_contable, Number(rc.inc), Number(rc.propinas), Number(rc.base_servicios)], [2, 3407.5, 4000, 15000]);
  assert.deepEqual(res.siigo.por_metodo, { efectivo: 26000, tarjetas: 55001, credito: 7000 });
  const marzo = await rpc('bpos_resultado', { p_desde: '2026-03-01', p_hasta: '2026-03-31' });
  assert.equal(marzo.siigo.ventas, 9000);
});

test('Siigo Nube: compras y gastos se importan sin mover inventario ni caja, sin duplicar, y las no pagadas quedan por pagar', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(ADMIN.id);
  const cat = await rpc('bpos_catalogo');
  const stockAntes = cat.productos.map((p) => [p.id, Number(p.stock)]);
  const compras = [
    { ref: 'FC-1-505', fecha: '2026-11-17', proveedor: 'INDUSTRIA NACIONAL DE GASEOSA SAS.', proveedor_nit: '890903858', factura: 'FC6068-505', total: 806148, pagada: true },
    { ref: 'FC-1-24769', fecha: '2026-02-01', proveedor: 'ARIAS HOYOS FABIO DE JESUS', proveedor_nit: '3494113', factura: 'FC-24769', impuestos: 19000, total: 119000, pagada: false, vence: '2026-02-15',
      items: [{ descripcion: 'Hielo', cantidad: 10, costo_unit: 10000, total: 100000 }, { descripcion: 'IVA', cantidad: 1, costo_unit: 19000, total: 19000 }] },
  ];
  const gastos = [
    { ref: 'CC-3-12|510506|1047402559', fecha: '2026-02-15', categoria: 'nomina', descripcion: 'Sueldos', beneficiario: 'Tania De La Hoz', valor: 1423500, detalle: { tipo: 'pago', documento: '1047402559' } },
    { ref: 'FC-1-300|512010', fecha: '2026-03-01', categoria: 'arriendo', descripcion: 'Arrendamiento', beneficiario: 'Inmobiliaria', valor: 6500000 },
  ];
  await comoUsuario(CAJERO.id);
  await rechaza(rpc('bpos_siigo_importar_compras', { p_filas: compras }), /administrador/);
  await rechaza(rpc('bpos_siigo_importar_gastos', { p_filas: gastos }), /administrador/);
  await comoUsuario(ADMIN.id);
  await rechaza(rpc('bpos_siigo_importar_gastos', { p_filas: [{ ...gastos[0], categoria: 'fiesta' }] }), /no tiene fecha, categoría/);
  await rechaza(rpc('bpos_siigo_importar_compras', { p_filas: [{ ...compras[0], total: 0 }] }), /FC-1-505 no tiene fecha, proveedor o total/);

  let r = await rpc('bpos_siigo_importar_compras', { p_filas: compras });
  assert.deepEqual([r.nuevas, r.actualizadas, r.sin_cambios, r.por_pagar], [2, 0, 0, 1]);
  r = await rpc('bpos_siigo_importar_compras', { p_filas: compras });
  assert.deepEqual([r.nuevas, r.actualizadas, r.sin_cambios], [0, 0, 2]);
  let g = await rpc('bpos_siigo_importar_gastos', { p_filas: gastos });
  assert.deepEqual([g.nuevos, g.actualizados, g.sin_cambios], [2, 0, 0]);
  g = await rpc('bpos_siigo_importar_gastos', { p_filas: [{ ...gastos[1], valor: 6600000 }] });
  assert.deepEqual([g.nuevos, g.actualizados, g.total_siigo], [0, 1, 2]);

  const d = await rpc('bpos_compras', { p_desde: '2026-01-01', p_hasta: '2026-12-31' });
  assert.equal(d.compras.length, 2);
  assert.equal(d.por_pagar.length, 1);
  assert.equal(d.por_pagar[0].vence, '2026-02-15');
  assert.equal(d.por_pagar[0].items.length, 2);
  assert.equal(d.por_pagar[0].impuestos, 19000);
  assert.equal(d.compras.find((c) => c.siigo_ref === 'FC-1-505').items[0].descripcion, 'Factura FC6068-505');
  assert.ok(d.proveedores.some((p) => p.nit === '890903858'), 'los proveedores quedan para las compras nuevas');
  const cat2 = await rpc('bpos_catalogo');
  assert.deepEqual(cat2.productos.map((p) => [p.id, Number(p.stock)]), stockAntes, 'no mueve el inventario');

  // Pagada en Siigo después: al importar otra vez sale de «Por pagar»
  r = await rpc('bpos_siigo_importar_compras', { p_filas: [{ ...compras[1], pagada: true }] });
  assert.equal(r.actualizadas, 1);
  assert.equal((await rpc('bpos_compras', { p_desde: '2026-01-01', p_hasta: '2026-12-31' })).por_pagar.length, 0);

  const gs = await rpc('bpos_gastos', { p_desde: '2026-01-01', p_hasta: '2026-12-31' });
  const lista = gs.gastos || gs;
  assert.ok(lista.every((x) => x.medio === 'otro'), 'no salen de la caja');
  const res = await rpc('bpos_resultado', { p_desde: '2026-01-01', p_hasta: '2026-12-31' });
  assert.equal(res.compras, 806148 + 119000);
  assert.equal(res.gastos, 1423500 + 6600000);
  assert.equal(res.gastos_por_categoria.nomina, 1423500);

  // Una venta de Siigo POS a las 00:00 del 1 dic con fecha contable 30 nov cuenta en noviembre, como en Siigo Nube
  const novAntes = (await rpc('bpos_resultado', { p_desde: '2026-11-01', p_hasta: '2026-11-30' })).siigo.ventas;
  await rpc('bpos_siigo_importar', { p_filas: [{ comprobante: 'FV-4-12751', fecha: '2026-12-01T00:00:00-05:00', otros: 74000, total: 74000 }] });
  await rpc('bpos_siigo_importar_contable', { p_filas: [{ comprobante: 'FV-4-12751', fecha: '2026-11-30', base_productos: 69778, inc: 4222 }] });
  const nov = await rpc('bpos_resultado', { p_desde: '2026-11-01', p_hasta: '2026-11-30' });
  assert.equal(nov.siigo.ventas - novAntes, 74000);
  assert.equal((await rpc('bpos_siigo_reporte', { p_desde: '2026-11-30', p_hasta: '2026-11-30' })).facturas, 1);
  assert.equal(Number((await rpc('bpos_siigo_reporte', { p_desde: '2026-11-01', p_hasta: '2026-11-30' })).sin_impuestos), 69778);

  // Inversión (la cancha): pagada por aporte de socio, se pasa a diciembre de 2025 y no resta en el Resultado
  const cancha = { ref: 'FC-1-432|901200924', fecha: '2026-05-27', proveedor: 'CESPEDPAR COLOMBIA SAS', proveedor_nit: '901200924', factura: 'FE-732',
    total: 200000000, pagada: false, vence: '2026-05-27', inversion: true, items: [{ descripcion: 'Cancha de Padel', cantidad: 1, costo_unit: 200000000, total: 200000000 }] };
  await rpc('bpos_siigo_importar_compras', { p_filas: [cancha] });
  let dc = await rpc('bpos_compras', { p_desde: '2026-05-01', p_hasta: '2026-05-31' });
  const idCancha = dc.compras[0].id;
  assert.deepEqual([dc.compras[0].inversion, dc.total, dc.inversiones], [true, 0, 200000000]);
  let rm = await rpc('bpos_resultado', { p_desde: '2026-05-01', p_hasta: '2026-05-31' });
  assert.deepEqual([rm.compras, rm.inversiones], [0, 200000000]);
  await rpc('bpos_pagar_compra', { p_compra: idCancha, p_medio: 'otro', p_referencia: 'Aporte de socio · David Marrugo', p_fecha: '2026-05-27' });
  // Fecha del pago antes de la factura: no
  await rechaza(rpc('bpos_guardar_compra', { p: { id: idCancha, proveedor: 'CESPEDPAR COLOMBIA SAS', fecha: '2025-12-31', pagada_en: '2025-12-30', inversion: true } }), /fecha/i);
  const ed = await rpc('bpos_guardar_compra', { p: { id: idCancha, proveedor: 'CESPEDPAR COLOMBIA SAS', proveedor_nit: '901200924', factura: 'FE-732',
    fecha: '2025-12-31', pagada_en: '2025-12-31', referencia: 'Aporte de socio · David Marrugo', inversion: true } });
  assert.deepEqual([ed.fecha, ed.pagada_en, ed.pagada, ed.inversion, ed.referencia], ['2025-12-31', '2025-12-31', true, true, 'Aporte de socio · David Marrugo']);
  assert.equal((await rpc('bpos_compras', { p_desde: '2026-05-01', p_hasta: '2026-05-31' })).compras.length, 0);
  rm = await rpc('bpos_resultado', { p_desde: '2025-12-01', p_hasta: '2025-12-31' });
  assert.deepEqual([rm.compras, rm.inversiones, rm.resultado], [0, 200000000, 0]);
  // Importar de Siigo otra vez (que la sigue teniendo en mayo y por pagar) no deshace lo corregido en la app
  r = await rpc('bpos_siigo_importar_compras', { p_filas: [cancha] });
  assert.deepEqual([r.nuevas, r.actualizadas], [0, 0]);
  dc = await rpc('bpos_compras', { p_desde: '2025-12-01', p_hasta: '2025-12-31' });
  assert.deepEqual([dc.compras[0].fecha, dc.compras[0].pagada, dc.inversiones], ['2025-12-31', true, 200000000]);
  // Una compra nueva registrada como inversión
  const nueva = await rpc('bpos_guardar_compra', { p: { proveedor: 'Muebles SAS', fecha: '2026-06-01', medio: 'transferencia', inversion: true,
    items: [{ descripcion: 'Sillas', cantidad: 10, costo_unit: 100000 }] } });
  assert.deepEqual([nueva.inversion, nueva.total], [true, 1000000]);
  assert.equal((await rpc('bpos_resultado', { p_desde: '2026-06-01', p_hasta: '2026-06-30' })).compras, 0);

  // Ventas armadas del libro auxiliar: no pisan las del Excel de Siigo POS
  await rpc('bpos_siigo_importar', { p_filas: [{ comprobante: 'FV-4-1', turno: 7, fecha: '2026-01-11T14:20:00-05:00', vendedor: 'Tania', efectivo: 12000, total: 12000 }] });
  const v = await rpc('bpos_siigo_importar', { p_filas: [
    { comprobante: 'FV-4-1', turno: null, fecha: '2026-01-11T12:00:00-05:00', vendedor: null, otros: 12000, total: 12000 },
    { comprobante: 'FV-1-9', fecha: '2026-04-09T12:00:00-05:00', tipo: 'Factura electrónica (Siigo Nube)', cliente_doc: '890403068', cliente_nombre: 'VEHICULOS DE LA COSTA SAS', credito: 13506500, total: 13506500 },
    { comprobante: 'NC-3-1', fecha: '2026-05-01T12:00:00-05:00', tipo: 'Nota crédito', efectivo: -50000, total: -50000 },
  ], p_solo_nuevas: true });
  assert.deepEqual([v.nuevas, v.actualizadas, v.sin_cambios], [2, 0, 1]);
  const f1 = (await rpc('bpos_siigo_facturas', { p_q: 'FV-4-1' })).filas.find((x) => x.comprobante === 'FV-4-1');
  assert.deepEqual([f1.turno, f1.vendedor], [7, 'Tania']);
  assert.equal(Number((await rpc('bpos_siigo_reporte', {})).total), 12000 + 13506500 - 50000 + 74000); // + la venta del 1 dic a las 00:00

  // Clientes de Siigo Nube: sin repetir documento (con o sin dígito de verificación) ni teléfono
  await rpc('bpos_guardar_cliente', { p: { nombre: 'Laura', telefono: '3001112233' } });
  const k = await rpc('bpos_siigo_importar_clientes', { p_filas: [
    { documento: '890403068', nombre: 'VEHICULOS DE LA COSTA SAS', telefono: '3001112233' },
    { documento: '890403068-1', nombre: 'Repetido' }, { documento: '222222222222', nombre: 'Consumidor Final' },
    { documento: '43028637', nombre: 'tomas capria', telefono: '3015556677' },
  ] });
  // VEHICULOS ya quedó como cliente al importar su factura FV-1-9
  assert.deepEqual([k.nuevos, k.ya_estaban], [1, 2]);
  const { clientes } = await rpc('bpos_clientes');
  const veh = clientes.find((x) => x.documento === '890403068');
  assert.deepEqual([veh.telefono, veh.origen], [null, 'siigo']);
  assert.deepEqual([clientes.find((x) => x.documento === '43028637').nombre, clientes.find((x) => x.documento === '43028637').telefono], ['Tomas Capria', '573015556677']);

  // Productos de ejemplo: se desactivan los que nunca se usaron; la cancha por franjas y el precio libre quedan
  const dz = await rpc('bpos_siigo_desactivar_ejemplo');
  assert.equal(dz.desactivados, 23);
  const cat3 = await rpc('bpos_catalogo');
  assert.deepEqual(cat3.productos.filter((p) => p.activo).map((p) => p.codigo).sort(), ['CAN-001', 'TIE-001', 'VAR-001']);
});

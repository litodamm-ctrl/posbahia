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
  await rechaza(rpc('bpos_quitar_item', { p_item: lineaCerveza.id, p_motivo: 'error' }), /ya tiene pagos/);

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
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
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
  const iva = rep.impuestos.find((i) => i.impuesto === 'IVA');
  assert.equal(iva.valor, 100000 - Math.round(100000 / 1.19));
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

test('cuentas por cliente: pre-cuentas guardadas, sin nombres repetidos y factura con el cliente', async () => {
  const { rpc, comoUsuario } = await nuevaBase();
  await comoUsuario(CAJERO.id);
  const cat = await rpc('bpos_catalogo');
  const cerveza = cat.productos.find((p) => p.codigo === 'BAR-001');
  const cancha = cat.productos.find((p) => p.codigo === 'CAN-001');
  let c = await rpc('bpos_abrir_cuenta', { p_nombre: 'Laura Gómez' });
  await rechaza(rpc('bpos_abrir_cuenta', { p_nombre: 'laura gómez ' }), /Ya hay una cuenta abierta para/);
  await rechaza(rpc('bpos_guardar_precuenta', { p_cuenta: c.id }), /No hay productos nuevos/);

  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: cancha.id, p_precio: 150000, p_nombre: 'Cancha 2 · 07:00–08:30' });
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: cerveza.id, p_cantidad: 2 });
  let r = await rpc('bpos_guardar_precuenta', { p_cuenta: c.id, p_nota: 'Partido de la mañana' });
  assert.equal(r.numero, 1);
  c = r.cuenta;
  assert.equal(c.precuentas.length, 1);
  assert.equal(c.precuentas[0].subtotal, 166000);
  assert.ok(c.items.every((i) => i.precuenta_id === r.precuenta_id));

  // Lo nuevo no se mezcla con la pre-cuenta guardada
  c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: cerveza.id });
  assert.equal(c.items.length, 3);
  const guardada = c.items.find((i) => i.producto_id === cerveza.id && i.precuenta_id);
  await rechaza(rpc('bpos_cantidad_item', { p_item: guardada.id, p_cantidad: 5 }), /pre-cuenta guardada/);
  r = await rpc('bpos_guardar_precuenta', { p_cuenta: c.id });
  assert.equal(r.numero, 2);
  assert.deepEqual(r.cuenta.precuentas.map((p) => p.subtotal), [166000, 8000]);
  c = await rpc('bpos_quitar_item', { p_item: guardada.id, p_motivo: 'Se cobró de más' });
  assert.equal(c.precuentas[0].subtotal, 150000);

  // Otra cuenta no puede renombrarse como una abierta
  const otra = await rpc('bpos_abrir_cuenta', { p_nombre: 'Andrés' });
  await rechaza(rpc('bpos_editar_cuenta', { p_cuenta: otra.id, p_nombre: 'Laura Gómez' }), /Ya hay una cuenta abierta/);
  await rechaza(rpc('bpos_mover_items', { p_origen: c.id, p_items: [{ id: c.items[0].id }] }), /nombre del cliente/);

  await rpc('bpos_abrir_turno', { p_base: 0 });
  c = await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: 'nequi', p_monto: c.saldo });
  c = await rpc('bpos_cerrar_cuenta', { p_cuenta: c.id });
  assert.equal(c.cliente_nombre, 'Laura Gómez');
  // Ya cerrada, se puede abrir otra cuenta con el mismo nombre
  const nueva = await rpc('bpos_abrir_cuenta', { p_nombre: 'Laura Gómez' });
  assert.equal(nueva.estado, 'abierta');
  const recientes = await rpc('bpos_clientes_recientes');
  assert.ok(recientes.some((x) => x.nombre === 'Laura Gómez'));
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

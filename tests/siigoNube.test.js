// Lectura de los reportes de Siigo Nube: libro auxiliar, cuentas por pagar, productos y terceros.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectarReporte, movimientosAuxiliar, procesarAuxiliar, leerCxp, leerProductos, leerClientes, categoriaCuenta, planNube } from '../src/lib/siigoNube.js';

const AUX = ['Identificación', 'Sucursal', 'Nombre tercero', 'Código cuenta contable', 'Cuenta contable', 'Comprobante',
  'Fecha Elaboración', 'Saldo inicial', 'Débito', 'Crédito', 'Nuevo saldo'];
const m = (nit, nombre, cuenta, cuentaNombre, comp, fecha, deb, cred) => [nit, 0, nombre, cuenta, cuentaNombre, comp, fecha, 0, deb, cred, deb - cred];
const hoja = (filas, enc = AUX) => [{ nombre: 'Hoja1', filas: [['Movimiento auxiliar'], ['SOCIAL PADEL CLUB SAS'], [], enc, ...filas] }];

const LIBRO = [
  // Venta de POS: bar con INC y propina, pagada con tarjeta (1110)
  m('222222222222', 'Consumidor final', '41350101', 'Comercio', 'FV-4-10', '05-03-2026', 0, 10000),
  m('222222222222', 'Consumidor final', '24950101', 'Impoconsumo', 'FV-4-10', '05-03-2026', 0, 800),
  m('222222222222', 'Consumidor final', '28150502', 'Propinas', 'FV-4-10', '05-03-2026', 0, 1080),
  m('222222222222', 'Consumidor final', '11100501', 'Bancos', 'FV-4-10', '05-03-2026', 11880, 0),
  // Factura electrónica de Siigo Nube a crédito, con descuento
  m('890403068', 'VEHICULOS DE LA COSTA SAS', '41809501', 'Servicios', 'FV-1-9', '09-04-2026', 0, 200000),
  m('890403068', 'VEHICULOS DE LA COSTA SAS', '53053501', 'Descuentos comerciales', 'FV-1-9', '09-04-2026', 20000, 0),
  m('890403068', 'VEHICULOS DE LA COSTA SAS', '13050501', 'Clientes', 'FV-1-9', '09-04-2026', 180000, 0),
  // Compra de mercancía con IVA, pagada
  m('890903939', 'POSTOBON S.A', '14350101', 'Mercancías no fabricadas', 'FC-1-500', '10-11-2026', 100000, 0),
  m('890903939', 'POSTOBON S.A', '24080201', 'IVA descontable', 'FC-1-500', '10-11-2026', 19000, 0),
  m('890903939', 'POSTOBON S.A', '22050501', 'Proveedores', 'FC-1-500', '10-11-2026', 0, 119000),
  m('890903939', 'POSTOBON S.A', '22050501', 'Proveedores', 'RP-1-80', '20-11-2026', 119000, 0),
  m('890903939', 'POSTOBON S.A', '11100501', 'Bancos', 'RP-1-80', '20-11-2026', 0, 119000),
  // Compra de mercancía sin pagar (queda en cuentas por pagar)
  m('890903939', 'POSTOBON S.A', '14350101', 'Mercancías no fabricadas', 'FC-1-505', '17-11-2026', 806148, 0),
  m('890903939', 'POSTOBON S.A', '22050501', 'Proveedores', 'FC-1-505', '17-11-2026', 0, 806148),
  // Arriendo causado sin pagar
  m('73091217', 'LOZANO CUELLO ALEJANDRO', '51201501', 'Arrendamientos', 'CC-10-51', '17-02-2026', 5500000, 0),
  m('73091217', 'LOZANO CUELLO ALEJANDRO', '22050501', 'Proveedores', 'CC-10-51', '17-02-2026', 0, 5500000),
  // Energía pagada directo
  m('901380949', 'CARIBEMAR', '51353001', 'Energía eléctrica', 'RP-1-90', '30-11-2026', 700000, 0),
  m('901380949', 'CARIBEMAR', '11100501', 'Bancos', 'RP-1-90', '30-11-2026', 0, 700000),
  // Nómina de noviembre: sueldo y aportes
  m('1047000001', 'tania de la hoz', '51050601', 'Sueldos', 'CC-992-11', '30-11-2026', 1423500, 0),
  m('1047000001', 'tania de la hoz', '25050101', 'Salarios por pagar', 'CC-992-11', '30-11-2026', 0, 1423500),
  m('900226715', 'EPS SURA', '51057001', 'Aportes EPS', 'CC-992-11', '30-11-2026', 120000, 0),
  m('900226715', 'EPS SURA', '23701001', 'Aportes', 'CC-992-11', '30-11-2026', 0, 120000),
  // La cancha: activo fijo (inversión), quedó por pagar en Siigo
  m('901200924', 'CESPEDPAR COLOMBIA SAS', '151615', 'Cancha de Padel', 'FC-1-432', '27-05-2026', 200000000, 0),
  m('901200924', 'CESPEDPAR COLOMBIA SAS', '22050501', 'Proveedores', 'FC-1-432', '27-05-2026', 0, 200000000),
  // Salida de inventario al costo (no es compra) y ajuste al peso (no es gasto)
  m('1', 'Empresa', '61350101', 'Costo de ventas', 'CC-999-3', '30-11-2026', 50000, 0),
  m('1', 'Empresa', '14350101', 'Mercancías', 'CC-999-3', '30-11-2026', 0, 50000),
  m('1', 'Empresa', '53959501', 'Ajuste al peso', 'CC-1-7', '30-11-2026', 3, 0),
  m('1', 'Empresa', '11050501', 'Caja', 'CC-1-7', '30-11-2026', 0, 3),
  ['', '', 'Total 1435', '', '', '', '', '', 906148, 50000, 0],
];
const CXP = ['Identificación', 'Proveedor', 'Sucursal', 'Documento', 'Fecha vencimiento', 'Ciudad', 'Vencido 1 a 30', 'Saldo por vencer', 'Saldo a favor', 'Total proveedor'];

test('reconoce cada reporte de Siigo por su encabezado', () => {
  assert.equal(detectarReporte(hoja(LIBRO)).tipo, 'auxiliar');
  assert.equal(detectarReporte(hoja([], CXP)).tipo, 'cxp');
  assert.equal(detectarReporte(hoja([], ['Código producto', 'Nombre producto', 'Referencia', 'Unidad', 'Categoría', 'Total en productos'])).tipo, 'saldos');
  assert.equal(detectarReporte([{ nombre: 'x', filas: [['Nombre', 'Precio']] }]), null);
});

test('libro auxiliar: ventas con impuestos y propinas, compras, gastos y nómina', () => {
  const movs = movimientosAuxiliar(detectarReporte(hoja(LIBRO)));
  assert.equal(movs.length, LIBRO.length - 1, 'la fila de totales no es un movimiento');
  const cxp = leerCxp(detectarReporte(hoja([
    ['890903939', 'POSTOBON S.A', 0, 'FC-1-505', '27/11/2026', 'Cartagena', 0, 806148, 0, 806148],
    ['73091217', 'LOZANO CUELLO ALEJANDRO', 0, 'CC-10-51', '17/03/2026', 'Cartagena', 5500000, 0, 0, 5500000],
    ['901200924', 'CESPEDPAR COLOMBIA SAS', 0, 'FE-732', '27/05/2026', 'Cartagena', 200000000, 0, 0, 200000000],
  ], CXP)));
  const r = procesarAuxiliar(movs, { cxp, facturas: { 'FC-1-505': 'FE-7788' } });

  const fv4 = r.contable.find((c) => c.comprobante === 'FV-4-10');
  assert.deepEqual([fv4.base_productos, fv4.inc, fv4.propina], [10000, 800, 1080]);
  const v4 = r.ventas.find((v) => v.comprobante === 'FV-4-10');
  assert.deepEqual([v4.total, v4.otros, v4.efectivo], [11880, 11880, 0]);
  const fv1 = r.ventas.find((v) => v.comprobante === 'FV-1-9');
  assert.deepEqual([fv1.total, fv1.credito, fv1.cliente_doc, fv1.tipo], [180000, 180000, '890403068', 'Factura electrónica (Siigo Nube)']);
  assert.equal(r.contable.find((c) => c.comprobante === 'FV-1-9').descuentos, 20000);

  // Compras: la pagada con su IVA, la pendiente queda por pagar con su vencimiento y número de factura
  const pagada = r.compras.find((c) => c.ref === 'FC-1-500|890903939');
  assert.deepEqual([pagada.total, pagada.impuestos, pagada.pagada], [119000, 19000, true]);
  const pend = r.compras.find((c) => c.ref === 'FC-1-505|890903939');
  assert.deepEqual([pend.total, pend.pagada, pend.vence, pend.factura], [806148, false, '2026-11-27', 'FE-7788']);
  // El arriendo sin pagar va como compra a crédito (para pagarlo desde la app), no como gasto
  const arr = r.compras.find((c) => c.ref.startsWith('CC-10-51'));
  assert.deepEqual([arr.total, arr.pagada, arr.items[0].descripcion], [5500000, false, 'Arrendamientos (gasto)']);
  assert.equal(r.compras.length, 4, 'la salida de inventario al costo no es una compra');
  const cancha = r.compras.find((c) => c.ref.startsWith('FC-1-432'));
  assert.deepEqual([cancha.inversion, cancha.pagada, cancha.total], [true, false, 200000000]);
  assert.equal(pagada.inversion, false);
  assert.deepEqual([r.resumen.inversiones, r.resumen.total_inversiones], [1, 200000000]);

  const porCat = Object.fromEntries(r.gastos.map((g) => [g.categoria + '|' + (g.detalle?.tipo || ''), g.valor]));
  assert.deepEqual(porCat, { 'servicios|': 700000, 'nomina|pago': 1423500, 'nomina|seguridad_social': 120000 });
  const sueldo = r.gastos.find((g) => g.detalle?.tipo === 'pago');
  assert.equal(sueldo.descripcion, 'Pago de nómina noviembre 2026 · tania de la hoz (Sueldos)');
  assert.deepEqual([sueldo.detalle.empleado, sueldo.detalle.documento, sueldo.detalle.periodo], ['tania de la hoz', '1047000001', 'noviembre 2026']);
  assert.equal(r.gastos.find((g) => g.detalle?.tipo === 'seguridad_social').detalle.empleado, null);
  assert.deepEqual(r.resumen.sin_asignar, []);
});

test('cuentas contables: qué es gasto, de qué categoría, y qué no', () => {
  assert.deepEqual(categoriaCuenta('61800201', 'Servicio clase de pádel'), { categoria: 'nomina', tipo: 'pago', cargo: 'Profesor de pádel' });
  assert.equal(categoriaCuenta('73356001', 'Publicidad, propaganda y promoción').categoria, 'publicidad');
  assert.equal(categoriaCuenta('51450501', 'Mantenimiento construcciones').categoria, 'mantenimiento');
  assert.equal(categoriaCuenta('53050501', 'Gravamen a los movimientos financieros').categoria, 'impuestos');
  assert.equal(categoriaCuenta('53053501', 'Descuentos comerciales'), null);
  assert.equal(categoriaCuenta('51600501', 'Depreciación'), null);
  assert.equal(categoriaCuenta('22050501', 'Proveedores'), null);
});

test('productos con categoría, impuesto y existencias; clientes solo los que compraron', () => {
  const prod = detectarReporte(hoja([
    ['Producto', '0000', 'Cocacola', '', 'Bebidas', 'Activo', 'Impoconsumo 8%', '', '', 'No', 'Sí', 0, 'Sí', 0, 6000, 0],
    ['Producto', 'F001', 'Camiseta golden point', '', 'Ropa', 'Activo', 'IVA 19%', '', '', 'No', 'Sí', 0, 'Sí', 0, 70000, 0],
    ['Servicio', 'C60', '60 min Cancha', '', 'Canchas', 'Activo', '', '', '', 'No', 'No', 0, 'Sí', 0, 100000, 0],
    ['Producto', 'X1', 'Viejo', '', '', 'Inactivo', '', '', '', 'No', 'Sí', 0, 'Sí', 0, 100, 0],
  ], ['Tipo', 'Código', 'Nombre', 'Referencia fábrica', 'Categoría', 'Estado', 'Impuesto cargo', 'Impuesto Cargo 2', 'Descripción larga',
    'Es incluido', 'Inventariable', 'Saldo cantidades', 'Visible en facturas', 'Stock mínimo', 'Precio de venta 1', 'Precio de venta 2']));
  const saldos = detectarReporte(hoja([['0000', 'Cocacola', '', 'und', 'Bebidas', 24, 2500, 60000], ['F001', 'Camiseta', '', 'und', 'Ropa', -3, 1, -3]],
    ['Código producto', 'Nombre producto', 'Referencia', 'Unidad', 'Categoría', 'Total en productos', 'Valor unitario aprox', 'Valor total']));
  const ps = leerProductos(prod, saldos);
  assert.deepEqual(ps.map((p) => [p.codigo, p.categoria, p.impuesto, p.impuesto_pct, p.controla_stock, p.stock, p.precio]), [
    ['0000', 'Bebidas', 'INC', 8, true, '24', 6000],
    ['F001', 'Pro shop', 'IVA', 19, true, '', 70000],
    ['C60', 'Canchas y clases', 'EXENTO', 0, false, '', 100000],
  ]);

  const ter = detectarReporte(hoja([
    ['VEHICULOS DE LA COSTA SAS', 'NIT', '890403068', 1, 0, 'Responsable', 'Cra 1', 'Cartagena', '3001234567', '', 'Activo'],
    ['POSTOBON S.A', 'NIT', '890903939', 1, 0, 'Responsable', '', 'Medellín', '6045555555', '', 'Activo'],
    ['Consumidor final', 'CC', '222222222222', 0, 0, '', '', '', '', '', 'Activo'],
  ], ['Nombre tercero', 'Tipo de identificación', 'Identificación', 'Digito verificación', 'Sucursal', 'Tipo de regimen IVA', 'Dirección',
    'Ciudad', 'Teléfono.', 'Nombres contacto', 'Estado']));
  const movs = movimientosAuxiliar(detectarReporte(hoja(LIBRO)));
  assert.deepEqual(leerClientes(ter, movs), [{ documento: '890403068', nombre: 'VEHICULOS DE LA COSTA SAS', telefono: '3001234567' }]);
  assert.deepEqual(leerClientes(ter, []), []);
  assert.deepEqual(planNube([{ rep: ter }]).avisos, ['Para saber cuáles terceros son clientes hace falta el libro auxiliar.']);
});

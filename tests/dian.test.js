// Facturas recibidas en la DIAN: lectura del listado del portal y registro sin duplicar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { prepararEsquema, crearRpc, DEMO_USUARIOS } from '../src/backends/pglite-core.js';
import { leerListadoDian, tipoDian, categoriaSugerida, paraServidor } from '../src/lib/dian.js';

const shimSql = readFileSync(new URL('../src/backends/demo-shim.sql', import.meta.url), 'utf8');
const schemaSql = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const [ADMIN, CAJERO] = DEMO_USUARIOS;
const rechaza = (p, re) => assert.rejects(p, (e) => { assert.match(e.message, re); return true; });
const cufe = (n) => String(n).padStart(4, '0').repeat(24);

const ENCABEZADO = ['Tipo de documento', 'CUFE/CUDE', 'Folio', 'Prefijo', 'Divisa', 'Forma de Pago', 'Medio de Pago', 'Fecha Emisión',
  'Fecha Recepción', 'NIT Emisor', 'Nombre Emisor', 'NIT Receptor', 'Nombre Receptor', 'IVA', 'ICA', 'IC', 'INC', 'Timbre',
  'Rete IVA', 'Rete Renta', 'Rete ICA', 'Total', 'Estado', 'Grupo'];
const fila = ({ tipo = 'Factura electrónica', c, folio, prefijo = 'FE', fecha, nit, nombre, iva = 0, total, grupo = 'Recibido', estado = 'Aprobado' }) =>
  [tipo, c, folio, prefijo, 'COP', 'Contado', '', fecha, `${fecha} 10:15:00`, nit, nombre, '902005901', 'SOCIAL PADEL CLUB SAS',
    iva, 0, 0, 0, 0, 0, 0, 0, total, estado, grupo];

test('listado de la DIAN: solo lo recibido, sin repetidos, con fecha, NIT, número y valores', () => {
  const hojas = [{ nombre: 'Documentos', filas: [
    ['Listado de documentos'], [],
    ENCABEZADO,
    fila({ c: cufe(1), folio: '76482', fecha: '14-11-2026', nit: '890903858', nombre: 'INDUSTRIA NACIONAL DE GASEOSA SAS.', iva: 128714.69, total: 806148 }),
    fila({ c: cufe(1), folio: '76482', fecha: '14-11-2026', nit: '890903858', nombre: 'INDUSTRIA NACIONAL DE GASEOSA SAS.', total: 806148 }),
    fila({ tipo: 'Nota de crédito electrónica', c: cufe(2), prefijo: 'NC', folio: '15', fecha: '20-11-2026', nit: '890903858', nombre: 'GASEOSAS', total: 50000 }),
    fila({ tipo: 'Documento equivalente electrónico del tiquete de máquina registradora con sistema P.O.S.', c: cufe(3), prefijo: 'POS', folio: '9981',
      fecha: '02-12-2026', nit: '900480569', nombre: 'D1 SAS', total: '45.900,00' }),
    fila({ c: cufe(4), folio: '1', fecha: '01-12-2026', nit: '902005901', nombre: 'SOCIAL PADEL CLUB SAS', total: 1000, grupo: 'Emitido' }),
    fila({ tipo: 'Application response', c: cufe(5), folio: '2', fecha: '01-12-2026', nit: '890903858', nombre: 'X', total: 0 }),
    fila({ c: cufe(6), folio: '7', fecha: '01-12-2026', nit: '890903858', nombre: 'X', total: 10, estado: 'Rechazado' }),
    fila({ c: 'sin-cufe', folio: '8', fecha: '01-12-2026', nit: '890903858', nombre: 'X', total: 10 }),
  ] }];
  const r = leerListadoDian(hojas);
  assert.deepEqual(r.docs.map((d) => [d.tipo, d.numero, d.fecha, d.nit, d.total, d.iva]), [
    ['factura', 'FE-76482', '2026-11-14', '890903858', 806148, 128715],
    ['nota_credito', 'NC-15', '2026-11-20', '890903858', 50000, 0],
    ['equivalente', 'POS-9981', '2026-12-02', '900480569', 45900, 0],
  ]);
  assert.deepEqual(r.omitidos, { emitidos: 1, otros_tipos: 1, rechazados: 1, repetidos: 1, sin_datos: 1 });
  assert.equal(r.columnas.cufe, 'CUFE/CUDE');
  assert.throws(() => leerListadoDian([{ nombre: 'x', filas: [['Fecha', 'Valor']] }]), /columnas del listado de la DIAN/);
  assert.deepEqual(['Nómina Individual', 'Documento soporte con no obligados', 'Factura electrónica de exportación', 'Nota de débito electrónica']
    .map(tipoDian), ['otro', 'otro', 'factura', 'nota_debito']);
  assert.deepEqual(['AFINIA', 'Inmobiliaria Bolívar', 'POSTOBON S.A', 'FERRETERIA EL MAESTRO', 'Juan Pérez'].map(categoriaSugerida),
    ['servicios', 'arriendo', 'proveedores', 'mantenimiento', 'otros']);
});

test('facturas de la DIAN: lo ya registrado (Siigo o a mano) no se guarda otra vez; lo nuevo va a gastos o compras', async () => {
  const db = await PGlite.create();
  await prepararEsquema(db, { shimSql, schemaSql });
  const { rpc, comoUsuario } = crearRpc(db);
  await comoUsuario(ADMIN.id);

  // Lo que ya estaba: una compra de Siigo con el número del proveedor, otra de Siigo con un número inventado,
  // un gasto de Siigo partido en dos cuentas y un gasto hecho a mano sin NIT.
  await rpc('bpos_siigo_importar_compras', { p_filas: [
    { ref: 'FC-1-480|890903858', fecha: '2026-11-14', proveedor: 'INDUSTRIA NACIONAL DE GASEOSA SAS.', proveedor_nit: '890903858', factura: 'FC-76482', total: 806148, pagada: true },
    { ref: 'FC-1-509|890903939', fecha: '2026-11-17', proveedor: 'POSTOBON S.A', proveedor_nit: '890903939', factura: 'FC1947-509', total: 1173998.69, pagada: true },
  ] });
  await rpc('bpos_siigo_importar_gastos', { p_filas: [
    { ref: 'FC-1-470|51501501|73570295', fecha: '2026-05-27', categoria: 'mantenimiento', descripcion: 'Reparaciones', beneficiario: 'JORGE IVAN MUÑOZ', valor: 672269 },
    { ref: 'FC-1-470|24081001|73570295', fecha: '2026-05-27', categoria: 'mantenimiento', descripcion: 'IVA reparaciones', beneficiario: 'JORGE IVAN MUÑOZ', valor: 127731 },
  ] });
  const aMano = await rpc('bpos_guardar_gasto', { p: { fecha: '2026-12-01', categoria: 'servicios', descripcion: 'Internet diciembre', beneficiario: 'Claro', valor: 189900, medio: 'transferencia' } });

  const docs = [
    { cufe: cufe(1), tipo: 'factura', numero: 'FE-76482', folio: '76482', fecha: '2026-11-14', nit: '890903858', nombre: 'INDUSTRIA NACIONAL DE GASEOSA SAS.', iva: 128715, total: 806148 },
    { cufe: cufe(2), tipo: 'factura', numero: 'FV-55120', folio: '55120', fecha: '2026-11-16', nit: '8909039391', nombre: 'POSTOBON S.A', iva: 0, total: 1173999 },
    { cufe: cufe(3), tipo: 'factura', numero: 'FE-881', folio: '881', fecha: '2026-05-26', nit: '73570295', nombre: 'JORGE IVAN MUÑOZ CASTAÑO', iva: 127731, total: 800000 },
    { cufe: cufe(4), tipo: 'factura', numero: 'CL-1', folio: '1', fecha: '2026-12-02', nit: '800153993', nombre: 'COMUNICACION CELULAR S A COMCEL S A', iva: 30321, total: 189900 },
    { cufe: cufe(5), tipo: 'factura', numero: 'FE-90001', folio: '90001', fecha: '2026-12-03', nit: '890903939', nombre: 'POSTOBON S.A', iva: 50000, total: 950000 },
    { cufe: cufe(6), tipo: 'factura', numero: 'SE-12', folio: '12', fecha: '2026-12-04', nit: '901486554', nombre: 'AFINIA', iva: 0, total: 1250000 },
    { cufe: cufe(7), tipo: 'nota_credito', numero: 'NC-3', folio: '3', fecha: '2026-12-05', nit: '890903939', nombre: 'POSTOBON S.A', iva: 0, total: 20000 },
    { cufe: cufe(8), tipo: 'factura', numero: 'X-77', folio: '77', fecha: '2026-12-05', nit: '901000111', nombre: 'Personal', iva: 0, total: 30000 },
  ];
  await comoUsuario(CAJERO.id);
  await rechaza(rpc('bpos_dian_revisar', { p_docs: docs }), /administrador/);
  await comoUsuario(ADMIN.id);

  const rev = (await rpc('bpos_dian_revisar', { p_docs: docs })).docs;
  const estados = rev.map((d) => d.estado);
  assert.deepEqual(estados, ['registrada', 'posible', 'posible', 'posible', 'nueva', 'nueva', 'nota', 'nueva']);
  assert.match(rev[0].motivo, /proveedor, número y valor/);
  assert.match(rev[1].motivo, /Mismo proveedor y valor/); // NIT con dígito de verificación y total redondeado
  assert.equal(rev[2].coincide.ids.length, 2); // el gasto de Siigo partido en dos cuentas cuenta entero
  assert.equal(Number(rev[2].coincide.total), 800000);
  assert.match(rev[3].motivo, /sin NIT/);
  assert.deepEqual(rev[3].coincide.ids, [aMano.id]);
  assert.deepEqual([rev[4].destino, rev[5].destino, rev[7].destino], ['compra', 'gasto', 'gasto']);
  assert.equal(rev[2].categoria, 'mantenimiento');

  const elegir = (i, extra) => ({ ...docs[i], ...extra });
  await rechaza(rpc('bpos_dian_registrar', { p_docs: [elegir(5, { accion: 'gasto', categoria: 'nomina' })] }), /categoría/);
  await rechaza(rpc('bpos_dian_registrar', { p_docs: [elegir(5, { accion: 'gasto', categoria: 'servicios' })], p_medio: 'caja' }), /cómo se pagaron/);
  await rechaza(rpc('bpos_dian_registrar', { p_docs: [elegir(6, { accion: 'gasto', categoria: 'otros' })] }), /nota crédito/);
  await rechaza(rpc('bpos_dian_registrar', { p_docs: [elegir(1, { accion: 'vincular', ids: [] })] }), /Falta la compra o el gasto/);

  const movCaja = async () => (await db.query('select count(*)::int as n from public.bpos_mov_caja')).rows[0].n;
  const cajaAntes = await movCaja();
  const r = await rpc('bpos_dian_registrar', { p_docs: [
    elegir(1, { accion: 'vincular', ids: rev[1].coincide.ids }),
    elegir(2, { accion: 'vincular', ids: rev[2].coincide.ids }),
    elegir(3, { accion: 'vincular', ids: rev[3].coincide.ids }),
    elegir(4, { accion: 'compra' }),
    elegir(5, { accion: 'gasto', categoria: 'servicios' }),
    elegir(7, { accion: 'ignorar' }),
    elegir(0, { accion: 'gasto', categoria: 'proveedores' }), // ya estaba en Siigo con el mismo número: no se duplica
  ], p_medio: 'transferencia', p_por_pagar: true });
  assert.deepEqual([r.gastos, r.compras, r.vinculadas, r.ignoradas, r.ya_estaban, r.valor], [1, 1, 3, 1, 1, 950000 + 1250000]);

  const nov = await rpc('bpos_compras', { p_desde: '2026-12-01', p_hasta: '2026-12-31' });
  const nueva = nov.compras.find((c) => c.factura === 'FE-90001');
  assert.deepEqual([nueva.proveedor_nit, nueva.total, nueva.impuestos, nueva.pagada, nueva.medio], ['890903939', 950000, 50000, false, 'credito']);
  const gastosDic = await rpc('bpos_gastos', { p_desde: '2026-12-01', p_hasta: '2026-12-31' });
  const afinia = gastosDic.gastos.find((g) => g.nit === '901486554');
  assert.deepEqual([afinia.categoria, afinia.valor, afinia.medio, afinia.referencia], ['servicios', 1250000, 'transferencia', 'DIAN SE-12']);
  assert.equal(gastosDic.gastos.find((g) => g.id === aMano.id).nit, '800153993'); // el gasto a mano queda con el NIT de la DIAN
  assert.equal(await movCaja(), cajaAntes); // nada sale de la caja

  // Otra vez el mismo listado: todo aparece registrado o ignorado y no se guarda nada.
  const rev2 = (await rpc('bpos_dian_revisar', { p_docs: docs })).docs;
  assert.deepEqual(rev2.map((d) => d.estado), ['registrada', 'registrada', 'registrada', 'registrada', 'registrada', 'registrada', 'nota', 'ignorada']);
  const r2 = await rpc('bpos_dian_registrar', { p_docs: [elegir(4, { accion: 'compra' }), elegir(5, { accion: 'gasto', categoria: 'servicios' }), elegir(7, { accion: 'gasto', categoria: 'otros' })] });
  assert.deepEqual([r2.gastos, r2.compras, r2.ya_estaban], [0, 0, 3]);

  // Si anulan el gasto que salió de la DIAN, la factura vuelve a aparecer como nueva.
  await rpc('bpos_anular_gasto', { p_gasto: afinia.id, p_motivo: 'Estaba repetido' });
  const rev3 = (await rpc('bpos_dian_revisar', { p_docs: [docs[5]] })).docs[0];
  assert.deepEqual([rev3.estado, rev3.motivo], ['nueva', 'La habías registrado y la anularon.']);

  // El candidato se usa una sola vez: dos facturas iguales del mismo proveedor no caen en la misma compra.
  await rpc('bpos_siigo_importar_compras', { p_filas: [
    { ref: 'FC-1-600|890903939', fecha: '2026-12-06', proveedor: 'POSTOBON S.A', proveedor_nit: '890903939', factura: 'FC-600', total: 950000, pagada: true }] });
  const dobles = [
    { cufe: cufe(9), tipo: 'factura', numero: 'A-1', folio: '1001', fecha: '2026-12-06', nit: '890903939', nombre: 'POSTOBON S.A', total: 950000 },
    { cufe: cufe(10), tipo: 'factura', numero: 'A-2', folio: '1002', fecha: '2026-12-06', nit: '890903939', nombre: 'POSTOBON S.A', total: 950000 },
  ];
  assert.deepEqual((await rpc('bpos_dian_revisar', { p_docs: dobles })).docs.map((d) => d.estado), ['posible', 'nueva']);
  assert.deepEqual(paraServidor({ ...docs[0], tipo_texto: 'x', estado: 'Aprobado' }), docs[0]);
});

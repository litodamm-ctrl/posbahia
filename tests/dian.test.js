// Facturas recibidas en la DIAN: lectura del listado del portal y registro sin duplicar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { prepararEsquema, crearRpc, DEMO_USUARIOS } from '../src/backends/pglite-core.js';
import { zipSync, strToU8 } from 'fflate';
import { leerListadoDian, tipoDian, categoriaSugerida, paraServidor, leerXmlDian, esRecibido, xmlsDeZip } from '../src/lib/dian.js';
import { crearHandler } from '../src/server/facturas-correo-core.js';
import { scriptCorreo } from '../src/lib/scriptCorreo.js';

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
    ['factura', 'FE76482', '2026-11-14', '890903858', 806148, 128715],
    ['nota_credito', 'NC15', '2026-11-20', '890903858', 50000, 0],
    ['equivalente', 'POS9981', '2026-12-02', '900480569', 45900, 0],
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

  // Siigo guarda la factura del proveedor con sus últimos 4 dígitos («FC7538-500») y con la fecha en que se digitó,
  // a veces semanas después: con el mismo NIT y el mismo valor ya está registrada.
  await rpc('bpos_siigo_importar_compras', { p_filas: [
    { ref: 'FC-1-500|890903939', fecha: '2026-09-22', proveedor: 'POSTOBON S.A', proveedor_nit: '890903939', factura: 'FC7538-500', total: 1274654, pagada: true },
    { ref: 'FC-1-507|890903939', fecha: '2026-11-17', proveedor: 'POSTOBON S.A', proveedor_nit: '890903939', factura: 'FC3205-507', total: 948499, pagada: true },
    { ref: 'FC-1-506|890903858', fecha: '2026-11-17', proveedor: 'INDUSTRIA NACIONAL DE GASEOSA SAS.', proveedor_nit: '890903858', factura: 'FC6069-506', total: 799404, pagada: true },
    { ref: 'FC-1-501|900555444', fecha: '2026-09-22', proveedor: 'INVERSIONES P&P', proveedor_nit: '900555444', factura: 'FC3959-501', total: 652800, pagada: true },
  ] });
  const deSiigo = [
    { cufe: cufe(11), tipo: 'factura', numero: 'CG081517538', folio: '081517538', fecha: '2026-09-08', nit: '890903939', nombre: 'POSTOBON S.A.', total: 1274799 },
    { cufe: cufe(12), tipo: 'factura', numero: 'CG081573205', folio: '081573205', fecha: '2026-09-22', nit: '890903939', nombre: 'POSTOBON S.A.', total: 948499 },
    { cufe: cufe(13), tipo: 'factura', numero: 'FVCN2200000', folio: '2200000', fecha: '2026-10-10', nit: '890903858', nombre: 'INDUSTRIA NACIONAL DE GASEOSAS', total: 799700 },
    { cufe: cufe(14), tipo: 'factura', numero: 'CG081999999', folio: '081999999', fecha: '2026-09-10', nit: '890903939', nombre: 'POSTOBON S.A.', total: 500000 },
    { cufe: cufe(15), tipo: 'factura', numero: 'FEPL13959', folio: '13959', fecha: '2026-09-03', nit: '900555444', nombre: 'INVERSIONES P&P', total: 326400 },
  ];
  const revSiigo = (await rpc('bpos_dian_revisar', { p_docs: deSiigo })).docs;
  assert.deepEqual(revSiigo.map((d) => d.estado), ['registrada', 'registrada', 'posible', 'nueva', 'posible']);
  assert.match(revSiigo[4].motivo, /número, pero otro valor/); // en Siigo quedó por el doble
  assert.deepEqual(paraServidor({ ...docs[0], tipo_texto: 'x', estado: 'Aprobado' }), docs[0]);
});

// Factura de ejemplo como la manda un proveedor: AttachedDocument con la factura en CDATA (datos inventados).
const CUFE_X = 'c0ffee'.repeat(16);
const factura = ({ raiz = 'Invoice', cufe = CUFE_X, nit = '900111222', receptor = '902005901', codigo = '01', numero = 'HL12345' } = {}) => `<${raiz} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${raiz}-2" xmlns:cac="urn:cac" xmlns:cbc="urn:cbc" xmlns:ext="urn:ext" xmlns:sts="urn:sts">
<ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent><sts:DianExtensions><sts:InvoiceControl><sts:AuthorizedInvoices><sts:Prefix>HL</sts:Prefix></sts:AuthorizedInvoices></sts:InvoiceControl></sts:DianExtensions></ext:ExtensionContent></ext:UBLExtension></ext:UBLExtensions>
<cbc:UBLVersionID>UBL 2.1</cbc:UBLVersionID><cbc:ProfileExecutionID>1</cbc:ProfileExecutionID><cbc:ID>${numero}</cbc:ID>
<cbc:UUID schemeID="1" schemeName="CUFE-SHA384">${cufe}</cbc:UUID><cbc:IssueDate>2026-12-05</cbc:IssueDate>
${raiz === 'Invoice' ? `<cbc:InvoiceTypeCode>${codigo}</cbc:InvoiceTypeCode>` : '<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>HL1</cbc:ID><cbc:UUID>abc</cbc:UUID></cac:InvoiceDocumentReference></cac:BillingReference>'}
<cac:AccountingSupplierParty><cac:Party><cac:PartyName><cbc:Name>HIELOS DEL CARIBE</cbc:Name></cac:PartyName>
<cac:PartyTaxScheme><cbc:RegistrationName>Hielos &amp; Bebidas S.A.S.</cbc:RegistrationName><cbc:CompanyID schemeID="7">${nit}</cbc:CompanyID></cac:PartyTaxScheme></cac:Party></cac:AccountingSupplierParty>
<cac:AccountingCustomerParty><cac:Party><cac:PartyTaxScheme><cbc:RegistrationName>SOCIAL PADEL CLUB SAS</cbc:RegistrationName><cbc:CompanyID>${receptor}</cbc:CompanyID></cac:PartyTaxScheme></cac:Party></cac:AccountingCustomerParty>
<cac:TaxTotal><cbc:TaxAmount currencyID="COP">19000.00</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxAmount>19000.00</cbc:TaxAmount><cac:TaxCategory><cac:TaxScheme><cbc:ID>01</cbc:ID><cbc:Name>IVA</cbc:Name></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>
<cac:WithholdingTaxTotal><cbc:TaxAmount>2500.00</cbc:TaxAmount><cac:TaxSubtotal><cac:TaxCategory><cac:TaxScheme><cbc:ID>06</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:WithholdingTaxTotal>
<cac:LegalMonetaryTotal><cbc:LineExtensionAmount>100000.00</cbc:LineExtensionAmount><cbc:PayableAmount currencyID="COP">119000.00</cbc:PayableAmount></cac:LegalMonetaryTotal>
<cac:${raiz}Line><cbc:ID>1</cbc:ID><cbc:${raiz === 'Invoice' ? 'Invoiced' : 'Credited'}Quantity unitCode="94">4</cbc:${raiz === 'Invoice' ? 'Invoiced' : 'Credited'}Quantity><cbc:LineExtensionAmount>100000.00</cbc:LineExtensionAmount>
<cac:TaxTotal><cbc:TaxAmount>19000.00</cbc:TaxAmount><cac:TaxSubtotal><cac:TaxCategory><cac:TaxScheme><cbc:ID>01</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>
<cac:Item><cbc:Description>BOLSA DE HIELO 12 KG</cbc:Description></cac:Item></cac:${raiz}Line></${raiz}>`;
const adjunto = (interno, escapado = false) => `<?xml version="1.0" encoding="UTF-8"?><AttachedDocument xmlns="urn:attached" xmlns:cac="urn:cac" xmlns:cbc="urn:cbc">
<cbc:ID>AD1</cbc:ID><cbc:UUID>otro-uuid</cbc:UUID><cac:Attachment><cac:ExternalReference><cbc:MimeCode>text/xml</cbc:MimeCode>
<cbc:Description>${escapado ? interno.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : `<![CDATA[${interno}]]>`}</cbc:Description>
</cac:ExternalReference></cac:Attachment></AttachedDocument>`;

test('XML del correo: lee la factura que viene dentro del AttachedDocument (también un .zip)', () => {
  const d = leerXmlDian(adjunto(factura()));
  const { lineas, ...resto } = d;
  assert.deepEqual(resto, {
    cufe: CUFE_X, tipo: 'factura', tipo_texto: 'Factura electrónica', prefijo: 'HL', folio: '12345', numero: 'HL12345', fecha: '2026-12-05',
    nit: '900111222', nombre: 'Hielos & Bebidas S.A.S.', comercial: 'HIELOS DEL CARIBE', nit_receptor: '902005901', iva: 19000, inc: 0, total: 119000,
  });
  assert.deepEqual(lineas, [{ descripcion: 'BOLSA DE HIELO 12 KG', cantidad: 4, valor: 100000 }]);
  assert.equal(esRecibido(d), true);
  const nota = leerXmlDian(adjunto(factura({ raiz: 'CreditNote', numero: 'NC77' }), true));
  assert.deepEqual([nota.tipo, nota.numero, nota.cufe, nota.lineas[0].cantidad], ['nota_credito', 'NC77', CUFE_X, 4]);
  assert.equal(leerXmlDian(factura({ codigo: '20' })).tipo, 'equivalente');
  assert.equal(esRecibido(leerXmlDian(factura({ nit: '902005901', receptor: '1047' }))), false); // la emitió Bahía
  assert.equal(esRecibido(leerXmlDian(factura({ codigo: '05' }))), false); // documento soporte
  assert.equal(leerXmlDian('<ApplicationResponse><cbc:ID>1</cbc:ID></ApplicationResponse>'), null);
  const zip = zipSync({ 'ad1.xml': strToU8(adjunto(factura())), 'ad1.pdf': new Uint8Array([1, 2, 3]) });
  assert.deepEqual(xmlsDeZip(zip).map((x) => leerXmlDian(x).numero), ['HL12345']);
});

test('correo de facturas: el script pide la conexión, el administrador aprueba el código y la app ve las facturas', async () => {
  const db = await PGlite.create();
  await prepararEsquema(db, { shimSql, schemaSql });
  const { rpc, comoUsuario } = crearRpc(db);
  await comoUsuario(ADMIN.id);
  assert.deepEqual((await rpc('bpos_dian_pendientes', { p_contar: true })).correo, { conectado: false, recibidas: 0, solicitudes: [] });
  const clave = 'a1'.repeat(32);

  // La función de Netlify, con un cliente de Supabase de mentira que llama al PGlite sin sesión (como anon).
  const llamadas = [];
  const createClient = () => ({
    rpc: async (nombre, args) => {
      llamadas.push(nombre);
      await comoUsuario('');
      try { return { data: await rpc(nombre, args), error: null }; } catch (e) { return { data: null, error: e }; } finally { await comoUsuario(ADMIN.id); }
    },
  });
  const handler = crearHandler({ env: { VITE_SUPABASE_URL: 'https://x.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'pub' }, createClient });
  const pedir = (cuerpo, k = clave) => handler(new Request('https://pos/.netlify/functions/facturas-correo', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-clave': k }, body: JSON.stringify(cuerpo) }));
  // Sin aprobar no entra nada; el script pide la conexión y recibe su código.
  assert.equal((await pedir({ xmls: [adjunto(factura())] })).status, 401);
  assert.equal((await pedir({ accion: 'emparejar' }, 'corta')).status, 401);
  const sol = await (await pedir({ accion: 'emparejar', cuenta: 'socialpadelclubsas@gmail.com' })).json();
  assert.match(sol.codigo, /^[0-9A-F]{6}$/);
  assert.equal(sol.conectado, false);
  assert.deepEqual((await pedir({ accion: 'emparejar', cuenta: 'socialpadelclubsas@gmail.com' }).then((x) => x.json())).codigo, sol.codigo);
  assert.equal((await rpc('bpos_dian_pendientes', { p_contar: true })).correo.solicitudes.length, 1);
  await comoUsuario(CAJERO.id);
  await rechaza(rpc('bpos_dian_correo_aprobar', { p_codigo: sol.codigo }), /administrador/);
  await comoUsuario(ADMIN.id);
  await rechaza(rpc('bpos_dian_correo_aprobar', { p_codigo: 'ZZZZZZ' }), /no existe o ya venció/);
  assert.deepEqual(await rpc('bpos_dian_correo_aprobar', { p_codigo: sol.codigo.toLowerCase() }), { conectado: true, cuenta: 'socialpadelclubsas@gmail.com' });
  assert.deepEqual(await (await pedir({ accion: 'emparejar' })).json(), { conectado: true });
  assert.deepEqual((await rpc('bpos_dian_pendientes', { p_contar: true })).correo.solicitudes, []);
  // Una solicitud vencida (más de 30 minutos) ya no se puede aprobar.
  const vieja = await (await pedir({ accion: 'emparejar' }, 'b2'.repeat(32))).json();
  await db.query(`update bpos_dian_correo_solicitudes set creado_en = now() - interval '31 minutes'`);
  await rechaza(rpc('bpos_dian_correo_aprobar', { p_codigo: vieja.codigo }), /ya venció/);

  const otra = factura({ cufe: 'ab'.repeat(48), numero: 'HL12346' });
  const emitida = factura({ cufe: 'cd'.repeat(48), nit: '902005901', receptor: '1047', numero: 'FVSP9' });

  assert.equal((await pedir({ xmls: [adjunto(factura())] }, 'f'.repeat(64))).status, 401);
  assert.equal((await pedir({ xmls: [adjunto(factura())] }, '')).status, 401);
  let r = await pedir({ mensaje: 'm1', asunto: '900111222;HIELOS;HL12345;01', xmls: [adjunto(factura()), adjunto(otra), adjunto(emitida), 'basura'] });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { recibidas: 2, repetidas: 0, omitidos: 2 });
  r = await pedir({ xmls: [adjunto(factura())] });
  assert.deepEqual(await r.json(), { recibidas: 0, repetidas: 1, omitidos: 0 });
  assert.deepEqual(await (await pedir({ xmls: ['<x/>'] })).json(), { recibidas: 0, repetidas: 0, omitidos: 1 });

  const p = await rpc('bpos_dian_pendientes');
  assert.deepEqual([p.correo.conectado, p.correo.envios, p.correo.recibidas, p.docs.length], [true, 2, 2, 2]);
  assert.deepEqual([p.docs[0].numero, p.docs[0].folio, p.docs[0].comercial, p.docs[0].total, p.docs[0].lineas[0].descripcion],
    ['HL12345', '12345', 'HIELOS DEL CARIBE', 119000, 'BOLSA DE HIELO 12 KG']);
  // La revisión y el registro son los mismos que con el Excel de la DIAN.
  const rev = (await rpc('bpos_dian_revisar', { p_docs: p.docs.map(paraServidor) })).docs;
  assert.deepEqual(rev.map((x) => x.estado), ['nueva', 'nueva']);
  await rpc('bpos_dian_registrar', { p_docs: [{ ...paraServidor(p.docs[0]), accion: 'gasto', categoria: 'proveedores' }, { ...paraServidor(p.docs[1]), accion: 'ignorar' }] });
  assert.equal((await rpc('bpos_dian_pendientes', { p_contar: true })).pendientes, 0);

  // Aprobar otro script deja sin servicio la clave vieja; desconectar, también.
  const nueva = 'c3'.repeat(32);
  const otroCodigo = (await (await pedir({ accion: 'emparejar' }, nueva)).json()).codigo;
  await rpc('bpos_dian_correo_aprobar', { p_codigo: otroCodigo });
  assert.equal((await pedir({ xmls: [adjunto(factura())] })).status, 401);
  assert.equal((await pedir({ xmls: [adjunto(factura())] }, nueva)).status, 200);
  await rpc('bpos_dian_correo_desconectar');
  assert.equal((await pedir({ xmls: [adjunto(factura())] }, nueva)).status, 401);
  assert.ok(llamadas.every((n) => n === 'bpos_dian_correo_recibir' || n === 'bpos_dian_correo_solicitar'));
  // Sin sesión solo se pueden esas dos.
  await comoUsuario('');
  await rechaza(rpc('bpos_dian_correo_aprobar', { p_codigo: otroCodigo }), /./);
  await comoUsuario(ADMIN.id);

  const codigo = scriptCorreo({ url: 'https://bahiapos.netlify.app/.netlify/functions/facturas-correo' });
  assert.match(codigo, /function instalar\(\)/);
  assert.doesNotMatch(codigo, /[0-9a-f]{32}/); // no lleva claves
  new Function(codigo); // es JavaScript válido
});

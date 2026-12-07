// Lectura del Excel «Ventas e ingresos» de Siigo POS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { leerXlsx } from '../src/lib/hoja.js';
import { interpretarVentasSiigo, juntarArchivos, fechaSiigo, numeroSiigo, MAXIMO_SIIGO } from '../src/lib/siigo.js';

const ENCABEZADO = ['Turno', 'Fecha y hora', 'Nro. de comprobante', 'Tipo de comprobante', 'Estado', 'Nro. de identificación', 'Cliente',
  'Vendedor', 'Efectivo', 'Tarjetas', 'Pagos en línea', 'Otros', 'Crédito', 'Devoluciones POS', 'Total'];
const arriba = [['Reporte de ventas'], [], ['SOCIAL PADEL CLUB SAS'], ['902005901'], ['De enero 01 2024 a diciembre 06 2026'], ['Caja: Caja principal']];
const hoja = (filas) => [{ nombre: 'Sheet1', filas: [...arriba, ENCABEZADO, ...filas, [], ['Total General', '', '', '', '', '', '', '', '', '', '', '', '', '', 1], [], ['Procesado en: 07/12/2026 01:16 p. m.']] }];
const fila = (n, fecha, efectivo, tarjetas, otros = 0, extra = {}) => {
  const f = [666, fecha, `FV-4-${n}`, 'Factura de venta', 'Aprobado', 222222222222, 'Consumidor Final', 'Shaira Alejandra',
    efectivo, tarjetas, 0, otros, 0, 0, efectivo + tarjetas + otros];
  for (const [i, v] of Object.entries(extra)) f[i] = v;
  return f;
};

test('lee el Excel de ventas de Siigo POS: encabezado, filas y totales', () => {
  const r = interpretarVentasSiigo(hoja([
    fila(12993, '06/12/2026 22:11', 0, 0, 12000),
    fila(12992, '06/12/2026 09:05', 5000, 1000.5),
    fila(12001, '12/11/2026 00:00', 4000, 0, 0, { 4: 'Rechazado', 5: 43028637, 6: 'tomas capria' }),
  ]));
  assert.equal(r.error, undefined);
  assert.deepEqual([r.empresa, r.nit, r.caja, r.periodo], ['SOCIAL PADEL CLUB SAS', '902005901', 'Caja principal', 'De enero 01 2024 a diciembre 06 2026']);
  assert.equal(r.filas.length, 3, 'no cuenta la fila de «Total General»');
  assert.deepEqual(r.errores, []);
  assert.deepEqual(r.filas[0], {
    comprobante: 'FV-4-12993', turno: 666, fecha: '2026-12-06T22:11:00-05:00', tipo: 'Factura de venta', estado: 'Aprobado',
    cliente_doc: '222222222222', cliente_nombre: 'Consumidor Final', vendedor: 'Shaira Alejandra', caja: 'Caja principal',
    efectivo: 0, tarjetas: 0, pagos_linea: 0, otros: 12000, credito: 0, devoluciones: 0, total: 12000,
  });
  assert.equal(r.filas[2].cliente_doc, '43028637');
  assert.equal(r.total, 12000 + 6000.5 + 4000);
  assert.equal(r.porMedio.efectivo, 9000);
  assert.deepEqual(r.porEstado, { 'Factura de venta · Aprobado': 2, 'Factura de venta · Rechazado': 1 });
  assert.equal(r.desde, '2026-11-12T00:00:00-05:00');
  assert.equal(r.hasta, '2026-12-06T22:11:00-05:00');
});

test('lee el .xlsx real (zip) con textos compartidos', () => {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const filas = hoja([fila(1, '11/01/2026 14:20', 12000, 0)])[0].filas;
  const textos = [];
  const celda = (v, c, r) => {
    const ref = `${String.fromCharCode(65 + c)}${r}`;
    if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
    textos.push(v);
    return `<c r="${ref}" t="s"><v>${textos.length - 1}</v></c>`;
  };
  const sheet = `<worksheet><sheetData>${filas.map((f, i) => `<row r="${i + 1}">${f.map((v, c) => (v === '' || v == null ? '' : celda(v, c, i + 1))).join('')}</row>`).join('')}</sheetData></worksheet>`;
  const zip = zipSync({
    'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/sharedStrings.xml': strToU8(`<sst>${textos.map((t) => `<si><t>${esc(t)}</t></si>`).join('')}</sst>`),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
  });
  const r = interpretarVentasSiigo(leerXlsx(zip));
  assert.equal(r.filas.length, 1);
  assert.equal(r.filas[0].comprobante, 'FV-4-1');
  assert.equal(r.filas[0].fecha, '2026-01-11T14:20:00-05:00');
});

test('fechas y números como los escribe Siigo', () => {
  assert.equal(fechaSiigo('06/12/2026 22:11'), '2026-12-06T22:11:00-05:00');
  assert.equal(fechaSiigo('6/12/2026 10:11 p. m.'), '2026-12-06T22:11:00-05:00');
  assert.equal(fechaSiigo('6/12/2026 12:05 a. m.'), '2026-12-06T00:05:00-05:00');
  assert.equal(fechaSiigo('2026-12-06 07:48'), '2026-12-06T07:48:00-05:00');
  assert.equal(fechaSiigo(46362.5), '2026-12-06T12:00:00-05:00');
  assert.equal(fechaSiigo('31/02/2026 10:00'), null);
  assert.equal(fechaSiigo('hoy'), null);
  assert.equal(numeroSiigo('$ 1.234.567,89'), 1234567.89);
  assert.equal(numeroSiigo('12.000'), 12000);
  assert.equal(numeroSiigo(''), 0);
  assert.equal(numeroSiigo('abc'), null);
});

test('avisa lo que no puede leer y rechaza archivos que no son de Siigo', () => {
  assert.match(interpretarVentasSiigo([{ nombre: 'x', filas: [['Nombre', 'Precio'], ['Agua', 5000]] }]).error, /no parece el Excel/);
  const r = interpretarVentasSiigo(hoja([fila(1, 'ayer', 1000, 0), fila(2, '11/01/2026 10:00', 'mil', 0)]));
  assert.equal(r.filas.length, 0);
  assert.equal(r.errores.length, 2);
  assert.match(r.errores[0], /FV-4-1: la fecha «ayer»/);
});

test('varios archivos: sin repetir facturas, y avisa si Siigo cortó en 10.000 o faltan números', () => {
  const a = { archivo: 'nuevo.xlsx', filas: [] };
  for (let n = 101; n < 101 + MAXIMO_SIIGO; n++) a.filas.push({ comprobante: `FV-4-${n}`, fecha: `2026-06-01T10:00:00-05:00`, total: 1, efectivo: 1, tipo: 'Factura de venta', estado: 'Aprobado' });
  a.filas[0].fecha = '2026-05-01T10:00:00-05:00';
  let j = juntarArchivos([a]);
  assert.equal(j.avisos.length, 1);
  assert.match(j.avisos[0], /máximo que exporta Siigo, y empieza en la FV-4-101.*hasta 01\/05\/2026/);

  const b = { archivo: 'viejo.xlsx', filas: [] };
  for (let n = 1; n <= 101; n++) if (n !== 50) b.filas.push({ comprobante: `FV-4-${n}`, fecha: '2026-04-01T10:00:00-05:00', total: 2, efectivo: 2, tipo: 'Factura de venta', estado: 'Aprobado' });
  j = juntarArchivos([a, b]);
  assert.equal(j.filas.length, MAXIMO_SIIGO + 99, 'la FV-4-101 viene en los dos y cuenta una vez');
  assert.deepEqual(j.avisos, ['Falta 1 número de FV-4 entre el FV-4-1 y el FV-4-10100 (FV-4-50). Si no es a propósito, descarga ese periodo.']);
  assert.equal(j.filas[0].fecha, '2026-04-01T10:00:00-05:00', 'de la más vieja a la más nueva');
});

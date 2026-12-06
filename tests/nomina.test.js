// Lectura de Excel/CSV y nómina desde archivo (sin navegador).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { zipSync, strToU8 } from 'fflate';
import { leerXlsx, fechaCelda } from '../src/lib/hoja.js';
import { leerCsv } from '../src/lib/csv.js';
import { interpretarNomina, mapearNomina, paraRegistrar } from '../src/lib/nomina.js';

const OPC = { hoy: '2026-12-20', fecha: '2026-12-15', periodo: '1ra quincena diciembre 2026', medio: 'transferencia' };

function xlsx(hojaXml, compartidos = []) {
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types/>'),
    'xl/workbook.xml': strToU8('<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Quincena &amp; extras" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0"?><Relationships><Relationship Id="rId1" Type="worksheet" Target="/xl/worksheets/sheet1.xml"/></Relationships>'),
    'xl/sharedStrings.xml': strToU8(`<sst>${compartidos.map((s) => `<si>${s}</si>`).join('')}</sst>`),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${hojaXml}</sheetData></worksheet>`),
  });
}

test('fechas de Excel y de texto', () => {
  assert.equal(fechaCelda(46371), '2026-12-15');
  assert.equal(fechaCelda('15/12/2026'), '2026-12-15');
  assert.equal(fechaCelda('5-1-26'), '2026-01-05');
  assert.equal(fechaCelda('2026-12-15'), '2026-12-15');
  assert.equal(fechaCelda('31/02/2026'), null);
  assert.equal(fechaCelda('mañana'), null);
});

test('lee un .xlsx: textos compartidos, en línea, fórmulas, celdas sin referencia y filas de título', () => {
  const t = (i) => `<c t="s"><v>${i}</v></c>`;
  const hoja = [
    `<row r="1"><c r="A1" t="inlineStr"><is><t>NÓMINA BAHÍA PÁDEL</t></is></c></row>`,
    `<row r="3">${['Nombre', 'Cédula', 'Total devengado', 'Total deducciones', 'Neto a pagar', 'Fecha de pago', 'Forma de pago'].map((_, i) => t(i)).join('')}</row>`,
    `<row r="4"><c r="A4" t="s"><v>7</v></c><c r="B4"><v>1047</v></c><c r="C4"><v>950000</v></c><c r="D4"><v>76000</v></c><c r="E4"><f>C4-D4</f><v>874000</v></c><c r="F4" s="2"><v>46371</v></c><c r="G4" t="str"><v>Bancolombia</v></c></row>`,
    `<row r="5"><c r="A5" t="inlineStr"><is><r><t>Luis </t></r><r><t>Gómez</t></r></is></c><c r="C5"><v>1200000</v></c><c r="D5"><v>96000</v></c><c r="E5"><f>C5-D5</f></c><c r="G5" t="str"><v>Caja</v></c></row>`,
    `<row r="6"><c r="A6" t="s"><v>8</v></c><c r="E6"><v>2078000</v></c></row>`,
  ].join('');
  const compartidos = ['<t>Nombre</t>', '<t>Cédula</t>', '<t>Total devengado</t>', '<t>Total deducciones</t>', '<t>Neto a pagar</t>',
    '<t>Fecha de pago</t>', '<t>Forma de pago</t>', '<r><t>Ana </t></r><r><t xml:space="preserve">Pérez &amp; Cía</t></r><rPh><t>x</t></rPh>', '<t>TOTAL</t>'];
  const [h] = leerXlsx(xlsx(hoja, compartidos));
  assert.equal(h.nombre, 'Quincena & extras');
  assert.equal(h.filas[0][0], 'NÓMINA BAHÍA PÁDEL');
  assert.deepEqual(h.filas[1], []);
  assert.equal(h.filas[3][0], 'Ana Pérez & Cía');
  assert.equal(h.filas[3][4], 874000);

  const r = interpretarNomina([h], OPC);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.columnas, { empleado: 'Nombre', documento: 'Cédula', devengado: 'Total devengado', deducciones: 'Total deducciones', neto: 'Neto a pagar', fecha: 'Fecha de pago', medio: 'Forma de pago' });
  assert.equal(r.pagos.length, 2, 'la fila TOTAL no es un pago');
  const [ana, luis] = r.pagos;
  assert.equal(ana.fila, 4);
  assert.equal(ana.valor, 874000);
  assert.equal(ana.fecha, '2026-12-15');
  assert.equal(ana.medio, 'transferencia');
  assert.equal(ana.periodo, '1ra quincena diciembre 2026');
  assert.equal(ana.descripcion, 'Pago de nómina 1ra quincena diciembre 2026 · Ana Pérez & Cía');
  assert.equal(ana.error, null);
  assert.equal(luis.empleado, 'Luis Gómez');
  assert.equal(luis.valor, 1104000, 'fórmula sin valor guardado: devengado − deducciones');
  assert.equal(luis.medio, 'caja');
  assert.equal(luis.fecha, '2026-12-15', 'sin fecha usa la del POS');
});

test('CSV con punto y coma, números con puntos, avisos y errores por fila', () => {
  const filas = leerCsv([
    'Empleado;Periodo;Tipo;Días;Salario;Deducciones;Neto;Fecha',
    'Tania;Noviembre 2026;Pago;30;"1.423.500";113.880;1.309.620;30/11/2026',
    'Shaira;Noviembre 2026;Prima;;;;650.000;',
    ';Noviembre 2026;Seguridad social;;;;480.000;',
    'Sin valor;Noviembre 2026;;;;;;',
    'Caja3;Noviembre 2026;;;1.000.000;80.000;900.000;31/12/2026',
    'Raro;;;;abc;;;',
    'Doble;;;;1.000.000;100.000;950.000;',
  ].join('\n'));
  const r = interpretarNomina([{ nombre: 'n.csv', filas }], OPC);
  const p = Object.fromEntries(r.pagos.map((x) => [x.empleado || 'PILA', x]));
  assert.equal(p.Tania.valor, 1309620);
  assert.equal(p.Tania.devengado, 1423500);
  assert.equal(p.Tania.dias, 30);
  assert.equal(p.Tania.fecha, '2026-11-30');
  assert.equal(p.Shaira.tipo, 'prestaciones');
  assert.equal(p.PILA.tipo, 'seguridad_social');
  assert.equal(p.PILA.error, null, 'la seguridad social no necesita empleado');
  assert.equal(p.PILA.descripcion, 'Seguridad social (PILA) Noviembre 2026');
  assert.match(p['Sin valor'].error, /valor a pagar/);
  assert.match(p.Caja3.error, /fecha/, 'fecha futura');
  assert.match(p.Raro.error, /número/);
  assert.equal(p.Doble.valor, 950000);
  assert.match(p.Doble.avisos[0], /neto/);
  assert.equal(p.Doble.periodo, '1ra quincena diciembre 2026');
  const env = paraRegistrar([p.Tania])[0];
  assert.deepEqual(env.detalle, { tipo: 'pago', empleado: 'Tania', documento: null, cargo: null, periodo: 'Noviembre 2026', dias: 30, devengado: 1423500, deducciones: 113880 });
});

test('sin columnas reconocibles explica qué falta; la plantilla del POS se lee', () => {
  assert.match(interpretarNomina([{ nombre: 'x', filas: [['A', 'B'], ['1', '2']] }], OPC).error, /Empleado/);
  assert.deepEqual(mapearNomina(['Nombre', 'Salario', 'Total devengado']), { empleado: 0, devengado: 2 });
  const hojas = leerXlsx(new Uint8Array(readFileSync(new URL('../public/plantilla-nomina.xlsx', import.meta.url))));
  assert.deepEqual(hojas.map((h) => h.nombre), ['Nómina', 'Instrucciones']);
  const r = interpretarNomina(hojas, OPC);
  assert.match(r.error, /ningún pago/, 'las filas de ejemplo no se registran');
});

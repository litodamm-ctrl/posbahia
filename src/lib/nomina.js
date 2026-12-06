// Nómina desde un Excel o CSV: reconoce las columnas por su nombre y arma los pagos para revisarlos
// antes de registrarlos (cada pago es un gasto de nómina).
import { parseNumero } from './format.js';
import { fechaCelda } from './hoja.js';

export const TIPOS_NOMINA = {
  pago: 'Pago de nómina',
  seguridad_social: 'Seguridad social (PILA)',
  prestaciones: 'Prestaciones (prima, cesantías, vacaciones)',
  liquidacion: 'Liquidación',
};

const quitarTildes = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const norm = (s) => quitarTildes(String(s ?? '').toLowerCase()).replace(/[^a-z0-9]+/g, ' ').trim();

// En orden de preferencia: si el archivo trae «Devengado» y «Salario», se usa «Devengado».
const ALIAS = {
  empleado: ['empleado', 'nombre', 'nombres', 'trabajador', 'colaborador', 'nombre empleado', 'nombre del empleado', 'nombres y apellidos', 'nombre completo', 'apellidos y nombres'],
  documento: ['documento', 'cedula', 'cc', 'c c', 'identificacion', 'numero de documento', 'no documento', 'n documento', 'documento de identidad'],
  cargo: ['cargo', 'puesto', 'oficio'],
  periodo: ['periodo', 'quincena', 'mes', 'periodo de pago'],
  tipo: ['tipo', 'tipo de pago', 'concepto', 'tipo pago'],
  dias: ['dias', 'dias trabajados', 'dias laborados', 'dias liquidados', 'no dias'],
  devengado: ['devengado', 'total devengado', 'devengados', 'total ingresos', 'bruto', 'salario', 'sueldo', 'salario basico', 'basico', 'sueldo basico'],
  deducciones: ['deducciones', 'total deducciones', 'deduccion', 'descuentos', 'total descuentos'],
  neto: ['neto', 'neto a pagar', 'total a pagar', 'neto pagado', 'valor pagado', 'total pagado', 'a pagar', 'valor', 'pago', 'valor a pagar'],
  fecha: ['fecha', 'fecha de pago', 'fecha pago'],
  medio: ['medio', 'medio de pago', 'forma de pago', 'metodo de pago'],
  referencia: ['referencia', 'comprobante', 'observaciones', 'observacion', 'nota', 'notas'],
};
export const COLUMNAS = {
  empleado: 'Empleado', documento: 'Documento', cargo: 'Cargo', periodo: 'Periodo', tipo: 'Tipo', dias: 'Días',
  devengado: 'Devengado', deducciones: 'Deducciones', neto: 'Neto a pagar', fecha: 'Fecha de pago', medio: 'Medio', referencia: 'Referencia',
};

export function mapearNomina(encabezados) {
  const n = encabezados.map(norm);
  const mapa = {};
  for (const [campo, alias] of Object.entries(ALIAS)) {
    for (const a of alias) {
      const i = n.findIndex((h, j) => h === a && !Object.values(mapa).includes(j));
      if (i >= 0) { mapa[campo] = i; break; }
    }
  }
  return mapa;
}

const tipoDe = (v) => {
  const s = norm(v);
  if (!s) return null;
  if (/liquidac/.test(s)) return 'liquidacion';
  if (/seguridad|pila|aporte|salud|pension|arl|parafiscal/.test(s)) return 'seguridad_social';
  if (/prestac|prima|cesant|vacacion|intereses/.test(s)) return 'prestaciones';
  return 'pago';
};
const medioDe = (v) => {
  const s = norm(v);
  if (!s) return null;
  if (/caja/.test(s)) return 'caja';
  if (/efectivo|cash/.test(s)) return 'efectivo';
  if (/tarjeta|credito|debito/.test(s)) return 'tarjeta';
  if (/transfer|banco|bancolombia|davivienda|bbva|nequi|daviplata|pse|consign/.test(s)) return 'transferencia';
  return 'otro';
};
const pesosDe = (v) => {
  if (v === '' || v == null) return null;
  const n = parseNumero(v);
  return Number.isFinite(n) ? Math.round(n) : NaN;
};

/**
 * hojas: [{ nombre, filas }] de leerHoja. opciones: { hoy, fecha, periodo, medio } (valores por defecto).
 * Devuelve { hoja, columnas: { campo: encabezado }, pagos: [...] } o { error }.
 */
export function interpretarNomina(hojas, { hoy, fecha, periodo = '', medio = 'transferencia' }) {
  let hallada = null;
  for (const h of hojas) {
    for (let i = 0; i < Math.min(h.filas.length, 15) && !hallada; i++) {
      const mapa = mapearNomina(h.filas[i] || []);
      if (mapa.empleado != null && (mapa.neto != null || mapa.devengado != null)) hallada = { h, i, mapa };
    }
    if (hallada) break;
  }
  if (!hallada) {
    return { error: 'No encontré las columnas. El archivo necesita al menos «Empleado» y «Neto a pagar» (o «Devengado»). Usa la plantilla si tienes dudas.' };
  }
  const { h, i: fEnc, mapa } = hallada;
  const enc = h.filas[fEnc];
  const columnas = Object.fromEntries(Object.entries(mapa).map(([k, i]) => [k, String(enc[i]).trim()]));
  const pagos = [];
  for (let f = fEnc + 1; f < h.filas.length; f++) {
    const r = h.filas[f] || [];
    const celda = (k) => (mapa[k] != null ? r[mapa[k]] ?? '' : '');
    const txt = (k) => String(celda(k)).replace(/\s+/g, ' ').trim();
    if (Object.keys(mapa).every((k) => txt(k) === '')) continue;
    const empleado = txt('empleado');
    // Totales al final y las filas de ejemplo de la plantilla no son pagos.
    if (/^(total|ejemplo)/.test(norm(empleado)) || (!empleado && !txt('neto') && !txt('devengado'))) continue;
    const tipo = tipoDe(celda('tipo')) || 'pago';
    const devengado = pesosDe(celda('devengado'));
    const deducciones = pesosDe(celda('deducciones'));
    const neto = pesosDe(celda('neto'));
    const diasN = txt('dias') === '' ? null : parseNumero(celda('dias'));
    const avisos = [];
    let error = null;
    let valor = neto;
    if (valor == null && devengado != null) valor = devengado - (deducciones || 0);
    if (neto != null && devengado != null && Math.abs(devengado - (deducciones || 0) - neto) > 1) {
      avisos.push('El neto no es devengado menos deducciones: se registra el neto.');
    }
    const fechaTxt = txt('fecha');
    const fechaPago = fechaTxt ? fechaCelda(celda('fecha')) : fecha;
    const per = txt('periodo') || periodo.trim();
    if (!empleado && tipo !== 'seguridad_social') error = 'Falta el nombre del empleado.';
    else if ([devengado, deducciones, neto].some((x) => Number.isNaN(x)) || (diasN != null && !Number.isFinite(diasN))) error = 'Hay un número que no se entiende.';
    else if (!(valor > 0)) error = 'Falta el valor a pagar.';
    else if ((devengado ?? 0) < 0 || (deducciones ?? 0) < 0) error = 'Devengado y deducciones no pueden ser negativos.';
    else if (!fechaPago || fechaPago < '2020-01-01' || fechaPago > hoy) error = fechaTxt ? `No entiendo la fecha «${fechaTxt}».` : 'Revisa la fecha.';
    const descripcion = `${TIPOS_NOMINA[tipo]}${per ? ` ${per}` : ''}${empleado && tipo !== 'seguridad_social' ? ` · ${empleado}` : ''}`;
    pagos.push({
      fila: f + 1, empleado, documento: txt('documento'), cargo: txt('cargo'), periodo: per, tipo,
      dias: diasN, devengado, deducciones, valor, fecha: fechaPago, medio: medioDe(celda('medio')) || medio,
      referencia: txt('referencia'), descripcion, avisos, error,
    });
  }
  if (!pagos.length) return { error: 'El archivo tiene los encabezados pero ningún pago debajo.' };
  if (pagos.length > 300) return { error: 'Máximo 300 pagos por archivo.' };
  return { hoja: h.nombre, columnas, pagos };
}

/** Lo que se manda a bpos_guardar_nomina_lote. */
export const paraRegistrar = (pagos) => pagos.map((p) => ({
  fila: p.fila, fecha: p.fecha, descripcion: p.descripcion.slice(0, 200), beneficiario: p.empleado || null,
  valor: p.valor, medio: p.medio, referencia: p.referencia || null,
  detalle: {
    tipo: p.tipo, empleado: p.empleado || null, documento: p.documento || null, cargo: p.cargo || null, periodo: p.periodo || null,
    dias: p.dias, devengado: p.devengado, deducciones: p.deducciones,
  },
}));

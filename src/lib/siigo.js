// Lectura del Excel «Ventas e ingresos» de Siigo POS (Reportes → Ventas e ingresos → Descargar Excel).
// Cada fila es un documento: turno, fecha y hora, comprobante, tipo, estado, cliente, vendedor,
// lo cobrado por medio de pago y el total. Siigo no exporta los productos de cada factura.

/** Siigo exporta como máximo 10.000 documentos por archivo. */
export const MAXIMO_SIIGO = 10000;

const quitarTildes = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const norm = (s) => quitarTildes(String(s ?? '').toLowerCase()).replace(/[^a-z0-9]+/g, ' ').trim();
const limpio = (s) => String(s ?? '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();

const COLUMNAS = {
  turno: ['turno', 'no turno', 'nro turno'],
  fecha: ['fecha y hora', 'fecha'],
  comprobante: ['nro de comprobante', 'no de comprobante', 'numero de comprobante', 'comprobante'],
  tipo: ['tipo de comprobante', 'tipo'],
  estado: ['estado'],
  cliente_doc: ['nro de identificacion', 'no de identificacion', 'identificacion', 'documento'],
  cliente_nombre: ['cliente'],
  vendedor: ['vendedor'],
  efectivo: ['efectivo'],
  tarjetas: ['tarjetas', 'tarjeta'],
  pagos_linea: ['pagos en linea', 'pago en linea'],
  otros: ['otros'],
  credito: ['credito'],
  devoluciones: ['devoluciones pos', 'devoluciones'],
  total: ['total', 'total ventas'],
};
const OBLIGATORIAS = ['fecha', 'comprobante', 'total'];
const MEDIOS = ['efectivo', 'tarjetas', 'pagos_linea', 'otros', 'credito', 'devoluciones'];

/** Número de una celda: 12000, «12.000», «$ 12.000,50». */
export function numeroSiigo(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = limpio(v).replace(/[$\s]/g, '');
  if (s === '' || s === '-') return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const dos = (n) => String(n).padStart(2, '0');
function armarFecha(a, m, d, h = 0, mi = 0, se = 0) {
  const f = new Date(Date.UTC(a, m - 1, d, h, mi, se));
  if (f.getUTCFullYear() !== a || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d || h > 23 || mi > 59 || se > 59) return null;
  return `${a}-${dos(m)}-${dos(d)}T${dos(h)}:${dos(mi)}:${dos(se)}-05:00`;
}

/**
 * Fecha y hora de Siigo (hora de Colombia) en ISO con -05:00:
 * «06/12/2026 22:11», «6/12/2026 10:11 p. m.», «2026-12-06 22:11» o número de serie de Excel.
 */
export function fechaSiigo(v) {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const ms = Math.round((v - 25569) * 86400) * 1000;
    const f = new Date(ms);
    return armarFecha(f.getUTCFullYear(), f.getUTCMonth() + 1, f.getUTCDate(), f.getUTCHours(), f.getUTCMinutes(), f.getUTCSeconds());
  }
  const s = limpio(v).toLowerCase();
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ t]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(a|p)?\.?\s*(?:m\.?)?)?$/.exec(s);
  let a, mes, d;
  if (m) { d = +m[1]; mes = +m[2]; a = +m[3]; }
  else {
    m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ t]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(a|p)?\.?\s*(?:m\.?)?)?$/.exec(s);
    if (!m) return null;
    a = +m[1]; mes = +m[2]; d = +m[3];
  }
  let h = m[4] != null ? +m[4] : 0;
  if (m[7]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[7] === 'p' ? 12 : 0);
  }
  return armarFecha(a, mes, d, h, m[5] != null ? +m[5] : 0, m[6] != null ? +m[6] : 0);
}

const documento = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.round(v)) : '';
  return limpio(v).replace(/[\s.]/g, '').toUpperCase();
};

/** Ubica la fila de encabezados y la columna de cada campo. */
function encabezados(filas) {
  for (let i = 0; i < Math.min(filas.length, 40); i++) {
    const n = (filas[i] || []).map(norm);
    const mapa = {};
    for (const [campo, alias] of Object.entries(COLUMNAS)) {
      const j = n.findIndex((h, k) => alias.includes(h) && !Object.values(mapa).includes(k));
      if (j >= 0) mapa[campo] = j;
    }
    if (OBLIGATORIAS.every((c) => mapa[c] != null) && Object.keys(mapa).length >= 6) return { fila: i, mapa };
  }
  return null;
}

/**
 * Interpreta las hojas de leerHoja() como un Excel de ventas de Siigo POS.
 * Devuelve { hoja, empresa, nit, periodo, caja, filas, errores, total, desde, hasta, porEstado } o { error }.
 * Cada fila queda lista para bpos_siigo_importar.
 */
export function interpretarVentasSiigo(hojas) {
  let h = null, enc = null;
  for (const x of hojas) { enc = encabezados(x.filas); if (enc) { h = x; break; } }
  if (!enc) {
    return { error: 'Este archivo no parece el Excel «Ventas e ingresos» de Siigo POS: no encontré las columnas «Nro. de comprobante», «Fecha y hora» y «Total».' };
  }
  const arriba = h.filas.slice(0, enc.fila).map((f) => limpio((f || []).find((c) => limpio(c) !== '') ?? '')).filter(Boolean);
  const caja = arriba.find((t) => /^caja\s*:/i.test(t))?.replace(/^caja\s*:\s*/i, '') || '';
  const periodo = arriba.find((t) => /^de\s.+\sa\s/i.test(t)) || '';
  const nit = arriba.find((t) => /^\d{6,12}(-\d)?$/.test(t)) || '';
  const empresa = arriba.find((t) => t !== nit && t !== periodo && !/^caja\s*:/i.test(t) && !/^reporte/i.test(t)) || '';

  const { mapa } = enc;
  const celda = (f, campo) => (mapa[campo] == null ? '' : f[mapa[campo]]);
  const filas = [];
  const errores = [];
  const vistos = new Map();
  for (let i = enc.fila + 1; i < h.filas.length; i++) {
    const f = h.filas[i] || [];
    const comp = limpio(celda(f, 'comprobante')).toUpperCase();
    if (!comp) continue;
    if (!/^[A-Z0-9]+(-[A-Z0-9]+)*-\d{1,15}$/.test(comp)) {
      if (/^total/i.test(limpio(f[0])) || /^total/i.test(comp)) continue;
      errores.push(`Fila ${i + 1}: «${comp}» no es un número de comprobante.`);
      continue;
    }
    const fecha = fechaSiigo(celda(f, 'fecha'));
    const total = numeroSiigo(celda(f, 'total'));
    const medios = Object.fromEntries(MEDIOS.map((m) => [m, numeroSiigo(celda(f, m))]));
    if (!fecha) { errores.push(`${comp}: la fecha «${limpio(celda(f, 'fecha'))}» no se entiende.`); continue; }
    if (total == null || Object.values(medios).some((x) => x == null)) { errores.push(`${comp}: hay un valor que no es un número.`); continue; }
    const turno = numeroSiigo(celda(f, 'turno'));
    const fila = {
      comprobante: comp,
      turno: Number.isInteger(turno) && turno > 0 ? turno : null,
      fecha,
      tipo: limpio(celda(f, 'tipo')) || 'Factura de venta',
      estado: limpio(celda(f, 'estado')) || 'Aprobado',
      cliente_doc: documento(celda(f, 'cliente_doc')) || null,
      cliente_nombre: limpio(celda(f, 'cliente_nombre')) || null,
      vendedor: limpio(celda(f, 'vendedor')) || null,
      caja: caja || null,
      ...medios,
      total,
    };
    if (vistos.has(comp)) filas[vistos.get(comp)] = fila;
    else { vistos.set(comp, filas.length); filas.push(fila); }
  }
  if (!filas.length && !errores.length) return { error: 'El archivo no trae facturas.' };
  return { hoja: h.nombre, empresa, nit, periodo, caja, filas, errores, ...resumenFilas(filas) };
}

/** Totales y rango de unas filas ya interpretadas. */
export function resumenFilas(filas) {
  let total = 0, desde = null, hasta = null;
  const porEstado = {};
  const porMedio = Object.fromEntries(MEDIOS.map((m) => [m, 0]));
  for (const f of filas) {
    total += f.total;
    for (const m of MEDIOS) porMedio[m] += f[m] || 0;
    if (!desde || f.fecha < desde) desde = f.fecha;
    if (!hasta || f.fecha > hasta) hasta = f.fecha;
    const k = `${f.tipo} · ${f.estado}`;
    porEstado[k] = (porEstado[k] || 0) + 1;
  }
  const r2 = (n) => Math.round(n * 100) / 100;
  return { total: r2(total), porMedio: Object.fromEntries(Object.entries(porMedio).map(([k, v]) => [k, r2(v)])), desde, hasta, porEstado };
}

/**
 * Junta varios archivos (sin repetir comprobantes) y revisa:
 * archivos con 10.000 filas (Siigo cortó el periodo) y números de factura que faltan entre el primero y el último.
 */
export function juntarArchivos(lecturas) {
  const porComp = new Map();
  for (const l of lecturas) for (const f of l.filas || []) porComp.set(f.comprobante, f);
  const filas = [...porComp.values()];
  const avisos = [];
  const numero = (c) => { const m = /^(.*)-(\d+)$/.exec(c); return [m[1], Number(m[2])]; };
  for (const l of lecturas) {
    if ((l.filas?.length || 0) < MAXIMO_SIIGO) continue;
    // Siigo deja las 10.000 más recientes: lo que falta es lo anterior a la factura más vieja del archivo.
    // Si otro archivo trae la factura anterior (o es la número 1), el periodo quedó completo.
    const vieja = l.filas.reduce((a, f) => (f.fecha < a.fecha ? f : a));
    const [p, n] = numero(vieja.comprobante);
    const cubierto = n <= 1 || lecturas.some((o) => o !== l && (o.filas || []).some((f) => f.comprobante === `${p}-${n - 1}`));
    if (!cubierto) {
      avisos.push(`«${l.archivo}» trae ${MAXIMO_SIIGO.toLocaleString('es-CO')} facturas, el máximo que exporta Siigo, y empieza en la ${vieja.comprobante}: si no has subido lo anterior, descarga en Siigo el periodo hasta ${vieja.fecha.slice(8, 10)}/${vieja.fecha.slice(5, 7)}/${vieja.fecha.slice(0, 4)} y súbelo también.`);
    }
  }
  const porPrefijo = {};
  for (const f of filas) {
    const m = /^(.*)-(\d+)$/.exec(f.comprobante);
    (porPrefijo[m[1]] ||= []).push(Number(m[2]));
  }
  for (const [p, nums] of Object.entries(porPrefijo)) {
    nums.sort((a, b) => a - b);
    let faltan = 0;
    const ejemplos = [];
    for (let i = 1; i < nums.length; i++) {
      const hueco = nums[i] - nums[i - 1] - 1;
      if (hueco > 0) {
        faltan += hueco;
        if (ejemplos.length < 3) ejemplos.push(hueco === 1 ? `${p}-${nums[i - 1] + 1}` : `${p}-${nums[i - 1] + 1} a ${p}-${nums[i] - 1}`);
      }
    }
    if (faltan > 0) avisos.push(`${faltan === 1 ? 'Falta 1 número' : `Faltan ${faltan.toLocaleString('es-CO')} números`} de ${p} entre el ${p}-${nums[0]} y el ${p}-${nums[nums.length - 1]} (${ejemplos.join(', ')}${faltan > ejemplos.length ? '…' : ''}). Si no es a propósito, descarga ese periodo.`);
  }
  filas.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
  return { filas, avisos, ...resumenFilas(filas) };
}

// Lectura de hojas de cálculo en el navegador (y en Node para las pruebas): Excel .xlsx y CSV.
// Devuelve las hojas como filas de celdas: los números de Excel llegan como número, el resto como texto.
import { unzipSync, strFromU8 } from 'fflate';
import { leerCsv } from './csv.js';

const MAX_ARCHIVO = 30 * 1024 * 1024;
const MAX_PARTE = 150 * 1024 * 1024;

const ENTIDADES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const texto = (s) => s
  .replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (m, e) => {
    if (e[0] !== '#') return ENTIDADES[e.toLowerCase()] ?? m;
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
  })
  .replace(/_x([0-9a-f]{4})_/gi, (m, h) => String.fromCharCode(parseInt(h, 16)));
const atributo = (attrs, nombre) => new RegExp(`(?:^|\\s)${nombre}="([^"]*)"`).exec(attrs)?.[1];
const textosT = (xml) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g)]
  .map((m) => texto(m[1] || '')).join('');
const columna = (ref) => {
  const letras = /^([A-Z]+)/.exec(ref || '')?.[1];
  if (!letras) return null;
  let n = 0;
  for (const ch of letras) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};
const ruta = (base, destino) => {
  if (destino.startsWith('/')) return destino.slice(1);
  const partes = base.split('/').slice(0, -1);
  for (const p of destino.split('/')) {
    if (p === '..') partes.pop(); else if (p !== '.') partes.push(p);
  }
  return partes.join('/');
};

/** Lee un .xlsx (zip con XML) y devuelve [{ nombre, filas }]. maxFilas: hasta qué fila leer (20.000 por defecto). */
export function leerXlsx(bytes, { maxFilas = 20000 } = {}) {
  let archivos;
  try {
    archivos = unzipSync(bytes, { filter: (f) => f.originalSize <= MAX_PARTE && /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(f.name) });
  } catch {
    throw new Error('No pude abrir el archivo. Guárdalo de nuevo como Excel (.xlsx) o como CSV.');
  }
  // Algunos programas (Siigo Nube) escriben las etiquetas con prefijo: <x:row>, <x:c>… Se quitan.
  const leer = (n) => (archivos[n] ? strFromU8(archivos[n]).replace(/<(\/?)[A-Za-z][\w.-]*:(?=[A-Za-z])/g, '<$1') : null);
  const libro = leer('xl/workbook.xml');
  if (!libro) throw new Error('El archivo no parece un Excel .xlsx. Guárdalo como .xlsx o como CSV.');
  const rels = leer('xl/_rels/workbook.xml.rels') || '';
  const destinos = Object.fromEntries([...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)]
    .map((m) => [atributo(m[1], 'Id'), atributo(m[1], 'Target')]));
  const compartidos = [...(leer('xl/sharedStrings.xml') || '').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g)].map((m) => textosT(m[1] || ''));
  const hojas = [];
  for (const m of libro.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const id = atributo(m[1], 'r:id');
    const destino = destinos[id];
    const xml = destino && leer(ruta('xl/workbook.xml', destino));
    if (!xml) continue;
    const filas = [];
    let siguienteFila = 0;
    for (const f of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const r = Number(atributo(f[1], 'r'));
      const nf = Number.isInteger(r) && r > 0 ? r - 1 : siguienteFila;
      siguienteFila = nf + 1;
      if (nf > maxFilas) break;
      const celdas = [];
      let siguienteCol = 0;
      for (const c of (f[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const col = columna(atributo(c[1], 'r')) ?? siguienteCol;
        siguienteCol = col + 1;
        if (col > 200) continue;
        const t = atributo(c[1], 't');
        const cuerpo = c[2] || '';
        const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(cuerpo)?.[1];
        let valor = '';
        if (t === 's') valor = compartidos[Number(v)] ?? '';
        else if (t === 'inlineStr') valor = textosT(cuerpo);
        else if (t === 'str' || t === 'e' || t === 'd') valor = texto(v ?? '');
        else if (t === 'b') valor = v === '1' ? 'VERDADERO' : 'FALSO';
        else if (v != null && v !== '') valor = Number.isFinite(Number(v)) ? Number(v) : texto(v);
        celdas[col] = valor;
      }
      for (let i = 0; i < celdas.length; i++) if (celdas[i] === undefined) celdas[i] = '';
      filas[nf] = celdas;
    }
    for (let i = 0; i < filas.length; i++) if (!filas[i]) filas[i] = [];
    hojas.push({ nombre: texto(atributo(m[1], 'name') || `Hoja ${hojas.length + 1}`), filas });
  }
  if (!hojas.length) throw new Error('El Excel no tiene hojas con datos.');
  return hojas;
}

/** Lee un archivo del navegador (.xlsx o .csv/.txt) y devuelve [{ nombre, filas }]. */
export async function leerHoja(file, opciones) {
  if (!file) throw new Error('Elige el archivo.');
  if (file.size > MAX_ARCHIVO) throw new Error('El archivo pesa más de 30 MB.');
  if (/\.xls$/i.test(file.name)) throw new Error('Ese es el formato viejo de Excel (.xls). En Excel: Archivo → Guardar como → «Libro de Excel (.xlsx)».');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return leerXlsx(bytes, opciones);
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error('Ese es el formato viejo de Excel (.xls). Guárdalo como .xlsx o como CSV.');
  const t = new TextDecoder('utf-8').decode(bytes);
  // Si no es UTF-8 válido (CSV guardado en Windows), se lee como Latin-1.
  const txt = t.includes('�') ? new TextDecoder('windows-1252').decode(bytes) : t;
  return [{ nombre: file.name, filas: leerCsv(txt) }];
}

/** Día de una celda de fecha: número de serie de Excel, «15/12/2026», «15-12-2026» o «2026-12-15». */
export function fechaCelda(v) {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000).toISOString().slice(0, 10);
  }
  const s = String(v ?? '').trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return valida(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  if (m) return valida(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  return null;
}
function valida(a, mes, d) {
  const f = new Date(Date.UTC(a, mes - 1, d));
  return f.getUTCFullYear() === a && f.getUTCMonth() === mes - 1 && f.getUTCDate() === d ? f.toISOString().slice(0, 10) : null;
}

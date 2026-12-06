const COP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
const NUM = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 });
export const TZ = 'America/Bogota';

export const pesos = (n) => COP.format(Math.round(Number(n) || 0)).replace(/\s/g, ' ');
export const num = (n) => NUM.format(Number(n) || 0);

export function fechaHora(iso) {
  if (!iso) return '';
  return new Intl.DateTimeFormat('es-CO', { timeZone: TZ, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}
export function hora(iso) {
  if (!iso) return '';
  return new Intl.DateTimeFormat('es-CO', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}
export function fechaLarga(iso) {
  return new Intl.DateTimeFormat('es-CO', { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short', hour12: false }).format(iso ? new Date(iso) : new Date());
}
/** Fecha de hoy (o desplazada) en Bogotá, formato YYYY-MM-DD. */
export function diaBogota(offsetDias = 0) {
  const d = new Date(Date.now() + offsetDias * 86400000);
  return d.toLocaleDateString('en-CA', { timeZone: TZ });
}
/** Día de operación: antes de la hora de corte (06:00) sigue contando el día anterior. */
export function diaJornada(corte = '06:00', offsetDias = 0) {
  const [h, m] = String(corte || '06:00').split(':').map(Number);
  const d = new Date(Date.now() - ((h || 0) * 60 + (m || 0)) * 60000 + offsetDias * 86400000);
  return d.toLocaleDateString('en-CA', { timeZone: TZ });
}
export function minutosDesde(iso, ahora = new Date()) {
  return Math.max(0, Math.round((new Date(ahora) - new Date(iso)) / 60000));
}
export function duracion(min) {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
/** Convierte "8.000", "$ 8,000", "8000,50" o 8000 en número. */
export function parseNumero(v) {
  if (typeof v === 'number') return v;
  let s = String(v ?? '').replace(/[^\d.,-]/g, '');
  if (!s) return NaN;
  const lastDot = s.lastIndexOf('.'), lastComma = s.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = lastDot > lastComma ? '.' : ',';
    const mil = dec === '.' ? ',' : '.';
    s = s.split(mil).join('').replace(dec, '.');
  } else if (lastComma >= 0) {
    s = /,\d{3}$/.test(s) && s.split(',').length >= 2 ? s.split(',').join('') : s.replace(',', '.');
  } else if (lastDot >= 0) {
    s = /\.\d{3}$/.test(s) ? s.split('.').join('') : s;
  }
  return Number(s);
}
export const metodoNombre = {
  efectivo: 'Efectivo', tarjeta: 'Datáfono', transferencia: 'Transferencia', nequi: 'Nequi', daviplata: 'Daviplata', otro: 'Otro',
};
/** Categorías de gastos (Administración → Gastos y Caja → Registrar gasto). */
export const CATEGORIAS_GASTO = [
  { valor: 'nomina', texto: 'Nómina' },
  { valor: 'arriendo', texto: 'Arriendo' },
  { valor: 'servicios', texto: 'Servicios públicos' },
  { valor: 'proveedores', texto: 'Proveedores y compras' },
  { valor: 'mantenimiento', texto: 'Mantenimiento' },
  { valor: 'impuestos', texto: 'Impuestos' },
  { valor: 'publicidad', texto: 'Publicidad' },
  { valor: 'otros', texto: 'Otros gastos' },
];
export const areaNombre = { bar: 'Bar', cafeteria: 'Cafetería', canchas: 'Canchas y clases', tienda: 'Pro shop', otros: 'Otros' };

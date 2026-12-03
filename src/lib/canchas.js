// Precio de cancha por bloques de 30 minutos según la franja en que empieza cada bloque.
export const aMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + (m || 0); };
export const aHHMM = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

export function horarios(cfg) {
  const ini = aMin(cfg?.primera || '06:00'), fin = aMin(cfg?.ultima || '23:00');
  const out = [];
  for (let t = ini; t <= fin; t += 30) out.push(aHHMM(t));
  return out;
}

export function precioCancha(franjas = [], inicio, duracionMin) {
  const t0 = aMin(inicio);
  let total = 0, fuera = false;
  const bloques = [];
  for (let t = t0; t < t0 + duracionMin; t += 30) {
    const f = franjas.find((x) => t >= aMin(x.desde) && t < aMin(x.hasta));
    if (!f) { fuera = true; bloques.push({ desde: aHHMM(t), precio: null }); continue; }
    const p = Math.round(Number(f.hora) / 2);
    total += p;
    bloques.push({ desde: aHHMM(t), precio: p, hora: Number(f.hora) });
  }
  // Agrupa bloques seguidos con la misma tarifa para mostrar el detalle
  const detalle = [];
  for (const b of bloques) {
    const ult = detalle.at(-1);
    if (ult && ult.hora === b.hora) { ult.min += 30; ult.precio += b.precio ?? 0; }
    else detalle.push({ desde: b.desde, min: 30, hora: b.hora ?? null, precio: b.precio ?? 0 });
  }
  return { total, fuera, detalle, fin: aHHMM(t0 + duracionMin) };
}

/** Hora de inicio sugerida: la media hora en curso (hora de Bogotá). */
export function horaSugerida(cfg, ahora = new Date()) {
  const s = ahora.toLocaleTimeString('en-GB', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false });
  const m = aMin(s);
  const r = m - (m % 30);
  const lista = horarios(cfg);
  const h = aHHMM(r);
  return lista.includes(h) ? h : lista[0];
}

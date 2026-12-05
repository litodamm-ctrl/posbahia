// Impuestos incluidos en el precio: base = valor / (1 + %).
export function impuestosIncluidos(items, descuento = 0) {
  const subtotal = items.reduce((a, i) => a + Number(i.importe || 0), 0);
  const factor = subtotal > 0 ? (subtotal - Math.min(descuento, subtotal)) / subtotal : 0;
  const grupos = new Map();
  for (const i of items) {
    const pct = Number(i.impuesto_pct || 0);
    const clave = `${i.impuesto} ${pct}`;
    const bruto = Number(i.importe || 0) * factor;
    const g = grupos.get(clave) || { impuesto: i.impuesto, pct, bruto: 0, valor: 0 };
    g.bruto += bruto;
    g.valor += bruto - bruto / (1 + pct / 100);
    grupos.set(clave, g);
  }
  return [...grupos.values()].filter((g) => g.pct > 0).map((g) => ({ ...g, bruto: Math.round(g.bruto), valor: Math.round(g.valor) }));
}

// A registered card payment activates invoicing, including mixed payments.
export function requiereFactura(pagos = []) {
  return pagos.some(p => p.metodo === 'tarjeta' && !p.anulado && Number(p.monto) > 0);
}


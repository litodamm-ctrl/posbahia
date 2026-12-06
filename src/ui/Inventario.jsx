import { useEffect, useMemo, useState } from 'react';
import { usePos, Modal, Dinero, Campo, Seg } from './comun.jsx';
import { pesos, num, fechaHora, parseNumero, areaNombre } from '../lib/format.js';
import { mapearEncabezados, escribirCsv, descargar } from '../lib/csv.js';

const IMPUESTOS = [
  { valor: 'INC|8', texto: 'INC 8 %' },
  { valor: 'IVA|19', texto: 'IVA 19 %' },
  { valor: 'IVA|5', texto: 'IVA 5 %' },
  { valor: 'EXENTO|0', texto: 'Sin impuesto' },
];

export default function Inventario() {
  const { catalogo, esAdmin } = usePos();
  const [q, setQ] = useState('');
  const [filtro, setFiltro] = useState('todos');
  const [modal, setModal] = useState(null);
  const catDe = useMemo(() => Object.fromEntries(catalogo.categorias.map((c) => [c.id, c])), [catalogo.categorias]);
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  const lista = catalogo.productos.filter((p) => {
    if (q && !norm(p.nombre).includes(norm(q)) && !norm(p.codigo).includes(norm(q))) return false;
    if (filtro === 'stock') return p.controla_stock && p.activo;
    if (filtro === 'bajo') return p.controla_stock && p.activo && Number(p.stock) <= Number(p.stock_minimo);
    if (filtro === 'inactivos') return !p.activo;
    return p.activo;
  });
  const bajos = catalogo.productos.filter((p) => p.controla_stock && p.activo && Number(p.stock) <= Number(p.stock_minimo)).length;
  const valorInv = catalogo.productos.filter((p) => p.controla_stock && p.activo && Number(p.stock) > 0).reduce((a, p) => a + Number(p.stock) * Number(p.costo || 0), 0);

  const exportar = () => descargar(`inventario-bahia-${new Date().toISOString().slice(0, 10)}.csv`, escribirCsv(catalogo.productos, [
    { titulo: 'codigo', valor: 'codigo' }, { titulo: 'nombre', valor: 'nombre' },
    { titulo: 'categoria', valor: (p) => catDe[p.categoria_id]?.nombre || '' },
    { titulo: 'area', valor: (p) => catDe[p.categoria_id]?.area || '' },
    { titulo: 'precio', valor: 'precio' }, { titulo: 'costo', valor: 'costo' },
    { titulo: 'impuesto', valor: 'impuesto' }, { titulo: 'impuesto_pct', valor: 'impuesto_pct' },
    { titulo: 'stock', valor: (p) => (p.controla_stock ? p.stock : '') }, { titulo: 'stock_minimo', valor: 'stock_minimo' },
    { titulo: 'activo', valor: (p) => (p.activo ? 'si' : 'no') },
  ]));

  return (
    <div className="pagina">
      <div className="fila entre">
        <div>
          <h2>Inventario y productos</h2>
          <div className="peq suave">{catalogo.productos.filter((p) => p.activo).length} productos activos · {bajos} con stock bajo{valorInv > 0 ? ` · inventario al costo ${pesos(valorInv)}` : ''}</div>
        </div>
        <div className="fila">
          <button className="btn" onClick={exportar}>Exportar CSV</button>
          {esAdmin && <button className="btn" onClick={() => setModal({ tipo: 'importar' })}>Importar desde Siigo (Excel o CSV)</button>}
          {esAdmin && <button className="btn primario" onClick={() => setModal({ tipo: 'producto', p: null })}>+ Producto</button>}
        </div>
      </div>
      <div className="fila">
        <input type="search" placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 320 }} aria-label="Buscar producto" />
        <Seg etiqueta="Filtro" valor={filtro} onCambio={setFiltro} opciones={[
          { valor: 'todos', texto: 'Activos' }, { valor: 'stock', texto: 'Con inventario' },
          { valor: 'bajo', texto: `Stock bajo (${bajos})` }, { valor: 'inactivos', texto: 'Inactivos' },
        ]} />
      </div>
      <div className="tarjeta" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="tabla-wrap">
          <table className="apilar">
            <thead><tr><th>Código</th><th>Producto</th><th>Categoría</th><th>Impuesto</th><th className="n">Precio</th><th className="n">Stock</th><th /></tr></thead>
            <tbody>
              {lista.map((p) => {
                const cat = catDe[p.categoria_id];
                const bajo = p.controla_stock && Number(p.stock) <= Number(p.stock_minimo);
                return (
                  <tr key={p.id} className={p.activo ? '' : 'inactivo'}>
                    <td data-l="Código" className="peq">{p.codigo || '—'}</td>
                    <td data-l="Producto"><b>{p.nombre}</b>{p.es_cancha && <span className="etiqueta verde" style={{ marginLeft: 6 }}>cancha</span>}</td>
                    <td data-l="Categoría">{cat ? `${cat.nombre}` : '—'} <span className="peq suave">{cat ? areaNombre[cat.area] : ''}</span></td>
                    <td data-l="Impuesto">{p.impuesto === 'EXENTO' ? 'Sin impuesto' : `${p.impuesto} ${num(p.impuesto_pct)}%`}</td>
                    <td className="n" data-l="Precio">{p.es_cancha ? 'Por franja' : p.precio_libre ? 'Libre' : pesos(p.precio)}</td>
                    <td className="n" data-l="Stock">{p.controla_stock ? <span className={`etiqueta ${Number(p.stock) <= 0 ? 'roja' : bajo ? 'ambar' : 'verde'}`}>{num(p.stock)}</span> : <span className="suave peq">no controla</span>}</td>
                    <td data-l="">
                      <div className="fila fin">
                        {esAdmin && <button className="btn chico" onClick={() => setModal({ tipo: 'entrada', p })}>Entrada</button>}
                        {esAdmin && <button className="btn chico" onClick={() => setModal({ tipo: 'ajuste', p })}>Conteo</button>}
                        {(p.controla_stock || esAdmin) && <button className="btn chico" onClick={() => setModal({ tipo: 'kardex', p })}>Movimientos</button>}
                        {esAdmin && <button className="btn chico fantasma" onClick={() => setModal({ tipo: 'producto', p })}>Editar</button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {lista.length === 0 && <tr><td colSpan={7} className="vacio">Sin productos en este filtro.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      {!esAdmin && <p className="peq suave">Las entradas, conteos y cambios de precio los hace un administrador.</p>}

      {modal?.tipo === 'producto' && <ProductoForm p={modal.p} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'entrada' && <StockModal p={modal.p} modo="entrada" onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'ajuste' && <StockModal p={modal.p} modo="ajuste" onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'kardex' && <Kardex p={modal.p} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'importar' && <Importar onCerrar={() => setModal(null)} />}
    </div>
  );
}

function ProductoForm({ p, onCerrar }) {
  const { catalogo, llamar, refrescarCatalogo, avisar, config } = usePos();
  // Solo impoconsumo: no se ofrecen tarifas de IVA.
  const soloInc = config.impuestos?.solo_inc !== false;
  const [f, setF] = useState(() => ({
    codigo: p?.codigo || '', codigo_siigo: p?.codigo_siigo || '', nombre: p?.nombre || '', categoria_id: p?.categoria_id || catalogo.categorias[0]?.id || '',
    precio: p?.precio ?? '', costo: p?.costo ?? '', imp: p && !(soloInc && p.impuesto === 'IVA') ? `${p.impuesto}|${Number(p.impuesto_pct)}` : 'INC|8',
    controla_stock: p?.controla_stock ?? false, stock_inicial: '', stock_minimo: p?.stock_minimo ?? 0,
    precio_libre: p?.precio_libre ?? false, es_cancha: p?.es_cancha ?? false, activo: p?.activo ?? true, orden: p?.orden ?? 0,
  }));
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? (v.target.type === 'checkbox' ? v.target.checked : v.target.value) : v }));
  const base = soloInc ? IMPUESTOS.filter((o) => !o.valor.startsWith('IVA')) : IMPUESTOS;
  const impOpc = base.some((o) => o.valor === f.imp) ? base : [...base, { valor: f.imp, texto: f.imp.replace('|', ' ') + ' %' }];
  const guardar = async () => {
    const [impuesto, pct] = f.imp.split('|');
    await llamar('bpos_guardar_producto', { p: {
      id: p?.id || null, codigo: f.codigo, codigo_siigo: f.codigo_siigo, nombre: f.nombre, categoria_id: f.categoria_id || null,
      precio: Number(f.precio) || 0, costo: Number(f.costo) || 0, impuesto, impuesto_pct: Number(pct),
      controla_stock: f.controla_stock, stock_inicial: p ? undefined : parseNumero(f.stock_inicial) || 0,
      stock_minimo: parseNumero(f.stock_minimo) || 0, precio_libre: f.precio_libre, es_cancha: f.es_cancha,
      activo: f.activo, orden: Number(f.orden) || 0,
    } });
    await refrescarCatalogo(); avisar('Producto guardado'); onCerrar();
  };
  return (
    <Modal titulo={p ? `Editar ${p.nombre}` : 'Producto nuevo'} ancho onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!f.nombre.trim()} onClick={() => guardar().catch(() => {})}>Guardar</button>
    </>}>
      <div className="rejilla3">
        <Campo etiqueta="Nombre"><input value={f.nombre} onChange={set('nombre')} maxLength={120} /></Campo>
        <Campo etiqueta="Código (opcional)"><input value={f.codigo} onChange={set('codigo')} maxLength={40} /></Campo>
        <Campo etiqueta="Categoría">
          <select value={f.categoria_id} onChange={set('categoria_id')}>
            {catalogo.categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </Campo>
      </div>
      <div className="rejilla3">
        <Dinero etiqueta={soloInc ? 'Precio de venta (con impoconsumo)' : 'Precio de venta (con impuesto)'} valor={f.precio} onCambio={set('precio')} />
        <Dinero etiqueta="Costo (opcional)" valor={f.costo} onCambio={set('costo')} />
        <Campo etiqueta="Impuesto">
          <select value={f.imp} onChange={set('imp')}>{impOpc.map((o) => <option key={o.valor} value={o.valor}>{o.texto}</option>)}</select>
        </Campo>
      </div>
      <div className="rejilla3">
        <label className="check"><input type="checkbox" checked={f.controla_stock} onChange={set('controla_stock')} /> Controlar inventario</label>
        {f.controla_stock && !p && <Campo etiqueta="Stock inicial"><input inputMode="decimal" value={f.stock_inicial} onChange={set('stock_inicial')} /></Campo>}
        {f.controla_stock && <Campo etiqueta="Avisar cuando queden"><input inputMode="decimal" value={f.stock_minimo} onChange={set('stock_minimo')} /></Campo>}
      </div>
      <div className="rejilla3">
        <label className="check"><input type="checkbox" checked={f.precio_libre} onChange={set('precio_libre')} /> Precio libre al vender</label>
        <label className="check"><input type="checkbox" checked={f.es_cancha} onChange={set('es_cancha')} /> Es alquiler de cancha</label>
        <label className="check"><input type="checkbox" checked={f.activo} onChange={set('activo')} /> Activo</label>
      </div>
      <div className="rejilla3">
        <Campo etiqueta="Código en Siigo (factura electrónica)"><input value={f.codigo_siigo} onChange={set('codigo_siigo')} maxLength={40} placeholder="Si es distinto al código" /></Campo>
        <Campo etiqueta="Orden en el catálogo"><input inputMode="numeric" value={f.orden} onChange={set('orden')} style={{ maxWidth: 120 }} /></Campo>
      </div>
    </Modal>
  );
}

function StockModal({ p, modo, onCerrar }) {
  const { llamar, refrescarCatalogo, avisar } = usePos();
  const [cant, setCant] = useState('');
  const [costo, setCosto] = useState('');
  const [motivo, setMotivo] = useState(modo === 'entrada' ? 'Compra' : 'Conteo físico');
  const q = parseNumero(cant);
  const guardar = async () => {
    if (modo === 'entrada') await llamar('bpos_entrada_stock', { p_producto: p.id, p_cantidad: q, p_costo: costo === '' ? null : Number(costo), p_motivo: motivo });
    else await llamar('bpos_ajustar_stock', { p_producto: p.id, p_stock_real: q, p_motivo: motivo });
    await refrescarCatalogo(); avisar('Inventario actualizado'); onCerrar();
  };
  return (
    <Modal titulo={`${modo === 'entrada' ? 'Entrada de' : 'Conteo de'} ${p.nombre}`} onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={Number.isNaN(q) || (modo === 'entrada' && q <= 0) || !motivo.trim()} onClick={() => guardar().catch(() => {})}>Guardar</button>
    </>}>
      <div className="fila entre"><span className="suave">Stock actual</span><b className="num">{num(p.stock)}</b></div>
      <Campo etiqueta={modo === 'entrada' ? 'Cantidad que entra' : 'Cantidad contada (real)'}><input inputMode="decimal" value={cant} onChange={(e) => setCant(e.target.value)} autoFocus /></Campo>
      {modo === 'ajuste' && !Number.isNaN(q) && cant !== '' && <div className="peq">Diferencia: <b>{num(q - Number(p.stock))}</b></div>}
      {modo === 'entrada' && <Dinero etiqueta="Costo unitario (opcional)" valor={costo} onCambio={setCosto} />}
      <Campo etiqueta="Motivo / proveedor"><input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={120} /></Campo>
    </Modal>
  );
}

function Kardex({ p, onCerrar }) {
  const { llamar } = usePos();
  const [movs, setMovs] = useState(null);
  useEffect(() => { llamar('bpos_kardex', { p_producto: p.id, p_limite: 200 }).then(setMovs).catch(() => setMovs([])); }, [llamar, p.id]);
  const tipos = { inicial: 'Inicial', venta: 'Venta', entrada: 'Entrada', ajuste: 'Ajuste', anulacion: 'Anulación' };
  return (
    <Modal titulo={`Movimientos · ${p.nombre}`} ancho onCerrar={onCerrar}>
      {!movs ? <div className="vacio">Cargando…</div> : movs.length === 0 ? <div className="vacio">Sin movimientos.</div> : (
        <div className="tabla-wrap"><table className="apilar">
          <thead><tr><th>Fecha</th><th>Tipo</th><th>Detalle</th><th>Por</th><th className="n">Cantidad</th><th className="n">Queda</th></tr></thead>
          <tbody>{movs.map((m, i) => (
            <tr key={i}>
              <td data-l="Fecha">{fechaHora(m.creado_en)}</td>
              <td data-l="Tipo">{tipos[m.tipo]}</td>
              <td data-l="Detalle">{m.comprobante ? `Comprobante ${m.comprobante}` : m.motivo}{m.costo_unit ? ` · ${pesos(m.costo_unit)} c/u` : ''}</td>
              <td data-l="Por">{m.por}</td>
              <td className={`n ${Number(m.cantidad) < 0 ? 'alerta-txt' : 'ok-txt'}`} data-l="Cantidad">{Number(m.cantidad) > 0 ? '+' : ''}{num(m.cantidad)}</td>
              <td className="n" data-l="Queda">{num(m.stock_resultante)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </Modal>
  );
}

function Importar({ onCerrar }) {
  const { llamar, refrescarCatalogo, avisar, config } = usePos();
  const soloInc = config.impuestos?.solo_inc !== false;
  const [filas, setFilas] = useState(null);
  const [deSiigo, setDeSiigo] = useState(true);
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const leer = async (file) => {
    setError(''); setFilas(null);
    if (!file) return;
    // Excel (.xlsx) o CSV. Los listados de Siigo traen filas de título antes de los encabezados.
    const { leerHoja } = await import('../lib/hoja.js');
    const hojas = await leerHoja(file);
    let tabla = null;
    for (const h of hojas) {
      const i = h.filas.slice(0, 15).findIndex((f) => mapearEncabezados(f.map(String)).nombre != null);
      if (i >= 0) { tabla = h.filas.slice(i).map((f) => f.map((c) => String(c))); break; }
    }
    if (!tabla) tabla = (hojas[0]?.filas || []).map((f) => f.map((c) => String(c)));
    if (tabla.length < 2) { setError('El archivo no tiene filas.'); return; }
    const mapa = mapearEncabezados(tabla[0]);
    if (mapa.nombre == null) { setError('No encontré la columna del nombre del producto (nombre, producto o descripción).'); return; }
    const salida = tabla.slice(1).map((r) => {
      const v = (k) => (mapa[k] != null ? String(r[mapa[k]] ?? '').trim() : '');
      const pctTxt = v('impuesto_pct');
      let imp = v('impuesto').toUpperCase();
      imp = /INC|CONSUMO/.test(imp) ? 'INC' : /IVA/.test(imp) ? 'IVA' : /EXC|EXE|NING|NO /.test(imp) ? 'EXENTO' : '';
      const pct0 = pctTxt ? parseNumero(pctTxt) : NaN;
      const pct = pct0 > 0 && pct0 < 1 ? Math.round(pct0 * 10000) / 100 : pct0; // 0,08 en Excel = 8 %
      if (!imp && !Number.isNaN(pct)) imp = pct === 8 ? 'INC' : pct === 0 ? 'EXENTO' : 'IVA';
      // Solo impoconsumo: lo que venga con IVA entra como INC 8 %.
      const comoInc = soloInc && imp === 'IVA';
      const precio = parseNumero(v('precio'));
      const stock = v('stock') === '' ? '' : parseNumero(v('stock'));
      return {
        codigo: v('codigo'), nombre: v('nombre'), categoria: v('categoria'), area: v('area').toLowerCase(),
        precio: Number.isNaN(precio) ? '' : String(Math.round(precio)),
        impuesto: comoInc ? 'INC' : imp, impuesto_pct: comoInc ? '8' : Number.isNaN(pct) ? '' : String(pct),
        stock: stock === '' || Number.isNaN(stock) ? '' : String(stock),
      };
    }).filter((x) => x.nombre);
    setFilas({ salida, columnas: Object.keys(mapa) });
  };
  const importar = async () => {
    setOcupado(true);
    try {
      let creados = 0, actualizados = 0;
      for (let i = 0; i < filas.salida.length; i += 500) {
        const lote = filas.salida.slice(i, i + 500).map((x) => (deSiigo && x.codigo ? { ...x, codigo_siigo: x.codigo } : x));
        const r = await llamar('bpos_importar_productos', { p_filas: lote });
        creados += r.creados; actualizados += r.actualizados;
      }
      await refrescarCatalogo();
      avisar(`${creados} productos nuevos, ${actualizados} actualizados`); onCerrar();
    } catch { setOcupado(false); }
  };
  return (
    <Modal titulo="Importar productos" ancho onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!filas?.salida.length || ocupado} onClick={importar}>Importar {filas?.salida.length || ''} productos</button>
    </>}>
      <p style={{ margin: 0 }}>Sube el listado de productos exportado de Siigo, en Excel (.xlsx) o CSV. Reconozco columnas como <b>código</b>, <b>nombre</b>, <b>categoría/grupo</b>, <b>precio</b>, <b>impuesto</b>, <b>%</b> y <b>existencias</b>. Si el código ya existe, se actualiza; si traes existencias, quedan como conteo.</p>
      <input type="file" accept=".xlsx,.csv,text/csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => leer(e.target.files?.[0]).catch((er) => setError(er.message))} />
      <label className="check"><input type="checkbox" checked={deSiigo} onChange={(e) => setDeSiigo(e.target.checked)} /> Los códigos del archivo son los de Siigo (para la factura electrónica)</label>
      {error && <div className="alerta-txt">{error}</div>}
      {filas && (
        <>
          <div className="peq suave">Columnas detectadas: {filas.columnas.join(', ')} · {filas.salida.length} filas</div>
          <div className="tabla-wrap" style={{ maxHeight: 280 }}>
            <table>
              <thead><tr><th>Código</th><th>Nombre</th><th>Categoría</th><th className="n">Precio</th><th>Impuesto</th><th className="n">Stock</th></tr></thead>
              <tbody>{filas.salida.slice(0, 40).map((r, i) => (
                <tr key={i}><td>{r.codigo}</td><td>{r.nombre}</td><td>{r.categoria}</td><td className="n">{r.precio ? pesos(r.precio) : '—'}</td><td>{r.impuesto || 'INC'} {r.impuesto_pct}</td><td className="n">{r.stock}</td></tr>
              ))}</tbody>
            </table>
          </div>
          {filas.salida.length > 40 && <div className="peq suave">…y {filas.salida.length - 40} más.</div>}
        </>
      )}
    </Modal>
  );
}

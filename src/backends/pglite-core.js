// Núcleo compartido del modo demo y de las pruebas: Postgres (PGlite) con el
// mismo esquema de Supabase y una llamada rpc() equivalente a supabase.rpc().
export const DEMO_USUARIOS = [
  { id: '00000000-0000-4000-8000-000000000001', usuario: 'david', nombre: 'David', rol: 'admin' },
  { id: '00000000-0000-4000-8000-000000000002', usuario: 'caja', nombre: 'Caja bar', rol: 'cajero' },
];

export async function prepararEsquema(db, { shimSql, schemaSql }) {
  await db.exec(shimSql);
  await db.exec(schemaSql);
  for (const u of DEMO_USUARIOS) {
    await db.query('insert into auth.users (id, email) values ($1, $2) on conflict do nothing', [u.id, `${u.usuario}@demo.local`]);
    await db.query(
      `insert into public.bpos_usuarios (user_id, usuario, nombre, rol, debe_cambiar)
       values ($1, $2, $3, $4, false) on conflict (user_id) do nothing`,
      [u.id, u.usuario, u.nombre, u.rol],
    );
  }
}

export function crearRpc(db) {
  let firmas = null;
  async function cargarFirmas() {
    const r = await db.query(`
      select p.proname, coalesce(p.proargnames, '{}') as nombres,
             array(select format_type(t, null) from unnest(p.proargtypes::oid[]) with ordinality u(t, i) order by i) as tipos
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname like 'bpos\\_%' and p.proname not like 'bpos\\_\\_%'`);
    firmas = {};
    for (const f of r.rows) {
      const tipos = {};
      f.nombres.forEach((n, i) => { tipos[n] = f.tipos[i]; });
      firmas[f.proname] = tipos;
    }
  }
  async function rpc(nombre, args = {}) {
    if (!firmas) await cargarFirmas();
    const tipos = firmas[nombre];
    if (!tipos) throw new Error(`Función desconocida: ${nombre}`);
    const claves = Object.keys(args).filter((k) => args[k] !== undefined);
    const valores = claves.map((k) => {
      const v = args[k];
      if (v === null) return null;
      if (tipos[k] === 'jsonb' || tipos[k] === 'json') return JSON.stringify(v);
      return v;
    });
    const lista = claves.map((k, i) => {
      if (!tipos[k]) throw new Error(`Parámetro desconocido ${k} en ${nombre}`);
      return `${k} => $${i + 1}::${tipos[k]}`;
    }).join(', ');
    try {
      const r = await db.query(`select public.${nombre}(${lista}) as r`, valores);
      return r.rows[0]?.r ?? null;
    } catch (e) {
      throw new Error(e?.message || String(e));
    }
  }
  async function comoUsuario(userId) {
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [userId || '']);
  }
  return { rpc, comoUsuario };
}

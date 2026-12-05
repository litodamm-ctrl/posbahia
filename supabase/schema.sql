-- =====================================================================
-- Bahía Pádel · POS (bar, cafetería y canchas)
-- Esquema para Supabase. Ejecútalo en SQL Editor → New query → Run.
-- Se puede volver a ejecutar: no borra datos.
--
-- Todas las tablas empiezan por bpos_ para no chocar con las del
-- manager (kv), los videos ni el POS de D'Neyla.
-- Las tablas tienen RLS sin políticas: el navegador solo puede usar las
-- funciones bpos_* (RPC), que validan el usuario y su rol.
-- Montos en pesos colombianos enteros (bigint), con impuestos incluidos.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tablas
-- ---------------------------------------------------------------------
create table if not exists public.bpos_usuarios (
  user_id uuid primary key references auth.users(id) on delete cascade,
  usuario text not null unique check (usuario = lower(btrim(usuario)) and usuario <> ''),
  nombre text not null,
  rol text not null check (rol in ('admin', 'cajero')),
  activo boolean not null default true,
  debe_cambiar boolean not null default true,
  creado_en timestamptz not null default now()
);

create table if not exists public.bpos_config (
  clave text primary key,
  valor jsonb not null,
  actualizado_en timestamptz not null default now()
);

create table if not exists public.bpos_categorias (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  area text not null default 'bar' check (area in ('bar', 'cafeteria', 'canchas', 'tienda', 'otros')),
  color text not null default '#0C3B45',
  orden int not null default 0,
  activo boolean not null default true
);

create table if not exists public.bpos_productos (
  id uuid primary key default gen_random_uuid(),
  codigo text unique,
  nombre text not null,
  categoria_id uuid references public.bpos_categorias(id),
  precio bigint not null default 0 check (precio >= 0),
  costo bigint not null default 0 check (costo >= 0),
  impuesto text not null default 'INC' check (impuesto in ('INC', 'IVA', 'EXENTO')),
  impuesto_pct numeric(5,2) not null default 8 check (impuesto_pct >= 0 and impuesto_pct < 100),
  controla_stock boolean not null default false,
  stock numeric(14,4) not null default 0,
  stock_minimo numeric(14,4) not null default 0,
  precio_libre boolean not null default false,
  es_cancha boolean not null default false,
  activo boolean not null default true,
  orden int not null default 0,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

create table if not exists public.bpos_mesas (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  zona text not null default 'Bar',
  orden int not null default 0,
  activo boolean not null default true
);

create sequence if not exists public.bpos_turno_seq;
create table if not exists public.bpos_turnos (
  id uuid primary key default gen_random_uuid(),
  numero bigint not null unique default nextval('public.bpos_turno_seq'),
  abierto_por uuid not null references public.bpos_usuarios(user_id),
  abierto_en timestamptz not null default now(),
  base bigint not null default 0 check (base >= 0),
  cerrado_por uuid references public.bpos_usuarios(user_id),
  cerrado_en timestamptz,
  efectivo_esperado bigint,
  efectivo_contado bigint,
  diferencia bigint,
  notas text,
  resumen jsonb
);
-- Una sola caja abierta a la vez.
create unique index if not exists bpos_un_turno_abierto on public.bpos_turnos ((true)) where cerrado_en is null;

create sequence if not exists public.bpos_comprobante_seq;
create table if not exists public.bpos_cuentas (
  id uuid primary key default gen_random_uuid(),
  numero bigint unique,
  mesa_id uuid references public.bpos_mesas(id) on delete set null,
  nombre text not null,
  estado text not null default 'abierta' check (estado in ('abierta', 'pagada', 'anulada')),
  notas text,
  cliente_nombre text,
  cliente_doc text,
  ref_factura text,
  descuento bigint not null default 0 check (descuento >= 0),
  descuento_motivo text,
  propina bigint not null default 0 check (propina >= 0),
  turno_id uuid references public.bpos_turnos(id),
  abierta_por uuid references public.bpos_usuarios(user_id),
  abierta_en timestamptz not null default now(),
  cerrada_por uuid references public.bpos_usuarios(user_id),
  cerrada_en timestamptz,
  anulada_por uuid references public.bpos_usuarios(user_id),
  anulada_en timestamptz,
  anulacion_motivo text
);
create index if not exists bpos_cuentas_abiertas on public.bpos_cuentas (abierta_en) where estado = 'abierta';
create index if not exists bpos_cuentas_cerrada_en on public.bpos_cuentas (cerrada_en);

create table if not exists public.bpos_items (
  id uuid primary key default gen_random_uuid(),
  cuenta_id uuid not null references public.bpos_cuentas(id) on delete cascade,
  producto_id uuid references public.bpos_productos(id),
  nombre text not null,
  precio bigint not null check (precio >= 0),
  cantidad numeric(14,4) not null check (cantidad > 0),
  impuesto text not null default 'INC',
  impuesto_pct numeric(5,2) not null default 0,
  nota text,
  creado_por uuid references public.bpos_usuarios(user_id),
  creado_en timestamptz not null default now(),
  anulado boolean not null default false,
  anulado_por uuid references public.bpos_usuarios(user_id),
  anulado_en timestamptz,
  anulado_motivo text
);
create index if not exists bpos_items_cuenta on public.bpos_items (cuenta_id);

alter table public.bpos_turnos add column if not exists conteo jsonb;
-- Una sola cuenta abierta por nombre de cliente.
create unique index if not exists bpos_cliente_abierto on public.bpos_cuentas (lower(btrim(nombre))) where estado = 'abierta';

create table if not exists public.bpos_pagos (
  id uuid primary key default gen_random_uuid(),
  cuenta_id uuid not null references public.bpos_cuentas(id) on delete cascade,
  turno_id uuid not null references public.bpos_turnos(id),
  metodo text not null check (metodo in ('efectivo', 'tarjeta', 'transferencia', 'nequi', 'daviplata', 'otro')),
  monto bigint not null check (monto > 0),
  recibido bigint not null default 0,
  cambio bigint not null default 0,
  referencia text,
  creado_por uuid references public.bpos_usuarios(user_id),
  creado_en timestamptz not null default now(),
  anulado boolean not null default false,
  anulado_por uuid references public.bpos_usuarios(user_id),
  anulado_en timestamptz
);
create index if not exists bpos_pagos_cuenta on public.bpos_pagos (cuenta_id);
create index if not exists bpos_pagos_turno on public.bpos_pagos (turno_id);

create table if not exists public.bpos_mov_caja (
  id uuid primary key default gen_random_uuid(),
  turno_id uuid not null references public.bpos_turnos(id),
  tipo text not null check (tipo in ('entrada', 'salida')),
  monto bigint not null check (monto > 0),
  motivo text not null,
  creado_por uuid references public.bpos_usuarios(user_id),
  creado_en timestamptz not null default now()
);

create table if not exists public.bpos_mov_stock (
  id uuid primary key default gen_random_uuid(),
  producto_id uuid not null references public.bpos_productos(id),
  tipo text not null check (tipo in ('inicial', 'venta', 'entrada', 'ajuste', 'anulacion')),
  cantidad numeric(14,4) not null,
  stock_resultante numeric(14,4),
  costo_unit bigint,
  cuenta_id uuid references public.bpos_cuentas(id),
  motivo text,
  creado_por uuid references public.bpos_usuarios(user_id),
  creado_en timestamptz not null default now()
);
create index if not exists bpos_mov_stock_producto on public.bpos_mov_stock (producto_id, creado_en desc);

create table if not exists public.bpos_auditoria (
  id uuid primary key default gen_random_uuid(),
  creado_en timestamptz not null default now(),
  user_id uuid,
  accion text not null,
  cuenta_id uuid,
  detalle jsonb
);

-- v3: una sola pre-cuenta por cliente. Se eliminan las pre-cuentas numeradas de la v2 (los productos se conservan).
drop function if exists public.bpos_guardar_precuenta(uuid, text);
alter table public.bpos_items drop column if exists precuenta_id;
drop table if exists public.bpos_precuentas;
-- Valor fijado a mano para una línea (valor modificado o parte de un valor dividido entre clientes).
alter table public.bpos_items add column if not exists importe_manual bigint check (importe_manual >= 0);
-- Cantidades con 4 decimales para que un valor repartido entre clientes sume exacto en inventario.
alter table public.bpos_items alter column cantidad type numeric(14,4);
alter table public.bpos_productos alter column stock type numeric(14,4), alter column stock_minimo type numeric(14,4);
alter table public.bpos_mov_stock alter column cantidad type numeric(14,4), alter column stock_resultante type numeric(14,4);

-- v4: facturación electrónica (Siigo). Estado por cuenta, código Siigo por producto y correo del cliente.
alter table public.bpos_cuentas
  add column if not exists cliente_email text,
  add column if not exists fe_estado text not null default 'no_aplica',
  add column if not exists fe_id text,
  add column if not exists fe_numero text,
  add column if not exists fe_cufe text,
  add column if not exists fe_error text,
  add column if not exists fe_intentos int not null default 0,
  add column if not exists fe_actualizado timestamptz,
  add column if not exists fe_respuesta jsonb;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'bpos_cuentas_fe_estado_check') then
    alter table public.bpos_cuentas add constraint bpos_cuentas_fe_estado_check
      check (fe_estado in ('no_aplica', 'pendiente', 'enviando', 'enviada', 'aceptada', 'rechazada', 'error'));
  end if;
end $$;
create index if not exists bpos_cuentas_fe_pendientes on public.bpos_cuentas (cerrada_en) where fe_estado in ('pendiente', 'enviando', 'error', 'rechazada');
alter table public.bpos_productos add column if not exists codigo_siigo text;

-- v5: historial de cancelaciones. Cada pre-cuenta cancelada sin pagar y cada comprobante anulado queda
-- aquí con lo que tenía, el valor, quién, cuándo, el motivo y la caja en la que salió. No hay función
-- para borrar ni editar estos registros. (Quitar productos de una pre-cuenta no se registra.)
create table if not exists public.bpos_cancelaciones (
  id uuid primary key default gen_random_uuid(),
  creado_en timestamptz not null default now(),
  tipo text not null check (tipo in ('precuenta', 'producto', 'comprobante')),
  cuenta_id uuid not null references public.bpos_cuentas(id),
  cuenta_nombre text not null,
  abierta_en timestamptz,
  turno_id uuid references public.bpos_turnos(id),
  usuario_id uuid references public.bpos_usuarios(user_id),
  motivo text not null,
  valor bigint not null default 0,
  abonos bigint not null default 0,
  items jsonb not null default '[]'::jsonb
);
create index if not exists bpos_cancelaciones_turno on public.bpos_cancelaciones (turno_id, creado_en);
create index if not exists bpos_cancelaciones_fecha on public.bpos_cancelaciones (creado_en desc);

-- v5: base de clientes. Se llena desde el Padel Manager (directorio y reservas pagadas, tabla kv del
-- mismo proyecto) y con los datos que se toman al facturar en el POS.
create table if not exists public.bpos_clientes (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  apellido text,
  documento text,
  fecha_nacimiento date,
  telefono text,
  email text,
  notas text,
  origen text not null default 'pos' check (origen in ('pos', 'padel_manager', 'reserva')),
  pm_reservas int not null default 0,
  pm_facturado bigint not null default 0,
  pm_ultima date,
  pm_actualizado timestamptz,
  creado_por uuid references public.bpos_usuarios(user_id),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create unique index if not exists bpos_clientes_documento on public.bpos_clientes (documento) where documento is not null;
create unique index if not exists bpos_clientes_telefono on public.bpos_clientes (telefono) where telefono is not null;
create index if not exists bpos_clientes_email on public.bpos_clientes (lower(email)) where email is not null;
alter table public.bpos_cuentas add column if not exists cliente_id uuid references public.bpos_clientes(id) on delete set null;
create index if not exists bpos_cuentas_cliente on public.bpos_cuentas (cliente_id) where cliente_id is not null;
-- Quitar productos de una pre-cuenta no deja rastro (se borra la línea): ya no se lleva la cuenta
-- de lo agregado en los últimos minutos.
drop function if exists public.bpos__correccion_libre(public.bpos_items, uuid);
alter table public.bpos_items
  drop column if exists tocado_en,
  drop column if exists tocado_por,
  drop column if exists tocado_cant;

-- ---------------------------------------------------------------------
-- Seguridad: RLS activo y sin políticas. Nadie lee ni escribe las tablas
-- directamente con la clave pública; todo pasa por las funciones bpos_*.
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['bpos_usuarios','bpos_config','bpos_categorias','bpos_productos','bpos_mesas',
                           'bpos_turnos','bpos_cuentas','bpos_items','bpos_pagos','bpos_mov_caja',
                           'bpos_mov_stock','bpos_auditoria','bpos_cancelaciones','bpos_clientes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
  revoke all on sequence public.bpos_turno_seq, public.bpos_comprobante_seq from anon, authenticated;
end $$;

-- ---------------------------------------------------------------------
-- Funciones internas (bpos__*: no se exponen a la API)
-- ---------------------------------------------------------------------
create or replace function public.bpos__exigir(p_admin boolean default false)
returns uuid language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_rol text;
begin
  select rol into v_rol from public.bpos_usuarios where user_id = v_uid and activo;
  if v_rol is null then
    raise exception 'Tu sesión del POS no es válida. Vuelve a ingresar.' using errcode = '42501';
  end if;
  if p_admin and v_rol <> 'admin' then
    raise exception 'Esta acción requiere un usuario administrador.' using errcode = '42501';
  end if;
  return v_uid;
end $$;

create or replace function public.bpos__rol()
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select rol from public.bpos_usuarios where user_id = auth.uid() and activo
$$;

create or replace function public.bpos__aud(p_uid uuid, p_accion text, p_cuenta uuid, p_detalle jsonb)
returns void language sql security definer set search_path = public, pg_temp as $$
  insert into public.bpos_auditoria (user_id, accion, cuenta_id, detalle) values (p_uid, p_accion, p_cuenta, p_detalle)
$$;

create or replace function public.bpos__turno_abierto()
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select id from public.bpos_turnos where cerrado_en is null limit 1
$$;

create or replace function public.bpos__totales(p_cuenta uuid)
returns table (subtotal bigint, descuento bigint, propina bigint, total bigint, pagado bigint, saldo bigint)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.subtotal,
         least(c.descuento, s.subtotal),
         c.propina,
         s.subtotal - least(c.descuento, s.subtotal) + c.propina,
         p.pagado,
         s.subtotal - least(c.descuento, s.subtotal) + c.propina - p.pagado
    from public.bpos_cuentas c
    cross join lateral (select coalesce(sum(coalesce(i.importe_manual, round(i.precio * i.cantidad))), 0)::bigint as subtotal
                          from public.bpos_items i where i.cuenta_id = c.id and not i.anulado) s
    cross join lateral (select coalesce(sum(x.monto), 0)::bigint as pagado
                          from public.bpos_pagos x where x.cuenta_id = c.id and not x.anulado) p
   where c.id = p_cuenta
$$;

-- Teléfono solo con dígitos; un celular colombiano de 10 dígitos queda con el 57 adelante.
create or replace function public.bpos__tel(p text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select case when length(d) < 7 or length(d) > 15 then null
              when length(d) = 10 and left(d, 1) = '3' then '57' || d
              else d end
    from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) s
$$;

-- Cédula o NIT sin puntos ni espacios (el guion del dígito de verificación se conserva).
create or replace function public.bpos__doc(p text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select nullif(upper(regexp_replace(coalesce(p, ''), '[\s.]', '', 'g')), '')
$$;

-- Texto en minúsculas y sin tildes, para buscar.
create or replace function public.bpos__norm(p text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select translate(lower(coalesce(p, '')),
    'áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ',
    'aaaaaeeeeiiiiooooouuuuncaaaaaeeeeiiiiooooouuuunc')
$$;

-- JSON tolerante: un valor dañado en el Padel Manager no detiene la importación.
create or replace function public.bpos__json(p text)
returns jsonb language plpgsql immutable set search_path = public, pg_temp as $$
begin
  return p::jsonb;
exception when others then
  return null;
end $$;

create or replace function public.bpos__cliente_json(p_id uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'id', c.id, 'nombre', c.nombre, 'apellido', c.apellido, 'nombre_completo', btrim(c.nombre || ' ' || coalesce(c.apellido, '')),
    'documento', c.documento, 'fecha_nacimiento', c.fecha_nacimiento, 'telefono', c.telefono, 'email', c.email,
    'notas', c.notas, 'origen', c.origen, 'pm_reservas', c.pm_reservas, 'pm_facturado', c.pm_facturado,
    'pm_ultima', c.pm_ultima, 'creado_en', c.creado_en)
  from public.bpos_clientes c where c.id = p_id
$$;

-- Productos activos de una cuenta, como quedan en el historial de cancelaciones.
create or replace function public.bpos__items_json(p_cuenta uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'nombre', i.nombre, 'cantidad', i.cantidad,
           'importe', coalesce(i.importe_manual, round(i.precio * i.cantidad))::bigint) order by i.creado_en, i.id), '[]'::jsonb)
    from public.bpos_items i where i.cuenta_id = p_cuenta and not i.anulado
$$;

-- Guarda una cancelación en el historial. Va a la caja abierta; si no hay caja abierta,
-- queda pendiente y entra en la próxima caja que se abra (ver bpos_abrir_turno).
create or replace function public.bpos__cancelar(
  p_tipo text, p_cuenta public.bpos_cuentas, p_uid uuid, p_motivo text, p_valor bigint, p_abonos bigint, p_items jsonb)
returns void language sql security definer set search_path = public, pg_temp as $$
  insert into public.bpos_cancelaciones (tipo, cuenta_id, cuenta_nombre, abierta_en, turno_id, usuario_id, motivo, valor, abonos, items)
  values (p_tipo, p_cuenta.id, coalesce(p_cuenta.cliente_nombre, p_cuenta.nombre), p_cuenta.abierta_en,
          public.bpos__turno_abierto(), p_uid, btrim(p_motivo), coalesce(p_valor, 0), coalesce(p_abonos, 0),
          coalesce(p_items, '[]'::jsonb))
$$;

create or replace function public.bpos__cuenta_json(p_cuenta uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'id', c.id, 'numero', c.numero, 'nombre', c.nombre, 'mesa_id', c.mesa_id, 'mesa', m.nombre,
    'estado', c.estado, 'notas', c.notas,
    'cliente_id', c.cliente_id, 'cliente', case when c.cliente_id is not null then public.bpos__cliente_json(c.cliente_id) end,
    'cliente_nombre', c.cliente_nombre, 'cliente_doc', c.cliente_doc, 'cliente_email', c.cliente_email, 'ref_factura', c.ref_factura,
    'fe_estado', c.fe_estado, 'fe_numero', c.fe_numero, 'fe_cufe', c.fe_cufe, 'fe_error', c.fe_error, 'fe_id', c.fe_id,
    'descuento', t.descuento, 'descuento_motivo', c.descuento_motivo, 'propina', t.propina,
    'abierta_en', c.abierta_en, 'abierta_por', ua.nombre,
    'cerrada_en', c.cerrada_en, 'cerrada_por', uc.nombre,
    'anulada_en', c.anulada_en, 'anulacion_motivo', c.anulacion_motivo,
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                'id', i.id, 'producto_id', i.producto_id, 'nombre', i.nombre, 'precio', i.precio,
                'cantidad', i.cantidad, 'importe', coalesce(i.importe_manual, round(i.precio * i.cantidad))::bigint,
                'importe_lista', round(i.precio * i.cantidad)::bigint, 'importe_manual', i.importe_manual,
                'impuesto', i.impuesto, 'impuesto_pct', i.impuesto_pct, 'nota', i.nota, 'creado_en', i.creado_en)
                order by i.creado_en, i.id)
              from public.bpos_items i where i.cuenta_id = c.id and not i.anulado), '[]'::jsonb),
    'pagos', coalesce((select jsonb_agg(jsonb_build_object(
                'id', x.id, 'metodo', x.metodo, 'monto', x.monto, 'recibido', x.recibido, 'cambio', x.cambio,
                'referencia', x.referencia, 'creado_en', x.creado_en, 'turno_id', x.turno_id)
                order by x.creado_en, x.id)
              from public.bpos_pagos x where x.cuenta_id = c.id and not x.anulado), '[]'::jsonb),
    'subtotal', t.subtotal, 'total', t.total, 'pagado', t.pagado, 'saldo', t.saldo)
  from public.bpos_cuentas c
  left join public.bpos_mesas m on m.id = c.mesa_id
  left join public.bpos_usuarios ua on ua.user_id = c.abierta_por
  left join public.bpos_usuarios uc on uc.user_id = c.cerrada_por
  cross join lateral public.bpos__totales(c.id) t
  where c.id = p_cuenta
$$;

-- Bloquea la cuenta y verifica que siga abierta.
create or replace function public.bpos__cuenta_abierta(p_cuenta uuid)
returns public.bpos_cuentas language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.bpos_cuentas;
begin
  select * into c from public.bpos_cuentas where id = p_cuenta for update;
  if not found then raise exception 'Cuenta no encontrada.'; end if;
  if c.estado <> 'abierta' then raise exception 'La cuenta % ya no está abierta.', c.nombre; end if;
  return c;
end $$;

create or replace function public.bpos__fe_activa()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select (valor->>'activa')::boolean from public.bpos_config where clave = 'facturacion'), false)
$$;

create or replace function public.bpos__config_num(p_clave text, p_defecto numeric)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select (valor #>> '{}')::numeric from public.bpos_config where clave = p_clave), p_defecto)
$$;

-- Día de operación: las ventas de madrugada (antes de la hora de corte, 06:00 por defecto)
-- cuentan para el día anterior. La caja nunca se cierra sola.
create or replace function public.bpos__jornada(p_ts timestamptz)
returns date language sql stable security definer set search_path = public, pg_temp as $$
  select ((p_ts at time zone 'America/Bogota')
          - coalesce((select (valor #>> '{}')::interval from public.bpos_config where clave = 'jornada_corte'), interval '6 hours'))::date
$$;

create or replace function public.bpos__turno_resumen(p_turno uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  with t as (select * from public.bpos_turnos where id = p_turno),
  pg as (select metodo, sum(monto)::bigint as monto, count(*) as n
           from public.bpos_pagos where turno_id = p_turno and not anulado group by metodo),
  mc as (select tipo, sum(monto)::bigint as monto from public.bpos_mov_caja where turno_id = p_turno group by tipo),
  cc as (select count(*) as n, coalesce(sum(propina), 0)::bigint as propinas, coalesce(sum(descuento), 0)::bigint as descuentos
           from public.bpos_cuentas where turno_id = p_turno and estado = 'pagada'),
  calc as (select coalesce((select monto from pg where metodo = 'efectivo'), 0) as efectivo,
                  coalesce((select monto from mc where tipo = 'entrada'), 0) as entradas,
                  coalesce((select monto from mc where tipo = 'salida'), 0) as salidas)
  select jsonb_build_object(
    'id', t.id, 'numero', t.numero,
    'abierto_en', t.abierto_en, 'abierto_por', (select nombre from public.bpos_usuarios where user_id = t.abierto_por),
    'cerrado_en', t.cerrado_en, 'cerrado_por', (select nombre from public.bpos_usuarios where user_id = t.cerrado_por),
    'base', t.base,
    'pagos', coalesce((select jsonb_object_agg(metodo, monto) from pg), '{}'::jsonb),
    'pagos_n', coalesce((select jsonb_object_agg(metodo, n) from pg), '{}'::jsonb),
    'total_pagos', coalesce((select sum(monto) from pg), 0),
    'entradas', calc.entradas, 'salidas', calc.salidas,
    'efectivo_ventas', calc.efectivo,
    'efectivo_esperado', t.base + calc.efectivo + calc.entradas - calc.salidas,
    'efectivo_contado', t.efectivo_contado, 'diferencia', t.diferencia, 'notas', t.notas, 'conteo', t.conteo,
    'cuentas_cerradas', cc.n, 'propinas', cc.propinas, 'descuentos', cc.descuentos,
    'cuentas_anuladas', (select count(*) from public.bpos_cuentas a
                          where a.estado = 'anulada' and a.anulada_en >= t.abierto_en
                            and a.anulada_en <= coalesce(t.cerrado_en, now())),
    -- Trazabilidad: pre-cuentas canceladas sin pagar y comprobantes anulados en esta caja.
    'cancelaciones', coalesce((select jsonb_agg(jsonb_build_object(
                                   'tipo', x.tipo, 'creado_en', x.creado_en, 'cuenta', x.cuenta_nombre, 'abierta_en', x.abierta_en,
                                   'valor', x.valor, 'abonos', x.abonos, 'motivo', x.motivo, 'por', u.nombre, 'items', x.items)
                                   order by x.creado_en)
                                 from public.bpos_cancelaciones x left join public.bpos_usuarios u on u.user_id = x.usuario_id
                                where x.turno_id = p_turno), '[]'::jsonb),
    'cancelaciones_resumen', (select jsonb_build_object(
                                 'precuenta', jsonb_build_object('n', count(*) filter (where tipo = 'precuenta'),
                                                                 'valor', coalesce(sum(valor) filter (where tipo = 'precuenta'), 0)),
                                 'comprobante', jsonb_build_object('n', count(*) filter (where tipo = 'comprobante'),
                                                                   'valor', coalesce(sum(valor) filter (where tipo = 'comprobante'), 0)))
                                from public.bpos_cancelaciones where turno_id = p_turno),
    'movimientos', coalesce((select jsonb_agg(jsonb_build_object('tipo', m.tipo, 'monto', m.monto, 'motivo', m.motivo,
                                   'creado_en', m.creado_en, 'por', u.nombre) order by m.creado_en)
                               from public.bpos_mov_caja m left join public.bpos_usuarios u on u.user_id = m.creado_por
                              where m.turno_id = p_turno), '[]'::jsonb))
  from t, cc, calc
$$;

-- ---------------------------------------------------------------------
-- Lectura
-- ---------------------------------------------------------------------
create or replace function public.bpos_estado()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.bpos__exigir();
begin
  return jsonb_build_object(
    'ahora', now(),
    'yo', (select jsonb_build_object('user_id', u.user_id, 'usuario', u.usuario, 'nombre', u.nombre,
                                     'rol', u.rol, 'debe_cambiar', u.debe_cambiar)
             from public.bpos_usuarios u where u.user_id = v_uid),
    'turno', (select jsonb_build_object('id', t.id, 'numero', t.numero, 'abierto_en', t.abierto_en,
                                        'base', t.base, 'abierto_por', u.nombre)
                from public.bpos_turnos t join public.bpos_usuarios u on u.user_id = t.abierto_por
               where t.cerrado_en is null),
    'cuentas', coalesce((select jsonb_agg(public.bpos__cuenta_json(c.id) order by c.abierta_en)
                           from public.bpos_cuentas c where c.estado = 'abierta'), '[]'::jsonb));
end $$;

-- Productos más vendidos: en cuántas cuentas cobradas aparecieron (una jarra de 8 cervezas es un pedido),
-- luego unidades. Últimos 30 días; con poco historial, desde el comienzo.
create or replace function public.bpos__mas_vendidos(p_desde timestamptz, p_limite int)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.producto_id, 'veces', x.veces, 'unidades', x.unidades)
                            order by x.veces desc, x.unidades desc, x.nombre), '[]'::jsonb)
    from (select i.producto_id, p.nombre, count(distinct i.cuenta_id) as veces, sum(i.cantidad) as unidades
            from public.bpos_cuentas c
            join public.bpos_items i on i.cuenta_id = c.id and not i.anulado
            join public.bpos_productos p on p.id = i.producto_id and p.activo
           where c.estado = 'pagada' and (p_desde is null or c.cerrada_en >= p_desde)
           group by i.producto_id, p.nombre
           order by count(distinct i.cuenta_id) desc, sum(i.cantidad) desc, p.nombre
           limit p_limite) x
$$;

create or replace function public.bpos_catalogo()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_top jsonb := public.bpos__mas_vendidos(now() - interval '30 days', 15);
begin
  if jsonb_array_length(v_top) < 5 then v_top := public.bpos__mas_vendidos(null, 15); end if;
  return jsonb_build_object(
    'config', coalesce((select jsonb_object_agg(clave, valor) from public.bpos_config), '{}'::jsonb),
    'categorias', coalesce((select jsonb_agg(to_jsonb(c) order by c.orden, c.nombre) from public.bpos_categorias c), '[]'::jsonb),
    'productos', coalesce((select jsonb_agg(to_jsonb(p) order by p.orden, p.nombre) from public.bpos_productos p), '[]'::jsonb),
    'mesas', coalesce((select jsonb_agg(to_jsonb(m) order by m.orden, m.nombre) from public.bpos_mesas m), '[]'::jsonb),
    'mas_vendidos', v_top);
end $$;

create or replace function public.bpos_cuenta(p_cuenta uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.bpos__exigir();
begin
  return public.bpos__cuenta_json(p_cuenta);
end $$;

create or replace function public.bpos_clave_cambiada()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.bpos__exigir();
begin
  update public.bpos_usuarios set debe_cambiar = false where user_id = v_uid;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- Cuentas
-- ---------------------------------------------------------------------
drop function if exists public.bpos_abrir_cuenta(uuid, text);
drop function if exists public.bpos_abrir_cuenta(text, text, text);
-- La cuenta es del cliente: se abre con su nombre (pestaña). Sin nombre = venta rápida de mostrador.
-- p_cliente: cliente de la base; si no viene nombre se usa el suyo, y su documento y correo.
create or replace function public.bpos_abrir_cuenta(
  p_nombre text default null, p_doc text default null, p_notas text default null, p_cliente uuid default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_nombre text := left(regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), 80);
  v_base text;
  v_n int := 1;
  v_id uuid;
  k public.bpos_clientes;
begin
  if p_cliente is not null then
    select * into k from public.bpos_clientes where id = p_cliente;
    if not found then raise exception 'Cliente no encontrado.'; end if;
    if v_nombre = '' then v_nombre := left(btrim(k.nombre || ' ' || coalesce(k.apellido, '')), 80); end if;
  end if;
  if v_nombre = '' then
    v_base := 'Venta rápida ' || to_char(now() at time zone 'America/Bogota', 'HH24:MI');
    v_nombre := v_base;
    while exists (select 1 from public.bpos_cuentas where estado = 'abierta' and lower(btrim(nombre)) = lower(v_nombre)) loop
      v_n := v_n + 1;
      v_nombre := v_base || ' · ' || v_n;
    end loop;
  elsif exists (select 1 from public.bpos_cuentas where estado = 'abierta' and lower(btrim(nombre)) = lower(v_nombre)) then
    raise exception 'Ya hay una cuenta abierta para %.', v_nombre;
  end if;
  insert into public.bpos_cuentas (nombre, cliente_doc, cliente_email, cliente_id, notas, abierta_por)
  values (v_nombre, coalesce(nullif(btrim(coalesce(p_doc, '')), ''), k.documento), k.email, k.id,
          nullif(btrim(coalesce(p_notas, '')), ''), v_uid)
  returning id into v_id;
  perform public.bpos__aud(v_uid, 'abrir_cuenta', v_id, jsonb_build_object('nombre', v_nombre, 'cliente', k.id));
  return public.bpos__cuenta_json(v_id);
end $$;

drop function if exists public.bpos_editar_cuenta(uuid, text, uuid, text);
drop function if exists public.bpos_editar_cuenta(uuid, text, text, text);
-- p_cliente es el cliente de la base ligado a la cuenta (null = sin cliente).
create or replace function public.bpos_editar_cuenta(
  p_cuenta uuid, p_nombre text, p_doc text default null, p_notas text default null, p_cliente uuid default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  c public.bpos_cuentas := public.bpos__cuenta_abierta(p_cuenta);
  v_nombre text := left(regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), 80);
  k public.bpos_clientes;
begin
  if p_cliente is not null then
    select * into k from public.bpos_clientes where id = p_cliente;
    if not found then raise exception 'Cliente no encontrado.'; end if;
    if v_nombre = '' then v_nombre := left(btrim(k.nombre || ' ' || coalesce(k.apellido, '')), 80); end if;
  end if;
  if v_nombre = '' then raise exception 'Escribe el nombre del cliente.'; end if;
  if exists (select 1 from public.bpos_cuentas where estado = 'abierta' and id <> c.id and lower(btrim(nombre)) = lower(v_nombre)) then
    raise exception 'Ya hay una cuenta abierta para %.', v_nombre;
  end if;
  update public.bpos_cuentas
     set nombre = v_nombre, cliente_doc = coalesce(nullif(btrim(coalesce(p_doc, '')), ''), k.documento),
         notas = nullif(btrim(coalesce(p_notas, '')), ''), cliente_id = k.id,
         cliente_email = case when k.id is not null then coalesce(k.email, cliente_email) else cliente_email end
   where id = c.id;
  return public.bpos__cuenta_json(c.id);
end $$;

-- Nombres de clientes de los últimos meses, para autocompletar.
create or replace function public.bpos_clientes_recientes()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.bpos__exigir();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('nombre', x.nombre, 'doc', x.doc) order by x.ultimo desc)
      from (select * from (
              select distinct on (lower(coalesce(cliente_nombre, nombre)))
                     coalesce(cliente_nombre, nombre) as nombre, cliente_doc as doc, abierta_en as ultimo
                from public.bpos_cuentas
               where estado <> 'anulada' and abierta_en > now() - interval '180 days'
                 and coalesce(cliente_nombre, nombre) !~* '^venta rápida'
               order by lower(coalesce(cliente_nombre, nombre)), abierta_en desc) y
            order by y.ultimo desc limit 800) x), '[]'::jsonb);
end $$;

create or replace function public.bpos_agregar_item(
  p_cuenta uuid, p_producto uuid, p_cantidad numeric default 1,
  p_precio bigint default null, p_nombre text default null, p_nota text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  c public.bpos_cuentas := public.bpos__cuenta_abierta(p_cuenta);
  p public.bpos_productos;
  v_precio bigint;
  v_nombre text;
  v_nota text := nullif(btrim(coalesce(p_nota, '')), '');
  v_item uuid;
begin
  select * into p from public.bpos_productos where id = p_producto and activo;
  if not found then raise exception 'Producto no disponible.'; end if;
  if p_cantidad is null or p_cantidad <= 0 or p_cantidad > 1000 then raise exception 'Cantidad inválida.'; end if;
  if p.precio_libre then
    v_precio := coalesce(p_precio, p.precio);
    v_nombre := coalesce(nullif(btrim(coalesce(p_nombre, '')), ''), p.nombre);
  else
    v_precio := p.precio;
    v_nombre := p.nombre;
    if v_precio = 0 then raise exception '% no tiene precio. Configúralo en Inventario.', p.nombre; end if;
  end if;
  if v_precio < 0 or v_precio > 100000000 then raise exception 'Precio inválido.'; end if;

  -- Mismo producto, mismo precio y sin nota: suma a la línea existente.
  if not p.precio_libre and v_nota is null then
    select id into v_item from public.bpos_items
     where cuenta_id = c.id and producto_id = p.id and not anulado and nota is null and precio = v_precio and importe_manual is null
     order by creado_en limit 1;
  end if;
  if v_item is not null then
    update public.bpos_items set cantidad = cantidad + p_cantidad where id = v_item;
  else
    insert into public.bpos_items (cuenta_id, producto_id, nombre, precio, cantidad, impuesto, impuesto_pct, nota, creado_por)
    values (c.id, p.id, left(v_nombre, 120), v_precio, p_cantidad, p.impuesto, p.impuesto_pct, v_nota, v_uid);
  end if;
  return public.bpos__cuenta_json(c.id);
end $$;

drop function if exists public.bpos_cantidad_item(uuid, numeric, text);
-- Cambiar la cantidad de una línea de la pre-cuenta. Bajarla no pide motivo ni deja rastro.
create or replace function public.bpos_cantidad_item(p_item uuid, p_cantidad numeric)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  i public.bpos_items;
  c public.bpos_cuentas;
begin
  select * into i from public.bpos_items where id = p_item and not anulado;
  if not found then raise exception 'Producto no encontrado en la cuenta.'; end if;
  c := public.bpos__cuenta_abierta(i.cuenta_id);
  if i.importe_manual is not null then
    raise exception 'Esta línea tiene un valor modificado o compartido: para cambiar la cantidad, quítala y agrégala de nuevo.';
  end if;
  if p_cantidad is null or p_cantidad <= 0 or p_cantidad > 1000 then raise exception 'Cantidad inválida.'; end if;
  update public.bpos_items set cantidad = p_cantidad where id = i.id;
  if (select saldo from public.bpos__totales(c.id)) < 0 then
    raise exception 'Esta cuenta ya tiene pagos por más de lo que quedaría. Quita primero un pago.';
  end if;
  return public.bpos__cuenta_json(c.id);
end $$;

drop function if exists public.bpos_quitar_item(uuid, text);
-- Quitar una línea de la pre-cuenta: se borra, sin motivo y sin dejar rastro.
-- (Cancelar la pre-cuenta completa sí pide motivo y queda en el historial.)
create or replace function public.bpos_quitar_item(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  i public.bpos_items;
  c public.bpos_cuentas;
begin
  select * into i from public.bpos_items where id = p_item and not anulado;
  if not found then raise exception 'Producto no encontrado en la cuenta.'; end if;
  c := public.bpos__cuenta_abierta(i.cuenta_id);
  delete from public.bpos_items where id = i.id;
  if (select saldo from public.bpos__totales(c.id)) < 0 then
    raise exception 'Esta cuenta ya tiene pagos por más de lo que quedaría. Quita primero un pago.';
  end if;
  return public.bpos__cuenta_json(c.id);
end $$;

-- Cambia el valor total de una línea de la pre-cuenta. Bajarlo exige motivo y queda en auditoría.
create or replace function public.bpos_valor_item(p_item uuid, p_importe bigint, p_motivo text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  i public.bpos_items;
  c public.bpos_cuentas;
  v_antes bigint;
  v_lista bigint;
begin
  select * into i from public.bpos_items where id = p_item and not anulado;
  if not found then raise exception 'Producto no encontrado en la cuenta.'; end if;
  c := public.bpos__cuenta_abierta(i.cuenta_id);
  if p_importe is null or p_importe < 0 or p_importe > 100000000 then raise exception 'Valor inválido.'; end if;
  v_lista := round(i.precio * i.cantidad);
  v_antes := coalesce(i.importe_manual, v_lista);
  if p_importe < v_antes and nullif(btrim(coalesce(p_motivo, '')), '') is null then
    raise exception 'Escribe el motivo para bajar el valor.';
  end if;
  update public.bpos_items set importe_manual = case when p_importe = v_lista then null else p_importe end where id = i.id;
  if (select saldo from public.bpos__totales(c.id)) < 0 then
    raise exception 'Con ese valor lo pagado supera el total. Quita primero un pago.';
  end if;
  perform public.bpos__aud(v_uid, 'valor_item', c.id,
    jsonb_build_object('item', i.nombre, 'antes', v_antes, 'despues', p_importe, 'motivo', p_motivo));
  return public.bpos__cuenta_json(c.id);
end $$;

-- Reparte el valor de una línea entre la pre-cuenta de este cliente y las de otros.
-- p_partes: [{"cuenta_id": "..."} o {"nombre": "Pedro"}, "monto": 52500}, ...] (sin incluir a este cliente,
-- que se queda con el resto). Un nombre sin cuenta abierta crea la cuenta de ese cliente.
create or replace function public.bpos_dividir_item(p_item uuid, p_partes jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  i public.bpos_items;
  o public.bpos_cuentas;
  d public.bpos_cuentas;
  r jsonb;
  v_total bigint;
  v_suma bigint := 0;
  v_monto bigint;
  v_dest uuid;
  v_nombre text;
  v_q numeric;
  v_q_resto numeric;
  v_destinos uuid[] := '{}';
  v_n int;
begin
  select * into i from public.bpos_items where id = p_item and not anulado for update;
  if not found then raise exception 'Producto no encontrado en la cuenta.'; end if;
  o := public.bpos__cuenta_abierta(i.cuenta_id);
  if jsonb_typeof(p_partes) <> 'array' or jsonb_array_length(p_partes) = 0 then
    raise exception 'Elige al menos otro cliente para dividir.';
  end if;
  if jsonb_array_length(p_partes) > 20 then raise exception 'Máximo 20 clientes por división.'; end if;
  v_total := coalesce(i.importe_manual, round(i.precio * i.cantidad));
  select coalesce(sum((x->>'monto')::bigint), 0) into v_suma from jsonb_array_elements(p_partes) x;
  if exists (select 1 from jsonb_array_elements(p_partes) x where coalesce((x->>'monto')::bigint, 0) <= 0) then
    raise exception 'Cada parte debe tener un valor mayor que 0.';
  end if;
  if v_suma >= v_total then
    raise exception 'Las partes de los otros clientes deben sumar menos de % para que a % le quede su parte.', v_total, o.nombre;
  end if;
  v_n := jsonb_array_length(p_partes) + 1;
  v_q_resto := i.cantidad;

  for r in select * from jsonb_array_elements(p_partes) loop
    v_monto := (r->>'monto')::bigint;
    v_dest := nullif(r->>'cuenta_id', '')::uuid;
    if v_dest is null then
      v_nombre := left(regexp_replace(btrim(coalesce(r->>'nombre', '')), '\s+', ' ', 'g'), 80);
      if v_nombre = '' then raise exception 'Falta el nombre de un cliente.'; end if;
      select id into v_dest from public.bpos_cuentas where estado = 'abierta' and lower(btrim(nombre)) = lower(v_nombre);
      if v_dest is null then
        insert into public.bpos_cuentas (nombre, abierta_por) values (v_nombre, v_uid) returning id into v_dest;
        perform public.bpos__aud(v_uid, 'abrir_cuenta', v_dest, jsonb_build_object('nombre', v_nombre, 'por_division', true));
      end if;
    end if;
    if v_dest = o.id then raise exception 'Este cliente ya está incluido: se queda con el resto.'; end if;
    if v_dest = any(v_destinos) then raise exception 'Un cliente está repetido en la división.'; end if;
    d := public.bpos__cuenta_abierta(v_dest);
    v_destinos := v_destinos || v_dest;
    -- Cantidad proporcional (para inventario); el valor exacto va en importe_manual.
    v_q := greatest(round(i.cantidad * v_monto / v_total, 4), 0.0001);
    v_q_resto := v_q_resto - v_q;
    insert into public.bpos_items (cuenta_id, producto_id, nombre, precio, cantidad, impuesto, impuesto_pct, nota, creado_por, importe_manual)
    values (d.id, i.producto_id, i.nombre, i.precio, v_q, i.impuesto, i.impuesto_pct,
            'Compartido con ' || o.nombre, v_uid, v_monto);
  end loop;
  if v_q_resto <= 0 then v_q_resto := 0.0001; end if;
  update public.bpos_items
     set cantidad = v_q_resto, importe_manual = v_total - v_suma,
         nota = coalesce(nota || ' · ', '') || 'Dividido entre ' || v_n
   where id = i.id;
  if (select saldo from public.bpos__totales(o.id)) < 0 then
    raise exception 'Esta cuenta ya tiene pagos por más de lo que quedaría. Quita primero un pago.';
  end if;
  perform public.bpos__aud(v_uid, 'dividir_item', o.id,
    jsonb_build_object('item', i.nombre, 'total', v_total, 'partes', p_partes));
  return jsonb_build_object('origen', public.bpos__cuenta_json(o.id),
    'destinos', (select jsonb_agg(public.bpos__cuenta_json(x)) from unnest(v_destinos) x));
end $$;

-- Mueve ítems (o parte de su cantidad) a otra cuenta abierta o a una nueva.
-- p_items: [{"id": "...", "cantidad": 2}, ...]  (sin cantidad = la línea completa)
create or replace function public.bpos_mover_items(
  p_origen uuid, p_items jsonb, p_destino uuid default null, p_nombre text default null, p_mesa uuid default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  o public.bpos_cuentas := public.bpos__cuenta_abierta(p_origen);
  d public.bpos_cuentas;
  v_dest uuid;
  r jsonb;
  i public.bpos_items;
  v_q numeric;
  v_n int := 0;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Elige al menos un producto para mover.';
  end if;
  if p_destino is null then
    if nullif(btrim(coalesce(p_nombre, '')), '') is null then raise exception 'Escribe el nombre del cliente de la cuenta nueva.'; end if;
    if exists (select 1 from public.bpos_cuentas where estado = 'abierta' and lower(btrim(nombre)) = lower(btrim(p_nombre))) then
      raise exception 'Ya hay una cuenta abierta para %. Elígela en «Pasar a».', btrim(p_nombre);
    end if;
    insert into public.bpos_cuentas (nombre, abierta_por)
    values (left(btrim(p_nombre), 80), v_uid)
    returning id into v_dest;
  else
    if p_destino = p_origen then raise exception 'Elige una cuenta distinta.'; end if;
    d := public.bpos__cuenta_abierta(p_destino);
    v_dest := d.id;
  end if;

  for r in select * from jsonb_array_elements(p_items) loop
    select * into i from public.bpos_items where id = (r->>'id')::uuid and cuenta_id = o.id and not anulado for update;
    if not found then raise exception 'Un producto ya no está en la cuenta de origen.'; end if;
    v_q := coalesce((r->>'cantidad')::numeric, i.cantidad);
    if v_q <= 0 or v_q > i.cantidad then raise exception 'Cantidad inválida para %.', i.nombre; end if;
    if i.importe_manual is not null and v_q <> i.cantidad then
      raise exception '% tiene un valor modificado o compartido: se pasa completo.', i.nombre;
    end if;
    if v_q = i.cantidad then
      update public.bpos_items set cuenta_id = v_dest where id = i.id;
    else
      update public.bpos_items set cantidad = cantidad - v_q where id = i.id;
      insert into public.bpos_items (cuenta_id, producto_id, nombre, precio, cantidad, impuesto, impuesto_pct, nota, creado_por, creado_en)
      values (v_dest, i.producto_id, i.nombre, i.precio, v_q, i.impuesto, i.impuesto_pct, i.nota, v_uid, i.creado_en);
    end if;
    v_n := v_n + 1;
  end loop;

  if (select saldo from public.bpos__totales(o.id)) < 0 then
    raise exception 'La cuenta de origen ya tiene pagos por más de lo que quedaría. Quita primero un pago.';
  end if;
  perform public.bpos__aud(v_uid, 'mover_items', o.id, jsonb_build_object('destino', v_dest, 'lineas', v_n));
  return jsonb_build_object('origen', public.bpos__cuenta_json(o.id), 'destino', public.bpos__cuenta_json(v_dest));
end $$;

create or replace function public.bpos_descuento(p_cuenta uuid, p_monto bigint, p_motivo text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  c public.bpos_cuentas := public.bpos__cuenta_abierta(p_cuenta);
  v_sub bigint;
  v_max numeric := public.bpos__config_num('descuento_max_cajero_pct', 10);
begin
  select subtotal into v_sub from public.bpos__totales(c.id);
  if p_monto is null or p_monto < 0 or p_monto > v_sub then raise exception 'El descuento debe estar entre 0 y el subtotal.'; end if;
  if p_monto > 0 and nullif(btrim(coalesce(p_motivo, '')), '') is null then raise exception 'Escribe el motivo del descuento.'; end if;
  if public.bpos__rol() <> 'admin' and p_monto > round(v_sub * v_max / 100) then
    raise exception 'Sin administrador el descuento máximo es del % por ciento.', v_max;
  end if;
  update public.bpos_cuentas set descuento = p_monto, descuento_motivo = nullif(btrim(coalesce(p_motivo, '')), '') where id = c.id;
  if (select saldo from public.bpos__totales(c.id)) < 0 then
    raise exception 'Con ese descuento lo pagado supera el total. Quita primero un pago.';
  end if;
  perform public.bpos__aud(v_uid, 'descuento', c.id, jsonb_build_object('monto', p_monto, 'motivo', p_motivo));
  return public.bpos__cuenta_json(c.id);
end $$;

create or replace function public.bpos_propina(p_cuenta uuid, p_monto bigint)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  c public.bpos_cuentas := public.bpos__cuenta_abierta(p_cuenta);
  v_sub bigint;
begin
  select subtotal into v_sub from public.bpos__totales(c.id);
  if p_monto is null or p_monto < 0 or p_monto > greatest(v_sub, 0) then raise exception 'Propina inválida.'; end if;
  update public.bpos_cuentas set propina = p_monto where id = c.id;
  if (select saldo from public.bpos__totales(c.id)) < 0 then
    raise exception 'Lo pagado supera el nuevo total. Quita primero un pago.';
  end if;
  return public.bpos__cuenta_json(c.id);
end $$;

-- Registra un pago (total o parcial). La cuenta sigue abierta hasta cerrarla.
create or replace function public.bpos_pagar(
  p_cuenta uuid, p_metodo text, p_monto bigint, p_recibido bigint default null, p_referencia text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_turno uuid := public.bpos__turno_abierto();
  c public.bpos_cuentas;
  v_saldo bigint;
  v_recibido bigint;
begin
  if v_turno is null then raise exception 'Abre la caja antes de cobrar.'; end if;
  c := public.bpos__cuenta_abierta(p_cuenta);
  if p_metodo not in ('efectivo', 'tarjeta', 'transferencia', 'nequi', 'daviplata', 'otro') then
    raise exception 'Medio de pago no válido.';
  end if;
  select saldo into v_saldo from public.bpos__totales(c.id);
  if p_monto is null or p_monto <= 0 then raise exception 'Escribe el valor del pago.'; end if;
  if p_monto > v_saldo then raise exception 'El pago supera el saldo pendiente (%).', v_saldo; end if;
  v_recibido := case when p_metodo = 'efectivo' then coalesce(p_recibido, p_monto) else p_monto end;
  if v_recibido < p_monto then raise exception 'El efectivo recibido es menor que el pago.'; end if;
  insert into public.bpos_pagos (cuenta_id, turno_id, metodo, monto, recibido, cambio, referencia, creado_por)
  values (c.id, v_turno, p_metodo, p_monto, v_recibido, v_recibido - p_monto,
          nullif(btrim(coalesce(p_referencia, '')), ''), v_uid);
  return public.bpos__cuenta_json(c.id);
end $$;

create or replace function public.bpos_quitar_pago(p_pago uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  x public.bpos_pagos;
  c public.bpos_cuentas;
begin
  select * into x from public.bpos_pagos where id = p_pago and not anulado;
  if not found then raise exception 'Pago no encontrado.'; end if;
  c := public.bpos__cuenta_abierta(x.cuenta_id);
  if x.turno_id is distinct from public.bpos__turno_abierto() then
    raise exception 'Ese pago es de una caja ya cerrada; no se puede quitar.';
  end if;
  update public.bpos_pagos set anulado = true, anulado_por = v_uid, anulado_en = now() where id = x.id;
  perform public.bpos__aud(v_uid, 'quitar_pago', c.id, jsonb_build_object('metodo', x.metodo, 'monto', x.monto));
  return public.bpos__cuenta_json(c.id);
end $$;

-- Cierra una cuenta pagada: descuenta inventario y asigna consecutivo.
-- Si la facturación electrónica está encendida, la cuenta queda 'pendiente' para enviarla a Siigo.
drop function if exists public.bpos_cerrar_cuenta(uuid, text, text, text);
drop function if exists public.bpos_cerrar_cuenta(uuid, text, text, text, text);
-- p_cliente: cliente de la base a quien se factura (su nombre, documento y correo completan lo que no venga).
create or replace function public.bpos_cerrar_cuenta(
  p_cuenta uuid, p_cliente_nombre text default null, p_cliente_doc text default null, p_ref_factura text default null,
  p_cliente_email text default null, p_cliente uuid default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_turno uuid := public.bpos__turno_abierto();
  c public.bpos_cuentas;
  t record;
  r record;
  v_stock numeric;
  k public.bpos_clientes;
begin
  if v_turno is null then raise exception 'Abre la caja antes de cerrar cuentas.'; end if;
  c := public.bpos__cuenta_abierta(p_cuenta);
  select * into k from public.bpos_clientes where id = coalesce(p_cliente, c.cliente_id);
  if not exists (select 1 from public.bpos_items where cuenta_id = c.id and not anulado) then
    raise exception 'La cuenta no tiene productos. Si no se usó, anúlala.';
  end if;
  select * into t from public.bpos__totales(c.id);
  if t.saldo > 0 then raise exception 'Falta cobrar % en esta cuenta.', t.saldo; end if;
  if t.saldo < 0 then raise exception 'Lo pagado supera el total. Revisa los pagos.'; end if;

  for r in
    select i.producto_id, sum(i.cantidad) as q
      from public.bpos_items i join public.bpos_productos p on p.id = i.producto_id
     where i.cuenta_id = c.id and not i.anulado and p.controla_stock
     group by i.producto_id
  loop
    update public.bpos_productos set stock = stock - r.q, actualizado_en = now()
     where id = r.producto_id returning stock into v_stock;
    insert into public.bpos_mov_stock (producto_id, tipo, cantidad, stock_resultante, cuenta_id, creado_por)
    values (r.producto_id, 'venta', -r.q, v_stock, c.id, v_uid);
  end loop;

  update public.bpos_cuentas
     set estado = 'pagada', numero = nextval('public.bpos_comprobante_seq'), turno_id = v_turno,
         cerrada_por = v_uid, cerrada_en = now(), descuento = t.descuento,
         cliente_id = k.id,
         cliente_nombre = coalesce(nullif(btrim(coalesce(p_cliente_nombre, '')), ''),
                                   nullif(btrim(k.nombre || ' ' || coalesce(k.apellido, '')), ''), c.nombre),
         cliente_doc = coalesce(nullif(btrim(coalesce(p_cliente_doc, '')), ''), k.documento, c.cliente_doc),
         cliente_email = coalesce(nullif(lower(btrim(coalesce(p_cliente_email, ''))), ''), k.email, c.cliente_email),
         ref_factura = nullif(btrim(coalesce(p_ref_factura, '')), ''),
         fe_estado = case when public.bpos__fe_activa() and t.subtotal - t.descuento > 0 then 'pendiente' else 'no_aplica' end
   where id = c.id;
  return public.bpos__cuenta_json(c.id);
end $$;

create or replace function public.bpos_ref_factura(p_cuenta uuid, p_ref text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.bpos__exigir();
begin
  update public.bpos_cuentas set ref_factura = nullif(btrim(coalesce(p_ref, '')), '')
   where id = p_cuenta and estado = 'pagada';
  if not found then raise exception 'Solo se puede anotar la factura en una cuenta cobrada.'; end if;
  return public.bpos__cuenta_json(p_cuenta);
end $$;

create or replace function public.bpos_anular_cuenta(p_cuenta uuid, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_rol text := public.bpos__rol();
  v_turno uuid := public.bpos__turno_abierto();
  c public.bpos_cuentas;
  v_items boolean;
  v_pagos boolean;
  r record;
  v_stock numeric;
  t record;
  v_foto jsonb;
begin
  select * into c from public.bpos_cuentas where id = p_cuenta for update;
  if not found then raise exception 'Cuenta no encontrada.'; end if;
  if c.estado = 'anulada' then raise exception 'La cuenta ya está anulada.'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 10 then
    raise exception '%', case when c.estado = 'abierta'
      then 'Explica por qué se cancela la pre-cuenta (mínimo 10 letras): queda en el historial y en el cierre de caja.'
      else 'Explica por qué se anula el comprobante (mínimo 10 letras).' end;
  end if;
  v_items := exists (select 1 from public.bpos_items where cuenta_id = c.id and not anulado);
  v_pagos := exists (select 1 from public.bpos_pagos where cuenta_id = c.id and not anulado);
  -- Foto de lo que tenía antes de anularla, para el historial.
  select * into t from public.bpos__totales(c.id);
  v_foto := public.bpos__items_json(c.id);

  if c.estado = 'abierta' then
    if v_pagos and v_rol <> 'admin' then
      raise exception 'La cuenta tiene pagos: quítalos primero o pide al administrador que la anule.';
    end if;
  else
    if v_rol <> 'admin' then raise exception 'Solo un administrador puede anular una cuenta cobrada.'; end if;
    if c.turno_id is distinct from v_turno then
      raise exception 'Solo se pueden anular cuentas cobradas en la caja que está abierta.';
    end if;
    for r in
      select i.producto_id, sum(i.cantidad) as q
        from public.bpos_items i join public.bpos_productos p on p.id = i.producto_id
       where i.cuenta_id = c.id and not i.anulado and p.controla_stock
       group by i.producto_id
    loop
      update public.bpos_productos set stock = stock + r.q, actualizado_en = now()
       where id = r.producto_id returning stock into v_stock;
      insert into public.bpos_mov_stock (producto_id, tipo, cantidad, stock_resultante, cuenta_id, motivo, creado_por)
      values (r.producto_id, 'anulacion', r.q, v_stock, c.id, p_motivo, v_uid);
    end loop;
  end if;

  if v_pagos then
    if exists (select 1 from public.bpos_pagos where cuenta_id = c.id and not anulado and turno_id is distinct from v_turno) then
      raise exception 'Hay pagos de una caja ya cerrada; no se puede anular.';
    end if;
    update public.bpos_pagos set anulado = true, anulado_por = v_uid, anulado_en = now()
     where cuenta_id = c.id and not anulado;
  end if;

  update public.bpos_cuentas
     set estado = 'anulada', anulada_por = v_uid, anulada_en = now(), anulacion_motivo = btrim(p_motivo)
   where id = c.id;
  perform public.bpos__cancelar(case when c.estado = 'abierta' then 'precuenta' else 'comprobante' end,
                                c, v_uid, p_motivo, t.total, t.pagado, v_foto);
  perform public.bpos__aud(v_uid, 'anular_cuenta', c.id,
    jsonb_build_object('motivo', p_motivo, 'estado_anterior', c.estado, 'tenia_items', v_items));
  return public.bpos__cuenta_json(c.id);
end $$;

drop function if exists public.bpos_cuentas_cerradas(date, date);
-- Cuentas cerradas o anuladas de una caja (p_turno) o de un rango de jornadas.
create or replace function public.bpos_cuentas_cerradas(p_desde date default null, p_hasta date default null, p_turno uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  t public.bpos_turnos;
begin
  if p_turno is not null then
    select * into t from public.bpos_turnos where id = p_turno;
    if not found then raise exception 'Caja no encontrada.'; end if;
  elsif p_desde is null or p_hasta is null then
    raise exception 'Indica la caja o el rango de fechas.';
  end if;
  return coalesce((
    select jsonb_agg(x order by x.fecha desc)
      from (select c.id, c.numero, c.nombre, coalesce(c.cliente_nombre, c.nombre) as cliente, c.cliente_doc, c.estado, c.ref_factura,
                   c.fe_estado, c.fe_numero, c.fe_error,
                   coalesce(c.cerrada_en, c.anulada_en) as fecha, t2.total, t2.propina, t2.descuento,
                   uc.nombre as cerrada_por, c.anulacion_motivo,
                   (select string_agg(distinct x.metodo, ', ') from public.bpos_pagos x
                     where x.cuenta_id = c.id and (not x.anulado or c.estado = 'anulada')) as metodos
              from public.bpos_cuentas c
              left join public.bpos_usuarios uc on uc.user_id = coalesce(c.cerrada_por, c.anulada_por)
              cross join lateral public.bpos__totales(c.id) t2
             where c.estado <> 'abierta'
               and case when p_turno is not null
                        then c.turno_id = p_turno
                          or (c.turno_id is null and c.anulada_en between t.abierto_en and coalesce(t.cerrado_en, now()))
                        else public.bpos__jornada(coalesce(c.cerrada_en, c.anulada_en)) between p_desde and p_hasta end
             order by coalesce(c.cerrada_en, c.anulada_en) desc
             limit 1000) x), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- Caja (turnos)
-- ---------------------------------------------------------------------
create or replace function public.bpos_abrir_turno(p_base bigint)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_id uuid;
begin
  if public.bpos__turno_abierto() is not null then raise exception 'Ya hay una caja abierta.'; end if;
  if p_base is null or p_base < 0 then raise exception 'La base debe ser 0 o más.'; end if;
  insert into public.bpos_turnos (abierto_por, base) values (v_uid, p_base) returning id into v_id;
  -- Lo que se canceló mientras la caja estaba cerrada queda en esta caja y sale en su cierre.
  update public.bpos_cancelaciones set turno_id = v_id where turno_id is null;
  perform public.bpos__aud(v_uid, 'abrir_turno', null, jsonb_build_object('base', p_base));
  return public.bpos__turno_resumen(v_id);
end $$;

create or replace function public.bpos_turno_resumen(p_turno uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_id uuid := coalesce(p_turno, public.bpos__turno_abierto());
begin
  if v_id is null then return null; end if;
  return public.bpos__turno_resumen(v_id);
end $$;

create or replace function public.bpos_mov_caja(p_tipo text, p_monto bigint, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_turno uuid := public.bpos__turno_abierto();
begin
  if v_turno is null then raise exception 'Abre la caja primero.'; end if;
  if p_tipo not in ('entrada', 'salida') then raise exception 'Tipo de movimiento no válido.'; end if;
  if p_monto is null or p_monto <= 0 then raise exception 'Escribe el valor.'; end if;
  if nullif(btrim(coalesce(p_motivo, '')), '') is null then raise exception 'Escribe el motivo.'; end if;
  if p_tipo = 'salida' and p_monto > (public.bpos__turno_resumen(v_turno)->>'efectivo_esperado')::bigint then
    raise exception 'La salida supera el efectivo que debería haber en caja.';
  end if;
  insert into public.bpos_mov_caja (turno_id, tipo, monto, motivo, creado_por)
  values (v_turno, p_tipo, p_monto, btrim(p_motivo), v_uid);
  return public.bpos__turno_resumen(v_turno);
end $$;

drop function if exists public.bpos_cerrar_turno(bigint, text);
-- Cierra la caja (sin importar la hora ni si pasó la medianoche).
-- p_conteo: {"100000": 3, "50000": 5, ...} billetes y monedas contados (opcional).
-- p_base_siguiente: si viene, abre de una vez la siguiente caja con esa base.
create or replace function public.bpos_cerrar_turno(
  p_contado bigint, p_notas text default null, p_conteo jsonb default null, p_base_siguiente bigint default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_turno uuid := public.bpos__turno_abierto();
  v_esperado bigint;
  v_res jsonb;
  v_sig uuid;
begin
  if v_turno is null then raise exception 'No hay una caja abierta.'; end if;
  if p_contado is null or p_contado < 0 then raise exception 'Escribe el efectivo contado.'; end if;
  if p_base_siguiente is not null and (p_base_siguiente < 0 or p_base_siguiente > p_contado) then
    raise exception 'La base de la siguiente caja debe estar entre 0 y el efectivo contado.';
  end if;
  if p_conteo is not null and jsonb_typeof(p_conteo) <> 'object' then raise exception 'Conteo inválido.'; end if;
  perform 1 from public.bpos_turnos where id = v_turno for update;
  v_esperado := (public.bpos__turno_resumen(v_turno)->>'efectivo_esperado')::bigint;
  update public.bpos_turnos
     set cerrado_por = v_uid, cerrado_en = now(), efectivo_esperado = v_esperado,
         efectivo_contado = p_contado, diferencia = p_contado - v_esperado,
         notas = nullif(btrim(coalesce(p_notas, '')), ''), conteo = p_conteo
   where id = v_turno;
  v_res := public.bpos__turno_resumen(v_turno);
  update public.bpos_turnos set resumen = v_res where id = v_turno;
  perform public.bpos__aud(v_uid, 'cerrar_turno', null,
    jsonb_build_object('esperado', v_esperado, 'contado', p_contado, 'diferencia', p_contado - v_esperado));
  if p_base_siguiente is not null then
    insert into public.bpos_turnos (abierto_por, base) values (v_uid, p_base_siguiente) returning id into v_sig;
    perform public.bpos__aud(v_uid, 'abrir_turno', null, jsonb_build_object('base', p_base_siguiente));
    v_res := v_res || jsonb_build_object('siguiente', public.bpos__turno_resumen(v_sig), 'base_siguiente', p_base_siguiente);
  end if;
  return v_res;
end $$;

create or replace function public.bpos_turnos(p_limite int default 30)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.bpos__exigir();
begin
  return coalesce((select jsonb_agg(public.bpos__turno_resumen(t.id) order by t.abierto_en desc)
                     from (select id, abierto_en from public.bpos_turnos order by abierto_en desc
                           limit least(greatest(coalesce(p_limite, 30), 1), 200)) t), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- Reportes (administrador)
-- ---------------------------------------------------------------------
drop function if exists public.bpos_reporte(date, date);
-- Reporte por rango de jornadas (p_desde..p_hasta) o de una caja (p_turno).
create or replace function public.bpos_reporte(p_desde date default null, p_hasta date default null, p_turno uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  t public.bpos_turnos;
  v jsonb;
begin
  if p_turno is not null then
    select * into t from public.bpos_turnos where id = p_turno;
    if not found then raise exception 'Caja no encontrada.'; end if;
  elsif p_desde is null or p_hasta is null then
    raise exception 'Indica la caja o el rango de fechas.';
  end if;
  with c as (
    select c.*, (c.cerrada_en at time zone 'America/Bogota') as local_en, public.bpos__jornada(c.cerrada_en) as dia
      from public.bpos_cuentas c
     where c.estado = 'pagada'
       and case when p_turno is not null then c.turno_id = p_turno
                else public.bpos__jornada(c.cerrada_en) between p_desde and p_hasta end),
  it as (
    select i.*, coalesce(i.importe_manual, round(i.precio * i.cantidad))::bigint as importe, c.local_en,
           coalesce(p.nombre, i.nombre) as producto, p.es_cancha,
           coalesce(cat.nombre, 'Sin categoría') as categoria, coalesce(cat.area, 'otros') as area
      from public.bpos_items i
      join c on c.id = i.cuenta_id
      left join public.bpos_productos p on p.id = i.producto_id
      left join public.bpos_categorias cat on cat.id = p.categoria_id
     where not i.anulado),
  cs as (
    select c.id, c.local_en, c.dia, c.descuento, c.propina,
           coalesce((select sum(importe) from it where it.cuenta_id = c.id), 0)::bigint as subtotal
      from c),
  pg as (select x.* from public.bpos_pagos x join c on c.id = x.cuenta_id where not x.anulado)
  select jsonb_build_object(
    'desde', p_desde, 'hasta', p_hasta,
    'turno', case when p_turno is not null then jsonb_build_object('numero', t.numero, 'abierto_en', t.abierto_en, 'cerrado_en', t.cerrado_en) end,
    'cuentas', (select count(*) from cs),
    'subtotal', (select coalesce(sum(subtotal), 0) from cs),
    'descuentos', (select coalesce(sum(descuento), 0) from cs),
    'propinas', (select coalesce(sum(propina), 0) from cs),
    'ventas_netas', (select coalesce(sum(subtotal - descuento), 0) from cs),
    'por_metodo', coalesce((select jsonb_object_agg(metodo, total) from (select metodo, sum(monto) as total from pg group by metodo) x), '{}'::jsonb),
    'por_area', coalesce((select jsonb_agg(x order by x.total desc) from
        (select area, sum(importe) as total, sum(cantidad) as unidades from it group by area) x), '[]'::jsonb),
    'por_categoria', coalesce((select jsonb_agg(x order by x.total desc) from
        (select categoria, area, sum(importe) as total, sum(cantidad) as unidades from it group by categoria, area) x), '[]'::jsonb),
    'top_productos', coalesce((select jsonb_agg(x order by x.total desc) from
        (select producto, categoria, sum(cantidad) as unidades, sum(importe) as total from it
          group by producto, categoria order by sum(importe) desc limit 20) x), '[]'::jsonb),
    'impuestos', coalesce((select jsonb_agg(x order by x.impuesto, x.impuesto_pct) from
        (select impuesto, impuesto_pct, sum(importe) as bruto,
                sum(importe - round(importe / (1 + impuesto_pct / 100)))::bigint as valor
           from it group by impuesto, impuesto_pct) x), '[]'::jsonb),
    'por_dia', coalesce((select jsonb_agg(x order by x.dia) from
        (select dia, count(*) as cuentas, sum(subtotal - descuento) as ventas from cs group by dia) x), '[]'::jsonb),
    'por_hora', coalesce((select jsonb_agg(x order by x.hora) from
        (select extract(hour from local_en)::int as hora, sum(importe) as total from it group by 1) x), '[]'::jsonb),
    'valores_bajados', (select jsonb_build_object('n', count(*), 'total', coalesce(sum((a.detalle->>'antes')::bigint - (a.detalle->>'despues')::bigint), 0))
                         from public.bpos_auditoria a
                        where a.accion = 'valor_item' and (a.detalle->>'despues')::bigint < (a.detalle->>'antes')::bigint
                          and case when p_turno is not null
                                   then a.creado_en between t.abierto_en and coalesce(t.cerrado_en, now())
                                   else public.bpos__jornada(a.creado_en) between p_desde and p_hasta end),
    'items_anulados', (select jsonb_build_object('n', count(*), 'total', coalesce(sum(coalesce(importe_manual, round(precio * cantidad))), 0))
                         from public.bpos_items
                        where anulado and case when p_turno is not null
                                               then anulado_en between t.abierto_en and coalesce(t.cerrado_en, now())
                                               else public.bpos__jornada(anulado_en) between p_desde and p_hasta end),
    'cuentas_anuladas', (select count(*) from public.bpos_cuentas
                          where estado = 'anulada' and case when p_turno is not null
                                               then anulada_en between t.abierto_en and coalesce(t.cerrado_en, now())
                                               else public.bpos__jornada(anulada_en) between p_desde and p_hasta end),
    'cancelaciones', (select jsonb_build_object(
                         'precuenta', jsonb_build_object('n', count(*) filter (where tipo = 'precuenta'),
                                                         'valor', coalesce(sum(valor) filter (where tipo = 'precuenta'), 0)),
                         'comprobante', jsonb_build_object('n', count(*) filter (where tipo = 'comprobante'),
                                                           'valor', coalesce(sum(valor) filter (where tipo = 'comprobante'), 0)))
                        from public.bpos_cancelaciones x
                       where case when p_turno is not null then x.turno_id = p_turno
                                  else public.bpos__jornada(x.creado_en) between p_desde and p_hasta end)
  ) into v;
  return v;
end $$;

drop function if exists public.bpos_ventas_detalle(date, date);
-- Detalle línea por línea para exportar a CSV (o pasar a Siigo).
create or replace function public.bpos_ventas_detalle(p_desde date default null, p_hasta date default null, p_turno uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.bpos__exigir(true);
begin
  if p_turno is null and (p_desde is null or p_hasta is null) then raise exception 'Indica la caja o el rango de fechas.'; end if;
  return coalesce((
    select jsonb_agg(x order by x.fecha, x.comprobante)
      from (select to_char(c.cerrada_en at time zone 'America/Bogota', 'YYYY-MM-DD HH24:MI') as fecha,
                   public.bpos__jornada(c.cerrada_en) as jornada,
                   c.numero as comprobante, coalesce(c.cliente_nombre, c.nombre) as cliente, c.cliente_doc, c.ref_factura, p.codigo,
                   i.nombre as producto, coalesce(cat.nombre, '') as categoria, coalesce(cat.area, 'otros') as area,
                   i.cantidad, i.precio, coalesce(i.importe_manual, round(i.precio * i.cantidad))::bigint as importe, i.impuesto, i.impuesto_pct
              from public.bpos_items i
              join public.bpos_cuentas c on c.id = i.cuenta_id
              left join public.bpos_productos p on p.id = i.producto_id
              left join public.bpos_categorias cat on cat.id = p.categoria_id
             where c.estado = 'pagada' and not i.anulado
               and case when p_turno is not null then c.turno_id = p_turno
                        else public.bpos__jornada(c.cerrada_en) between p_desde and p_hasta end) x), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- Inventario y catálogo (administrador)
-- ---------------------------------------------------------------------
create or replace function public.bpos_guardar_producto(p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_nombre text := nullif(btrim(coalesce(p->>'nombre', '')), '');
  v_codigo text := nullif(btrim(coalesce(p->>'codigo', '')), '');
  v_imp text := coalesce(p->>'impuesto', 'INC');
  v_pct numeric := coalesce((p->>'impuesto_pct')::numeric, 0);
  v_stock numeric := coalesce((p->>'stock_inicial')::numeric, 0);
begin
  if v_nombre is null then raise exception 'Escribe el nombre del producto.'; end if;
  if v_imp not in ('INC', 'IVA', 'EXENTO') then raise exception 'Impuesto no válido.'; end if;
  if v_imp = 'EXENTO' then v_pct := 0; end if;
  if coalesce((p->>'precio')::bigint, 0) < 0 then raise exception 'Precio inválido.'; end if;
  if v_codigo is not null and exists (select 1 from public.bpos_productos where codigo = v_codigo and id is distinct from v_id) then
    raise exception 'Ya existe un producto con el código %.', v_codigo;
  end if;
  if v_id is null then
    insert into public.bpos_productos (codigo, nombre, categoria_id, precio, costo, impuesto, impuesto_pct,
                                       controla_stock, stock, stock_minimo, precio_libre, es_cancha, activo, orden, codigo_siigo)
    values (v_codigo, left(v_nombre, 120), nullif(p->>'categoria_id', '')::uuid,
            coalesce((p->>'precio')::bigint, 0), coalesce((p->>'costo')::bigint, 0), v_imp, v_pct,
            coalesce((p->>'controla_stock')::boolean, false), v_stock, coalesce((p->>'stock_minimo')::numeric, 0),
            coalesce((p->>'precio_libre')::boolean, false), coalesce((p->>'es_cancha')::boolean, false),
            coalesce((p->>'activo')::boolean, true), coalesce((p->>'orden')::int, 0),
            nullif(btrim(coalesce(p->>'codigo_siigo', '')), ''))
    returning id into v_id;
    if v_stock <> 0 then
      insert into public.bpos_mov_stock (producto_id, tipo, cantidad, stock_resultante, motivo, creado_por)
      values (v_id, 'inicial', v_stock, v_stock, 'Stock inicial', v_uid);
    end if;
  else
    update public.bpos_productos
       set codigo = v_codigo, nombre = left(v_nombre, 120), categoria_id = nullif(p->>'categoria_id', '')::uuid,
           precio = coalesce((p->>'precio')::bigint, precio), costo = coalesce((p->>'costo')::bigint, costo),
           impuesto = v_imp, impuesto_pct = v_pct,
           controla_stock = coalesce((p->>'controla_stock')::boolean, controla_stock),
           stock_minimo = coalesce((p->>'stock_minimo')::numeric, stock_minimo),
           precio_libre = coalesce((p->>'precio_libre')::boolean, precio_libre),
           es_cancha = coalesce((p->>'es_cancha')::boolean, es_cancha),
           activo = coalesce((p->>'activo')::boolean, activo),
           orden = coalesce((p->>'orden')::int, orden),
           codigo_siigo = case when p ? 'codigo_siigo' then nullif(btrim(coalesce(p->>'codigo_siigo', '')), '') else codigo_siigo end,
           actualizado_en = now()
     where id = v_id;
    if not found then raise exception 'Producto no encontrado.'; end if;
  end if;
  perform public.bpos__aud(v_uid, 'guardar_producto', null, jsonb_build_object('id', v_id, 'nombre', v_nombre, 'precio', p->'precio'));
  return (select to_jsonb(x) from public.bpos_productos x where x.id = v_id);
end $$;

-- Carga o actualiza productos desde una hoja (por ejemplo la exportación de Siigo).
-- p_filas: [{"codigo","nombre","categoria","area","precio","impuesto","impuesto_pct","stock","controla_stock"}]
create or replace function public.bpos_importar_productos(p_filas jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  r jsonb;
  v_cat uuid;
  v_id uuid;
  v_nombre text;
  v_codigo text;
  v_imp text;
  v_pct numeric;
  v_stock numeric;
  v_old numeric;
  v_creados int := 0;
  v_actualizados int := 0;
begin
  if jsonb_typeof(p_filas) <> 'array' then raise exception 'Formato inválido.'; end if;
  if jsonb_array_length(p_filas) > 2000 then raise exception 'Máximo 2000 filas por carga.'; end if;
  for r in select * from jsonb_array_elements(p_filas) loop
    v_nombre := nullif(btrim(coalesce(r->>'nombre', '')), '');
    continue when v_nombre is null;
    v_codigo := nullif(btrim(coalesce(r->>'codigo', '')), '');
    v_imp := upper(coalesce(nullif(r->>'impuesto', ''), 'INC'));
    if v_imp not in ('INC', 'IVA', 'EXENTO') then v_imp := 'INC'; end if;
    v_pct := case when v_imp = 'EXENTO' then 0 else coalesce(nullif(r->>'impuesto_pct', '')::numeric, case when v_imp = 'IVA' then 19 else 8 end) end;
    v_cat := null;
    if nullif(btrim(coalesce(r->>'categoria', '')), '') is not null then
      insert into public.bpos_categorias (nombre, area)
      values (left(btrim(r->>'categoria'), 60),
              case when r->>'area' in ('bar', 'cafeteria', 'canchas', 'tienda', 'otros') then r->>'area' else 'bar' end)
      on conflict (nombre) do nothing;
      select id into v_cat from public.bpos_categorias where nombre = left(btrim(r->>'categoria'), 60);
    end if;
    v_id := null;
    if v_codigo is not null then select id into v_id from public.bpos_productos where codigo = v_codigo; end if;
    if v_id is null then select id into v_id from public.bpos_productos where lower(nombre) = lower(v_nombre) and (codigo is null or v_codigo is null) limit 1; end if;
    if v_id is null then
      insert into public.bpos_productos (codigo, nombre, categoria_id, precio, impuesto, impuesto_pct, controla_stock, codigo_siigo)
      values (v_codigo, left(v_nombre, 120), v_cat, greatest(coalesce(nullif(r->>'precio', '')::bigint, 0), 0), v_imp, v_pct,
              coalesce(nullif(r->>'controla_stock', '')::boolean, nullif(r->>'stock', '') is not null),
              nullif(btrim(coalesce(r->>'codigo_siigo', '')), ''))
      returning id into v_id;
      v_creados := v_creados + 1;
    else
      update public.bpos_productos
         set nombre = left(v_nombre, 120), codigo = coalesce(v_codigo, codigo), categoria_id = coalesce(v_cat, categoria_id),
             precio = coalesce(nullif(r->>'precio', '')::bigint, precio), impuesto = v_imp, impuesto_pct = v_pct,
             controla_stock = coalesce(nullif(r->>'controla_stock', '')::boolean, controla_stock or nullif(r->>'stock', '') is not null),
             codigo_siigo = coalesce(nullif(btrim(coalesce(r->>'codigo_siigo', '')), ''), codigo_siigo),
             actualizado_en = now()
       where id = v_id;
      v_actualizados := v_actualizados + 1;
    end if;
    v_stock := nullif(r->>'stock', '')::numeric;
    if v_stock is not null then
      select stock into v_old from public.bpos_productos where id = v_id;
      if v_stock <> v_old then
        update public.bpos_productos set stock = v_stock where id = v_id;
        insert into public.bpos_mov_stock (producto_id, tipo, cantidad, stock_resultante, motivo, creado_por)
        values (v_id, 'ajuste', v_stock - v_old, v_stock, 'Importación de productos', v_uid);
      end if;
    end if;
  end loop;
  perform public.bpos__aud(v_uid, 'importar_productos', null, jsonb_build_object('creados', v_creados, 'actualizados', v_actualizados));
  return jsonb_build_object('creados', v_creados, 'actualizados', v_actualizados);
end $$;

create or replace function public.bpos_entrada_stock(p_producto uuid, p_cantidad numeric, p_costo bigint default null, p_motivo text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_stock numeric;
begin
  if p_cantidad is null or p_cantidad <= 0 then raise exception 'La cantidad debe ser mayor que 0.'; end if;
  if p_costo is not null and p_costo < 0 then raise exception 'Costo inválido.'; end if;
  update public.bpos_productos
     set stock = stock + p_cantidad, costo = coalesce(p_costo, costo), controla_stock = true, actualizado_en = now()
   where id = p_producto returning stock into v_stock;
  if not found then raise exception 'Producto no encontrado.'; end if;
  insert into public.bpos_mov_stock (producto_id, tipo, cantidad, stock_resultante, costo_unit, motivo, creado_por)
  values (p_producto, 'entrada', p_cantidad, v_stock, p_costo, coalesce(nullif(btrim(coalesce(p_motivo, '')), ''), 'Compra'), v_uid);
  return (select to_jsonb(x) from public.bpos_productos x where x.id = p_producto);
end $$;

create or replace function public.bpos_ajustar_stock(p_producto uuid, p_stock_real numeric, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_old numeric;
begin
  if p_stock_real is null then raise exception 'Escribe la cantidad contada.'; end if;
  if nullif(btrim(coalesce(p_motivo, '')), '') is null then raise exception 'Escribe el motivo del ajuste.'; end if;
  select stock into v_old from public.bpos_productos where id = p_producto for update;
  if not found then raise exception 'Producto no encontrado.'; end if;
  update public.bpos_productos set stock = p_stock_real, controla_stock = true, actualizado_en = now() where id = p_producto;
  insert into public.bpos_mov_stock (producto_id, tipo, cantidad, stock_resultante, motivo, creado_por)
  values (p_producto, 'ajuste', p_stock_real - v_old, p_stock_real, btrim(p_motivo), v_uid);
  return (select to_jsonb(x) from public.bpos_productos x where x.id = p_producto);
end $$;

create or replace function public.bpos_kardex(p_producto uuid, p_limite int default 100)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.bpos__exigir();
begin
  return coalesce((
    select jsonb_agg(x order by x.creado_en desc)
      from (select m.tipo, m.cantidad, m.stock_resultante, m.costo_unit, m.motivo, m.creado_en,
                   u.nombre as por, c.numero as comprobante
              from public.bpos_mov_stock m
              left join public.bpos_usuarios u on u.user_id = m.creado_por
              left join public.bpos_cuentas c on c.id = m.cuenta_id
             where m.producto_id = p_producto
             order by m.creado_en desc
             limit least(greatest(coalesce(p_limite, 100), 1), 500)) x), '[]'::jsonb);
end $$;

create or replace function public.bpos_guardar_categoria(p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_nombre text := nullif(btrim(coalesce(p->>'nombre', '')), '');
begin
  if v_nombre is null then raise exception 'Escribe el nombre de la categoría.'; end if;
  if coalesce(p->>'area', 'bar') not in ('bar', 'cafeteria', 'canchas', 'tienda', 'otros') then raise exception 'Área no válida.'; end if;
  if v_id is null then
    insert into public.bpos_categorias (nombre, area, color, orden, activo)
    values (left(v_nombre, 60), coalesce(p->>'area', 'bar'), coalesce(nullif(p->>'color', ''), '#0C3B45'),
            coalesce((p->>'orden')::int, 0), coalesce((p->>'activo')::boolean, true))
    returning id into v_id;
  else
    update public.bpos_categorias
       set nombre = left(v_nombre, 60), area = coalesce(p->>'area', area), color = coalesce(nullif(p->>'color', ''), color),
           orden = coalesce((p->>'orden')::int, orden), activo = coalesce((p->>'activo')::boolean, activo)
     where id = v_id;
  end if;
  return (select to_jsonb(x) from public.bpos_categorias x where x.id = v_id);
end $$;

create or replace function public.bpos_guardar_mesa(p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_nombre text := nullif(btrim(coalesce(p->>'nombre', '')), '');
begin
  if v_nombre is null then raise exception 'Escribe el nombre de la mesa.'; end if;
  if v_id is null then
    insert into public.bpos_mesas (nombre, zona, orden, activo)
    values (left(v_nombre, 40), coalesce(nullif(btrim(coalesce(p->>'zona', '')), ''), 'Bar'),
            coalesce((p->>'orden')::int, 0), coalesce((p->>'activo')::boolean, true))
    returning id into v_id;
  else
    update public.bpos_mesas
       set nombre = left(v_nombre, 40), zona = coalesce(nullif(btrim(coalesce(p->>'zona', '')), ''), zona),
           orden = coalesce((p->>'orden')::int, orden), activo = coalesce((p->>'activo')::boolean, activo)
     where id = v_id;
  end if;
  return (select to_jsonb(x) from public.bpos_mesas x where x.id = v_id);
end $$;

create or replace function public.bpos_guardar_config(p_clave text, p_valor jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.bpos__exigir(true);
begin
  if p_clave not in ('negocio', 'canchas', 'propina_pct', 'descuento_max_cajero_pct', 'papel', 'jornada_corte', 'facturacion') then
    raise exception 'Ajuste no válido.';
  end if;
  if p_clave = 'jornada_corte' and coalesce(p_valor #>> '{}', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'La hora de corte debe ser HH:MM, por ejemplo 06:00.';
  end if;
  if p_clave = 'facturacion' then
    if jsonb_typeof(p_valor) <> 'object' then raise exception 'Configuración de facturación inválida.'; end if;
    if coalesce((p_valor->>'activa')::boolean, false)
       and (coalesce(p_valor->>'documento_id', '') = '' or coalesce(p_valor->>'vendedor_id', '') = ''
            or coalesce(p_valor #>> '{pagos,efectivo}', '') = '') then
      raise exception 'Para encender la facturación electrónica elige el tipo de documento, el vendedor y al menos el medio de pago Efectivo.';
    end if;
  end if;
  insert into public.bpos_config (clave, valor, actualizado_en) values (p_clave, p_valor, now())
  on conflict (clave) do update set valor = excluded.valor, actualizado_en = now();
  perform public.bpos__aud(v_uid, 'guardar_config', null, jsonb_build_object('clave', p_clave));
  return jsonb_build_object(p_clave, p_valor);
end $$;

create or replace function public.bpos_usuarios_lista()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.bpos__exigir(true);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', user_id, 'usuario', usuario, 'nombre', nombre,
                                                       'rol', rol, 'activo', activo, 'debe_cambiar', debe_cambiar)
                                    order by usuario) from public.bpos_usuarios), '[]'::jsonb);
end $$;

create or replace function public.bpos_guardar_usuario(p_user uuid, p_nombre text, p_rol text, p_activo boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.bpos__exigir(true);
begin
  if p_rol not in ('admin', 'cajero') then raise exception 'Rol no válido.'; end if;
  if p_user = v_uid and (p_rol <> 'admin' or not p_activo) then
    raise exception 'No puedes quitarte a ti mismo el acceso de administrador.';
  end if;
  update public.bpos_usuarios
     set nombre = coalesce(nullif(btrim(coalesce(p_nombre, '')), ''), nombre), rol = p_rol, activo = p_activo
   where user_id = p_user;
  if not found then raise exception 'Usuario no encontrado.'; end if;
  perform public.bpos__aud(v_uid, 'guardar_usuario', null, jsonb_build_object('user', p_user, 'rol', p_rol, 'activo', p_activo));
  return public.bpos_usuarios_lista();
end $$;

-- ---------------------------------------------------------------------
-- Historial de cancelaciones (administrador)
-- ---------------------------------------------------------------------
-- Pre-cuentas canceladas sin pagar y comprobantes anulados, de una caja o de un rango de jornadas.
create or replace function public.bpos_cancelaciones(p_desde date default null, p_hasta date default null, p_turno uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.bpos__exigir(true);
begin
  if p_turno is null and (p_desde is null or p_hasta is null) then raise exception 'Indica la caja o el rango de fechas.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', x.id, 'tipo', x.tipo, 'creado_en', x.creado_en, 'cuenta', x.cuenta_nombre, 'abierta_en', x.abierta_en,
             'valor', x.valor, 'abonos', x.abonos, 'motivo', x.motivo, 'items', x.items, 'por', u.nombre,
             'caja', tt.numero) order by x.creado_en desc)
      from public.bpos_cancelaciones x
      left join public.bpos_usuarios u on u.user_id = x.usuario_id
      left join public.bpos_turnos tt on tt.id = x.turno_id
     where case when p_turno is not null then x.turno_id = p_turno
                else public.bpos__jornada(x.creado_en) between p_desde and p_hasta end), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- Clientes
-- ---------------------------------------------------------------------
-- Toda la base con lo que ha comprado cada uno en el POS y lo que ha pagado en reservas (Padel Manager).
create or replace function public.bpos_clientes(p_limite int default 5000)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.bpos__exigir();
begin
  return jsonb_build_object(
    'importacion', (select valor from public.bpos_config where clave = 'clientes_pm'),
    'clientes', coalesce((
      with ventas as (
        select c.cliente_id, count(*) as compras, max(c.cerrada_en) as ultima,
               sum(coalesce(s.subtotal, 0) - least(c.descuento, coalesce(s.subtotal, 0)))::bigint as total
          from public.bpos_cuentas c
          left join lateral (select sum(coalesce(i.importe_manual, round(i.precio * i.cantidad))) as subtotal
                               from public.bpos_items i where i.cuenta_id = c.id and not i.anulado) s on true
         where c.estado = 'pagada' and c.cliente_id is not null
         group by c.cliente_id)
      select jsonb_agg(public.bpos__cliente_json(k.id) || jsonb_build_object(
               'pos_compras', coalesce(v.compras, 0), 'pos_total', coalesce(v.total, 0), 'pos_ultima', v.ultima)
               order by coalesce(v.total, 0) + k.pm_facturado desc, k.nombre)
        from (select * from public.bpos_clientes order by nombre limit least(greatest(coalesce(p_limite, 5000), 1), 20000)) k
        left join ventas v on v.cliente_id = k.id), '[]'::jsonb));
end $$;

-- Búsqueda rápida para abrir una cuenta o facturar: nombre, apellido, documento, teléfono o correo.
create or replace function public.bpos_clientes_buscar(p_q text, p_limite int default 8)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_palabras text[] := array(select '%' || w || '%' from regexp_split_to_table(btrim(public.bpos__norm(p_q)), '\s+') w where w <> '');
  v_digitos text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
begin
  if coalesce(array_length(v_palabras, 1), 0) = 0 then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(public.bpos__cliente_json(x.id) order by x.orden, x.peso desc, x.nombre)
      from (select k.id, k.nombre,
                   case when public.bpos__norm(k.nombre || ' ' || coalesce(k.apellido, '')) like ltrim(v_palabras[1], '%') then 0 else 1 end as orden,
                   k.pm_facturado as peso
              from public.bpos_clientes k
             where public.bpos__norm(k.nombre || ' ' || coalesce(k.apellido, '') || ' ' || coalesce(k.documento, '') || ' ' ||
                                     coalesce(k.email, '')) like all (v_palabras)
                or (length(v_digitos) >= 4 and (k.telefono like '%' || v_digitos || '%' or k.documento like v_digitos || '%'))
             order by 3, 4 desc, k.nombre
             limit least(greatest(coalesce(p_limite, 8), 1), 50)) x), '[]'::jsonb);
end $$;

-- Crea o actualiza un cliente. Sin id, si ya hay uno con la misma cédula/NIT o teléfono, se actualiza ese
-- (no se duplican). p->>'completar' = true (al facturar): solo pone los datos que vienen, sin borrar los demás.
create or replace function public.bpos_guardar_cliente(p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_id uuid;
  v_completar boolean := coalesce((p->>'completar')::boolean, false);
  v_nombre text := left(regexp_replace(btrim(coalesce(p->>'nombre', '')), '\s+', ' ', 'g'), 60);
  v_apellido text := nullif(left(regexp_replace(btrim(coalesce(p->>'apellido', '')), '\s+', ' ', 'g'), 60), '');
  v_doc text := public.bpos__doc(p->>'documento');
  v_tel text := public.bpos__tel(p->>'telefono');
  v_email text := nullif(lower(btrim(coalesce(p->>'email', ''))), '');
  v_notas text := nullif(left(btrim(coalesce(p->>'notas', '')), 300), '');
  v_nac date;
  v_existia boolean := false;
  k public.bpos_clientes;
begin
  begin
    v_id := nullif(p->>'id', '')::uuid;
  exception when others then raise exception 'Cliente no encontrado.';
  end;
  if v_nombre = '' then raise exception 'Escribe el nombre del cliente.'; end if;
  if v_email is not null and v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then raise exception 'Revisa el correo del cliente.'; end if;
  if btrim(coalesce(p->>'telefono', '')) <> '' and v_tel is null then raise exception 'Revisa el teléfono del cliente.'; end if;
  begin
    v_nac := nullif(btrim(coalesce(p->>'fecha_nacimiento', '')), '')::date;
  exception when others then raise exception 'Revisa la fecha de nacimiento.';
  end;
  if v_nac is not null and (v_nac < date '1900-01-01' or v_nac > (now() at time zone 'America/Bogota')::date) then
    raise exception 'Revisa la fecha de nacimiento.';
  end if;

  if v_id is null then
    select id into v_id from public.bpos_clientes
     where (v_doc is not null and documento = v_doc) or (v_tel is not null and telefono = v_tel)
     order by (v_doc is not null and documento = v_doc) desc limit 1;
  end if;
  if v_id is not null then
    select * into k from public.bpos_clientes where id = v_id for update;
    if not found then raise exception 'Cliente no encontrado.'; end if;
    v_existia := true;
    if v_completar then
      v_apellido := coalesce(v_apellido, k.apellido);
      v_doc := coalesce(v_doc, k.documento);
      v_tel := coalesce(v_tel, k.telefono);
      v_email := coalesce(v_email, k.email);
      v_nac := coalesce(v_nac, k.fecha_nacimiento);
      v_notas := coalesce(v_notas, k.notas);
    end if;
  end if;
  if v_doc is not null and exists (select 1 from public.bpos_clientes where documento = v_doc and id is distinct from v_id) then
    raise exception 'La cédula o NIT % ya es de otro cliente.', v_doc;
  end if;
  if v_tel is not null and exists (select 1 from public.bpos_clientes where telefono = v_tel and id is distinct from v_id) then
    raise exception 'El teléfono % ya es de otro cliente.', v_tel;
  end if;

  if v_existia then
    update public.bpos_clientes
       set nombre = v_nombre, apellido = v_apellido, documento = v_doc, telefono = v_tel, email = v_email,
           fecha_nacimiento = v_nac, notas = v_notas, actualizado_en = now()
     where id = v_id;
  else
    insert into public.bpos_clientes (nombre, apellido, documento, telefono, email, fecha_nacimiento, notas, origen, creado_por)
    values (v_nombre, v_apellido, v_doc, v_tel, v_email, v_nac, v_notas, 'pos', v_uid)
    returning id into v_id;
  end if;
  perform public.bpos__aud(v_uid, case when v_existia then 'editar_cliente' else 'crear_cliente' end, null,
    jsonb_build_object('cliente', v_id, 'nombre', btrim(v_nombre || ' ' || coalesce(v_apellido, ''))));
  return public.bpos__cliente_json(v_id) || jsonb_build_object('existia', v_existia);
end $$;

-- Trae los clientes del Padel Manager (misma base de Supabase, tabla kv): el directorio de clientes
-- (nombre, apellido, teléfono, correo) y, de las reservas, cuántas ha tenido cada teléfono, cuánto ha
-- pagado y la última. También crea a quien reservó pero no está en el directorio.
-- Se puede correr cuantas veces se quiera: no duplica y no pisa lo que se editó en el POS.
-- Interna (también se puede correr en el SQL Editor: select public.bpos__clientes_importar_pm(null);).
create or replace function public.bpos__clientes_importar_pm(p_uid uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := p_uid;
  v_hoy text := to_char(now() at time zone 'America/Bogota', 'YYYY-MM-DD');
  v_nuevos int := 0;
  v_actualizados int := 0;
  v_directorio int := 0;
  v_solo_reservas int := 0;
  v_id uuid;
  v_res jsonb;
  r record;
begin
  if to_regclass('public.kv') is null then
    raise exception 'No encontré la base del Padel Manager (tabla kv) en este proyecto de Supabase.';
  end if;
  for r in
    with dir as (
      select distinct on (tel) tel, nombre, apellido, email
        from (select public.bpos__tel(x.v->>'phone') as tel,
                     nullif(left(regexp_replace(btrim(coalesce(x.v->>'nombre', '')), '\s+', ' ', 'g'), 60), '') as nombre,
                     nullif(left(regexp_replace(btrim(coalesce(x.v->>'apellido', '')), '\s+', ' ', 'g'), 60), '') as apellido,
                     nullif(lower(btrim(coalesce(x.v->>'email', ''))), '') as email
                from public.kv t
                cross join lateral (select public.bpos__json(t.value::text) as j) p
                cross join lateral jsonb_array_elements(case when jsonb_typeof(p.j) = 'array' then p.j else '[]'::jsonb end) x(v)
               where t.key = 'clientes-directorio' and jsonb_typeof(x.v) = 'object') d
       where tel is not null
       order by tel, (email is not null) desc),
    reservas as (
      -- Una reserva ocupa varios bloques de 30 min con el mismo groupId: se cuenta una vez.
      select public.bpos__tel(max(s.v->>'phone')) as tel, min(s.fecha) as fecha,
             max(nullif(btrim(s.v->>'name'), '')) as nombre,
             max(nullif(lower(btrim(s.v->>'email')), '')) as email,
             max(case when jsonb_typeof(s.v->'paidAmount') = 'number' then (s.v->>'paidAmount')::numeric
                      when s.v->>'paymentStatus' = 'paid' and jsonb_typeof(s.v->'price') = 'number' then (s.v->>'price')::numeric
                      else 0 end) as pagado
        from (select substr(t.key, 8) as fecha, t.key, e.slot, e.v
                from public.kv t
                cross join lateral (select public.bpos__json(t.value::text) as j) p
                cross join lateral jsonb_each(case when jsonb_typeof(p.j) = 'object' then p.j else '{}'::jsonb end) e(slot, v)
               where t.key like 'cancha:%') s
       where jsonb_typeof(s.v) = 'object' and coalesce(s.v->>'bookingType', 'cancha') <> 'bloqueo'
       group by coalesce(s.v->>'groupId', s.key || '|' || s.slot)),
    pm as (
      select tel,
             count(*) filter (where fecha <= v_hoy) as reservas,
             coalesce(sum(pagado), 0)::bigint as facturado,
             max(fecha) filter (where fecha <= v_hoy) as ultima,
             (array_agg(nombre order by fecha desc) filter (where nombre is not null))[1] as nombre,
             (array_agg(email order by fecha desc) filter (where email is not null))[1] as email
        from reservas where tel is not null group by tel)
    select coalesce(d.tel, m.tel) as tel, d.tel is not null as en_directorio,
           coalesce(d.nombre, split_part(m.nombre, ' ', 1), 'Cliente') as nombre,
           case when d.tel is not null then d.apellido
                else nullif(btrim(substr(m.nombre, length(split_part(m.nombre, ' ', 1)) + 1)), '') end as apellido,
           coalesce(d.email, m.email) as email,
           coalesce(m.reservas, 0) as reservas, coalesce(m.facturado, 0) as facturado,
           case when m.ultima ~ '^\d{4}-\d{2}-\d{2}$' then m.ultima::date end as ultima
      from dir d full join pm m on m.tel = d.tel
  loop
    if r.en_directorio then v_directorio := v_directorio + 1; else v_solo_reservas := v_solo_reservas + 1; end if;
    select id into v_id from public.bpos_clientes where telefono = r.tel;
    if v_id is null and r.email is not null then
      select id into v_id from public.bpos_clientes where telefono is null and lower(email) = r.email order by creado_en limit 1;
    end if;
    if v_id is null then
      insert into public.bpos_clientes (nombre, apellido, telefono, email, origen, pm_reservas, pm_facturado, pm_ultima, pm_actualizado, creado_por)
      values (r.nombre, r.apellido, r.tel, r.email, case when r.en_directorio then 'padel_manager' else 'reserva' end,
              r.reservas, r.facturado, r.ultima, now(), v_uid);
      v_nuevos := v_nuevos + 1;
    else
      update public.bpos_clientes
         set apellido = coalesce(apellido, r.apellido), telefono = coalesce(telefono, r.tel), email = coalesce(email, r.email),
             pm_reservas = r.reservas, pm_facturado = r.facturado, pm_ultima = r.ultima, pm_actualizado = now(),
             actualizado_en = now()
       where id = v_id;
      v_actualizados := v_actualizados + 1;
    end if;
  end loop;
  v_res := jsonb_build_object('fecha', now(), 'nuevos', v_nuevos, 'actualizados', v_actualizados,
                              'directorio', v_directorio, 'solo_reservas', v_solo_reservas,
                              'total', (select count(*) from public.bpos_clientes));
  insert into public.bpos_config (clave, valor) values ('clientes_pm', v_res)
  on conflict (clave) do update set valor = excluded.valor, actualizado_en = now();
  perform public.bpos__aud(v_uid, 'importar_clientes_pm', null, v_res);
  return v_res;
end $$;

-- Desde el POS (administrador): botón «Traer del Padel Manager» en Clientes.
create or replace function public.bpos_clientes_importar_pm()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.bpos__exigir(true);
begin
  return public.bpos__clientes_importar_pm(v_uid);
end $$;

-- ---------------------------------------------------------------------
-- Permisos de las funciones: solo usuarios autenticados, y las internas
-- (bpos__*) para nadie.
-- ---------------------------------------------------------------------
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'bpos\_%'
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.proname like 'bpos\_\_%' then
      execute format('revoke all on function %s from authenticated', f.sig);
    else
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Datos iniciales (no pisan lo que ya exista)
-- ---------------------------------------------------------------------
insert into public.bpos_config (clave, valor) values
  ('negocio', '{"nombre":"Bahía Pádel & Social Club","nit":"","direccion":"Calle 29 #18B-29, Manga · Cartagena","telefono":"323 388 4528","pie":"Gracias por jugar con nosotros · bahiapadel.com"}'),
  ('canchas', '{"nombres":["Cancha 1","Cancha 2"],"primera":"06:00","ultima":"23:00","franjas":[{"desde":"06:00","hasta":"11:00","hora":100000},{"desde":"11:00","hasta":"15:00","hora":80000},{"desde":"15:00","hasta":"17:00","hora":100000},{"desde":"17:00","hasta":"24:00","hora":140000}]}'),
  ('propina_pct', '10'),
  ('descuento_max_cajero_pct', '10'),
  ('papel', '"80"'),
  ('jornada_corte', '"06:00"'),
  ('facturacion', '{"activa":false,"proveedor":"siigo","consumidor_final":"222222222222","precios_con_impuesto":true,"enviar_dian":true,"enviar_correo":true,"crear_clientes":true,"ciudad":{"pais":"Co","departamento":"13","ciudad":"13001"},"impuestos":{},"pagos":{},"codigos_area":{}}')
on conflict (clave) do nothing;

insert into public.bpos_categorias (nombre, area, color, orden) values
  ('Canchas y clases', 'canchas', '#0C3B45', 1),
  ('Pro shop', 'tienda', '#3F6212', 2),
  ('Cervezas', 'bar', '#B45309', 3),
  ('Bebidas', 'bar', '#0E7490', 4),
  ('Cócteles', 'bar', '#9D174D', 5),
  ('Café', 'cafeteria', '#78350F', 6),
  ('Comida', 'cafeteria', '#C2410C', 7),
  ('Varios', 'otros', '#475569', 9)
on conflict (nombre) do nothing;

insert into public.bpos_productos (codigo, nombre, categoria_id, precio, impuesto, impuesto_pct, controla_stock, stock, stock_minimo, precio_libre, es_cancha, orden)
select v.codigo, v.nombre, (select id from public.bpos_categorias where nombre = v.categoria), v.precio, v.impuesto, v.pct,
       v.stock_ctrl, v.stock, v.minimo, v.libre, v.cancha, v.orden
from (values
  -- Canchas y clases (tarifas del club)
  ('CAN-001', 'Alquiler de cancha',          'Canchas y clases', 0,      'IVA', 19::numeric, false, 0::numeric, 0::numeric, true,  true,  1),
  ('CAN-010', 'Clase con profesor',          'Canchas y clases', 150000, 'IVA', 19, false, 0, 0, false, false, 2),
  ('CAN-011', 'Alumno adicional en clase',   'Canchas y clases', 20000,  'IVA', 19, false, 0, 0, false, false, 3),
  ('CAN-020', 'Alquiler de pala',            'Canchas y clases', 15000,  'IVA', 19, false, 0, 0, false, false, 4),
  ('TIE-001', 'Tubo de bolas ODEA',          'Pro shop',         40000,  'IVA', 19, true, 0, 6, false, false, 1),
  ('TIE-002', 'Tubo de bolas Adidas',        'Pro shop',         50000,  'IVA', 19, true, 0, 4, false, false, 2),
  ('TIE-010', 'Overgrip',                    'Pro shop',         12000,  'IVA', 19, true, 0, 10, false, false, 3),
  -- Bar (precios de ejemplo: reemplázalos con tu carta)
  ('BAR-001', 'Cerveza nacional',            'Cervezas',         8000,   'INC', 8, true, 0, 24, false, false, 1),
  ('BAR-002', 'Cerveza importada',           'Cervezas',         12000,  'INC', 8, true, 0, 12, false, false, 2),
  ('BAR-003', 'Michelada (adicional)',       'Cervezas',         3000,   'INC', 8, false, 0, 0, false, false, 3),
  ('BAR-010', 'Agua',                        'Bebidas',          5000,   'INC', 8, true, 0, 12, false, false, 1),
  ('BAR-011', 'Agua con gas',                'Bebidas',          6000,   'INC', 8, true, 0, 6, false, false, 2),
  ('BAR-012', 'Gatorade',                    'Bebidas',          8000,   'INC', 8, true, 0, 12, false, false, 3),
  ('BAR-013', 'Gaseosa',                     'Bebidas',          5000,   'INC', 8, true, 0, 12, false, false, 4),
  ('BAR-014', 'Limonada natural',            'Bebidas',          9000,   'INC', 8, false, 0, 0, false, false, 5),
  ('BAR-020', 'Mojito',                      'Cócteles',         28000,  'INC', 8, false, 0, 0, false, false, 1),
  ('BAR-021', 'Gin tonic',                   'Cócteles',         32000,  'INC', 8, false, 0, 0, false, false, 2),
  ('BAR-022', 'Margarita',                   'Cócteles',         28000,  'INC', 8, false, 0, 0, false, false, 3),
  -- Cafetería (precios de ejemplo)
  ('CAF-001', 'Café americano',              'Café',             5000,   'INC', 8, false, 0, 0, false, false, 1),
  ('CAF-002', 'Capuchino',                   'Café',             8000,   'INC', 8, false, 0, 0, false, false, 2),
  ('CAF-003', 'Café helado',                 'Café',             10000,  'INC', 8, false, 0, 0, false, false, 3),
  ('CAF-010', 'Sándwich',                    'Comida',           18000,  'INC', 8, false, 0, 0, false, false, 1),
  ('CAF-011', 'Empanada',                    'Comida',           4500,   'INC', 8, true, 0, 10, false, false, 2),
  ('CAF-012', 'Fruta picada',                'Comida',           9000,   'INC', 8, false, 0, 0, false, false, 3),
  ('CAF-013', 'Brownie',                     'Comida',           9000,   'INC', 8, true, 0, 4, false, false, 4),
  ('VAR-001', 'Otro (precio libre)',         'Varios',           0,      'INC', 8, false, 0, 0, true,  false, 1)
) as v(codigo, nombre, categoria, precio, impuesto, pct, stock_ctrl, stock, minimo, libre, cancha, orden)
on conflict (codigo) do nothing;


-- ---------------------------------------------------------------------
-- Usuarios del POS (se crean desde el SQL Editor; no están en la API)
--
--   select bpos_admin.crear_usuario('david', null, 'admin',  'David');
--   select bpos_admin.crear_usuario('caja',  null, 'cajero', 'Caja bar');
--   select bpos_admin.restablecer_clave('caja', 'ClaveTemporalNueva1');
--   select bpos_admin.renombrar_usuario('caja', 'tania', 'Tania');
--
-- Con null en la clave se genera una temporal y sale en el resultado.
-- Cada persona la cambia por una propia en su primer ingreso.
-- El correo es opcional: si no lo das se usa <usuario>@pos.bahiapadel.local
-- (no envía correos; solo sirve para iniciar sesión con el usuario).
-- ---------------------------------------------------------------------
create schema if not exists bpos_admin;
revoke all on schema bpos_admin from public, anon, authenticated, service_role;

create or replace function bpos_admin.crear_usuario(
  p_usuario text, p_clave text, p_rol text, p_nombre text default null, p_email text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_usuario text := lower(btrim(p_usuario));
  v_email text := lower(btrim(coalesce(nullif(btrim(p_email), ''), lower(btrim(p_usuario)) || '@pos.bahiapadel.local')));
  v_clave text := coalesce(p_clave, 'Tmp-' || translate(encode(extensions.gen_random_bytes(9), 'base64'), '+/=', 'kxq'));
  v_id uuid;
begin
  if p_rol not in ('admin', 'cajero') then raise exception 'El rol debe ser admin o cajero'; end if;
  if v_usuario !~ '^[a-z0-9._-]{2,40}$' then raise exception 'Usuario inválido: usa letras minúsculas, números, punto o guion'; end if;
  if length(v_clave) < 10 then raise exception 'La clave temporal debe tener al menos 10 caracteres'; end if;
  select id into v_id from auth.users where lower(email) = v_email limit 1;
  if v_id is null then
    v_id := gen_random_uuid();
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change
    ) values (
      '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
      extensions.crypt(v_clave, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('bpos_usuario', v_usuario), now(), now(),
      '', '', '', ''
    );
    insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (v_id::text, v_id, jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true), 'email', now(), now(), now());
  else
    update auth.users
       set encrypted_password = extensions.crypt(v_clave, extensions.gen_salt('bf')),
           email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now()
     where id = v_id;
  end if;
  insert into public.bpos_usuarios (user_id, usuario, nombre, rol, activo, debe_cambiar)
  values (v_id, v_usuario, coalesce(nullif(btrim(p_nombre), ''), v_usuario), p_rol, true, true)
  on conflict (user_id) do update
    set usuario = excluded.usuario, nombre = excluded.nombre, rol = excluded.rol, activo = true, debe_cambiar = true;
  return format('Usuario %s listo (%s). Clave temporal: %s', v_usuario, p_rol,
                case when p_clave is null then v_clave else '(la que escribiste)' end);
end $$;
revoke all on function bpos_admin.crear_usuario(text, text, text, text, text) from public, anon, authenticated, service_role;

create or replace function bpos_admin.restablecer_clave(p_usuario text, p_clave text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if length(coalesce(p_clave, '')) < 10 then raise exception 'La clave temporal debe tener al menos 10 caracteres'; end if;
  select user_id into v_id from public.bpos_usuarios where usuario = lower(btrim(p_usuario));
  if v_id is null then raise exception 'No existe el usuario % en bpos_usuarios', p_usuario; end if;
  update auth.users set encrypted_password = extensions.crypt(p_clave, extensions.gen_salt('bf')), updated_at = now()
   where id = v_id;
  update public.bpos_usuarios set debe_cambiar = true, activo = true where user_id = v_id;
  return 'Clave temporal puesta para ' || lower(btrim(p_usuario));
end $$;
revoke all on function bpos_admin.restablecer_clave(text, text) from public, anon, authenticated, service_role;

-- Cambia el usuario con el que se entra (y el nombre que se ve). Conserva la clave.
--   select bpos_admin.renombrar_usuario('caja', 'tania', 'Tania');
create or replace function bpos_admin.renombrar_usuario(p_usuario text, p_nuevo text, p_nombre text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_viejo text := lower(btrim(coalesce(p_usuario, '')));
  v_nuevo text := lower(btrim(coalesce(p_nuevo, '')));
  v_email text := v_nuevo || '@pos.bahiapadel.local';
  v_id uuid;
begin
  if v_nuevo !~ '^[a-z0-9._-]{2,40}$' then raise exception 'Usuario inválido: usa letras minúsculas, números, punto o guion'; end if;
  select user_id into v_id from public.bpos_usuarios where usuario = v_viejo;
  if v_id is null then raise exception 'No existe el usuario % en bpos_usuarios', p_usuario; end if;
  if exists (select 1 from public.bpos_usuarios where usuario = v_nuevo and user_id <> v_id) then
    raise exception 'Ya existe el usuario %', v_nuevo;
  end if;
  if exists (select 1 from auth.users where lower(email) = v_email and id <> v_id) then
    raise exception 'Ya hay una cuenta con el correo %', v_email;
  end if;
  update public.bpos_usuarios set usuario = v_nuevo, nombre = coalesce(nullif(btrim(coalesce(p_nombre, '')), ''), nombre)
   where user_id = v_id;
  -- Solo cambia el correo interno con el que se entra; si la cuenta tiene un correo real, se deja igual.
  update auth.users
     set email = v_email, updated_at = now(),
         raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('bpos_usuario', v_nuevo)
   where id = v_id and lower(email) like '%@pos.bahiapadel.local';
  update auth.identities
     set identity_data = identity_data || jsonb_build_object('email', v_email), updated_at = now()
   where user_id = v_id and provider = 'email' and lower(identity_data->>'email') like '%@pos.bahiapadel.local';
  return format('Usuario %s ahora es %s', v_viejo, v_nuevo);
end $$;
revoke all on function bpos_admin.renombrar_usuario(text, text, text) from public, anon, authenticated, service_role;

-- Registro de usuarios desde la app (función de Netlify con la clave secreta de Supabase).
-- Solo la puede llamar service_role; nunca el navegador.
create or replace function public.bpos__registrar_usuario(p_user uuid, p_usuario text, p_nombre text default null, p_rol text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_usuario text := lower(btrim(coalesce(p_usuario, '')));
begin
  if v_usuario !~ '^[a-z0-9._-]{2,40}$' then raise exception 'Usuario inválido: usa letras minúsculas, números, punto o guion.'; end if;
  if p_rol is not null and p_rol not in ('admin', 'cajero') then raise exception 'Rol no válido.'; end if;
  insert into public.bpos_usuarios (user_id, usuario, nombre, rol, activo, debe_cambiar)
  values (p_user, v_usuario, coalesce(nullif(btrim(coalesce(p_nombre, '')), ''), v_usuario), coalesce(p_rol, 'cajero'), true, true)
  on conflict (user_id) do update
    set nombre = coalesce(nullif(btrim(coalesce(p_nombre, '')), ''), public.bpos_usuarios.nombre),
        rol = coalesce(p_rol, public.bpos_usuarios.rol), activo = true, debe_cambiar = true;
  return (select jsonb_build_object('user_id', user_id, 'usuario', usuario, 'nombre', nombre, 'rol', rol)
            from public.bpos_usuarios where user_id = p_user);
end $$;
revoke all on function public.bpos__registrar_usuario(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.bpos__registrar_usuario(uuid, text, text, text) to service_role;

-- ---------------------------------------------------------------------
-- Facturación electrónica (Siigo)
-- La app marca la cuenta como 'pendiente' al cerrarla; la función de Netlify
-- 'facturacion' la toma, la envía a Siigo y guarda el resultado.
-- ---------------------------------------------------------------------

-- Volver a poner en cola una cuenta cobrada (por ejemplo, cerrada con la facturación apagada o con error).
create or replace function public.bpos_fe_reintentar(p_cuenta uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  c public.bpos_cuentas;
begin
  select * into c from public.bpos_cuentas where id = p_cuenta for update;
  if not found or c.estado <> 'pagada' then raise exception 'Solo se facturan cuentas cobradas.'; end if;
  if c.fe_estado in ('aceptada', 'enviada') then raise exception 'Esta cuenta ya tiene factura electrónica (%).', c.fe_numero; end if;
  if c.fe_estado = 'enviando' and c.fe_actualizado > now() - interval '2 minutes' then
    raise exception 'La factura se está enviando; espera un momento.';
  end if;
  if c.fe_estado = 'no_aplica' and public.bpos__rol() <> 'admin' then
    raise exception 'Solo un administrador puede facturar una cuenta que se cerró sin factura electrónica.';
  end if;
  update public.bpos_cuentas set fe_estado = 'pendiente', fe_error = null where id = c.id;
  perform public.bpos__aud(v_uid, 'fe_reintentar', c.id, jsonb_build_object('estado_anterior', c.fe_estado));
  return public.bpos__cuenta_json(c.id);
end $$;

-- Solo para la función de Netlify (clave secreta): toma la cuenta para enviarla y devuelve todo lo necesario.
create or replace function public.bpos__fe_tomar(p_cuenta uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.bpos_cuentas;
begin
  select * into c from public.bpos_cuentas where id = p_cuenta for update;
  if not found or c.estado <> 'pagada' then raise exception 'Solo se facturan cuentas cobradas.'; end if;
  if c.fe_estado in ('aceptada', 'enviada') then
    return jsonb_build_object('ya_facturada', true, 'cuenta', public.bpos__cuenta_json(c.id));
  end if;
  if c.fe_estado = 'no_aplica' then raise exception 'Esta cuenta no está marcada para factura electrónica.'; end if;
  if c.fe_estado = 'enviando' and c.fe_actualizado > now() - interval '2 minutes' then
    raise exception 'La factura se está enviando; espera un momento.';
  end if;
  update public.bpos_cuentas
     set fe_estado = 'enviando', fe_intentos = fe_intentos + 1, fe_actualizado = now()
   where id = c.id;
  return jsonb_build_object(
    'ya_facturada', false,
    'cuenta', public.bpos__cuenta_json(c.id),
    'cliente_email', c.cliente_email,
    'fe_id', c.fe_id,
    'cerrada_local', to_char(c.cerrada_en at time zone 'America/Bogota', 'YYYY-MM-DD'),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', i.id, 'nombre', i.nombre, 'precio', i.precio, 'cantidad', i.cantidad,
                 'importe', coalesce(i.importe_manual, round(i.precio * i.cantidad))::bigint,
                 'manual', i.importe_manual is not null, 'impuesto', i.impuesto, 'impuesto_pct', i.impuesto_pct,
                 'codigo', p.codigo, 'codigo_siigo', p.codigo_siigo, 'area', coalesce(cat.area, 'otros'))
                 order by i.creado_en, i.id)
               from public.bpos_items i
               left join public.bpos_productos p on p.id = i.producto_id
               left join public.bpos_categorias cat on cat.id = p.categoria_id
              where i.cuenta_id = c.id and not i.anulado), '[]'::jsonb),
    'config', coalesce((select valor from public.bpos_config where clave = 'facturacion'), '{}'::jsonb));
end $$;

-- Solo para la función de Netlify: guarda el resultado del envío.
create or replace function public.bpos__fe_resultado(
  p_cuenta uuid, p_estado text, p_id text default null, p_numero text default null, p_cufe text default null,
  p_error text default null, p_respuesta jsonb default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_estado not in ('pendiente', 'enviada', 'aceptada', 'rechazada', 'error') then raise exception 'Estado inválido.'; end if;
  update public.bpos_cuentas
     set fe_estado = p_estado,
         fe_id = coalesce(p_id, fe_id),
         fe_numero = coalesce(p_numero, fe_numero),
         fe_cufe = coalesce(p_cufe, fe_cufe),
         fe_error = p_error,
         fe_respuesta = coalesce(p_respuesta, fe_respuesta),
         fe_actualizado = now(),
         ref_factura = coalesce(p_numero, ref_factura)
   where id = p_cuenta;
  if not found then raise exception 'Cuenta no encontrada.'; end if;
  insert into public.bpos_auditoria (user_id, accion, cuenta_id, detalle)
  values (null, 'fe_resultado', p_cuenta, jsonb_build_object('estado', p_estado, 'numero', p_numero, 'error', p_error));
  return public.bpos__cuenta_json(p_cuenta);
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('bpos__fe_tomar', 'bpos__fe_resultado') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('bpos_fe_reintentar', 'bpos_cerrar_cuenta') loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;


create or replace function public.bpos_cerrar_cuenta(
  p_cuenta uuid, p_cliente_nombre text default null, p_cliente_doc text default null, p_ref_factura text default null,
  p_cliente_email text default null, p_cliente uuid default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_turno uuid := public.bpos__turno_abierto();
  c public.bpos_cuentas;
  t record;
  r record;
  v_stock numeric;
  k public.bpos_clientes;
begin
  if v_turno is null then raise exception 'Abre la caja antes de cerrar cuentas.'; end if;
  c := public.bpos__cuenta_abierta(p_cuenta);
  select * into k from public.bpos_clientes where id = coalesce(p_cliente, c.cliente_id);
  if not exists (select 1 from public.bpos_items where cuenta_id = c.id and not anulado) then
    raise exception 'La cuenta no tiene productos. Si no se usó, anúlala.';
  end if;
  select * into t from public.bpos__totales(c.id);
  if t.saldo > 0 then raise exception 'Falta cobrar % en esta cuenta.', t.saldo; end if;
  if t.saldo < 0 then raise exception 'Lo pagado supera el total. Revisa los pagos.'; end if;

  for r in
    select i.producto_id, sum(i.cantidad) as q
      from public.bpos_items i join public.bpos_productos p on p.id = i.producto_id
     where i.cuenta_id = c.id and not i.anulado and p.controla_stock
     group by i.producto_id
  loop
    update public.bpos_productos set stock = stock - r.q, actualizado_en = now()
     where id = r.producto_id returning stock into v_stock;
    insert into public.bpos_mov_stock (producto_id, tipo, cantidad, stock_resultante, cuenta_id, creado_por)
    values (r.producto_id, 'venta', -r.q, v_stock, c.id, v_uid);
  end loop;

  update public.bpos_cuentas
     set estado = 'pagada', numero = nextval('public.bpos_comprobante_seq'), turno_id = v_turno,
         cerrada_por = v_uid, cerrada_en = now(), descuento = t.descuento,
         cliente_id = k.id,
         cliente_nombre = coalesce(nullif(btrim(coalesce(p_cliente_nombre, '')), ''),
                                   nullif(btrim(k.nombre || ' ' || coalesce(k.apellido, '')), ''), c.nombre),
         cliente_doc = coalesce(nullif(btrim(coalesce(p_cliente_doc, '')), ''), k.documento, c.cliente_doc),
         cliente_email = coalesce(nullif(lower(btrim(coalesce(p_cliente_email, ''))), ''), k.email, c.cliente_email),
         ref_factura = nullif(btrim(coalesce(p_ref_factura, '')), ''),
         fe_estado = case when exists(select 1 from public.bpos_pagos where cuenta_id=c.id and metodo='tarjeta' and not anulado and monto>0) and t.total - t.propina > 0 then 'pendiente' else 'no_aplica' end
   where id = c.id;
  return public.bpos__cuenta_json(c.id);
end $$;
-- Invoice receipt and inventory entry are one atomic transaction.
create table if not exists public.bpos_compras (
 id uuid primary key,
 proveedor text not null,
 documento_proveedor text not null,
 numero text not null,
 fecha date not null,
 vencimiento date,
 notas text,
 soporte_url text,
 subtotal bigint not null check(subtotal>=0),
 impuestos bigint not null check(impuestos>=0),
 total bigint not null check(total>=0),
 pagado bigint not null default 0 check(pagado>=0 and pagado<=total),
 metodo text not null check(metodo in ('efectivo','tarjeta','transferencia','nequi','daviplata','otro')),
 creado_por uuid not null references public.bpos_usuarios(user_id),
 creado_en timestamptz not null default now(),
 unique(documento_proveedor,numero)
);
create table if not exists public.bpos_compra_items (
 id uuid primary key default gen_random_uuid(),
 compra_id uuid not null references public.bpos_compras(id),
 producto_id uuid not null references public.bpos_productos(id),
 nombre text not null,
 cantidad numeric(14,4) not null check(cantidad>0),
 costo bigint not null check(costo>=0),
 impuesto_pct numeric(5,2) not null check(impuesto_pct>=0 and impuesto_pct<100),
 base bigint not null,
 impuesto bigint not null,
 total bigint not null
);
alter table public.bpos_compras enable row level security;
alter table public.bpos_compra_items enable row level security;
revoke all on public.bpos_compras,public.bpos_compra_items from anon,authenticated;

create or replace function public.bpos_compras(p_desde date default null,p_hasta date default null)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_uid uuid:=public.bpos__exigir(true);
begin
 return coalesce((select jsonb_agg(to_jsonb(c)||jsonb_build_object(
 'saldo',c.total-c.pagado,'usuario',u.nombre,
 'items',(select coalesce(jsonb_agg(to_jsonb(i) order by i.id),'[]'::jsonb) from public.bpos_compra_items i where compra_id=c.id)
 ) order by c.fecha desc,c.creado_en desc)
 from public.bpos_compras c left join public.bpos_usuarios u on u.user_id=c.creado_por
 where (p_desde is null or c.fecha>=p_desde) and (p_hasta is null or c.fecha<=p_hasta)), '[]'::jsonb);
end $$;

create or replace function public.bpos_registrar_compra(p jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 v_uid uuid:=public.bpos__exigir(true);
 v_id uuid:=(p->>'id')::uuid;
 v_doc text:=regexp_replace(coalesce(p->>'documento_proveedor',''),'[.[:space:]]','','g');
 v_num text:=upper(btrim(coalesce(p->>'numero','')));
 v_fecha date:=(p->>'fecha')::date;
 v_vence date:=nullif(p->>'vencimiento','')::date;
 v_sub bigint:=0; v_imp bigint:=0; v_base bigint; v_tax bigint; v_total bigint;
 v_q numeric; v_cost bigint; v_pct numeric; v_stock numeric; v_pagado bigint;
 r jsonb; prod public.bpos_productos; previo public.bpos_compras;
begin
 if v_id is null then raise exception 'Falta el identificador de la compra.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(v_id::text,0));
 select * into previo from public.bpos_compras where id=v_id;
 if found then return to_jsonb(previo); end if;
 if length(btrim(coalesce(p->>'proveedor','')))<2 or length(v_doc)<5 or length(v_num)<1 then
  raise exception 'Completa proveedor, documento y número de factura.';
 end if;
 if v_fecha is null or (v_vence is not null and v_vence<v_fecha) then raise exception 'Revisa la fecha y el vencimiento.'; end if;
 if coalesce(jsonb_typeof(p->'items'),'')<>'array' then raise exception 'Agrega los productos.'; end if;
 if jsonb_array_length(p->'items')=0 or jsonb_array_length(p->'items')>200 then raise exception 'Agrega entre 1 y 200 productos.'; end if;
 if coalesce(p->>'metodo','') not in ('efectivo','tarjeta','transferencia','nequi','daviplata','otro') then raise exception 'Medio de pago inválido.'; end if;
 if nullif(p->>'soporte_url','') is not null and (p->>'soporte_url') !~ '^https://' then raise exception 'El soporte debe ser un enlace https.'; end if;
 if exists(select 1 from public.bpos_compras where documento_proveedor=v_doc and numero=v_num) then raise exception 'Ya registraste esta factura de este proveedor.'; end if;
 perform 1 from public.bpos_productos where id in (select (value->>'producto_id')::uuid from jsonb_array_elements(p->'items')) order by id for update;
 for r in select value from jsonb_array_elements(p->'items') loop
  select * into prod from public.bpos_productos where id=(r->>'producto_id')::uuid and activo;
  if not found or prod.es_cancha then raise exception 'Selecciona un producto activo de inventario.'; end if;
  v_q:=(r->>'cantidad')::numeric; v_cost:=(r->>'costo')::bigint; v_pct:=coalesce((r->>'impuesto_pct')::numeric,0);
  if v_q is null or v_q<=0 or v_q>1000000 or v_q<>round(v_q,4) or v_cost is null or v_cost<0 or v_cost>100000000 or v_pct<0 or v_pct>=100 then raise exception 'Cantidad, costo o impuesto inválido.'; end if;
  v_base:=round(v_q*v_cost); v_tax:=round(v_base*v_pct/100);
  v_sub:=v_sub+v_base; v_imp:=v_imp+v_tax;
 end loop;
 v_total:=v_sub+v_imp; v_pagado:=coalesce((p->>'pagado')::bigint,0);
 if v_pagado<0 or v_pagado>v_total then raise exception 'El pago no puede superar el total de la factura.'; end if;
 if v_pagado<v_total and v_vence is null then raise exception 'Indica el vencimiento del saldo pendiente.'; end if;
 insert into public.bpos_compras(id,proveedor,documento_proveedor,numero,fecha,vencimiento,notas,soporte_url,subtotal,impuestos,total,pagado,metodo,creado_por)
 values(v_id,btrim(p->>'proveedor'),v_doc,v_num,v_fecha,v_vence,left(p->>'notas',1000),nullif(p->>'soporte_url',''),v_sub,v_imp,v_total,v_pagado,p->>'metodo',v_uid);
 for r in select value from jsonb_array_elements(p->'items') loop
  select * into prod from public.bpos_productos where id=(r->>'producto_id')::uuid;
  v_q:=(r->>'cantidad')::numeric; v_cost:=(r->>'costo')::bigint; v_pct:=coalesce((r->>'impuesto_pct')::numeric,0);
  v_base:=round(v_q*v_cost); v_tax:=round(v_base*v_pct/100);
  insert into public.bpos_compra_items(compra_id,producto_id,nombre,cantidad,costo,impuesto_pct,base,impuesto,total)
  values(v_id,prod.id,prod.nombre,v_q,v_cost,v_pct,v_base,v_tax,v_base+v_tax);
  update public.bpos_productos set stock=stock+v_q, controla_stock=true,
   costo=round((greatest(stock,0)*costo+v_q*v_cost)/(greatest(stock,0)+v_q)),actualizado_en=now()
  where id=prod.id returning stock into v_stock;
  insert into public.bpos_mov_stock(producto_id,tipo,cantidad,stock_resultante,costo_unit,motivo,creado_por)
  values(prod.id,'entrada',v_q,v_stock,v_cost,'Factura de compra '||v_num||' · '||btrim(p->>'proveedor'),v_uid);
 end loop;
 perform public.bpos__aud(v_uid,'registrar_compra',null,jsonb_build_object('compra_id',v_id,'factura',v_num,'total',v_total));
 return (select to_jsonb(c) from public.bpos_compras c where id=v_id);
end $$;
revoke all on function public.bpos_compras(date,date),public.bpos_registrar_compra(jsonb) from public,anon;
grant execute on function public.bpos_compras(date,date),public.bpos_registrar_compra(jsonb) to authenticated;

create table if not exists public.bpos_turnos_cajero (
 id uuid primary key default gen_random_uuid(),
 usuario_id uuid not null references public.bpos_usuarios(user_id),
 caja_id uuid not null references public.bpos_turnos(id),
 abierto_en timestamptz not null default now(), cerrado_en timestamptz,
 base bigint not null check(base>=0), contado bigint, esperado bigint, diferencia bigint,
 notas text, resumen jsonb
);
create unique index if not exists bpos_un_turno_personal on public.bpos_turnos_cajero(usuario_id) where cerrado_en is null;
alter table public.bpos_pagos add column if not exists turno_cajero_id uuid references public.bpos_turnos_cajero(id);
alter table public.bpos_mov_caja add column if not exists turno_cajero_id uuid references public.bpos_turnos_cajero(id);
alter table public.bpos_turnos_cajero enable row level security;
revoke all on public.bpos_turnos_cajero from anon,authenticated;

create or replace function public.bpos__asignar_cajero()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare t public.bpos_turnos_cajero;
begin
 select * into t from public.bpos_turnos_cajero where usuario_id=new.creado_por and cerrado_en is null for update;
 if found then
  if t.caja_id<>new.turno_id then raise exception 'Cierra tu turno personal anterior y abre uno para esta caja.'; end if;
  new.turno_cajero_id:=t.id;
 end if;
 return new;
end $$;
drop trigger if exists bpos_pago_cajero on public.bpos_pagos;
create trigger bpos_pago_cajero before insert on public.bpos_pagos for each row execute function public.bpos__asignar_cajero();
drop trigger if exists bpos_movimiento_cajero on public.bpos_mov_caja;
create trigger bpos_movimiento_cajero before insert on public.bpos_mov_caja for each row execute function public.bpos__asignar_cajero();

create or replace function public.bpos__resumen_cajero(p_id uuid)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
select coalesce(t.resumen,jsonb_build_object(
 'por_metodo',coalesce((select jsonb_object_agg(metodo,monto) from (select metodo,sum(monto) monto from public.bpos_pagos where turno_cajero_id=t.id and not anulado group by metodo) x),'{}'::jsonb),
 'cobrado',coalesce((select sum(monto) from public.bpos_pagos where turno_cajero_id=t.id and not anulado),0),
 'esperado',t.base+coalesce((select sum(monto) from public.bpos_pagos where turno_cajero_id=t.id and metodo='efectivo' and not anulado),0)
  +coalesce((select sum(case when tipo='entrada' then monto else -monto end) from public.bpos_mov_caja where turno_cajero_id=t.id),0)
)) from public.bpos_turnos_cajero t where id=p_id
$$;

create or replace function public.bpos_mis_turnos()
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_uid uuid:=public.bpos__exigir();
begin
 return coalesce((select jsonb_agg(to_jsonb(t)||jsonb_build_object('cajero',u.nombre,'caja',c.numero,'resumen',public.bpos__resumen_cajero(t.id)) order by t.abierto_en desc)
 from (select * from public.bpos_turnos_cajero where usuario_id=v_uid or public.bpos__rol()='admin' order by abierto_en desc limit 100) t
 join public.bpos_usuarios u on u.user_id=t.usuario_id join public.bpos_turnos c on c.id=t.caja_id),'[]'::jsonb);
end $$;

create or replace function public.bpos_abrir_mi_turno(p_base bigint default 0)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_uid uuid:=public.bpos__exigir(); v_caja uuid:=public.bpos__turno_abierto(); v_id uuid;
begin
 if v_caja is null then raise exception 'Abre la caja general primero.'; end if;
 if p_base is null or p_base<0 then raise exception 'Base de efectivo inválida.'; end if;
 if exists(select 1 from public.bpos_turnos_cajero where usuario_id=v_uid and cerrado_en is null) then raise exception 'Ya tienes un turno abierto.'; end if;
 insert into public.bpos_turnos_cajero(usuario_id,caja_id,base) values(v_uid,v_caja,p_base) returning id into v_id;
 perform public.bpos__aud(v_uid,'abrir_turno_cajero',null,jsonb_build_object('turno',v_id,'base',p_base));
 return public.bpos_mis_turnos();
end $$;

create or replace function public.bpos_cerrar_mi_turno(p_turno uuid,p_contado bigint,p_notas text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_uid uuid:=public.bpos__exigir(); t public.bpos_turnos_cajero; r jsonb;
begin
 select * into t from public.bpos_turnos_cajero where id=p_turno for update;
 if not found or t.usuario_id<>v_uid then raise exception 'Solo puedes cerrar tu propio turno.'; end if;
 if t.cerrado_en is not null then raise exception 'Este turno ya está cerrado.'; end if;
 if p_contado is null or p_contado<0 then raise exception 'Indica el efectivo contado.'; end if;
 r:=public.bpos__resumen_cajero(t.id);
 update public.bpos_turnos_cajero set cerrado_en=now(), contado=p_contado,esperado=(r->>'esperado')::bigint,
 diferencia=p_contado-(r->>'esperado')::bigint, notas=left(p_notas,1000),resumen=r where id=t.id;
 perform public.bpos__aud(v_uid,'cerrar_turno_cajero',null,jsonb_build_object('turno',t.id,'contado',p_contado,'esperado',r->'esperado'));
 return public.bpos_mis_turnos();
end $$;

create table if not exists public.bpos_lotes_pago(id uuid primary key,cuenta_id uuid not null references public.bpos_cuentas(id),creado_por uuid not null references public.bpos_usuarios(user_id));
alter table public.bpos_lotes_pago enable row level security;
revoke all on public.bpos_lotes_pago from anon,authenticated;
create or replace function public.bpos_pagar_mixto(p_cuenta uuid,p_pagos jsonb,p_operacion uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_uid uuid:=public.bpos__exigir(); r jsonb; v_saldo bigint; v_total numeric; anterior uuid;
begin
 if p_operacion is null then raise exception 'Falta identificar el pago.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_operacion::text,0));
 select cuenta_id into anterior from public.bpos_lotes_pago where id=p_operacion;
 if found then
  if anterior<>p_cuenta then raise exception 'Operación de otra cuenta.'; end if;
  return public.bpos__cuenta_json(p_cuenta);
 end if;
 perform public.bpos__cuenta_abierta(p_cuenta);
 if coalesce(jsonb_typeof(p_pagos),'')<>'array' then raise exception 'Agrega los medios de pago.'; end if;
 if jsonb_array_length(p_pagos)<2 or jsonb_array_length(p_pagos)>12 then raise exception 'Agrega entre 2 y 12 pagos.'; end if;
 select saldo into v_saldo from public.bpos__totales(p_cuenta);
 select sum((value->>'monto')::numeric) into v_total from jsonb_array_elements(p_pagos);
 if v_total is null or v_total<>v_saldo then raise exception 'Los pagos deben sumar exactamente el saldo pendiente (%).',v_saldo; end if;
 for r in select value from jsonb_array_elements(p_pagos) loop
  if (r->>'monto')::numeric<>trunc((r->>'monto')::numeric) then raise exception 'Usa pesos enteros.'; end if;
  perform public.bpos_pagar(p_cuenta,r->>'metodo',(r->>'monto')::bigint,nullif(r->>'recibido','')::bigint,r->>'referencia');
 end loop;
 insert into public.bpos_lotes_pago values(p_operacion,p_cuenta,v_uid);
 return public.bpos__cuenta_json(p_cuenta);
end $$;

create table if not exists public.bpos_gastos (
 id uuid primary key, fecha date not null,categoria text not null check(categoria in ('nomina','arriendo','servicios','mantenimiento','honorarios','publicidad','otros')),
 concepto text not null,beneficiario text,referencia text,soporte_url text,monto bigint not null check(monto>0),
 metodo text not null check(metodo in ('efectivo','tarjeta','transferencia','nequi','daviplata','otro')),
 desde_caja boolean not null default false,turno_id uuid references public.bpos_turnos(id),
 creado_por uuid not null references public.bpos_usuarios(user_id),creado_en timestamptz not null default now()
);
alter table public.bpos_gastos enable row level security;
revoke all on public.bpos_gastos from anon,authenticated;
create or replace function public.bpos_gastos(p_desde date,p_hasta date)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_uid uuid:=public.bpos__exigir(true);
begin
 return coalesce((select jsonb_agg(to_jsonb(g)||jsonb_build_object('usuario',u.nombre) order by g.fecha desc,g.creado_en desc)
 from public.bpos_gastos g join public.bpos_usuarios u on u.user_id=g.creado_por where g.fecha between p_desde and p_hasta),'[]'::jsonb);
end $$;
create or replace function public.bpos_registrar_gasto(p jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_uid uuid:=public.bpos__exigir(true); v_id uuid:=(p->>'id')::uuid; v_monto bigint:=(p->>'monto')::bigint;
 v_caja uuid; v_desde boolean:=coalesce((p->>'desde_caja')::boolean,false); existente public.bpos_gastos;
begin
 if v_id is null then raise exception 'Falta identificar el gasto.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(v_id::text,0));
 select * into existente from public.bpos_gastos where id=v_id;
 if found then return to_jsonb(existente); end if;
 if length(btrim(coalesce(p->>'concepto','')))<3 or v_monto is null or v_monto<=0 then raise exception 'Indica el concepto y el valor del gasto.'; end if;
 if nullif(p->>'soporte_url','') is not null and (p->>'soporte_url') !~ '^https://' then raise exception 'El soporte debe ser un enlace https.'; end if;
 if v_desde then
  if p->>'metodo'<>'efectivo' then raise exception 'Una salida de caja debe pagarse en efectivo.'; end if;
  v_caja:=public.bpos__turno_abierto();
  perform public.bpos_mov_caja('salida',v_monto,'Gasto: '||btrim(p->>'concepto'));
 end if;
 insert into public.bpos_gastos(id,fecha,categoria,concepto,beneficiario,referencia,soporte_url,monto,metodo,desde_caja,turno_id,creado_por)
 values(v_id,(p->>'fecha')::date,p->>'categoria',btrim(p->>'concepto'),p->>'beneficiario',p->>'referencia',nullif(p->>'soporte_url',''),v_monto,p->>'metodo',v_desde,v_caja,v_uid);
 perform public.bpos__aud(v_uid,'registrar_gasto',null,jsonb_build_object('gasto',v_id,'monto',v_monto));
 return (select to_jsonb(g) from public.bpos_gastos g where id=v_id);
end $$;

revoke all on function public.bpos__asignar_cajero(),public.bpos__resumen_cajero(uuid) from public,anon,authenticated;
revoke all on function public.bpos_mis_turnos(),public.bpos_abrir_mi_turno(bigint),public.bpos_cerrar_mi_turno(uuid,bigint,text),public.bpos_pagar_mixto(uuid,jsonb,uuid),public.bpos_gastos(date,date),public.bpos_registrar_gasto(jsonb) from public,anon;
grant execute on function public.bpos_mis_turnos(),public.bpos_abrir_mi_turno(bigint),public.bpos_cerrar_mi_turno(uuid,bigint,text),public.bpos_pagar_mixto(uuid,jsonb,uuid),public.bpos_gastos(date,date),public.bpos_registrar_gasto(jsonb) to authenticated;

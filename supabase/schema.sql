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
-- Orden de registro: varios pagos de un pago mixto comparten la misma hora
alter table public.bpos_pagos add column if not exists orden bigserial;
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
-- La factura electrónica va apagada en cada cuenta: se prende si el cliente la pide,
-- y siempre que la cuenta se pague con datáfono (tarjeta).
alter table public.bpos_cuentas add column if not exists fe_solicitada boolean not null default false;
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

-- v6: turnos de cajero. Hay una sola caja abierta (bpos_turnos); dentro de ella cada cajero abre su turno
-- al llegar y lo cierra al irse, con lo que cobró y el conteo del efectivo que entrega.
create sequence if not exists public.bpos_turno_cajero_seq;
create table if not exists public.bpos_turnos_cajero (
  id uuid primary key default gen_random_uuid(),
  numero bigint not null unique default nextval('public.bpos_turno_cajero_seq'),
  caja_id uuid not null references public.bpos_turnos(id),
  usuario_id uuid not null references public.bpos_usuarios(user_id),
  abierto_en timestamptz not null default now(),
  efectivo_inicial bigint,
  contado_inicial bigint,
  cerrado_en timestamptz,
  cerrado_por uuid references public.bpos_usuarios(user_id),
  efectivo_esperado bigint,
  efectivo_contado bigint,
  diferencia bigint,
  conteo jsonb,
  notas text,
  resumen jsonb
);
-- Un turno abierto por cajero.
create unique index if not exists bpos_un_turno_cajero_abierto on public.bpos_turnos_cajero (usuario_id) where cerrado_en is null;
create index if not exists bpos_turnos_cajero_caja on public.bpos_turnos_cajero (caja_id, abierto_en);

-- v6: gastos del negocio (nómina, arriendo, servicios…). Si se pagan con el efectivo de la caja,
-- salen como salida de caja y cuadran en el arqueo.
create table if not exists public.bpos_gastos (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  categoria text not null check (categoria in ('nomina', 'arriendo', 'servicios', 'proveedores', 'mantenimiento',
                                               'impuestos', 'publicidad', 'otros')),
  descripcion text not null,
  beneficiario text,
  valor bigint not null check (valor > 0),
  medio text not null check (medio in ('caja', 'transferencia', 'efectivo', 'tarjeta', 'otro')),
  referencia text,
  mov_caja_id uuid references public.bpos_mov_caja(id),
  creado_por uuid references public.bpos_usuarios(user_id),
  creado_en timestamptz not null default now(),
  anulado boolean not null default false,
  anulado_por uuid references public.bpos_usuarios(user_id),
  anulado_en timestamptz,
  anulado_motivo text
);
create index if not exists bpos_gastos_fecha on public.bpos_gastos (fecha desc);
-- Nómina: empleado, periodo, devengado y deducciones (el valor del gasto es lo que se pagó)
alter table public.bpos_gastos add column if not exists detalle jsonb;

-- Facturas de compra a proveedores. Los productos del inventario suben de existencias y de costo.
create sequence if not exists public.bpos_compra_seq;
create table if not exists public.bpos_compras (
  id uuid primary key default gen_random_uuid(),
  numero bigint not null unique default nextval('public.bpos_compra_seq'),
  fecha date not null,
  proveedor text not null,
  proveedor_nit text,
  factura text,
  subtotal bigint not null default 0 check (subtotal >= 0),
  descuento bigint not null default 0 check (descuento >= 0),
  impuestos bigint not null default 0 check (impuestos >= 0),
  total bigint not null check (total > 0),
  medio text not null check (medio in ('caja', 'transferencia', 'efectivo', 'tarjeta', 'credito', 'otro')),
  pagada boolean not null default true,
  vence date,
  pagada_en date,
  pago_medio text check (pago_medio in ('caja', 'transferencia', 'efectivo', 'tarjeta', 'otro')),
  referencia text,
  notas text,
  mov_caja_id uuid references public.bpos_mov_caja(id),
  creado_por uuid references public.bpos_usuarios(user_id),
  creado_en timestamptz not null default now(),
  anulado boolean not null default false,
  anulado_por uuid references public.bpos_usuarios(user_id),
  anulado_en timestamptz,
  anulado_motivo text
);
create index if not exists bpos_compras_fecha on public.bpos_compras (fecha desc);
create table if not exists public.bpos_compras_items (
  id uuid primary key default gen_random_uuid(),
  compra_id uuid not null references public.bpos_compras(id) on delete cascade,
  producto_id uuid references public.bpos_productos(id),
  descripcion text not null,
  cantidad numeric(14,4) not null check (cantidad > 0),
  empaque numeric(14,4) not null default 1 check (empaque > 0),
  costo_unit bigint not null check (costo_unit >= 0),
  total bigint not null check (total >= 0),
  orden int not null default 0
);
create index if not exists bpos_compras_items_compra on public.bpos_compras_items (compra_id);
alter table public.bpos_mov_stock add column if not exists compra_id uuid references public.bpos_compras(id);

-- Ventas hechas sin internet: cada equipo las guarda y las sube al volver la conexión.
-- Una fila por venta subida (el id lo pone el equipo), para no subir dos veces la misma.
create table if not exists public.bpos_sin_conexion (
  id uuid primary key,
  cuenta_id uuid not null references public.bpos_cuentas(id),
  numero_local text,
  hecha_en timestamptz,
  hecha_por text,
  datos jsonb not null,
  subida_por uuid references public.bpos_usuarios(user_id),
  subida_en timestamptz not null default now()
);

-- v8: histórico de Siigo POS. Una fila por documento del Excel «Ventas e ingresos» de Siigo POS
-- (Reportes → Ventas e ingresos → Descargar Excel). Siigo no exporta los productos de cada factura:
-- solo el total, los medios de pago, el turno, el vendedor y el cliente.
create table if not exists public.bpos_siigo_ventas (
  comprobante text primary key,
  prefijo text not null,
  numero bigint not null,
  turno int,
  fecha timestamptz not null,
  tipo text not null default 'Factura de venta',
  estado text not null default 'Aprobado',
  cliente_doc text,
  cliente_nombre text,
  vendedor text,
  caja text,
  efectivo numeric(14,2) not null default 0,
  tarjetas numeric(14,2) not null default 0,
  pagos_linea numeric(14,2) not null default 0,
  otros numeric(14,2) not null default 0,
  credito numeric(14,2) not null default 0,
  devoluciones numeric(14,2) not null default 0,
  total numeric(14,2) not null default 0,
  importado_por uuid references public.bpos_usuarios(user_id),
  importado_en timestamptz not null default now()
);
create index if not exists bpos_siigo_ventas_fecha on public.bpos_siigo_ventas (fecha);
create index if not exists bpos_siigo_ventas_turno on public.bpos_siigo_ventas (turno, fecha);
-- Los clientes de las facturas de Siigo entran a la base de clientes con origen «siigo».
alter table public.bpos_clientes drop constraint if exists bpos_clientes_origen_check;
alter table public.bpos_clientes add constraint bpos_clientes_origen_check
  check (origen in ('pos', 'padel_manager', 'reserva', 'siigo'));
-- v9: contabilidad de Siigo Nube por factura (del libro auxiliar): base de productos y de servicios,
-- impoconsumo, IVA, propina y descuentos. Con esto el histórico tiene los impuestos reales.
create table if not exists public.bpos_siigo_contable (
  comprobante text primary key,
  fecha date not null,
  base_productos numeric(14,2) not null default 0,
  base_servicios numeric(14,2) not null default 0,
  inc numeric(14,2) not null default 0,
  iva numeric(14,2) not null default 0,
  propina numeric(14,2) not null default 0,
  descuentos numeric(14,2) not null default 0,
  importado_en timestamptz not null default now()
);
-- v9: compras, gastos y nómina traídos de Siigo Nube. Llevan el documento de Siigo (FC-1-505, CC-3-12…)
-- para que importar otra vez no duplique. No mueven el inventario ni la caja.
alter table public.bpos_gastos add column if not exists siigo_ref text;
alter table public.bpos_compras add column if not exists siigo_ref text;
create unique index if not exists bpos_gastos_siigo_ref on public.bpos_gastos (siigo_ref) where siigo_ref is not null;
create unique index if not exists bpos_compras_siigo_ref on public.bpos_compras (siigo_ref) where siigo_ref is not null;
-- v9.1: inversiones (la cancha, muebles, equipos): se registran como compra pero no restan en el Resultado.
-- editada_en: la compra se corrigió en la app; importar de Siigo otra vez ya no le cambia fecha, proveedor ni inversión.
alter table public.bpos_compras add column if not exists inversion boolean not null default false;
alter table public.bpos_compras add column if not exists editada_en timestamptz;
update public.bpos_compras set pagada_en = fecha where siigo_ref is not null and pagada and pagada_en is null;
-- v10: facturas recibidas en la DIAN (listado de «Documentos recibidos»). Cada documento (CUFE) se guarda una sola vez:
-- registrado como gasto o compra nueva, vinculado a lo que ya estaba (de Siigo o hecho a mano) o marcado para no registrar.
alter table public.bpos_gastos add column if not exists nit text;
create table if not exists public.bpos_dian_documentos (
  cufe text primary key,
  tipo text not null,
  numero text,
  fecha date not null,
  nit text,
  nombre text,
  iva bigint not null default 0,
  total bigint not null default 0,
  estado text not null check (estado in ('registrada', 'vinculada', 'ignorada')),
  vinculos uuid[] not null default '{}',
  creado_por uuid references public.bpos_usuarios(user_id),
  creado_en timestamptz not null default now()
);
create index if not exists bpos_dian_documentos_vinculos on public.bpos_dian_documentos using gin (vinculos);
-- Facturas que llegan al correo de facturación (socialpadelclubsas@gmail.com): un script de Google las manda a la
-- función de Netlify «facturas-correo», que lee el XML y las deja aquí hasta que el administrador las revisa.
create table if not exists public.bpos_dian_recibidos (
  cufe text primary key,
  tipo text not null,
  numero text,
  prefijo text,
  folio text,
  fecha date not null,
  nit text,
  nombre text,
  comercial text,
  iva bigint not null default 0,
  total bigint not null default 0,
  lineas jsonb not null default '[]'::jsonb,
  mensaje text,
  asunto text,
  recibido_en timestamptz not null default now()
);
-- La clave del script del correo (solo su huella SHA-256). La genera el propio script dentro de la cuenta de Google
-- y nadie la ve: el script pide la conexión con un código de 6 letras y el administrador la aprueba en la app.
create table if not exists public.bpos_dian_correo (
  id int primary key default 1 check (id = 1),
  clave_hash bytea not null,
  creado_por uuid references public.bpos_usuarios(user_id),
  creado_en timestamptz not null default now(),
  ultimo_envio timestamptz,
  envios int not null default 0
);
alter table public.bpos_dian_correo add column if not exists cuenta text;
-- Solicitudes de conexión del script (duran 30 minutos).
create table if not exists public.bpos_dian_correo_solicitudes (
  codigo text primary key,
  clave_hash bytea not null unique,
  cuenta text,
  creado_en timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Seguridad: RLS activo y sin políticas. Nadie lee ni escribe las tablas
-- directamente con la clave pública; todo pasa por las funciones bpos_*.
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['bpos_usuarios','bpos_config','bpos_categorias','bpos_productos','bpos_mesas',
                           'bpos_turnos','bpos_cuentas','bpos_items','bpos_pagos','bpos_mov_caja',
                           'bpos_mov_stock','bpos_auditoria','bpos_cancelaciones','bpos_clientes',
                           'bpos_turnos_cajero','bpos_gastos','bpos_compras','bpos_compras_items','bpos_sin_conexion',
                           'bpos_siigo_ventas','bpos_siigo_contable','bpos_dian_documentos',
                           'bpos_dian_recibidos','bpos_dian_correo','bpos_dian_correo_solicitudes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
  revoke all on sequence public.bpos_turno_seq, public.bpos_comprobante_seq, public.bpos_compra_seq from anon, authenticated;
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

-- Pesos con punto de miles para los mensajes: $80.000
create or replace function public.bpos__pesos(p bigint)
returns text language sql immutable set search_path = public, pg_temp as $$
  select '$' || replace(to_char(coalesce(p, 0), 'FM999,999,999,990'), ',', '.')
$$;

-- El negocio solo cobra impoconsumo (INC), no IVA (Ajustes → Impuestos). Viene encendido.
create or replace function public.bpos__solo_inc()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select (valor->>'solo_inc')::boolean from public.bpos_config where clave = 'impuestos'), true)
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
    'fe_solicitada', c.fe_solicitada,
    'fe_datafono', exists (select 1 from public.bpos_pagos x where x.cuenta_id = c.id and not x.anulado and x.metodo = 'tarjeta'),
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
                order by x.creado_en, x.orden)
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

-- Efectivo que debería haber en la caja ahora: base + ventas en efectivo + entradas - salidas.
create or replace function public.bpos__efectivo_caja(p_caja uuid)
returns bigint language sql stable security definer set search_path = public, pg_temp as $$
  select t.base
       + coalesce((select sum(monto) from public.bpos_pagos where turno_id = p_caja and not anulado and metodo = 'efectivo'), 0)
       + coalesce((select sum(monto) from public.bpos_mov_caja where turno_id = p_caja and tipo = 'entrada'), 0)
       - coalesce((select sum(monto) from public.bpos_mov_caja where turno_id = p_caja and tipo = 'salida'), 0)
    from public.bpos_turnos t where t.id = p_caja
$$;

-- Resumen del turno de un cajero: lo que cobró él, las cuentas que cerró, sus movimientos y cancelaciones,
-- y el efectivo de la caja al recibir y al entregar.
create or replace function public.bpos__turno_cajero_resumen(p_id uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  with w as (select tc.*, coalesce(tc.cerrado_en, now()) as hasta from public.bpos_turnos_cajero tc where tc.id = p_id),
  pg as (select p.metodo, sum(p.monto)::bigint as monto, count(*) as n
           from public.bpos_pagos p, w
          where p.turno_id = w.caja_id and p.creado_por = w.usuario_id and not p.anulado
            and p.creado_en >= w.abierto_en and p.creado_en <= w.hasta
          group by p.metodo),
  cc as (select count(*) as n, coalesce(sum(c.propina), 0)::bigint as propinas
           from public.bpos_cuentas c, w
          where c.estado = 'pagada' and c.turno_id = w.caja_id and c.cerrada_por = w.usuario_id
            and c.cerrada_en >= w.abierto_en and c.cerrada_en <= w.hasta),
  mc as (select m.tipo, sum(m.monto)::bigint as monto
           from public.bpos_mov_caja m, w
          where m.turno_id = w.caja_id and m.creado_por = w.usuario_id and m.creado_en >= w.abierto_en and m.creado_en <= w.hasta
          group by m.tipo),
  cx as (select count(*) as n, coalesce(sum(x.valor), 0)::bigint as valor
           from public.bpos_cancelaciones x, w
          where x.usuario_id = w.usuario_id and x.tipo = 'precuenta' and x.creado_en >= w.abierto_en and x.creado_en <= w.hasta)
  select jsonb_build_object(
    'id', w.id, 'numero', w.numero, 'caja_id', w.caja_id, 'caja', (select numero from public.bpos_turnos where id = w.caja_id),
    'usuario_id', w.usuario_id, 'cajero', (select nombre from public.bpos_usuarios where user_id = w.usuario_id),
    'abierto_en', w.abierto_en, 'cerrado_en', w.cerrado_en,
    'cerrado_por', (select nombre from public.bpos_usuarios where user_id = w.cerrado_por),
    'pagos', coalesce((select jsonb_object_agg(metodo, monto) from pg), '{}'::jsonb),
    'pagos_n', coalesce((select jsonb_object_agg(metodo, n) from pg), '{}'::jsonb),
    'total_cobrado', coalesce((select sum(monto) from pg), 0),
    'efectivo_cobrado', coalesce((select monto from pg where metodo = 'efectivo'), 0),
    'cuentas_cerradas', cc.n, 'propinas', cc.propinas,
    'entradas', coalesce((select monto from mc where tipo = 'entrada'), 0),
    'salidas', coalesce((select monto from mc where tipo = 'salida'), 0),
    'precuentas_canceladas', cx.n, 'cancelado', cx.valor,
    'efectivo_inicial', w.efectivo_inicial, 'contado_inicial', w.contado_inicial,
    'efectivo_esperado', coalesce(w.efectivo_esperado, public.bpos__efectivo_caja(w.caja_id)),
    'efectivo_contado', w.efectivo_contado, 'diferencia', w.diferencia, 'conteo', w.conteo, 'notas', w.notas)
  from w, cc, cx
$$;

-- Abre el turno del cajero en la caja abierta (si ya lo tiene abierto en esa caja, lo devuelve).
create or replace function public.bpos__abrir_turno_cajero(p_uid uuid, p_caja uuid, p_contado bigint default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_caja uuid;
begin
  select id, caja_id into v_id, v_caja from public.bpos_turnos_cajero where usuario_id = p_uid and cerrado_en is null;
  if v_id is not null and v_caja = p_caja then return v_id; end if;
  if v_id is not null then
    -- Quedó abierto de una caja anterior: se cierra sin conteo.
    update public.bpos_turnos_cajero set cerrado_en = now(), cerrado_por = p_uid, notas = 'Cerrado al empezar otro turno'
     where id = v_id;
    update public.bpos_turnos_cajero set resumen = public.bpos__turno_cajero_resumen(v_id) where id = v_id;
  end if;
  insert into public.bpos_turnos_cajero (caja_id, usuario_id, efectivo_inicial, contado_inicial)
  values (p_caja, p_uid, public.bpos__efectivo_caja(p_caja), p_contado)
  returning id into v_id;
  perform public.bpos__aud(p_uid, 'abrir_turno_cajero', null, jsonb_build_object('turno', v_id, 'contado', p_contado));
  return v_id;
end $$;

create or replace function public.bpos__cerrar_turno_cajero(p_id uuid, p_por uuid, p_contado bigint, p_conteo jsonb, p_notas text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  tc public.bpos_turnos_cajero;
  v_esp bigint;
  v_res jsonb;
begin
  select * into tc from public.bpos_turnos_cajero where id = p_id for update;
  if not found or tc.cerrado_en is not null then raise exception 'Ese turno ya está cerrado.'; end if;
  v_esp := public.bpos__efectivo_caja(tc.caja_id);
  update public.bpos_turnos_cajero
     set cerrado_en = now(), cerrado_por = p_por, efectivo_esperado = v_esp, efectivo_contado = p_contado,
         diferencia = case when p_contado is not null then p_contado - v_esp end,
         conteo = p_conteo, notas = nullif(btrim(coalesce(p_notas, '')), '')
   where id = p_id;
  v_res := public.bpos__turno_cajero_resumen(p_id);
  update public.bpos_turnos_cajero set resumen = v_res where id = p_id;
  perform public.bpos__aud(p_por, 'cerrar_turno_cajero', null,
    jsonb_build_object('turno', p_id, 'esperado', v_esp, 'contado', p_contado));
  return v_res;
end $$;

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
    -- Turnos de los cajeros en esta caja.
    'turnos', coalesce((select jsonb_agg(coalesce(tc.resumen, public.bpos__turno_cajero_resumen(tc.id)) order by tc.abierto_en)
                          from public.bpos_turnos_cajero tc where tc.caja_id = p_turno), '[]'::jsonb),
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
    'mi_turno', (select jsonb_build_object('id', tc.id, 'numero', tc.numero, 'abierto_en', tc.abierto_en)
                   from public.bpos_turnos_cajero tc where tc.usuario_id = v_uid and tc.cerrado_en is null),
    'turnos_abiertos', coalesce((select jsonb_agg(jsonb_build_object('id', tc.id, 'numero', tc.numero, 'usuario_id', tc.usuario_id,
                                                                     'cajero', u.nombre, 'abierto_en', tc.abierto_en) order by tc.abierto_en)
                                   from public.bpos_turnos_cajero tc join public.bpos_usuarios u on u.user_id = tc.usuario_id
                                  where tc.cerrado_en is null), '[]'::jsonb),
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
  perform public.bpos__abrir_turno_cajero(v_uid, v_turno);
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
drop function if exists public.bpos_cerrar_cuenta(uuid, text, text, text, text, uuid);
-- p_cliente: cliente de la base a quien se factura (su nombre, documento y correo completan lo que no venga).
create or replace function public.bpos_cerrar_cuenta(
  p_cuenta uuid, p_cliente_nombre text default null, p_cliente_doc text default null, p_ref_factura text default null,
  p_cliente_email text default null, p_cliente uuid default null, p_fe boolean default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_turno uuid := public.bpos__turno_abierto();
  c public.bpos_cuentas;
  t record;
  r record;
  v_stock numeric;
  k public.bpos_clientes;
  v_fe boolean;
begin
  if v_turno is null then raise exception 'Abre la caja antes de cerrar cuentas.'; end if;
  c := public.bpos__cuenta_abierta(p_cuenta);
  perform public.bpos__abrir_turno_cajero(v_uid, v_turno);
  select * into k from public.bpos_clientes where id = coalesce(p_cliente, c.cliente_id);
  if not exists (select 1 from public.bpos_items where cuenta_id = c.id and not anulado) then
    raise exception 'La cuenta no tiene productos. Si no se usó, anúlala.';
  end if;
  select * into t from public.bpos__totales(c.id);
  if t.saldo > 0 then raise exception 'Falta cobrar % en esta cuenta.', t.saldo; end if;
  if t.saldo < 0 then raise exception 'Lo pagado supera el total. Revisa los pagos.'; end if;
  -- Factura electrónica: apagada por defecto; se emite si el cliente la pidió o si se pagó con datáfono.
  v_fe := public.bpos__fe_activa() and t.subtotal - t.descuento > 0
          and (coalesce(p_fe, c.fe_solicitada)
               or exists (select 1 from public.bpos_pagos where cuenta_id = c.id and not anulado and metodo = 'tarjeta'));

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
         fe_solicitada = coalesce(p_fe, c.fe_solicitada),
         fe_estado = case when v_fe then 'pendiente' else 'no_aplica' end
   where id = c.id;
  return public.bpos__cuenta_json(c.id);
end $$;

-- El cliente pide factura electrónica (o ya no la quiere) mientras la cuenta está abierta.
create or replace function public.bpos_cuenta_fe(p_cuenta uuid, p_fe boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  c public.bpos_cuentas;
begin
  c := public.bpos__cuenta_abierta(p_cuenta);
  update public.bpos_cuentas set fe_solicitada = coalesce(p_fe, false) where id = c.id;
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
             limit 5000) x), '[]'::jsonb);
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
  -- Quien abre la caja empieza su turno (contó la base).
  perform public.bpos__abrir_turno_cajero(v_uid, v_id, p_base);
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
  perform public.bpos__abrir_turno_cajero(v_uid, v_turno);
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
  v_tc record;
begin
  if v_turno is null then raise exception 'No hay una caja abierta.'; end if;
  if p_contado is null or p_contado < 0 then raise exception 'Escribe el efectivo contado.'; end if;
  if p_base_siguiente is not null and (p_base_siguiente < 0 or p_base_siguiente > p_contado) then
    raise exception 'La base de la siguiente caja debe estar entre 0 y el efectivo contado.';
  end if;
  if p_conteo is not null and jsonb_typeof(p_conteo) <> 'object' then raise exception 'Conteo inválido.'; end if;
  perform 1 from public.bpos_turnos where id = v_turno for update;
  -- Los turnos abiertos se cierran con la caja: el de quien cierra lleva su conteo; los demás, sin conteo.
  for v_tc in select id, usuario_id from public.bpos_turnos_cajero where caja_id = v_turno and cerrado_en is null loop
    if v_tc.usuario_id = v_uid then
      perform public.bpos__cerrar_turno_cajero(v_tc.id, v_uid, p_contado, p_conteo, p_notas);
    else
      perform public.bpos__cerrar_turno_cajero(v_tc.id, v_uid, null, null, 'Cerrado con la caja');
    end if;
  end loop;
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
    perform public.bpos__abrir_turno_cajero(v_uid, v_sig, p_base_siguiente);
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
  if v_imp = 'IVA' and public.bpos__solo_inc() then
    raise exception 'El negocio solo cobra impoconsumo: usa INC 8 %% o sin impuesto (se cambia en Ajustes → Impuestos).';
  end if;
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
    -- Solo impoconsumo: lo que venga con IVA (por ejemplo, desde Siigo) entra como INC 8 %.
    if v_imp = 'IVA' and public.bpos__solo_inc() then v_imp := 'INC'; v_pct := 8; end if;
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
  if p_clave not in ('negocio', 'canchas', 'propina_pct', 'descuento_max_cajero_pct', 'papel', 'jornada_corte', 'facturacion', 'impuestos') then
    raise exception 'Ajuste no válido.';
  end if;
  if p_clave = 'jornada_corte' and coalesce(p_valor #>> '{}', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'La hora de corte debe ser HH:MM, por ejemplo 06:00.';
  end if;
  if p_clave = 'facturacion' then
    if jsonb_typeof(p_valor) <> 'object' then raise exception 'Configuración de facturación inválida.'; end if;
    if coalesce((p_valor->>'activa')::boolean, false)
       and (coalesce(p_valor->>'documento_id', '') = '' or coalesce(p_valor->>'vendedor_id', '') = ''
            or coalesce(p_valor #>> '{pagos,efectivo}', '') = '' or coalesce(p_valor #>> '{pagos,tarjeta}', '') = '') then
      -- El pago con datáfono siempre sale con factura electrónica: su medio de pago en el proveedor es obligatorio.
      raise exception 'Para encender la facturación electrónica elige el tipo de documento, el vendedor y los medios de pago Efectivo y Datáfono.';
    end if;
  end if;
  if p_clave = 'impuestos' and jsonb_typeof(p_valor) <> 'object' then raise exception 'Configuración de impuestos inválida.'; end if;
  insert into public.bpos_config (clave, valor, actualizado_en) values (p_clave, p_valor, now())
  on conflict (clave) do update set valor = excluded.valor, actualizado_en = now();
  -- Al prender «solo impoconsumo», lo que tenga IVA pasa a INC 8 % (productos y cuentas abiertas).
  if p_clave = 'impuestos' and coalesce((p_valor->>'solo_inc')::boolean, true) then
    update public.bpos_productos set impuesto = 'INC', impuesto_pct = 8, actualizado_en = now() where impuesto = 'IVA';
    update public.bpos_items i set impuesto = 'INC', impuesto_pct = 8
      from public.bpos_cuentas c where c.id = i.cuenta_id and c.estado = 'abierta' and i.impuesto = 'IVA';
    update public.bpos_config set valor = valor || '{"migrado_inc":true}' where clave = 'impuestos';
    p_valor := p_valor || '{"migrado_inc":true}';
  end if;
  perform public.bpos__aud(v_uid, 'guardar_config', null, jsonb_build_object('clave', p_clave, 'valor', case when p_clave = 'impuestos' then p_valor end));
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
-- Pagos mixtos: varios medios de pago en un solo paso (todo o nada).
-- p_pagos: [{"metodo":"efectivo","monto":50000,"recibido":100000}, {"metodo":"nequi","monto":30000,"referencia":"1234"}]
-- ---------------------------------------------------------------------
create or replace function public.bpos_pagar_mixto(p_cuenta uuid, p_pagos jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_total bigint := 0;
  v_saldo bigint;
  v_efectivo int := 0;
  v_monto bigint;
  x jsonb;
begin
  perform public.bpos__cuenta_abierta(p_cuenta);
  if p_pagos is null or jsonb_typeof(p_pagos) <> 'array' or jsonb_array_length(p_pagos) = 0 then
    raise exception 'Agrega al menos un pago.';
  end if;
  if jsonb_array_length(p_pagos) > 8 then raise exception 'Máximo 8 pagos a la vez.'; end if;
  for x in select value from jsonb_array_elements(p_pagos) loop
    begin
      v_monto := (x->>'monto')::bigint;
    exception when others then v_monto := null;
    end;
    if v_monto is null or v_monto <= 0 then raise exception 'Cada pago debe tener un valor.'; end if;
    v_total := v_total + v_monto;
    if x->>'metodo' = 'efectivo' then v_efectivo := v_efectivo + 1; end if;
  end loop;
  if v_efectivo > 1 then raise exception 'Junta todo el efectivo en un solo pago.'; end if;
  select saldo into v_saldo from public.bpos__totales(p_cuenta);
  if v_total > v_saldo then
    raise exception 'Los pagos suman % y el saldo es %.', public.bpos__pesos(v_total), public.bpos__pesos(v_saldo);
  end if;
  for x in select value from jsonb_array_elements(p_pagos) loop
    perform public.bpos_pagar(p_cuenta, x->>'metodo', (x->>'monto')::bigint,
                              nullif(x->>'recibido', '')::bigint, nullif(x->>'referencia', ''));
  end loop;
  return public.bpos__cuenta_json(p_cuenta);
end $$;

-- ---------------------------------------------------------------------
-- Turnos de cajero
-- ---------------------------------------------------------------------
-- p_contado: efectivo que contó al recibir la caja (opcional).
create or replace function public.bpos_abrir_mi_turno(p_contado bigint default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_caja uuid := public.bpos__turno_abierto();
  v_id uuid;
begin
  if v_caja is null then raise exception 'Abre la caja primero.'; end if;
  if exists (select 1 from public.bpos_turnos_cajero where usuario_id = v_uid and caja_id = v_caja and cerrado_en is null) then
    raise exception 'Ya tienes un turno abierto.';
  end if;
  if p_contado is not null and p_contado < 0 then raise exception 'El efectivo contado no puede ser negativo.'; end if;
  v_id := public.bpos__abrir_turno_cajero(v_uid, v_caja, p_contado);
  -- En otra instrucción, para que el resumen ya vea el turno nuevo.
  return public.bpos__turno_cajero_resumen(v_id);
end $$;

-- Cierra el turno propio con el conteo del efectivo que entrega.
create or replace function public.bpos_cerrar_mi_turno(p_contado bigint default null, p_conteo jsonb default null, p_notas text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_id uuid;
begin
  select id into v_id from public.bpos_turnos_cajero where usuario_id = v_uid and cerrado_en is null;
  if v_id is null then raise exception 'No tienes un turno abierto.'; end if;
  if p_contado is null or p_contado < 0 then raise exception 'Escribe el efectivo que hay en la caja.'; end if;
  if p_conteo is not null and jsonb_typeof(p_conteo) <> 'object' then raise exception 'Conteo inválido.'; end if;
  return public.bpos__cerrar_turno_cajero(v_id, v_uid, p_contado, p_conteo, p_notas);
end $$;

-- El administrador cierra el turno de otro cajero (por ejemplo, si se le olvidó), sin conteo.
create or replace function public.bpos_cerrar_turno_cajero(p_turno uuid, p_notas text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.bpos__exigir(true);
begin
  return public.bpos__cerrar_turno_cajero(p_turno, v_uid, null, null, coalesce(nullif(btrim(coalesce(p_notas, '')), ''), 'Cerrado por el administrador'));
end $$;

-- Turnos de una caja (por defecto la abierta).
drop function if exists public.bpos_turnos_cajero(uuid);
-- Turnos de una caja (por defecto la abierta) o, para el administrador, de un rango de fechas.
create or replace function public.bpos_turnos_cajero(p_caja uuid default null, p_desde date default null, p_hasta date default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_caja uuid := coalesce(p_caja, public.bpos__turno_abierto());
begin
  if p_desde is not null or p_hasta is not null then
    perform public.bpos__exigir(true);
    if p_desde is null or p_hasta is null or p_hasta < p_desde then raise exception 'Revisa el rango de fechas.'; end if;
    if p_hasta - p_desde > 400 then raise exception 'El rango máximo es de 400 días.'; end if;
    return coalesce((select jsonb_agg(coalesce(tc.resumen, public.bpos__turno_cajero_resumen(tc.id)) order by tc.abierto_en)
                       from public.bpos_turnos_cajero tc
                      where public.bpos__jornada(tc.abierto_en) between p_desde and p_hasta), '[]'::jsonb);
  end if;
  return coalesce((select jsonb_agg(coalesce(tc.resumen, public.bpos__turno_cajero_resumen(tc.id)) order by tc.abierto_en)
                     from public.bpos_turnos_cajero tc where tc.caja_id = v_caja), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- Gastos (administrador)
-- ---------------------------------------------------------------------
create or replace function public.bpos__categoria_gasto(p text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select case p when 'nomina' then 'Nómina' when 'arriendo' then 'Arriendo' when 'servicios' then 'Servicios públicos'
                when 'proveedores' then 'Proveedores y compras' when 'mantenimiento' then 'Mantenimiento'
                when 'impuestos' then 'Impuestos' when 'publicidad' then 'Publicidad' else 'Otros gastos' end
$$;

create or replace function public.bpos__gasto_json(p_id uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select (to_jsonb(g) - 'mov_caja_id') || jsonb_build_object(
           'categoria_nombre', public.bpos__categoria_gasto(g.categoria),
           'por', (select nombre from public.bpos_usuarios where user_id = g.creado_por),
           'anulado_por_nombre', (select nombre from public.bpos_usuarios where user_id = g.anulado_por),
           'caja', t.numero, 'caja_abierta', t.id is not null and t.cerrado_en is null)
    from public.bpos_gastos g
    left join public.bpos_mov_caja m on m.id = g.mov_caja_id
    left join public.bpos_turnos t on t.id = m.turno_id
   where g.id = p_id
$$;

-- Crea o edita un gasto. medio 'caja' = se pagó con el efectivo de la caja abierta: sale como salida de caja.
create or replace function public.bpos_guardar_gasto(p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_id uuid;
  v_fecha date;
  v_cat text := p->>'categoria';
  v_desc text := left(regexp_replace(btrim(coalesce(p->>'descripcion', '')), '\s+', ' ', 'g'), 200);
  v_benef text := nullif(left(btrim(coalesce(p->>'beneficiario', '')), 120), '');
  v_valor bigint;
  v_medio text := coalesce(nullif(p->>'medio', ''), 'transferencia');
  v_ref text := nullif(left(btrim(coalesce(p->>'referencia', '')), 80), '');
  v_caja uuid;
  v_mov uuid;
  v_det jsonb;
  g public.bpos_gastos;
begin
  begin
    v_id := nullif(p->>'id', '')::uuid;
  exception when others then raise exception 'Gasto no encontrado.';
  end;
  begin
    v_fecha := coalesce(nullif(p->>'fecha', '')::date, v_hoy);
  exception when others then raise exception 'Revisa la fecha.';
  end;
  if v_fecha < date '2020-01-01' or v_fecha > v_hoy + 60 then raise exception 'Revisa la fecha.'; end if;
  if v_cat is null or v_cat not in ('nomina', 'arriendo', 'servicios', 'proveedores', 'mantenimiento', 'impuestos', 'publicidad', 'otros') then
    raise exception 'Elige la categoría del gasto.';
  end if;
  if v_desc = '' then raise exception 'Escribe qué se pagó.'; end if;
  begin
    v_valor := (p->>'valor')::bigint;
  exception when others then v_valor := null;
  end;
  if v_valor is null or v_valor <= 0 then raise exception 'Escribe el valor del gasto.'; end if;
  if v_medio not in ('caja', 'transferencia', 'efectivo', 'tarjeta', 'otro') then raise exception 'Medio de pago no válido.'; end if;
  -- Nómina: a quién, qué periodo, devengado y deducciones. El valor del gasto es lo que se le pagó.
  if v_cat = 'nomina' and jsonb_typeof(p->'detalle') = 'object' then
    begin
      v_det := jsonb_strip_nulls(jsonb_build_object(
        'tipo', case when p->'detalle'->>'tipo' in ('pago', 'seguridad_social', 'prestaciones', 'liquidacion')
                     then p->'detalle'->>'tipo' else 'pago' end,
        'empleado', nullif(left(btrim(coalesce(p->'detalle'->>'empleado', '')), 120), ''),
        'cargo', nullif(left(btrim(coalesce(p->'detalle'->>'cargo', '')), 80), ''),
        'documento', nullif(left(regexp_replace(coalesce(p->'detalle'->>'documento', ''), '[^0-9A-Za-z-]', '', 'g'), 20), ''),
        'periodo', nullif(left(btrim(coalesce(p->'detalle'->>'periodo', '')), 80), ''),
        'dias', nullif(p->'detalle'->>'dias', '')::numeric,
        'devengado', nullif(p->'detalle'->>'devengado', '')::bigint,
        'deducciones', nullif(p->'detalle'->>'deducciones', '')::bigint));
    exception when others then raise exception 'Revisa los valores de la nómina.';
    end;
    if coalesce((v_det->>'devengado')::bigint, 0) < 0 or coalesce((v_det->>'deducciones')::bigint, 0) < 0 then
      raise exception 'Revisa los valores de la nómina.';
    end if;
    v_benef := coalesce(v_benef, v_det->>'empleado');
  end if;

  if v_id is null then
    if v_medio = 'caja' then
      v_caja := public.bpos__turno_abierto();
      if v_caja is null then raise exception 'Para pagarlo con el efectivo de la caja, la caja debe estar abierta.'; end if;
      if v_valor > public.bpos__efectivo_caja(v_caja) then
        raise exception 'En la caja debería haber %: no alcanza para este gasto.', public.bpos__pesos(public.bpos__efectivo_caja(v_caja));
      end if;
      insert into public.bpos_mov_caja (turno_id, tipo, monto, motivo, creado_por)
      values (v_caja, 'salida', v_valor, left('Gasto · ' || public.bpos__categoria_gasto(v_cat) || ': ' || v_desc, 200), v_uid)
      returning id into v_mov;
    end if;
    insert into public.bpos_gastos (fecha, categoria, descripcion, beneficiario, valor, medio, referencia, mov_caja_id, creado_por, detalle)
    values (v_fecha, v_cat, v_desc, v_benef, v_valor, v_medio, v_ref, v_mov, v_uid, v_det)
    returning id into v_id;
    perform public.bpos__aud(v_uid, 'crear_gasto', null, jsonb_build_object('gasto', v_id, 'categoria', v_cat, 'valor', v_valor, 'medio', v_medio));
  else
    select * into g from public.bpos_gastos where id = v_id for update;
    if not found then raise exception 'Gasto no encontrado.'; end if;
    if g.anulado then raise exception 'Ese gasto está anulado.'; end if;
    if (g.medio = 'caja' or v_medio = 'caja') and (g.medio is distinct from v_medio or g.valor <> v_valor) then
      raise exception 'Un gasto pagado con el efectivo de la caja no cambia de valor ni de medio: anúlalo y regístralo de nuevo.';
    end if;
    update public.bpos_gastos
       set fecha = v_fecha, categoria = v_cat, descripcion = v_desc, beneficiario = v_benef, valor = v_valor,
           medio = v_medio, referencia = v_ref, detalle = v_det
     where id = v_id;
    perform public.bpos__aud(v_uid, 'editar_gasto', null, jsonb_build_object('gasto', v_id, 'antes', to_jsonb(g)));
  end if;
  return public.bpos__gasto_json(v_id);
end $$;

-- Anula un gasto. Si salió del efectivo de una caja que sigue abierta, el dinero vuelve a la caja (entrada).
create or replace function public.bpos_anular_gasto(p_gasto uuid, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  g public.bpos_gastos;
  v_caja uuid;
  v_abierta boolean;
begin
  if length(btrim(coalesce(p_motivo, ''))) < 5 then raise exception 'Escribe por qué se anula el gasto.'; end if;
  select * into g from public.bpos_gastos where id = p_gasto for update;
  if not found then raise exception 'Gasto no encontrado.'; end if;
  if g.anulado then raise exception 'Ese gasto ya está anulado.'; end if;
  if g.mov_caja_id is not null then
    select t.id, t.cerrado_en is null into v_caja, v_abierta
      from public.bpos_mov_caja m join public.bpos_turnos t on t.id = m.turno_id where m.id = g.mov_caja_id;
    if v_abierta then
      insert into public.bpos_mov_caja (turno_id, tipo, monto, motivo, creado_por)
      values (v_caja, 'entrada', g.valor, left('Anulación de gasto · ' || g.descripcion, 200), v_uid);
    end if;
  end if;
  update public.bpos_gastos set anulado = true, anulado_por = v_uid, anulado_en = now(), anulado_motivo = btrim(p_motivo)
   where id = g.id;
  perform public.bpos__aud(v_uid, 'anular_gasto', null, jsonb_build_object('gasto', g.id, 'valor', g.valor, 'motivo', btrim(p_motivo)));
  return public.bpos__gasto_json(g.id);
end $$;

-- Gasto pagado con el efectivo de la caja, desde la pantalla Caja: lo registra cualquier usuario del POS
-- (cajeros incluidos). Sale como salida de caja en el turno de quien lo registra y queda en
-- Administración → Gastos. La nómina solo la registra el administrador; anular sigue siendo del administrador.
create or replace function public.bpos_gasto_caja(p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_caja uuid := public.bpos__turno_abierto();
  v_cat text := p->>'categoria';
  v_desc text := left(regexp_replace(btrim(coalesce(p->>'descripcion', '')), '\s+', ' ', 'g'), 200);
  v_benef text := nullif(left(btrim(coalesce(p->>'beneficiario', '')), 120), '');
  v_ref text := nullif(left(btrim(coalesce(p->>'referencia', '')), 80), '');
  v_valor bigint;
  v_mov uuid;
  v_id uuid;
begin
  if v_caja is null then raise exception 'Abre la caja primero.'; end if;
  if v_cat is null or v_cat not in ('arriendo', 'servicios', 'proveedores', 'mantenimiento', 'impuestos', 'publicidad', 'otros') then
    raise exception 'Elige la categoría del gasto.';
  end if;
  if v_desc = '' then raise exception 'Escribe qué se pagó.'; end if;
  begin
    v_valor := (p->>'valor')::bigint;
  exception when others then v_valor := null;
  end;
  if v_valor is null or v_valor <= 0 then raise exception 'Escribe el valor del gasto.'; end if;
  perform public.bpos__abrir_turno_cajero(v_uid, v_caja);
  if v_valor > public.bpos__efectivo_caja(v_caja) then
    raise exception 'En la caja debería haber %: no alcanza para este gasto.', public.bpos__pesos(public.bpos__efectivo_caja(v_caja));
  end if;
  insert into public.bpos_mov_caja (turno_id, tipo, monto, motivo, creado_por)
  values (v_caja, 'salida', v_valor, left('Gasto · ' || public.bpos__categoria_gasto(v_cat) || ': ' || v_desc, 200), v_uid)
  returning id into v_mov;
  insert into public.bpos_gastos (fecha, categoria, descripcion, beneficiario, valor, medio, referencia, mov_caja_id, creado_por)
  values (public.bpos__jornada(now()), v_cat, v_desc, v_benef, v_valor, 'caja', v_ref, v_mov, v_uid)
  returning id into v_id;
  perform public.bpos__aud(v_uid, 'crear_gasto', null,
    jsonb_build_object('gasto', v_id, 'categoria', v_cat, 'valor', v_valor, 'medio', 'caja', 'desde', 'caja'));
  return jsonb_build_object('gasto', public.bpos__gasto_json(v_id), 'resumen', public.bpos__turno_resumen(v_caja));
end $$;

-- Nómina desde un archivo (administrador): cada fila es un pago de nómina (gasto con detalle).
-- Con p_registrar = false solo revisa: devuelve cada fila con su error, sin guardar nada.
-- Con p_registrar = true guarda todo o nada: si una fila falla, no se registra ninguna.
-- No deja registrar dos veces el mismo empleado, periodo y tipo de pago (ni en la base ni en el mismo archivo).
create or replace function public.bpos_guardar_nomina_lote(p_filas jsonb, p_registrar boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_res jsonb := '[]'::jsonb;
  v_err int := 0;
  v_total bigint := 0;
  v_i int := 0;
  v_fila int;
  r jsonb;
  g jsonb;
  v_emp text;
  v_per text;
  v_tipo text;
begin
  if jsonb_typeof(p_filas) is distinct from 'array' or jsonb_array_length(p_filas) = 0 then
    raise exception 'El archivo no trae pagos.';
  end if;
  if jsonb_array_length(p_filas) > 300 then raise exception 'Máximo 300 pagos por archivo.'; end if;
  begin
    for r in select value from jsonb_array_elements(p_filas) loop
      v_i := v_i + 1;
      v_fila := case when (r->>'fila') ~ '^\d{1,6}$' then (r->>'fila')::int else v_i end;
      v_emp := lower(regexp_replace(btrim(coalesce(r->'detalle'->>'empleado', '')), '\s+', ' ', 'g'));
      v_per := lower(regexp_replace(btrim(coalesce(r->'detalle'->>'periodo', '')), '\s+', ' ', 'g'));
      v_tipo := coalesce(nullif(r->'detalle'->>'tipo', ''), 'pago');
      begin
        if jsonb_typeof(r) <> 'object' then raise exception 'Fila inválida.'; end if;
        if v_emp <> '' and v_per <> '' and exists (
             select 1 from public.bpos_gastos x
              where not x.anulado and x.categoria = 'nomina'
                and lower(regexp_replace(btrim(coalesce(x.detalle->>'empleado', '')), '\s+', ' ', 'g')) = v_emp
                and lower(regexp_replace(btrim(coalesce(x.detalle->>'periodo', '')), '\s+', ' ', 'g')) = v_per
                and coalesce(x.detalle->>'tipo', 'pago') = v_tipo) then
          raise exception 'Ya está registrado: % · %.', btrim(r->'detalle'->>'empleado'), btrim(r->'detalle'->>'periodo');
        end if;
        g := public.bpos_guardar_gasto(jsonb_build_object(
               'fecha', r->>'fecha', 'categoria', 'nomina', 'descripcion', r->>'descripcion', 'beneficiario', r->>'beneficiario',
               'valor', r->>'valor', 'medio', r->>'medio', 'referencia', r->>'referencia', 'detalle', coalesce(r->'detalle', '{}'::jsonb)));
        v_total := v_total + (g->>'valor')::bigint;
        v_res := v_res || jsonb_build_array(jsonb_build_object('fila', v_fila, 'ok', true));
      exception when others then
        v_err := v_err + 1;
        v_res := v_res || jsonb_build_array(jsonb_build_object('fila', v_fila, 'ok', false, 'error', sqlerrm));
      end;
    end loop;
    if not coalesce(p_registrar, false) or v_err > 0 then
      raise exception using message = 'bpos:solo_revision';
    end if;
  exception when others then
    if sqlerrm <> 'bpos:solo_revision' then raise; end if;
    -- Todo lo de arriba se deshizo: solo se devuelve la revisión.
    return jsonb_build_object('registrado', false, 'filas', v_res, 'errores', v_err, 'total', v_total, 'pagos', v_i);
  end;
  perform public.bpos__aud(v_uid, 'nomina_lote', null, jsonb_build_object('pagos', v_i, 'total', v_total));
  return jsonb_build_object('registrado', true, 'filas', v_res, 'errores', 0, 'total', v_total, 'pagos', v_i);
end $$;

-- Gastos de un rango de fechas, total por categoría y ventas del mismo rango (para ver ventas menos gastos).
create or replace function public.bpos_gastos(p_desde date, p_hasta date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.bpos__exigir(true);
begin
  if p_desde is null or p_hasta is null or p_hasta < p_desde then raise exception 'Revisa el rango de fechas.'; end if;
  if p_hasta - p_desde > 400 then raise exception 'El rango máximo es de 400 días.'; end if;
  return jsonb_build_object(
    'desde', p_desde, 'hasta', p_hasta,
    'gastos', coalesce((select jsonb_agg(public.bpos__gasto_json(g.id) order by g.fecha desc, g.creado_en desc)
                          from public.bpos_gastos g where g.fecha between p_desde and p_hasta), '[]'::jsonb),
    'total', (select coalesce(sum(valor), 0) from public.bpos_gastos where not anulado and fecha between p_desde and p_hasta),
    'por_categoria', coalesce((select jsonb_object_agg(categoria, v) from (
                                 select categoria, sum(valor)::bigint as v from public.bpos_gastos
                                  where not anulado and fecha between p_desde and p_hasta group by categoria) x), '{}'::jsonb),
    'ventas_netas', (select coalesce(sum(coalesce(s.sub, 0) - least(c.descuento, coalesce(s.sub, 0))), 0)::bigint
                       from public.bpos_cuentas c
                       left join lateral (select sum(coalesce(i.importe_manual, round(i.precio * i.cantidad))) as sub
                                            from public.bpos_items i where i.cuenta_id = c.id and not i.anulado) s on true
                      where c.estado = 'pagada' and public.bpos__jornada(c.cerrada_en) between p_desde and p_hasta),
    'propinas', (select coalesce(sum(propina), 0) from public.bpos_cuentas
                  where estado = 'pagada' and public.bpos__jornada(cerrada_en) between p_desde and p_hasta));
end $$;

-- ---------------------------------------------------------------------
-- Compras: facturas de proveedores (administrador)
-- Los renglones con producto suben existencias y actualizan el costo
-- (con impuestos y descuento repartidos: el negocio no descuenta IVA).
-- ---------------------------------------------------------------------
create or replace function public.bpos__compra_json(p_id uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select (to_jsonb(c) - 'mov_caja_id') || jsonb_build_object(
           'items', coalesce((select jsonb_agg(jsonb_build_object(
                        'id', i.id, 'producto_id', i.producto_id, 'codigo', p.codigo, 'descripcion', i.descripcion,
                        'cantidad', i.cantidad, 'empaque', i.empaque, 'unidades', i.cantidad * i.empaque,
                        'costo_unit', i.costo_unit, 'total', i.total) order by i.orden)
                       from public.bpos_compras_items i left join public.bpos_productos p on p.id = i.producto_id
                      where i.compra_id = c.id), '[]'::jsonb),
           'por', (select nombre from public.bpos_usuarios where user_id = c.creado_por),
           'anulado_por_nombre', (select nombre from public.bpos_usuarios where user_id = c.anulado_por),
           'caja', t.numero, 'caja_abierta', t.id is not null and t.cerrado_en is null)
    from public.bpos_compras c
    left join public.bpos_mov_caja m on m.id = c.mov_caja_id
    left join public.bpos_turnos t on t.id = m.turno_id
   where c.id = p_id
$$;

-- Saca de la caja abierta el pago de una compra.
create or replace function public.bpos__salida_caja(p_uid uuid, p_valor bigint, p_motivo text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_caja uuid := public.bpos__turno_abierto();
  v_mov uuid;
begin
  if v_caja is null then raise exception 'Para pagarlo con el efectivo de la caja, la caja debe estar abierta.'; end if;
  if p_valor > public.bpos__efectivo_caja(v_caja) then
    raise exception 'En la caja debería haber %: no alcanza.', public.bpos__pesos(public.bpos__efectivo_caja(v_caja));
  end if;
  insert into public.bpos_mov_caja (turno_id, tipo, monto, motivo, creado_por)
  values (v_caja, 'salida', p_valor, left(p_motivo, 200), p_uid) returning id into v_mov;
  return v_mov;
end $$;

-- Registra una factura de compra; con id solo corrige los datos de la factura (no los renglones).
create or replace function public.bpos_guardar_compra(p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_id uuid;
  v_fecha date;
  v_vence date;
  v_prov text := left(regexp_replace(btrim(coalesce(p->>'proveedor', '')), '\s+', ' ', 'g'), 120);
  v_nit text := nullif(left(regexp_replace(btrim(coalesce(p->>'proveedor_nit', '')), '\s+', '', 'g'), 30), '');
  v_fact text := nullif(left(btrim(coalesce(p->>'factura', '')), 40), '');
  v_ref text := nullif(left(btrim(coalesce(p->>'referencia', '')), 80), '');
  v_notas text := nullif(left(btrim(coalesce(p->>'notas', '')), 300), '');
  v_medio text := coalesce(nullif(p->>'medio', ''), 'transferencia');
  v_inv boolean;
  v_pagada_en date;
  v_desc bigint;
  v_imp bigint;
  v_sub bigint := 0;
  v_total bigint;
  v_n int := 0;
  v_mov uuid;
  v_otra bigint;
  v_stock numeric;
  r record;
  x public.bpos_compras;
begin
  begin
    v_id := nullif(p->>'id', '')::uuid;
    v_fecha := coalesce(nullif(p->>'fecha', '')::date, v_hoy);
    v_vence := nullif(p->>'vence', '')::date;
    v_desc := coalesce(nullif(p->>'descuento', '')::bigint, 0);
    v_imp := coalesce(nullif(p->>'impuestos', '')::bigint, 0);
    v_inv := nullif(p->>'inversion', '')::boolean;
    v_pagada_en := nullif(p->>'pagada_en', '')::date;
  exception when others then raise exception 'Revisa la fecha y los valores de la factura.';
  end;
  if v_fecha < date '2020-01-01' or v_fecha > v_hoy + 1 then raise exception 'Revisa la fecha de la factura.'; end if;
  if v_prov = '' then raise exception 'Escribe el proveedor.'; end if;
  if v_desc < 0 or v_imp < 0 then raise exception 'Revisa los valores de la factura.'; end if;
  if v_medio not in ('caja', 'transferencia', 'efectivo', 'tarjeta', 'credito', 'otro') then raise exception 'Medio de pago no válido.'; end if;
  -- La misma factura del mismo proveedor no se registra dos veces.
  if v_fact is not null then
    select numero into v_otra from public.bpos_compras
     where not anulado and lower(factura) = lower(v_fact) and id is distinct from v_id
       and (lower(proveedor) = lower(v_prov) or (v_nit is not null and proveedor_nit = v_nit)) limit 1;
    if found then raise exception 'Esa factura ya está registrada (compra N° %).', v_otra; end if;
  end if;

  if v_id is not null then
    select * into x from public.bpos_compras where id = v_id for update;
    if not found then raise exception 'Compra no encontrada.'; end if;
    if x.anulado then raise exception 'Esa compra está anulada.'; end if;
    -- Fecha del pago: se puede corregir si no salió de la caja; nunca antes de la fecha de la factura.
    if x.pagada and x.mov_caja_id is not null then
      if v_fecha > x.pagada_en then raise exception 'Se pagó con la caja el %: la factura no puede ser de una fecha posterior.', to_char(x.pagada_en, 'DD/MM/YYYY'); end if;
      v_pagada_en := x.pagada_en;
    elsif x.pagada then
      if v_pagada_en is not null and (v_pagada_en < v_fecha or v_pagada_en > v_hoy) then
        raise exception 'Revisa la fecha del pago: no puede ser antes de la factura ni después de hoy.';
      end if;
      v_pagada_en := greatest(coalesce(v_pagada_en, x.pagada_en, v_fecha), v_fecha);
    else
      v_pagada_en := null;
    end if;
    update public.bpos_compras
       set fecha = v_fecha, proveedor = v_prov, proveedor_nit = v_nit, factura = v_fact, referencia = v_ref, notas = v_notas,
           vence = case when pagada then null else v_vence end, inversion = coalesce(v_inv, inversion),
           pagada_en = case when pagada then v_pagada_en else pagada_en end, editada_en = now()
     where id = v_id;
    perform public.bpos__aud(v_uid, 'editar_compra', null, jsonb_build_object('compra', v_id, 'antes', to_jsonb(x)));
    return public.bpos__compra_json(v_id);
  end if;

  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then
    raise exception 'Agrega los productos o conceptos de la factura.';
  end if;
  if jsonb_array_length(p->'items') > 200 then raise exception 'Máximo 200 renglones por factura.'; end if;
  create temp table if not exists bpos_tmp_compra (n int, producto_id uuid, descripcion text, cantidad numeric, empaque numeric, costo_unit bigint, total bigint) on commit drop;
  truncate pg_temp.bpos_tmp_compra;
  for r in select e.value as v, e.ordinality as n from jsonb_array_elements(p->'items') with ordinality e loop
    declare
      v_prod uuid;
      v_q numeric;
      v_emp numeric;
      v_cu bigint;
      v_d text;
    begin
      begin
        v_prod := nullif(r.v->>'producto_id', '')::uuid;
        v_q := (r.v->>'cantidad')::numeric;
        v_emp := coalesce(nullif(r.v->>'empaque', '')::numeric, 1);
        v_cu := round((r.v->>'costo_unit')::numeric)::bigint;
      exception when others then raise exception 'Revisa el renglón %.', r.n;
      end;
      if v_q is null or v_q <= 0 or v_emp <= 0 or v_cu is null or v_cu < 0 then raise exception 'Revisa cantidad y costo del renglón %.', r.n; end if;
      v_d := left(btrim(coalesce(r.v->>'descripcion', '')), 160);
      if v_prod is not null then
        select coalesce(nullif(v_d, ''), nombre) into v_d from public.bpos_productos where id = v_prod;
        if not found then raise exception 'El producto del renglón % no existe.', r.n; end if;
      end if;
      if coalesce(v_d, '') = '' then raise exception 'Escribe qué se compró en el renglón %.', r.n; end if;
      insert into pg_temp.bpos_tmp_compra values (r.n, v_prod, v_d, v_q, v_emp, v_cu, round(v_q * v_cu)::bigint);
    end;
  end loop;
  select coalesce(sum(total), 0), count(*) into v_sub, v_n from pg_temp.bpos_tmp_compra;
  if v_desc > v_sub then raise exception 'El descuento no puede ser mayor que el subtotal.'; end if;
  v_total := v_sub - v_desc + v_imp;
  if v_total <= 0 then raise exception 'El total de la factura debe ser mayor que 0.'; end if;

  if v_medio = 'caja' then
    v_mov := public.bpos__salida_caja(v_uid, v_total,
               'Compra · ' || v_prov || coalesce(' · Fact. ' || v_fact, ''));
  end if;
  insert into public.bpos_compras (fecha, proveedor, proveedor_nit, factura, subtotal, descuento, impuestos, total, medio,
                                   pagada, vence, pagada_en, pago_medio, referencia, notas, mov_caja_id, creado_por, inversion)
  values (v_fecha, v_prov, v_nit, v_fact, v_sub, v_desc, v_imp, v_total, v_medio,
          v_medio <> 'credito', case when v_medio = 'credito' then v_vence end,
          case when v_medio <> 'credito' then v_fecha end, case when v_medio <> 'credito' then v_medio end,
          v_ref, v_notas, v_mov, v_uid, coalesce(v_inv, false))
  returning id into v_id;
  insert into public.bpos_compras_items (compra_id, producto_id, descripcion, cantidad, empaque, costo_unit, total, orden)
  select v_id, producto_id, descripcion, cantidad, empaque, costo_unit, total, n from pg_temp.bpos_tmp_compra;

  -- Inventario: existencias y costo por unidad de venta (impuestos y descuento repartidos)
  for r in
    select producto_id, sum(cantidad * empaque) as unidades,
           round(sum(total)::numeric * v_total / nullif(v_sub, 0) / nullif(sum(cantidad * empaque), 0))::bigint as costo
      from pg_temp.bpos_tmp_compra where producto_id is not null group by producto_id
  loop
    update public.bpos_productos
       set stock = stock + r.unidades, costo = coalesce(r.costo, costo), controla_stock = true, actualizado_en = now()
     where id = r.producto_id returning stock into v_stock;
    insert into public.bpos_mov_stock (producto_id, tipo, cantidad, stock_resultante, costo_unit, motivo, creado_por, compra_id)
    values (r.producto_id, 'entrada', r.unidades, v_stock, r.costo,
            left('Compra N° ' || (select numero from public.bpos_compras where id = v_id) || ' · ' || v_prov, 200), v_uid, v_id);
  end loop;
  perform public.bpos__aud(v_uid, 'crear_compra', null, jsonb_build_object('compra', v_id, 'proveedor', v_prov, 'total', v_total, 'medio', v_medio));
  return public.bpos__compra_json(v_id);
end $$;

-- Pagar una compra que quedó a crédito.
create or replace function public.bpos_pagar_compra(p_compra uuid, p_medio text, p_referencia text default null, p_fecha date default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  x public.bpos_compras;
  v_mov uuid;
begin
  select * into x from public.bpos_compras where id = p_compra for update;
  if not found then raise exception 'Compra no encontrada.'; end if;
  if x.anulado then raise exception 'Esa compra está anulada.'; end if;
  if x.pagada then raise exception 'Esa compra ya está pagada.'; end if;
  if p_medio is null or p_medio not in ('caja', 'transferencia', 'efectivo', 'tarjeta', 'otro') then raise exception 'Elige cómo se pagó.'; end if;
  if p_fecha is not null and (p_fecha < x.fecha or p_fecha > v_hoy) then raise exception 'Revisa la fecha del pago.'; end if;
  if p_medio = 'caja' then
    v_mov := public.bpos__salida_caja(v_uid, x.total, 'Pago compra · ' || x.proveedor || coalesce(' · Fact. ' || x.factura, ''));
  end if;
  update public.bpos_compras
     set pagada = true, pagada_en = coalesce(p_fecha, v_hoy), pago_medio = p_medio, mov_caja_id = coalesce(v_mov, mov_caja_id),
         referencia = coalesce(nullif(left(btrim(coalesce(p_referencia, '')), 80), ''), referencia)
   where id = x.id;
  perform public.bpos__aud(v_uid, 'pagar_compra', null, jsonb_build_object('compra', x.id, 'total', x.total, 'medio', p_medio));
  return public.bpos__compra_json(x.id);
end $$;

-- Anula una compra: devuelve las existencias y, si salió de una caja que sigue abierta, el dinero.
create or replace function public.bpos_anular_compra(p_compra uuid, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  x public.bpos_compras;
  r record;
  v_stock numeric;
  v_caja uuid;
  v_abierta boolean;
begin
  if length(btrim(coalesce(p_motivo, ''))) < 5 then raise exception 'Escribe por qué se anula la compra.'; end if;
  select * into x from public.bpos_compras where id = p_compra for update;
  if not found then raise exception 'Compra no encontrada.'; end if;
  if x.anulado then raise exception 'Esa compra ya está anulada.'; end if;
  for r in
    select producto_id, sum(cantidad * empaque) as unidades from public.bpos_compras_items
     where compra_id = x.id and producto_id is not null group by producto_id
  loop
    update public.bpos_productos set stock = stock - r.unidades, actualizado_en = now()
     where id = r.producto_id returning stock into v_stock;
    insert into public.bpos_mov_stock (producto_id, tipo, cantidad, stock_resultante, motivo, creado_por, compra_id)
    values (r.producto_id, 'ajuste', -r.unidades, v_stock, left('Anulación compra N° ' || x.numero || ' · ' || btrim(p_motivo), 200), v_uid, x.id);
  end loop;
  if x.mov_caja_id is not null then
    select t.id, t.cerrado_en is null into v_caja, v_abierta
      from public.bpos_mov_caja m join public.bpos_turnos t on t.id = m.turno_id where m.id = x.mov_caja_id;
    if v_abierta then
      insert into public.bpos_mov_caja (turno_id, tipo, monto, motivo, creado_por)
      values (v_caja, 'entrada', x.total, left('Anulación de compra · ' || x.proveedor, 200), v_uid);
    end if;
  end if;
  update public.bpos_compras set anulado = true, anulado_por = v_uid, anulado_en = now(), anulado_motivo = btrim(p_motivo)
   where id = x.id;
  perform public.bpos__aud(v_uid, 'anular_compra', null, jsonb_build_object('compra', x.id, 'total', x.total, 'motivo', btrim(p_motivo)));
  return public.bpos__compra_json(x.id);
end $$;

-- Compras de un rango de fechas, totales, cuentas por pagar y proveedores conocidos.
create or replace function public.bpos_compras(p_desde date, p_hasta date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.bpos__exigir(true);
begin
  if p_desde is null or p_hasta is null or p_hasta < p_desde then raise exception 'Revisa el rango de fechas.'; end if;
  if p_hasta - p_desde > 400 then raise exception 'El rango máximo es de 400 días.'; end if;
  return jsonb_build_object(
    'desde', p_desde, 'hasta', p_hasta,
    'compras', coalesce((select jsonb_agg(public.bpos__compra_json(c.id) order by c.fecha desc, c.numero desc)
                           from public.bpos_compras c where c.fecha between p_desde and p_hasta), '[]'::jsonb),
    'total', (select coalesce(sum(total), 0) from public.bpos_compras where not anulado and not inversion and fecha between p_desde and p_hasta),
    'inversiones', (select coalesce(sum(total), 0) from public.bpos_compras where not anulado and inversion and fecha between p_desde and p_hasta),
    'impuestos', (select coalesce(sum(impuestos), 0) from public.bpos_compras where not anulado and fecha between p_desde and p_hasta),
    'por_proveedor', coalesce((select jsonb_agg(x order by x.total desc) from (
                       select proveedor, max(proveedor_nit) as nit, count(*) as facturas, sum(total)::bigint as total
                         from public.bpos_compras where not anulado and fecha between p_desde and p_hasta
                        group by proveedor) x), '[]'::jsonb),
    -- Por pagar: todas las compras a crédito pendientes, de cualquier fecha
    'por_pagar', coalesce((select jsonb_agg(public.bpos__compra_json(c.id) order by c.vence nulls last, c.fecha)
                             from public.bpos_compras c where not c.anulado and not c.pagada), '[]'::jsonb),
    'por_pagar_total', (select coalesce(sum(total), 0) from public.bpos_compras where not anulado and not pagada),
    'proveedores', coalesce((select jsonb_agg(x order by x.ultima desc) from (
                     select distinct on (lower(proveedor)) proveedor as nombre, proveedor_nit as nit, fecha as ultima
                       from public.bpos_compras where not anulado order by lower(proveedor), fecha desc limit 300) x), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- Resultado del periodo (administrador): ventas sin impuestos, impoconsumo
-- por pagar, compras, gastos y lo que queda. Por mes si el rango es largo.
-- ---------------------------------------------------------------------
create or replace function public.bpos__resultado_rango(p_desde date, p_hasta date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_rep jsonb := public.bpos_reporte(p_desde, p_hasta, null);
  v_imp bigint;
  v_inc bigint;
  v_ventas bigint := (v_rep->>'ventas_netas')::bigint;
  v_compras bigint;
  v_inversiones bigint;
  v_gastos bigint;
  v_sg record;
  v_sg_ventas bigint;
  v_sg_imp bigint;
begin
  select coalesce(sum((x->>'valor')::bigint), 0), coalesce(sum((x->>'valor')::bigint) filter (where x->>'impuesto' = 'INC'), 0)
    into v_imp, v_inc from jsonb_array_elements(v_rep->'impuestos') x;
  -- Ventas hechas en Siigo antes de la app (Histórico Siigo). El total de Siigo trae la propina; los impuestos
  -- y la propina de cada factura salen del libro auxiliar de Siigo Nube (bpos_siigo_contable).
  select count(*)::int as facturas, round(coalesce(sum(s.total), 0))::bigint as total,
         round(coalesce(sum(c.propina), 0))::bigint as propinas, round(coalesce(sum(c.inc), 0))::bigint as inc,
         round(coalesce(sum(c.iva), 0))::bigint as iva, count(c.comprobante)::int as con_contable,
         round(coalesce(sum(s.efectivo), 0))::bigint as efectivo, round(coalesce(sum(s.tarjetas), 0))::bigint as tarjetas,
         round(coalesce(sum(s.pagos_linea), 0))::bigint as pagos_linea, round(coalesce(sum(s.otros), 0))::bigint as otros,
         round(coalesce(sum(s.credito), 0))::bigint as credito
    into v_sg
    from public.bpos_siigo_ventas s
    left join public.bpos_siigo_contable c on c.comprobante = s.comprobante
   -- El día es el de la contabilidad de Siigo (una venta de las 00:00 queda en el día anterior, como en Siigo Nube).
   where coalesce(c.fecha, (s.fecha at time zone 'America/Bogota')::date) between p_desde and p_hasta;
  v_sg_ventas := v_sg.total - v_sg.propinas;
  v_sg_imp := v_sg.inc + v_sg.iva;
  -- Las inversiones (activos) no son costo del periodo: se muestran aparte y no restan en el resultado.
  select coalesce(sum(total) filter (where not inversion), 0), coalesce(sum(total) filter (where inversion), 0)
    into v_compras, v_inversiones from public.bpos_compras where not anulado and fecha between p_desde and p_hasta;
  select coalesce(sum(valor), 0) into v_gastos from public.bpos_gastos where not anulado and fecha between p_desde and p_hasta;
  return jsonb_build_object(
    'desde', p_desde, 'hasta', p_hasta, 'cuentas', (v_rep->>'cuentas')::int,
    'ventas', v_ventas + v_sg_ventas, 'impuestos', v_imp + v_sg_imp, 'impoconsumo', v_inc + v_sg.inc,
    'ventas_sin_impuestos', v_ventas - v_imp + v_sg_ventas - v_sg_imp,
    'siigo', jsonb_build_object('facturas', v_sg.facturas, 'ventas', v_sg_ventas, 'impoconsumo', v_sg.inc, 'iva', v_sg.iva,
                                'propinas', v_sg.propinas, 'sin_contable', v_sg.facturas - v_sg.con_contable,
                                'por_metodo', jsonb_strip_nulls(jsonb_build_object(
                                  'efectivo', nullif(v_sg.efectivo, 0), 'tarjetas', nullif(v_sg.tarjetas, 0),
                                  'pagos_linea', nullif(v_sg.pagos_linea, 0), 'otros', nullif(v_sg.otros, 0),
                                  'credito', nullif(v_sg.credito, 0)))),
    'propinas', (v_rep->>'propinas')::bigint, 'descuentos', (v_rep->>'descuentos')::bigint,
    'por_metodo', v_rep->'por_metodo',
    'compras', v_compras, 'inversiones', v_inversiones, 'gastos', v_gastos,
    'gastos_por_categoria', coalesce((select jsonb_object_agg(categoria, v) from (
                              select categoria, sum(valor)::bigint as v from public.bpos_gastos
                               where not anulado and fecha between p_desde and p_hasta group by categoria) x), '{}'::jsonb),
    'resultado', v_ventas - v_imp + v_sg_ventas - v_sg_imp - v_compras - v_gastos);
end $$;

create or replace function public.bpos_resultado(p_desde date, p_hasta date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v jsonb;
  v_mes date;
  v_meses jsonb := '[]'::jsonb;
begin
  if p_desde is null or p_hasta is null or p_hasta < p_desde then raise exception 'Revisa el rango de fechas.'; end if;
  if p_hasta - p_desde > 400 then raise exception 'El rango máximo es de 400 días.'; end if;
  v := public.bpos__resultado_rango(p_desde, p_hasta);
  if date_trunc('month', p_desde) <> date_trunc('month', p_hasta) then
    v_mes := date_trunc('month', p_desde)::date;
    while v_mes <= p_hasta loop
      v_meses := v_meses || jsonb_build_array(public.bpos__resultado_rango(greatest(v_mes, p_desde),
                                                least((v_mes + interval '1 month - 1 day')::date, p_hasta)));
      v_mes := (v_mes + interval '1 month')::date;
    end loop;
  end if;
  return v || jsonb_build_object('por_mes', v_meses,
    'por_pagar_total', (select coalesce(sum(total), 0) from public.bpos_compras where not anulado and not pagada));
end $$;

-- ---------------------------------------------------------------------
-- Ventas sin conexión: el equipo las sube al volver el internet.
-- p: { id, numero_local, nombre, hecha_en, hecha_por, cobrada, propina, cuenta_id, aparte,
--      pagos: [{ metodo, monto, recibido, referencia }] (o pago: {…} de un solo medio),
--      items: [{ producto_id, nombre, precio, cantidad }] }
-- Con cuenta_id (pre-cuenta que ya estaba abierta): se le suman los productos nuevos y, si se cobró,
-- se registran los pagos y se cierra. Si en otro equipo la cerraron o le cambiaron el saldo, la venta
-- queda en el equipo como «Conflicto» para que el administrador decida (aparte = registrarla aparte).
-- Sin cuenta_id: cobrada = venta nueva cerrada en la caja; sin cobrar = se suma a la cuenta abierta
-- de ese nombre (o se abre). Subir dos veces la misma venta no la duplica.
-- ---------------------------------------------------------------------
create or replace function public.bpos_venta_sin_conexion(p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir();
  v_caja uuid := public.bpos__turno_abierto();
  v_id uuid;
  v_ya uuid;
  v_cobrada boolean := coalesce((p->>'cobrada')::boolean, false);
  v_aparte boolean := coalesce((p->>'aparte')::boolean, false);
  v_srv uuid;
  v_existente boolean := false;
  v_quedo boolean := false;
  c public.bpos_cuentas;
  v_nombre text := left(regexp_replace(btrim(coalesce(p->>'nombre', '')), '\s+', ' ', 'g'), 80);
  v_base text;
  v_n int := 1;
  v_num text := left(btrim(coalesce(p->>'numero_local', '')), 30);
  v_por text := left(btrim(coalesce(p->>'hecha_por', '')), 80);
  v_hecha timestamptz;
  v_abierta timestamptz;
  v_cuenta uuid;
  v_nota text;
  v_pagos jsonb := '[]'::jsonb;
  v_total_pagos bigint := 0;
  v_efectivo int := 0;
  v_monto bigint;
  v_recibido bigint;
  v_propina bigint;
  v_saldo bigint;
  v_prod public.bpos_productos;
  v_items int := 0;
  x jsonb;
  v_precio bigint;
  v_cant numeric;
  v_fe boolean;
begin
  begin
    v_id := (p->>'id')::uuid;
    v_srv := nullif(p->>'cuenta_id', '')::uuid;
    -- Factura electrónica: null = como estaba la pre-cuenta (apagada por defecto); con datáfono va siempre.
    v_fe := nullif(p->>'fe', '')::boolean;
  exception when others then v_id := null;
  end;
  if v_id is null then raise exception 'Venta sin conexión inválida.'; end if;
  -- Ya subida: se devuelve lo que quedó
  select cuenta_id into v_ya from public.bpos_sin_conexion where id = v_id;
  if v_ya is not null then
    return jsonb_build_object('ya_estaba', true, 'cuenta', public.bpos__cuenta_json(v_ya));
  end if;
  if v_caja is null then raise exception 'Abre la caja para subir las ventas hechas sin conexión.'; end if;
  if v_aparte then v_srv := null; end if;
  if jsonb_typeof(p->'items') is distinct from 'array' then raise exception 'La venta sin conexión no tiene productos.'; end if;
  if jsonb_array_length(p->'items') = 0 and not (v_srv is not null and v_cobrada) then
    raise exception 'La venta sin conexión no tiene productos.';
  end if;
  if jsonb_array_length(p->'items') > 200 then raise exception 'Demasiados productos en una venta.'; end if;

  -- Pagos: se revisan todos antes de tocar nada
  if v_cobrada then
    v_pagos := case when jsonb_typeof(p->'pagos') = 'array' then p->'pagos'
                    when jsonb_typeof(p->'pago') = 'object' then jsonb_build_array(p->'pago')
                    else '[]'::jsonb end;
    if jsonb_array_length(v_pagos) > 8 then raise exception 'Máximo 8 pagos a la vez.'; end if;
    for x in select value from jsonb_array_elements(v_pagos) loop
      if coalesce(x->>'metodo', '') not in ('efectivo', 'tarjeta', 'transferencia', 'nequi', 'daviplata', 'otro') then
        raise exception 'Medio de pago no válido.';
      end if;
      begin
        v_monto := (x->>'monto')::bigint;
        v_recibido := nullif(x->>'recibido', '')::bigint;
      exception when others then v_monto := null;
      end;
      if v_monto is null or v_monto <= 0 then raise exception 'Cada pago debe tener un valor.'; end if;
      v_total_pagos := v_total_pagos + v_monto;
      if x->>'metodo' = 'efectivo' then v_efectivo := v_efectivo + 1; end if;
    end loop;
    if v_efectivo > 1 then raise exception 'Junta todo el efectivo en un solo pago.'; end if;
  end if;

  begin
    v_hecha := (p->>'hecha_en')::timestamptz;
  exception when others then v_hecha := null;
  end;
  -- La hora del equipo vale si cae dentro de esta caja; si no, la de ahora.
  select abierto_en into v_abierta from public.bpos_turnos where id = v_caja;
  if v_hecha is null or v_hecha < v_abierta or v_hecha > now() then v_hecha := now(); end if;
  v_nota := 'Venta sin conexión' || case when v_num <> '' then ' ' || v_num else '' end
            || ' · ' || to_char(v_hecha at time zone 'America/Bogota', 'DD/MM HH24:MI')
            || case when v_por <> '' then ' · ' || v_por else '' end;

  -- Pre-cuenta que ya estaba abierta antes de quedar sin internet
  if v_srv is not null then
    select * into c from public.bpos_cuentas where id = v_srv for update;
    if found and c.estado = 'abierta' then
      v_cuenta := c.id;
      v_nombre := c.nombre;
      v_existente := true;
    elsif v_cobrada then
      raise exception 'Conflicto: la cuenta «%» ya no estaba abierta al volver la conexión (la cerraron o anularon en otro equipo).',
        coalesce(c.nombre, nullif(v_nombre, ''), 'sin nombre');
    end if;
    -- Sin cobrar y ya cerrada: lo agregado va a una cuenta abierta con su nombre (abajo).
  end if;

  if v_cuenta is null then
    if v_cobrada then
      if v_nombre = '' then v_nombre := 'Venta sin conexión'; end if;
      v_base := v_nombre;
      while exists (select 1 from public.bpos_cuentas where estado = 'abierta' and lower(btrim(nombre)) = lower(v_nombre)) loop
        v_n := v_n + 1;
        v_nombre := left(v_base, 60) || ' · sin conexión' || case when v_n > 2 then ' ' || (v_n - 1) else '' end;
      end loop;
    else
      if v_nombre = '' then raise exception 'La cuenta sin conexión no tiene nombre.'; end if;
      select id into v_cuenta from public.bpos_cuentas where estado = 'abierta' and lower(btrim(nombre)) = lower(v_nombre) for update;
    end if;
    if v_cuenta is null then
      insert into public.bpos_cuentas (nombre, notas, abierta_por, abierta_en)
      values (v_nombre, v_nota, v_uid, v_hecha) returning id into v_cuenta;
      perform public.bpos__aud(v_uid, 'abrir_cuenta', v_cuenta, jsonb_build_object('nombre', v_nombre, 'sin_conexion', v_num));
    end if;
  end if;

  for x in select value from jsonb_array_elements(p->'items') loop
    begin
      v_precio := (x->>'precio')::bigint;
      v_cant := (x->>'cantidad')::numeric;
    exception when others then v_precio := null;
    end;
    if v_precio is null or v_precio < 0 or v_precio > 100000000 or v_cant is null or v_cant <= 0 or v_cant > 1000 then
      raise exception 'Revisa el precio o la cantidad de %.', coalesce(x->>'nombre', 'un producto');
    end if;
    v_prod := null;
    begin
      select * into v_prod from public.bpos_productos where id = (x->>'producto_id')::uuid;
    exception when others then v_prod := null;
    end;
    insert into public.bpos_items (cuenta_id, producto_id, nombre, precio, cantidad, impuesto, impuesto_pct, nota, creado_por, creado_en)
    values (v_cuenta, v_prod.id, left(coalesce(nullif(btrim(x->>'nombre'), ''), v_prod.nombre, 'Producto'), 120), v_precio, v_cant,
            coalesce(v_prod.impuesto, 'INC'), coalesce(v_prod.impuesto_pct, 8),
            case when v_cobrada and not v_existente then null else 'Sin conexión' || case when v_num <> '' then ' ' || v_num else '' end end,
            v_uid, v_hecha);
    v_items := v_items + 1;
  end loop;

  if v_cobrada then
    if p->>'propina' is not null then
      begin
        v_propina := (p->>'propina')::bigint;
      exception when others then v_propina := -1;
      end;
      if v_propina < 0 then raise exception 'Propina inválida.'; end if;
      if v_propina is distinct from (select propina from public.bpos_cuentas where id = v_cuenta) then
        perform public.bpos_propina(v_cuenta, v_propina);
      end if;
    end if;
    select saldo into v_saldo from public.bpos__totales(v_cuenta);
    if v_existente then
      if v_total_pagos > v_saldo then
        raise exception 'Conflicto: «%» cambió en otro equipo mientras este estaba sin conexión: debía % y se cobró %.',
          v_nombre, public.bpos__pesos(v_saldo), public.bpos__pesos(v_total_pagos);
      end if;
    elsif v_total_pagos is distinct from v_saldo then
      raise exception 'El cobro sin conexión (%) no coincide con el total (%).', public.bpos__pesos(v_total_pagos), public.bpos__pesos(v_saldo);
    end if;
    for x in select value from jsonb_array_elements(v_pagos) loop
      v_monto := (x->>'monto')::bigint;
      v_recibido := nullif(x->>'recibido', '')::bigint;
      perform public.bpos_pagar(v_cuenta, x->>'metodo', v_monto,
        case when x->>'metodo' = 'efectivo' then greatest(coalesce(v_recibido, v_monto), v_monto) end,
        nullif(btrim(coalesce(x->>'referencia', '')), ''));
    end loop;
    if v_total_pagos = v_saldo then
      perform public.bpos_cerrar_cuenta(v_cuenta,
        p_cliente_nombre => nullif(left(btrim(coalesce(p->>'cliente_nombre', '')), 120), ''),
        p_cliente_doc => nullif(left(btrim(coalesce(p->>'cliente_doc', '')), 30), ''),
        p_cliente_email => nullif(left(btrim(coalesce(p->>'cliente_email', '')), 120), ''),
        p_fe => v_fe);
      update public.bpos_cuentas set cerrada_en = greatest(v_hecha, abierta_en) where id = v_cuenta;
    else
      -- En otro equipo le sumaron consumo: se registra lo cobrado y la cuenta sigue abierta con el resto.
      v_quedo := true;
      if v_fe then update public.bpos_cuentas set fe_solicitada = true where id = v_cuenta; end if;
    end if;
    if not v_existente then update public.bpos_cuentas set notas = left(v_nota, 300) where id = v_cuenta; end if;
    update public.bpos_pagos set creado_en = greatest(v_hecha, (select abierta_en from public.bpos_cuentas where id = v_cuenta))
     where cuenta_id = v_cuenta and creado_en = now() and not anulado;
  end if;

  insert into public.bpos_sin_conexion (id, cuenta_id, numero_local, hecha_en, hecha_por, datos, subida_por)
  values (v_id, v_cuenta, nullif(v_num, ''), v_hecha, nullif(v_por, ''), p, v_uid);
  perform public.bpos__aud(v_uid, 'venta_sin_conexion', v_cuenta,
    jsonb_build_object('numero_local', v_num, 'cobrada', v_cobrada, 'productos', v_items, 'hecha_por', v_por,
                       'cuenta_existente', v_existente, 'aparte', v_aparte, 'quedo_abierta', v_quedo, 'cobrado', v_total_pagos));
  return jsonb_build_object('ya_estaba', false, 'existente', v_existente, 'quedo_abierta', v_quedo,
                            'cuenta', public.bpos__cuenta_json(v_cuenta));
end $$;

-- ---------------------------------------------------------------------
-- Histórico de Siigo POS (administrador). El navegador lee los Excel «Ventas e ingresos» de Siigo POS
-- y los manda por partes. Subir otra vez el mismo archivo no duplica: actualiza lo que cambió.
-- p_filas: [{"comprobante":"FV-4-12993","turno":666,"fecha":"2026-12-06T22:11:00-05:00","tipo":"Factura de venta",
--   "estado":"Aprobado","cliente_doc":"222222222222","cliente_nombre":"Consumidor Final","vendedor":"Shaira Alejandra",
--   "caja":"Caja principal","efectivo":0,"tarjetas":0,"pagos_linea":0,"otros":12000,"credito":0,"devoluciones":0,"total":12000}]
-- Los clientes de las facturas (no el consumidor final) entran a Clientes si su documento no está ya.
-- ---------------------------------------------------------------------
-- p_solo_nuevas: las ventas armadas desde el libro auxiliar no pisan las del Excel de Siigo POS (que trae turno y vendedor).
drop function if exists public.bpos_siigo_importar(jsonb);
create or replace function public.bpos_siigo_importar(p_filas jsonb, p_solo_nuevas boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_malo text;
  v_distintas int;
  v_nuevas int := 0;
  v_cambiadas int := 0;
  v_clientes int := 0;
  v_res jsonb;
begin
  if p_filas is null or jsonb_typeof(p_filas) <> 'array' or jsonb_array_length(p_filas) = 0 then
    raise exception 'No hay facturas para importar.';
  end if;
  if jsonb_array_length(p_filas) > 5000 then
    raise exception 'Máximo 5.000 facturas por envío.';
  end if;
  select coalesce(nullif(btrim(x.comprobante), ''), '(sin número)') into v_malo
    from jsonb_to_recordset(p_filas) as x(comprobante text, fecha text, total numeric)
   where x.comprobante is null or upper(btrim(x.comprobante)) !~ '^[A-Z0-9]+(-[A-Z0-9]+)*-[0-9]{1,15}$'
      or coalesce(x.fecha, '') !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}' or x.total is null
   limit 1;
  if found then
    raise exception 'La factura % no tiene número, fecha o total válidos.', v_malo;
  end if;
  select count(distinct upper(btrim(x.comprobante))) into v_distintas
    from jsonb_to_recordset(p_filas) as x(comprobante text);

  with f as (
    select distinct on (upper(btrim(x.comprobante)))
           upper(btrim(x.comprobante)) as comprobante, x.turno, x.fecha::timestamptz as fecha,
           coalesce(nullif(left(regexp_replace(btrim(coalesce(x.tipo, '')), '\s+', ' ', 'g'), 60), ''), 'Factura de venta') as tipo,
           coalesce(nullif(left(regexp_replace(btrim(coalesce(x.estado, '')), '\s+', ' ', 'g'), 30), ''), 'Aprobado') as estado,
           left(public.bpos__doc(x.cliente_doc), 30) as cliente_doc,
           nullif(left(regexp_replace(btrim(coalesce(x.cliente_nombre, '')), '\s+', ' ', 'g'), 150), '') as cliente_nombre,
           nullif(left(regexp_replace(btrim(coalesce(x.vendedor, '')), '\s+', ' ', 'g'), 100), '') as vendedor,
           nullif(left(regexp_replace(btrim(coalesce(x.caja, '')), '\s+', ' ', 'g'), 60), '') as caja,
           round(coalesce(x.efectivo, 0), 2) as efectivo, round(coalesce(x.tarjetas, 0), 2) as tarjetas,
           round(coalesce(x.pagos_linea, 0), 2) as pagos_linea, round(coalesce(x.otros, 0), 2) as otros,
           round(coalesce(x.credito, 0), 2) as credito, round(coalesce(x.devoluciones, 0), 2) as devoluciones,
           round(x.total, 2) as total
      from jsonb_to_recordset(p_filas) as x(comprobante text, turno int, fecha text, tipo text, estado text, cliente_doc text,
             cliente_nombre text, vendedor text, caja text, efectivo numeric, tarjetas numeric, pagos_linea numeric,
             otros numeric, credito numeric, devoluciones numeric, total numeric)
     order by upper(btrim(x.comprobante)), x.fecha desc
  ), up as (
    insert into public.bpos_siigo_ventas as v (comprobante, prefijo, numero, turno, fecha, tipo, estado, cliente_doc,
        cliente_nombre, vendedor, caja, efectivo, tarjetas, pagos_linea, otros, credito, devoluciones, total, importado_por)
    select f.comprobante, regexp_replace(f.comprobante, '-[0-9]+$', ''), substring(f.comprobante from '([0-9]+)$')::bigint,
           f.turno, f.fecha, f.tipo, f.estado, f.cliente_doc, f.cliente_nombre, f.vendedor, f.caja,
           f.efectivo, f.tarjetas, f.pagos_linea, f.otros, f.credito, f.devoluciones, f.total, v_uid
      from f
    on conflict (comprobante) do update
       set turno = excluded.turno, fecha = excluded.fecha, tipo = excluded.tipo, estado = excluded.estado,
           cliente_doc = excluded.cliente_doc, cliente_nombre = excluded.cliente_nombre, vendedor = excluded.vendedor,
           caja = coalesce(excluded.caja, v.caja), efectivo = excluded.efectivo, tarjetas = excluded.tarjetas,
           pagos_linea = excluded.pagos_linea, otros = excluded.otros, credito = excluded.credito,
           devoluciones = excluded.devoluciones, total = excluded.total,
           importado_por = excluded.importado_por, importado_en = now()
     where not coalesce(p_solo_nuevas, false)
       and (v.turno, v.fecha, v.tipo, v.estado, v.cliente_doc, v.cliente_nombre, v.vendedor, v.efectivo, v.tarjetas,
            v.pagos_linea, v.otros, v.credito, v.devoluciones, v.total)
           is distinct from
           (excluded.turno, excluded.fecha, excluded.tipo, excluded.estado, excluded.cliente_doc, excluded.cliente_nombre,
            excluded.vendedor, excluded.efectivo, excluded.tarjetas, excluded.pagos_linea, excluded.otros, excluded.credito,
            excluded.devoluciones, excluded.total)
    returning (v.xmax = 0) as nueva
  )
  select count(*) filter (where nueva), count(*) filter (where not nueva) into v_nuevas, v_cambiadas from up;

  -- Clientes: uno por documento (el nombre de su factura más reciente); no se repite un documento que ya
  -- esté en la base, aunque allá tenga el dígito de verificación (900123456 = 900123456-7).
  with c as (
    select distinct on (doc) doc, nombre
      from (select public.bpos__doc(x.cliente_doc) as doc,
                   nullif(left(regexp_replace(btrim(coalesce(x.cliente_nombre, '')), '\s+', ' ', 'g'), 120), '') as nombre,
                   x.fecha
              from jsonb_to_recordset(p_filas) as x(cliente_doc text, cliente_nombre text, fecha text)) s
     where doc ~ '^[0-9]{5,15}(-[0-9])?$' and doc !~ '^2{8,}$' and nombre is not null
       and public.bpos__norm(nombre) not in ('consumidor final', 'cliente ejemplo')
     order by doc, fecha desc
  ), n as (
    insert into public.bpos_clientes (nombre, documento, origen, creado_por)
    select case when c.nombre = lower(c.nombre) then initcap(c.nombre) else c.nombre end, c.doc, 'siigo', v_uid
      from c
     where not exists (select 1 from public.bpos_clientes k
                        where k.documento is not null and split_part(k.documento, '-', 1) = split_part(c.doc, '-', 1))
    on conflict do nothing
    returning 1
  )
  select count(*) into v_clientes from n;

  select jsonb_build_object('recibidas', v_distintas, 'nuevas', v_nuevas, 'actualizadas', v_cambiadas,
                            'sin_cambios', v_distintas - v_nuevas - v_cambiadas, 'clientes_nuevos', v_clientes,
                            'total_facturas', count(*), 'desde', min(s.fecha), 'hasta', max(s.fecha),
                            'total', coalesce(sum(s.total), 0))
    into v_res from public.bpos_siigo_ventas s;
  perform public.bpos__aud(v_uid, 'siigo_importar', null, v_res);
  return v_res;
end $$;

-- Gastos y nómina de Siigo Nube (administrador). p_filas: [{"ref":"CC-3-12|510506|1047402559","fecha":"2026-02-15",
--   "categoria":"nomina","descripcion":"Sueldos","beneficiario":"Tania De La Hoz","valor":1423500,
--   "detalle":{"tipo":"pago","empleado":"…","documento":"…","periodo":"…"}}]
-- Quedan con medio «otro» (no salen de la caja) y la referencia de Siigo. Otra vez el mismo archivo: no duplica.
create or replace function public.bpos_siigo_importar_gastos(p_filas jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_malo text;
  v_nuevos int := 0;
  v_cambiados int := 0;
  v_n int;
  v_res jsonb;
begin
  if p_filas is null or jsonb_typeof(p_filas) <> 'array' or jsonb_array_length(p_filas) = 0 then
    raise exception 'No hay gastos para importar.';
  end if;
  if jsonb_array_length(p_filas) > 5000 then raise exception 'Máximo 5.000 gastos por envío.'; end if;
  select coalesce(nullif(btrim(x.ref), ''), '(sin referencia)') into v_malo
    from jsonb_to_recordset(p_filas) as x(ref text, fecha text, categoria text, descripcion text, valor numeric)
   where nullif(btrim(x.ref), '') is null or coalesce(x.fecha, '') !~ '^\d{4}-\d{2}-\d{2}$'
      or x.categoria is null or x.categoria not in ('nomina', 'arriendo', 'servicios', 'proveedores', 'mantenimiento', 'impuestos', 'publicidad', 'otros')
      or nullif(btrim(x.descripcion), '') is null or x.valor is null or round(x.valor) <= 0
   limit 1;
  if found then raise exception 'El gasto % no tiene fecha, categoría, descripción o valor válidos.', v_malo; end if;
  select count(distinct btrim(x.ref)) into v_n from jsonb_to_recordset(p_filas) as x(ref text);

  with f as (
    select distinct on (btrim(x.ref)) left(btrim(x.ref), 120) as ref, x.fecha::date as fecha, x.categoria,
           left(regexp_replace(btrim(x.descripcion), '\s+', ' ', 'g'), 200) as descripcion,
           nullif(left(regexp_replace(btrim(coalesce(x.beneficiario, '')), '\s+', ' ', 'g'), 120), '') as beneficiario,
           round(x.valor)::bigint as valor, case when jsonb_typeof(x.detalle) = 'object' then x.detalle end as detalle
      from jsonb_to_recordset(p_filas) as x(ref text, fecha text, categoria text, descripcion text, beneficiario text,
                                           valor numeric, detalle jsonb)
     order by btrim(x.ref)
  ), up as (
    insert into public.bpos_gastos as g (fecha, categoria, descripcion, beneficiario, valor, medio, referencia, detalle,
                                         creado_por, siigo_ref)
    select f.fecha, f.categoria, f.descripcion, f.beneficiario, f.valor, 'otro', 'Siigo ' || split_part(f.ref, '|', 1),
           f.detalle, v_uid, f.ref
      from f
    on conflict (siigo_ref) where siigo_ref is not null do update
       set fecha = excluded.fecha, categoria = excluded.categoria, descripcion = excluded.descripcion,
           beneficiario = excluded.beneficiario, valor = excluded.valor, detalle = excluded.detalle
     where (g.fecha, g.categoria, g.descripcion, g.beneficiario, g.valor, g.detalle)
           is distinct from (excluded.fecha, excluded.categoria, excluded.descripcion, excluded.beneficiario, excluded.valor, excluded.detalle)
    returning (g.xmax = 0) as nuevo
  )
  select count(*) filter (where nuevo), count(*) filter (where not nuevo) into v_nuevos, v_cambiados from up;

  v_res := jsonb_build_object('recibidos', v_n, 'nuevos', v_nuevos, 'actualizados', v_cambiados,
                              'sin_cambios', v_n - v_nuevos - v_cambiados,
                              'total_siigo', (select count(*) from public.bpos_gastos where siigo_ref is not null));
  perform public.bpos__aud(v_uid, 'siigo_importar_gastos', null, v_res);
  return v_res;
end $$;

-- Compras de Siigo Nube (administrador). p_filas: [{"ref":"FC-1-505","fecha":"2026-11-17","proveedor":"POSTOBON S.A",
--   "proveedor_nit":"890903939","factura":"FC6068-505","impuestos":0,"total":806148,"pagada":true,"vence":null,
--   "items":[{"descripcion":"Gaseosas","cantidad":1,"costo_unit":806148,"total":806148}]}]
-- Los renglones van sin producto: no suben existencias (el inventario de hoy viene de los saldos de Siigo).
-- Las no pagadas quedan a crédito, en «Por pagar». Otra vez el mismo archivo: no duplica y actualiza si se pagó.
create or replace function public.bpos_siigo_importar_compras(p_filas jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_malo text;
  v_nuevas int := 0;
  v_cambiadas int := 0;
  v_n int := 0;
  v_id uuid;
  v_ant record;
  v_items jsonb;
  v_total bigint;
  v_imp bigint;
  v_res jsonb;
  r record;
begin
  if p_filas is null or jsonb_typeof(p_filas) <> 'array' or jsonb_array_length(p_filas) = 0 then
    raise exception 'No hay compras para importar.';
  end if;
  if jsonb_array_length(p_filas) > 2000 then raise exception 'Máximo 2.000 compras por envío.'; end if;
  select coalesce(nullif(btrim(x.ref), ''), '(sin referencia)') into v_malo
    from jsonb_to_recordset(p_filas) as x(ref text, fecha text, proveedor text, total numeric, vence text)
   where nullif(btrim(x.ref), '') is null or coalesce(x.fecha, '') !~ '^\d{4}-\d{2}-\d{2}$'
      or nullif(btrim(x.proveedor), '') is null or x.total is null or round(x.total) <= 0
      or (x.vence is not null and x.vence !~ '^\d{4}-\d{2}-\d{2}$')
   limit 1;
  if found then raise exception 'La compra % no tiene fecha, proveedor o total válidos.', v_malo; end if;

  for r in
    select distinct on (btrim(x.ref)) left(btrim(x.ref), 120) as ref, x.fecha::date as fecha,
           left(regexp_replace(btrim(x.proveedor), '\s+', ' ', 'g'), 150) as proveedor,
           left(public.bpos__doc(x.proveedor_nit), 30) as nit, nullif(left(btrim(coalesce(x.factura, '')), 60), '') as factura,
           greatest(round(coalesce(x.impuestos, 0)), 0)::bigint as impuestos, round(x.total)::bigint as total,
           coalesce(x.pagada, true) as pagada, x.vence::date as vence, coalesce(x.inversion, false) as inversion,
           case when jsonb_typeof(x.items) = 'array' and jsonb_array_length(x.items) > 0 then x.items end as items
      from jsonb_to_recordset(p_filas) as x(ref text, fecha text, proveedor text, proveedor_nit text, factura text,
                                           impuestos numeric, total numeric, pagada boolean, vence text, inversion boolean, items jsonb)
     order by btrim(x.ref)
  loop
    v_n := v_n + 1;
    v_total := r.total;
    v_imp := least(r.impuestos, v_total);
    v_items := coalesce(r.items, jsonb_build_array(jsonb_build_object(
                 'descripcion', 'Factura ' || coalesce(r.factura, r.ref), 'cantidad', 1, 'costo_unit', v_total, 'total', v_total)));
    select id, fecha, proveedor, proveedor_nit, factura, impuestos, total, pagada, vence, inversion, editada_en into v_ant
      from public.bpos_compras where siigo_ref = r.ref;
    if v_ant.id is null then
      insert into public.bpos_compras (fecha, proveedor, proveedor_nit, factura, subtotal, descuento, impuestos, total, medio,
                                       pagada, vence, pagada_en, pago_medio, referencia, notas, creado_por, siigo_ref, inversion)
      values (r.fecha, r.proveedor, r.nit, r.factura, v_total - v_imp, 0, v_imp, v_total,
              case when r.pagada then 'otro' else 'credito' end, r.pagada, case when r.pagada then null else r.vence end,
              case when r.pagada then r.fecha end, case when r.pagada then 'otro' end, 'Siigo ' || r.ref, 'Importada de Siigo Nube',
              v_uid, r.ref, r.inversion)
      returning id into v_id;
      v_nuevas := v_nuevas + 1;
    elsif v_ant.editada_en is not null then
      -- Corregida en la app: Siigo solo puede marcarla pagada; lo demás queda como lo dejaron aquí.
      if r.pagada and not v_ant.pagada then
        update public.bpos_compras
           set pagada = true, vence = null, pagada_en = coalesce(pagada_en, fecha), pago_medio = 'otro',
               medio = case when medio = 'credito' then 'otro' else medio end
         where id = v_ant.id;
        v_cambiadas := v_cambiadas + 1;
      end if;
      continue;
    elsif (v_ant.fecha, v_ant.proveedor, v_ant.proveedor_nit, v_ant.factura, v_ant.impuestos, v_ant.total, v_ant.pagada, v_ant.vence, v_ant.inversion)
          is distinct from (r.fecha, r.proveedor, r.nit, r.factura, v_imp, v_total, r.pagada or v_ant.pagada,
                            case when r.pagada or v_ant.pagada then null else r.vence end, r.inversion) then
      v_id := v_ant.id;
      update public.bpos_compras
         set fecha = r.fecha, proveedor = r.proveedor, proveedor_nit = r.nit, factura = r.factura, subtotal = v_total - v_imp,
             impuestos = v_imp, total = v_total, inversion = r.inversion,
             medio = case when r.pagada and medio = 'credito' and pago_medio is null then 'otro' else medio end,
             pagada = r.pagada or pagada, vence = case when r.pagada or pagada then vence else r.vence end,
             pagada_en = case when r.pagada and not pagada then coalesce(pagada_en, r.fecha) else pagada_en end,
             pago_medio = case when r.pagada and not pagada then 'otro' else pago_medio end
       where id = v_id;
      delete from public.bpos_compras_items where compra_id = v_id;
      v_cambiadas := v_cambiadas + 1;
    else
      continue;
    end if;
    insert into public.bpos_compras_items (compra_id, descripcion, cantidad, empaque, costo_unit, total, orden)
    select v_id, left(coalesce(nullif(btrim(i->>'descripcion'), ''), 'Compra'), 200),
           greatest(coalesce((i->>'cantidad')::numeric, 1), 0.0001), 1,
           greatest(round(coalesce((i->>'costo_unit')::numeric, 0)), 0)::bigint,
           greatest(round(coalesce((i->>'total')::numeric, 0)), 0)::bigint, o
      from jsonb_array_elements(v_items) with ordinality as e(i, o);
  end loop;

  v_res := jsonb_build_object('recibidas', v_n, 'nuevas', v_nuevas, 'actualizadas', v_cambiadas,
                              'sin_cambios', v_n - v_nuevas - v_cambiadas,
                              'por_pagar', (select count(*) from public.bpos_compras where siigo_ref is not null and not anulado and not pagada),
                              'total_siigo', (select count(*) from public.bpos_compras where siigo_ref is not null));
  perform public.bpos__aud(v_uid, 'siigo_importar_compras', null, v_res);
  return v_res;
end $$;

-- Contabilidad por factura (administrador). p_filas: [{"comprobante":"FV-4-12993","fecha":"2026-12-06","base_productos":0,
--   "base_servicios":11111.11,"inc":0,"iva":0,"propina":888.89,"descuentos":0}]
create or replace function public.bpos_siigo_importar_contable(p_filas jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_malo text;
  v_n int;
  v_res jsonb;
begin
  if p_filas is null or jsonb_typeof(p_filas) <> 'array' or jsonb_array_length(p_filas) = 0 then
    raise exception 'No hay datos contables para importar.';
  end if;
  if jsonb_array_length(p_filas) > 5000 then raise exception 'Máximo 5.000 facturas por envío.'; end if;
  select coalesce(nullif(btrim(x.comprobante), ''), '(sin número)') into v_malo
    from jsonb_to_recordset(p_filas) as x(comprobante text, fecha text)
   where nullif(btrim(x.comprobante), '') is null or coalesce(x.fecha, '') !~ '^\d{4}-\d{2}-\d{2}$'
   limit 1;
  if found then raise exception 'La factura % no tiene número o fecha válidos.', v_malo; end if;
  insert into public.bpos_siigo_contable as c (comprobante, fecha, base_productos, base_servicios, inc, iva, propina, descuentos)
  select distinct on (upper(btrim(x.comprobante))) upper(btrim(x.comprobante)), x.fecha::date,
         round(coalesce(x.base_productos, 0), 2), round(coalesce(x.base_servicios, 0), 2), round(coalesce(x.inc, 0), 2),
         round(coalesce(x.iva, 0), 2), round(coalesce(x.propina, 0), 2), round(coalesce(x.descuentos, 0), 2)
    from jsonb_to_recordset(p_filas) as x(comprobante text, fecha text, base_productos numeric, base_servicios numeric,
                                         inc numeric, iva numeric, propina numeric, descuentos numeric)
   order by upper(btrim(x.comprobante))
  on conflict (comprobante) do update
     set fecha = excluded.fecha, base_productos = excluded.base_productos, base_servicios = excluded.base_servicios,
         inc = excluded.inc, iva = excluded.iva, propina = excluded.propina, descuentos = excluded.descuentos, importado_en = now();
  get diagnostics v_n = row_count;
  v_res := jsonb_build_object('guardadas', v_n, 'total', (select count(*) from public.bpos_siigo_contable));
  perform public.bpos__aud(v_uid, 'siigo_importar_contable', null, v_res);
  return v_res;
end $$;

-- Clientes de Siigo Nube (administrador). p_filas: [{"documento":"901742346","nombre":"ADOS GRUPO…","telefono":"3001234567"}]
-- No repite documentos (con o sin dígito de verificación) ni teléfonos que ya tenga otro cliente.
create or replace function public.bpos_siigo_importar_clientes(p_filas jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_doc text;
  v_tel text;
  v_nombre text;
  v_nuevos int := 0;
  v_ya int := 0;
  r record;
begin
  if p_filas is null or jsonb_typeof(p_filas) <> 'array' then raise exception 'Formato inválido.'; end if;
  if jsonb_array_length(p_filas) > 5000 then raise exception 'Máximo 5.000 clientes por envío.'; end if;
  for r in select * from jsonb_to_recordset(p_filas) as x(documento text, nombre text, telefono text, email text) loop
    v_doc := left(public.bpos__doc(r.documento), 30);
    v_nombre := nullif(left(regexp_replace(btrim(coalesce(r.nombre, '')), '\s+', ' ', 'g'), 120), '');
    continue when v_doc is null or v_doc !~ '^[0-9]{5,15}(-[0-9])?$' or v_doc ~ '^2{6,}$' or v_nombre is null;
    if exists (select 1 from public.bpos_clientes k where k.documento is not null
                and split_part(k.documento, '-', 1) = split_part(v_doc, '-', 1)) then
      v_ya := v_ya + 1;
      continue;
    end if;
    v_tel := public.bpos__tel(r.telefono);
    if v_tel is not null and exists (select 1 from public.bpos_clientes where telefono = v_tel) then v_tel := null; end if;
    insert into public.bpos_clientes (nombre, documento, telefono, email, origen, creado_por)
    values (case when v_nombre = lower(v_nombre) then initcap(v_nombre) else v_nombre end, v_doc, v_tel,
            nullif(lower(btrim(coalesce(r.email, ''))), ''), 'siigo', v_uid)
    on conflict do nothing;
    if found then v_nuevos := v_nuevos + 1; end if;
  end loop;
  perform public.bpos__aud(v_uid, 'siigo_importar_clientes', null, jsonb_build_object('nuevos', v_nuevos, 'ya_estaban', v_ya));
  return jsonb_build_object('nuevos', v_nuevos, 'ya_estaban', v_ya, 'total', (select count(*) from public.bpos_clientes));
end $$;

-- Al pasar el catálogo real de Siigo, los productos de ejemplo de la app se desactivan (los que nunca se vendieron
-- ni se compraron). Quedan «Alquiler de cancha» (las canchas por franja), «Otro (precio libre)» y el tubo ODEA.
create or replace function public.bpos_siigo_desactivar_ejemplo()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_n int;
begin
  update public.bpos_productos p set activo = false, actualizado_en = now()
   where p.activo and p.codigo in ('BAR-001', 'BAR-002', 'BAR-003', 'BAR-010', 'BAR-011', 'BAR-012', 'BAR-013', 'BAR-014',
                                   'BAR-020', 'BAR-021', 'BAR-022', 'CAF-001', 'CAF-002', 'CAF-003', 'CAF-010', 'CAF-011',
                                   'CAF-012', 'CAF-013', 'CAN-010', 'CAN-011', 'CAN-020', 'TIE-002', 'TIE-010')
     and not exists (select 1 from public.bpos_items i where i.producto_id = p.id)
     and not exists (select 1 from public.bpos_compras_items i where i.producto_id = p.id);
  get diagnostics v_n = row_count;
  perform public.bpos__aud(v_uid, 'siigo_desactivar_ejemplo', null, jsonb_build_object('desactivados', v_n));
  return jsonb_build_object('desactivados', v_n);
end $$;

-- Reporte del histórico: totales, por tipo, mes, día, turno y vendedor (fechas de Bogotá; sin fechas = todo).
-- Los turnos se arman con las facturas: «desde» y «hasta» son la primera y la última venta del turno.
create or replace function public.bpos_siigo_reporte(p_desde date default null, p_hasta date default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_res jsonb;
begin
  with v as (
    -- El día es el de la contabilidad de Siigo cuando la hay (así cuadra con Siigo Nube); si no, el de Siigo POS.
    select * from (
      select s.*, coalesce(c.fecha, (s.fecha at time zone 'America/Bogota')::date) as dia, c.comprobante is not null as con_contable,
             coalesce(c.inc, 0) as inc, coalesce(c.iva, 0) as iva, coalesce(c.propina, 0) as propina,
             coalesce(c.base_productos, 0) as base_productos, coalesce(c.base_servicios, 0) as base_servicios
        from public.bpos_siigo_ventas s
        left join public.bpos_siigo_contable c on c.comprobante = s.comprobante) x
     where (p_desde is null or x.dia >= p_desde) and (p_hasta is null or x.dia <= p_hasta)
  ), tv as (
    select turno, jsonb_agg(vendedor order by n desc, vendedor) as vendedores
      from (select turno, coalesce(vendedor, 'Sin vendedor') as vendedor, count(*) as n from v group by 1, 2) x
     group by turno
  )
  select jsonb_build_object(
    'facturas', count(*), 'total', coalesce(sum(v.total), 0),
    'efectivo', coalesce(sum(v.efectivo), 0), 'tarjetas', coalesce(sum(v.tarjetas), 0),
    'pagos_linea', coalesce(sum(v.pagos_linea), 0), 'otros', coalesce(sum(v.otros), 0),
    'credito', coalesce(sum(v.credito), 0), 'devoluciones', coalesce(sum(v.devoluciones), 0),
    'turnos', count(distinct v.turno), 'desde', min(v.fecha), 'hasta', max(v.fecha),
    'con_contable', count(*) filter (where v.con_contable), 'inc', coalesce(sum(v.inc), 0), 'iva', coalesce(sum(v.iva), 0),
    'propinas', coalesce(sum(v.propina), 0), 'base_productos', coalesce(sum(v.base_productos), 0),
    'base_servicios', coalesce(sum(v.base_servicios), 0),
    'sin_impuestos', coalesce(sum(v.total - v.propina - v.inc - v.iva) filter (where v.con_contable), 0),
    'por_tipo', (select coalesce(jsonb_agg(to_jsonb(x) order by x.facturas desc), '[]'::jsonb)
                   from (select tipo, estado, count(*) as facturas, sum(total) as total from v group by 1, 2) x),
    'por_mes', (select coalesce(jsonb_agg(to_jsonb(x) order by x.mes), '[]'::jsonb)
                  from (select date_trunc('month', dia)::date as mes, count(*) as facturas, sum(total) as total,
                               sum(efectivo) as efectivo, sum(tarjetas) as tarjetas, sum(pagos_linea) as pagos_linea,
                               sum(otros) as otros, sum(credito) as credito, count(distinct turno) as turnos,
                               sum(inc + iva) as impuestos, sum(propina) as propinas,
                               sum(total - propina - inc - iva) filter (where con_contable) as sin_impuestos
                          from v group by 1) x),
    'por_dia', (select coalesce(jsonb_agg(to_jsonb(x) order by x.dia desc), '[]'::jsonb)
                  from (select dia, count(*) as facturas, sum(total) as total, sum(efectivo) as efectivo,
                               sum(tarjetas) as tarjetas, sum(pagos_linea) as pagos_linea, sum(otros) as otros,
                               sum(credito) as credito
                          from v group by 1) x),
    'por_turno', (select coalesce(jsonb_agg(to_jsonb(x) order by x.turno desc nulls last), '[]'::jsonb)
                    from (select v2.turno, min(v2.fecha) as desde, max(v2.fecha) as hasta, count(*) as facturas,
                                 sum(v2.total) as total, sum(v2.efectivo) as efectivo, sum(v2.tarjetas) as tarjetas,
                                 sum(v2.pagos_linea) as pagos_linea, sum(v2.otros) as otros, sum(v2.credito) as credito,
                                 (select tv.vendedores from tv where tv.turno is not distinct from v2.turno) as vendedores
                            from v v2 group by v2.turno) x),
    'por_vendedor', (select coalesce(jsonb_agg(to_jsonb(x) order by x.total desc), '[]'::jsonb)
                       from (select coalesce(vendedor, 'Sin vendedor') as vendedor, count(*) as facturas, sum(total) as total,
                                    count(distinct turno) as turnos, min(fecha) as desde, max(fecha) as hasta
                               from v group by 1) x))
    into v_res
    from v;
  return v_res || (select jsonb_build_object('hay_datos', count(*) > 0, 'total_facturas', count(*),
                                             'primera', min(fecha), 'ultima', max(fecha), 'importado_en', max(importado_en))
                     from public.bpos_siigo_ventas);
end $$;

-- Facturas del histórico, de la más reciente a la más vieja. p_q busca por número de factura (12993 o FV-4-12993),
-- documento o nombre del cliente y vendedor. Devuelve cuántas hay y la suma, y hasta p_limite filas.
create or replace function public.bpos_siigo_facturas(
  p_q text default null, p_desde date default null, p_hasta date default null, p_turno int default null,
  p_limite int default 200)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_q text := nullif(upper(btrim(coalesce(p_q, ''))), '');
  v_n text := public.bpos__norm(btrim(coalesce(p_q, '')));
  v_lim int := least(greatest(coalesce(p_limite, 200), 1), 20000);
  v_res jsonb;
begin
  with v as (
    select s.*
      from public.bpos_siigo_ventas s
     where (p_desde is null or s.fecha >= p_desde::timestamp at time zone 'America/Bogota')
       and (p_hasta is null or s.fecha < (p_hasta + 1)::timestamp at time zone 'America/Bogota')
       and (p_turno is null or s.turno = p_turno)
       and (v_q is null
            or (v_q ~ '^[0-9]{1,18}$' and (s.numero::text = v_q or strpos(coalesce(s.cliente_doc, ''), v_q) = 1))
            or (v_q !~ '^[0-9]+$' and (strpos(s.comprobante, v_q) > 0
                                        or strpos(public.bpos__norm(s.cliente_nombre), v_n) > 0
                                        or strpos(public.bpos__norm(s.vendedor), v_n) > 0)))
  )
  select jsonb_build_object(
           'encontradas', count(*), 'total', coalesce(sum(v.total), 0),
           'filas', coalesce((select jsonb_agg(to_jsonb(f) - 'importado_por' - 'importado_en' - 'prefijo' - 'caja' order by f.fecha desc, f.numero desc)
                                from (select * from v order by fecha desc, numero desc limit v_lim) f), '[]'::jsonb))
    into v_res
    from v;
  return v_res;
end $$;

-- ---------------------------------------------------------------------
-- Facturas recibidas en la DIAN (v10): el administrador sube el listado de «Documentos recibidos»; se revisa contra
-- lo ya registrado y solo se guarda lo nuevo. Nunca mueve la caja ni el inventario.
-- ---------------------------------------------------------------------
-- NIT solo con dígitos.
create or replace function public.bpos__nit(p text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select regexp_replace(coalesce(p, ''), '\D', '', 'g')
$$;
drop function if exists public.bpos__mismo_nit(text, text);

-- Documentos de la DIAN tal como llegan del navegador, limpios.
create or replace function public.bpos__dian_entrada(p_docs jsonb)
returns table (ord bigint, cufe text, tipo text, numero text, folio text, fecha date, nit text, nombre text, iva bigint, total bigint)
language sql stable set search_path = public, pg_temp as $$
  select x.ord, lower(btrim(coalesce(x.e->>'cufe', ''))),
         case when x.e->>'tipo' in ('factura', 'equivalente', 'nota_credito', 'nota_debito') then x.e->>'tipo' else 'factura' end,
         left(nullif(btrim(x.e->>'numero'), ''), 60),
         ltrim(regexp_replace(coalesce(x.e->>'folio', ''), '\D', '', 'g'), '0'),
         case when x.e->>'fecha' ~ '^\d{4}-\d{2}-\d{2}$' then (x.e->>'fecha')::date end,
         public.bpos__nit(x.e->>'nit'),
         left(regexp_replace(btrim(coalesce(x.e->>'nombre', '')), '\s+', ' ', 'g'), 150),
         greatest(round(case when x.e->>'iva' ~ '^-?\d+(\.\d+)?$' then (x.e->>'iva')::numeric else 0 end), 0)::bigint,
         round(case when x.e->>'total' ~ '^-?\d+(\.\d+)?$' then abs((x.e->>'total')::numeric) else 0 end)::bigint
    from jsonb_array_elements(p_docs) with ordinality as x(e, ord)
$$;

-- Compras y gastos sin anular que todavía no tienen una factura de la DIAN. Lo de Siigo se agrupa por documento y
-- proveedor: una factura que Siigo partió en una compra y varios gastos cuenta entera.
create or replace function public.bpos__dian_candidatos()
returns table (grupo text, ids uuid[], tipo text, etiqueta text, fecha date, total numeric, nit text, nombre text, numeros text)
language sql stable security definer set search_path = public, pg_temp as $$
  with base as (
    select c.id, 'compra'::text as tipo, 'Compra N° ' || c.numero as etiqueta, c.fecha, c.total::numeric as total,
           public.bpos__nit(c.proveedor_nit) as nit, c.proveedor as nombre,
           coalesce(c.factura, '') || ' ' || coalesce(c.referencia, '') as numeros,
           case when c.siigo_ref is not null then 's:' || split_part(c.siigo_ref, '|', 1) || '|' || public.bpos__nit(split_part(c.siigo_ref, '|', 2))
                else c.id::text end as grupo
      from public.bpos_compras c where not c.anulado
    union all
    select g.id, 'gasto', 'Gasto: ' || g.descripcion, g.fecha, g.valor::numeric,
           public.bpos__nit(coalesce(nullif(split_part(g.siigo_ref, '|', 3), ''), g.nit)), g.beneficiario,
           coalesce(g.referencia, '') || ' ' || g.descripcion,
           case when g.siigo_ref is not null then 's:' || split_part(g.siigo_ref, '|', 1) || '|' || public.bpos__nit(split_part(g.siigo_ref, '|', 3))
                else g.id::text end
      from public.bpos_gastos g where not g.anulado
  ), grupos as (
    select b.grupo, array_agg(b.id order by b.tipo, b.fecha, b.id) as ids, min(b.tipo) as tipo,
           left(string_agg(distinct b.etiqueta, ' + '), 200) as etiqueta, min(b.fecha) as fecha, sum(b.total) as total,
           max(b.nit) as nit, min(b.nombre) as nombre, string_agg(b.numeros, ' ') as numeros
      from base b group by b.grupo
  )
  select g.* from grupos g
   where not exists (select 1 from public.bpos_dian_documentos d where d.vinculos && g.ids)
$$;

-- Para cada documento de la DIAN, la compra o gasto que ya lo tiene (o puede tenerlo), de la coincidencia más segura a la
-- menos: 1 mismo proveedor, número (o sus últimos 4 dígitos) y valor; 2 mismo proveedor y número con otro valor; 3 mismo
-- proveedor y valor, fecha cercana (hasta 60 días después en lo registrado); 4 registrado sin NIT con el mismo valor y fecha cercana. Cada documento y cada compra o gasto se usa una vez.
-- Los NIT se cruzan por igualdad (con y sin dígito de verificación) para que sea rápido con miles de documentos.
create or replace function public.bpos__dian_coincidencias(p_docs jsonb)
returns table (ord bigint, nivel int, grupo text, ids uuid[], tipo text, etiqueta text, fecha date, total numeric, nombre text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  m record;
  v_ords bigint[] := '{}';
  v_grupos text[] := '{}';
begin
  for m in
    with d as (
      select e.ord, e.folio, e.fecha, e.nit, e.total from public.bpos__dian_entrada(p_docs) e
       where e.cufe <> '' and e.fecha is not null and e.tipo <> 'nota_credito'
         and not exists (select 1 from public.bpos_dian_documentos r where r.cufe = e.cufe)
    ), k as materialized (
      select * from public.bpos__dian_candidatos()
    ), dk as (
      select d.ord, d.nit as clave, false as recortado from d where d.nit <> ''
      union all select d.ord, left(d.nit, -1), true from d where length(d.nit) >= 6
    ), kk as (
      select k.grupo, k.nit as clave, false as recortado from k where k.nit <> ''
      union all select k.grupo, left(k.nit, -1), true from k where length(k.nit) >= 6
    ), pares as (
      select distinct dk.ord, kk.grupo from dk join kk on kk.clave = dk.clave and not (dk.recortado and kk.recortado)
    ), con_nit as (
      select d.ord, k.grupo, k.ids, k.tipo, k.etiqueta, k.fecha, k.total, k.nombre,
             case when length(d.folio) >= 3 and k.numeros ~ ('(^|[^0-9])0*' || d.folio || '([^0-9]|$)')
                    then case when abs(k.total - d.total) <= greatest(100, d.total * 0.02) then 1 else 2 end
                  -- Siigo guarda la factura del proveedor con sus últimos 4 dígitos («FC7538-500» por CG081517538).
                  when length(d.folio) > 4 and k.numeros ~ ('(^|[^0-9])' || right(d.folio, 4) || '([^0-9]|$)')
                       and (abs(k.total - d.total) <= greatest(100, d.total * 0.02) or (k.fecha - d.fecha) between -20 and 60)
                    then case when abs(k.total - d.total) <= greatest(100, d.total * 0.02) then 1 else 2 end
                  -- Siigo fecha la compra el día que se digitó: puede ser semanas después de la factura.
                  when abs(k.total - d.total) <= greatest(100, d.total * 0.0005) and (k.fecha - d.fecha) between -20 and 60 then 3 end as nivel,
             abs(k.total - d.total) as dt, abs(k.fecha - d.fecha) as df
        from pares p join d on d.ord = p.ord join k on k.grupo = p.grupo
    ), sin_nit as (
      select d.ord, k.grupo, k.ids, k.tipo, k.etiqueta, k.fecha, k.total, k.nombre, 4 as nivel,
             abs(k.total - d.total) as dt, abs(k.fecha - d.fecha) as df
        from d join k on k.nit = '' and k.total between d.total - 100 and d.total + 100 and abs(k.fecha - d.fecha) <= 10
    )
    select x.* from (select * from con_nit c where c.nivel is not null union all select * from sin_nit) x
     order by x.nivel, x.dt, x.df, x.ord
  loop
    continue when m.ord = any(v_ords) or m.grupo = any(v_grupos);
    v_ords := v_ords || m.ord;
    v_grupos := v_grupos || m.grupo;
    ord := m.ord; nivel := m.nivel; grupo := m.grupo; ids := m.ids; tipo := m.tipo;
    etiqueta := m.etiqueta; fecha := m.fecha; total := m.total; nombre := m.nombre;
    return next;
  end loop;
end $$;

-- Revisa un listado de la DIAN sin guardar nada (administrador).
-- p_docs: [{"cufe","tipo":"factura|equivalente|nota_credito|nota_debito","numero","folio","fecha","nit","nombre","iva","total"}]
-- Cada documento sale con su estado: registrada (mismo CUFE ya cargado, o mismo proveedor, número y valor), posible (hay que
-- confirmar), nueva, ignorada, nota (nota crédito) o error. A las nuevas se les sugiere destino (compra si al proveedor ya
-- se le registran compras) y categoría (la de sus gastos anteriores).
create or replace function public.bpos_dian_revisar(p_docs jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_match jsonb;
begin
  if p_docs is null or jsonb_typeof(p_docs) <> 'array' then raise exception 'Revisa el listado de la DIAN.'; end if;
  if jsonb_array_length(p_docs) > 3000 then raise exception 'Son más de 3.000 documentos: descarga el listado de la DIAN por meses.'; end if;
  select coalesce(jsonb_object_agg(c.ord::text, jsonb_build_object('nivel', c.nivel,
           'coincide', jsonb_build_object('ids', to_jsonb(c.ids), 'tipo', c.tipo, 'etiqueta', c.etiqueta,
                                          'fecha', c.fecha, 'total', c.total, 'nombre', c.nombre))), '{}'::jsonb)
    into v_match from public.bpos__dian_coincidencias(p_docs) c;

  return jsonb_build_object('docs', coalesce((
    with cn as (
      select distinct regexp_replace(c.proveedor_nit, '\D', '', 'g') as nit
        from public.bpos_compras c where not c.anulado and c.proveedor_nit is not null
    ), gc as (
      select z.nit, z.categoria from (
        select regexp_replace(coalesce(nullif(split_part(g.siigo_ref, '|', 3), ''), g.nit, ''), '\D', '', 'g') as nit, g.categoria,
               row_number() over (partition by regexp_replace(coalesce(nullif(split_part(g.siigo_ref, '|', 3), ''), g.nit, ''), '\D', '', 'g')
                                  order by count(*) desc, g.categoria) as rn
          from public.bpos_gastos g where not g.anulado and g.categoria <> 'nomina'
         group by 1, 2) z
       where z.rn = 1 and z.nit <> ''
    ), x as (
      select d.ord, d.cufe, r.estado as reg_estado,
             case when d.cufe = '' or d.fecha is null then 'error'
                  when r.estado = 'ignorada' then 'ignorada'
                  when r.vigente then 'registrada'
                  when d.tipo = 'nota_credito' then 'nota'
                  when (v_match->(d.ord::text)->>'nivel')::int = 1 then 'registrada'
                  when v_match ? d.ord::text then 'posible'
                  else 'nueva' end as estado,
             d.nit in (select cn.nit from cn) as con_compras,
             gc.categoria
        from public.bpos__dian_entrada(p_docs) d
        left join gc on gc.nit = d.nit
        left join lateral (
          select r0.estado, exists (select 1 from public.bpos_compras c where c.id = any(r0.vinculos) and not c.anulado
                                    union all
                                    select 1 from public.bpos_gastos g where g.id = any(r0.vinculos) and not g.anulado) as vigente
            from public.bpos_dian_documentos r0 where r0.cufe = d.cufe
        ) r on true
    )
    select jsonb_agg(jsonb_build_object(
             'ord', x.ord, 'cufe', x.cufe, 'estado', x.estado,
             'motivo', case x.estado
                         when 'error' then 'No trae CUFE o fecha.'
                         when 'ignorada' then 'La marcaste para no registrar.'
                         when 'registrada' then case when x.reg_estado = 'vinculada' then 'Ya estaba registrada.'
                                                     when x.reg_estado is not null then 'Ya se cargó desde la DIAN.'
                                                     else 'Mismo proveedor, número y valor.' end
                         when 'nota' then 'Nota crédito: corrige o anula a mano la factura que afecta.'
                         when 'posible' then case (v_match->(x.ord::text)->>'nivel')::int
                                               when 2 then 'Mismo proveedor y número, pero otro valor.'
                                               when 3 then 'Mismo proveedor y valor, fecha cercana.'
                                               else 'Mismo valor y fecha cercana (sin NIT registrado).' end
                         else case when x.reg_estado is not null then 'La habías registrado y la anularon.' end end,
             'coincide', v_match->(x.ord::text)->'coincide',
             'destino', case when x.estado in ('nueva', 'posible') then case when x.con_compras then 'compra' else 'gasto' end end,
             'categoria', case when x.estado in ('nueva', 'posible') then x.categoria end) order by x.ord)
      from x), '[]'::jsonb));
end $$;

-- Registra lo elegido de un listado de la DIAN (administrador). p_docs: los mismos documentos con
--   "accion": "gasto" | "compra" | "vincular" | "ignorar", "categoria" (gasto) e "ids" (vincular: la compra o los gastos que ya estaban).
-- p_medio: cómo se pagaron (transferencia, efectivo fuera de la caja, tarjeta u otro). p_por_pagar: las compras quedan por pagar
-- (los gastos siempre van pagados). Un CUFE ya registrado, vinculado o ignorado no se vuelve a guardar.
create or replace function public.bpos_dian_registrar(p_docs jsonb, p_medio text default 'transferencia', p_por_pagar boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  r record;
  v_reg record;
  v_id uuid;
  v_ids uuid[];
  v_nombre text;
  v_gastos int := 0;
  v_compras int := 0;
  v_vinc int := 0;
  v_ign int := 0;
  v_ya int := 0;
  v_valor bigint := 0;
  v_res jsonb;
  v_ya_esta jsonb;
begin
  if p_docs is null or jsonb_typeof(p_docs) <> 'array' or jsonb_array_length(p_docs) = 0 then
    raise exception 'No hay facturas para registrar.';
  end if;
  if jsonb_array_length(p_docs) > 3000 then raise exception 'Son más de 3.000 documentos: hazlo por meses.'; end if;
  if coalesce(p_medio, '') not in ('transferencia', 'efectivo', 'tarjeta', 'otro') then
    raise exception 'Elige cómo se pagaron: transferencia, efectivo, tarjeta u otro.';
  end if;
  -- Las que ya estaban (mismo proveedor, número y valor): se vinculan en vez de guardarlas otra vez.
  select coalesce(jsonb_object_agg(c.ord::text, to_jsonb(c.ids)), '{}'::jsonb) into v_ya_esta
    from public.bpos__dian_coincidencias(p_docs) c where c.nivel = 1;
  for r in
    select d.*, x.e->>'accion' as accion, x.e->>'categoria' as categoria, x.e->'ids' as ids
      from public.bpos__dian_entrada(p_docs) d
      join jsonb_array_elements(p_docs) with ordinality as x(e, ord) on x.ord = d.ord
     order by d.ord
  loop
    if r.cufe = '' or r.fecha is null then raise exception 'Hay un documento sin CUFE o sin fecha.'; end if;
    if coalesce(r.accion, '') not in ('gasto', 'compra', 'vincular', 'ignorar') then
      raise exception 'Elige qué hacer con la factura %.', coalesce(r.numero, left(r.cufe, 12));
    end if;
    if r.fecha > v_hoy then raise exception 'La factura % tiene fecha futura.', coalesce(r.numero, left(r.cufe, 12)); end if;
    select r0.estado, exists (select 1 from public.bpos_compras c where c.id = any(r0.vinculos) and not c.anulado
                              union all
                              select 1 from public.bpos_gastos g where g.id = any(r0.vinculos) and not g.anulado) as vigente
      into v_reg from public.bpos_dian_documentos r0 where r0.cufe = r.cufe;
    if found and (v_reg.estado = 'ignorada' or v_reg.vigente) then
      v_ya := v_ya + 1;
      continue;
    end if;
    -- La habían registrado y la anularon: se puede registrar otra vez.
    delete from public.bpos_dian_documentos where cufe = r.cufe;
    v_nombre := coalesce(nullif(r.nombre, ''), 'NIT ' || nullif(r.nit, ''), 'Proveedor sin nombre');

    if r.accion = 'ignorar' then
      insert into public.bpos_dian_documentos (cufe, tipo, numero, fecha, nit, nombre, iva, total, estado, creado_por)
      values (r.cufe, r.tipo, r.numero, r.fecha, nullif(r.nit, ''), nullif(r.nombre, ''), r.iva, r.total, 'ignorada', v_uid);
      v_ign := v_ign + 1;
      continue;
    end if;

    if r.accion = 'vincular' then
      if jsonb_typeof(r.ids) <> 'array' or jsonb_array_length(r.ids) = 0
         or exists (select 1 from jsonb_array_elements_text(r.ids) i
                     where i !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
        raise exception 'Falta la compra o el gasto que corresponde a la factura %.', coalesce(r.numero, left(r.cufe, 12));
      end if;
      select array_agg(distinct i::uuid) into v_ids from jsonb_array_elements_text(r.ids) i;
      if exists (select 1 from unnest(v_ids) u
                  where not exists (select 1 from public.bpos_compras c where c.id = u and not c.anulado)
                    and not exists (select 1 from public.bpos_gastos g where g.id = u and not g.anulado)) then
        raise exception 'La compra o el gasto de la factura % ya no existe o está anulado.', coalesce(r.numero, left(r.cufe, 12));
      end if;
      if exists (select 1 from public.bpos_dian_documentos d where d.vinculos && v_ids) then
        raise exception 'La compra o el gasto de la factura % ya tiene otra factura de la DIAN.', coalesce(r.numero, left(r.cufe, 12));
      end if;
      insert into public.bpos_dian_documentos (cufe, tipo, numero, fecha, nit, nombre, iva, total, estado, vinculos, creado_por)
      values (r.cufe, r.tipo, r.numero, r.fecha, nullif(r.nit, ''), nullif(r.nombre, ''), r.iva, r.total, 'vinculada', v_ids, v_uid);
      -- Lo que se hizo a mano sin NIT queda con el NIT de la DIAN, para encontrarlo la próxima vez.
      update public.bpos_gastos set nit = r.nit where id = any(v_ids) and nit is null and siigo_ref is null and r.nit <> '';
      v_vinc := v_vinc + 1;
      continue;
    end if;

    if r.tipo = 'nota_credito' then
      raise exception 'La nota crédito % no se registra sola: corrige o anula la factura que afecta.', coalesce(r.numero, left(r.cufe, 12));
    end if;
    if r.total <= 0 then raise exception 'La factura % no tiene valor.', coalesce(r.numero, left(r.cufe, 12)); end if;
    v_ids := case when v_ya_esta ? r.ord::text
                  then array(select jsonb_array_elements_text(v_ya_esta->(r.ord::text))::uuid) end;
    if v_ids is not null and not exists (select 1 from public.bpos_dian_documentos d where d.vinculos && v_ids) then
      insert into public.bpos_dian_documentos (cufe, tipo, numero, fecha, nit, nombre, iva, total, estado, vinculos, creado_por)
      values (r.cufe, r.tipo, r.numero, r.fecha, nullif(r.nit, ''), nullif(r.nombre, ''), r.iva, r.total, 'vinculada', v_ids, v_uid);
      v_ya := v_ya + 1;
      continue;
    end if;

    if r.accion = 'gasto' then
      if coalesce(r.categoria, '') not in ('arriendo', 'servicios', 'proveedores', 'mantenimiento', 'impuestos', 'publicidad', 'otros') then
        raise exception 'Elige la categoría del gasto de la factura %.', coalesce(r.numero, left(r.cufe, 12));
      end if;
      insert into public.bpos_gastos (fecha, categoria, descripcion, beneficiario, nit, valor, medio, referencia, creado_por, detalle)
      values (r.fecha, r.categoria, left('Factura ' || coalesce(r.numero, 's/n') || ' · ' || v_nombre, 200), left(v_nombre, 150),
              nullif(r.nit, ''), r.total, p_medio, 'DIAN ' || coalesce(r.numero, left(r.cufe, 12)), v_uid,
              jsonb_build_object('origen', 'DIAN', 'cufe', r.cufe, 'iva', r.iva))
      returning id into v_id;
      v_gastos := v_gastos + 1;
    else
      insert into public.bpos_compras (fecha, proveedor, proveedor_nit, factura, subtotal, descuento, impuestos, total, medio,
                                       pagada, pagada_en, pago_medio, referencia, notas, creado_por)
      values (r.fecha, left(v_nombre, 150), nullif(r.nit, ''), r.numero, r.total - least(r.iva, r.total), 0, least(r.iva, r.total), r.total,
              case when p_por_pagar then 'credito' else p_medio end, not p_por_pagar,
              case when not p_por_pagar then r.fecha end, case when not p_por_pagar then p_medio end,
              'DIAN', 'Importada de la DIAN · CUFE ' || left(r.cufe, 16) || '…', v_uid)
      returning id into v_id;
      insert into public.bpos_compras_items (compra_id, descripcion, cantidad, empaque, costo_unit, total, orden)
      values (v_id, left('Factura ' || coalesce(r.numero, 's/n'), 200), 1, 1, r.total, r.total, 1);
      v_compras := v_compras + 1;
    end if;
    insert into public.bpos_dian_documentos (cufe, tipo, numero, fecha, nit, nombre, iva, total, estado, vinculos, creado_por)
    values (r.cufe, r.tipo, r.numero, r.fecha, nullif(r.nit, ''), nullif(r.nombre, ''), r.iva, r.total, 'registrada', array[v_id], v_uid);
    v_valor := v_valor + r.total;
  end loop;

  v_res := jsonb_build_object('gastos', v_gastos, 'compras', v_compras, 'vinculadas', v_vinc, 'ignoradas', v_ign,
                              'ya_estaban', v_ya, 'valor', v_valor);
  perform public.bpos__aud(v_uid, 'dian_registrar', null, v_res);
  return v_res;
end $$;

-- Conexión del correo de facturas. El script de Google genera su propia clave y la manda una vez con
-- bpos_dian_correo_solicitar (sin sesión); queda pendiente 30 minutos con un código de 6 letras que el script
-- muestra. El administrador compara el código y lo aprueba con bpos_dian_correo_aprobar.
drop function if exists public.bpos_dian_correo_conectar();

create or replace function public.bpos_dian_correo_solicitar(p_clave text, p_cuenta text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_hash bytea;
  v_codigo text;
begin
  if coalesce(p_clave, '') !~ '^[0-9a-f]{64,200}$' then raise exception 'Clave del script no válida.'; end if;
  v_hash := sha256(convert_to(p_clave, 'UTF8'));
  if exists (select 1 from public.bpos_dian_correo where clave_hash = v_hash) then
    return jsonb_build_object('conectado', true);
  end if;
  delete from public.bpos_dian_correo_solicitudes where creado_en < now() - interval '30 minutes';
  v_codigo := upper(left(encode(v_hash, 'hex'), 6));
  if not exists (select 1 from public.bpos_dian_correo_solicitudes where clave_hash = v_hash)
     and (select count(*) from public.bpos_dian_correo_solicitudes) >= 10 then
    raise exception 'Hay demasiadas solicitudes de conexión: espera media hora.';
  end if;
  insert into public.bpos_dian_correo_solicitudes (codigo, clave_hash, cuenta)
  values (v_codigo, v_hash, left(nullif(btrim(coalesce(p_cuenta, '')), ''), 120))
  on conflict (clave_hash) do update set creado_en = now(), cuenta = excluded.cuenta;
  return jsonb_build_object('conectado', false, 'codigo', v_codigo);
end $$;

create or replace function public.bpos_dian_correo_aprobar(p_codigo text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_sol record;
begin
  select * into v_sol from public.bpos_dian_correo_solicitudes
   where codigo = upper(btrim(coalesce(p_codigo, ''))) and creado_en >= now() - interval '30 minutes';
  if not found then
    raise exception 'Ese código no existe o ya venció: ejecuta otra vez «instalar» en el script.';
  end if;
  insert into public.bpos_dian_correo (id, clave_hash, cuenta, creado_por, creado_en, ultimo_envio, envios)
  values (1, v_sol.clave_hash, v_sol.cuenta, v_uid, now(), null, 0)
  on conflict (id) do update set clave_hash = excluded.clave_hash, cuenta = excluded.cuenta, creado_por = excluded.creado_por,
                                 creado_en = excluded.creado_en, ultimo_envio = null, envios = 0;
  delete from public.bpos_dian_correo_solicitudes where codigo is not null; -- PostgREST exige WHERE (pg_safeupdate)
  perform public.bpos__aud(v_uid, 'dian_correo_aprobar', null, jsonb_build_object('codigo', v_sol.codigo, 'cuenta', v_sol.cuenta));
  return jsonb_build_object('conectado', true, 'cuenta', v_sol.cuenta);
end $$;

create or replace function public.bpos_dian_correo_desconectar()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
begin
  delete from public.bpos_dian_correo where id = 1;
  perform public.bpos__aud(v_uid, 'dian_correo_desconectar', null, '{}'::jsonb);
  return jsonb_build_object('conectado', false);
end $$;

-- Recibe las facturas que el script del correo le pasa a la función de Netlify (ya leídas del XML). Exige la clave.
-- Guarda solo facturas, tiquetes POS y notas emitidas a Bahía por otros; un CUFE repetido no se guarda dos veces.
create or replace function public.bpos_dian_correo_recibir(p_clave text, p_docs jsonb, p_mensaje text default null, p_asunto text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_nuevas int;
  v_total int;
begin
  if coalesce(length(p_clave), 0) not between 32 and 200
     or not exists (select 1 from public.bpos_dian_correo where clave_hash = sha256(convert_to(p_clave, 'UTF8'))) then
    raise exception 'Clave del correo no aprobada: aprueba el código del script en la app (Gastos → Facturas de la DIAN).';
  end if;
  if p_docs is null or jsonb_typeof(p_docs) <> 'array' or jsonb_array_length(p_docs) > 50 then
    raise exception 'Máximo 50 documentos por correo.';
  end if;
  v_total := jsonb_array_length(p_docs);
  with d as (
    select e.*, left(btrim(coalesce(x.e->>'comercial', '')), 150) as comercial,
           left(upper(regexp_replace(coalesce(x.e->>'prefijo', ''), '[^0-9A-Za-z]', '', 'g')), 10) as prefijo,
           coalesce((select jsonb_agg(jsonb_build_object('descripcion', left(coalesce(l->>'descripcion', ''), 120),
                                                         'cantidad', case when l->>'cantidad' ~ '^-?\d+(\.\d+)?$' then (l->>'cantidad')::numeric else 0 end,
                                                         'valor', case when l->>'valor' ~ '^-?\d+(\.\d+)?$' then round((l->>'valor')::numeric) else 0 end))
                       from (select l from jsonb_array_elements(case when jsonb_typeof(x.e->'lineas') = 'array' then x.e->'lineas' else '[]'::jsonb end) l
                              limit 40) t), '[]'::jsonb) as lineas
      from public.bpos__dian_entrada(p_docs) e
      join jsonb_array_elements(p_docs) with ordinality as x(e, ord) on x.ord = e.ord
  ), ins as (
    insert into public.bpos_dian_recibidos (cufe, tipo, numero, prefijo, folio, fecha, nit, nombre, comercial, iva, total, lineas, mensaje, asunto)
    select d.cufe, d.tipo, d.numero, nullif(d.prefijo, ''), nullif(d.folio, ''), d.fecha, nullif(d.nit, ''), nullif(d.nombre, ''),
           nullif(d.comercial, ''), d.iva, d.total, d.lineas, left(p_mensaje, 200), left(p_asunto, 300)
      from d
     where d.cufe ~ '^[0-9a-f]{40,128}$' and d.fecha between v_hoy - 3650 and v_hoy + 1
       and d.nit <> '' and d.nit not like '902005901%'
    on conflict (cufe) do nothing
    returning 1
  )
  select count(*)::int into v_nuevas from ins;
  update public.bpos_dian_correo set ultimo_envio = now(), envios = envios + 1 where id = 1;
  return jsonb_build_object('recibidas', v_nuevas, 'repetidas', v_total - v_nuevas);
end $$;

-- Facturas del correo que todavía no se han revisado (ni registradas, ni vinculadas, ni ignoradas). Administrador.
-- Con p_contar solo dice cuántas hay y el estado del correo.
create or replace function public.bpos_dian_pendientes(p_contar boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.bpos__exigir(true);
  v_correo jsonb;
begin
  select jsonb_build_object('conectado', true, 'cuenta', c.cuenta, 'desde', c.creado_en, 'ultimo_envio', c.ultimo_envio,
                            'envios', c.envios, 'recibidas', (select count(*) from public.bpos_dian_recibidos))
    into v_correo from public.bpos_dian_correo c;
  v_correo := coalesce(v_correo, jsonb_build_object('conectado', false,
                                                    'recibidas', (select count(*) from public.bpos_dian_recibidos)))
    || jsonb_build_object('solicitudes', coalesce((
         select jsonb_agg(jsonb_build_object('codigo', q.codigo, 'cuenta', q.cuenta, 'creado_en', q.creado_en) order by q.creado_en desc)
           from public.bpos_dian_correo_solicitudes q where q.creado_en >= now() - interval '30 minutes'), '[]'::jsonb));
  if p_contar then
    return jsonb_build_object('correo', v_correo, 'pendientes', (
      select count(*) from public.bpos_dian_recibidos r
       where not exists (select 1 from public.bpos_dian_documentos d where d.cufe = r.cufe)));
  end if;
  return jsonb_build_object('correo', v_correo, 'docs', coalesce((
    select jsonb_agg(jsonb_build_object('cufe', r.cufe, 'tipo', r.tipo, 'numero', r.numero, 'prefijo', r.prefijo, 'folio', r.folio,
                                        'fecha', r.fecha, 'nit', r.nit, 'nombre', r.nombre, 'comercial', r.comercial,
                                        'iva', r.iva, 'total', r.total, 'lineas', r.lineas, 'asunto', r.asunto) order by r.fecha, r.numero)
      from (select * from public.bpos_dian_recibidos r
             where not exists (select 1 from public.bpos_dian_documentos d where d.cufe = r.cufe)
             order by r.fecha, r.numero limit 3000) r), '[]'::jsonb));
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
    -- Las únicas que se llaman sin sesión: la función de Netlify del correo de facturas (la clave del script la
    -- aprueba un administrador; sin aprobar no entra nada).
    if f.proname in ('bpos_dian_correo_recibir', 'bpos_dian_correo_solicitar') then
      execute format('grant execute on function %s to anon', f.sig);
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
  ('impuestos', '{"solo_inc":true}'),
  ('facturacion', '{"activa":false,"proveedor":"siigo","consumidor_final":"222222222222","precios_con_impuesto":true,"enviar_dian":true,"enviar_correo":true,"crear_clientes":true,"ciudad":{"pais":"Co","departamento":"13","ciudad":"13001"},"impuestos":{},"pagos":{},"codigos_area":{}}')
on conflict (clave) do nothing;

-- v6: el negocio solo cobra impoconsumo. Una sola vez: los productos con IVA pasan a INC 8 %
-- (y las líneas de cuentas todavía abiertas). Queda marcado para no repetirlo.
do $$
begin
  if public.bpos__solo_inc()
     and not coalesce((select (valor->>'migrado_inc')::boolean from public.bpos_config where clave = 'impuestos'), false) then
    update public.bpos_productos set impuesto = 'INC', impuesto_pct = 8 where impuesto = 'IVA';
    update public.bpos_items i set impuesto = 'INC', impuesto_pct = 8
      from public.bpos_cuentas c where c.id = i.cuenta_id and c.estado = 'abierta' and i.impuesto = 'IVA';
    insert into public.bpos_config (clave, valor) values ('impuestos', '{"solo_inc":true,"migrado_inc":true}')
    on conflict (clave) do update set valor = public.bpos_config.valor || '{"migrado_inc":true}', actualizado_en = now();
  end if;
end $$;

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
  ('CAN-001', 'Alquiler de cancha',          'Canchas y clases', 0,      'INC', 8::numeric, false, 0::numeric, 0::numeric, true,  true,  1),
  ('CAN-010', 'Clase con profesor',          'Canchas y clases', 150000, 'INC', 8,  false, 0, 0, false, false, 2),
  ('CAN-011', 'Alumno adicional en clase',   'Canchas y clases', 20000,  'INC', 8,  false, 0, 0, false, false, 3),
  ('CAN-020', 'Alquiler de pala',            'Canchas y clases', 15000,  'INC', 8,  false, 0, 0, false, false, 4),
  ('TIE-001', 'Tubo de bolas ODEA',          'Pro shop',         40000,  'INC', 8,  true, 0, 6, false, false, 1),
  ('TIE-002', 'Tubo de bolas Adidas',        'Pro shop',         50000,  'INC', 8,  true, 0, 4, false, false, 2),
  ('TIE-010', 'Overgrip',                    'Pro shop',         12000,  'INC', 8,  true, 0, 10, false, false, 3),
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

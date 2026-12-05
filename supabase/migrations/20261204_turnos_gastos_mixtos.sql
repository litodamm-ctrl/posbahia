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

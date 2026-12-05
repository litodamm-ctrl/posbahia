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

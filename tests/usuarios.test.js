// Pruebas de la función que crea usuarios (con un Supabase falso).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearHandler, claveTemporal } from '../src/server/usuarios-core.js';

const ENV = { VITE_SUPABASE_URL: 'https://x.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'pub', SUPABASE_SECRET_KEY: 'sec' };

function falso({ rol = 'admin', existe = false } = {}) {
  const log = [];
  const createClient = (url, key, opts) => ({
    rpc: async (fn, args) => {
      log.push(['rpc', key, fn, args]);
      if (fn === 'bpos_estado') return rol ? { data: { yo: { rol, user_id: 'yo' } } } : { error: { message: 'sesión' } };
      if (fn === 'bpos__registrar_usuario') return { data: { usuario: args.p_usuario, rol: args.p_rol } };
      return { error: { message: 'no' } };
    },
    auth: { admin: {
      createUser: async (d) => { log.push(['createUser', key, d]); return existe ? { error: { message: 'User already registered' } } : { data: { user: { id: 'nuevo-id' } } }; },
      updateUserById: async (id, d) => { log.push(['update', key, id, d]); return {}; },
      deleteUser: async () => ({}),
    } },
    _opts: opts,
  });
  return { createClient, log };
}
const pedir = (body, token = 'tok') => new Request('http://x/.netlify/functions/usuarios', {
  method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
});

test('la clave temporal tiene 13 caracteres y prefijo', () => {
  const c = claveTemporal();
  assert.match(c, /^Bp-[A-Za-z0-9]{10}$/);
});

test('un administrador crea un cajero con clave temporal', async () => {
  const { createClient, log } = falso();
  const r = await crearHandler({ env: ENV, createClient })(pedir({ accion: 'crear', usuario: 'Mesero1', nombre: 'Mesero', rol: 'cajero' }));
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.usuario.usuario, 'mesero1');
  assert.match(j.clave_temporal, /^Bp-/);
  const crear = log.find((l) => l[0] === 'createUser');
  assert.equal(crear[1], 'sec', 'usa la clave secreta solo para administrar');
  assert.equal(crear[2].email, 'mesero1@pos.bahiapadel.local');
  assert.equal(log.find((l) => l[2] === 'bpos_estado')[1], 'pub', 'verifica a quien llama con su propia sesión');
});

test('un cajero no puede crear usuarios', async () => {
  const { createClient } = falso({ rol: 'cajero' });
  const r = await crearHandler({ env: ENV, createClient })(pedir({ accion: 'crear', usuario: 'otro', rol: 'admin' }));
  assert.equal(r.status, 403);
});

test('sin clave secreta explica qué falta', async () => {
  const { createClient } = falso();
  const r = await crearHandler({ env: { ...ENV, SUPABASE_SECRET_KEY: '' }, createClient })(pedir({ accion: 'crear', usuario: 'otro', rol: 'cajero' }));
  assert.equal(r.status, 501);
  assert.match((await r.json()).error, /SUPABASE_SECRET_KEY/);
});

test('restablecer clave de otro usuario; no la propia', async () => {
  const { createClient, log } = falso();
  const h = crearHandler({ env: ENV, createClient });
  let r = await h(pedir({ accion: 'clave', usuario: 'caja', user_id: 'u-caja' }));
  assert.equal(r.status, 200);
  assert.ok(log.some((l) => l[0] === 'update' && l[2] === 'u-caja'));
  r = await h(pedir({ accion: 'clave', usuario: 'david', user_id: 'yo' }));
  assert.equal(r.status, 400);
});

test('usuario repetido o inválido', async () => {
  const { createClient } = falso({ existe: true });
  const h = crearHandler({ env: ENV, createClient });
  let r = await h(pedir({ accion: 'crear', usuario: 'caja', rol: 'cajero' }));
  assert.match((await r.json()).error, /ya existe/);
  r = await h(pedir({ accion: 'crear', usuario: 'con espacio', rol: 'cajero' }));
  assert.equal(r.status, 400);
});

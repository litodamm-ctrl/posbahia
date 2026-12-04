// POST /.netlify/functions/usuarios  { accion: 'crear' | 'clave', usuario, nombre?, rol?, user_id? }
// Necesita SUPABASE_SECRET_KEY en las variables de entorno de Netlify.
import { createClient } from '@supabase/supabase-js';
import { crearHandler } from '../../src/server/usuarios-core.js';

export default crearHandler({ env: process.env, createClient });

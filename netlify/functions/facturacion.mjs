// POST /.netlify/functions/facturacion  { accion: 'estado' | 'catalogos' | 'enviar' | 'consultar' | 'pdf', cuenta_id? }
// Variables en Netlify: SIIGO_USERNAME, SIIGO_ACCESS_KEY, SIIGO_PARTNER_ID y SUPABASE_SECRET_KEY.
import { createClient } from '@supabase/supabase-js';
import { crearHandlerFacturacion } from '../../src/server/facturacion-core.js';

export default crearHandlerFacturacion({ env: process.env, createClient });

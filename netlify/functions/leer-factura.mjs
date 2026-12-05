// POST /.netlify/functions/leer-factura  { archivos: [{ tipo, datos (base64) }] }
// Lee la foto de una factura de compra o de un gasto. Variables en Netlify: ANTHROPIC_API_KEY (y opcional ANTHROPIC_MODEL).
import { createClient } from '@supabase/supabase-js';
import { crearHandlerLeerFactura } from '../../src/server/leer-factura-core.js';

export default crearHandlerLeerFactura({ env: process.env, createClient });

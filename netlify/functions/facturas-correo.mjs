// POST /.netlify/functions/facturas-correo  — la llama el script de Google del correo de facturas.
// Cabecera x-clave (la genera la app en Gastos → Facturas de la DIAN → Conectar el correo). Cuerpo: { mensaje, asunto, xmls: [...] }
import { createClient } from '@supabase/supabase-js';
import { crearHandler } from '../../src/server/facturas-correo-core.js';

export default crearHandler({ env: process.env, createClient });

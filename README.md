# Bahía Pádel · POS

Punto de venta propio de Bahía Pádel & Social Club para el bar, la cafetería, el pro shop y las canchas. React + Vite, datos en **Supabase**, publicado en **Netlify**.

**Fase 1 (esta versión):** cuentas abiertas, caja, inventario, reportes y ticket térmico. Emite **comprobantes internos**, no factura electrónica: mientras no esté la fase 2, el documento legal ante la DIAN sigue saliendo de Siigo. El POS guarda el número de la factura de Siigo en cada cuenta para cuadrar.

**Fase 2 (pendiente):** enviar cada cuenta cerrada a Siigo Nube por API como factura o documento POS electrónico.

## Qué hace

- **Una pestaña por cliente**: cada cuenta abierta lleva el nombre propio del cliente (no “Cancha 1”), con cédula/NIT opcional y autocompletado de clientes anteriores. No se pueden abrir dos cuentas con el mismo nombre. **Venta rápida** crea una cuenta de mostrador sin nombre.
- **Pre-cuentas guardadas**: los consumos nuevos se guardan como pre-cuenta 1, 2, 3… dentro de la cuenta del cliente; cada una se puede imprimir y reimprimir, y el **estado de cuenta** imprime todas. Al final se **factura y cobra** todo junto, y el comprobante sale a nombre del cliente. Quitar un producto queda registrado con motivo y usuario.
- **Canchas por franja**: eliges cancha, hora y duración (1 h, 1 h 30 por defecto, 2 h) y el precio sale de las franjas: $100.000 (06:00–11:00 y 15:00–17:00), $80.000 (11:00–15:00), $140.000 (17:00 en adelante), por bloques de 30 min. Se puede ajustar el precio.
- **Dividir**: pasar productos (o parte de una línea) a otra cuenta, o dividir el saldo en partes iguales con pagos mixtos (Nequi, tarjeta, efectivo…).
- **Cobro**: efectivo con cambio, tarjeta, Nequi, Daviplata, transferencia; abonos parciales; propina voluntaria (10 % sugerido); descuentos con motivo (el cajero tiene tope de 10 %, “Miembro Elite 10 %” a un toque).
- **Caja que no se cierra sola**: puede pasar de la medianoche y sigue abierta hasta que la cierres. Para los reportes, el día cambia a las 06:00 (configurable): lo vendido de madrugada cuenta para la noche anterior. También hay reportes **por caja**.
- **Cierre en una pantalla**: lo que debe haber por medio de pago, conteo del efectivo por billetes y monedas (o el total), diferencia al instante, y opción de dejar la base y abrir la siguiente caja en el mismo paso. Imprime el cierre con el conteo y el efectivo a retirar.
- **Inventario**: stock que baja al cerrar cada cuenta, entradas de compra con costo, conteos físicos, kardex por producto, alertas de stock bajo, importación desde Siigo/CSV y exportación.
- **Reportes** (administrador): ventas por área (bar, cafetería, canchas, pro shop), por medio de pago, por categoría, por hora, top de productos, impuestos incluidos, anulaciones, y detalle CSV.
- **Ticket térmico** de 80 o 58 mm: pre-cuenta, estado de cuenta (con propina sugerida), comprobante y cierre de caja.
- **Roles**: cajero y administrador. Varias pantallas a la vez (tablet en la barra, PC en caja): se sincronizan cada 5 segundos.

## Puesta en marcha

### 1. Supabase

Se puede usar el proyecto del club (**Bahia Padel Project**): todas las tablas empiezan por `bpos_` y no tocan `kv` ni lo demás.

1. **SQL Editor → New query**, pega todo [`supabase/schema.sql`](supabase/schema.sql) y dale **Run**. Se puede volver a correr sin perder datos.
2. Crea los usuarios en otra consulta (la clave temporal sale en el resultado; cada quien la cambia en su primer ingreso):

   ```sql
   select bpos_admin.crear_usuario('david', null, 'admin',  'David')
   union all select bpos_admin.crear_usuario('caja', null, 'cajero', 'Caja bar');
   ```

   Para restablecer una clave: `select bpos_admin.restablecer_clave('caja', 'ClaveTemporal123');`
3. Recomendado: **Authentication → Sign In / Providers → desactiva “Allow new users to sign up”**. Igual, solo entra al POS quien esté en `bpos_usuarios`.

### 2. Netlify

1. Sube este proyecto a un repositorio de GitHub (por ejemplo `litodamm-ctrl/bahiapos`) y en Netlify: **Add new project → Import from GitHub**. `netlify.toml` ya trae la configuración.
2. **Environment variables**:

   | Variable | Dónde está |
   |---|---|
   | `VITE_SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase → API Keys → **Publishable key** (`sb_publishable_…`) o la `anon` antigua |

   Son claves públicas: la seguridad la dan las funciones `bpos_*` y el RLS. **Nunca** pongas aquí la secret/service_role.
3. Deploy. Entra con `david` y la clave temporal.

Sin esas variables la app arranca en **modo demo** (Postgres dentro del navegador con datos de ejemplo).

### 3. Antes de operar

- **Productos**: en Siigo exporta el listado de productos a Excel, guárdalo como **CSV UTF-8** y súbelo en **Inventario → Importar desde Siigo / CSV**. Reconoce código, nombre, grupo/categoría, precio, impuesto, % y existencias. Los productos de bar y cafetería que trae el esquema son de ejemplo: desactívalos o reemplázalos.
- **Impuestos**: el esquema sugiere INC 8 % para bar y cafetería e IVA 19 % para canchas, clases y pro shop. **Confírmalo con tu contador** y ajústalo producto por producto.
- **Stock**: arranca en 0. Haz un conteo (Inventario → Conteo) de lo que controla inventario.
- **Ajustes** (administrador): NIT y datos del ticket, tarifas de cancha, propina sugerida, tope de descuento del cajero, ancho del papel y hora en que cambia el día para los reportes.

## Impresora térmica

El ticket se imprime desde el navegador. En el PC de caja:

1. Instala la impresora (80 mm o 58 mm) y déjala como **predeterminada**.
2. Para imprimir sin el diálogo, abre el POS en Chrome con `--kiosk-printing`. En Windows: acceso directo a Chrome → Propiedades → Destino, agrega al final
   `--kiosk-printing --app=https://TU-SITIO.netlify.app`
3. En la primera impresión manual: márgenes **Ninguno**, escala **100 %**, sin encabezados ni pies de página.

## Uso diario

1. **Caja → Abrir caja** con la base.
2. **Venta → + Cliente**: escribe el nombre del cliente y se abre su pestaña. Agrega productos o **Cancha**.
3. **Guardar pre-cuenta** (o **Guardar e imprimir**) cada vez que quieras dejar registrada una ronda. Se pueden hacer abonos en cualquier momento.
4. **Facturar y cobrar**: registra uno o varios pagos; con saldo en cero, **Facturar y cerrar cuenta** (descuenta inventario, asigna número e imprime a nombre del cliente). Anota el número de la factura de Siigo si ya la sacaste.
5. Al final del turno, a la hora que sea: **Caja → Cerrar caja**, cuenta los billetes y cierra. Las cuentas abiertas pasan a la siguiente caja.

Solo el administrador anula cuentas cobradas, y solo de la caja abierta (devuelve inventario y saca el pago del efectivo esperado).

## Fase 2: Siigo

Siigo Nube tiene API de facturación (Siigo Nube → Alianzas → **Mi credencial API**), disponible en sus planes con API. Siigo POS y Siigo Nube son productos distintos: confirma qué plan tienes. El plan es una función de Netlify que, al cerrar una cuenta, la envíe a Siigo y guarde el número en `ref_factura`.

## Desarrollo

```sh
npm install
npm run dev        # modo demo si no hay .env
npm test           # pruebas del esquema SQL sobre Postgres (PGlite)
npm run build
```

`supabase/schema.sql` es la única fuente de la lógica de negocio: el modo demo y las pruebas ejecutan exactamente ese archivo.

## Estructura

```
supabase/schema.sql      tablas bpos_*, funciones RPC, permisos, datos iniciales, usuarios
src/App.jsx              ingreso, navegación, sincronización, impresión
src/ui/Venta.jsx         pestañas por cliente, pre-cuentas, canchas, cobro, dividir, descuentos
src/ui/Caja.jsx          turnos, movimientos, cierre con conteo de billetes, cuentas de la caja
src/ui/Inventario.jsx    productos, entradas, conteos, kardex, importación
src/ui/Reportes.jsx      reportes y exportación
src/ui/Ajustes.jsx       ticket, tarifas, caja, categorías, usuarios
src/ui/Ticket.jsx        tickets térmicos
src/backends/            Supabase y demo (PGlite)
tests/sql.test.js        pruebas del esquema
```

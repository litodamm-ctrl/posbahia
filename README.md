# Bahía Pádel · POS

Punto de venta propio de Bahía Pádel & Social Club para el bar, la cafetería, el pro shop y las canchas. React + Vite, datos en **Supabase**, publicado en **Netlify**.

**Fase 1 (esta versión):** cuentas abiertas, caja, inventario, reportes y ticket térmico. Emite **comprobantes internos**, no factura electrónica: mientras no esté la fase 2, el documento legal ante la DIAN sigue saliendo de Siigo. El POS guarda el número de la factura de Siigo en cada cuenta para cuadrar.

**Fase 2 (pendiente):** enviar cada cuenta cerrada a Siigo Nube por API como factura o documento POS electrónico.

## Qué hace

- **Una pestaña por cliente**: cada cuenta abierta lleva el nombre propio del cliente (no “Cancha 1”), con cédula/NIT opcional y autocompletado de clientes anteriores. No se pueden abrir dos cuentas con el mismo nombre. **Venta rápida** crea una cuenta de mostrador sin nombre.
- **Una sola pre-cuenta por cliente**: todo lo que consume queda en una sola lista (los productos iguales se suman en la misma línea), se imprime cuando quieras y al final se **factura y cobra** todo junto. El comprobante sale a nombre del cliente con las líneas consolidadas. Quitar un producto queda registrado con motivo y usuario.
- **Cambiar o dividir valores**: en cada línea, **Valor** cambia su valor (bajarlo pide motivo y queda en el reporte de control) y **Dividir** reparte el valor entre la pre-cuenta de este cliente y las de otros clientes (con cuenta abierta o nuevos), por partes iguales o a mano. Ejemplo: cancha de $210.000 entre 3 jugadores → $70.000 en la pre-cuenta de cada uno. Al agregar una cancha se puede marcar «Repartir el valor entre varios clientes». El inventario se reparte en proporción, así un tubo de bolas compartido descuenta exactamente 1.
- **Canchas por franja**: eliges cancha, hora y duración (1 h, 1 h 30 por defecto, 2 h) y el precio sale de las franjas: $100.000 (06:00–11:00 y 15:00–17:00), $80.000 (11:00–15:00), $140.000 (17:00 en adelante), por bloques de 30 min. Se puede ajustar el precio.
- **Dividir**: pasar productos (o parte de una línea) a otra cuenta, o dividir el saldo en partes iguales con pagos mixtos (Nequi, tarjeta, efectivo…).
- **Cobro**: efectivo con cambio, tarjeta, Nequi, Daviplata, transferencia; abonos parciales; propina voluntaria (10 % sugerido); descuentos con motivo (el cajero tiene tope de 10 %, “Miembro Elite 10 %” a un toque).
- **Caja que no se cierra sola**: puede pasar de la medianoche y sigue abierta hasta que la cierres. Para los reportes, el día cambia a las 06:00 (configurable): lo vendido de madrugada cuenta para la noche anterior. También hay reportes **por caja**.
- **Cierre en una pantalla**: lo que debe haber por medio de pago, conteo del efectivo por billetes y monedas (o el total), diferencia al instante, y opción de dejar la base y abrir la siguiente caja en el mismo paso. Imprime el cierre con el conteo y el efectivo a retirar.
- **Inventario**: stock que baja al cerrar cada cuenta, entradas de compra con costo, conteos físicos, kardex por producto, alertas de stock bajo, importación desde Siigo/CSV y exportación.
- **Reportes** (administrador): ventas por área (bar, cafetería, canchas, pro shop), por medio de pago, por categoría, por hora, top de productos, impuestos incluidos, anulaciones, y detalle CSV.
- **Ticket térmico** de 80 o 58 mm: pre-cuenta, estado de cuenta (con propina sugerida), comprobante y cierre de caja.
- **Roles**: cajero y administrador. Varias pantallas a la vez (tablet en la barra, PC en caja): se sincronizan cada 5 segundos.
- **Usuarios desde la app**: el administrador crea usuarios y restablece claves en Ajustes; cada quien cambia su clave tocando su nombre arriba.
- **Instalable**: en Chrome (PC o tablet) menú → «Instalar app» o «Agregar a la pantalla de inicio», y abre como aplicación aparte.

## Puesta en marcha

### 1. Supabase

Se puede usar el proyecto del club (**Bahia Padel Project**): todas las tablas empiezan por `bpos_` y no tocan `kv` ni lo demás.

1. **SQL Editor → New query**, pega todo [`supabase/schema.sql`](supabase/schema.sql) y dale **Run**. Se puede volver a correr sin perder datos.
2. Crea el primer administrador en otra consulta (la clave temporal sale en el resultado; se cambia en el primer ingreso). Los demás usuarios se pueden crear luego desde la app:

   ```sql
   select bpos_admin.crear_usuario('david', null, 'admin',  'David')
   union all select bpos_admin.crear_usuario('caja', null, 'cajero', 'Caja bar');
   ```

   Para restablecer una clave: `select bpos_admin.restablecer_clave('caja', 'ClaveTemporal123');`
3. Recomendado: **Authentication → Sign In / Providers → desactiva “Allow new users to sign up”**. Igual, solo entra al POS quien esté en `bpos_usuarios`.

### 2. Netlify

1. El código vive en `litodamm-ctrl/posbahia`. En Netlify: **Add new project → Import from GitHub** con ese repo. `netlify.toml` ya trae la configuración (sitio y función de usuarios).
2. **Environment variables**:

   | Variable | Dónde está |
   |---|---|
   | `VITE_SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase → API Keys → **Publishable key** (`sb_publishable_…`) o la `anon` antigua |

   | `SUPABASE_SECRET_KEY` | Supabase → API Keys → **Secret key** (`sb_secret_…`). Márcala como secreta. Solo la usa la función de Netlify para crear usuarios; nunca llega al navegador. |

   Las dos primeras son públicas: la seguridad la dan las funciones `bpos_*` y el RLS.
3. Deploy. Entra con `david` y la clave temporal; los demás usuarios se crean desde **Ajustes → Usuarios**.

**Actualizar desde una versión anterior:** vuelve a correr `supabase/schema.sql` completo. Es seguro: conserva los datos (las pre-cuentas numeradas de la versión 2 se unen en una sola por cliente).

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
2. **Venta → + Cliente**: escribe el nombre del cliente y se abre su pestaña con su pre-cuenta. Agrega productos o **Cancha**.
3. Si un valor se comparte (la cancha, una botella), usa **Dividir** en esa línea y elige los clientes. **Imprimir pre-cuenta** cuando el cliente la pida. Se pueden hacer abonos en cualquier momento.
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
src/ui/Venta.jsx         pestañas por cliente, pre-cuenta, valor y división entre clientes, canchas, cobro
src/ui/Caja.jsx          turnos, movimientos, cierre con conteo de billetes, cuentas de la caja
src/ui/Inventario.jsx    productos, entradas, conteos, kardex, importación
src/ui/Reportes.jsx      reportes y exportación
src/ui/Ajustes.jsx       ticket, tarifas, caja, categorías, usuarios
src/ui/Ticket.jsx        tickets térmicos
src/backends/            Supabase y demo (PGlite)
src/server/              lógica de la función de usuarios
netlify/functions/       función de Netlify para crear usuarios y restablecer claves
public/                  íconos y manifiesto para instalar la app
tests/                   pruebas del esquema (incluida la migración desde la v2) y de la función de usuarios
```

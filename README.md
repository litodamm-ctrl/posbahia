# Bahía Pádel · POS

Punto de venta propio de Bahía Pádel & Social Club para el bar, la cafetería, el pro shop y las canchas. React + Vite, datos en **Supabase**, publicado en **Netlify**.

**Facturación electrónica con interruptor:** encendida, cada cuenta que se cierra se crea como factura en Siigo Nube por API y se envía a la DIAN. Apagada, el POS emite comprobantes internos y el número de la factura de Siigo se puede anotar a mano.

## Qué hace

- **Una pestaña por cliente**: cada cuenta abierta lleva el nombre propio del cliente (no “Cancha 1”), buscado en la base de clientes por nombre, teléfono o cédula (o escrito a mano). No se pueden abrir dos cuentas con el mismo nombre. **Venta rápida** crea una cuenta de mostrador sin nombre.
- **Una sola pre-cuenta por cliente**: todo lo que consume queda en una sola lista (los productos iguales se suman en la misma línea), se imprime cuando quieras y al final se **factura y cobra** todo junto. El comprobante sale a nombre del cliente con las líneas consolidadas.
- **Historial de cancelaciones**: cancelar una pre-cuenta sin pagar pide un comentario (mínimo 10 letras) y queda guardado con lo que tenía en ese momento, el valor, quién, cuándo y en qué caja. Sale en **Caja**, en el **cierre impreso** y en **Reportes → Historial de cancelaciones** (exportable). Si la caja está cerrada, la cancelación entra en la siguiente caja que se abra. Nadie puede borrar ni editar el historial. Quitar productos o bajar cantidades de una pre-cuenta no pide motivo ni deja rastro.
- **Base de clientes** (pestaña Clientes): nombre, apellido, cédula/NIT, fecha de nacimiento, teléfono y correo. Se llena desde el **Padel Manager** (directorio de clientes y lo pagado en reservas) y con los datos que se toman al **facturar**: al cobrar se busca o se completa el cliente, y con cédula, teléfono o correo queda guardado (sin duplicar: mismo documento o teléfono = mismo cliente). Muestra lo facturado en el POS y en reservas, la última visita, quién cumple años este mes, y se exporta a CSV.
- **Cambiar o dividir valores**: en cada línea, **Valor** cambia su valor (bajarlo pide motivo y queda en el reporte de control) y **Dividir** reparte el valor entre la pre-cuenta de este cliente y las de otros clientes (con cuenta abierta o nuevos), por partes iguales o a mano. Ejemplo: cancha de $210.000 entre 3 jugadores → $70.000 en la pre-cuenta de cada uno. Al agregar una cancha se puede marcar «Repartir el valor entre varios clientes». El inventario se reparte en proporción, así un tubo de bolas compartido descuenta exactamente 1.
- **Más vendidos**: el catálogo de la venta arranca en «★ Más vendidos», los productos que aparecen en más cuentas cobradas de los últimos 30 días (con poco historial, desde el comienzo). La búsqueda siempre busca en todo el catálogo.
- **Canchas por franja**: eliges cancha, hora y duración (1 h, 1 h 30 por defecto, 2 h) y el precio sale de las franjas: $100.000 (06:00–11:00 y 15:00–17:00), $80.000 (11:00–15:00), $140.000 (17:00 en adelante), por bloques de 30 min. Se puede ajustar el precio.
- **Dividir**: pasar productos (o parte de una línea) a otra cuenta, o dividir el saldo en partes iguales con pagos mixtos (Nequi, tarjeta, efectivo…).
- **Cobro**: efectivo con cambio, datáfono (tarjeta), Nequi, Daviplata, transferencia; abonos parciales; propina voluntaria (10 % sugerido); descuentos con motivo (el cajero tiene tope de 10 %, “Miembro Elite 10 %” a un toque).
- **Pago mixto**: en «Facturar y cobrar» → **Pago mixto (varios medios)**, se reparte el saldo entre varios medios en un solo paso (por ejemplo $30.000 en efectivo + el resto con datáfono). La última línea se llena sola con lo que falta; el efectivo lleva lo recibido y el cambio. Se guardan todos o ninguno.
- **Impoconsumo**: el negocio solo cobra INC 8 %, incluido en los precios (Ajustes → Impuestos). El comprobante, los reportes y la factura electrónica lo desglosan; no se crean productos con IVA.
- **Factura electrónica por cuenta**: con el módulo encendido, cada cuenta va **sin** factura electrónica por defecto. Se emite si el cliente la pide (interruptor en la pre-cuenta o al cobrar) y **siempre** que se pague con datáfono.
- **Turnos de cajeros**: la caja queda abierta todo el día y cada cajero **abre su turno** al llegar (puede contar el efectivo que recibe) y lo **cierra al irse** contando el efectivo que entrega. Su entrega imprime lo que cobró por medio de pago, lo que debe haber y la diferencia. Cobrar abre el turno si el cajero no lo había abierto; al cerrar la caja se cierran todos los turnos y salen en el cierre.
- **Caja que no se cierra sola**: puede pasar de la medianoche y sigue abierta hasta que la cierres. Para los reportes, el día cambia a las 06:00 (configurable): lo vendido de madrugada cuenta para la noche anterior. También hay reportes **por caja**.
- **Cierre en una pantalla**: lo que debe haber por medio de pago, conteo del efectivo por billetes y monedas (o el total), diferencia al instante, y opción de dejar la base y abrir la siguiente caja en el mismo paso. Imprime el cierre con el conteo y el efectivo a retirar.
- **Inventario**: stock que baja al cerrar cada cuenta, entradas de compra con costo, conteos físicos, kardex por producto, alertas de stock bajo, importación desde Siigo/CSV y exportación.
- **Administración** (administrador):
  - **Resumen** del periodo: ventas, impoconsumo por declarar, ventas sin impuestos, compras, gastos y resultado; mes a mes en rangos largos.
  - **Ventas**: por área (bar, cafetería, canchas, pro shop), medio de pago, categoría, hora, top de productos, impuestos, control (pre-cuentas canceladas, valores bajados, comprobantes anulados) e historial de cancelaciones.
  - **Compras**: facturas de proveedores con sus renglones. Los productos del inventario suben de existencias (por unidad o por empaque, p. ej. canasta × 30) y quedan con el costo real (IVA y descuento repartidos). Se pagan de contado, con el efectivo de la caja o a crédito (cuentas por pagar con vencimiento). Anular devuelve las existencias.
  - **Gastos**: arriendo, servicios, mantenimiento, publicidad, impuestos y demás; si se pagan con el efectivo de la caja salen como salida de caja.
  - **Foto de la factura** (compras y gastos): «Tomar foto de la factura» (en celular o tablet abre la cámara) o «Subir foto o PDF». La app lee proveedor, NIT, número, fecha, renglones (reconoce los productos del inventario y las cajas o canastas), descuento, impuestos, total y forma de pago, y llena el formulario. Nada se guarda hasta que el administrador revisa, corrige y confirma; si el total leído no cuadra con los renglones, lo avisa. Hasta 4 páginas por factura.
  - **Nómina**: pagos por empleado con periodo, devengado, deducciones y neto; seguridad social (PILA), prestaciones y liquidaciones.
  - **Histórico Siigo**: las ventas de antes de la app, importadas de Siigo POS (ver abajo).
  - **Informes** para descargar (CSV que abre en Excel): resumen, ventas por comprobante, ventas detalladas, por producto, por día, impoconsumo, compras, cuentas por pagar, gastos, nómina, cierres de caja, turnos de cajeros, cancelaciones, inventario valorizado y clientes.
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
   Para cambiar el usuario con el que alguien entra (conserva su clave): `select bpos_admin.renombrar_usuario('caja', 'tania', 'Tania');`
3. Recomendado: **Authentication → Sign In / Providers → desactiva “Allow new users to sign up”**. Igual, solo entra al POS quien esté en `bpos_usuarios`.

### 2. Netlify

1. El código vive en `litodamm-ctrl/posbahia`. En Netlify: **Add new project → Import from GitHub** con ese repo. `netlify.toml` ya trae la configuración (sitio y función de usuarios).
2. **Environment variables**:

   | Variable | Dónde está |
   |---|---|
   | `VITE_SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase → API Keys → **Publishable key** (`sb_publishable_…`) o la `anon` antigua |

   | `SUPABASE_SECRET_KEY` | Supabase → API Keys → **Secret key** (`sb_secret_…`). Márcala como secreta. Solo la usan las funciones de Netlify (usuarios y factura electrónica); nunca llega al navegador. |
   | `SIIGO_USERNAME`, `SIIGO_ACCESS_KEY`, `SIIGO_PARTNER_ID` | Solo si vas a usar factura electrónica (ver abajo). Secretas. |

   Las dos primeras son públicas: la seguridad la dan las funciones `bpos_*` y el RLS.
3. Deploy. Entra con `david` y la clave temporal; los demás usuarios se crean desde **Ajustes → Usuarios**.

**Actualizar desde una versión anterior:** vuelve a correr `supabase/schema.sql` completo. Es seguro: conserva los datos (las pre-cuentas numeradas de la versión 2 se unen en una sola por cliente).

Sin esas variables la app arranca en **modo demo** (Postgres dentro del navegador con datos de ejemplo).

### 3. Antes de operar

- **Productos**: en Siigo exporta el listado de productos a Excel, guárdalo como **CSV UTF-8** y súbelo en **Inventario → Importar desde Siigo / CSV**. Reconoce código, nombre, grupo/categoría, precio, impuesto, % y existencias. Los productos de bar y cafetería que trae el esquema son de ejemplo: desactívalos o reemplázalos.
- **Impuestos**: el esquema sugiere INC 8 % para bar y cafetería e IVA 19 % para canchas, clases y pro shop. **Confírmalo con tu contador** y ajústalo producto por producto.
- **Stock**: arranca en 0. Haz un conteo (Inventario → Conteo) de lo que controla inventario.
- **Clientes** (administrador): **Clientes → Traer del Padel Manager**. Lee el directorio y las reservas del Padel Manager (tabla `kv` del mismo proyecto de Supabase) y se puede repetir cuando quieras: no duplica y no pisa lo editado en el POS. El Padel Manager no guarda fecha de nacimiento: se pide al facturar o se edita en Clientes.
- **Ajustes** (administrador): NIT y datos del ticket, tarifas de cancha, propina sugerida, tope de descuento del cajero, ancho del papel y hora en que cambia el día para los reportes.

## Impresora térmica

El ticket se imprime desde el navegador. En el PC de caja:

1. Instala la impresora (80 mm o 58 mm) y déjala como **predeterminada**.
2. Para imprimir sin el diálogo, abre el POS en Chrome con `--kiosk-printing`. En Windows: acceso directo a Chrome → Propiedades → Destino, agrega al final
   `--kiosk-printing --app=https://TU-SITIO.netlify.app`
3. En la primera impresión manual: márgenes **Ninguno**, escala **100 %**, sin encabezados ni pies de página.

Tirillas de caja: el **cuadre parcial**, el **cuadre y cierre de caja** y la **entrega de turno** se imprimen solos y además quedan en pantalla con **Imprimir tirilla**. En iPad o iPhone el navegador no deja imprimir sin un toque: ahí se usa ese botón. Las de cajas y turnos anteriores salen con **Tirilla** en el historial.

## Uso diario

1. **Caja → Abrir caja** con la base.
2. **Venta → + Cliente**: busca al cliente (nombre, teléfono o cédula) o escribe su nombre, y se abre su pestaña con su pre-cuenta. Agrega productos o **Cancha**.
3. Si un valor se comparte (la cancha, una botella), usa **Dividir** en esa línea y elige los clientes. **Imprimir pre-cuenta** cuando el cliente la pida. Se pueden hacer abonos en cualquier momento.
0. Cada cajero al llegar: **Caja → Abrir mi turno**; al irse: **Cerrar mi turno y entregar** (cuenta el efectivo e imprime la entrega).
4. **Facturar y cobrar**: registra uno o varios pagos (o **Pago mixto**); con saldo en cero, completa los datos del cliente (quedan en la base) y cierra (descuenta inventario, asigna número e imprime a nombre del cliente). Si el cliente pide factura electrónica, prende el interruptor; con datáfono va sola.
5. Al final del día, a la hora que sea: **Caja → Cerrar caja**, cuenta los billetes y cierra. Las cuentas abiertas pasan a la siguiente caja y los turnos abiertos se cierran con ella.

Para cancelar una pre-cuenta que no se va a pagar: **Cancelar cuenta** y escribe por qué. Queda en el historial y en el cierre. Solo el administrador anula cuentas cobradas, y solo de la caja abierta (devuelve inventario y saca el pago del efectivo esperado).

## Ventas sin internet

Si se cae el internet, la app sigue abriendo (queda guardada en el equipo) y **Venta** pasa a modo sin conexión:

- **Las pre-cuentas abiertas siguen ahí** con sus productos, abonos y propina, como estaban al caer el internet. Se les
  suma consumo (lo que ya tenían no se cambia sin conexión), se imprime la pre-cuenta y se **cobran y cierran** con un
  medio o **pago mixto**. También se abren cuentas y ventas rápidas nuevas con el catálogo guardado.
- El comprobante lleva un número propio del equipo (`SC-XXX-0001`).
- **Factura electrónica**: igual que con internet, apagada por defecto, siempre con datáfono y prendida a mano si el
  cliente la pide (con su cédula/NIT y correo). Se emite sola cuando vuelve el internet.
- **Al volver la conexión** todo se sube solo a la caja abierta (`bpos_venta_sin_conexion`, sin duplicar): la misma
  pre-cuenta se cierra con lo que tenía más lo agregado, con su hora real, y descuenta inventario.
- **Si la cuenta cambió en otro equipo** mientras tanto: si le sumaron consumo, se registra lo cobrado y queda abierta
  con el resto (aviso); si ya la habían cerrado o cobrado, queda «por revisar» y un administrador decide
  **Registrar como venta aparte** o **Descartar**. Nunca se cobra dos veces.

Las demás pestañas esperan a que vuelva la conexión. Para que funcione, el equipo debe haber abierto el POS con
internet al menos una vez y no cerrar sesión ni borrar los datos del navegador. Las canchas se registran con internet.

## Gastos de caja y nómina desde Excel

- **Caja → Registrar gasto** (también cajeros): gasto pagado con el efectivo de la caja, con foto de la factura opcional.
  Sale en el cuadre y en Administración → Gastos. Anularlo es del administrador.
- **Administración → Nómina → Cargar nómina desde Excel**: `.xlsx` o CSV, una fila por pago (plantilla en
  `public/plantilla-nomina.xlsx`). Se revisa cada fila (también repetidos de empleado, periodo y tipo) y se registra todo junto.
- **Inventario → Importar** acepta el Excel de Siigo directamente.

## Informes

**Administración → Informes**: cada informe tiene **Ver** (cifras clave, una gráfica y la tabla tal como sale en el
archivo, con las fechas de arriba) y **Descargar** (CSV para Excel o Google Sheets). Desde la vista, «Descargar CSV»
usa los mismos datos, sin volver a consultar.

## Histórico de Siigo POS

**Administración → Histórico Siigo** guarda las facturas que se hicieron en Siigo POS antes de la app, con
reportes por mes, día, turno y vendedor, y búsqueda de facturas (número, cliente, documento o vendedor).

- **Importar**: en Siigo POS, Reportes → Ventas e ingresos → Filtros → periodo *Personalizado* → Filtrar →
  **Descargar Excel**, y súbelo en *Importar*. Siigo exporta **máximo 10.000 facturas por archivo**: si el
  periodo tiene más, descárgalo en partes (la app avisa si un archivo llegó cortado o faltan números).
- Se puede subir el mismo archivo otra vez: no duplica, solo actualiza lo que cambió. Para ponerse al día
  (por ejemplo, el día del cambio de Siigo a la app) se descarga desde la última fecha importada.
- Los clientes con documento de esas facturas (no el consumidor final) entran a Clientes con origen «Siigo POS»,
  sin repetir documentos (900123456 y 900123456-7 son el mismo).
- Siigo **no exporta los productos de cada factura**: hay total, medios de pago (efectivo, tarjetas, pagos en
  línea, otros, crédito), turno, vendedor, cliente, tipo y estado. Los turnos se arman con sus facturas (primera y
  última venta); la base y el conteo de caja de Siigo no vienen en ese Excel.

### Siigo Nube (contabilidad, compras, gastos, nómina, productos y clientes)

En el mismo *Importar* se suben, todos juntos, estos reportes de Siigo Nube; cada archivo se reconoce por sus columnas
(`src/lib/siigoNube.js`):

- **Movimiento auxiliar por tercero y cuenta contable** (Excel): por cada factura de venta, su base de productos y de
  servicios, impoconsumo, IVA, propina y descuentos (`bpos_siigo_contable`). Con eso el Resumen y el Histórico usan los
  impuestos reales y las ventas **sin propina** (el total de Siigo la incluye). También trae las facturas electrónicas
  (FV-1) y notas crédito de Siigo Nube, que no están en el Excel de Siigo POS (no pisan las de Siigo POS).
  De ese libro salen además:
  - **Compras**: documentos con débito a inventario (1435), costos (6135/6136/7105) o activos (15, 16, 17); proveedor =
    el tercero que quedó en 2205. Sin productos: no mueven existencias ni caja.
  - **Gastos y nómina**: débitos a clases 5, 6 y 7 por documento, cuenta y tercero, con el IVA repartido. Sueldos,
    aportes (seguridad social), prestaciones, jornales y profesores de pádel (6180 «clase») van a Nómina con su periodo.
    No entran depreciaciones, descuentos comerciales (5305 35) ni ajustes al peso.
- **Cuentas por pagar detallada por documento**: por proveedor se netean facturas y saldos a favor; lo pendiente se
  asigna a sus documentos más recientes, que quedan como compras **por pagar** (con vencimiento). Un gasto pendiente
  (arriendo, un profesor) también queda como compra a crédito, para pagarlo desde la app.
- **Compras, gastos y documento soporte**: el número de factura del proveedor.
- **Listado de productos / servicios** y **Saldos de inventario**: catálogo con precio, impuesto (Impoconsumo → INC 8,
  IVA → IVA, sin impuesto → exento) y categoría de la app; existencias solo las positivas. Opción para desactivar los
  productos de ejemplo que nunca se usaron.
- **Búsqueda de terceros**: clientes con documento, solo los que aparecen en ventas o cartera (1305) del libro.

Las compras que en Siigo son solo activos (15, 16, 17: la cancha, muebles, equipos, licencias) entran como
**inversión**: se ven en Compras, pero no restan en el Resultado. Una compra corregida en la app (Editar: fecha,
fecha del pago, inversión) ya no la cambia otra importación de Siigo, salvo para marcarla pagada.

Todo es repetible sin duplicar (`siigo_ref` en compras y gastos). Ojo: volver a subir productos pone otra vez los precios
y existencias de Siigo.

## Facturas recibidas (DIAN y correo)

Administración → Gastos (o Compras) → **Facturas de la DIAN**. Las facturas que le emiten a Bahía llegan por dos caminos:

- **Correo de facturas (automático).** «Conectar el correo» muestra un script de Google (no lleva claves). Se pega en
  [script.google.com](https://script.google.com) con la cuenta `socialpadelclubsas@gmail.com` y se ejecuta `instalar` una vez.
  Cada hora busca los correos con .zip o .xml, manda el XML a la función de Netlify `facturas-correo` (que lo lee con
  `src/lib/dian.js`) y les pone la etiqueta «POS DIAN cargada». El script crea su propia clave dentro de la cuenta de Google
  y pide la conexión (`bpos_dian_correo_solicitar`) con un código de 6 letras que el administrador aprueba en la app; sin
  aprobar, `bpos_dian_correo_recibir` no deja entrar nada. Son las únicas funciones que se llaman sin sesión, y no usan la
  clave secreta de Supabase. Aprobar otro script o «Desconectar» deja sin servicio la clave anterior.
- **Listado de la DIAN.** En el portal de facturación electrónica (catalogo-vpfe.dian.gov.co, como representante legal, con el
  enlace que llega al correo del RUT), documentos recibidos → exportar a Excel, y se sube aquí. También sirven los .zip o .xml.

Cada factura (CUFE) se revisa contra lo registrado: Siigo (agrupado por documento y proveedor), compras y gastos a mano.
Mismo proveedor, número y valor = ya registrada (no se guarda y queda vinculada); mismo proveedor y valor en fecha cercana =
por confirmar; lo demás es nueva y se registra como gasto (con categoría) o compra. Nada mueve la caja ni el inventario, y
un CUFE nunca se guarda dos veces (`bpos_dian_documentos`). Las notas crédito no se registran solas.

## Lectura de facturas con foto

La función de Netlify `leer-factura` lee la foto con IA; la llave nunca llega al navegador. Sirve cualquiera de las dos:

- **ChatGPT (OpenAI):** variable `CHATGPT_API_KEY` (u `OPENAI_API_KEY`), llave de [platform.openai.com](https://platform.openai.com) → API keys,
  con saldo en Billing (la suscripción de ChatGPT Plus no sirve para la API). Opcional: `OPENAI_MODEL` (por defecto `gpt-6.1-terra`).
- **Claude (Anthropic):** variable `ANTHROPIC_API_KEY`, llave de [console.anthropic.com](https://console.anthropic.com). Opcional: `ANTHROPIC_MODEL`
  (por defecto `claude-sonnet-5-5`).

Si están las dos se usa la de ChatGPT; `LECTOR_FACTURAS=claude` lo cambia. Márcalas como secretas y haz **Deploys → Trigger deploy**.
Compras: solo administradores; gastos de caja: también los cajeros. Cada factura cuesta unos pocos centavos de dólar.

## Facturación electrónica (Siigo)

**Requisitos:** Siigo Nube con acceso a la API (Siigo POS es otro producto) y la facturación electrónica habilitada en Siigo con su resolución vigente.

1. En Siigo Nube → **Alianzas → Mi credencial API**: crea la aplicación (tipo desarrollo propio) y copia el **usuario API**, la **access key** y el **Partner-Id**.
2. En Netlify (variables secretas): `SIIGO_USERNAME`, `SIIGO_ACCESS_KEY`, `SIIGO_PARTNER_ID` y `SUPABASE_SECRET_KEY`. Vuelve a publicar.
3. En el POS → **Ajustes → Facturación electrónica**: **Conectar con Siigo**, elige tipo de documento (factura de venta electrónica), vendedor, el impuesto de Siigo para el INC 8 % y el medio de pago de Siigo para cada uno del POS (**Efectivo y Datáfono son obligatorios**: el datáfono siempre factura). Pon los códigos de producto de Siigo (por producto en Inventario, por área o uno genérico). **Guardar**. Mientras falte algo, la pantalla dice exactamente qué.
4. Prende el interruptor. Recomendado: primero desmarca «Enviar a la DIAN al crearla», cierra una cuenta de prueba, revísala en Siigo y luego vuelve a marcarlo.

**Cómo funciona:**
- Cada cuenta va sin factura electrónica por defecto. Se factura electrónicamente cuando el cliente la pide (interruptor en la pre-cuenta o al cobrar) y siempre que haya un pago con datáfono (ahí el interruptor queda prendido y bloqueado). Lo mismo en las ventas sin internet: la factura sale al volver la conexión.
- Al **Facturar electrónicamente y cerrar**, el POS crea la factura en Siigo (con una clave de idempotencia, así un reintento nunca la duplica) y la envía a la DIAN; el comprobante impreso lleva el número y el CUFE.
- Sin cédula/NIT va a consumidor final (`222222222222`). Con documento, si el cliente no existe en Siigo se crea; con correo, Siigo le envía la factura.
- La propina no se factura (no es ingreso del negocio); los descuentos se reparten en las líneas.
- En **Caja**, la columna Factura muestra el estado (aceptada, en validación, rechazada, error) con **Reintentar**, **Actualizar** y **PDF**. Las cuentas cerradas con la facturación apagada se pueden facturar después (administrador).
- Anular una cuenta ya facturada no anula la factura: haz la nota crédito en Siigo.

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
src/server/              lógica de las funciones (usuarios y facturación con Siigo)
netlify/functions/       funciones de Netlify: usuarios, facturacion
public/                  íconos y manifiesto para instalar la app
tests/                   pruebas del esquema (incluida la migración desde la v2) y de la función de usuarios
```

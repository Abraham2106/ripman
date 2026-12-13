# Ripman · Handoff de Preprod y DevX

**Objetivo.** Dar al jurado una URL que permita verificar una operación completa de Ripman sin instalar nada, y a otro desarrollador los comandos para contrastarla con la cadena. Usamos solo tADA en Cardano Preprod, con una tesorería de demostración de acceso abierto.

- [Aplicación pública](https://ripman.vercel.app/) · [Comprobantes sin wallet](https://ripman.vercel.app/preprod.html)
- [Recorrido del jurado](../JUDGE.md) · [Evidencia](EVIDENCE.md) · [Controles](../SECURITY.md)
- [Operación y despliegue](LAUNCH.md) · [Guía para desarrolladores](DEVX.md) · [Pruebas locales](VERIFICATION.md)
- [Manifiesto de los contratos](../deployments/preprod.json) · [Registro de la prueba pública](../deployments/preprod-run.json)

## Estado de entrega

| Frente | Resultado |
|---|---|
| Despliegue | Vercel READY. HTTPS público y página de evidencias comprobados. |
| Fondos y wallets | Cuatro direcciones distintas. Se usó el saldo de prueba existente del administrador. |
| Cadena | Seis transacciones de despliegue verificadas y ocho del recorrido público. Suministro final del claim igual a cero. |
| SDK | Procedencia Fund y neto de 99 tADA validados antes de cobrar. Se detectó una lectura inconsistente inmediatamente después de liquidar. |
| Chromium headless | Pasaron dos simulaciones CIP-30 sobre el sitio público con consultas reales a Preprod. |
| Wallet real | Lace en Chrome sobre Preprod. Conectó y abrió un adelanto con cuatro firmas desde una wallet recién fondeada. Ver abajo. |
| GitHub | [CI del cambio de sincronización b985ac5](https://github.com/Abraham2106/ripman/actions/runs/49078328914). Comprobar también el SHA de entrega en [Actions](https://github.com/Abraham2106/ripman/actions). |

## Prueba con una wallet real (Lace)

El 13 de diciembre se probó el sitio público con Lace en Chrome. La wallet era nueva, de prueba y en Preprod, fondeada con 10,000 tADA del faucet en una sola salida.

Esa prueba encontró un fallo. Abrir un adelanto reserva la salida de ada más grande como colateral y emite los claims desde otra. Con una sola salida, la operación se rechazaba con un mensaje genérico. Se corrigió en [#20](https://github.com/Abraham2106/ripman/pull/20): si la wallet tiene una sola salida, `openAdvance` primero se envía 5 ada a sí misma. Además, la página muestra el error de la wallet. Una wallet nueva firma cuatro veces la primera vez.

| Paso | Bloque | Cardanoscan |
|---|---:|---|
| Separar 5 ada | 5523297 | [36a66716c1c4…](https://preprod.cardanoscan.io/transaction/36a66716c1c42e22e7d317672e7f3b2948b41f87cc1d1356e570a681614f40ad) |
| Registro del guard | 5523304 | [96fe108c5aec…](https://preprod.cardanoscan.io/transaction/96fe108c5aec95d2667e0fc2e0bf16309a86544a69c028649ed3ea356b4f895b) |
| Fund del contrato | 5523306 | [d8f7495fbb82…](https://preprod.cardanoscan.io/transaction/d8f7495fbb824a17fa631238218bd2b9bdc6279105a6d838e6b5405bea01a47f) |
| Emisión del claim | 5523318 | [5b44f2f6e986…](https://preprod.cardanoscan.io/transaction/5b44f2f6e9860d648e2ee3379a800845d1a88121b7c42d596fa44d7db227ff8f) |

El claim `f901e041008e7a56db695682a5a5d3b26cc3a10826f452a4ff238bae000001a26e05bec0` quedó en la wallet de Lace. Esa wallet es `addr_test1qpeunlkl6jqf5mg5we03j266nlmd2mw9rdzn8cfd8vyp8jkk90hdeewxjly4l6zenwhar6x3wfla32qctr02f6usq0ds9rwx3z`. Las cuatro firmas tardaron unos 12 minutos en total. Cada paso espera a que el anterior se confirme y a que la wallet lo vea.

## Punto de partida para quien retoma

**La operación ya se cerró. No ejecutar open, issue, trade, settle ni exit para comprobarla.** El token se quemó. Consultar el historial es suficiente. Un nuevo intento consumiría fondos de prueba y produciría otra operación.

La tesorería tenía 90 tADA en la consulta del 13 de diciembre posterior a ambas pruebas (punta de Preprod 5523493, una salida con 90 000 000 lovelace). Verificar capacidad antes de una nueva operación.

La dirección administradora ya estaba financiada. Se reutilizó el saldo existente en lugar de solicitar más fondos al faucet. Se crearon tres wallets distintas, con 35 tADA iniciales para el proveedor, 120 para el inversor y 20 para el keeper. La wallet del administrador financió estas tres. El despliegue existente ya tenía 200 tADA en la tesorería. Se verificaron seis transacciones y se reutilizaron los contratos.

El proveedor vendió un claim de 100 tADA por 94. El keeper liquidó 99 en la bóveda y 1 en la dirección de comisión. El inversor quemó el token y recibió 98,427343 tADA al cobrar. La comisión de compra fue 0,223076 tADA y la de salida 0,572657. Son valores observados en esta prueba.

| Etapa | Bloque | Cardanoscan |
|---|---:|---|
| Distribución de tADA | 5522819 | [352c08a9f2f5…](https://preprod.cardanoscan.io/transaction/352c08a9f2f5e79e72e9f379cdba39f0e3810f94f03cae1827e87721e23767c2) |
| Registro del guard | 5522824 | [abec15f5a667…](https://preprod.cardanoscan.io/transaction/abec15f5a667cd45d2d95f78355725bcdede08eb85f1f53768b2b8bc86598602) |
| Fund | 5522825 | [c6078767e9b1…](https://preprod.cardanoscan.io/transaction/c6078767e9b194f6dc48501e8664e5d27fc679c905f22527b5faab1e7ed7516b) |
| Emisión | 5522828 | [ca1aab58e7c2…](https://preprod.cardanoscan.io/transaction/ca1aab58e7c25cf2106e218050498e4aa01b600d22dcce4b868bacde4f076267) |
| Oferta | 5522830 | [1fcc3f7c91b8…](https://preprod.cardanoscan.io/transaction/1fcc3f7c91b8f16b834a2d050116ec53ce93337a689c7c0457750e2457f891d5) |
| Compra | 5522831 | [89b10a53ab6e…](https://preprod.cardanoscan.io/transaction/89b10a53ab6e8ccbf5a9f95a3da0afca2708a80a3d09149ff47ce9002bb1f28e) |
| Liquidación | 5522835 | [ec821a387c32…](https://preprod.cardanoscan.io/transaction/ec821a387c32d18805e5b8e981b260fd5ffa1b1f27fdb95ac0697281dc818ce1) |
| Cobro y quema | 5522845 | [67ee6f34cf4b…](https://preprod.cardanoscan.io/transaction/67ee6f34cf4bba4f80b2d62e2fb16161b1fdaab27796778c0b69aa1af00a6ab0) |

Unidad del claim

```text
eff7ba03ef9e5dd399fccdbf3d6bf9864c4b99cf621949f7751dab52000001a26d630298
```

## Cómo se hizo

1. Dos trabajadores Claude Sonnet 5.5 High revisaron el operador, CI y la interfaz. Opus 5.5 High contrastó los criterios de aceptación. Recibieron código y documentación. Codex realizó cambios, firmas locales y verificaciones. Los dictámenes de los modelos son revisiones estáticas.
2. Se cotejaron el blueprint CIP-57, los scripts derivados y las direcciones con el manifiesto. Demeter expuso la API compatible con Blockfrost. Se validó que la magia de red fuera 1. El identificador CIP-30 de testnet por sí solo no diferencia Preprod y Preview.
3. Se usaron MeshWallet y cuatro direcciones de prueba. El SDK comprobó el Fund, sus referencias de respaldo y el neto antes de comprar. El primer proceso se detuvo después de Fund. Se consultaron los metadatos 8021 y la semilla original aún disponible, y se retomó desde emisión sin repetir Fund.
4. Después de liquidar, una primera lectura dio `unverified`. Se mantuvo el bloqueo hasta obtener `settled` y `indexed-fund` en una nueva sesión. La salida 0 de liquidación contenía 99 millones de lovelace. El cobro se hizo con `exit-only`, que valida esa referencia y no puede volver a liquidar.
5. Se consultaron los movimientos por hash y la cantidad final del activo desde otra lectura. La prueba de este recorrido es el historial público. La consulta de un claim ya quemado puede devolver `pending`, ya que no hubo entrega mediante el meter.

## Repetir la verificación sin firmar

Desde la raíz del repo con Node 24, Aiken 1.1.24 y just 1.59.0. Para las lecturas en línea configurar solo una clave Preprod de Demeter o Blockfrost como indica [LAUNCH](LAUNCH.md). No se necesita una frase de recuperación.

```sh
just build
node off-chain/scripts/check-preprod.mjs
node off-chain/scripts/live-preprod.mjs
node off-chain/scripts/live-preprod.mjs flow
node frontend/smoke/public-build.mjs
```

Comprobar que se imprimen ocho bloques válidos, una variación de 98427343 lovelace y la confirmación de quema. Para las pruebas locales correr `just verify` en Linux o WSL con Yaci DevKit instalado. Esa red efímera es independiente de los datos de Preprod.

## Custodia y publicación

Las claves de los tres roles nuevos están cifradas por Windows DPAPI en el perfil del usuario, dentro de `~/.ripman/preprod`. El administrador usa el archivo local ignorado `off-chain/.env.local`. El registro operativo `events.jsonl`, las referencias y los bloqueos permanecen fuera de Git. No copiar ese directorio a Vercel, GitHub, chats ni agentes. DPAPI depende de la cuenta Windows original. Para otro operador conviene crear wallets desechables propias.

La web pública pide al visitante su clave Demeter para operaciones en vivo. La página de comprobantes permite consultar los enlaces sin claves. La distribución de producción limita el manifiesto a Preprod, excluye secretos de Vite y se revisa antes de desplegar solo `frontend/dist`.

## Repetir la prueba de Chromium headless

El archivo [frontend/smoke/preprod.mjs](../frontend/smoke/preprod.mjs) inyecta dos proveedores CIP-30 simulados con los nombres Lace y Eternl. Ambos devuelven una dirección pública conocida y no implementan firma. Playwright intercepta únicamente las lecturas del host ficticio de prueba. El proceso local las consulta en Demeter con la clave Preprod y devuelve los datos al navegador. Esta prueba no cubre el diálogo de permisos de las extensiones ni la conexión directa del navegador con el proveedor sin intermediario.

Con las dependencias de off-chain instaladas, ejecutar desde la raíz en un entorno con Playwright y Chromium. Configurar solo `DEMETER_API_KEY_PREPROD` en el proceso o el archivo local ignorado. No se necesita el mnemonic.

```sh
node --input-type=module <<'JS'
import { chromium } from "playwright";
import { verifyPreprod } from "./frontend/smoke/preprod.mjs";
const browser = await chromium.launch({ headless: true });
try { await verifyPreprod(browser); }
finally { await browser.close(); }
JS
```

## Guion para el jurado

1. Abrir la evidencia pública sin wallet y seguir los enlaces de Fund, emisión y compra en Cardanoscan.
2. Comparar la salida de liquidación de 99 tADA con el pago de 1 tADA a la dirección de comisión. Mostrar que el cobro consume esa salida y quema el token.
3. Ejecutar la verificación del recorrido desde el SDK. Explicar el valor DevX de repetir estas verificaciones desde otro proyecto sin depender de la interfaz.

## Hacia dónde vamos

1. **Validación de navegador.** Lace ya está validada con conexión y firmas reales (ver arriba). Falta Eternl. La interfaz muestra el paso, el estado y los comprobantes. La prueba real antecede esos cambios.
2. **CI y entrega.** Verificar el resultado real de GitHub Actions en la rama de entrega. Revisar el guion del jurado con los enlaces de esta página. No confundir pruebas locales con CI remota.
3. **Robustez del SDK.** Integrar la recuperación por etapa en la API pública y cubrir las lecturas inconsistentes tras la confirmación. No reintentar firmas automáticamente. Distinguir cobro con quema y entrega al titular.
4. **Después del hackathon.** Completar Modify, pausa y reanudación reales, historiales largos y respaldos ambiguos. Solicitar revisión independiente antes de considerar fondos reales. El Playground queda para después de construir la plataforma.

### Espera de Lace al abrir un adelanto

La prueba real de cuatro firmas tardó unos 12 minutos. La estimación de
8 minutos de sincronización procede de observar los intervalos entre bloques
y avisos. No equivale a una medición interna de Lace. La interfaz ahora
distingue envío, confirmación y sincronización. Se evitan lecturas repetidas
del indexador durante el retraso, sin adelantar la siguiente firma.

Antes de activar selección de entradas desde el proveedor, probar en Lace
real una entrada recién confirmada que todavía no aparezca en CIP-30.
Comprobar la firma requerida y la aceptación por la red, incluyendo wallets
con varias direcciones, cambio, colateral y semilla reservada. Si no hay
evidencia antes de las 09:00 de Costa Rica, diferir esa optimización.
Objetivo por validar: dos minutos más tiempo humano de firma. El formulario
debe usar el último SHA de main, después de CI y aprobación de merge.

### Recuperación ante fallos en Preprod

- Para continuar, la wallet y una nueva lectura del proveedor deben coincidir en
  el hash y el índice de al menos una salida. Si la segunda lectura falla o
  discrepa, la interfaz retira el comprobante y vuelve a esperar. Esto requiere
  un proveedor fiable y una wallet legítima. No garantiza finalidad de bloque.
- Si el envío supera 60 segundos, su resultado es desconocido. La espera de
  confirmación y sincronización tiene un límite separado de cinco minutos.
  Ninguno de estos plazos cancela una transacción ni provoca un reenvío.
- Ante una interrupción, conservar los hashes, revisar actividad de la wallet
  y Cardanoscan Preprod, y verificar qué pasos llegaron a cadena antes de
  iniciar otra operación. Una firma anterior puede haber surtido efecto.
  El bloqueo de acciones simultáneas es por instancia de la interfaz.
  Recargar o abrir otra pestaña no recupera el bloqueo ni los comprobantes.
- La comprobación en Chromium usa eventos simulados. Repetir el flujo con
  Lace real en Preprod antes de afirmar mejoras de latencia o compatibilidad.

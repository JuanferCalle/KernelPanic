# Presupuesto de rendimiento y checklist de QA (SCRUM-19)

## Presupuesto

Los mismos valores están en `src/budget.jsx` y el panel **Rendimiento** los compara en vivo.

| Métrica | Presupuesto | Medido (14 dic 2026, Sprint 4) |
|---|---|---|
| FPS | ≥ 30 (meta 60) en portátil de gama media | Recepción 144 · Sala de racks con linterna 110 · Alerta roja con linterna y glitch 63 · Bóveda 144 (*) |
| Draw calls por cuadro | ≤ 600 | 47–130 en esas vistas |
| Triángulos por cuadro | ≤ 1 500 000 | 35k–91k en esas vistas |
| Peso por modelo `.glb` | ≤ 3 MB | mapa 2.34 MB · brazos 0.55 MB · linterna 0.07 MB |
| Carga inicial (build de producción, sin caché) | ≤ 10 s | 8.3 s la primera vez (los shaders se compilan en frío) y 3.4–4.0 s después |

Los conteos incluyen todas las pasadas de un cuadro: cámara, sombras, contorno y postprocesado.

(*) Medido con Chrome y la GPU integrada AMD Radeon (Direct3D 11) de un portátil, a 1280×720, promediando 5 s por vista. La pantalla del equipo limita el máximo a 144. Prueba de 5 minutos en la vista más cargada (Sala de racks con linterna, cajas con física y glitch WebGPU activo, cámara fija): mínimo 53 FPS, percentil 5 de 60 y mediana de 68. Falta repetir la medición en la URL pública, donde se suma la descarga (≈ 3 MB de modelos, ≈ 1.3 MB de JavaScript y 0.7 MB más de `three/webgpu` si el navegador tiene WebGPU).

### Decisiones que mantienen el presupuesto

- La geometría estática del mapa se fusiona por material: 234 piezas pasan a ~50 draw calls por pasada.
- Las sombras de las luces fijas de Recepción se calculan al inicio y se congelan.
- La sombra de la linterna solo se actualiza mientras está encendida.
- Las luces de las zonas se agrupan: 1 o 2 luces reales por zona en vez de los 70 puntos de luz del `.blend`.
- Las colisiones usan un STRtree (jsts) con los ~22 mil triángulos que tienen colisión: cada consulta solo revisa los triángulos cercanos al jugador o al rayo. Las cajas con física usan ese mismo índice para chocar con los muros: no se duplica el mapa en cannon-es.
- El glitch TSL se actualiza a ~20 Hz en un renderer WebGPU aparte y `three/webgpu` se descarga solo si el navegador tiene WebGPU.
- Las chispas son partículas en GPU: la trayectoria la calcula el vertex shader, no JavaScript.
- Los materiales nuevos (llave, tinta UV, hologramas, cajas, texto 3D) se precompilan antes de "Comenzar".

## Checklist de pruebas (antes de cerrar una historia)

**Carga y consola**
- [ ] La escena carga sin errores ni advertencias graves en la consola.
- [ ] Carga en menos de 10 s en la URL pública.

**Rendimiento** (con el panel Rendimiento)
- [ ] FPS ≥ 30 en Recepción, en la Sala de racks con la linterna encendida y durante la alerta roja.
- [ ] Draw calls y triángulos dentro del presupuesto en esas mismas vistas.
- [ ] Ningún `.glb` supera 3 MB.

**Juego**
- [ ] El temporizador arranca en 10:00 al presionar "Comenzar"; al llegar a 00:00 aparece la derrota y se puede reintentar.
- [ ] El mouse gira la cámara y la vista vertical no se voltea.
- [ ] Al apuntar a un objeto interactivo, se resalta y la mira cambia; al dejar de apuntarlo, el resaltado desaparece.
- [ ] Linterna: aparece el mensaje al recogerla, F la enciende y la apaga. El haz es ancho y de cerca no encandila.
- [ ] Zonas oscuras sin linterna: aparece "Está demasiado oscuro para ver" y los objetos no se resaltan.
- [ ] Puzzle 1: el código correcto abre el panel con animación y muestra la tarjeta; uno incorrecto muestra "Acceso denegado".
- [ ] Inventario: lo recogido aparece en la barra y en TAB. La nota sale al abrir el panel; la tarjeta abre la puerta de la Sala de racks y se conserva hasta usarla en la puerta blindada. El plano no ocupa espacio: muestra el minimapa.
- [ ] Llaves (SCRUM-25): el HUD muestra "LLAVES n/3" y se ilumina el ícono de cada llave encontrada. La llave roja no se ve ni se resalta con la linterna apagada; con la luz encima brilla en rojo.
- [ ] Pistas (SCRUM-29): la nota del turno se abre como hoja HTML 3D y se cierra con clic o E. La placa muestra "FUNDADA EN 1987" en texto 3D. La tinta UV de Enfriamiento es una mancha sin la linterna y se lee con ella.
- [ ] Tablero (SCRUM-26): los interruptores 1 a 4 se activan solo en el orden 3-1-4-2. Uno fuera de orden lanza chispas y apaga todos; el 5 y el 6 están "quemados". Con el orden correcto baja la palanca, la Bodega se ilumina y su puerta se desbloquea.
- [ ] Bodega (SCRUM-27): los 4 cajones se abren y cierran con animación; el 3 tiene la nota "0x7F". La caja fuerte pide 4 dígitos: 0127 la abre (y aparece la llave USB); otro código suena a error y la caja sigue cerrada. Sin energía, el teclado está apagado.
- [ ] Puerta final (SCRUM-31): con llaves faltantes, las cerraduras que tienes se ponen en verde, las otras destellan en rojo y el mensaje dice cuántas faltan. Con las 3, la consola acepta `reboot`. Al salir, las luces parpadean, la puerta se abre y aparece la victoria con el tiempo.
- [ ] Física (SCRUM-32): las cajas del Pasillo y de la Bodega caen, rebotan, se empujan al caminar contra ellas, se levantan con clic y se lanzan con otro clic. No atraviesan el piso ni los muros.
- [ ] Audio (SCRUM-33): el sonido arranca con "Comenzar". En las zonas oscuras el zumbido se vuelve grave y se oyen golpes lejanos. Los racks suenan más fuerte al acercarse. Hay efectos al encender la linterna, abrir cajones, recoger objetos y equivocarse. Suena la alarma en la alerta roja. N o el botón de la pausa silencian todo.
- [ ] Glitch (SCRUM-35): con WebGPU, el video wall y los monitores fallan levemente, más fuerte en la alerta roja y al máximo durante el reinicio. Sin WebGPU (el panel dice "sin WebGPU"), el juego funciona sin el efecto.
- [ ] Con menos de 2 minutos las luces pasan a rojo intermitente.
- [ ] El paso del Pasillo parpadea de vez en cuando y luego se estabiliza.
- [ ] No se atraviesan paredes, racks ni muebles, y no hay bloqueos invisibles.
- [ ] Recorrido automático (solo en desarrollo): `window.__kp.dev.start()` y luego `__kp.dev.use('<nombre o texto de la acción>')` para cada paso. Para cada paso busca un punto al que se llegue caminando desde la posición actual (mismas colisiones y puertas cerradas), apunta con la mira y hace clic con la lógica del juego. El 14/12/2026 el recorrido completo, desde la linterna hasta `reboot`, terminó en victoria sin pasos fallidos.

**Despliegue**
- [ ] El push a `main` termina el workflow en verde y la URL pública muestra la versión nueva.

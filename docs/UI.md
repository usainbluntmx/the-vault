# THE VAULT — contrato de UI

La queja de The Pit fue exceso: texto, pantallas y opciones. Aquí la UI es parte
del juego, no documentación. **Si hay que leer para jugar, está mal.**

## Las cuatro pantallas

### 1. MAP
- Un camino vertical con 5 nodos jugables y 2 candados al fondo.
- Cada nodo: nombre (1–2 palabras), calaveras (1–3), mejor loot.
- Un avatar mínimo que se mueve al nodo seleccionado.
- Acción única: tocar un nodo.
- Sin párrafos, sin stats, sin menú.
- Dock flotante fijo al fondo (PROFILE / RANKS / HOW TO PLAY) con icono y label,
  safe-area inferior y pestaña activa; nunca botones sueltos al final del scroll.

### 2. DOOR
- Nombre de la bóveda, grande.
- **Una** regla en 3–5 palabras: `CADA ORDEN CUESTA 5s`, `NO VES TU LOOT`, `AGUANTAR CUESTA RELOJ`.
- Entrada + tope de pago, en una línea.
- Un botón: `ENTER`.
- Sin descripciones, sin tooltips obligatorios.

### 3. RUN (la única pantalla que importa)
- Gráfica de precio a todo el ancho (velas o línea; línea + último precio).
- Barra de reloj horizontal, grande, que se acorta. Cada orden le arranca un segmento visible.
- Loot: número mono enorme. En `HIDDEN_LOOT` se muestra `???` y la gráfica pierde el eje de equity.
- Dos botones: `LONG` / `SHORT`. Un selector de 3 niveles de leverage (máx de la bóveda).
- `EXTRACT` siempre visible, nunca escondido en un menú.
- Sin tabs, sin modales, sin settings, sin chat, sin historial.

### 4. RESULT
- Loot final y multiplicador.
- `RETRY` / `MAP`.
- Una línea: `VAULT LOCKED` o `EXTRACTED`.
- Sin desglose de trades.

## Reglas de copy

- Label ≤ 4 palabras.
- Explicación ≤ 1 línea y solo si es la primera vez.
- Números siempre en mono y con separador de miles.
- Nada de jerga de infraestructura: no "commit", no "delegate", no "settle", no "ER".
- El estado del sistema se dice en lenguaje de juego: `OPENING`, `LOCKED`, `EXTRACTING`.

## Visual

- Fondo abismo (`#05070C`), superficie (`#0B1018`), línea (`#1A2230`).
- Acento ácido (`#C6FF3D`) para loot y acciones; rojo (`#FF4D3D`) solo para alarma/cierre.
- Tipografía: display condensada para números (Space Grotesk / Archivo), mono para cifras (IBM Plex Mono).
- Un solo gesto fuerte: la barra de reloj. Todo lo demás respira.
- Animación: 120–200 ms, ease-out. Nada rebota.
- Sonido opcional: tick a 10 s, golpe al operar, caja registradora al extraer.

## Prohibido

- Párrafos de lore.
- Más de una acción primaria por pantalla.
- Botones que abren otro panel para confirmar.
- Mostrar la mecánica dos veces (tutorial + tooltip + ayuda).
- Copiar assets de Mario/Nintendo. El formato de mapa se toma; el arte es original.

# BITSHIPS

**Jugar:** https://jaredartt.github.io/bitships/

Juego de navegador pixelart, top-down y con físicas: pulsas **PLAY**, entras en una arena llena de bots y les rompes bits para subir de nivel y reconstruir tu nave. Cada partida empieza de cero; si mueres o sales, se acaba.

## Niveles y garaje

- **1 XP** por cada bit que destruyes y **5 XP** por cada core. Cada **10 XP** subes un nivel y ganas **1 coin**.
- Al subir de nivel aparece un botón junto al de pausa: te lleva al **garaje** cuando quieras, desaparecido del mapa, durante **20 segundos**. Ves tu nave tal como la dejó la pelea.
- En el garaje: toca un bit para **TURN** (45°), **REPAIR** (1 coin) o **DELETE**; elige uno abajo y toca un hueco para comprarlo y ponerlo. Al guardar (o al acabarse el tiempo) vuelves a un sitio seguro. Lo que no esté conectado se queda atrás.
- Los bots siguen las mismas reglas: suben de nivel, reparan y compran.

## Controles

- **Un joystick (izquierda):** cerca del centro gira y apunta; empujado más allá del círculo punteado, además vuela.
- **Botones (derecha):** uno por cada cosa que puedas activar: cada tipo de arma (se mantiene pulsado), escudos (se encienden y apagan; gastan carga) y boost (hélices; gasta combustible). Puedes deslizar el dedo entre botones.
- La mirilla (un circulito delante de la nave) marca hacia dónde disparas.
- Arriba: el top 3, tu nivel y XP, y pausa. Funciona en vertical y horizontal.
- Ordenador: WASD, ratón, espacio, Shift (boost), E (escudo), G (garaje).
- Cuantas más hélices mirando atrás, más corre el boost.

## Daño y destrucción

- La destrucción es **píxel a píxel**: cada impacto abre un cráter por el lado por donde entra, los píxeles salen volando con físicas (rebotan en naves y paredes, y desaparecen a los 2 segundos) y lo que se queda suelto se cae. Los disparos pasan por los agujeros, y si la resistencia no gasta todo su daño (o un escudo se rompe), siguen hacia delante hasta el siguiente bit. Un bit funciona mientras le quede al menos el 30 % de sus píxeles; por debajo se apaga (se ve gris) y quedan píxeles sueltos de función, con la misma resistencia. Si eso le pasa a un conector, todo lo que colgaba de él sale volando. Si le pasa al core, la nave muere. La idea viene de [Cortex Command](https://github.com/cortex-command-community/Cortex-Command-Community-Project).
- Cada golpe usa la tirada de **Pokémon**: entre el 85 % y el 100 % del daño, y 1 de cada 24 es crítico (x1,5).
- Más **resistencia** = menos píxeles perdidos por golpe. Más **daño** = más píxeles.
- La cámara tiembla según daño final ÷ resistencia (técnica de "trauma" de Squirrel Eiserloh). Se regula en ADMIN > World.

## Regeneración

Toda nave que pase **10 segundos sin recibir daño** cura sola los bits que **todavía funcionan** (30 % o más), píxel a píxel y de uno en uno (1 segundo por bit): core, conectores y después lo demás. Un bit apagado o caído no vuelve solo: se repara o se compra en el garaje.

## Armas y bloques

- **Con botón:** Laser, Heavy Cannon, Rocket Launcher (explosión), Homing Missile (persigue), Scatter Gun, Gatling, Railgun (atraviesa), Flamer, Mine Layer (minas detrás), Tesla Coil (rayo que apunta solo), Repulsor (empuja y devuelve disparos), EMP (apaga armas y escudos), Cloak (invisible hasta que disparas), Shield y Boost.
- **Automáticos:** Auto Turret, Point Defense (destruye proyectiles), Repair Bay (repara aunque te estén dando), Gyroscope (gira más rápido).
- **Cuerpo a cuerpo y estructura:** Spike, Drill, Buzz Saw, Connector, Plated Connector.

Ideas sacadas de [Reassembly](https://www.anisopteragames.com/docs/) y [Cosmoteer](https://www.gamepressure.com/newsroom/cosmoteer-railgun-and-other-weapons/zf4bf3), con código propio.

## Admin (`admin.html`, botón ADMIN del menú)

- **Bits:** pinta cada bit, cambia coste, resistencia, daño, peso, etc. Crea o borra bits.
- **World:** color de fondo (hex o selector), estrellas, arena, bots, XP, niveles, coste de reparar y tiempo de garaje. "Starting coins" sirve para probar bloques: con coins de salida, el garaje está disponible desde el principio.
- **Data:** publicar y copia de seguridad.

Los cambios se guardan al momento **en ese dispositivo**. Para que queden en el repo (y en todos tus dispositivos) usa **PUBLISH** con un token de GitHub *fine-grained* limitado a este repo, con permiso **Contents: Read and write**.

## Para desarrollar

Sin build: HTML + JavaScript. Los datos del juego están en `data/gamedata.json`.

```bash
npm test
```

```bash
python3 -m http.server
```

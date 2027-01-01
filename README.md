# BITSHIPS

**Jugar:** https://jaredartt.github.io/bitships/

Juego de navegador pixelart, top-down y con físicas: construyes tu nave con **bits** de 8×8, entras en una arena llena de bots y destrozas sus cores para ganar coins.

## Cómo se juega

- **Móvil:** pulgar izquierdo para moverte, pulgar derecho para apuntar y disparar.
- **Ordenador:** WASD + ratón.
- **Garage:** compra bits y monta hasta 8 naves. Los bits solo se enganchan al core o a conectores.
- **Coins:** 1 por core destruido, +1 por cada 5 bits extra de la nave destruida.

Consejo: ábrelo en el móvil y usa "Añadir a pantalla de inicio" para jugar a pantalla completa.

## Controles

- **Un joystick (izquierda):** cerca del centro gira y apunta; empujado más allá del círculo punteado, además vuela.
- **Botones (derecha):** uno por cada cosa que puedas activar: cada tipo de arma (se mantiene pulsado), escudos (se encienden y apagan; gastan carga) y boost (hélices; gasta combustible). Puedes deslizar el dedo entre botones.
- Arriba: el top 3 y pausa. Funciona en vertical y horizontal.

## Daño y destrucción

- La destrucción es **píxel a píxel**: cada impacto abre un cráter por el lado por donde entra, los píxeles salen volando y lo que se queda suelto se cae. Los disparos pasan por los agujeros, y si la resistencia no gasta todo su daño (o un escudo se rompe), siguen hacia delante hasta el siguiente bit. Un bit funciona mientras le quede al menos el 30 % de sus píxeles; por debajo se apaga (se ve gris) y quedan píxeles sueltos de función, con la misma resistencia. Si eso le pasa a un conector, todo lo que colgaba de él sale volando. Si le pasa al core, la nave muere. La idea viene de [Cortex Command](https://github.com/cortex-command-community/Cortex-Command-Community-Project).
- Cada golpe usa la tirada de **Pokémon**: entre el 85 % y el 100 % del daño, y 1 de cada 24 es crítico (x1,5).
- Más **resistencia** = menos píxeles perdidos por golpe. Más **daño** = más píxeles.
- La cámara tiembla según daño final ÷ resistencia (técnica de "trauma" de Squirrel Eiserloh). Se regula en ADMIN > World.

## Nunca te quedas sin nave

Las piezas iniciales (4 conectores, 3 láseres, 2 hélices; se cambian en ADMIN) son gratis para siempre. Si lanzas una nave sin armas, vuelas la Rookie gratis. En el Garage, ⋯ > FREE ROOKIE la vuelve a montar.

## Admin (`admin.html`, botón ADMIN del menú)

- **Bits:** pinta cada bit, cambia coste, resistencia, daño, peso, etc. Crea o borra bits.
- **World:** color de fondo (hex o selector), estrellas, arena, bots y reglas de coins.
- **Data:** publicar, copia de seguridad y trucos para probar.

Los cambios se guardan al momento **en ese dispositivo**. Para que queden en el repo (y en todos tus dispositivos) usa **PUBLISH** con un token de GitHub *fine-grained* limitado a este repo, con permiso **Contents: Read and write**.

## Para desarrollar

Sin build: HTML + JavaScript. Los datos del juego están en `data/gamedata.json`.

```bash
npm test
```

```bash
python3 -m http.server
```

# Revisión tras la apertura (16:02 Madrid)
Lee antes robot/ia/comun.md. Es una revisión corta: ajustar, no reinventar.
1. git pull. Comprueba que el robot está vivo (ver comun.md).
2. COMPROBACIÓN PARA AHORRAR (con python, sin web), para cada inversor:
   - cuánto se mueve hoy cada posición frente a su último cierre en precios.json;
   - lo cerca que está de su stop o de su objetivo;
   - si queda alguna orden pendiente atascada.
   Si nada se mueve más de un 3 % (5 % en apalancados y bitcoin), nada está a menos de un 3 % del stop o del objetivo y no hay órdenes atascadas: responde «Apertura tranquila, sin cambios» con el dato más relevante y TERMINA, sin commit.
3. Si algo se mueve: 3-5 búsquedas web sobre lo que se mueve. Decide mantener, ajustar o vender. Compras nuevas solo con un catalizador claro de hoy.
4. Si cambias algo: órdenes o ajustes, más una nota de diario "Apertura: …" (2-4 frases) para ese inversor. Commit "Revisión apertura YYYY-MM-DD".

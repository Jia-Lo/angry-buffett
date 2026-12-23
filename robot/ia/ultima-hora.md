# Revisión de última hora (21:02 Madrid; queda ~1 h para el cierre)
Lee antes robot/ia/comun.md. Es una revisión corta: ajustar, no reinventar.
1. git pull. Comprueba que el robot está vivo.
2. Empieza por el gemelo sin Cerebro (data/gemelo/): misma revisión que Little Warren, sin mirar data/cerebro/ ni data/oraculo/, con sus órdenes en data/gemelo/ordenes.json (sin nota de diario si no cambia nada). Luego, con python, para cada inversor: cómo va hoy cada posición, la cartera frente al S&P 500 y la cercanía a stops y objetivos. Si nada se mueve más de un 3 % (5 % en apalancados y bitcoin) y nada está a menos de un 3 % del stop o del objetivo, no busques en la web.
3. Si algo se mueve: 3-5 búsquedas sobre la tendencia del día y los valores afectados. Ajusta o vende si hace falta. Compras solo con un catalizador de hoy.
4. SIEMPRE: añade una nota de diario "Última hora: …" (2-4 frases) en los dos notas.json. Commit "Revisión última hora YYYY-MM-DD".

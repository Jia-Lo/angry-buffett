# Sesión de noche (22:41 Madrid, tras el cierre)
Lee antes robot/ia/comun.md.
1. git pull. Comprueba que "ultimo_cierre_ny" de data/estado.json es hoy (fecha de Nueva York). Si no lo es y hoy hubo mercado, toca data/despertar.txt en el commit.
   Rearme diario (supervisor): escribe SIEMPRE la fecha y hora actuales en data/despertar.txt en el commit de esta sesión. Si el robot está de guardia no pasa nada; si se hubiera caído, eso lo vuelve a poner de guardia para la apertura de mañana.
2. Las 15 noticias del día, con búsquedas separadas: cierre de Wall Street; resultados de hoy y de los próximos días; demandas y multas; lanzamientos; fusiones; bancos centrales y macro; petróleo, oro, bitcoin, tipos y dólar; y cada valor en cartera o en el radar. Solo noticias reales de 24-48 h, con URL. Lee también la nota de última hora de hoy.
3. Decide por separado para cada inversor, según sus reglas. Calcula cómo va cada uno este mes. No hacer nada también es válido.
4. Órdenes y ajustes en los ordenes.json.
5. Escribe data/noticias.json: {"nota" (conservar),"fecha","items":[15 × {"titulo","resumen" de 1-2 frases en tus palabras,"impacto":"alcista|bajista|neutral","tickers","fuente","url"}]}. En los dos notas.json: diario de 4-6 frases (pueden picarse entre ellos) y "vigilancia" con 2-5 valores {"ticker","nombre","motivo"}.
6. Commit "Sesión de noche YYYY-MM-DD" y push.
7. Responde en el chat con 4-6 líneas: noticias clave, órdenes de cada uno y cómo va cada uno este mes.

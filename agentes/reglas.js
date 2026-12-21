// Reglas de coherencia del agente. Son las mismas que aplica el robot (robot/agentes.py):
// si cambias una, cambia la otra.
window.validarAgente = function (c, u) {
  const err = [], av = [];
  const perf = u.perfiles[c.riesgo];
  if (!perf) return { err: ["Elige un perfil de riesgo."], av };
  const coma = x => String(Math.round(x * 10) / 10).replace(".", ",");
  const n = perf.nombre.toLowerCase();
  const rent = +c.rentabilidad_mensual || 0;
  const nombre = (c.nombre || "").trim();
  if (!nombre) err.push("Ponle un nombre a tu agente.");
  else if (["little warren", "angry buffett"].includes(nombre.toLowerCase())) err.push("Ese nombre ya está cogido: elige uno propio.");
  if (rent > 10 && c.riesgo !== "agresivo")
    err.push(`Pedir más de un 10 % al mes con un perfil ${n} es incompatible: solo un perfil agresivo puede perseguir esa rentabilidad (y aun así es muy difícil).`);
  else if (rent > perf.rent_max)
    err.push(`Con un perfil ${n}, lo coherente es pedir como mucho un ${coma(perf.rent_max)} % al mes. Baja la rentabilidad o sube el riesgo.`);
  const mercados = c.mercados || [], cripto = c.cripto || [], sectores = c.sectores || [];
  if (!mercados.length && !cripto.length) err.push("Elige al menos un mercado donde invertir.");
  if (cripto.length && c.riesgo === "conservador") err.push("Las criptomonedas pueden caer un 50 % en semanas: no encajan con un perfil conservador.");
  else if (cripto.length > 2 && c.riesgo === "moderado") av.push("Con un perfil moderado, más de 2 criptomonedas es mucho riesgo: solo irá un 5 % de la cartera a cripto.");
  const deAcciones = u.mercados.filter(m => m.acciones_eeuu || m.acciones_nasdaq || m.acciones_europa).map(m => m.id);
  if (mercados.some(m => deAcciones.includes(m)) && !sectores.length) err.push("Has elegido mercados de acciones pero ningún sector: marca al menos uno.");
  if (mercados.length && mercados.every(m => m === "bonos" || m === "oro") && !cripto.length && rent > 2)
    err.push("Solo con bonos y oro no se puede esperar más de un 2 % al mes: añade mercados de acciones o baja la rentabilidad.");
  const [lo, hi] = perf.stop, stop = +c.stop_pct;
  if (!(lo <= stop && stop <= hi)) err.push(`Con un perfil ${n}, el stop-loss debe estar entre ${lo} % y ${hi} %.`);
  const mp = +c.max_posicion_pct;
  if (mp > perf.max_pos) err.push(`Con un perfil ${n}, ningún valor debería pesar más del ${perf.max_pos} % de la cartera.`);
  const ef = +c.efectivo_min_pct;
  if (ef < perf.efectivo_min) err.push(`Un perfil ${n} necesita al menos un ${perf.efectivo_min} % en efectivo como colchón.`);
  if (ef >= 40 && rent > 4) err.push("Con un 40 % o más parado en efectivo no se puede perseguir más de un 4 % al mes.");
  const cap = +c.capital;
  if (!(cap >= 1000 && cap <= 1000000)) err.push("El capital inicial debe estar entre 1.000 € y 1.000.000 €.");
  if (c.horizonte === "dias" && c.riesgo === "conservador") av.push("Invertir a días con un perfil conservador casa poco: entrar y salir rápido es arriesgado.");
  if (c.horizonte === "anos" && rent > 4) av.push("A varios años, lo realista es bastante menos de un 4 % al mes.");
  if (c.estilo === "dividendos" && rent > 3) av.push("Las empresas de dividendos suben despacio: más de un 3 % al mes será difícil.");
  if (mp * Math.max(1, mercados.length + cripto.length) < 100 - ef && mp < 10) av.push("Con un peso máximo tan bajo por valor, parte del dinero puede quedarse en efectivo.");
  return { err, av };
};

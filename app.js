/* Little Warren vs Angry Buffett · carteras en directo */
(() => {
  const C = { warren: "#2B3DFF", angry: "#E5383B", rival: "#7D8491", sube: "#0A9F5C", baja: "#E5383B", tinta: "#14152B", t2: "#5B6070", t3: "#8A8F9C", linea: "#E3E5EA" };
  const tema = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  // Paleta validada para los avatares: el color sigue a la acción, no a su posición en la lista
  const PALETA = ["#257de0", "#f47230", "#00a888", "#6a4ce2", "#e24d8b", "#008a17", "#d28e05", "#ec4647"];

  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const n = (v, d = 2) => Number(v || 0).toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: "always" });
  const eur = (v, d = 2) => n(v, d) + " €";
  const signo = v => (v >= 0.005 ? "+" : v <= -0.005 ? "−" : "");
  const abs = v => Math.abs(v) < 0.005 ? 0 : Math.abs(v);
  const eurS = (v, d = 2) => signo(v) + n(abs(v), d) + " €";
  const pctS = (v, d = 2) => signo(v) + n(abs(v), d) + " %";
  const cls = v => (v >= 0.005 ? "sube" : v <= -0.005 ? "baja" : "plano");
  const dia = f => new Date(f + "T12:00:00");
  const fCorta = f => dia(f).toLocaleDateString("es-ES", { day: "numeric", month: "short" });
  const fLarga = f => dia(f).toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });

  let EW, EA, OW, OA, EST, ORD, PRE, HOY, CONTROL, graficaHeroe, rango = "todo", modo = "warren", vista = "hoy";
  const graficasReparto = [];
  const graficasDetalle = {};

  async function cargar(ruta, opcional) {
    try {
      const r = await fetch(`${ruta}?v=${Date.now()}`, { cache: "no-store" });
      if (!r.ok) throw new Error(ruta);
      return await r.json();
    } catch (e) { if (opcional) return null; throw e; }
  }

  const fx = () => EST.eurusd_actual || EST.inicio.eurusd || 1;
  const valorPos = p => p.acciones * p.precio_actual / fx();
  const valorTotal = () => EST.efectivo + EST.posiciones.reduce((s, p) => s + valorPos(p), 0);
  const colorDe = t => {
    const orden = [];
    [...EST.operaciones.map(o => o.ticker), ...EST.posiciones.map(p => p.ticker)].forEach(x => { if (!orden.includes(x)) orden.push(x); });
    return PALETA[Math.max(0, orden.indexOf(t)) % PALETA.length];
  };
  const fxDe = E => E.eurusd_actual || E.inicio.eurusd || 1;
  const valorDe = E => E.efectivo + E.posiciones.reduce((s, p) => s + p.acciones * p.precio_actual / fxDe(E), 0);
  function cifras(E) {
    const v = valorDe(E), ini = E.inicio.capital, h = E.historial || [];
    const ult = h[h.length - 1];
    const ayer = h.length > 1 ? h[h.length - 2] : { valor: ini, benchmark: ini };
    const mes = (ult ? ult.fecha : E.inicio.fecha).slice(0, 7);
    const prev = h.filter(x => x.fecha.slice(0, 7) < mes);
    const base = prev.length ? prev[prev.length - 1] : { valor: ini, benchmark: ini };
    const b = ult ? ult.benchmark : ini;
    return {
      valor: v, hoy: (v / ayer.valor - 1) * 100, mes: (v / base.valor - 1) * 100, total: (v / ini - 1) * 100,
      spHoy: (b / ayer.benchmark - 1) * 100, spMes: (b / base.benchmark - 1) * 100, spTotal: (b / ini - 1) * 100,
    };
  }
  const esAngry = () => modo === "angry";
  const unidades = t => t.endsWith("-USD") ? "unidades" : "acciones";
  // Nombre fácil y a qué se dedica cada empresa: primero la empresa, las siglas después y en pequeño
  const EMP = window.EMPRESAS || {};
  const nombreDe = (t, nombre) => (EMP[t] || [])[0] || nombre || t;
  const queHace = (t, sector) => (EMP[t] || [])[1] || sector || "";
  const nombreAgente = () => esAngry() ? "Angry Buffett" : "Little Warren";

  /* ---------- Mercado ---------- */
  function mercado() {
    const ny = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" }));
    const d = ny.getDay(), m = ny.getHours() * 60 + ny.getMinutes();
    const abierto = d > 0 && d < 6 && m >= 570 && m < 960;
    const el = $("mercado");
    el.textContent = abierto ? "Wall Street abierto" : "Wall Street cerrado";
    el.classList.toggle("abierto", abierto);
  }

  /* ---------- Héroe ---------- */
  function heroe() {
    const valor = valorTotal();
    const ini = EST.inicio;
    const h = EST.historial;
    const ult = h[h.length - 1];
    const bench = ult ? ult.benchmark : ini.capital;
    const total = valor - ini.capital, totalPct = (valor / ini.capital - 1) * 100;
    const ayer = h.length > 1 ? h[h.length - 2].valor : ini.capital;
    const hoy = valor - ayer, hoyPct = (valor / ayer - 1) * 100;
    const [ent, dec] = n(valor).split(",");
    $("valor-total").innerHTML = `${ent}<span class="cent">,${dec} €</span>`;
    $("variacion").innerHTML = `
      <span class="${cls(hoyPct)}">${eurS(Math.abs(hoy) < 1 ? 0 : hoy)} (${pctS(hoyPct)}) en la última sesión</span>
      <span class="${cls(totalPct)}">${eurS(Math.abs(total) < 1 ? 0 : total)} (${pctS(totalPct)}) desde que empezó</span>`;

    // Meta mensual
    const mes = (ult ? ult.fecha : ini.fecha).slice(0, 7);
    const previos = h.filter(x => x.fecha.slice(0, 7) < mes);
    const base = previos.length ? previos[previos.length - 1] : { valor: ini.capital, benchmark: ini.capital };
    const wMes = (valor / base.valor - 1) * 100, sMes = (bench / base.benchmark - 1) * 100, vMes = wMes - sMes;
    const meta = EST.agente.meta || { tipo: "ventaja", min: 5 };
    const mn = meta.min, conTope = meta.max != null, mx = conTope ? meta.max : meta.min;
    const absoluta = meta.tipo === "absoluta";
    const medida = absoluta ? wMes : vMes;   // lo que se compara con la meta
    const ud = absoluta ? " %" : " pts";
    const nombreMes = dia(mes + "-15").toLocaleDateString("es-ES", { month: "long" });
    $("etiqueta-cartera").textContent = `Cartera de ${nombreAgente()}`;
    const est = PERSONAJES.estado(modo, cifras(EST).total - cifras(EST).spTotal);
    $("heroe-dibujo").innerHTML = est.svg;

    const peg = $("pegatina");
    const frase = absoluta
      ? (medida > mx ? ["Esto es una máquina.", "Que alguien le quite el teclado."]
        : medida >= mn ? ["Objetivo reventado.", "Y subiendo."]
        : medida > 0.05 ? ["Le sabe a poco.", `Le faltan ${n(mn - medida)} puntos para su 10 %.`]
        : medida > -0.05 ? ["Calentando motores.", "El mes acaba de empezar."]
        : ["Está que echa humo.", `Va ${n(-medida)} % abajo este mes.`])
      : (medida > mx ? ["Va sobrado.", "Que no se le suba a la cabeza."]
        : medida >= mn ?  [esAngry() ? "Objetivo reventado." : "En zona objetivo.", `Este mes le saca ${n(medida)} puntos a la bolsa.`]
        : medida > 0.05 ? ["Por delante, pero raspando.", `Le faltan ${n(mn - medida)} puntos para la meta.`]
        : medida > -0.05 ? ["Empate técnico.", "El mes acaba de empezar."]
        : ["El S&P le está dando un repaso.", `Este mes va ${n(-medida)} puntos por detrás.`]);
    peg.innerHTML = `${frase[0]}<small>${frase[1]}</small>`;
    peg.hidden = false;

    const minE = absoluta || conTope ? -20 : -10, maxE = absoluta || conTope ? 30 : 10;
    const pos = v => (Math.max(minE, Math.min(maxE, v)) - minE) / (maxE - minE) * 100;
    $("meta").innerHTML = `
      <div class="meta-texto">
        <span>Meta de ${nombreMes}: ${absoluta ? `ganar entre <b>${mn} y ${mx} %</b> en el mes` : `ganarle al S&amp;P 500 por <b>${conTope ? `${mn} a ${mx}` : mn} puntos</b>`}</span>
        <span>${esAngry() ? "Angry" : "Warren"} <b class="${cls(wMes)}">${pctS(wMes)}</b> &nbsp; S&amp;P 500 <b class="${cls(sMes)}">${pctS(sMes)}</b>${absoluta ? "" : ` &nbsp; Ventaja <b class="${cls(vMes)}">${signo(vMes)}${n(abs(vMes))} pts</b>`}</span>
      </div>
      <div class="regla-meta" role="img" aria-label="Este mes: ${n(medida)}${ud}. Meta: ${conTope ? `entre ${mn} y ${mx}` : `${mn} o más`}${ud}.">
        <div class="pista"></div>
        <div class="zona" style="left:${pos(mn)}%;width:${(conTope ? pos(mx) : 100) - pos(mn)}%"></div>
        <div class="cero" style="left:${pos(0)}%"></div>
        <div class="yo" style="left:${pos(medida)}%"></div>
      </div>
      <div class="regla-marcas">
        <span style="left:${pos(minE)}%;transform:none">${minE}${ud}</span>
        <span style="left:${pos(0)}%">0</span>
        <span style="left:${pos(mn)}%">+${mn}</span>
        ${conTope ? `<span style="left:${pos(mx)}%">+${mx}</span>` : ""}
        <span style="left:auto;right:0;transform:none">+${maxE}${ud}</span>
      </div>`;

  }

  // Claves de la serie: "YYYY-MM-DD HH:MM" (o "YYYY-MM-DD cierre"); en «Hoy», solo la hora.
  function serie(E) {
    if (!E) return [];
    const h = E.historial || [];
    if (rango === "hoy") {
      const intr = E.intradia || {}, pts = intr.puntos || [];
      if (!pts.length) return [];
      // Arranca en el cierre anterior, como cualquier gráfica de bolsa
      const prev = [...h].reverse().find(x => x.fecha < intr.fecha);
      const base = prev ? { valor: prev.valor, benchmark: prev.benchmark } : { valor: E.inicio.capital, benchmark: E.inicio.capital };
      return [{ k: "00:00 ant", ...base }, ...pts.map(x => ({ k: x.hora, valor: x.valor, benchmark: x.benchmark }))];
    }
    let lista;
    if (E.serie && E.serie.length) {
      lista = E.serie.map(([k, valor, benchmark]) => ({ k, valor, benchmark }));
    } else {
      lista = h.map(x => ({ k: x.fecha + " cierre", valor: x.valor, benchmark: x.benchmark }));
    }
    const k0 = E.inicio.fecha + " 00:00";
    if (!lista.length || lista[0].k.slice(0, 10) > E.inicio.fecha) lista = [{ k: k0, valor: E.inicio.capital, benchmark: E.inicio.capital }, ...lista];
    return lista;
  }
  function datosRango() {
    const sw = serie(EW), sa = serie(EA);
    let claves = [...new Set([...sw, ...sa].map(x => x.k))].sort();
    if (rango === "1s" || rango === "1m") {
      const ult = claves.length ? claves[claves.length - 1].slice(0, 10) : "";
      const d = new Date(ult + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - (rango === "1s" ? 7 : 30));
      const desde = d.toISOString().slice(0, 10);
      const dentro = claves.filter(k => k.slice(0, 10) > desde);
      // El punto justo anterior sirve de arranque para que la línea no empiece en el aire
      const antes = claves.filter(k => k.slice(0, 10) <= desde).slice(-1);
      claves = [...antes, ...dentro];
    }
    const mapa = s => new Map(s.map(x => [x.k, x]));
    const mw = mapa(sw), ma = mapa(sa);
    const de = (m, k, campo) => { const x = m.get(k); return x ? x[campo] : null; };
    const hora = k => k.slice(11);
    const etq = k => {
      if (rango === "hoy") return k === "00:00 ant" ? "Cierre anterior" : k === "cierre" ? "Cierre" : k;
      const h = hora(k);
      return fCorta(k.slice(0, 10)) + (h === "00:00" ? " · inicio" : h === "cierre" ? " · cierre" : " " + h);
    };
    // Eje X: en «Hoy», horas; en el resto, solo la fecha en el primer punto de cada día
    const ticks = claves.map((k, i) => {
      if (rango === "hoy") return k === "00:00 ant" ? "" : k === "cierre" ? "Cierre" : k;
      return (i === 0 || claves[i - 1].slice(0, 10) !== k.slice(0, 10)) ? fCorta(k.slice(0, 10)) : "";
    });
    return {
      etiquetas: claves.map(etq), ticks,
      w: claves.map(k => de(mw, k, "valor")),
      a: claves.map(k => de(ma, k, "valor")),
      s: claves.map(k => de(mw, k, "benchmark") ?? de(ma, k, "benchmark")),
    };
  }

  const etiquetasFinales = {
    id: "etiquetasFinales",
    afterDatasetsDraw(c) {
      const ctx = c.ctx;
      c.data.datasets.forEach((ds, i) => {
        const meta = c.getDatasetMeta(i); const pt = meta.data[meta.data.length - 1];
        if (!pt || ds.sinEtiqueta || pt.skip || !c.isDatasetVisible(i)) return;
        ctx.save();
        ctx.font = "600 13px 'Instrument Sans', system-ui, sans-serif"; ctx.fillStyle = ds.borderColor;
        const izq = pt.x - c.chartArea.left < 90;
        ctx.textAlign = izq ? "left" : "right";
        const solo = meta.data.length === 1;
        const y = pt.y + (solo ? [-30, -12, 20][i] : (ds.label === "S&P 500" ? 20 : -12));
        ctx.fillText(ds.label, izq ? pt.x + 10 : pt.x - 4, y);
        ctx.restore();
      });
    }
  };
  const cruz = {
    id: "cruz",
    afterDraw(c) {
      const a = c.tooltip && c.tooltip._active;
      if (!a || !a.length) return;
      const x = a[0].element.x, { top, bottom } = c.chartArea, ctx = c.ctx;
      ctx.save(); ctx.strokeStyle = tema("--cruz") || "rgba(20,21,43,.25)"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke(); ctx.restore();
    }
  };
  const tooltip = {
    backgroundColor: C.tinta, padding: 12, cornerRadius: 10, displayColors: true, boxWidth: 8, boxHeight: 8, usePointStyle: true,
    titleFont: { weight: "600" },
  };

  function graficaPrincipal() {
    if (vista !== "hoy" || !window.Chart) return;   // el lienzo solo mide bien cuando se ve
    const d = datosRango();
    const uno = d.etiquetas.length === 1;
    // En «Hoy» se enfoca el inversor elegido frente al S&P 500 (como la gráfica de un valor):
    // si se dibujaran los dos, la escala se estira y los movimientos del día parecen planos.
    const foco = rango === "hoy";
    const todos = (foco ? [...(esAngry() ? d.a : d.w), ...d.s] : [...d.w, ...d.a, ...d.s]).filter(v => v != null);
    const lo = Math.min(...todos), hi = Math.max(...todos), mid = (lo + hi) / 2;
    const medio = Math.max((hi - lo) / 2 * 1.15, mid * 0.006);
    const yoW = !esAngry();
    const linea = (label, data, color, activa, rellena) => ({
      label, data, borderColor: color, pointBackgroundColor: color, spanGaps: true, tension: .3,
      borderWidth: activa ? 3 : 1.75, pointRadius: uno ? (activa ? 5 : 4) : 0, pointHoverRadius: 6,
      ...(rellena ? { fill: { target: "origin", above: color === C.angry ? "rgba(229,56,59,.10)" : "rgba(43,61,255,.08)" } } : {})
    });
    const datasets = [
      { ...linea("Little Warren", d.w, esAngry() ? "#8C96FF" : C.warren, yoW, yoW), hidden: foco && !yoW },
      { ...linea("Angry Buffett", d.a, C.angry, !yoW, !yoW), hidden: foco && yoW },
      linea("S&P 500", d.s, tema("--rival") || C.rival, false, false),
    ];
    const cfg = {
      type: "line",
      data: { labels: d.etiquetas, datasets },
      options: {
        maintainAspectRatio: false, animation: { duration: 500 },
        layout: { padding: { top: 24, right: 6 } },
        interaction: { mode: "index", intersect: false },
        plugins: { legend: { display: false }, tooltip: { ...tooltip, backgroundColor: tema("--tooltip") || C.tinta, callbacks: { label: c => ` ${c.dataset.label}: ${eur(c.parsed.y)}` } } },
        scales: {
          x: { grid: { display: false }, border: { display: false }, ticks: { color: tema("--tinta-3"), maxRotation: 0, autoSkip: rango === "hoy", autoSkipPadding: 24, callback: (v, i) => {
            const t = d.ticks[i]; if (rango === "hoy" || !t) return t;
            // Si hay muchos días, enseña solo algunos para que no se amontonen
            const dias = d.ticks.filter(Boolean).length, cada = Math.ceil(dias / 6);
            return d.ticks.slice(0, i + 1).filter(Boolean).length % cada === 1 || cada === 1 ? t : "";
          } } },
          y: { position: "right", grid: { color: tema("--rejilla") }, border: { display: false }, ticks: { color: tema("--tinta-3"), callback: v => n(v / 1000, 1) + "k" }, min: mid - medio, max: mid + medio }
        }
      },
      plugins: [etiquetasFinales, cruz]
    };
    if (graficaHeroe) graficaHeroe.destroy();
    graficaHeroe = new Chart($("grafica-heroe"), cfg);
  }

  /* ---------- Duelo: los dos personajes, con el dibujo según les va ---------- */
  function duelo() {
    const w = cifras(EW), a = EA ? cifras(EA) : null;
    const lider = a ? (a.total > w.total + 0.005 ? "angry" : w.total > a.total + 0.005 ? "warren" : "empate") : "warren";
    const fila = (lbl, x) => `<span class="d-fila"><span>${lbl}</span><b class="${cls(x)}">${pctS(x)}</b></span>`;
    const tarjeta = (id, nombre, c) => {
      const e = PERSONAJES.estado(id, c.total - c.spTotal);
      return `<button type="button" class="d-tarjeta ${id}" data-modo="${id}" aria-label="Ver la cartera de ${nombre}. ${e.titulo}. ${eur(c.valor, 0)}">
        <span class="d-escena">${e.svg}${lider === id ? '<span class="d-corona">Va ganando</span>' : ""}</span>
        <span class="d-nombre">${nombre}</span>
        <span class="d-estado">${e.titulo}</span>
        <span class="d-valor">${eur(c.valor, 0)}</span>
        ${fila("Hoy", c.hoy)}${fila("En total", c.total)}
      </button>`;
    };
    $("duelo").innerHTML = `
      ${a ? tarjeta("angry", "Angry Buffett", a) : ""}
      ${tarjeta("warren", "Little Warren", w)}
      <div class="d-rival" data-glosa><span>El árbitro: <b>S&amp;P 500</b></span><span>Hoy <b class="${cls(w.spHoy)}">${pctS(w.spHoy)}</b></span><span>En total <b class="${cls(w.spTotal)}">${pctS(w.spTotal)}</b></span></div>`;
    document.querySelectorAll(".d-tarjeta[data-modo]").forEach(b => b.addEventListener("click", () => { cambiarModo(b.dataset.modo); location.hash = "#carteras"; }));
  }

  /* ---------- Hoy en 20 segundos ---------- */
  // Lo que cada valor ha sumado o restado hoy, en euros, para explicar el día cuando la IA aún no lo ha escrito
  function pesosDelDia(E) {
    const h = E.historial || [], ses = (h[h.length - 1] || {}).fecha, fx1 = fxDe(E), fx0 = (h[h.length - 2] || {}).eurusd || fx1;
    return E.posiciones.map(p => {
      const antes = ((PRE && PRE[p.ticker]) || []).filter(x => x[0] < ses).slice(-1)[0];
      const base = p.fecha_compra === ses || !antes ? (p.fecha_compra === ses ? p.precio_medio : null) : antes[1];
      return base == null ? null : { nombre: nombreDe(p.ticker, p.nombre), e: p.acciones * (p.precio_actual / fx1 - base / fx0) };
    }).filter(Boolean).sort((x, y) => Math.abs(y.e) - Math.abs(x.e));
  }
  function veinte() {
    const el = $("veinte");
    if (!EA) { el.hidden = true; return; }
    const w = cifras(EW), a = cifras(EA), h = EW.historial || [], ses = (h[h.length - 1] || {}).fecha;
    if (!ses) { el.hidden = true; return; }
    const dif = a.valor - w.valor, gana = dif >= 0 ? "Angry Buffett" : "Little Warren";
    const dA = a.total - a.spTotal, dW = w.total - w.spTotal;
    const quien = Math.abs(dif) < 1 ? "Van empatados." : `<b>${gana}</b>, por ${eur(Math.abs(dif), 0)}. ` + (dA >= 0 && dW >= 0 ? "Los dos le ganan a la bolsa." : dA < 0 && dW < 0 ? "Pero la bolsa les gana a los dos." : dA >= 0 ? "Buffett le gana a la bolsa; Warren, no." : "Warren le gana a la bolsa; Buffett, no.");
    const deLaIA = HOY && HOY.fecha === ses && HOY.que;
    const ayerDe = E => { const x = E.historial || []; return valorDe(E) - (x.length > 1 ? x[x.length - 2].valor : E.inicio.capital); };
    const frase = (nom, e) => Math.abs(e) < 1 ? `${nom} se ha quedado igual` : `${nom} ha ${e > 0 ? "ganado" : "perdido"} ${eur(Math.abs(e), 0)}`;
    const que = deLaIA ? HOY.que : `${frase("Little Warren", ayerDe(EW))} y ${frase("Angry Buffett", ayerDe(EA))}.`;
    const pw = pesosDelDia(EW)[0], pa = pesosDelDia(EA)[0];
    const mueve = (x, de) => x ? `${esc(x.nombre)} le ha ${x.e >= 0 ? "sumado" : "quitado"} ${eur(Math.abs(x.e), 0)} a ${de}` : "";
    const porque = deLaIA ? HOY.por_que : [mueve(pw, "Warren"), mueve(pa, "Buffett")].filter(Boolean).join(" y ") + (pw || pa ? "." : "Aún no hay suficientes datos de hoy.");
    el.innerHTML = `
      <div class="panel-cab"><h2 id="t-veinte">Hoy en 20 segundos</h2><p class="discreto">${fLarga(ses).replace(/^./, c => c.toUpperCase())}</p></div>
      <dl><dt>¿Quién gana?</dt><dd>${quien}</dd><dt>¿Qué ha pasado?</dt><dd>${deLaIA ? esc(que) : que}</dd><dt>¿Por qué?</dt><dd>${deLaIA ? esc(porque) : porque}</dd></dl>`;
  }

    // «Día N»: días naturales desde el Día 1 (15/12/2026), contados en hora de Madrid
  function contador() {
    const el = $("contador");
    const ini = (EW && EW.inicio && EW.inicio.fecha) || "2026-12-15";
    const hoyMad = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());
    const dia = Math.round((Date.parse(hoyMad) - Date.parse(ini)) / 86400000) + 1;
    if (!(dia >= 1)) { el.hidden = true; return; }
    const desde = new Date(ini + "T12:00:00Z").toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" }).replace(".", "");
    el.innerHTML = `<span class="dia">Día ${dia}</span><span class="desde">desde el <b>${desde}</b></span>`;
    el.title = `Día ${dia} del experimento: cada día cuenta, también fines de semana y festivos`;
    el.hidden = false;
  }

  function frescura() {
    const ts = [EW.actualizado, EA && EA.actualizado].filter(Boolean).map(x => new Date(x)).sort((x, y) => y - x)[0];
    const el = $("actualizado");
    if (!ts) { el.textContent = ""; return; }
    const min = Math.max(0, Math.round((Date.now() - ts) / 60000));
    const txt = min < 1 ? "ahora mismo" : min < 60 ? `hace ${min} min` : min < 1440 ? `hace ${Math.floor(min / 60)} h ${min % 60} min` : `hace ${Math.floor(min / 1440)} d`;
    const abierto = $("mercado").classList.contains("abierto");
    const viejo = abierto && min > 120;
    const hoy = new Date().toDateString() === ts.toDateString();
    const hora = ts.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
    const cuando = hoy ? `hoy ${hora}` : `${ts.toLocaleDateString("es-ES", { day: "numeric", month: "short" })} ${hora}`;
    el.innerHTML = viejo
      ? `<b>Sin actualizar ${txt}</b><span class="largo">: el robot puede estar retrasado</span>`
      : `<span class="largo">Última actualización </span><span class="corto">Act. </span><b>${cuando}</b><span class="largo"> · ${txt}</span>`;
    el.classList.toggle("viejo", viejo);
    el.title = ts.toLocaleString("es-ES");
  }

  function metricas() {
    const ini = EST.inicio.capital;
    const serie = [ini, ...EST.historial.map(h => h.valor), valorTotal()];
    let pico = -Infinity, caida = 0;
    serie.forEach(v => { pico = Math.max(pico, v); caida = Math.min(caida, (v / pico - 1) * 100); });
    const ventas = EST.operaciones.filter(o => o.tipo === "VENTA");
    const gan = ventas.filter(o => o.resultado > 0).length;
    const mejor = ventas.reduce((m, o) => !m || o.resultado > m.resultado ? o : m, null);
    const peor = ventas.reduce((m, o) => !m || o.resultado < m.resultado ? o : m, null);
    $("metricas").innerHTML = `
      <div class="dato"><p>Peor caída desde máximos</p><p class="n ${caida < -0.005 ? "baja" : ""}">${caida < -0.005 ? pctS(caida) : "0 %"}</p><p class="s">Lo máximo que ha llegado a perder desde su mejor momento</p></div>
      <div class="dato"><p>Ventas acertadas</p><p class="n">${ventas.length ? n(gan / ventas.length * 100, 0) + " %" : "—"}</p><p class="s">${ventas.length ? `${gan} de ${ventas.length} con beneficio` : "Aún no ha cerrado ninguna"}</p></div>
      <div class="dato"><p>Mejor operación</p><p class="n ${mejor ? cls(mejor.resultado) : ""}">${mejor ? eurS(mejor.resultado, 0) : "—"}</p><p class="s">${mejor ? `${esc(nombreDe(mejor.ticker, mejor.nombre))}, ${pctS(mejor.resultado_pct, 1)}` : "Se verá al vender"}</p></div>
      <div class="dato"><p>Peor operación</p><p class="n ${peor ? cls(peor.resultado) : ""}">${peor ? eurS(peor.resultado, 0) : "—"}</p><p class="s">${peor ? `${esc(nombreDe(peor.ticker, peor.nombre))}, ${pctS(peor.resultado_pct, 1)}` : "Se verá al vender"}</p></div>`;
  }

  /* ---------- Resumen ---------- */
  function resumen() {
    const valor = valorTotal();
    const invertido = EST.posiciones.reduce((s, p) => s + valorPos(p), 0);
    const ventas = EST.operaciones.filter(o => o.tipo === "VENTA");
    const realizado = ventas.reduce((s, o) => s + (o.resultado || 0), 0);
    $("resumen").innerHTML = `
      <div class="dato"><p>Invertido</p><p class="n">${eur(invertido, 0)}</p><p class="s">${n(invertido / valor * 100, 0)} % en ${EST.posiciones.length} acciones</p></div>
      <div class="dato"><p>Efectivo</p><p class="n">${eur(EST.efectivo, 0)}</p><p class="s">${n(EST.efectivo / valor * 100, 0)} % esperando su momento</p></div>
      <div class="dato"><p>Ganancia ya cobrada</p><p class="n ${cls(realizado)}">${eurS(realizado, 0)}</p><p class="s">${ventas.length ? `Sumando sus ${ventas.length} ventas` : "Todavía no ha vendido nada"}</p></div>
      <div class="dato"><p>Comisiones pagadas</p><p class="n">${eur(EST.comisiones || 0, 0)}</p><p class="s">1 € por operación. Dólar a ${n(fx(), 4)}</p></div>`;
  }

  /* ---------- Cartera en lista ---------- */
  function sparkline(t, color) {
    const serie = (PRE && PRE[t]) ? PRE[t].slice(-30).map(x => x[1]) : [];
    if (serie.length < 2) return `<svg class="spark" width="84" height="30" aria-hidden="true"></svg>`;
    const mn = Math.min(...serie), mx = Math.max(...serie), r = mx - mn || 1;
    const pts = serie.map((v, i) => `${(i / (serie.length - 1) * 80 + 2).toFixed(1)},${(28 - (v - mn) / r * 26).toFixed(1)}`).join(" ");
    return `<svg class="spark" width="84" height="30" viewBox="0 0 84 30" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function cartera() {
    const lista = $("cartera");
    const pos = [...EST.posiciones].sort((a, b) => valorPos(b) - valorPos(a));
    if (!pos.length) {
      lista.innerHTML = `<li class="vacio">Todo en efectivo. Mirando el mercado con los brazos cruzados.</li>`;
    } else {
      lista.innerHTML = pos.map(p => {
        const v = valorPos(p), g = v - p.coste_eur, gp = (v / p.coste_eur - 1) * 100;
        const color = colorDe(p.ticker);
        return `<li>
          <button class="fila-accion" aria-expanded="false" aria-controls="det-${p.ticker}" data-ticker="${esc(p.ticker)}">
            <span class="ident"><span class="avatar" style="background:${color}">${esc(nombreDe(p.ticker, p.nombre).charAt(0))}</span>
              <span style="min-width:0"><span class="nom" style="display:block">${esc(nombreDe(p.ticker, p.nombre))} <i class="siglas">${esc(p.ticker.replace("-USD", ""))}</i></span><span class="sub" style="display:block">${esc(queHace(p.ticker, p.sector))}</span></span></span>
            <span class="num col-ahora">${eur(v, 0)}</span>
            <span class="resultado ${cls(gp)}">${pctS(gp)}<small style="display:block;font-weight:500;font-size:11px;text-align:right">${eurS(g, 0)}</small></span>
            ${sparkline(p.ticker, cls(gp) === "baja" ? C.baja : C.sube)}
          </button>
          <div class="detalle" id="det-${p.ticker}" hidden></div>
        </li>`;
      }).join("");
    }
    lista.insertAdjacentHTML("beforeend", `<li class="fila-efectivo"><span class="ident"><span class="avatar">€</span><span><span class="nom" style="display:block">Sin invertir</span><span class="sub" style="display:block">Efectivo para la próxima idea</span></span></span><span class="num" style="text-align:right;font-weight:500">${eur(EST.efectivo, 0)}</span><span class="resultado plano">${n(EST.efectivo / valorTotal() * 100, 1)} %</span><span class="vacia"></span></li>`);

    lista.querySelectorAll(".fila-accion").forEach(b => b.addEventListener("click", () => {
      const abierto = b.getAttribute("aria-expanded") === "true";
      const det = $("det-" + b.dataset.ticker);
      b.setAttribute("aria-expanded", String(!abierto));
      det.hidden = abierto;
      if (!abierto && !det.dataset.listo) { detalle(b.dataset.ticker, det); det.dataset.listo = "1"; }
    }));
  }

  function detalle(t, el) {
    const p = EST.posiciones.find(x => x.ticker === t);
    const v = valorPos(p);
    const distStop = (p.stop_precio / p.precio_actual - 1) * 100;
    const distObj = (p.objetivo_precio / p.precio_actual - 1) * 100;
    const ops = EST.operaciones.filter(o => o.ticker === t).reverse();
    const cat = p.catalizador || {};
    el.innerHTML = `
      <div class="dos-col">
        <div class="bloque-texto" data-glosa><h4>Por qué la tiene ${p.estrategia ? `<span class="etiqueta">${esc(p.estrategia)}</span>` : ""}</h4><ol>${(p.tesis || []).map(x => `<li>${esc(x)}</li>`).join("")}</ol></div>
        <div class="bloque-texto" data-glosa><h4>Qué espera que pase</h4><p>${esc(p.prevision || "Sin previsión escrita todavía.")}</p>
          <h4 style="margin-top:14px">Sus movimientos con ${esc(nombreDe(t, p.nombre))}</h4>
          <p>${ops.map(o => `${o.tipo === "COMPRA" ? "Compró" : "Vendió"} ${n(o.acciones, 2)} a ${n(o.precio)} $ el ${fCorta(o.fecha)} (comisión ${eur(o.comision || 0)})`).join(". ") || "—"}.</p></div>
      </div>
      <div class="lienzo-detalle"><canvas id="g-${esc(t)}" aria-label="Precio de ${esc(p.nombre)} en los últimos 3 meses con sus niveles de stop y objetivo"></canvas></div>
      <div class="cifras-detalle">
        <div><p>Compró a</p><p class="n">${n(p.precio_medio)} $</p><p class="s">${fCorta(p.fecha_compra)}</p></div>
        <div><p>Precio ahora</p><p class="n">${n(p.precio_actual)} $</p><p class="s">tiene ${n(p.acciones, p.ticker.endsWith("-USD") ? 4 : 2)} ${unidades(p.ticker)}</p></div>
        <div><p>Se protege en</p><p class="n baja">${n(p.stop_precio)} $</p><p class="s">${pctS(distStop, 1)} desde aquí</p></div>
        <div><p>Cobra en</p><p class="n sube">${p.tp_tomado ? "Cobrado" : n(p.objetivo_precio) + " $"}</p><p class="s">${p.tp_tomado ? "deja correr la otra mitad" : pctS(distObj, 1) + " desde aquí"}</p></div>
      </div>
      ${cat.texto ? `<div class="catalizador">${cat.fecha ? `<b>${fCorta(cat.fecha)}</b>` : `<b>Próximo</b>`}<span>${esc(cat.texto)}</span></div>` : ""}`;
    glosar(el);
    const serie = (PRE && PRE[t]) || [];
    if (!serie.length || !window.Chart) return;
    const lineas = {
      id: "niveles",
      afterDatasetsDraw(c) {
        const { ctx, chartArea: a, scales: { y } } = c;
        [[p.precio_medio, "Compra", tema("--tinta-2")], [p.stop_precio, "Se protege", C.baja], ...(p.tp_tomado ? [] : [[p.objetivo_precio, "Cobra", C.sube]])].forEach(([val, txt, col]) => {
          const yy = y.getPixelForValue(val);
          if (yy < a.top - 2 || yy > a.bottom + 2) return;
          ctx.save(); ctx.strokeStyle = col; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(a.left, yy); ctx.lineTo(a.right, yy); ctx.stroke();
          ctx.setLineDash([]); ctx.font = "600 12px 'Instrument Sans', system-ui, sans-serif"; ctx.fillStyle = col; ctx.textAlign = "left";
          ctx.fillText(`${txt} ${n(val)} $`, a.left + 6, yy - 5); ctx.restore();
        });
      }
    };
    const vals = serie.map(x => x[1]).concat([p.stop_precio, p.precio_medio, p.tp_tomado ? p.precio_medio : p.objetivo_precio]);
    graficasDetalle[t] = new Chart($("g-" + t), {
      type: "line",
      data: { labels: serie.map(x => fCorta(x[0])), datasets: [{ label: t, data: serie.map(x => x[1]), borderColor: colorDe(t), borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, tension: .25 }] },
      options: {
        maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
        plugins: { legend: { display: false }, tooltip: { ...tooltip, backgroundColor: tema("--tooltip") || C.tinta, displayColors: false, callbacks: { label: c => ` ${n(c.parsed.y)} $` } } },
        scales: {
          x: { grid: { display: false }, border: { display: false }, ticks: { color: tema("--tinta-3"), maxRotation: 0, autoSkipPadding: 30 } },
          y: { position: "right", min: Math.min(...vals) * 0.97, max: Math.max(...vals) * 1.03, grid: { color: tema("--rejilla") }, border: { display: false }, ticks: { color: tema("--tinta-3"), callback: v => n(v, 0) } }
        }
      },
      plugins: [lineas, cruz]
    });
  }

  /* ---------- Nota del día y alarmas ---------- */
  function nota() {
    const d = EST.diario[EST.diario.length - 1];
    if (!d) { $("nota").hidden = true; return; }
    const ant = EST.diario.slice(0, -1).reverse().slice(0, 5);
    $("nota").innerHTML = `
      <p class="discreto">Nota del ${fLarga(d.fecha)}${d.animo ? `, ánimo ${esc(d.animo)}` : ""}</p>
      <h2>${esc(d.titulo || "Nota del día")}</h2>
      <p class="cita" data-glosa>${esc(d.nota)}</p>
      <span class="firma">${nombreAgente()}</span>
      ${ant.length ? `<details><summary>Notas anteriores</summary>${ant.map(a => `<p><b>${fCorta(a.fecha)}.</b> ${esc(a.titulo || "")}. ${esc(a.nota)}</p>`).join("")}</details>` : ""}`;
  }

  function alarmas() {
    const pos = EST.posiciones;
    $("alarmas").innerHTML = pos.length ? pos.map(p => {
      const lo = p.stop_precio, hi = p.tp_tomado ? Math.max(p.precio_max || p.precio_actual, p.precio_actual) * 1.05 : p.objetivo_precio;
      const at = v => Math.max(0, Math.min(100, (v - lo) / (hi - lo) * 100));
      const ds = (p.stop_precio / p.precio_actual - 1) * 100, dob = (p.objetivo_precio / p.precio_actual - 1) * 100;
      const r = (p.precio_actual / p.precio_medio - 1) * 100;
      return `<li class="alarma">
        <div class="alarma-cab"><span class="tk">${esc(nombreDe(p.ticker, p.nombre))}</span><span class="ahora ${cls(r)}">${n(p.precio_actual)} $ (${pctS(r, 1)})</span></div>
        <div class="barra-precio" role="img" aria-label="${esc(p.ticker)}: precio ${n(p.precio_actual)} dólares, stop ${n(p.stop_precio)}, ${p.tp_tomado ? "objetivo ya cobrado" : "objetivo " + n(p.objetivo_precio)}">
          <span class="entrada" style="left:${at(p.precio_medio)}%" title="Precio de compra"></span>
          <span class="pin" style="left:${at(p.precio_actual)}%"></span>
        </div>
        <div class="alarma-pie">
          <span>Stop: vende todo si baja de<b class="baja">${n(p.stop_precio)} $</b>${n(Math.abs(ds), 1)} % por debajo${p.trailing ? ", stop dinámico" : ""}</span>
          <span class="der">${p.tp_tomado ? `Objetivo cobrado<b class="sube">La mitad, vendida</b>deja correr el resto` : `Cobra la mitad en<b class="sube">${n(p.objetivo_precio)} $</b>${n(Math.abs(dob), 1)} % por encima`}</span>
        </div>
      </li>`;
    }).join("") : `<li class="alarma">Sin posiciones, sin alarmas.</li>`;

    const cola = (ORD && ORD.pendientes) || [];
    $("cola").innerHTML = cola.length ? `<div class="cola"><b>Lo próximo</b>, cuando abra la bolsa: ${cola.map(o => `${o.tipo === "COMPRA" ? "comprar" : "vender"} <b>${esc(nombreDe(o.ticker, o.nombre))}</b>${o.importe ? ` por ${eur(o.importe, 0)}` : ""}${o.limite ? ` si baja de ${n(o.limite)} $` : ""}`).join(", ")}.</div>` : "";
  }

  /* ---------- Actividad ---------- */
  const esMovil = () => window.matchMedia("(max-width: 720px)").matches;
  let verTodasOps = false;
  function actividad(filtro = "todas") {
    const todas = [...EST.operaciones].reverse().filter(o => filtro === "todas" || o.tipo === filtro);
    const limite = verTodasOps ? Infinity : (esMovil() ? 3 : 5);
    const ops = todas.slice(0, limite);
    const boton = $("mas-actividad");
    boton.hidden = todas.length <= limite;
    boton.textContent = `Ver las ${todas.length} operaciones`;
    boton.onclick = () => { verTodasOps = true; actividad(filtro); };
    $("actividad").innerHTML = ops.length ? ops.map(o => {
      const verbo = o.tipo === "COMPRA" ? "Compra" : "Vende";
      const nom = nombreDe(o.ticker, o.nombre);
      const auto = o.automatica === "stop" ? "Venta de protección" : o.automatica === "objetivo" ? "Objetivo cumplido" : "";
      return `<li class="op">
        <div class="op-fecha"><b>${fCorta(o.fecha)}</b>${esc(o.hora)} h</div>
        <div>
          <div class="op-titulo"><span class="verbo ${o.tipo}">${verbo} ${esc(nom)}</span>${auto ? `<span class="auto">${auto}</span>` : ""}</div>
          <p class="op-simple">${o.tipo === "COMPRA" ? `Ha metido <b>${eur(o.importe, 0)}</b>` : `Ha ${o.resultado >= 0 ? "ganado" : "perdido"} <b class="${cls(o.resultado)}">${eur(Math.abs(o.resultado), 0)}</b>`}</p>
          <ol data-glosa>${(o.motivo || []).map(m => `<li>${esc(m)}</li>`).join("")}</ol>
          <details class="op-mas"><summary>Ver los números</summary><p class="op-cifras">${o.estrategia ? `Estrategia: ${esc(o.estrategia)}. ` : ""}${esc(o.ticker)}: <b>${n(o.acciones, 4)}</b> ${unidades(o.ticker)} a <b>${n(o.precio)} $</b> (${n(o.precio_eur || o.precio)} €), total <b>${eur(o.importe)}</b>, comisión <b>${eur(o.comision || 0)}</b>${o.tipo === "VENTA" ? `, resultado <b class="${cls(o.resultado)}">${eurS(o.resultado)} (${pctS(o.resultado_pct)})</b>` : ""}. Precio de ${esc(o.precio_tipo || "mercado")} en ${esc(o.fuente || "Yahoo Finance")}${o.precio_hora ? `, cotización de ${esc(o.precio_hora)}` : ""}. <a class="comprobar" href="https://finance.yahoo.com/quote/${encodeURIComponent(o.ticker)}/history" target="_blank" rel="noopener">Comprobar el precio</a></p></details>
        </div>
      </li>`;
    }).join("") : `<li class="vacio">Nada por aquí todavía.</li>`;
    glosar($("actividad"));
  }

  /* ---------- Noticias y cómo piensa ---------- */
  let CAT = null;   // nombres de las ~900 empresas del catálogo: se piden solo al abrir las noticias
  async function catalogo() {
    if (CAT) return;
    CAT = {};
    try {
      const txt = await (await fetch("agentes/catalogo.txt")).text();
      txt.split("\n").forEach(l => { const [t, nom] = l.split("|"); if (nom && t[0] !== "#") CAT[t] = nom; });
    } catch (e) { /* sin catálogo se ven las siglas */ }
    noticias();
  }
  function noticias() {
    const mias = new Set([...EW.posiciones, ...(EA ? EA.posiciones : [])].map(p => p.ticker));
    const nn = EW.noticias || { items: [] };
    $("fecha-noticias").textContent = nn.fecha ? `${nn.items.length} noticias del ${fLarga(nn.fecha)}, las mismas para los dos` : "";
    const imp = { alcista: "Buena para la bolsa", bajista: "Mala para la bolsa", neutral: "Ni buena ni mala" };
    $("noticias").innerHTML = nn.items.map(x => `
      <li class="noticia">
        <span class="marca-impacto ${esc(x.impacto)}"></span>
        <div data-glosa>
          <h3>${esc(x.titulo)}</h3>
          <p>${esc(x.resumen)}</p>
          <div class="pie-n"><span class="${x.impacto === "alcista" ? "sube" : x.impacto === "bajista" ? "baja" : ""}" style="font-weight:600">${imp[x.impacto] || ""}</span>
            ${(x.tickers || []).map(t => `<span class="chip-tk ${mias.has(t) ? "mio" : ""}" title="${mias.has(t) ? "Está en alguna de las dos carteras" : ""}">${esc(nombreDe(t, (CAT || {})[t]))}</span>`).join("")}
            ${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.fuente)}</a>` : esc(x.fuente)}</div>
        </div>
      </li>`).join("");
    glosar($("noticias"));
    ultimaHora();
  }
  // Titulares automáticos de Yahoo Finance (los trae el botón de Administración), solo si son más nuevos que las noticias
  function ultimaHora() {
    const u = EW.ultima, caja = $("ultima-hora");
    if (!caja) return;
    const nn = EW.noticias || {};
    if (!u || !(u.items || []).length || (nn.fecha && u.actualizado.slice(0, 10) < nn.fecha)) { caja.hidden = true; return; }
    const cuando = iso => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 60 ? `hace ${Math.max(1, m)} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} d`; };
    caja.hidden = false;
    caja.innerHTML = `<h3>⚡ Última hora</h3><p class="discreto">Titulares tal cual, de Yahoo Finance, sobre los valores en cartera (en inglés y sin comentar).</p>
      <ul>${u.items.slice(0, 12).map(x => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.titulo)}</a>
        <small>${esc(x.fuente)} · ${cuando(x.fecha)} · ${(x.tickers || []).map(t => esc(nombreDe(t, (CAT || {})[t]))).join(", ")}</small></li>`).join("")}</ul>`;
  }

  function piensa() {
    $("reglas").innerHTML = EST.agente.reglas.map(r => `<li><b>${esc(r.titulo)}</b><span>${esc(r.texto)}</span></li>`).join("");
    $("estrategias").innerHTML = EST.agente.estrategias.map(s => `<dt>${esc(s.nombre)}</dt><dd>${esc(s.texto)}</dd>`).join("");
    $("radar").innerHTML = (EST.vigilancia || []).map(v => `<li><b>${esc(nombreDe(v.ticker, v.nombre))}</b>. ${esc(v.motivo)}</li>`).join("") || "<li>Ahora mismo, nada.</li>";
  }

  function pestañas(sel, cb) {
    document.querySelectorAll(sel).forEach(b => b.addEventListener("click", () => {
      document.querySelectorAll(sel).forEach(x => x.setAttribute("aria-selected", String(x === b)));
      cb(b);
    }));
  }

  /* ---------- Palabras que se pueden pulsar ---------- */
  function glosar(raiz) {
    const zonas = raiz.matches && raiz.matches("[data-glosa]") ? [raiz] : [];
    zonas.push(...raiz.querySelectorAll("[data-glosa]"));
    zonas.forEach(z => {
      const vistas = new Set([...z.querySelectorAll(".termino")].map(b => b.dataset.t));
      const nodos = [], tw = document.createTreeWalker(z, NodeFilter.SHOW_TEXT);
      while (tw.nextNode()) if (!tw.currentNode.parentElement.closest("button, a, summary, h2, h3, h4, .chip-tk")) nodos.push(tw.currentNode);
      nodos.forEach(nodo => {
        while (nodo) {   // la palabra que antes aparezca en el texto, una vez por bloque
          let mejor = null;
          for (const [t, [re]] of Object.entries(PALABRAS)) {
            if (!re || vistas.has(t)) continue;
            const m = re.exec(nodo.data);
            if (m && (!mejor || m.index < mejor.i)) mejor = { t, i: m.index, txt: m[0] };
          }
          if (!mejor) break;
          const resto = nodo.splitText(mejor.i); nodo = resto.splitText(mejor.txt.length);
          const b = document.createElement("button");
          b.type = "button"; b.className = "termino"; b.dataset.t = mejor.t; b.textContent = mejor.txt;
          resto.replaceWith(b); vistas.add(mejor.t);
        }
      });
    });
  }
  let volverA = null;
  function abrirHoja(t) {
    volverA = document.activeElement;
    $("hoja-t").textContent = t; $("hoja-x").textContent = PALABRAS[t][1];
    $("hoja").hidden = false; $("hoja-ok").focus();
  }
  const cerrarHoja = () => { if ($("hoja").hidden) return; $("hoja").hidden = true; if (volverA) volverA.focus({ preventScroll: true }); };
  document.addEventListener("click", e => {
    const b = e.target.closest(".termino");
    if (b) { e.preventDefault(); abrirHoja(b.dataset.t); } else if (e.target.id === "hoja" || e.target.id === "hoja-ok") cerrarHoja();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") cerrarHoja(); if (e.key === "Tab" && !$("hoja").hidden) { e.preventDefault(); $("hoja-ok").focus(); } });

  /* ---------- Las 4 secciones ---------- */
  const VISTAS = ["hoy", "carteras", "ranking", "aprende"];
  const ANTIGUAS = { "cartera-sec": "carteras", "alarmas-sec": "carteras", "actividad-sec": "carteras", "piensa-sec": "carteras", "noticias-sec": "hoy", inicio: "hoy", angry: "hoy" };
  function irA(arriba) {
    const h = location.hash.slice(1);
    vista = VISTAS.includes(h) ? h : ANTIGUAS[h] || "hoy";
    document.querySelectorAll("[data-vista]").forEach(v => v.hidden = v.dataset.vista !== vista);
    document.querySelectorAll("#menu a").forEach(a => a.toggleAttribute("aria-current", a.dataset.ir === vista));
    if (vista === "hoy" && EW) graficaPrincipal();
    if (arriba) window.scrollTo(0, 0);
  }

  // Si vuelves a la pestaña tras un rato, recarga para ver los precios nuevos
  let cargadaEn = Date.now();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - cargadaEn > 5 * 60 * 1000) location.reload();
  });

  function pintar() {
    EST = esAngry() ? EA : EW;
    ORD = esAngry() ? OA : OW;
    document.documentElement.dataset.modo = modo;
    document.querySelectorAll(".interruptor button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.modo === modo)));
    document.title = "Angry Buffett vs Little Warren · carteras en directo";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = esAngry() ? "#1E1F24" : "#F4F5F7";
    if (window.Chart) { Chart.defaults.color = tema("--tinta-2"); }
    Object.values(graficasDetalle).forEach(g => g.destroy());
    for (const k in graficasDetalle) delete graficasDetalle[k];
    $("en-pausa").hidden = !(CONTROL && CONTROL.compras_pausadas);
    contador(); duelo(); veinte(); frescura();
    heroe(); resumen(); metricas(); cartera(); nota(); alarmas(); actividad(); noticias(); piensa();
    graficaPrincipal();
    glosar(document.body);
  }

  function cambiarModo(m) {
    if (m === modo || (m === "angry" && !EA)) return;
    modo = m;
    try { localStorage.setItem("lw-modo", modo); } catch (e) {}
    pintar();
  }

  async function datos() {
      let NW, NA, NOT;
      [EW, OW, EA, OA, NW, NA, NOT, HOY, CONTROL] = await Promise.all([
        cargar("data/estado.json"), cargar("data/ordenes.json", true),
        cargar("data/angry/estado.json", true), cargar("data/angry/ordenes.json", true),
        cargar("data/notas.json", true), cargar("data/angry/notas.json", true), cargar("data/noticias.json", true),
        cargar("data/hoy.json", true), cargar("data/control.json", true)]);
      EW.ultima = await cargar("data/ultima_hora.json", true);
      // Las notas y noticias de las IA van en archivos aparte de los del robot
      const unir = (E, N) => { if (E) { E.diario = (N && N.diario) || E.diario || []; E.vigilancia = (N && N.vigilancia) || E.vigilancia || []; } };
      unir(EW, NW); unir(EA, NA);
      EW.noticias = NOT || EW.noticias || { items: [] };
  }

  async function iniciar() {
    mercado();
    try {
      await datos();
      PRE = null;
      if (window.Chart) { Chart.defaults.font.family = "'Instrument Sans', system-ui, -apple-system, Segoe UI, sans-serif"; }
      let guardado = null;
      try { guardado = localStorage.getItem("lw-modo"); } catch (e) {}
      $("palabras").innerHTML = Object.entries(PALABRAS).map(([t, [, x]]) => `<dt>${esc(t)}</dt><dd>${esc(x)}</dd>`).join("");
      $("noticias-sec").addEventListener("toggle", e => { if (e.target.open) catalogo(); });
      window.addEventListener("hashchange", () => irA(true));
      modo = (location.hash === "#angry" || (!location.hash && guardado === "angry")) && EA ? "angry" : "warren";
      document.querySelectorAll(".interruptor button").forEach(b => b.addEventListener("click", () => cambiarModo(b.dataset.modo)));
      irA(false);
      pintar();
      // Los precios de 3 meses (gráficas pequeñas) se cargan después, sin frenar la primera pantalla
      cargar("data/precios.json", true).then(d => { if (d) { PRE = d; cartera(); veinte(); glosar($("veinte")); } });
      setInterval(() => { mercado(); frescura(); contador(); }, 60000);
      // Cada 5 minutos mira si el robot ha guardado datos nuevos y repinta sin recargar la página
      setInterval(async () => {
        if (document.hidden) return;
        const nuevo = await cargar("data/estado.json", true);
        if (nuevo && nuevo.actualizado !== EW.actualizado) {
          try { await datos(); pintar(); } catch (e) { console.error(e); }
        }
      }, 300000);
      document.addEventListener("visibilitychange", async () => {
        if (document.hidden) return;
        const nuevo = await cargar("data/estado.json", true);
        if (nuevo && nuevo.actualizado !== EW.actualizado) { try { await datos(); pintar(); } catch (e) {} }
        mercado(); frescura();
      });
      pestañas(".carrera .rangos button", b => { rango = b.dataset.rango; graficaPrincipal(); });
      pestañas(".filtros button", b => actividad(b.dataset.filtro));
    } catch (e) {
      console.error(e);
      irA(false);
      $("veinte").textContent = "No se han podido cargar los datos de la cartera. Recarga la página en unos segundos.";
    }
  }
  iniciar();
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
})();

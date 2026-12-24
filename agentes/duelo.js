// Duelo «Tu IA contra ti»: la cartera del agente frente a una cartera que gestiona el propio usuario.
// Mismo capital, mismos valores posibles, mismo número máximo de valores y la misma comisión.
// La página solo deja órdenes en Supabase (tabla duelo_ordenes); las valida y ejecuta el robot
// en su siguiente revisión (cada 15 minutos con Wall Street abierto), al precio real.
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const eur = (x, d = 0) => (+x).toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d }) + " €";
  const pct = (x, d = 2) => (x >= 0 ? "+" : "−") + Math.abs(x).toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d }) + " %";
  const num = (x, d = 2) => (+x).toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d });
  const json = async r => { try { const x = await fetch(`${r}?v=${Date.now()}`, { cache: "no-store" }); return x.ok ? x.json() : null; } catch { return null; } };
  const COM = 1, TRAMO = 100;
  const C_IA = "#5B7BFF", C_YO = "#FF7A1A", C_SP = "#9AA0AA";

  let ctx = null, dEst = null, ordenes = [], catalogo = null, grafica = null, lado = "yo", tic = null;

  // ------------------------------------------------------------ catálogo (lo mismo que pueden comprar los agentes)
  async function cargarCatalogo(U) {
    if (catalogo) return catalogo;
    const m = new Map();
    const pon = (t, n, s, tipo) => { if (t && !m.has(t)) m.set(t, { t, n: n || t, s: s || "", tipo }); };
    (U.mercados || []).forEach(x => pon(x.etf, x.etf_nombre, x.nombre, "ETF"));
    (U.sectores || []).forEach(s => { pon(s.etf, `ETF ${s.nombre}`, s.nombre, "ETF"); (s.acciones || []).forEach(a => pon(a.t, a.n, s.nombre, "Acción")); });
    (U.cripto || []).forEach(c => pon(c.id, c.nombre, "Cripto", "Cripto"));
    try {
      const txt = await (await fetch("agentes/catalogo.txt", { cache: "force-cache" })).text();
      const sec = Object.fromEntries((U.sectores || []).map(s => [s.id, s.nombre]));
      txt.split("\n").forEach(l => { if (l.startsWith("#") || l.split("|").length !== 4) return; const [t, n, s] = l.trim().split("|"); pon(t, n, sec[s] || s, "Acción"); });
    } catch { /* con lo de universo basta */ }
    catalogo = [...m.values()];
    return catalogo;
  }
  const POPULARES = ["SPY", "QQQ", "AAPL", "NVDA", "MSFT", "AMZN", "TSLA", "GLD", "BTC-USD"];
  const sinTildes = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

  // ------------------------------------------------------------ cuentas
  const fxDe = e => (e && e.eurusd_actual) || 1;
  const valorDe = e => {
    if (!e) return 0;
    const h = e.historial || [];
    const vivo = e.efectivo + (e.posiciones || []).reduce((s, x) => s + x.acciones * x.precio_actual / fxDe(e), 0);
    return (e.serie && e.serie.length) ? e.serie[e.serie.length - 1][1] : (h.length ? h[h.length - 1].valor : vivo);
  };
  const pendientes = () => ordenes.filter(o => o.estado === "pendiente");
  const capital = () => (dEst ? dEst.inicio.capital : ctx.est.inicio.capital);
  const efectivo = () => (dEst ? dEst.efectivo : capital());
  const disponible = () => efectivo() - pendientes().filter(o => o.tipo === "COMPRA").reduce((s, o) => s + +o.importe + COM, 0);
  const maxValores = () => (dEst && dEst.agente.max_valores) || ((ctx.U.perfiles[ctx.f.config.riesgo] || {}).posiciones) || 7;
  const misPos = () => (dEst ? dEst.posiciones : []);
  const ocupados = () => new Set([...misPos().map(p => p.ticker), ...pendientes().filter(o => o.tipo === "COMPRA").map(o => o.ticker)]);

  // Las dos carreras en % desde que empezó el duelo (la primera valoración de la cartera del usuario)
  function carrera() {
    const mia = (dEst && dEst.serie) || [];
    if (!mia.length) return null;
    const ini = mia[0][0], ia = (ctx.est.serie || []);
    let kb = 0;                                   // la IA parte del valor que tenía cuando empezó el duelo
    ia.forEach((x, i) => { if (x[0] <= ini) kb = i; });
    const baseIA = ia.length ? ia[kb][1] : 1, cap = dEst.inicio.capital;
    const claves = [...new Set([...mia.map(x => x[0]), ...ia.slice(kb).map(x => x[0])])].filter(c => c >= ini).sort();
    const mapa = a => new Map(a.map(x => [x[0], x]));
    const mM = mapa(mia), mI = mapa(ia);
    let uY = null, uI = ia.length ? ia[kb] : null;
    const filas = claves.map(c => {
      if (mM.has(c)) uY = mM.get(c); if (mI.has(c)) uI = mI.get(c);
      return { c, yo: uY ? (uY[1] / cap - 1) * 100 : 0, sp: uY ? (uY[2] / cap - 1) * 100 : 0, ia: uI ? (uI[1] / baseIA - 1) * 100 : 0 };
    });
    return { ini, filas };
  }

  // ------------------------------------------------------------ pintar
  async function preparar(c) {
    ctx = c;
    const caja = $("p-vista-duelo");
    if (!c.est) { caja.innerHTML = `<div class="panel"><p class="discreto">El duelo se abre cuando tu agente tenga su cartera montada.</p></div>`; return; }
    dEst = null;
    await Promise.all([cargarCatalogo(c.U), leerOrdenes()]);
    pintar();
    clearInterval(tic); tic = setInterval(async () => { if (!caja.hidden && ctx) { await leerOrdenes(); pintar(); } }, 60000);
  }

  async function leerOrdenes() {
    if (!ctx.propio) { ordenes = []; return; }
    const { data } = await ctx.sb.from("duelo_ordenes").select("id, tipo, ticker, importe, todo, estado, motivo, creado, resuelto")
      .eq("agente_id", ctx.f.id).order("id", { ascending: false }).limit(40);
    ordenes = data || [];
    dEst = await json(`data/agentes/${ctx.f.id}/duelo/estado.json`) || dEst;   // lo que el robot ya ha ejecutado
  }

  function pintar() {
    const caja = $("p-vista-duelo"), cr = carrera();
    const nombreIA = ctx.f.config.nombre;
    const ult = cr ? cr.filas[cr.filas.length - 1] : { ia: 0, yo: 0, sp: 0 };
    const empezado = !!cr, dif = ult.yo - ult.ia;
    const gana = !empezado || Math.abs(dif) < 0.005 ? "empate" : dif > 0 ? "yo" : "ia";
    const frase = !empezado ? (pendientes().length ? "Tu primera orden está en camino: el duelo empieza cuando se ejecute." : "Mismo dinero, mismos valores. Haz tu primera compra y empieza el duelo.")
      : gana === "empate" ? "Empate técnico. Esto no ha hecho más que empezar."
      : gana === "yo" ? `Le ganas a tu IA por <b>${num(Math.abs(dif))} puntos</b>.` : `Tu IA te saca <b>${num(Math.abs(dif))} puntos</b>.`;
    // barra de tira y afloja: 50 % es empate; cada punto de ventaja mueve la marca
    const empuje = Math.max(6, Math.min(94, 50 + dif * 8));
    const dias = empezado ? Math.max(1, Math.round((Date.now() - Date.parse(cr.ini.slice(0, 10) + "T12:00:00")) / 864e5) + 1) : 0;
    const vYo = dEst ? valorDe(dEst) : capital(), vIA = valorDe(ctx.est);

    caja.innerHTML = `
      <section class="arena-duelo ${gana}">
        <p class="arena-sello">${empezado ? `DUELO · DÍA ${dias}` : "DUELO"}${empezado ? ` · S&P 500 ${pct(ult.sp)}` : ""}</p>
        <div class="luchadores">
          <div class="luchador ia ${gana === "ia" ? "lider" : ""}">
            <div class="cara">${ctx.f.foto ? `<img src="${esc(ctx.f.foto)}" alt="">` : "🤖"}${gana === "ia" ? '<span class="corona">👑</span>' : ""}</div>
            <p class="quien">Tu IA</p><p class="nombre">${esc(nombreIA)}</p>
            <p class="marca">${pct(ult.ia)}</p>
          </div>
          <div class="vs">VS</div>
          <div class="luchador yo ${gana === "yo" ? "lider" : ""}">
            <div class="cara">🙋${gana === "yo" ? '<span class="corona">👑</span>' : ""}</div>
            <p class="quien">Tú</p><p class="nombre">${eur(vYo, 0)}</p>
            <p class="marca">${pct(ult.yo)}</p>
          </div>
        </div>
        <div class="tira" aria-hidden="true"><span class="lado-ia"></span><span class="lado-yo"></span><i style="left:${100 - empuje}%"></i></div>
        <p class="arena-frase">${frase}</p>
        <div class="arena-grafica" ${empezado && cr.filas.length > 1 ? "" : "hidden"}><canvas id="d-grafica" aria-label="Duelo: tu IA contra ti y el S&P 500"></canvas></div>
      </section>

      ${ctx.propio ? `<div class="acciones-duelo">
        <button type="button" class="boton-duelo comprar" id="d-comprar">＋ Comprar</button>
        <div class="saldo"><span>Disponible</span><b>${eur(Math.max(0, disponible()), 2)}</b><small>${ocupados().size} de ${maxValores()} valores</small></div>
      </div>` : ""}

      ${pendientes().length ? `<div class="panel cola-duelo"><h2>En camino</h2>
        <p class="discreto">${mercadoAbierto() ? "Se ejecutan en la próxima revisión del robot (como mucho en 15 minutos), al precio real." : "Wall Street está cerrado: se ejecutarán en la apertura (de lunes a viernes, 15:30), al precio real."}</p>
        <ul class="lista">${pendientes().map(o => `<li><span class="t">${o.tipo === "COMPRA" ? "Comprar" : "Vender"} ${esc(nombreDe(o.ticker))}</span>
          <span class="d">${o.todo ? "todo" : eur(o.importe)}</span><span class="s">${esc(o.ticker)} · ${hace(o.creado)}</span>
          <span class="d"><button type="button" class="boton-texto" data-cancelar="${o.id}">Cancelar</button></span></li>`).join("")}</ul></div>` : ""}

      <div class="rangos pestanas lados-duelo" role="tablist">
        <button type="button" role="tab" data-lado="ia" aria-selected="${lado === "ia"}">🤖 Cartera de tu IA</button>
        <button type="button" role="tab" data-lado="yo" aria-selected="${lado === "yo"}">🙋 Tu cartera</button>
      </div>
      <div class="carteras-duelo lado-${lado}">
        <div class="panel cartera-duelo ia"><h2><span class="punto ia"></span>${esc(nombreIA)}</h2>${listaIA(vIA)}</div>
        <div class="panel cartera-duelo yo"><h2><span class="punto yo"></span>Tu cartera</h2>${listaYo(vYo)}</div>
      </div>

      ${hechas().length ? `<div class="panel"><h2>Tus últimas órdenes</h2><ul class="lista resultados-duelo">${hechas().map(o => `<li class="${o.estado}">
        <span class="t">${o.estado === "hecha" ? "✅" : "⚠️"} ${o.tipo === "COMPRA" ? "Compra" : "Venta"} ${esc(nombreDe(o.ticker))}</span>
        <span class="d">${o.todo ? "todo" : eur(o.importe)}</span><span class="s">${esc(o.motivo || "")}</span><span class="s d">${hace(o.resuelto || o.creado)}</span></li>`).join("")}</ul></div>` : ""}

      <p class="nota-mini centrado">Las mismas reglas para los dos: ${eur(capital())} virtuales, hasta ${maxValores()} valores, ${COM} € de comisión por compra y por venta y precios reales de Wall Street. Tus compras y ventas van de 100 en 100 €.</p>`;

    caja.querySelectorAll("[data-lado]").forEach(b => b.onclick = () => { lado = b.dataset.lado; pintar(); });
    caja.querySelectorAll("[data-cancelar]").forEach(b => b.onclick = () => cancelar(+b.dataset.cancelar, b));
    caja.querySelectorAll("[data-vender]").forEach(b => b.onclick = () => abrirVenta(b.dataset.vender));
    if ($("d-comprar")) $("d-comprar").onclick = abrirCompra;
    if (empezado && cr.filas.length > 1) dibujar(cr);
  }

  const hechas = () => ordenes.filter(o => o.estado === "hecha" || o.estado === "rechazada").slice(0, 6);
  const nombreDe = t => ((catalogo || []).find(x => x.t === t) || {}).n || t;
  const mercadoAbierto = () => {
    const ny = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" }));
    const m = ny.getHours() * 60 + ny.getMinutes();
    return ny.getDay() > 0 && ny.getDay() < 6 && m >= 570 && m < 960;
  };
  const hace = iso => {
    if (!iso) return "";
    const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (min < 2) return "ahora mismo"; if (min < 60) return `hace ${min} min`;
    const h = Math.round(min / 60); if (h < 24) return `hace ${h} h`;
    const d = Math.round(h / 24); return d === 1 ? "ayer" : `hace ${d} días`;
  };

  function fila(x, fx, total, botón) {
    const v = x.acciones * x.precio_actual / fx, coste = x.coste_eur || v, g = coste ? (v / coste - 1) * 100 : 0;
    const peso = total ? v / total * 100 : 0;
    return `<li><span class="t">${esc(x.nombre)}</span><span class="d">${eur(v)}</span>
      <span class="s">${esc(x.ticker)} · ${num(peso, 0)} % de la cartera</span>
      <span class="s d ${g >= 0 ? "sube" : "baja"}"><b>${g >= 0 ? "▲" : "▼"} ${pct(g)}</b></span>
      ${botón ? `<span class="vender-fila"><button type="button" class="boton-peq" data-vender="${esc(x.ticker)}">Vender</button></span>` : ""}
      <i class="peso" style="width:${Math.min(100, peso).toFixed(1)}%"></i></li>`;
  }
  function listaIA(total) {
    const e = ctx.est, fx = fxDe(e), pos = (e.posiciones || []).slice().sort((a, b) => b.acciones * b.precio_actual - a.acciones * a.precio_actual);
    return `<ul class="lista">${pos.map(x => fila(x, fx, total, false)).join("") || `<li><span class="s">Sin inversiones ahora mismo.</span></li>`}</ul>
      <p class="discreto">Efectivo: ${eur(e.efectivo, 2)} · valor total ${eur(total, 2)}</p>`;
  }
  function listaYo(total) {
    const pos = misPos().slice().sort((a, b) => b.acciones * b.precio_actual - a.acciones * a.precio_actual), fx = fxDe(dEst || ctx.est);
    const vacio = ctx.propio ? `<li class="vacio-duelo"><p>Tienes <b>${eur(capital())}</b> virtuales, los mismos que tu IA.</p><p class="discreto">Elige hasta ${maxValores()} valores entre las mismas acciones, ETFs y bitcoin que puede comprar ella.</p></li>`
      : `<li><span class="s">Todavía no ha empezado su duelo.</span></li>`;
    return `<ul class="lista">${pos.map(x => fila(x, fx, total, ctx.propio)).join("") || vacio}</ul>
      <p class="discreto">Efectivo: ${eur(efectivo(), 2)} · valor total ${eur(total, 2)}</p>`;
  }

  function dibujar(cr) {
    if (!window.Chart) return;
    const f = cr.filas;
    const etq = f.map(x => x.c), ticks = f.map((x, i) => i === 0 || f[i - 1].c.slice(0, 10) !== x.c.slice(0, 10)
      ? new Date(x.c.slice(0, 10) + "T12:00:00Z").toLocaleDateString("es-ES", { day: "numeric", month: "short" }).replace(".", "") : "");
    const degradado = (c, col) => { const { chartArea: a, ctx: g } = c.chart; if (!a) return col + "00"; const d = g.createLinearGradient(0, a.top, 0, a.bottom); d.addColorStop(0, col + "55"); d.addColorStop(1, col + "00"); return d; };
    if (grafica) grafica.destroy();
    grafica = new Chart($("d-grafica"), { type: "line", data: { labels: etq, datasets: [
      { label: "Tú", data: f.map(x => x.yo), borderColor: C_YO, backgroundColor: c => degradado(c, C_YO), fill: "origin", borderWidth: 3, pointRadius: 0, tension: .3 },
      { label: "Tu IA", data: f.map(x => x.ia), borderColor: C_IA, backgroundColor: c => degradado(c, C_IA), fill: "origin", borderWidth: 3, pointRadius: 0, tension: .3 },
      { label: "S&P 500", data: f.map(x => x.sp), borderColor: C_SP, borderDash: [5, 4], borderWidth: 1.5, pointRadius: 0, tension: .3, fill: false },
    ] }, options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 700 }, interaction: { mode: "index", intersect: false },
      plugins: { legend: { labels: { boxWidth: 12, color: "#C9CCE0", usePointStyle: true } },
        tooltip: { callbacks: { title: it => { const c = it[0].label; return c.replace(" cierre", " · cierre"); }, label: c => `${c.dataset.label}: ${pct(c.parsed.y)}` } } },
      scales: {
        x: { grid: { display: false }, ticks: { autoSkip: false, maxRotation: 0, color: "#8E93B0", callback: (v, i) => ticks[i] } },
        y: { position: "right", grid: { color: "rgba(255,255,255,.07)" }, ticks: { color: "#8E93B0", callback: v => num(v, 1) + " %" } },
      } } });
  }

  // ------------------------------------------------------------ hoja de compra / venta
  function hoja(html) {
    cerrarHoja();
    const h = document.createElement("div");
    h.className = "hoja-fondo"; h.id = "d-hoja";
    h.innerHTML = `<div class="hoja" role="dialog" aria-modal="true"><button type="button" class="hoja-cerrar" aria-label="Cerrar">✕</button>${html}</div>`;
    h.onclick = e => { if (e.target === h || e.target.classList.contains("hoja-cerrar")) cerrarHoja(); };
    document.body.appendChild(h); document.body.classList.add("con-hoja");
    requestAnimationFrame(() => h.classList.add("abierta"));
    return h;
  }
  function cerrarHoja() { const h = $("d-hoja"); if (h) h.remove(); document.body.classList.remove("con-hoja"); }

  function abrirCompra() {
    const lleno = ocupados().size >= maxValores();
    const h = hoja(`<p class="sello">COMPRAR</p><h2>¿Qué quieres comprar?</h2>
      <input type="search" id="d-buscar" placeholder="Busca: Apple, NVDA, oro, S&P 500…" autocomplete="off" enterkeyhint="search">
      ${lleno ? `<p class="aviso-pausa">Ya tienes ${maxValores()} valores, el máximo de tu agente: solo puedes comprar más de los que ya tienes.</p>` : ""}
      <div class="populares" id="d-populares"></div><ul class="resultados" id="d-resultados"></ul>`);
    const tiene = ocupados();
    const puede = x => !lleno || tiene.has(x.t);
    const item = x => `<li><button type="button" data-t="${esc(x.t)}" ${puede(x) ? "" : "disabled"}><b>${esc(x.n)}</b><span>${esc(x.t)} · ${esc(x.tipo)}${x.s ? " · " + esc(x.s) : ""}</span></button></li>`;
    const pop = POPULARES.map(t => catalogo.find(x => x.t === t)).filter(Boolean);
    const lista = q => {
      if (!q) return (lleno ? catalogo.filter(x => tiene.has(x.t)) : []).slice(0, 20);
      const s = sinTildes(q);
      return catalogo.map(x => { const t = x.t.toLowerCase(), n = sinTildes(x.n);
        const p = t === s ? 0 : t.startsWith(s) ? 1 : n.startsWith(s) ? 2 : n.includes(s) ? 3 : (sinTildes(x.s).includes(s) ? 4 : 9);
        return [p, x]; }).filter(z => z[0] < 9).sort((a, b) => a[0] - b[0] || a[1].n.localeCompare(b[1].n)).slice(0, 30).map(z => z[1]);
    };
    const poner = () => {
      const q = $("d-buscar").value.trim();
      $("d-populares").innerHTML = q ? "" : pop.filter(puede).map(x => `<button type="button" class="pildora" data-t="${esc(x.t)}">${esc(x.t === "BTC-USD" ? "Bitcoin" : x.t)}</button>`).join("");
      const r = lista(q);
      $("d-resultados").innerHTML = r.map(item).join("") || (q ? `<li class="discreto">Nada con «${esc(q)}» en el catálogo.</li>` : "");
      h.querySelectorAll("[data-t]").forEach(b => b.onclick = () => importe("COMPRA", catalogo.find(x => x.t === b.dataset.t)));
    };
    $("d-buscar").oninput = poner; poner();
    setTimeout(() => $("d-buscar").focus(), 250);
  }

  function abrirVenta(t) {
    importe("VENTA", catalogo.find(x => x.t === t) || { t, n: t, s: "", tipo: "" });
  }

  function importe(tipo, x) {
    const compra = tipo === "COMPRA";
    const pos = misPos().find(p => p.ticker === x.t);
    const fx = fxDe(dEst || ctx.est);
    const vPos = pos ? pos.acciones * pos.precio_actual / fx : 0;
    const max = compra ? Math.floor((disponible() - COM) / TRAMO) * TRAMO : Math.floor(vPos / TRAMO) * TRAMO;
    let v = Math.min(max, compra ? 500 : TRAMO);
    if (compra && max < TRAMO) { hoja(`<p class="sello">COMPRAR</p><h2>${esc(x.n)}</h2><p class="discreto">No te queda efectivo disponible para otra compra de 100 € (cada compra cuesta además 1 € de comisión). Vende algo primero.</p>`); return; }
    const h = hoja(`<p class="sello ${compra ? "" : "rojo"}">${compra ? "COMPRAR" : "VENDER"}</p>
      <h2>${esc(x.n)}</h2><p class="discreto">${esc(x.t)}${x.s ? " · " + esc(x.s) : ""}${pos ? ` · tienes ${eur(vPos, 2)}` : ""}</p>
      <div class="importe-duelo">
        <button type="button" class="paso" data-paso="-100" aria-label="100 € menos">−</button>
        <output id="d-imp"></output>
        <button type="button" class="paso" data-paso="100" aria-label="100 € más">+</button>
      </div>
      <div class="populares rapidos">${compra ? [500, 1000, 5000].filter(z => z < max).map(z => `<button type="button" class="pildora" data-fijo="${z}">${eur(z)}</button>`).join("") + (max >= TRAMO ? `<button type="button" class="pildora" data-fijo="${max}">Todo: ${eur(max)}</button>` : "") : ""}</div>
      <p class="nota-mini" id="d-nota"></p>
      <p class="mensaje" id="d-msg" role="status"></p>
      <button type="button" class="boton-grande ${compra ? "" : "peligro"}" id="d-ok"></button>
      ${compra ? "" : `<button type="button" class="boton-texto" id="d-todo">Vender todo (${eur(vPos, 2)})</button>`}`);
    const pinta = () => {
      $("d-imp").textContent = eur(v);
      $("d-ok").textContent = compra ? `Comprar ${eur(v)}` : `Vender ${eur(v)}`;
      $("d-ok").disabled = v < TRAMO;
      $("d-nota").textContent = (compra ? `Más 1 € de comisión. Te quedarán ${eur(disponible() - v - COM, 2)}.` : "Menos 1 € de comisión.") + " "
        + (mercadoAbierto() ? "Se ejecuta en la próxima revisión (como mucho en 15 minutos) al precio real." : "Wall Street está cerrado: se ejecutará en la apertura al precio real.");
      h.querySelectorAll("[data-paso]").forEach(b => b.disabled = (+b.dataset.paso < 0 ? v <= TRAMO : v + TRAMO > max));
    };
    h.querySelectorAll("[data-paso]").forEach(b => b.onclick = () => { v = Math.max(TRAMO, Math.min(max, v + +b.dataset.paso)); pinta(); });
    h.querySelectorAll("[data-fijo]").forEach(b => b.onclick = () => { v = +b.dataset.fijo; pinta(); });
    $("d-ok").onclick = () => enviar({ tipo, ticker: x.t, importe: v, todo: false });
    if ($("d-todo")) $("d-todo").onclick = () => enviar({ tipo, ticker: x.t, importe: null, todo: true });
    if (!compra && max < TRAMO) { v = 0; }
    pinta();
  }

  async function enviar(o) {
    const b = $("d-ok"); b.disabled = true; b.textContent = "Enviando…";
    const { error } = await ctx.sb.from("duelo_ordenes").insert({ agente_id: ctx.f.id, ...o });
    if (error) {
      $("d-msg").textContent = /20 órdenes/.test(error.message) ? "Has llegado al máximo de 20 órdenes por hoy." : "No se pudo enviar la orden: " + error.message;
      $("d-msg").className = "mensaje error"; b.disabled = false; b.textContent = "Reintentar";
      return;
    }
    cerrarHoja();
    await leerOrdenes(); pintar();
    brindis(o.tipo === "COMPRA" ? "🚀 Orden de compra enviada" : "💸 Orden de venta enviada");
  }

  async function cancelar(id, b) {
    b.disabled = true;
    const { error } = await ctx.sb.from("duelo_ordenes").update({ estado: "cancelada" }).eq("id", id).eq("estado", "pendiente");
    if (error) { b.disabled = false; alert("No se pudo cancelar: " + error.message); return; }
    await leerOrdenes(); pintar(); brindis("Orden cancelada");
  }

  function brindis(t) {
    const d = document.createElement("div"); d.className = "brindis"; d.textContent = t;
    document.body.appendChild(d); setTimeout(() => d.classList.add("fuera"), 2200); setTimeout(() => d.remove(), 2800);
  }

  // Aviso de novedad: una vez por persona (hasta que lo cierre o empiece), solo a quien aún no tiene duelo
  const CLAVE = "novedad-duelo-1";
  async function novedad(c, irAlDuelo) {
    try { if (localStorage.getItem(CLAVE)) return; } catch { return; }
    if (!c || !c.propio || !c.est || $("d-novedad") || !$("p-vista-duelo").hidden) return;
    if (await json(`data/agentes/${c.f.id}/duelo/estado.json`)) { try { localStorage.setItem(CLAVE, "1"); } catch {} return; }
    const visto = () => { try { localStorage.setItem(CLAVE, String(Date.now())); } catch {} };
    const h = document.createElement("div");
    h.className = "hoja-fondo novedad-fondo"; h.id = "d-novedad";
    h.innerHTML = `<div class="novedad" role="dialog" aria-modal="true" aria-labelledby="d-nov-t">
      <button type="button" class="hoja-cerrar" aria-label="Cerrar">✕</button>
      <p class="novedad-sello">✨ NOVEDAD</p>
      <div class="novedad-vs"><span class="ia">🤖</span><b>VS</b><span class="yo">🙋</span></div>
      <h2 id="d-nov-t">Ahora puedes crear tu propia cartera</h2>
      <p>Compra tus propias acciones y demuestra que puedes sacar más rentabilidad que tu IA.</p>
      <p class="discreto">Mismo dinero virtual que ${esc(c.f.config.nombre)}, los mismos valores y las mismas comisiones. Gana quien más suba.</p>
      <button type="button" class="boton-duelo" id="d-nov-si">⚔️ Retar a mi IA</button>
      <button type="button" class="boton-texto" id="d-nov-no">Ahora no</button></div>`;
    const cerrar = () => { visto(); h.classList.remove("abierta"); setTimeout(() => h.remove(), 250); document.body.classList.remove("con-hoja"); };
    h.onclick = e => { if (e.target === h || e.target.classList.contains("hoja-cerrar")) cerrar(); };
    document.body.appendChild(h); document.body.classList.add("con-hoja");
    requestAnimationFrame(() => h.classList.add("abierta"));
    $("d-nov-no").onclick = cerrar;
    $("d-nov-si").onclick = () => { cerrar(); irAlDuelo(); };
  }

  window.Duelo = { preparar, novedad, parar: () => { clearInterval(tic); cerrarHoja(); } };
})();

// Clasificación de agentes. Se ve en la portada y en mi-agente.html. Lee data/ranking.json, que escribe el robot cada 15 minutos.
(function () {
  "use strict";
  const caja = document.getElementById("ranking");
  if (!caja) return;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const pct = x => (x >= 0 ? "+" : "−") + Math.abs(x).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " %";
  const eur = x => Math.round(x).toLocaleString("es-ES") + " €";
  const PERFIL = { conservador: "Conservador", moderado: "Moderado", dinamico: "Dinámico", agresivo: "Agresivo" };
  let datos = null, modo = "total", verTodos = false, comp = "ias";

  // Trofeo minimalista con el símbolo del euro: oro, plata y bronce
  const trofeo = (puesto) => {
    const c = ["#F5B700", "#B9C0CC", "#D08A4E"][puesto - 1];
    return `<svg class="trofeo" viewBox="0 0 48 48" aria-hidden="true">
      <path d="M14 8h20v9a10 10 0 0 1-20 0z" fill="${c}"/>
      <path d="M14 11H8a6 6 0 0 0 6 9M34 11h6a6 6 0 0 1-6 9" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round"/>
      <rect x="21" y="26" width="6" height="7" fill="${c}"/><rect x="14" y="33" width="20" height="6" rx="2" fill="${c}"/>
      <text x="24" y="20.5" text-anchor="middle" font-size="11" font-weight="800" font-family="system-ui,sans-serif" fill="#fff">€</text></svg>`;
  };
  const fotoDe = a => (esMio(a) && window.MI_FOTO) || a.foto;
  const avatar = a => (a.tipo === "personal" || a.tipo === "humano") && fotoDe(a) ? `<img class="r-ava r-foto" src="${esc(fotoDe(a))}" alt="" loading="lazy">`
    : a.tipo === "angry" ? `<img class="r-ava" src="logo-angry.png" alt="">`
    : a.tipo === "warren" ? `<img class="r-ava" src="logo-warren.png" alt="">`
    : `<span class="r-ava r-ini${a.tipo === "humano" ? " r-humano" : ""}">${esc((a.nombre || "?").trim().charAt(0).toUpperCase())}</span>`;
  // El agente del usuario que mira (lo pone agentes/agente.js al entrar): se resalta
  const esMio = a => (a.tipo === "personal" || a.tipo === "humano") && window.MI_AGENTE && (a.nombre || "").trim() === window.MI_AGENTE;
  // Cada agente empezó en una fecha: se compara su ventaja sobre el S&P 500 en SUS días, no el porcentaje a secas
  const valor = a => modo === "total" ? a.vs_sp_pts : a.hoy_pct - a.sp_hoy_pct;
  const propio = a => modo === "total" ? a.total_pct : a.hoy_pct;
  const pts = x => (x >= 0 ? "+" : "−") + Math.abs(x).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const meta = a => (a.tipo === "humano" ? ["Cartera hecha a mano", `día ${a.dias}`]
    : [a.tipo === "personal" ? "Agente de la comunidad" : "IA de la casa", PERFIL[a.riesgo] || "", `día ${a.dias}`]).filter(Boolean).join(" · ");
  const minSes = () => datos.min_sesiones || 5;
  const humanos = () => (datos.humanos || []).filter(h => h.sesiones >= minSes());
  const enRodaje = () => (datos.humanos || []).filter(h => h.sesiones < minSes()).length;
  // Selector de competición: IAs (agentes), Humanos (carteras a mano) y Duelos (cada humano contra su IA)
  const selector = () => `<div class="rangos r-comp" role="tablist" aria-label="Competición">
      <button type="button" data-c="ias" aria-selected="${comp === "ias"}">🤖 IAs</button>
      <button type="button" data-c="humanos" aria-selected="${comp === "humanos"}">🙋 Humanos</button>
      <button type="button" data-c="duelos" aria-selected="${comp === "duelos"}">⚔️ Duelos</button></div>`;
  const rodaje = () => enRodaje() ? `<p class="discreto r-rodaje">${enRodaje() === 1 ? "1 cartera más está" : enRodaje() + " carteras más están"} en rodaje: entran al cumplir ${minSes()} sesiones de bolsa.</p>` : "";
  const vacio = t => `${selector()}<div class="r-vacio"><p>${t}</p>${rodaje()}<a class="boton-crear" href="mi-agente.html#duelo">⚔️ Empezar mi duelo</a></div>`;

  function pintarDuelos() {
    const l = humanos().slice().sort((a, b) => b.ventaja_pts - a.ventaja_pts);
    if (!l.length) { caja.innerHTML = vacio(`Aún nadie lleva ${minSes()} sesiones en su duelo contra su IA. ¿Quién ganará, el humano o la máquina?`); enlazar(); return; }
    const m = datos.marcador || {}, max = Math.max(1, ...l.map(a => Math.abs(a.ventaja_pts)));
    caja.innerHTML = `${selector()}
      <div class="r-marcador"><div class="r-m-lado hum"><span>HUMANOS</span><b>${m.humanos || 0}</b></div><i>—</i><div class="r-m-lado ias"><b>${m.ias || 0}</b><span>IAS</span></div></div>
      <p class="discreto centrado">Cuántas personas le van ganando a su propia IA desde que empezó su duelo${m.empates ? ` (y ${m.empates} empatados)` : ""}.</p>
      <ol class="r-lista r-duelos">${l.map((a, i) => { const v = a.ventaja_pts, w = Math.abs(v) / max * 50;
        return `<li class="r-fila${esMio(a) ? " r-mio" : ""}"><span class="r-pos">${i + 1}</span>${avatar(a)}
          <span class="r-nom"><b>${esc(a.nombre)}${esMio(a) ? ` <em class="r-tu">TÚ</em>` : ""}</b><small>Humano ${pct(a.total_pct)} · IA ${pct(a.ia_pct)}</small></span>
          <span class="r-barra r-tira"><i class="${v >= 0 ? "hum" : "ia"}" style="${v >= 0 ? "left:50%" : `left:${50 - w}%`};width:${w}%"></i></span>
          <span class="r-pct ${v >= 0 ? "r-gana-hum" : "r-gana-ia"}">${pts(v)}<small>${v > 0 ? "gana el humano" : v < 0 ? "gana la IA" : "empate"}</small></span></li>`; }).join("")}</ol>
      ${rodaje()}
      <p class="r-pie discreto">Cada persona contra su propia IA: mismo dinero, mismos valores y mismas comisiones, contados desde el día en que empezó su duelo. Puntos = lo que ha ganado el humano menos lo que ha ganado su IA. Dinero virtual, precios reales. No es consejo de inversión.</p>`;
    enlazar();
  }
  function enlazar() {
    caja.querySelectorAll("[data-c]").forEach(b => b.onclick = () => { comp = b.dataset.c; verTodos = false; pintar(); });
  }

  function pintar() {
    if (!datos) return;
    if (comp === "duelos") return pintarDuelos();
    const fuente = comp === "humanos" ? humanos() : datos.agentes;
    if (comp === "humanos" && !fuente.length) { caja.innerHTML = vacio(`Aún no hay carteras hechas a mano con ${minSes()} sesiones de bolsa. Haz la tuya en el duelo contra tu IA y entra en la clasificación de humanos.`); enlazar(); return; }
    const lista = [...fuente].sort((a, b) => valor(b) - valor(a));
    const max = Math.max(1, ...lista.map(a => Math.abs(valor(a))));
    const sesion = new Date(datos.sesion + "T12:00:00Z").toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "short" }).replace(".", "");
    const podio = lista.slice(0, 3);
    const orden = podio.length === 3 ? [podio[1], podio[0], podio[2]] : podio;   // 2.º · 1.º · 3.º

    // El S&P 500 entra en la tabla en su sitio (sin número de puesto: es el árbitro, no compite)
    const vSp = datos.sp500 ? 0 : null;
    const filaSp = vSp == null ? "" : `<li class="r-fila r-ref"><span class="r-pos">—</span><span class="r-ava r-sp">S&P</span>
        <span class="r-nom"><b>S&P 500</b><small>El árbitro: por debajo de aquí, la bolsa les gana</small></span>
        <span class="r-barra"></span>
        <span class="r-pct">0</span></li>`;
    // Debajo del podio: del 4.º en adelante, en pequeño. Se ven 7 y el resto con «Ver todos».
    const VISIBLES = 7;
    const resto = lista.slice(3);
    const fila = (a, i) => {
      const v = valor(a);
      return `<li class="r-fila${esMio(a) ? " r-mio" : ""}"><span class="r-pos">${i + 4}</span>${avatar(a)}
          <span class="r-nom"><b>${esc(a.nombre)}${esMio(a) ? ` <em class="r-tu">TÚ</em>` : ""}</b><small>${esc(meta(a))}</small></span>
          <span class="r-barra"><i class="${v >= 0 ? "pos" : "neg"}" style="width:${Math.abs(v) / max * 100}%"></i></span>
          <span class="r-pct ${v >= 0 ? "sube" : "baja"}">${pts(v)}<small>${pct(propio(a))}</small></span></li>`;
    };
    const items = [];
    let spPuesto = vSp == null;
    // el S&P entra en su sitio; si queda por encima del 4.º, va el primero de la lista
    resto.forEach((a, i) => {
      if (!spPuesto && vSp > valor(a)) { items.push({ sp: true }); spPuesto = true; }
      items.push({ a, i });
    });
    if (!spPuesto) items.push({ sp: true });
    let vistos = 0;
    const filas = items.map(x => {
      if (x.sp) return filaSp;
      vistos++;
      return vistos > VISIBLES && !verTodos && !esMio(x.a) ? "" : fila(x.a, x.i);
    }).join("");
    const ocultos = Math.max(0, resto.length - VISIBLES);

    caja.innerHTML = `${selector()}
      <div class="r-cab">
        <div><h2>${comp === "humanos" ? "Los humanos" : "La clasificación"}</h2><p class="discreto">Puntos de ventaja sobre la bolsa (S&P 500) ${modo === "total" ? "desde que empezó cada uno" : "en la sesión del " + esc(sesion)}</p></div>
        <div class="rangos" role="tablist">
          <button type="button" data-m="total" aria-selected="${modo === "total"}">Total</button>
          <button type="button" data-m="hoy" aria-selected="${modo === "hoy"}">Hoy</button>
        </div>
      </div>
      <div class="r-podio">${orden.map(a => {
        const p = lista.indexOf(a) + 1, v = valor(a);
        return `<div class="r-escalon r-p${p}${esMio(a) ? " r-mio" : ""}">
          ${trofeo(p)}
          <div class="r-quien">${avatar(a)}<b>${esc(a.nombre)}</b>${esMio(a) ? `<em class="r-tu">TÚ</em>` : ""}</div>
          <span class="r-pct-g ${v >= 0 ? "sube" : "baja"}">${pts(v)}</span>
          <span class="r-valor">puntos · lleva ${pct(propio(a))}</span>
          <span class="r-valor">día ${a.dias}</span>
          ${vSp != null && v < vSp ? `<span class="r-bajo">la bolsa le gana</span>` : ""}
          <span class="r-base">${p}</span></div>`;
      }).join("")}</div>
      ${filas ? `<ol class="r-lista">${filas}</ol>` : ""}
      ${ocultos ? `<button type="button" class="r-mas" data-todos>${verTodos ? "Ver menos" : `Ver todos (${ocultos} más)`}</button>` : ""}
      ${comp === "humanos" ? rodaje() : ""}
      <p class="r-pie discreto">${comp === "humanos" ? "Carteras hechas a mano por cada persona en su duelo contra su IA. " : ""}Cada agente empezó un día distinto, así que se le compara con lo que ha hecho la bolsa en esos mismos días. Gana quien más ventaja le saca, no quien lleva más tiempo ni quien tiene más dinero. En pequeño, lo que ha ganado o perdido. Dinero virtual, precios reales. No es consejo de inversión.</p>`;
    caja.querySelectorAll("[data-m]").forEach(b => b.onclick = () => { modo = b.dataset.m; pintar(); });
    enlazar();
    const bt = caja.querySelector("[data-todos]");
    if (bt) bt.onclick = () => { verTodos = !verTodos; pintar(); };
  }

  // En la portada el ranking es solo para quien tiene agente: a los demás se les enseña borroso, con filas de muestra
  // (no los datos de verdad) y una flecha hacia el botón donde se crea.
  const vistaPortada = caja.closest('[data-vista="ranking"]');
  let flecha = null;
  function apuntar() {
    const bot = document.querySelector(".enlace-agente"), aviso = document.getElementById("r-aviso");
    const ver = aviso && bot && !vistaPortada.hidden;
    document.body.classList.toggle("ranking-cerrado", !!ver);
    if (!ver) { if (flecha) { flecha.remove(); flecha = null; } return; }
    const b = bot.getBoundingClientRect(), a = aviso.getBoundingClientRect();
    const x1 = b.left + b.width / 2, y1 = b.bottom + 8, x0 = Math.min(a.right - 34, x1 - 46), y0 = Math.max(a.top - 6, y1 + 46);
    if (!flecha) { flecha = document.createElement("div"); flecha.className = "r-flecha"; flecha.setAttribute("aria-hidden", "true"); document.body.appendChild(flecha); }
    flecha.hidden = a.top < y1 + 24;   // si se baja por la página, la flecha no tapa el texto
    flecha.innerHTML = `<svg width="100%" height="100%"><path d="M${x0} ${y0}C${x0} ${y0 - (y0 - y1) * .6} ${x1} ${y1 + (y0 - y1) * .7} ${x1} ${y1 + 3}"/><path d="M${x1 - 11} ${y1 + 15}L${x1} ${y1}L${x1 + 11} ${y1 + 15}"/></svg>`;
  }
  function cerrado() {
    const fila = (i, an) => `<li class="r-fila"><span class="r-pos">${i}</span><span class="r-ava r-ini">•</span><span class="r-nom"><b>Agente de muestra</b><small>Comunidad</small></span><span class="r-barra"><i class="pos" style="width:${an}%"></i></span><span class="r-pct">+0,00</span></li>`;
    const pie = p => `<div class="r-escalon r-p${p}">${trofeo(p)}<div class="r-quien"><span class="r-ava r-ini">•</span><b>Agente</b></div><span class="r-pct-g">+0,00</span><span class="r-base">${p}</span></div>`;
    caja.hidden = false; caja.classList.add("r-cerrado");
    caja.innerHTML = `<div class="r-borroso" aria-hidden="true"><div class="r-cab"><div><h2>La clasificación</h2></div></div><div class="r-podio">${pie(2)}${pie(1)}${pie(3)}</div><ol class="r-lista">${[80, 64, 52, 40, 28, 18].map((an, i) => fila(i + 4, an)).join("")}</ol></div>
      <div class="r-aviso" id="r-aviso"><h2>Para aparecer y poder ver el ranking, crea tu agente</h2>
        <p>Pulsa en «Mi agente», pon tu correo y una contraseña, y ponlo a competir.</p>
        <a class="boton-crear" href="mi-agente.html#registro">Crear mi agente</a>
        <a class="ya-tengo" href="mi-agente.html#ranking">Ya tengo agente: entrar</a></div>`;
    apuntar();
  }
  const guion = src => new Promise((ok, mal) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = mal; document.head.appendChild(s); });
  async function tieneAgente() {
    try {
      if (!Object.keys(localStorage).some(k => /^sb-.+-auth-token$/.test(k))) return false;   // sin sesión no hace falta preguntar
      await guion("agentes/config.js");
      await guion("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.1/dist/umd/supabase.min.js");
      const C = window.AGENTES_CONFIG, sb = window.supabase.createClient(C.supabaseUrl, C.supabaseAnonKey);
      const { data: { session } } = await sb.auth.getSession();
      if (!session) return false;
      const { data } = await sb.from("agentes").select("config, foto").eq("user_id", session.user.id).maybeSingle();
      if (!data) return false;
      window.MI_AGENTE = (data.config.nombre || "").trim(); window.MI_FOTO = data.foto;
      return true;
    } catch (e) { return false; }
  }

  window.pintarRanking = () => pintar();

  async function cargar() {
    try {
      const r = await fetch(`data/ranking.json?v=${Date.now()}`, { cache: "no-store" });
      if (!r.ok) return;
      datos = await r.json();
      caja.hidden = !(datos.agentes && datos.agentes.length);
      pintar();
    } catch (e) { /* sin clasificación todavía */ }
  }
  const empezar = () => { caja.classList.remove("r-cerrado"); cargar(); setInterval(cargar, 5 * 60000); };
  if (!vistaPortada) { empezar(); return; }
  cerrado();
  tieneAgente().then(si => { if (si) { caja.innerHTML = ""; apuntar(); empezar(); } });
  ["resize", "scroll", "hashchange"].forEach(ev => window.addEventListener(ev, () => requestAnimationFrame(apuntar), { passive: true }));
  new MutationObserver(apuntar).observe(vistaPortada, { attributes: true, attributeFilter: ["hidden"] });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(apuntar);
})();

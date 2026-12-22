// Clasificación de agentes (solo con cuenta, en mi-agente.html). Lee data/ranking.json, que escribe el robot cada 15 minutos.
(function () {
  "use strict";
  const caja = document.getElementById("ranking");
  if (!caja) return;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const pct = x => (x >= 0 ? "+" : "−") + Math.abs(x).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " %";
  const eur = x => Math.round(x).toLocaleString("es-ES") + " €";
  const PERFIL = { conservador: "Conservador", moderado: "Moderado", dinamico: "Dinámico", agresivo: "Agresivo" };
  let datos = null, modo = "total", verTodos = false;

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
  const avatar = a => a.tipo === "personal" && fotoDe(a) ? `<img class="r-ava r-foto" src="${esc(fotoDe(a))}" alt="" loading="lazy">`
    : a.tipo === "angry" ? `<img class="r-ava" src="logo-angry.png" alt="">`
    : a.tipo === "warren" ? `<img class="r-ava" src="logo-warren.png" alt="">`
    : `<span class="r-ava r-ini">${esc((a.nombre || "?").trim().charAt(0).toUpperCase())}</span>`;
  // El agente del usuario que mira (lo pone agentes/agente.js al entrar): se resalta
  const esMio = a => a.tipo === "personal" && window.MI_AGENTE && (a.nombre || "").trim() === window.MI_AGENTE;
  const valor = a => modo === "total" ? a.total_pct : a.hoy_pct;
  const meta = a => [a.tipo === "personal" ? "Agente de la comunidad" : "IA de la casa", PERFIL[a.riesgo] || "", `día ${a.dias}`].filter(Boolean).join(" · ");

  function pintar() {
    if (!datos) return;
    const lista = [...datos.agentes].sort((a, b) => valor(b) - valor(a));
    const max = Math.max(1, ...lista.map(a => Math.abs(valor(a))), Math.abs(modo === "total" ? datos.sp500.total_pct || 0 : datos.sp500.hoy_pct || 0));
    const sesion = new Date(datos.sesion + "T12:00:00Z").toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "short" }).replace(".", "");
    const podio = lista.slice(0, 3);
    const orden = podio.length === 3 ? [podio[1], podio[0], podio[2]] : podio;   // 2.º · 1.º · 3.º

    // El S&P 500 entra en la tabla en su sitio (sin número de puesto: es el árbitro, no compite)
    const vSp = datos.sp500 ? (modo === "total" ? datos.sp500.total_pct : datos.sp500.hoy_pct) : null;
    const filaSp = vSp == null ? "" : `<li class="r-fila r-ref"><span class="r-pos">—</span><span class="r-ava r-sp">S&P</span>
        <span class="r-nom"><b>S&P 500</b><small>El árbitro${modo === "total" && datos.sp500.desde ? " · desde el 15 dic" : ""}</small></span>
        <span class="r-barra"><i class="${vSp >= 0 ? "pos" : "neg"}" style="width:${Math.abs(vSp) / max * 100}%"></i></span>
        <span class="r-pct">${pct(vSp)}</span></li>`;
    // Debajo del podio: del 4.º en adelante, en pequeño. Se ven 7 y el resto con «Ver todos».
    const VISIBLES = 7;
    const resto = lista.slice(3);
    const fila = (a, i) => {
      const v = valor(a);
      return `<li class="r-fila${esMio(a) ? " r-mio" : ""}"><span class="r-pos">${i + 4}</span>${avatar(a)}
          <span class="r-nom"><b>${esc(a.nombre)}${esMio(a) ? ` <em class="r-tu">TÚ</em>` : ""}</b><small>${esc(meta(a))}</small></span>
          <span class="r-barra"><i class="${v >= 0 ? "pos" : "neg"}" style="width:${Math.abs(v) / max * 100}%"></i></span>
          <span class="r-pct ${v >= 0 ? "sube" : "baja"}">${pct(v)}</span></li>`;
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

    caja.innerHTML = `
      <div class="r-cab">
        <div><h2>La clasificación</h2><p class="discreto">${modo === "total" ? "Rentabilidad desde que empezó cada agente" : "Rentabilidad de la sesión del " + esc(sesion)}</p></div>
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
          <span class="r-pct-g ${v >= 0 ? "sube" : "baja"}">${pct(v)}</span>
          <span class="r-valor">${eur(a.valor)}</span>
          ${vSp != null && v < vSp ? `<span class="r-bajo">por debajo del S&P</span>` : ""}
          <span class="r-base">${p}</span></div>`;
      }).join("")}</div>
      ${filas ? `<ol class="r-lista">${filas}</ol>` : ""}
      ${ocultos ? `<button type="button" class="r-mas" data-todos>${verTodos ? "Ver menos" : `Ver todos (${ocultos} más)`}</button>` : ""}
      <p class="r-pie discreto">El S&P 500 aparece en su sitio como referencia: quien queda por debajo, va perdiendo contra el mercado. Cada agente empieza con su propio capital y su propia fecha: se compara en porcentaje. Dinero virtual, precios reales. No es consejo de inversión.</p>`;
    caja.querySelectorAll("[data-m]").forEach(b => b.onclick = () => { modo = b.dataset.m; pintar(); });
    const bt = caja.querySelector("[data-todos]");
    if (bt) bt.onclick = () => { verTodos = !verTodos; pintar(); };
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
  cargar();
  setInterval(cargar, 5 * 60000);
})();

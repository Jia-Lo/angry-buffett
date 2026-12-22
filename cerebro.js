// El cerebro: puerta trasera solo para la administradora principal.
// Comprueba el permiso en Supabase (mi_rol_admin = "total") antes de enseñar nada.
(async () => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (x, d = 1) => (x == null ? "—" : Number(x).toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d }));
  const pct = (x, d = 1) => (x == null ? "—" : `${x > 0 ? "+" : x < 0 ? "−" : ""}${num(Math.abs(x), d)} %`);
  const json = async u => { try { const r = await fetch(u + "?t=" + Date.now(), { cache: "no-cache" }); return r.ok ? await r.json() : null; } catch { return null; } };

  // ---------------------------------------------------------------- la puerta
  const CFG = window.AGENTES_CONFIG;
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
  const { data: { session } } = await sb.auth.getSession();
  const rol = session ? (await sb.rpc("mi_rol_admin")).data : null;
  if (rol !== "total") {
    $("puerta").innerHTML = 'Esta puerta está cerrada.<br><br><a href="mi-agente.html">Volver</a>';
    return;
  }
  $("puerta").remove(); $("todo").hidden = false;

  const [E, S, N] = await Promise.all([json("data/cerebro/escenarios.json"), json("data/cerebro/simulacion.json"), json("data/noticias.json")]);

  // ---------------------------------------------------------------- la escena
  const lienzo = $("lienzo"), ctx = lienzo.getContext("2d");
  const quieto = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let W = 0, H = 0, dpr = 1, cerebro = null, tuberias = [], gyros = [];
  const FUENTES = ["Reuters", "Bloomberg", "CNBC", "Yahoo Finance", "FedWatch", "Kalshi", "Polymarket", "Goldman Sachs", "JPMorgan",
    "Morgan Stanley", "UBS", "BlackRock", "Nasdaq", "Fed", "BCE", "Trading Economics", "AP", "WSJ", "FT", "MarketWatch", "Barron's",
    "Deutsche Bank", "Citi", "BofA", "Barclays", "Morningstar", "S&P Global", "Investing.com", "TheStreet", "Seeking Alpha"];
  (E && E.escenarios || []).forEach(e => (e.fuentes || []).forEach(f => { try { FUENTES.push(new URL(f.url).hostname.replace(/^www\./, "")); } catch {} }));
  const TITULARES = [...(N && N.items || []).map(i => i.titulo), ...(E && E.escenarios || []).map(e => e.nombre)].filter(Boolean);
  const rnd = (a, b) => a + Math.random() * (b - a);

  function montar() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = lienzo.clientWidth; H = lienzo.clientHeight;
    lienzo.width = W * dpr; lienzo.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const r = Math.min(W * 0.2, H * 0.26);
    cerebro = { x: W / 2, y: H * 0.58, rx: r * 1.18, ry: r * 0.92 };
    // Pliegues del cerebro (curvas al azar dentro de dos hemisferios)
    gyros = [];
    for (let h = -1; h <= 1; h += 2) for (let i = 0; i < 26; i++) {
      const pts = []; let a = rnd(0, Math.PI * 2), d = rnd(0.15, 0.85);
      for (let k = 0; k < 7; k++) { a += rnd(-0.9, 0.9); d = Math.min(0.92, Math.max(0.1, d + rnd(-0.18, 0.18)));
        pts.push([cerebro.x + h * (cerebro.rx * 0.5) * (0.12 + Math.abs(Math.cos(a)) * d), cerebro.y + Math.sin(a) * cerebro.ry * d * 0.95]); }
      gyros.push(pts);
    }
    // Tuberías: desde el borde de arriba y los lados hasta el cerebro
    const n = W < 640 ? 22 : 38;
    tuberias = [];
    for (let i = 0; i < n; i++) {
      const f = i / (n - 1);
      let sx, sy;
      if (f < 0.18) { sx = 0; sy = H * (0.05 + f / 0.18 * 0.55); }
      else if (f > 0.82) { sx = W; sy = H * (0.05 + (1 - f) / 0.18 * 0.55); }
      else { sx = W * ((f - 0.18) / 0.64); sy = 0; }
      const ang = Math.atan2(sy - cerebro.y, sx - cerebro.x);
      const ex = cerebro.x + Math.cos(ang) * cerebro.rx * 0.98, ey = cerebro.y + Math.sin(ang) * cerebro.ry * 0.98;
      tuberias.push({ p0: [sx, sy], p1: [sx + (ex - sx) * 0.15, sy + rnd(40, 120)], p2: [ex + Math.cos(ang) * 70, ey + Math.sin(ang) * 70 - 30], p3: [ex, ey],
                      fuente: FUENTES[i % FUENTES.length], brillo: 0, etiqueta: i % 3 === 1 });
    }
  }
  const bez = (t, a, b, c, d) => { const u = 1 - t; return [u*u*u*a[0] + 3*u*u*t*b[0] + 3*u*t*t*c[0] + t*t*t*d[0], u*u*u*a[1] + 3*u*u*t*b[1] + 3*u*t*t*c[1] + t*t*t*d[1]]; };

  // Partículas: rollos de periódico, titulares y datos que caen por las tuberías
  const particulas = [];
  function lanzar() {
    const tb = tuberias[Math.floor(Math.random() * tuberias.length)];
    const tipo = Math.random();
    particulas.push({ tb, t: 0, v: rnd(0.0035, 0.007), rot: rnd(0, 6), vr: rnd(-0.05, 0.05),
      tipo: tipo < 0.45 ? "rollo" : tipo < 0.8 ? "texto" : "dato",
      texto: tipo < 0.8 ? (TITULARES.length && Math.random() < 0.6 ? TITULARES[Math.floor(Math.random() * TITULARES.length)].split(" ").slice(0, 4).join(" ") + "…" : tb.fuente)
                        : ["P(subida Fed) 70 %", "S&P 7.349", "VIX", "PCE", "EUR/USD 1,07", "BTC", "Oro", "T-10Y", "EPS 2027", "8.700?", "7.700?"][Math.floor(Math.random() * 11)] });
  }
  let pulso = 0, llegadas = 0;
  function dibujar(ts) {
    ctx.clearRect(0, 0, W, H);
    // halo
    const g = ctx.createRadialGradient(cerebro.x, cerebro.y, 10, cerebro.x, cerebro.y, cerebro.rx * 2.2);
    g.addColorStop(0, `rgba(60,255,180,${0.10 + pulso * 0.18})`); g.addColorStop(1, "rgba(60,255,180,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // tuberías
    ctx.lineCap = "round";
    for (const tb of tuberias) {
      ctx.beginPath(); ctx.moveTo(...tb.p0); ctx.bezierCurveTo(...tb.p1, ...tb.p2, ...tb.p3);
      ctx.strokeStyle = "#101428"; ctx.lineWidth = W < 640 ? 7 : 9; ctx.stroke();
      ctx.strokeStyle = `rgba(76,201,255,${0.10 + tb.brillo * 0.6})`; ctx.lineWidth = 1.5; ctx.stroke();
      tb.brillo *= 0.94;
      if (tb.p0[1] < 4 && W >= 640 && tb.etiqueta) { ctx.save(); ctx.translate(tb.p0[0], 14); ctx.fillStyle = "#4B5275"; ctx.font = "10px 'JetBrains Mono', monospace"; ctx.textAlign = "center"; ctx.fillText(tb.fuente, 0, 0); ctx.restore(); }
    }
    // partículas
    for (let i = particulas.length - 1; i >= 0; i--) {
      const p = particulas[i]; p.t += p.v; p.rot += p.vr;
      if (p.t >= 1) { particulas.splice(i, 1); pulso = Math.min(1, pulso + 0.25); p.tb.brillo = 1; llegadas++; continue; }
      const [x, y] = bez(p.t, p.tb.p0, p.tb.p1, p.tb.p2, p.tb.p3);
      p.tb.brillo = Math.max(p.tb.brillo, 0.35);
      ctx.save(); ctx.translate(x, y); ctx.globalAlpha = Math.min(1, p.t * 6, (1 - p.t) * 5);
      if (p.tipo === "rollo") {      // rollo de periódico
        ctx.rotate(p.rot); ctx.fillStyle = "#E9ECF8"; ctx.fillRect(-9, -5, 18, 10);
        ctx.fillStyle = "#9AA0BF"; for (let k = -3; k <= 3; k += 2) ctx.fillRect(-7, k - 0.5, 14, 1);
        ctx.beginPath(); ctx.ellipse(9, 0, 2.5, 5, 0, 0, Math.PI * 2); ctx.fillStyle = "#C9CEE6"; ctx.fill();
      } else {
        ctx.font = (p.tipo === "dato" ? "700 " : "") + "10px 'JetBrains Mono', monospace";
        const w = ctx.measureText(p.texto).width + 12;
        ctx.fillStyle = p.tipo === "dato" ? "rgba(60,255,180,.14)" : "rgba(12,14,26,.92)";
        ctx.strokeStyle = p.tipo === "dato" ? "rgba(60,255,180,.6)" : "rgba(76,201,255,.35)";
        ctx.beginPath(); ctx.roundRect(-w / 2, -9, w, 18, 6); ctx.fill(); ctx.stroke();
        ctx.fillStyle = p.tipo === "dato" ? "#3CFFB4" : "#C9CEE6"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(p.texto, 0, 0.5);
      }
      ctx.restore();
    }
    // cerebro
    ctx.save();
    ctx.shadowColor = "#3CFFB4"; ctx.shadowBlur = 25 + pulso * 30;
    for (const h of [-1, 1]) {
      ctx.beginPath(); ctx.ellipse(cerebro.x + h * cerebro.rx * 0.26, cerebro.y, cerebro.rx * 0.5, cerebro.ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(8,30,24,.9)"; ctx.fill(); ctx.strokeStyle = `rgba(60,255,180,${0.55 + pulso * 0.45})`; ctx.lineWidth = 2; ctx.stroke();
    }
    ctx.shadowBlur = 8 + pulso * 12;
    const t = ts / 1000;
    gyros.forEach((pts, i) => {
      ctx.beginPath(); ctx.moveTo(...pts[0]);
      for (let k = 1; k < pts.length - 1; k++) ctx.quadraticCurveTo(pts[k][0], pts[k][1], (pts[k][0] + pts[k + 1][0]) / 2, (pts[k][1] + pts[k + 1][1]) / 2);
      const a = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * 2.2 + i)) + pulso * 0.3;
      ctx.strokeStyle = i % 3 ? `rgba(60,255,180,${a})` : `rgba(76,201,255,${a})`; ctx.lineWidth = 1.4; ctx.stroke();
    });
    ctx.restore();
    // haz hacia la pantalla
    const hz = ctx.createLinearGradient(0, cerebro.y + cerebro.ry, 0, H);
    hz.addColorStop(0, `rgba(60,255,180,${0.35 + pulso * 0.4})`); hz.addColorStop(1, "rgba(60,255,180,0)");
    ctx.fillStyle = hz; ctx.beginPath(); ctx.moveTo(cerebro.x - 8, cerebro.y + cerebro.ry * 0.9); ctx.lineTo(cerebro.x + 8, cerebro.y + cerebro.ry * 0.9);
    ctx.lineTo(cerebro.x + 60, H); ctx.lineTo(cerebro.x - 60, H); ctx.fill();
    pulso *= 0.93;
  }
  let ultimo = 0;
  function bucle(ts) {
    if (!quieto && ts - ultimo > (W < 640 ? 140 : 90)) { lanzar(); ultimo = ts; }
    dibujar(ts);
    requestAnimationFrame(bucle);
  }
  montar(); addEventListener("resize", montar);
  if (quieto) { for (let i = 0; i < 30; i++) { lanzar(); particulas[i].t = Math.random(); } dibujar(0); } else requestAnimationFrame(bucle);

  // ---------------------------------------------------------------- la pantalla: generando futuros
  const fut = $("futuros"), fx = fut.getContext("2d");
  function montarFut() { const d = Math.min(2, devicePixelRatio || 1); fut.width = fut.clientWidth * d; fut.height = fut.clientHeight * d; fx.setTransform(d, 0, 0, d, 0, 0); }
  montarFut();
  const fw = () => fut.clientWidth, fh = () => fut.clientHeight;
  const COLORES = ["#3CFFB4", "#FF5470", "#FFC94C", "#4CC9FF", "#B58CFF"];
  const escs = (S && S.escenarios) || (E && E.escenarios || []).map(e => ({ ...e, futuros: Math.round(e.probabilidad * 1000) }));
  const ref = S && S.carteras && S.carteras.length ? S.carteras[0] : null;
  const medias = escs.map(e => { const p = ref && ref.por_escenario.find(x => x.id === e.id); return p && p.media_pct != null ? p.media_pct : 0; });
  function camino(k) {   // un futuro de ejemplo, con la deriva media de su escenario
    const pts = [0]; const H2 = 21;
    for (let d = 1; d <= H2; d++) pts.push(pts[d - 1] + medias[k] / H2 + rnd(-1, 1) * 1.1);
    return pts;
  }
  const Y = v => fh() / 2 - v * (fh() / 2 - 6) / 12;
  function trazar(pts, color, alfa) {
    fx.beginPath(); pts.forEach((v, d) => { const x = 4 + d / 21 * (fw() - 8); d ? fx.lineTo(x, Y(v)) : fx.moveTo(x, Y(v)); });
    fx.strokeStyle = color; fx.globalAlpha = alfa; fx.lineWidth = 1; fx.stroke(); fx.globalAlpha = 1;
  }
  fx.strokeStyle = "#1C2036"; fx.beginPath(); fx.moveTo(0, Y(0)); fx.lineTo(fw(), Y(0)); fx.stroke();
  const total = (S && S.futuros) || 1000, pesos = escs.map(e => e.futuros || 1);
  const sumP = pesos.reduce((a, b) => a + b, 0);
  let hechos = 0;
  $("pant-1").textContent = `GENERANDO ${total.toLocaleString("es-ES")} FUTUROS…`;
  await new Promise(ok => {
    const paso = () => {
      const lote = quieto ? total : 14;
      for (let i = 0; i < lote && hechos < total; i++, hechos++) {
        let r = Math.random() * sumP, k = 0; while (r > pesos[k] && k < pesos.length - 1) { r -= pesos[k]; k++; }
        if (hechos % 6 === 0) trazar(camino(k), COLORES[k % COLORES.length], 0.35);
        if (hechos % 40 === 0 && escs[k]) $("pant-2").textContent = `Escenario: ${escs[k].nombre} · ${Math.round((escs[k].probabilidad || 0) * 100)} %`;
      }
      $("pant-barra").style.width = (hechos / total * 100) + "%";
      $("pant-1").textContent = `GENERANDO FUTUROS… ${hechos.toLocaleString("es-ES")} / ${total.toLocaleString("es-ES")}`;
      if (hechos < total) requestAnimationFrame(paso); else ok();
    };
    requestAnimationFrame(paso);
  });
  $("pant-1").textContent = S ? `${total.toLocaleString("es-ES")} FUTUROS SIMULADOS` : "ESPERANDO LA PRIMERA SIMULACIÓN";
  $("pant-2").textContent = S
    ? `Precios reales de ${S.valores} valores · ${S.dias_historial} días de historial · ${S.generado}${S.prueba ? " · PRUEBA" : ""}`
    : "El robot la calcula tras guardar los escenarios. Vuelve en unos minutos.";

  // ---------------------------------------------------------------- resultados
  if (E) {
    $("esc-fecha").textContent = `Escenarios del ${new Date(E.fecha + "T12:00:00Z").toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric" })} · horizonte: un mes`;
    $("contexto").textContent = E.contexto || "";
    $("escenarios").innerHTML = E.escenarios.map((e, k) => {
      const f = S && S.escenarios.find(x => x.id === e.id);
      const ef = Object.entries(e.efectos || {}).map(([k2, v]) => `<span class="chip ${v > 0 ? "sube" : v < 0 ? "baja" : ""}">${esc(k2)} ${pct(v, 1)}</span>`).join("");
      return `<article class="esc" style="border-top:3px solid ${COLORES[k % COLORES.length]}">
        <div class="pct">${Math.round(e.probabilidad * 100)} %</div>
        <div class="prob"><i style="width:${e.probabilidad * 100}%;background:${COLORES[k % COLORES.length]}"></i></div>
        <h3>${esc(e.nombre)}</h3><p>${esc(e.resumen)}</p>
        <div class="chips">${ef}</div>
        ${f ? `<p class="fuentes">${f.futuros} de ${S.futuros} futuros simulados</p>` : ""}
        <p class="fuentes">${(e.fuentes || []).map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.titulo)}</a>`).join("<br>")}</p>
      </article>`;
    }).join("");
  } else $("contexto").textContent = "Aún no hay escenarios: los escribe la IA de la noche.";

  function mini(c) {
    const a = c.abanico, n = a[50].length, all = [...a[5], ...a[95]], lo = Math.min(...all, -1), hi = Math.max(...all, 1);
    const X = i => 2 + i / (n - 1) * 116, Yv = v => 32 - (v - lo) / (hi - lo) * 30;
    const banda = a[95].map((v, i) => `${X(i)},${Yv(v)}`).join(" ") + " " + a[5].map((v, i) => `${X(n - 1 - i)},${Yv(a[5][n - 1 - i])}`).join(" ");
    return `<svg class="mini" viewBox="0 0 120 34"><polygon points="${banda}" fill="rgba(76,201,255,.18)"/>
      <line x1="2" x2="118" y1="${Yv(0)}" y2="${Yv(0)}" stroke="#2A2F4A"/>
      <polyline points="${a[50].map((v, i) => `${X(i)},${Yv(v)}`).join(" ")}" fill="none" stroke="${a[50][n - 1] >= 0 ? "#3CFFB4" : "#FF5470"}" stroke-width="1.6"/></svg>`;
  }
  if (S) {
    const tipo = { warren: "Little Warren", angry: "Angry Buffett", personal: "Agente de la comunidad" };
    $("carteras").innerHTML = S.carteras.map(c => `<tr>
      <td><b>${esc(c.nombre)}</b><span class="tipo">${tipo[c.tipo] || ""} · ${num(c.efectivo_pct, 0)} % en efectivo</span></td>
      <td class="${c.esperado_pct >= 0 ? "sube" : "baja"}"><b>${pct(c.esperado_pct, 2)}</b></td>
      <td class="baja">${pct(c.p5_pct)}</td><td class="sube ocultar-movil">${pct(c.p95_pct)}</td>
      <td>${num(c.prob_ganar * 100, 0)} %</td><td>${num(c.prob_batir_sp * 100, 0)} %</td>
      <td class="ocultar-movil">${mini(c)}</td></tr>`).join("");
    $("sp-linea").textContent = `El S&P 500 en los mismos futuros: ${pct(S.sp500.esperado_pct, 2)} de media, entre ${pct(S.sp500.p5_pct)} (peor 5 %) y ${pct(S.sp500.p95_pct)} (mejor 5 %).`;
    const fila = ([t, v]) => `<li><span>${esc(t)}</span><span style="color:${v >= 0 ? "var(--neon)" : "var(--rojo)"}">${pct(v, 2)}</span></li>`;
    $("mejor").innerHTML = S.valores_mejor.map(fila).join("");
    $("peor").innerHTML = S.valores_peor.map(fila).join("");
  } else {
    $("carteras").innerHTML = `<tr><td colspan="7" style="text-align:left;color:var(--tinta-3)">La primera simulación está en marcha.</td></tr>`;
  }
})();

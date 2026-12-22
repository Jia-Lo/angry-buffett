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
  if (rol !== "total") { $("puerta").innerHTML = 'ESTA PUERTA ESTÁ CERRADA<br><br><a href="mi-agente.html">volver</a>'; return; }
  $("puerta").remove(); $("todo").hidden = false;

  const [E, S, N] = await Promise.all([json("data/cerebro/escenarios.json"), json("data/cerebro/simulacion.json"), json("data/noticias.json")]);
  const quieto = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------------------------------------------------------------- cerebro 3D (nube de neuronas)
  let pulsoGlobal = 0;
  try { if (window.THREE) escena3D(); } catch (e) { console.warn("Sin 3D:", e); }

  function escena3D() {
    const T = window.THREE, lienzo = $("gl");
    const render = new T.WebGLRenderer({ canvas: lienzo, antialias: true, powerPreference: "high-performance" });
    render.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    const escena = new T.Scene();
    const cam = new T.PerspectiveCamera(38, 1, 0.1, 100);
    const movil = innerWidth < 640;
    cam.position.set(0, 0.15, movil ? 8.2 : 5.2);
    const grupo = new T.Group(); escena.add(grupo);

    // Forma del cerebro: dos hemisferios + cerebelo + tronco, con pliegues (circunvoluciones)
    const pliegue = (x, y, z) => Math.sin(9 * x + 3 * Math.sin(6 * z)) * Math.sin(8 * y + 2.5 * Math.sin(7 * x)) * Math.sin(7 * z + 2 * Math.sin(5 * y));
    const P = [], C = [], F = [];
    const N_PUNTOS = movil ? 26000 : 52000;
    const azul = new T.Color("#7FD8FF"), blanco = new T.Color("#F2FBFF"), verde = new T.Color("#5CFFC0");
    function punto(cx, cy, cz, rx, ry, rz, prof, plie, lado) {
      let u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u);
      let x = s * Math.cos(th), y = u, z = s * Math.sin(th);
      if (lado && x * lado < -0.25) x = -x;                            // aplana la cara interna del hemisferio
      const f = pliegue(x * rx + cx, y * ry + cy, z * rz + cz);
      const r = (1 - prof * Math.random() ** 3) * (1 + plie * f);
      x = cx + x * rx * r; y = cy + y * ry * r; z = cz + z * rz * r;
      if (y < -0.62 && cz === 0) y = -0.62 + (y + 0.62) * 0.4;          // base más plana
      P.push(x, y, z);
      const c = (f > 0.25 ? blanco : azul).clone().lerp(verde, Math.random() * 0.25);
      const b = 0.35 + 0.65 * Math.max(0, f + 0.4);
      C.push(c.r * b, c.g * b, c.b * b); F.push(Math.random() * 6.28);
    }
    for (let i = 0; i < N_PUNTOS; i++) {
      const k = Math.random();
      if (k < 0.44) punto(-0.5, 0.1, 0, 0.56, 0.62, 0.98, 0.25, 0.07, -1);
      else if (k < 0.88) punto(0.5, 0.1, 0, 0.56, 0.62, 0.98, 0.25, 0.07, 1);
      else if (k < 0.97) punto(0, -0.48, -0.7, 0.62, 0.26, 0.34, 0.2, 0.12, 0);
      else { const a = Math.random() * 6.28, h = Math.random(); P.push(Math.cos(a) * 0.13, -0.5 - h * 0.75, -0.35 + Math.sin(a) * 0.13 + h * 0.1); C.push(0.3, 0.55, 0.7); F.push(Math.random() * 6.28); }
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(P, 3));
    geo.setAttribute("color", new T.Float32BufferAttribute(C, 3));
    geo.setAttribute("fase", new T.Float32BufferAttribute(F, 1));
    const matPuntos = new T.ShaderMaterial({
      uniforms: { t: { value: 0 }, pulso: { value: 0 }, escala: { value: render.getPixelRatio() * (movil ? 1.6 : 1.9) } },
      vertexShader: `attribute float fase; attribute vec3 color; varying vec3 vC; varying float vA; uniform float t, pulso, escala;
        void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mv;
          float tw = 0.55 + 0.45*sin(t*1.7 + fase*3.0); vC = color; vA = tw*(0.75+pulso*0.6);
          gl_PointSize = escala * (1.0 + 0.9*tw) * (3.2 / -mv.z); }`,
      fragmentShader: `varying vec3 vC; varying float vA;
        void main(){ vec2 d = gl_PointCoord - 0.5; float r = dot(d,d); if (r > 0.25) discard; gl_FragColor = vec4(vC, vA * smoothstep(0.25, 0.0, r)); }`,
      transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    });
    grupo.add(new T.Points(geo, matPuntos));

    // Sinapsis: chispazos entre neuronas cercanas
    const S2 = [], SF = [], n = P.length / 3;
    for (let i = 0; i < (movil ? 1400 : 2600); i++) {
      const a = Math.floor(Math.random() * n) * 3; let mejor = -1, dm = 1e9;
      for (let k = 0; k < 24; k++) { const b = Math.floor(Math.random() * n) * 3;
        const d = (P[a] - P[b]) ** 2 + (P[a + 1] - P[b + 1]) ** 2 + (P[a + 2] - P[b + 2]) ** 2; if (d > 0.002 && d < dm) { dm = d; mejor = b; } }
      if (mejor < 0 || dm > 0.05) continue;
      S2.push(P[a], P[a + 1], P[a + 2], P[mejor], P[mejor + 1], P[mejor + 2]); const f = Math.random() * 6.28; SF.push(f, f);
    }
    const gs = new T.BufferGeometry();
    gs.setAttribute("position", new T.Float32BufferAttribute(S2, 3)); gs.setAttribute("fase", new T.Float32BufferAttribute(SF, 1));
    const matSin = new T.ShaderMaterial({
      uniforms: { t: { value: 0 } },
      vertexShader: `attribute float fase; varying float vA; uniform float t; void main(){ vA = pow(max(0.0, sin(t*2.3 + fase*7.0)), 28.0); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `varying float vA; void main(){ gl_FragColor = vec4(0.65, 1.0, 0.9, vA); }`,
      transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    });
    grupo.add(new T.LineSegments(gs, matSin));

    // Fibras de datos: llegan desde muy lejos (las fuentes) hasta la corteza
    const fibras = [], N_FIB = movil ? 46 : 80;
    const matFib = new T.LineBasicMaterial({ color: 0x2a6fa0, transparent: true, opacity: 0.22, blending: T.AdditiveBlending, depthWrite: false });
    for (let i = 0; i < N_FIB; i++) {
      const fin = Math.floor(Math.random() * (n * 0.88)) * 3;
      const e = new T.Vector3(P[fin], P[fin + 1], P[fin + 2]);
      const dir = e.clone().normalize();
      const ini = new T.Vector3((Math.random() - 0.5) * 18, (Math.random() - 0.2) * 10, -6 - Math.random() * 8);
      const m1 = e.clone().add(dir.clone().multiplyScalar(1.6)).add(new T.Vector3(0, 0.8, 0));
      const curva = new T.CatmullRomCurve3([ini, ini.clone().lerp(m1, 0.5).add(new T.Vector3(0, 1.5, 0)), m1, e]);
      const pts = curva.getPoints(90);
      grupo.add(new T.Line(new T.BufferGeometry().setFromPoints(pts), matFib));
      fibras.push(pts);
    }
    // Pulsos de información que viajan por las fibras
    const N_PUL = movil ? 70 : 140, PP = new Float32Array(N_PUL * 3), pulsos = [];
    for (let i = 0; i < N_PUL; i++) pulsos.push({ f: Math.floor(Math.random() * N_FIB), t: Math.random(), v: 0.0025 + Math.random() * 0.005 });
    const gp = new T.BufferGeometry(); gp.setAttribute("position", new T.BufferAttribute(PP, 3));
    const matPul = new T.PointsMaterial({ color: 0xbff6ff, size: movil ? 0.07 : 0.055, transparent: true, opacity: 0.95, blending: T.AdditiveBlending, depthWrite: false });
    grupo.add(new T.Points(gp, matPul));

    // Polvo de fondo
    const pol = []; for (let i = 0; i < 1500; i++) pol.push((Math.random() - 0.5) * 40, (Math.random() - 0.5) * 24, -8 - Math.random() * 20);
    const gpol = new T.BufferGeometry(); gpol.setAttribute("position", new T.Float32BufferAttribute(pol, 3));
    escena.add(new T.Points(gpol, new T.PointsMaterial({ color: 0x3a4a66, size: 0.04, transparent: true, opacity: 0.6 })));

    // Resplandor cinematográfico
    const comp = new T.EffectComposer(render);
    comp.addPass(new T.RenderPass(escena, cam));
    const bloom = new T.UnrealBloomPass(new T.Vector2(innerWidth, innerHeight), movil ? 0.9 : 1.15, 0.55, 0.05);
    comp.addPass(bloom);

    function tam() {
      const w = lienzo.clientWidth, h = lienzo.clientHeight;
      render.setSize(w, h, false); comp.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix();
    }
    tam(); addEventListener("resize", tam);
    grupo.rotation.x = 0.12;
    const t0 = performance.now();
    function bucle() {
      const t = (performance.now() - t0) / 1000;
      matPuntos.uniforms.t.value = t; matSin.uniforms.t.value = t;
      matPuntos.uniforms.pulso.value = pulsoGlobal; pulsoGlobal *= 0.95;
      grupo.rotation.y = Math.sin(t * 0.12) * 0.7 + t * 0.05;
      for (let i = 0; i < N_PUL; i++) {
        const p = pulsos[i]; p.t += p.v;
        if (p.t >= 1) { p.t = 0; p.f = Math.floor(Math.random() * N_FIB); pulsoGlobal = Math.min(0.6, pulsoGlobal + 0.03); }
        const pts = fibras[p.f], q = pts[Math.min(pts.length - 1, Math.floor(p.t * (pts.length - 1)))];
        PP[i * 3] = q.x; PP[i * 3 + 1] = q.y; PP[i * 3 + 2] = q.z;
      }
      gp.attributes.position.needsUpdate = true;
      comp.render();
      if (!quieto) requestAnimationFrame(bucle);
    }
    bucle();
  }

  // ---------------------------------------------------------------- contador
  const total = (S && S.futuros) || 1000;
  const frases = [
    N && N.items ? `leyendo ${N.items.length} noticias` : "leyendo noticias",
    E ? `cruzando ${E.escenarios.length} escenarios` : "cruzando escenarios",
    S ? `${num(S.valores, 0)} valores · ${S.dias_historial} días de precios reales` : "descargando precios reales",
    "midiendo el peor 5 % de cada cartera",
    "buscando la mejor cartera para cada agente",
  ];
  await new Promise(ok => {
    const dur = quieto ? 1 : 5200, ini = performance.now();
    const paso = () => {
      const f = Math.min(1, (performance.now() - ini) / dur), e = 1 - Math.pow(1 - f, 3);
      $("cuenta").textContent = Math.round(e * total).toLocaleString("es-ES");
      $("estado").textContent = frases[Math.min(frases.length - 1, Math.floor(f * frases.length))];
      pulsoGlobal = Math.max(pulsoGlobal, 0.25 * (1 - f));
      if (f < 1) requestAnimationFrame(paso); else ok();
    };
    requestAnimationFrame(paso);
  });
  $("estado").textContent = S ? `actualizado ${S.generado}` : "la primera simulación está en marcha";

  // ---------------------------------------------------------------- información mínima
  function linea(vals, w = 90, h = 30) {
    if (!vals || vals.length < 2) return "";
    const lo = Math.min(...vals, 0), hi = Math.max(...vals, 0), sp = hi - lo || 1;
    const X = i => 2 + i / (vals.length - 1) * (w - 4), Y = v => h - 3 - (v - lo) / sp * (h - 6);
    const col = vals[vals.length - 1] >= 0 ? "var(--sube)" : "var(--baja)";
    return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><line x1="0" x2="${w}" y1="${Y(0)}" y2="${Y(0)}" stroke="rgba(255,255,255,.08)"/>
      <polyline points="${vals.map((v, i) => `${X(i)},${Y(v)}`).join(" ")}" fill="none" stroke="${col}" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
  }
  function serie(semilla, deriva) {   // camino ilustrativo con la tendencia del escenario
    let s = semilla, v = 0; const out = [0];
    for (let i = 1; i <= 21; i++) { s = (s * 9301 + 49297) % 233280; v += deriva / 21 + (s / 233280 - 0.5) * Math.abs(deriva || 2) * 0.35; out.push(v); }
    return out;
  }
  const flecha = v => v > 0 ? "▲" : v < 0 ? "▼" : "•";
  if (E) {
    $("escenarios").innerHTML = E.escenarios.map((e, k) => {
      const m = (e.efectos && e.efectos.mercado) || 0;
      return `<div class="fila"><div class="n">${esc(e.nombre)}<small>S&amp;P ${pct(m, 0)} en el mes</small></div>
        <div class="v">${Math.round(e.probabilidad * 100)} %</div>${linea(serie(k * 977 + 13, m))}</div>`;
    }).join("");
  }
  if (S) {
    const tipo = { warren: "Little Warren", angry: "Angry Buffett", personal: "agente de la comunidad" };
    $("carteras").innerHTML = S.carteras.map(c => {
      const p = c.propuesta, v = p ? p.esperado_pct : c.esperado_pct;
      const curva = p && p.abanico ? p.abanico["50"] : c.abanico["50"];
      const det = p ? (p.pesos.length ? p.pesos.map(([t, w]) => `<span class="chip">${esc(t)} ${num(w, 0)} %</span>`).join("") : `<span class="chip">todo en efectivo</span>`)
        + `<span class="chip">efectivo ${num(p.efectivo_pct, 0)} %</span><span class="chip">peor 5 % ${pct(p.p5_pct)}</span><span class="chip">bate al S&amp;P ${num(p.prob_batir_sp * 100, 0)} %</span>` : "";
      return `<details class="cartera"><summary class="fila">
          <div class="n">${esc(c.nombre)}<small>${tipo[c.tipo] || ""} · ahora ${pct(c.esperado_pct)}</small></div>
          <div class="v ${v >= 0 ? "sube" : "baja"}">${pct(v)} <span>${flecha(v)}</span><small>bate al S&amp;P ${num(((p || c).prob_batir_sp) * 100, 0)} %</small></div>
          ${linea(curva)}</summary><div class="detalle">${det}</div></details>`;
    }).join("");
    $("sp").innerHTML = `<div class="n">S&amp;P 500<small>el árbitro, en los mismos futuros</small></div>
      <div class="v ${S.sp500.esperado_pct >= 0 ? "sube" : "baja"}">${pct(S.sp500.esperado_pct)} <span>${flecha(S.sp500.esperado_pct)}</span></div>${linea(S.sp500.abanico["50"])}`;
  } else $("carteras").innerHTML = `<div class="fila"><div class="n">La primera simulación está en marcha.</div></div>`;
})();

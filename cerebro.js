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

  // ---------------------------------------------------------------- cerebro 3D anatómico
  let pulsoGlobal = 0;

  // Ruido simplex 3D (Stefan Gustavson, dominio público), para los surcos de la corteza
  const ruido = (() => {
    const g = [[1,1,0],[-1,1,0],[1,-1,0],[-1,-1,0],[1,0,1],[-1,0,1],[1,0,-1],[-1,0,-1],[0,1,1],[0,-1,1],[0,1,-1],[0,-1,-1]];
    const p = []; let sem = 1337; for (let i = 0; i < 256; i++) { sem = (sem * 16807) % 2147483647; p[i] = sem & 255; }
    const perm = new Uint8Array(512); for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
    const F3 = 1 / 3, G3 = 1 / 6;
    return (x, y, z) => {
      const s = (x + y + z) * F3, i = Math.floor(x + s), j = Math.floor(y + s), k = Math.floor(z + s), t = (i + j + k) * G3;
      const x0 = x - i + t, y0 = y - j + t, z0 = z - k + t;
      let i1, j1, k1, i2, j2, k2;
      if (x0 >= y0) { if (y0 >= z0) { i1=1;j1=0;k1=0;i2=1;j2=1;k2=0; } else if (x0 >= z0) { i1=1;j1=0;k1=0;i2=1;j2=0;k2=1; } else { i1=0;j1=0;k1=1;i2=1;j2=0;k2=1; } }
      else { if (y0 < z0) { i1=0;j1=0;k1=1;i2=0;j2=1;k2=1; } else if (x0 < z0) { i1=0;j1=1;k1=0;i2=0;j2=1;k2=1; } else { i1=0;j1=1;k1=0;i2=1;j2=1;k2=0; } }
      const c = [[x0, y0, z0, 0, 0, 0], [x0 - i1 + G3, y0 - j1 + G3, z0 - k1 + G3, i1, j1, k1], [x0 - i2 + 2 * G3, y0 - j2 + 2 * G3, z0 - k2 + 2 * G3, i2, j2, k2], [x0 - 1 + 3 * G3, y0 - 1 + 3 * G3, z0 - 1 + 3 * G3, 1, 1, 1]];
      let n = 0;
      for (const [a, b, d, di, dj, dk] of c) {
        let tt = 0.6 - a * a - b * b - d * d; if (tt < 0) continue;
        const gi = g[perm[(i + di & 255) + perm[(j + dj & 255) + perm[k + dk & 255]]] % 12];
        tt *= tt; n += tt * tt * (gi[0] * a + gi[1] * b + gi[2] * d);
      }
      return 32 * n;
    };
  })();
  const suave = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

  function escena3D() {
    const T = window.THREE, lienzo = $("gl");
    const render = new T.WebGLRenderer({ canvas: lienzo, antialias: true, alpha: true, powerPreference: "high-performance" });
    render.setPixelRatio(Math.min(2, devicePixelRatio || 1));
        const escena = new T.Scene();
    const movil = innerWidth < 640;
    const cam = new T.PerspectiveCamera(32, 1, 0.1, 100);
    cam.position.set(0, 0.25, movil ? 6.6 : 5.0);
    cam.lookAt(0, movil ? -0.55 : -0.45, 0);
    const grupo = new T.Group(); escena.add(grupo);

    // Luz de estudio: suave desde arriba y un contraluz para dar volumen
    escena.add(new T.HemisphereLight(0xffffff, 0x8a847c, 0.55));
    const clave = new T.DirectionalLight(0xffffff, 0.85); clave.position.set(-2.5, 3.2, 2.6); escena.add(clave);
    const relleno = new T.DirectionalLight(0xdfe9ff, 0.35); relleno.position.set(3, 0.5, 2); escena.add(relleno);
    const contra = new T.DirectionalLight(0xffffff, 0.55); contra.position.set(0, 1.5, -3.5); escena.add(contra);

    const base = new T.Color("#B9B1A8"), surco = new T.Color("#4E4842"), cresta = new T.Color("#DAD3CA");
    const SEG = movil ? [220, 160] : [320, 230];
    const superficie = [];   // puntos de la corteza para neuronas y fibras

    // Hemisferio: elipsoide con lóbulos frontal, temporal y occipital, cara interna plana y surcos profundos
    function hemisferio(lado) {
      const geo = new T.SphereGeometry(1, SEG[0], SEG[1]);
      const pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
      const v = new T.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        let x = v.x, y = v.y, z = v.z;
        let X = x * 0.66, Y = y * 0.62, Z = z * 1.0;
        Y *= 1 + 0.12 * suave(-0.2, 0.9, z) * suave(0, 1, y);              // frente alto y redondeado
        X *= 1 - 0.22 * suave(-0.35, -1, z);                              // occipital más estrecho
        const temporal = suave(0.05, -0.55, y) * suave(-0.75, -0.1, z) * suave(0.8, 0.05, z);
        X *= 1 + 0.2 * temporal; Y -= 0.12 * temporal;                    // lóbulo temporal colgando a los lados
        if (Y < -0.42) Y = -0.42 + (Y + 0.42) * 0.38;                     // base aplanada
        X *= 1 - 0.86 * suave(0.02, -0.18, x * lado);                    // cara interna casi plana (cisura), sin arista
        // Surcos: valles estrechos del ruido (circunvoluciones), más largos de delante a atrás
        const px = X * 3.3, py = Y * 3.9, pz = Z * 2.6;
        const r1 = Math.abs(ruido(px, py, pz)), r2 = Math.abs(ruido(px * 2.1 + 9, py * 2.1, pz * 2.1));
        const valle = 1 - suave(0.0, 0.17, r1), valle2 = 1 - suave(0.0, 0.12, r2);
        const lateral = 0.35 + 0.65 * suave(-0.2, 0.1, x * lado);
        const d = -(0.05 * valle * valle + 0.014 * valle2) * lateral + 0.018 * ruido(px * 0.7, py * 0.7, pz * 0.7);
        const n = new T.Vector3(X, Y, Z).normalize();
        X += n.x * d; Y += n.y * d; Z += n.z * d;
        pos.setXYZ(i, X + lado * 0.035, Y + 0.08, Z);
        const c = base.clone().lerp(surco, Math.min(1, valle * valle * 0.9 + valle2 * 0.25)).lerp(cresta, Math.max(0, 0.35 - valle) * 0.6);
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
        if (x * lado > 0.1 && valle < 0.2 && Math.random() < 0.05) superficie.push(new T.Vector3(X + lado * 0.035, Y + 0.08, Z));
      }
      geo.setAttribute("color", new T.BufferAttribute(col, 3));
      geo.computeVertexNormals();
      return new T.Mesh(geo, new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.04 }));
    }
    grupo.add(hemisferio(-1), hemisferio(1));

    // Cerebelo: hojas finas horizontales (folias)
    {
      const geo = new T.SphereGeometry(1, movil ? 120 : 180, movil ? 90 : 130);
      const pos = geo.attributes.position, col = new Float32Array(pos.count * 3), v = new T.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        let X = v.x * 0.56, Y = v.y * 0.24, Z = v.z * 0.33;
        const f = Math.abs(Math.sin(v.y * 26 + ruido(v.x * 2, v.y, v.z * 2) * 1.5));
        const valle = 1 - suave(0, 0.35, f);
        const n = new T.Vector3(X, Y, Z).normalize(), d = -0.018 * valle;
        pos.setXYZ(i, X + n.x * d, Y + n.y * d - 0.4, Z + n.z * d - 0.66);
        const c = base.clone().lerp(surco, valle * 0.8);
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      }
      geo.setAttribute("color", new T.BufferAttribute(col, 3)); geo.computeVertexNormals();
      grupo.add(new T.Mesh(geo, new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.65 })));
    }
    // Tronco del encéfalo
    {
      const geo = new T.CylinderGeometry(0.1, 0.07, 0.5, 40, 8);
      const m = new T.Mesh(geo, new T.MeshStandardMaterial({ color: 0xcfc8bf, roughness: 0.7 }));
      m.position.set(0, -0.6, -0.38); m.rotation.x = 0.45; grupo.add(m);
    }

    // Capa digital: neuronas que se encienden sobre la corteza
    const NP = superficie.length, posN = new Float32Array(NP * 3), faseN = new Float32Array(NP);
    superficie.forEach((p, i) => { const n = p.clone().normalize().multiplyScalar(0.012); posN.set([p.x + n.x, p.y + n.y, p.z + n.z], i * 3); faseN[i] = Math.random() * 6.28; });
    const gN = new T.BufferGeometry(); gN.setAttribute("position", new T.BufferAttribute(posN, 3)); gN.setAttribute("fase", new T.BufferAttribute(faseN, 1));
    const matN = new T.ShaderMaterial({
      uniforms: { t: { value: 0 }, pulso: { value: 0 }, escala: { value: render.getPixelRatio() * (movil ? 5.5 : 7) } },
      vertexShader: `attribute float fase; varying float vA; uniform float t, pulso, escala;
        void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*mv;
          vA = pow(max(0.0, sin(t*1.3 + fase*5.0)), 16.0) + pulso*0.25; gl_PointSize = escala*(0.6+vA)*(3.0/-mv.z); }`,
      fragmentShader: `varying float vA; void main(){ vec2 d = gl_PointCoord-0.5; float r = dot(d,d); if (r>0.25) discard;
        gl_FragColor = vec4(0.05, 0.62, 0.52, min(1.0, vA)*smoothstep(0.25, 0.0, r)); }`,
      transparent: true, depthWrite: false,
    });
    grupo.add(new T.Points(gN, matN));

    // Fibras de datos que llegan desde lejos hasta la corteza, con pulsos de información
    const fibras = [], N_FIB = movil ? 34 : 60;
    const matF = new T.LineBasicMaterial({ color: 0x9aa3b5, transparent: true, opacity: 0.35 });
    for (let i = 0; i < N_FIB && superficie.length; i++) {
      const e = superficie[Math.floor(Math.random() * superficie.length)];
      const dir = e.clone().normalize();
      const ini = new T.Vector3((Math.random() - 0.5) * 14, 2 + Math.random() * 6, -5 - Math.random() * 7);
      const m1 = e.clone().add(dir.clone().multiplyScalar(0.9));
      const pts = new T.CatmullRomCurve3([ini, ini.clone().lerp(m1, 0.55).add(new T.Vector3(0, 1.2, 0)), m1, e]).getPoints(80);
      grupo.add(new T.Line(new T.BufferGeometry().setFromPoints(pts), matF));
      fibras.push(pts);
    }
    const N_PUL = movil ? 40 : 80, PP = new Float32Array(N_PUL * 3), pulsos = [];
    for (let i = 0; i < N_PUL; i++) pulsos.push({ f: Math.floor(Math.random() * N_FIB), t: Math.random(), v: 0.003 + Math.random() * 0.005 });
    const gp = new T.BufferGeometry(); gp.setAttribute("position", new T.BufferAttribute(PP, 3));
    grupo.add(new T.Points(gp, new T.PointsMaterial({ color: 0x0e9b84, size: movil ? 0.06 : 0.045, transparent: true, opacity: 0.9 })));

    function tam() { const w = lienzo.clientWidth, h = lienzo.clientHeight; render.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }
    tam(); addEventListener("resize", tam);
    grupo.rotation.x = 0.08;
    const t0 = performance.now();
    function bucle() {
      const t = (performance.now() - t0) / 1000;
      matN.uniforms.t.value = t; matN.uniforms.pulso.value = pulsoGlobal; pulsoGlobal *= 0.95;
      grupo.rotation.y = -1.15 + Math.sin(t * 0.16) * 0.55;   // casi de perfil, la vista más reconocible
      if (fibras.length) for (let i = 0; i < N_PUL; i++) {
        const p = pulsos[i]; p.t += p.v;
        if (p.t >= 1) { p.t = 0; p.f = Math.floor(Math.random() * fibras.length); pulsoGlobal = Math.min(0.8, pulsoGlobal + 0.05); }
        const pts = fibras[p.f], q = pts[Math.min(pts.length - 1, Math.floor(p.t * (pts.length - 1)))];
        PP[i * 3] = q.x; PP[i * 3 + 1] = q.y; PP[i * 3 + 2] = q.z;
      }
      gp.attributes.position.needsUpdate = true;
      render.render(escena, cam);
      if (!quieto) requestAnimationFrame(bucle);
    }
    bucle();
  }

  try { if (window.THREE) escena3D(); } catch (e) { console.warn("Sin 3D:", e); }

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
    const chips = p => p ? (p.pesos.length ? p.pesos.map(([t, w]) => `<span class="chip">${esc(t)} ${num(w, 0)} %</span>`).join("") : `<span class="chip">todo en efectivo</span>`)
      + `<span class="chip">efectivo ${num(p.efectivo_pct, 0)} %</span><span class="chip">esperado ${pct(p.esperado_pct)}</span><span class="chip">peor 5 % ${pct(p.p5_pct)}</span><span class="chip">mejor 5 % ${pct(p.p95_pct)}</span>` : "";
    const fila = (c, destacada) => {
      const p = c.propuesta, agresivo = p && p.modo === "agresivo";
      const v = p ? (agresivo ? p.prob_meta * 100 : p.prob_batir_sp * 100) : c.prob_batir_sp * 100;
      const esp = p ? p.esperado_pct : c.esperado_pct;
      const curva = p && p.abanico ? (agresivo ? p.abanico["95"] : p.abanico["50"]) : c.abanico["50"];
      return `<details class="cartera${destacada ? " destacada" : ""}"><summary class="fila">
          <div class="n">${esc(c.nombre)}<small>${tipo[c.tipo] || ""} · ahora ${pct(c.esperado_pct)} → ${pct(esp)} <span class="${esp >= 0 ? "sube" : "baja"}">${flecha(esp)}</span></small></div>
          <div class="v">${num(v, 0)} %<small>${agresivo ? `prob. de +${p.meta_pct} % al mes` : "prob. de batir al S&amp;P"}</small></div>
          ${linea(curva)}</summary><div class="detalle">${chips(p)}</div></details>`;
    };
    const ag = S.carteras.filter(c => c.propuesta && c.propuesta.modo === "agresivo");
    $("agresivo").innerHTML = ag.map(c => fila(c, true)).join("") || `<div class="fila"><div class="n">Sin datos todavía</div></div>`;
    $("carteras").innerHTML = S.carteras.filter(c => !ag.includes(c))
      .sort((a, b) => ((b.propuesta || b).prob_batir_sp) - ((a.propuesta || a).prob_batir_sp)).map(c => fila(c, false)).join("");
    $("sp").innerHTML = `<div class="n">S&amp;P 500<small>el árbitro, en los mismos futuros</small></div>
      <div class="v ${S.sp500.esperado_pct >= 0 ? "sube" : "baja"}">${pct(S.sp500.esperado_pct)} <span>${flecha(S.sp500.esperado_pct)}</span><small>esperado en el mes</small></div>${linea(S.sp500.abanico["50"])}`;
  } else $("carteras").innerHTML = `<div class="fila"><div class="n">La primera simulación está en marcha.</div></div>`;
})();

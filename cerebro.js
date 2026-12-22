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

  // Forma anatómica (pura): devuelve [X, Y, Z, surco 0..1] para un punto de la esfera unidad
  function formaHemisferio(x, y, z, lado) {
    let X = x * 0.66, Y = y * 0.62, Z = z * 1.0;
    Y *= 1 + 0.12 * suave(-0.2, 0.9, z) * suave(0, 1, y);              // frente alto y redondeado
    X *= 1 - 0.22 * suave(-0.35, -1, z);                              // occipital más estrecho
    const temporal = suave(0.05, -0.55, y) * suave(-0.75, -0.1, z) * suave(0.8, 0.05, z);
    X *= 1 + 0.2 * temporal; Y -= 0.12 * temporal;                    // lóbulo temporal
    if (Y < -0.42) Y = -0.42 + (Y + 0.42) * 0.38;                     // base aplanada
    X *= 1 - 0.86 * suave(0.02, -0.18, x * lado);                    // cara interna (cisura)
    const px = X * 3.3, py = Y * 3.9, pz = Z * 2.6;
    const r1 = Math.abs(ruido(px, py, pz)), r2 = Math.abs(ruido(px * 2.1 + 9, py * 2.1, pz * 2.1));
    const valle = 1 - suave(0.0, 0.17, r1), valle2 = 1 - suave(0.0, 0.12, r2);
    const lateral = 0.35 + 0.65 * suave(-0.2, 0.1, x * lado);
    const d = -(0.05 * valle * valle + 0.014 * valle2) * lateral + 0.018 * ruido(px * 0.7, py * 0.7, pz * 0.7);
    const l = Math.hypot(X, Y, Z) || 1;
    return [X + X / l * d + lado * 0.035, Y + Y / l * d + 0.08, Z + Z / l * d, Math.min(1, valle * valle + valle2 * 0.35)];
  }
  function formaCerebelo(x, y, z) {
    const X = x * 0.56, Y = y * 0.24, Z = z * 0.33;
    const f = Math.abs(Math.sin(y * 26 + ruido(x * 2, y, z * 2) * 1.5)), valle = 1 - suave(0, 0.35, f);
    const l = Math.hypot(X, Y, Z) || 1, d = -0.018 * valle;
    return [X + X / l * d, Y + Y / l * d - 0.4, Z + Z / l * d - 0.66, valle];
  }

  // Zonas del cerebro para cada escenario (se iluminan según su probabilidad)
  const ZONAS = [{ n: "lóbulo frontal", p: [0.42, 0.28, 0.78] }, { n: "lóbulo parietal", p: [0.4, 0.62, -0.15] },
                 { n: "lóbulo temporal", p: [0.68, -0.32, 0.18] }, { n: "lóbulo occipital", p: [0.32, 0.22, -0.86] }, { n: "cerebelo", p: [0.3, -0.42, -0.68] }];
  const TITULARES = [...(N && N.items || []).map(i => i.titulo), ...(E && E.escenarios || []).map(e => e.nombre)].filter(Boolean);
  let nacido = Promise.resolve(), alScroll = () => {}, goteo = () => {};

  function escena3D() {
    const T = window.THREE, lienzo = $("gl");
    const render = new T.WebGLRenderer({ canvas: lienzo, antialias: true, alpha: true, powerPreference: "high-performance" });
    const movil = innerWidth < 640, ligero = movil && ((navigator.hardwareConcurrency || 6) <= 2 || (navigator.deviceMemory || 4) <= 2);
    const dpr = Math.min(ligero ? 2 : 2.5, devicePixelRatio || 1);
    render.setPixelRatio(dpr);
    const escena = new T.Scene();
    const cam = new T.PerspectiveCamera(32, 1, 0.1, 100);
    const distCam = movil ? 9.4 : 5.0;
    cam.position.set(0, 0.25, distCam);
    cam.lookAt(0, movil ? -0.4 : -0.45, 0);
    const pivote = new T.Group(); escena.add(pivote);          // giro por ratón / inclinación del móvil
    const grupo = new T.Group(); pivote.add(grupo);
    const esfera = () => { const u = Math.random() * 2 - 1, th = Math.random() * 6.283, s = Math.sqrt(1 - u * u); return [s * Math.cos(th), u, s * Math.sin(th)]; };

    // Uniformes compartidos: tiempo, nacimiento, respiración, onda al tocar, zonas de escenarios
    const U = { t: { value: 0 }, nacer: { value: quieto ? 1 : 0 }, respira: { value: 1 }, foco: { value: distCam },
                ondaO: { value: new T.Vector3(0, 9, 0) }, ondaT: { value: 99 },
                zonas: { value: ZONAS.slice(0, 4).map((z, k) => new T.Vector4(...z.p, ((E && E.escenarios[k]) || {}).probabilidad || 0)) } };

    // 1) Volumen invisible que tapa los puntos de la cara de atrás
    function oclusor(forma, seg) {
      const geo = new T.SphereGeometry(1, seg[0], seg[1]), pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) { const q = forma(pos.getX(i), pos.getY(i), pos.getZ(i)); pos.setXYZ(i, q[0] * 0.93, q[1] * 0.93 + 0.005, q[2] * 0.93); }
      const m = new T.Mesh(geo, new T.MeshBasicMaterial({ colorWrite: false })); m.renderOrder = 0; m.visible = false; return m;
    }
    const oclusores = [oclusor((x, y, z) => formaHemisferio(x, y, z, -1), [140, 100]), oclusor((x, y, z) => formaHemisferio(x, y, z, 1), [140, 100]), oclusor(formaCerebelo, [80, 60])];
    grupo.add(...oclusores);

    // 2) Corteza de puntos (nace desde el polvo)
    const N_P = ligero ? 90000 : movil ? 180000 : 220000;
    const P = new Float32Array(N_P * 3), I = new Float32Array(N_P * 3), C = new Float32Array(N_P * 4), D = new Float32Array(N_P), sup = [];
    const L = [-0.45, 0.65, 0.6]; const ln = Math.hypot(...L); L.forEach((v, i) => L[i] = v / ln);
    for (let i = 0; i < N_P; i++) {
      const k = Math.random(), [x, y, z] = esfera();
      let q;
      if (k < 0.45) q = formaHemisferio(x, y, z, -1);
      else if (k < 0.9) q = formaHemisferio(x, y, z, 1);
      else if (k < 0.985) q = formaCerebelo(x, y, z);
      else { const a = Math.random() * 6.283, h = Math.random(), r = 0.1 - h * 0.03; q = [Math.cos(a) * r, -0.42 - h * 0.45, -0.4 + Math.sin(a) * r - h * 0.18, 0.3]; }
      if (q[3] < 0.2 && k < 0.985 && Math.random() < 0.35) { i--; continue; }
      P.set([q[0], q[1], q[2]], i * 3);
      const [ix, iy, iz] = esfera(), rr = 3 + Math.random() * 5;                  // de dónde viene el polvo
      I.set([ix * rr * 1.6, iy * rr, iz * rr - 1], i * 3);
      D[i] = Math.random() * 0.45;
      const n = Math.hypot(q[0], q[1] - 0.05, q[2]) || 1;
      const luz = Math.max(0, (q[0] * L[0] + (q[1] - 0.05) * L[1] + q[2] * L[2]) / n);
      const surco = Math.pow(q[3], 0.7), tinta = Math.min(1, 0.1 + surco * 0.95 + (1 - luz) * 0.3), g = 0.7 - tinta * 0.62;
      C.set([g * 0.96, g, g * 1.04, 0.18 + tinta * 0.8], i * 4);
      if (q[3] < 0.15 && k < 0.9 && Math.random() < 0.06) sup.push(q);
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.BufferAttribute(P, 3)); geo.setAttribute("inicio", new T.BufferAttribute(I, 3));
    geo.setAttribute("color", new T.BufferAttribute(C, 4)); geo.setAttribute("retraso", new T.BufferAttribute(D, 1));
    const VIVO = `
      uniform float t, nacer, respira, foco, ondaT; uniform vec3 ondaO;
      float facil(float x){ return x<0.5 ? 4.0*x*x*x : 1.0-pow(-2.0*x+2.0,3.0)/2.0; }
      float onda(vec3 p){ float d = distance(p, ondaO); return exp(-pow((d - ondaT*1.25)/0.07, 2.0)) * exp(-ondaT*0.9); }`;
    const matP = new T.ShaderMaterial({
      uniforms: Object.assign({ escala: { value: dpr * (movil ? 1.25 : 1.35) }, escalaDOF: { value: movil ? 1.6 : 1.0 } }, U),
      vertexShader: `attribute vec4 color; attribute vec3 inicio; attribute float retraso; varying vec4 vC; uniform float escala, escalaDOF;` + VIVO + `
        void main(){
          float f = facil(clamp((nacer - retraso) / 0.55, 0.0, 1.0));
          vec3 p = mix(inicio, position, f);
          p += normalize(position + vec3(0.0001)) * 0.004 * sin(t*1.3 + position.x*40.0 + position.z*31.0) * f;     // respira
          vec4 mv = modelViewMatrix*vec4(p,1.0); gl_Position = projectionMatrix*mv;
          float desen = abs(-mv.z - foco) * escalaDOF;                                                                         // profundidad de campo
          float o = onda(position);
          vC = vec4(mix(color.rgb, vec3(0.02,0.62,0.5), clamp(o*1.4,0.0,1.0)), color.a * (1.0 - min(0.55, desen*0.45)) * mix(0.35, 1.0, f) * respira + o*0.6);
          gl_PointSize = max(1.0, escala*(5.0/-mv.z)*(1.0 + desen*0.9 + (1.0-f)*1.5));
        }`,
      fragmentShader: `varying vec4 vC; void main(){ vec2 d = gl_PointCoord-0.5; float r = dot(d,d); if (r>0.25) discard; gl_FragColor = vec4(vC.rgb, vC.a*smoothstep(0.25, 0.06, r)); }`,
      transparent: true, depthWrite: false,
    });
    const nube = new T.Points(geo, matP); nube.renderOrder = 1; nube.frustumCulled = false; grupo.add(nube);

    // 3) Sinapsis y neuronas (con las zonas de los escenarios y la onda al tocar)
    const S2 = [], SF = [];
    for (let i = 0; i < (ligero ? 1500 : movil ? 2800 : 3400) && sup.length > 10; i++) {
      const a = sup[Math.floor(Math.random() * sup.length)]; let m = null, dm = 1e9;
      for (let k = 0; k < 30; k++) { const b = sup[Math.floor(Math.random() * sup.length)];
        const d = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2; if (d > 0.0004 && d < dm) { dm = d; m = b; } }
      if (!m || dm > 0.03) continue;
      S2.push(a[0], a[1], a[2], m[0], m[1], m[2]); const f = Math.random() * 6.28; SF.push(f, f);
    }
    const gs = new T.BufferGeometry(); gs.setAttribute("position", new T.Float32BufferAttribute(S2, 3)); gs.setAttribute("fase", new T.Float32BufferAttribute(SF, 1));
    const ZONA = `uniform vec4 zonas[4];
      float zona(vec3 p){ vec3 q = vec3(abs(p.x), p.y, p.z); float s = 0.0; for (int k=0;k<4;k++){ float d = distance(q, zonas[k].xyz); s += zonas[k].w * exp(-d*d/0.05); } return s; }`;
    const matS = new T.ShaderMaterial({ uniforms: Object.assign({}, U),
      vertexShader: `attribute float fase; varying float vA;` + VIVO + ZONA + `
        void main(){ float z = zona(position); vA = (pow(max(0.0, sin(t*(1.9+z*2.0) + fase*7.0)), 24.0 - z*14.0) * (0.7 + z*1.5) + onda(position)*1.5) * smoothstep(0.75, 1.0, nacer);
          gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `varying float vA; void main(){ gl_FragColor = vec4(0.02, 0.6, 0.48, min(1.0, vA)*0.95); }`, transparent: true, depthWrite: false });
    const sinap = new T.LineSegments(gs, matS); sinap.renderOrder = 2; grupo.add(sinap);
    const NN = Math.min(sup.length, ligero ? 900 : movil ? 1600 : 2000), PN = new Float32Array(NN * 3), FN = new Float32Array(NN);
    for (let i = 0; i < NN; i++) { PN.set(sup[i].slice(0, 3), i * 3); FN[i] = Math.random() * 6.28; }
    const gN = new T.BufferGeometry(); gN.setAttribute("position", new T.BufferAttribute(PN, 3)); gN.setAttribute("fase", new T.BufferAttribute(FN, 1));
    const matN = new T.ShaderMaterial({ uniforms: Object.assign({ escala: { value: dpr * 4.2 }, pulso: { value: 0 } }, U),
      vertexShader: `attribute float fase; varying float vA; uniform float escala, pulso;` + VIVO + ZONA + `
        void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*mv; float z = zona(position);
          vA = (pow(max(0.0, sin(t*1.2 + fase*5.0)), 18.0) + pulso*0.2 + z*(0.55+0.45*sin(t*2.0+fase)) + onda(position)*2.0) * respira * smoothstep(0.7, 1.0, nacer);
          gl_PointSize = escala*(0.5+min(1.5,vA))*(4.0/-mv.z); }`,
      fragmentShader: `varying float vA; void main(){ vec2 d = gl_PointCoord-0.5; float r = dot(d,d); if (r>0.25) discard; gl_FragColor = vec4(0.02, 0.62, 0.5, min(1.0, vA)*smoothstep(0.25, 0.0, r)); }`,
      transparent: true, depthWrite: false });
    const neur = new T.Points(gN, matN); neur.renderOrder = 3; grupo.add(neur);

    // 4) Tuberías: unen el cerebro con el exterior; por dentro circulan datos y viajan los titulares
    const N_TUB = movil ? 5 : 7, tuberias = [], fibras = [], N_FIB = N_TUB;
    const matF = new T.MeshBasicMaterial({ color: 0xb9bec9, transparent: true, opacity: 0, depthWrite: false });
    const matTubo = new T.LineBasicMaterial({ color: 0x6e7587, transparent: true, opacity: 0 });
    const dirs = [[-1, 0.55], [1, 0.45], [-1, -0.25], [1, -0.35], [-0.35, 1], [0.4, 1], [-1, 0.1]];
    for (let i = 0; i < N_TUB && sup.length; i++) {
      const d = dirs[i], Y = new T.Vector3(0, 1, 0), GIRO = 1.15;   // se colocan en la vista y se pasan al giro del cerebro
      const obj = new T.Vector3(d[0] * 0.75, d[1] * 0.55, -0.3).normalize().applyAxisAngle(Y, GIRO);
      let q = sup[0], mejor = -9;            // punto de la corteza que mira hacia esa dirección
      for (let k = 0; k < sup.length; k += 7) { const v = sup[k], l = Math.hypot(v[0], v[1], v[2]), pr = (v[0] * obj.x + v[1] * obj.y + v[2] * obj.z) / l; if (pr > mejor) { mejor = pr; q = v; } }
      const e = new T.Vector3(q[0], q[1], q[2]), fuera = e.clone().normalize();
      const ini = new T.Vector3(d[0] * (movil ? 2.4 : 5.2), d[1] * (movil ? 3.0 : 2.8) + 0.2, -2.4).applyAxisAngle(Y, GIRO);
      const c = new T.CatmullRomCurve3([ini, ini.clone().lerp(e, 0.45).add(new T.Vector3(0, 0, -0.8).applyAxisAngle(Y, GIRO)), e.clone().add(fuera.multiplyScalar(0.55)), e]);
      grupo.add(new T.Mesh(new T.TubeGeometry(c, 140, movil ? 0.028 : 0.02, 8, false), matF));
      grupo.add(new T.Line(new T.BufferGeometry().setFromPoints(c.getPoints(140)), matTubo));
      tuberias.push(c); fibras.push(c.getPoints(80));
    }
    const N_PUL = ligero ? 14 : movil ? 20 : 30, PP = new Float32Array(N_PUL * 3), pulsos = [];
    for (let i = 0; i < N_PUL; i++) pulsos.push({ f: Math.floor(Math.random() * N_FIB), t: Math.random(), v: 0.003 + Math.random() * 0.005 });
    const gp = new T.BufferGeometry(); gp.setAttribute("position", new T.BufferAttribute(PP, 3));
    const matPul = new T.PointsMaterial({ color: 0x0b9a80, size: movil ? 0.045 : 0.032, transparent: true, opacity: 0 });
    grupo.add(new T.Points(gp, matPul));
    // 5) Tuberías de noticias: cada titular viaja en una cápsula por su tubería y, al llegar, despierta la corteza
    const capsula = new T.Mesh(new T.CylinderGeometry(0.016, 0.016, 0.11, 10), new T.MeshBasicMaterial({ color: 0x0b9a80, transparent: true, opacity: 0.95 }));
    capsula.visible = false; capsula.renderOrder = 5; grupo.add(capsula);
    const viaje = { activo: false, t: 0, curva: null, txt: "" };
    let iTit = 0, esperaTit = 1.2;
    const titular = $("titular"), vTmp = new T.Vector3(), eje = new T.Vector3(0, 1, 0);
    function lanzarTitular() {
      if (!TITULARES.length || !tuberias.length) return;
      viaje.activo = true; viaje.t = 0; viaje.curva = tuberias[Math.floor(Math.random() * tuberias.length)];
      titular.textContent = TITULARES[iTit++ % TITULARES.length]; titular.classList.add("ver"); capsula.visible = true;
    }
    function moverTitular(dt) {
      if (!viaje.activo) { esperaTit -= dt; if (esperaTit <= 0 && U.nacer.value >= 1.2) lanzarTitular(); return; }
      viaje.t = Math.min(1, viaje.t + dt / 4.2);
      const tt = viaje.t < 0.5 ? 2 * viaje.t * viaje.t : 1 - Math.pow(-2 * viaje.t + 2, 2) / 2;
      const p = viaje.curva.getPointAt(tt), tg = viaje.curva.getTangentAt(tt);
      capsula.position.copy(p); capsula.quaternion.setFromUnitVectors(eje, tg);
      vTmp.copy(p).applyMatrix4(grupo.matrixWorld).project(cam);
      const mw = titular.offsetWidth / 2 + 12; titular.style.left = Math.min(lienzo.clientWidth - mw, Math.max(mw, (vTmp.x * 0.5 + 0.5) * lienzo.clientWidth)) + "px";
      titular.style.top = Math.max(titular.offsetHeight + 70, (-vTmp.y * 0.5 + 0.5) * lienzo.clientHeight) + "px";
      titular.style.opacity = String(Math.min(1, viaje.t * 6, (1 - viaje.t) * 7));
      if (viaje.t >= 1) {          // llega: se absorbe y la corteza se enciende desde ese punto
        viaje.activo = false; capsula.visible = false; titular.classList.remove("ver"); titular.style.opacity = "0";
        U.ondaO.value.copy(p); U.ondaT.value = 0; pulsoGlobal = 1; esperaTit = 1.6 + Math.random();
      }
    }

    // Cordón: une el cerebro con el contador (por él bajan los futuros que se van generando)
    const cordon = $("cordon"), base = new T.Vector3(0, -0.85, -0.42);
    function colocarCordon() {
      vTmp.copy(base).applyMatrix4(grupo.matrixWorld).project(cam);
      const y0 = (-vTmp.y * 0.5 + 0.5) * lienzo.clientHeight, x0 = (vTmp.x * 0.5 + 0.5) * lienzo.clientWidth;
      const hud = $("cuenta").getBoundingClientRect(), esc0 = lienzo.getBoundingClientRect();
      const y1 = hud.top - esc0.top - 10;
      cordon.style.left = x0 + "px"; cordon.style.top = y0 + "px"; cordon.style.height = Math.max(0, y1 - y0) + "px";
      cordon.style.setProperty("--dx", ((lienzo.clientWidth / 2) - x0) + "px");
    }
    alScroll = p => { pivote.position.y = p * 0.8; };

    // Interacción: ratón, inclinación del móvil y toque (onda de sinapsis)
    let rx = 0, ry = 0, trx = 0, try_ = 0;
    addEventListener("pointermove", e => { if (e.pointerType === "mouse") { try_ = (e.clientX / innerWidth - 0.5) * 0.9; trx = (e.clientY / innerHeight - 0.5) * 0.35; } });
    const inclinar = e => { if (e.gamma != null) { try_ = Math.max(-0.8, Math.min(0.8, e.gamma / 35)); trx = Math.max(-0.35, Math.min(0.35, (e.beta - 45) / 90)); } };
    if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission !== "function") addEventListener("deviceorientation", inclinar);
    const proy = new T.Vector3();
    lienzo.addEventListener("pointerdown", e => {
      if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === "function") {
        DeviceOrientationEvent.requestPermission().then(r => { if (r === "granted") addEventListener("deviceorientation", inclinar); }).catch(() => {});
      }
      const r = lienzo.getBoundingClientRect(), mx = (e.clientX - r.left) / r.width * 2 - 1, my = -((e.clientY - r.top) / r.height * 2 - 1);
      let mejor = null, dm = 1e9;
      for (let i = 0; i < sup.length; i += 3) {
        proy.set(sup[i][0], sup[i][1], sup[i][2]).applyMatrix4(grupo.matrixWorld).project(cam);
        const d = (proy.x - mx) ** 2 + (proy.y - my) ** 2; if (d < dm) { dm = d; mejor = sup[i]; }
      }
      if (mejor && dm < 0.05) { U.ondaO.value.set(mejor[0], mejor[1], mejor[2]); U.ondaT.value = 0; }
    });

    function tam() { const w = lienzo.clientWidth, h = lienzo.clientHeight; render.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }
    tam(); addEventListener("resize", tam);
    grupo.rotation.x = 0.08;
    let fin; nacido = new Promise(ok => fin = ok);
    const DUR_NACER = quieto ? 0.01 : 3.4;
    const t0 = performance.now(); let antes = t0;
    function bucle() {
      const ahora = performance.now(), t = (ahora - t0) / 1000, dt = Math.min(0.05, (ahora - antes) / 1000); antes = ahora;
      U.t.value = t;
      U.nacer.value = Math.min(1.45, t / DUR_NACER * 1.45);
      if (U.nacer.value >= 1.0 && fin) { fin(); fin = null; oclusores.forEach(o => o.visible = true); }
      const vis = Math.min(1, Math.max(0, (U.nacer.value - 0.9) / 0.4));
      matF.opacity = 0.55 * vis; matTubo.opacity = 0.45 * vis; matPul.opacity = 0.9 * vis;
      moverTitular(dt); colocarCordon();
      U.respira.value = 0.93 + 0.07 * Math.sin(t * 0.7);
      U.ondaT.value += dt;
      matN.uniforms.pulso.value = pulsoGlobal; pulsoGlobal *= 0.95;
      rx += (trx - rx) * 0.05; ry += (try_ - ry) * 0.05;
      pivote.rotation.x = rx; pivote.rotation.y = ry;
      grupo.rotation.y = -1.15 + Math.sin(t * 0.16) * 0.55 + (1 - Math.min(1, U.nacer.value)) * 1.2;
      if (fibras.length) for (let i = 0; i < N_PUL; i++) {
        const p = pulsos[i]; p.t += p.v;
        if (p.t >= 1) {
          p.t = 0;
          p.f = Math.floor(Math.random() * fibras.length); pulsoGlobal = Math.min(0.8, pulsoGlobal + 0.05);
        }
        const pts = fibras[p.f], q = pts[Math.min(pts.length - 1, Math.floor(p.t * (pts.length - 1)))];
        PP[i * 3] = q.x; PP[i * 3 + 1] = q.y; PP[i * 3 + 2] = q.z;
      }
      gp.attributes.position.needsUpdate = true;
      render.render(escena, cam);
      requestAnimationFrame(bucle);
    }
    bucle();
  }

  try { if (window.THREE) escena3D(); } catch (e) { console.warn("Sin 3D:", e); }

  // ---------------------------------------------------------------- contador (arranca cuando el cerebro termina de formarse)
  const total = (S && S.futuros) || 1000;
  const frases = [
    N && N.items ? `leyendo ${N.items.length} noticias` : "leyendo noticias",
    E ? `cruzando ${E.escenarios.length} escenarios` : "cruzando escenarios",
    S ? `${num(S.valores, 0)} valores · ${S.dias_historial} días de precios reales` : "descargando precios reales",
    "midiendo el peor 5 % de cada cartera",
    "buscando la mejor cartera para cada agente",
  ];
  goteo = () => { const g = document.createElement("i"); $("cordon").appendChild(g); setTimeout(() => g.remove(), 1300); };
  $("estado").textContent = "conectando neuronas";
  await nacido;
  // Reparto real de los futuros: alcistas (el S&P sube en su escenario) frente a bajistas
  const escs = (S && S.escenarios) || [];
  const alc = escs.reduce((a, e, k) => a + ((((E && E.escenarios[k]) || {}).efectos || {}).mercado > 0 ? e.futuros : 0), 0);
  $("reparto").hidden = !escs.length;
  await new Promise(ok => {
    const dur = quieto ? 1 : 13000, ini = performance.now(); let antes = 0;
    const paso = () => {
      const f = Math.min(1, (performance.now() - ini) / dur), e = f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2;
      const n = Math.round(e * total);
      $("cuenta").textContent = n.toLocaleString("es-ES");
      $("estado").textContent = frases[Math.min(frases.length - 1, Math.floor(f * frases.length))];
      if (escs.length) { const a = Math.round(alc * n / total); $("r-alc").style.width = (a / total * 100) + "%"; $("r-baj").style.width = ((n - a) / total * 100) + "%";
        $("r-txt").textContent = `${a.toLocaleString("es-ES")} alcistas · ${(n - a).toLocaleString("es-ES")} bajistas`; }
      if (n - antes >= 25 && !quieto) { goteo(); antes = n; }
      pulsoGlobal = Math.max(pulsoGlobal, 0.2 * (1 - f));
      if (f < 1) requestAnimationFrame(paso); else ok();
    };
    requestAnimationFrame(paso);
  });
  $("estado").textContent = S ? `actualizado ${S.generado}` : "la primera simulación está en marcha";
  addEventListener("scroll", () => alScroll(Math.min(1, scrollY / (innerHeight * 0.8))), { passive: true });


  // ---------------------------------------------------------------- información mínima
  function linea(vals, w = 90, h = 30) {
    if (!vals || vals.length < 2) return "";
    const lo = Math.min(...vals, 0), hi = Math.max(...vals, 0), sp = hi - lo || 1;
    const X = i => 2 + i / (vals.length - 1) * (w - 4), Y = v => h - 3 - (v - lo) / sp * (h - 6);
    const col = vals[vals.length - 1] >= 0 ? "var(--sube)" : "var(--baja)";
    return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><line x1="0" x2="${w}" y1="${Y(0)}" y2="${Y(0)}" stroke="rgba(255,255,255,.08)"/>
      <polyline pathLength="1" points="${vals.map((v, i) => `${X(i)},${Y(v)}`).join(" ")}" fill="none" stroke="${col}" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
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
      return `<div class="fila"><div class="n">${esc(e.nombre)}<small>S&amp;P ${pct(m, 0)} en el mes${ZONAS[k] && k < 4 ? ` · ${ZONAS[k].n}` : ""}</small></div>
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
  // Las gráficas se dibujan al aparecer en pantalla (los futuros «se convierten» en ellas)
  const obs = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add("dibujar"); obs.unobserve(e.target); } }), { threshold: 0.4 });
  document.querySelectorAll("main svg").forEach(s => obs.observe(s));
})();

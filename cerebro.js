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

  const [E, S, N, O, RES, GE, WA] = await Promise.all([json("data/cerebro/escenarios.json"), json("data/cerebro/simulacion.json"), json("data/noticias.json"), json("data/oraculo/panel.json"), json("data/cerebro/resumen.json"), json("data/gemelo/estado.json"), json("data/estado.json")]);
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
  let nacido = Promise.resolve(), goteo = () => {}, centro3D = null;
  // Salas: lo que hace la cámara según la parte de la página que se está leyendo
  let sala = "hero";
  const MERC = { hoy: 0, vivo: false };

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
                ondas: { value: Array.from({ length: 6 }, () => new T.Vector4(0, 9, 0, 99)) },
                abrir: { value: 0 }, rojoL: { value: 0 }, verdeR: { value: 0 }, mercado: { value: 0 }, nervio: { value: 0 }, scan: { value: -9 }, zk: { value: 1 },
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
    const P = new Float32Array(N_P * 3), I = new Float32Array(N_P * 3), C = new Float32Array(N_P * 4), D = new Float32Array(N_P), LA = new Float32Array(N_P), sup = [];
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
      D[i] = Math.random() * 0.45; LA[i] = k < 0.45 ? -1 : k < 0.9 ? 1 : 0;
      const n = Math.hypot(q[0], q[1] - 0.05, q[2]) || 1;
      const luz = Math.max(0, (q[0] * L[0] + (q[1] - 0.05) * L[1] + q[2] * L[2]) / n);
      const surco = Math.pow(q[3], 0.7), tinta = Math.min(1, 0.1 + surco * 0.95 + (1 - luz) * 0.3), g = 0.7 - tinta * 0.62;
      C.set([g * 0.96, g, g * 1.04, 0.18 + tinta * 0.8], i * 4);
      if (q[3] < 0.15 && k < 0.9 && Math.random() < 0.06) sup.push(q);
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.BufferAttribute(P, 3)); geo.setAttribute("inicio", new T.BufferAttribute(I, 3));
    geo.setAttribute("color", new T.BufferAttribute(C, 4)); geo.setAttribute("retraso", new T.BufferAttribute(D, 1)); geo.setAttribute("lado", new T.BufferAttribute(LA, 1));
    const VIVO = `
      uniform float t, nacer, respira, foco, abrir, rojoL, verdeR, mercado, nervio, scan; uniform vec4 ondas[6];
      const float SEP = 0.34;
      float barrido(vec3 p){ return exp(-pow((p.z - scan)/0.04, 2.0)); }
      float facil(float x){ return x<0.5 ? 4.0*x*x*x : 1.0-pow(-2.0*x+2.0,3.0)/2.0; }
      float onda1(vec3 p, vec4 o){ float d = distance(p, o.xyz); return exp(-pow((d - o.w*0.85)/0.045, 2.0)) * exp(-o.w*0.8); }
      float onda(vec3 p){ float s = 0.0; for (int k = 0; k < 6; k++) s += onda1(p, ondas[k]); return s; }
      float idea(vec3 p){                       // donde dos ondas se cruzan nace una chispa (una idea)
        float a0 = onda1(p, ondas[0]), a1 = onda1(p, ondas[1]), a2 = onda1(p, ondas[2]), a3 = onda1(p, ondas[3]), a4 = onda1(p, ondas[4]), a5 = onda1(p, ondas[5]);
        float s = a0*(a1+a2+a3+a4+a5) + a1*(a2+a3+a4+a5) + a2*(a3+a4+a5) + a3*(a4+a5) + a4*a5;
        return clamp(s * 4.0, 0.0, 1.0); }`;
    const matP = new T.ShaderMaterial({
      uniforms: Object.assign({ escala: { value: dpr * (movil ? 1.25 : 1.35) }, escalaDOF: { value: movil ? 1.6 : 1.0 } }, U),
      vertexShader: `attribute vec4 color; attribute vec3 inicio; attribute float retraso, lado; varying vec4 vC; uniform float escala, escalaDOF;` + VIVO + `
        void main(){
          float f = facil(clamp((nacer - retraso) / 0.55, 0.0, 1.0));
          float izq = step(lado, -0.5), der = step(0.5, lado);
          float nerv = nervio + rojoL * izq * 1.6 - verdeR * der * 0.5;                                                    // el mercado y Angry lo ponen nervioso
          vec3 p = mix(inicio, position, f);
          p += normalize(position + vec3(0.0001)) * 0.004 * (1.0 + max(0.0, nerv) * 2.5) * sin(t*(1.3 + max(0.0, nerv)*7.0) + position.x*40.0 + position.z*31.0) * f;
          p.x += lado * abrir * SEP;                                                                                         // los hemisferios se separan
          vec4 mv = modelViewMatrix*vec4(p,1.0); gl_Position = projectionMatrix*mv;
          float desen = abs(-mv.z - foco) * escalaDOF;                                                                         // profundidad de campo
          float o = onda(position), b = barrido(position) * f, id = idea(position) * f;
          vec3 c = color.rgb;
          c = mix(c, vec3(0.6, 0.1, 0.16), rojoL * izq * (0.45 + 0.2 * sin(t*8.0 + position.y*24.0)));
          c = mix(c, vec3(0.04, 0.48, 0.38), verdeR * der * 0.38);
          c = mix(c, vec3(0.02,0.62,0.5), clamp(o*1.4 + b*0.75, 0.0, 1.0));
          c = mix(c, vec3(0.96, 0.58, 0.06), min(1.0, id * 1.3));
          vC = vec4(c, (color.a * (1.0 - min(0.55, desen*0.45)) * mix(0.35, 1.0, f) * respira + o*0.6 + b*0.35 + id*0.9) * (1.0 - abrir * 0.9 * (1.0 - izq - der)));
          gl_PointSize = max(1.0, escala*(5.0/-mv.z)*(1.0 + desen*0.9 + (1.0-f)*1.5 + b*0.9 + id*2.2));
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
      if (!m || dm > 0.03 || Math.sign(a[0]) !== Math.sign(m[0])) continue;
      S2.push(a[0], a[1], a[2], m[0], m[1], m[2]); const f = Math.random() * 6.28; SF.push(f, f);
    }
    const gs = new T.BufferGeometry(); gs.setAttribute("position", new T.Float32BufferAttribute(S2, 3)); gs.setAttribute("fase", new T.Float32BufferAttribute(SF, 1));
    const ZONA = `uniform vec4 zonas[4]; uniform float zk;
      float zona(vec3 p){ vec3 q = vec3(abs(p.x), p.y, p.z); float s = 0.0; for (int k=0;k<4;k++){ float d = distance(q, zonas[k].xyz); s += zonas[k].w * exp(-d*d/0.05); } return s * zk; }`;
    const COLOR = `vec3 tono(vec3 p){ float izq = step(p.x, 0.0);
        vec3 c = mix(vec3(0.02, 0.6, 0.48), vec3(0.82, 0.16, 0.24), clamp(-mercado, 0.0, 1.0) * 0.75);   // el mercado de hoy
        c = mix(c, vec3(0.86, 0.12, 0.2), rojoL * izq);                                                   // hemisferio agresivo
        return mix(c, vec3(0.02, 0.62, 0.42), verdeR * (1.0 - izq)); }`;
    const matS = new T.ShaderMaterial({ uniforms: Object.assign({}, U),
      vertexShader: `attribute float fase; varying float vA; varying vec3 vCol;` + VIVO + ZONA + COLOR + `
        void main(){ float z = zona(position), izq = step(position.x, 0.0), ner = nervio + rojoL*izq*1.5;
          vA = (pow(max(0.0, sin(t*(1.9+z*2.0+ner*5.0) + fase*7.0)), 24.0 - z*14.0) * (0.7 + z*1.5 + ner*0.6) + onda(position)*1.5 + barrido(position)*1.2) * smoothstep(0.75, 1.0, nacer);
          vCol = tono(position);
          vec3 p = position; p.x += sign(position.x) * abrir * SEP;
          gl_Position = projectionMatrix*modelViewMatrix*vec4(p,1.0); }`,
      fragmentShader: `varying float vA; varying vec3 vCol; void main(){ gl_FragColor = vec4(vCol, min(1.0, vA)*0.95); }`, transparent: true, depthWrite: false });
    const sinap = new T.LineSegments(gs, matS); sinap.renderOrder = 2; grupo.add(sinap);
    const NN = Math.min(sup.length, ligero ? 900 : movil ? 1600 : 2000), PN = new Float32Array(NN * 3), FN = new Float32Array(NN);
    for (let i = 0; i < NN; i++) { PN.set(sup[i].slice(0, 3), i * 3); FN[i] = Math.random() * 6.28; }
    const gN = new T.BufferGeometry(); gN.setAttribute("position", new T.BufferAttribute(PN, 3)); gN.setAttribute("fase", new T.BufferAttribute(FN, 1));
    const VN = `attribute float fase; varying float vA; varying vec3 vCol; uniform float escala, pulso;` + VIVO + ZONA + COLOR + `
        void main(){ vec3 p = position; p.x += sign(position.x) * abrir * SEP;
          vec4 mv = modelViewMatrix*vec4(p,1.0); gl_Position = projectionMatrix*mv; float z = zona(position), izq = step(position.x, 0.0);
          vA = (pow(max(0.0, sin(t*(1.2 + nervio*3.0 + rojoL*izq*4.0) + fase*5.0)), 18.0) + pulso*0.2 + z*(0.55+0.45*sin(t*2.0+fase)) + onda(position)*2.0 + barrido(position)*1.5) * respira * smoothstep(0.7, 1.0, nacer);
          vCol = tono(position);
          gl_PointSize = escala*(0.5+min(1.5,vA))*(4.0/-mv.z); }`;
    const pulsoN = { value: 0 };
    const matN = new T.ShaderMaterial({ uniforms: Object.assign({ escala: { value: dpr * 4.2 }, pulso: pulsoN }, U), vertexShader: VN,
      fragmentShader: `varying float vA; varying vec3 vCol; void main(){ vec2 d = gl_PointCoord-0.5; float r = dot(d,d); if (r>0.25) discard; gl_FragColor = vec4(vCol, min(1.0, vA)*smoothstep(0.25, 0.0, r)); }`,
      transparent: true, depthWrite: false });
    const neur = new T.Points(gN, matN); neur.renderOrder = 3; grupo.add(neur);
    // Halo suave alrededor de cada neurona encendida (efecto de luz de cine)
    const matH = new T.ShaderMaterial({ uniforms: Object.assign({ escala: { value: dpr * 16 }, pulso: pulsoN }, U), vertexShader: VN,
      fragmentShader: `varying float vA; varying vec3 vCol; void main(){ vec2 d = gl_PointCoord-0.5; float r = dot(d,d); if (r>0.25) discard; gl_FragColor = vec4(vCol, min(1.0, vA)*0.16*exp(-r*16.0)); }`,
      transparent: true, depthWrite: false });
    const halo = new T.Points(gN, matH); halo.renderOrder = 3; grupo.add(halo);

    // 4) Tuberías: unen el cerebro con el exterior; por ellas caen las noticias y la información
    const N_TUB = ligero ? 7 : movil ? 9 : 13, tuberias = [], fibras = [], N_FIB = N_TUB;
    const matF = new T.MeshBasicMaterial({ color: 0xb4bac6, transparent: true, opacity: 0, depthWrite: false });
    const matTubo = new T.LineBasicMaterial({ color: 0x5f6678, transparent: true, opacity: 0 });
    const Y = new T.Vector3(0, 1, 0), GIRO = 1.15;          // se colocan en la vista y se pasan al giro del cerebro
    for (let i = 0; i < N_TUB && sup.length; i++) {
      const ang = Math.PI * (1.13 - i / (N_TUB - 1) * 1.26) + (Math.random() - 0.5) * 0.12, d = [Math.cos(ang), Math.sin(ang)];
      const obj = new T.Vector3(d[0] * 0.75, d[1] * 0.55, -0.08).normalize().applyAxisAngle(Y, GIRO);
      let q = sup[0], mejor = -9;            // punto de la corteza que mira hacia esa dirección
      for (let k = 0; k < sup.length; k += 5) { const v = sup[k], l = Math.hypot(v[0], v[1], v[2]), pr = (v[0] * obj.x + v[1] * obj.y + v[2] * obj.z) / l + Math.random() * 0.04; if (pr > mejor) { mejor = pr; q = v; } }
      const e = new T.Vector3(q[0], q[1], q[2]), fuera = e.clone().normalize();
      const lejos = 0.85 + Math.random() * 0.3;
      const ini = new T.Vector3(d[0] * (movil ? 2.6 : 5.4) * lejos, d[1] * (movil ? 3.4 : 3.0) * lejos + 0.2, -2.4 - Math.random()).applyAxisAngle(Y, GIRO);
      const c = new T.CatmullRomCurve3([ini, ini.clone().lerp(e, 0.45).add(new T.Vector3(0, 0, -0.8).applyAxisAngle(Y, GIRO)), e.clone().add(fuera.multiplyScalar(0.5)), e]);
      grupo.add(new T.Mesh(new T.TubeGeometry(c, 140, (movil ? 0.024 : 0.017) * (0.8 + Math.random() * 0.4), 8, false), matF));
      grupo.add(new T.Line(new T.BufferGeometry().setFromPoints(c.getPoints(140)), matTubo));
      tuberias.push(c); fibras.push(c.getPoints(80));
    }
    const N_PUL = ligero ? 20 : movil ? 30 : 46, PP = new Float32Array(N_PUL * 3), pulsos = [];
    for (let i = 0; i < N_PUL; i++) pulsos.push({ f: Math.floor(Math.random() * N_FIB), t: Math.random(), v: 0.003 + Math.random() * 0.006 });
    const gp = new T.BufferGeometry(); gp.setAttribute("position", new T.BufferAttribute(PP, 3));
    const matPul = new T.PointsMaterial({ color: 0x0b9a80, size: movil ? 0.045 : 0.032, transparent: true, opacity: 0 });
    grupo.add(new T.Points(gp, matPul));

    // Ondas: cada impacto de una noticia abre una onda por la corteza (hasta 6 a la vez)
    const ondas = U.ondas.value;
    const nuevaOnda = p => { let k = 0; for (let i = 1; i < 6; i++) if (ondas[i].w > ondas[k].w) k = i; ondas[k].set(p.x, p.y, p.z, 0); pulsoGlobal = Math.min(1, pulsoGlobal + 0.5); };

    // Ideas: chispas doradas donde se cruzan dos ondas
    const N_ID = 64, PI_ = new Float32Array(N_ID * 3), BI = new Float32Array(N_ID).fill(-99); let iId = 0;
    const gI = new T.BufferGeometry(); gI.setAttribute("position", new T.BufferAttribute(PI_, 3)); gI.setAttribute("nace", new T.BufferAttribute(BI, 1));
    const matI = new T.ShaderMaterial({ uniforms: Object.assign({ escala: { value: dpr * (movil ? 40 : 52) } }, U),
      vertexShader: `attribute float nace; varying float vA; uniform float escala;` + VIVO + `
        void main(){ float e = t - nace; vA = e < 0.0 ? 0.0 : smoothstep(0.0, 0.06, e) * (0.75 * exp(-e*2.2) + 0.25 * exp(-e*0.6));
          vec3 p = position; p.x += sign(position.x) * abrir * SEP;
          vec4 mv = modelViewMatrix*vec4(p,1.0); gl_Position = projectionMatrix*mv; gl_PointSize = escala*(0.35 + vA)*(4.0/-mv.z); }`,
      fragmentShader: `varying float vA; void main(){ vec2 d = gl_PointCoord-0.5; float r = dot(d,d); if (r>0.25 || vA < 0.01) discard;
        float nucleo = exp(-r*70.0), halo = exp(-r*10.0) * 0.55;
        gl_FragColor = vec4(mix(vec3(0.97, 0.62, 0.1), vec3(1.0, 0.97, 0.86), nucleo), vA * (nucleo + halo)); }`,
      transparent: true, depthWrite: false, depthTest: false });
    const ideas = new T.Points(gI, matI); ideas.renderOrder = 6; ideas.frustumCulled = false; grupo.add(ideas);
    let ultimaIdea = 0;
    function buscarIdeas(t) {
      const vivas = ondas.filter(o => o.w < 1.8);
      if (vivas.length < 2 || t - ultimaIdea < 0.04) return;
      let hechas = 0;
      for (let a = 0; a < vivas.length; a++) for (let b = a + 1; b < vivas.length; b++) {
        const A = vivas[a], B = vivas[b], ra = A.w * 0.85, rb = B.w * 0.85;
        for (let n = 0; n < 220 && hechas < 2; n++) {
          const q = sup[Math.floor(Math.random() * sup.length)];
          const da = Math.hypot(q[0] - A.x, q[1] - A.y, q[2] - A.z), db = Math.hypot(q[0] - B.x, q[1] - B.y, q[2] - B.z);
          if (Math.abs(da - ra) < 0.05 && Math.abs(db - rb) < 0.05) {
            PI_.set([q[0], q[1], q[2]], iId * 3); BI[iId] = t; iId = (iId + 1) % N_ID; ultimaIdea = t; hechas++;
            gI.attributes.position.needsUpdate = true; gI.attributes.nace.needsUpdate = true; break;
          }
        }
      }
    }

    // Cápsulas: noticias que caen por las tuberías (a veces varias a la vez, para que sus ondas choquen)
    const titular = $("titular"), vTmp = new T.Vector3(), eje = new T.Vector3(0, 1, 0);
    const geoCap = new T.CylinderGeometry(0.014, 0.014, 0.1, 10);
    const capsulas = Array.from({ length: 6 }, (_, i) => { const m = new T.Mesh(geoCap, new T.MeshBasicMaterial({ color: i ? 0x2c3140 : 0x0b9a80, transparent: true, opacity: 0.9 }));
      m.visible = false; m.renderOrder = 5; grupo.add(m); return { m, activo: false, t: 0, dur: 3, curva: null, rotulo: false }; });
    let iTit = 0, esperaCap = 1.0, rotuloActivo = false;
    function lanzar() {
      const libres = capsulas.filter(c => !c.activo); if (!libres.length || !tuberias.length) return;
      const n = Math.min(libres.length, Math.random() < 0.45 ? 2 + Math.floor(Math.random() * 2) : 1), dur = 2.2 + Math.random() * 1.2;
      const usadas = new Set();
      for (let i = 0; i < n; i++) {
        let k; do { k = Math.floor(Math.random() * tuberias.length); } while (usadas.has(k) && usadas.size < tuberias.length); usadas.add(k);
        const c = libres[i]; Object.assign(c, { activo: true, t: 0, dur: dur * (0.96 + Math.random() * 0.08), curva: tuberias[k], rotulo: false }); c.m.visible = true;
        c.m.material.color.setHex(0x2c3140);
        if (!rotuloActivo && TITULARES.length) { c.rotulo = true; rotuloActivo = true; c.m.material.color.setHex(0x0b9a80); titular.textContent = TITULARES[iTit++ % TITULARES.length]; }
      }
    }
    function moverTitular(dt) {
      const activo = sala === "hero" && U.nacer.value >= 1.2;
      if (activo) { esperaCap -= dt; if (esperaCap <= 0) { lanzar(); esperaCap = 0.7 + Math.random() * 1.4; } }
      for (const c of capsulas) {
        if (!c.activo) continue;
        if (!activo) { c.activo = false; c.m.visible = false; if (c.rotulo) { rotuloActivo = false; titular.style.opacity = "0"; } continue; }
        c.t = Math.min(1, c.t + dt / c.dur);
        const tt = c.t * c.t * (3 - 2 * c.t) * 0.35 + c.t * c.t * 0.65;        // acelera al caer
        const p = c.curva.getPointAt(tt), tg = c.curva.getTangentAt(tt);
        c.m.position.copy(p); c.m.quaternion.setFromUnitVectors(eje, tg);
        if (c.rotulo) {
          vTmp.copy(p).applyMatrix4(grupo.matrixWorld).project(cam);
          const mw = titular.offsetWidth / 2 + 12; titular.style.left = Math.min(lienzo.clientWidth - mw, Math.max(mw, (vTmp.x * 0.5 + 0.5) * lienzo.clientWidth)) + "px";
          titular.style.top = Math.max(titular.offsetHeight + 98, (-vTmp.y * 0.5 + 0.5) * lienzo.clientHeight) + "px";
          titular.style.opacity = String(Math.min(1, c.t * 6, (1 - c.t) * 7));
        }
        if (c.t >= 1) {          // impacto: la noticia se absorbe y abre una onda por la corteza
          c.activo = false; c.m.visible = false; nuevaOnda(p);
          if (c.rotulo) { rotuloActivo = false; titular.style.opacity = "0"; }
        }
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
    // Salas: objetivo de cámara, apertura y color para cada parte de la página
    const SALAS = {
      hero:       { d: 1,    x: 0,   abrir: 0, rojo: 0,    verde: 0, zk: 1,   frente: 0 },
      escenarios: { d: 0.74, x: 0.9, abrir: 0, rojo: 0,    verde: 0, zk: 2.8, frente: 0 },
      agresivo:   { d: 1.2, x: 1.0, abrir: 1, rojo: 1,   verde: 0, zk: 0.4, frente: 1 },
      estratega:  { d: 1.2, x: 1.0, abrir: 1, rojo: 0.2, verde: 1, zk: 0.4, frente: 1 },
      oraculo:    { d: 1.55, x: 0,   abrir: 0, rojo: 0,    verde: 0, zk: 2.2, frente: 0 },
      fin:        { d: 1.35, x: 0,   abrir: 0, rojo: 0,    verde: 0, zk: 1,   frente: 0 },
    };
    const AC = { y: 0, d: 1, x: 0, abrir: 0, rojo: 0, verde: 0, zk: 1, frente: 0, merc: 0, nerv: 0 };
    const etA = $("et-angry"), etE = $("et-estratega"), vEt = new T.Vector3();
    function etiqueta(el, x, alfa) {
      vEt.set(x, 0.72, 0.2).applyMatrix4(grupo.matrixWorld).project(cam);
      const mw = el.offsetWidth / 2 + 10; el.style.left = Math.min(innerWidth - mw, Math.max(mw, (vEt.x * 0.5 + 0.5) * innerWidth)) + "px"; el.style.top = ((-vEt.y * 0.5 + 0.5) * innerHeight) + "px"; el.style.opacity = alfa;
    }
    centro3D = () => { vTmp.set(0, -0.05, -0.1).applyMatrix4(grupo.matrixWorld).project(cam);
      return { x: (vTmp.x * 0.5 + 0.5) * innerWidth, y: (-vTmp.y * 0.5 + 0.5) * innerHeight, r: Math.min(260, innerWidth * 0.3) }; };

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
      if (mejor && dm < 0.05) nuevaOnda(new T.Vector3(mejor[0], mejor[1], mejor[2]));
    });

    // Anillos de órbita: marco técnico alrededor del cerebro
    const anillos = new T.Group(); pivote.add(anillos);
    const matA = new T.LineDashedMaterial({ color: 0x5f6678, dashSize: 0.05, gapSize: 0.035, transparent: true, opacity: 0 });
    const matA2 = new T.LineBasicMaterial({ color: 0x5f6678, transparent: true, opacity: 0 });
    const circulo = (r, n = 256) => Array.from({ length: n + 1 }, (_, i) => new T.Vector3(Math.cos(i / n * 6.2832) * r, 0, Math.sin(i / n * 6.2832) * r));
    const a1 = new T.Line(new T.BufferGeometry().setFromPoints(circulo(1.32)), matA); a1.computeLineDistances();
    const a2 = new T.Line(new T.BufferGeometry().setFromPoints(circulo(1.5)), matA2);
    const marcas = []; for (let i = 0; i < 120; i++) { const g = i / 120 * 6.2832, l = i % 10 ? 0.025 : 0.07;
      marcas.push(new T.Vector3(Math.cos(g) * 1.5, 0, Math.sin(g) * 1.5), new T.Vector3(Math.cos(g) * (1.5 + l), 0, Math.sin(g) * (1.5 + l))); }
    const a3 = new T.LineSegments(new T.BufferGeometry().setFromPoints(marcas), matA2);
    const orb1 = new T.Group(), orb2 = new T.Group(); orb1.add(a1); orb2.add(a2, a3);
    orb1.rotation.set(1.25, 0, 0.18); orb2.rotation.set(1.42, 0, -0.32); anillos.add(orb1, orb2); anillos.position.y = -0.1;

    function tam() { const w = lienzo.clientWidth, h = lienzo.clientHeight; render.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }
    tam(); addEventListener("resize", tam);
    let fin; nacido = new Promise(ok => fin = ok);
    const DUR_NACER = quieto ? 0.01 : 3.4;
    const t0 = performance.now(); let antes = t0;
    function bucle() {
      const ahora = performance.now(), t = (ahora - t0) / 1000, dt = Math.min(0.05, (ahora - antes) / 1000); antes = ahora;
      U.t.value = t;
      U.nacer.value = Math.min(1.45, t / DUR_NACER * 1.45);
      if (U.nacer.value >= 1.0 && fin) { fin(); fin = null; oclusores.forEach(o => o.visible = true); }
      const vis = Math.min(1, Math.max(0, (U.nacer.value - 0.9) / 0.4));
      const obj = SALAS[sala] || SALAS.hero, k = 1 - Math.exp(-dt * 2.2);
      for (const c of ["d", "x", "abrir", "rojo", "verde", "zk", "frente"]) AC[c] += ((c === "x" && movil ? 0 : c === "d" && movil && obj.abrir ? obj.d * 0.85 : obj[c]) - AC[c]) * k;
      AC.y += ((movil && obj.x ? 1.25 : 0) - AC.y) * k;   // en el móvil sube para dejar sitio al panel
      AC.merc += (Math.max(-1, Math.min(1, MERC.hoy / 1.5)) - AC.merc) * k;
      AC.nerv += (Math.min(1, Math.abs(MERC.hoy) / 1.8) * (MERC.vivo ? 1 : 0.45) - AC.nerv) * k;
      U.abrir.value = AC.abrir; U.rojoL.value = AC.rojo; U.verdeR.value = AC.verde; U.zk.value = AC.zk; U.mercado.value = AC.merc; U.nervio.value = AC.nerv;
      oclusores[0].position.x = -AC.abrir * 0.34; oclusores[1].position.x = AC.abrir * 0.34;
      cam.position.set(0, 0.25, distCam * AC.d); cam.lookAt(0, movil ? -0.4 : -0.45, 0); U.foco.value = distCam * AC.d;
      pivote.position.x = AC.x; pivote.position.y = AC.y;
      const tubos = vis * (1 - AC.abrir);
      matA.opacity = 0.32 * vis; matA2.opacity = 0.22 * vis;
      a1.rotation.y = t * 0.05; a2.rotation.y = -t * 0.03; anillos.scale.setScalar(1 + AC.abrir * 0.45);
      matF.opacity = 0.55 * tubos; matTubo.opacity = 0.45 * tubos; matPul.opacity = 0.9 * tubos;
      moverTitular(dt); colocarCordon();
      $("cordon").style.opacity = sala === "hero" ? 1 : 0;
      etiqueta(etA, -0.62 - AC.abrir * 0.34, Math.max(0, AC.abrir * 2 - 1) * (0.4 + 0.6 * AC.rojo));
      etiqueta(etE, 0.62 + AC.abrir * 0.34, Math.max(0, AC.abrir * 2 - 1) * (0.4 + 0.6 * AC.verde));
      const ciclo = (t % 7) / 7; U.scan.value = U.nacer.value >= 1.4 ? -1.3 + ciclo * 3.6 : -9;   // escáner de luz cada 7 s
      U.respira.value = 0.93 + 0.07 * Math.sin(t * (0.7 + AC.nerv * 2.4 + AC.rojo * 3.2));
      if (AC.merc < -0.25 && Math.random() < 0.02 * -AC.merc) pulsoGlobal = Math.min(1, pulsoGlobal + 0.4);
      for (const o of ondas) o.w = Math.min(99, o.w + dt);
      buscarIdeas(t);
      pulsoN.value = pulsoGlobal; pulsoGlobal *= 0.95;
      rx += (trx - rx) * 0.05; ry += (try_ - ry) * 0.05;
      pivote.rotation.x = rx; pivote.rotation.y = ry;
      const giro = -1.15 + Math.sin(t * 0.16) * 0.55 + (1 - Math.min(1, U.nacer.value)) * 1.2, fr = AC.frente;
      grupo.rotation.y = giro * (1 - fr) + (-0.18 + Math.sin(t * 0.3) * 0.12) * fr;            // de frente para ver los dos hemisferios
      grupo.rotation.x = 0.08 + fr * 0.42;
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
  try { if (O) centroControl(O); } catch (e) { console.warn("Sin panel:", e); }

  // ---------------------------------------------------------------- contador (arranca cuando el cerebro termina de formarse)
  const total = (S && S.futuros) || 1000;
  const frases = [
    N && N.items ? `leyendo ${N.items.length} noticias` : "leyendo noticias",
    E ? `cruzando ${E.escenarios.length} escenarios` : "cruzando escenarios",
    S ? `${num(S.valores, 0)} valores · ${S.dias_historial} días de precios reales` : "descargando precios reales",
    "midiendo el peor 5 % de cada cartera",
    "buscando la mejor cartera para cada agente",
  ];
  // Qué sala se está leyendo
  const salas = [...document.querySelectorAll("[data-sala]")];
  const verSala = () => {
    let s = scrollY < innerHeight * 0.45 ? "hero" : "escenarios";
    for (const el of salas) if (el.getBoundingClientRect().top < innerHeight * (innerWidth < 640 ? 0.92 : 0.6)) s = el.dataset.sala;
    sala = s;
  };
  addEventListener("scroll", verSala, { passive: true }); verSala();

  // El mercado en directo: el cerebro late con el S&P 500 de hoy
  const madrid = () => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date()).map(x => [x.type, x.value]));
    return { dia: p.weekday, fecha: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute }; };
  async function mercado() {
    const R = await json("data/ranking.json"); const h = R && R.sp500 && R.sp500.hoy_pct;
    if (h == null) return;
    const m = madrid(), abierto = !["Sat", "Sun"].includes(m.dia) && m.min >= 930 && m.min <= 1325 && R.sesion === m.fecha;
    MERC.hoy = h; MERC.vivo = abierto;
    const el = $("vivo"); el.hidden = false; el.className = "vivo " + (h >= 0 ? "sube" : "baja") + (abierto ? " directo" : "");
    el.innerHTML = `<i></i>S&amp;P 500 ${abierto ? "hoy" : "último cierre"} ${pct(h, 2)}${abierto ? " · en directo" : ""}`;
  }
  mercado(); setInterval(mercado, 5 * 60 * 1000);
  const reloj = () => { const m = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date());
    $("reloj").textContent = `MADRID ${m}`; };
  reloj(); setInterval(reloj, 1000);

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
  // Resumen diario: qué ha cambiado, por qué y a qué carteras afecta (lo calcula robot/cerebro.py cada noche)
  const rd = RES && RES.dias && RES.dias[RES.dias.length - 1];
  if (rd) {
    const f = d => new Date(d + "T12:00:00Z").toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
    $("r-fecha").textContent = `Noche del ${f(rd.foto.fecha)}`;
    const cart = c => `<div class="r-cart"><b>${esc(c.nombre)}</b>${c.entra.length ? ` · entra ${esc(c.entra.join(", "))}` : ""}${c.sale.length ? ` · sale ${esc(c.sale.join(", "))}` : ""}<br>
      ${c.modo === "agresivo" ? "Opciones de ganar un 10 %" : "Opciones de ganar al S&amp;P"}: ${num(c.antes * 100, 0)} % → ${num(c.ahora * 100, 0)} %</div>`;
    const l = rd.carteras || [];
    $("resumen").innerHTML = `<ul class="cambio">${rd.cambios.map(x => `<li>${esc(x)}</li>`).join("")}</ul>
      ${rd.porque ? `<p class="r-por"><b>Por qué.</b> ${esc(rd.porque)}</p>` : ""}
      ${l.length ? `<h2 style="margin-top:26px">A quién afecta</h2>${l.slice(0, 3).map(cart).join("")}${l.length > 3 ? `<details class="nota"><summary>Ver las otras ${l.length - 3}</summary>${l.slice(3).map(cart).join("")}</details>` : ""}` : ""}`;
  } else document.querySelector('[data-sala="resumen"]').hidden = true;

  // Prueba con y sin cerebro: los dos partieron del mismo dinero y las mismas posiciones
  if (GE && WA) {
    const d0 = GE.inicio.fecha, cap = GE.inicio.capital;
    const hg = new Map(GE.historial.map(x => [x.fecha, x.valor])), hw = new Map(WA.historial.map(x => [x.fecha, x.valor]));
    const dias = [...hg.keys()].filter(d => hw.has(d) && d >= d0).sort(), ses = dias.length - 1;
    const W = dias.map(d => (hw.get(d) / cap - 1) * 100), G = dias.map(d => (hg.get(d) / cap - 1) * 100);
    const w = W[ses], g = G[ses], dif = w - g, META = 60;
    const lo = Math.min(0, ...W, ...G), hi = Math.max(0, ...W, ...G), r = hi - lo || 1;
    const pts = v => v.map((y, i) => `${ses ? (i / ses * 296 + 2).toFixed(1) : 2},${(116 - (y - lo) / r * 104).toFixed(1)}`).join(" ");
    const veredicto = ses < 1 ? "Salen hoy con la misma cartera. La diferencia empezará a verse en unos días."
      : ses < META ? `Va por delante ${Math.abs(dif) < 0.05 ? "nadie: están empatados" : dif > 0 ? "Warren, con cerebro" : "el gemelo, sin cerebro"}. Aún es pronto: con ${ses} de ${META} sesiones puede ser suerte.`
      : Math.abs(dif) < 1 ? "Tras 60 sesiones apenas hay diferencia: el cerebro no está aportando nada claro." : dif > 0 ? "Tras 60 sesiones, el cerebro va ganando. Buena señal, aunque una sola pareja no lo demuestra." : "Tras 60 sesiones, el gemelo va ganando: el cerebro está restando.";
    $("gemelo").innerHTML = `<div class="g-dos"><div>Con cerebro<b>${pct(w, 2)}</b>${num(hw.get(dias[ses]), 0)} €</div><div>Sin cerebro<b>${pct(g, 2)}</b>${num(hg.get(dias[ses]), 0)} €</div></div>
      ${ses > 0 ? `<svg class="g-graf" viewBox="0 0 300 120" preserveAspectRatio="none" role="img" aria-label="Con cerebro ${pct(w, 2)}, sin cerebro ${pct(g, 2)}"><polyline points="${pts(G)}" fill="none" stroke="#9A9DA8" stroke-width="2" stroke-dasharray="5 4" vector-effect="non-scaling-stroke"/><polyline points="${pts(W)}" fill="none" stroke="#0E9B68" stroke-width="2.4" vector-effect="non-scaling-stroke"/></svg><p class="hemi">verde: con cerebro · gris: sin cerebro</p>` : ""}
      <p class="g-ver">${veredicto}</p>`;
  } else document.querySelector('[data-sala="gemelo"]').hidden = true;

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
  // ---------------------------------------------------------------- centro de control del oráculo
  function centroControl(O) {
    // Cada IA es un personaje con su icono y su color; mandan energía al cerebro por tubos según su voz
    const PJ = {
      cerebro:         { c: "#22E0B0", d: '<circle cx="12" cy="12" r="3"/><circle cx="5" cy="6" r="1.6"/><circle cx="19" cy="6" r="1.6"/><circle cx="5" cy="18" r="1.6"/><circle cx="19" cy="18" r="1.6"/><path d="M6.3 7l3.6 3.3M17.7 7l-3.6 3.3M6.3 17l3.6-3.3M17.7 17l-3.6-3.3"/>' },
      esceptico:       { c: "#B5B9C6", d: '<path d="M6 10h12M6 14h12"/>' },
      cuantico_rapido: { c: "#A78BFA", d: '<path d="M3 15l4-6 3 4 4-7 3 5 4-3"/>' },
      cuantico_medio:  { c: "#818CF8", d: '<path d="M3 16l5-5 4 3 5-6 4 2"/>' },
      cuantico_lento:  { c: "#60A5FA", d: '<path d="M3 17c4-1 6-4 9-7s6-4 9-4"/>' },
      macro:           { c: "#FBBF24", d: '<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4c3 3 3 13 0 16M12 4c-3 3-3 13 0 16"/>' },
      fundamental:     { c: "#34D399", d: '<path d="M5 19V12M10 19V8M15 19V10M20 19V5"/>' },
      multitud:        { c: "#FB7185", d: '<circle cx="7" cy="9" r="2.2"/><circle cx="17" cy="9" r="2.2"/><circle cx="12" cy="7" r="2.4"/><path d="M3 18c1-3 7-3 8 0M13 18c1-3 7-3 8 0M8 16c1-3 7-3 8 0"/>' },
      lector:          { c: "#F0ABFC", d: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M8 9h8M8 12h8M8 15h5"/>' },
      detective:       { c: "#FB923C", d: '<circle cx="10" cy="10" r="5.5"/><path d="M14.2 14.2L20 20"/>' },
      archivero:       { c: "#2DD4BF", d: '<path d="M4 7h16v12H4zM4 7l2-3h12l2 3M9 11h6"/>' },
    };
    const ico = (id, col) => `<svg viewBox="0 0 24 24" fill="none" stroke="${col || PJ[id].c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${PJ[id].d}</svg>`;
    const MODO = { 1: "mañana", 5: "la próxima semana", 21: "el próximo mes" };
    const EST = { verde: "Demostrado", ambar: "En prácticas", rojo: "Fuera de forma", gris: "Novato", referencia: "Árbitro", reves: "Se le hace caso al revés" };
    const reg = { calma: "calma", tension: "tensión", crisis: "crisis" }[O.regimen] || O.regimen;
    const dias = (O.directo && O.directo.dias) || 0;
    $("c-sub").textContent = `Jornada del ${O.fecha} · mercado en ${reg} · ${dias} ${dias === 1 ? "día jugado" : "días jugados"} en directo`;
    let h = 5, abierta = null;
    const fuente = x => (x.directo && (x.directo.n || 0) > 20000) ? x.directo : x.examen;
    const cl = v => Math.max(0, Math.min(10, v));
    const punteria = r => r && r.dir_b != null ? cl((r.dir_b - 0.45) * 100) : null;
    const olfato = r => r && r.ic_t != null ? cl((r.ic_t + 2) * 2) : null;
    const sinceridad = x => {
      const t = x.calibracion || []; const n = t.reduce((a, b) => a + b.n, 0);
      if (!n) return null;
      return cl(10 - t.reduce((a, b) => a + b.n * Math.abs(b.dice - b.pasa), 0) / n * 66);
    };
    const nota = (p, o, s) => (p == null ? null : 0.4 * p + 0.35 * (o ?? 4) + 0.25 * (s ?? 5));
    const letra = n => n == null ? "?" : n >= 8.5 ? "S" : n >= 7 ? "A" : n >= 5.5 ? "B" : n >= 4 ? "C" : "D";
    const compacto = n => n >= 10000 ? new Intl.NumberFormat("es-ES", { notation: "compact", maximumFractionDigits: 1 }).format(n) : num(n, 0);
    const barras = (v, color) => `<div class="seg" style="color:${color}">${Array.from({ length: 10 }, (_, k) => `<i class="${v != null && k < Math.round(v) ? "on" : ""}"></i>`).join("")}</div>`;
    const stat = (nombre, v, color) => `<div class="stat"><div class="lbl"><span>${nombre}</span><span>${v == null ? "—" : num(v, 1)}</span></div>${barras(v, color)}</div>`;

    function jefe() {
      const c = O.ias.find(i => i.id === "cerebro");
      const ent = Math.min(1, dias / 250), nivel = 1 + Math.floor(dias / 25), g = Math.round(O.grifo * 10);
      $("c-jefe").innerHTML = `<div class="jefe">
        <div class="av">${ico("cerebro", "#0B1F19")}</div>
        <div class="nom">El Cerebro</div><div class="sub2">${esc(c ? c.texto : "")}</div>
        <span class="nivel">NIVEL ${nivel}</span>
        <div class="energia"><div class="lbl"><span>Entrenando al inversor perfecto</span><span>${num(ent * 100, 1)} %</span></div>
          <div class="barra-e"><i style="width:${Math.max(1.5, ent * 100)}%"></i></div>
          <div class="lbl" style="margin-top:6px"><span>${dias} de 250 sesiones</span><span>${MODO[h]}</span></div></div>
        <div class="energia"><div class="lbl"><span>Grifo · fuerza</span><span>${Math.round(O.grifo * 100)} %</span></div>
          <div class="grifo-s">${Array.from({ length: 10 }, (_, k) => `<i class="${k < g ? "on" : ""}"></i>`).join("")}</div></div>
        <span class="puerto" id="c-puerto"></span></div>`;
    }
    function equipo() {
      const orden = O.ias.filter(i => i.id !== "cerebro").sort((a, b) => (a.id === "esceptico") - (b.id === "esceptico") || (b.h[h].peso || 0) - (a.h[h].peso || 0));
      let html = "";
      orden.forEach(i => {
        const x = i.h[h], r = fuente(x), col = PJ[i.id].c;
        const p = punteria(r), o = olfato(r), si = sinceridad(x), n = nota(p, o, si);
        const ac = r && r.n ? `<b>${compacto(Math.round(r.n * r.dir_b))}</b><em>de ${compacto(r.n)} hechas</em>` : "<b>0</b><em>de 0 hechas</em>";
        html += `<button class="carta ${abierta === i.id ? "abierta" : ""}" style="--c:${col}" data-ia="${i.id}" aria-expanded="${abierta === i.id}">
          <div class="top"><span class="av">${ico(i.id)}</span>
            <span class="nom">${esc(i.nombre.replace(/^(El|La) /, ""))}<small class="est-${x.semaforo}">${EST[x.semaforo] || ""}</small></span></div>
          <div class="nota-g"><b>${i.id === "esceptico" ? "=" : letra(n)}</b><small>${n == null || i.id === "esceptico" ? "nota" : num(n, 1)}</small></div>
          <div class="aciertos"><span>Aciertos${r && r.n ? ` · ${num(r.dir_b * 100, 0)} %` : ""}</span>${ac}</div>
          ${stat("Puntería", p, col)}${stat("Olfato", o, col)}${stat("Sinceridad", si, col)}
          <div class="voz-l"><span>${i.id === "esceptico" ? "Lo normal" : (x.peso || 0) < 0 ? "Energía al revés" : "Energía"}</span><b>${Math.round((x.peso || 0) * 100)} %</b></div>
        </button>`;
        if (abierta === i.id) html += ficha(i);
      });
      $("c-equipo").innerHTML = html;
      $("c-equipo").querySelectorAll(".carta").forEach(b => b.addEventListener("click", () => { abierta = abierta === b.dataset.ia ? null : b.dataset.ia; equipo(); tubos(); }));
    }
    function ficha(i) {
      const x = i.h[h], r = fuente(x);
      const chips = (l, cls) => (l || []).map(([t, p]) => `<span class="${cls}">${esc(t)} ${Math.round(p * 100)} %</span>`).join("");
      let lectura = "";
      const m = O.extra && O.extra.macro && O.extra.macro[h];
      if (i.id === "macro" && m) {
        const sec = Object.entries(m.sectores_pct).sort((a, b) => b[1] - a[1]);
        lectura = `<p>Ve al S&amp;P ${m.mercado_pct >= 0 ? "subiendo" : "bajando"} un ${num(Math.abs(m.mercado_pct), 1)} % y le gustan ${sec.slice(0, 2).map(s => esc(s[0])).join(" y ")}.</p>`;
      }
      if (i.id === "lector") lectura = `<p>${O.extra && O.extra.lector && O.extra.lector[h] ? `${O.extra.lector[h].senales} noticias vivas en su cabeza.` : "Esta noche lee sus primeras noticias."}</p>`;
      const notas = r ? `Ha jugado ${num(r.n, 0)} predicciones${x.directo ? " en directo" : " de examen"} y ha acertado ${num(Math.round(r.n * r.dir_b), 0)} (${num(r.dir_b * 100, 1)} %); ${(r.ic_t || 0) >= 2 ? "ya ha demostrado que no es suerte" : "aún podría ser suerte"}.` : "Todavía no tiene partidas puntuadas.";
      return `<div class="ficha"><p><b>${esc(i.nombre)}</b> · ${esc(i.apuntes)}</p>${lectura}
        ${x.mejor ? `<div class="lbl"><span>Su apuesta para ${MODO[h]}</span></div><div class="chips">${chips(x.mejor, "sube")}${chips(x.peor, "baja")}</div>` : ""}
        <p style="font-size:12px">${notas}</p></div>`;
    }
    function misiones() {
      const I = O.ideas[h === 1 ? 5 : h];
      if (!I) { $("c-misiones").innerHTML = "<p class='lectura'>Las misiones aparecen tras la primera jornada completa.</p>"; return; }
      const tile = (x, lado) => `<div class="mision ${lado}"><div class="t">${esc(x.t)}<b>${lado === "sube" ? "▲ +" : "▼ −"}${Math.abs(Math.round((x.p - x.normal) * 100))}</b></div>
        <small>${esc(x.nombre || x.sector || "")}</small><small>${Math.round(x.p * 100)} % frente a ${Math.round(x.normal * 100)} % normal</small>
        <div class="quien">${x.apoyos.slice(0, 4).map(([ia]) => PJ[ia] ? `<i class="mini" style="background:${PJ[ia].c}">${ico(ia, "#12141B")}</i>` : "").join("")}</div></div>`;
      $("c-misiones").innerHTML = I.mejor.slice(0, 3).map(x => tile(x, "sube")).join("") + I.peor.slice(0, 3).map(x => tile(x, "baja")).join("");
    }

    // Tubos de energía: de cada carta al cerebro; más voz = tubo más gordo y más bolas
    const svgT = $("c-tubos"), campo = $("c-campo"), NS = "http://www.w3.org/2000/svg";
    let bolas = [], vivo = false, ultimo = 0;
    function tubos() {
      const R = campo.getBoundingClientRect(), pu = $("c-puerto");
      if (!pu) return;
      const P = pu.getBoundingClientRect(), ex = P.left + P.width / 2 - R.left, ey = P.top + P.height / 2 - R.top;
      svgT.setAttribute("viewBox", `0 0 ${R.width} ${R.height}`); svgT.innerHTML = ""; bolas = [];
      campo.querySelectorAll(".carta").forEach(c => {
        const ia = c.dataset.ia, x = O.ias.find(i => i.id === ia).h[h], neg = (x.peso || 0) < 0, w = Math.abs(x.peso || 0), col = PJ[ia] ? PJ[ia].c : "#888";
        const B = c.getBoundingClientRect(), sx = B.left + B.width / 2 - R.left, sy = B.top - R.top + 2;
        const d = `M${sx},${sy} C${sx},${sy - (sy - ey) * 0.55} ${ex},${ey + (sy - ey) * 0.45} ${ex},${ey}`;
        const base = document.createElementNS(NS, "path");
        base.setAttribute("d", d); base.setAttribute("fill", "none"); base.setAttribute("stroke", col);
        base.setAttribute("stroke-opacity", ia === "esceptico" ? .25 : .18 + w * .9); base.setAttribute("stroke-width", 2 + w * 14);
        base.setAttribute("stroke-linecap", "round");
        if (ia === "esceptico") base.setAttribute("stroke-dasharray", "4 6");
        if (neg) base.setAttribute("stroke-dasharray", "2 5");
        svgT.appendChild(base);
        const L = base.getTotalLength(), n = w > 0.005 ? 1 + Math.round(w * 16) : 0;
        for (let k = 0; k < n; k++) {
          const b = document.createElementNS(NS, "circle");
          b.setAttribute("r", 2.2 + w * 6); b.setAttribute("fill", col); b.style.filter = `drop-shadow(0 0 5px ${col})`;
          svgT.appendChild(b); bolas.push({ b, path: base, L, t: k / n, v: 0.16 + w * 0.5 });
        }
      });
      if (quieto) bolas.forEach(o => { const p = o.path.getPointAtLength(o.L * o.t); o.b.setAttribute("cx", p.x); o.b.setAttribute("cy", p.y); });
    }
    function mover(ts) {
      if (!vivo) return;
      const dt = Math.min(0.05, (ts - (ultimo || ts)) / 1000); ultimo = ts;
      for (const o of bolas) {
        o.t = (o.t + o.v * dt) % 1;
        const p = o.path.getPointAtLength(o.L * o.t);
        o.b.setAttribute("cx", p.x); o.b.setAttribute("cy", p.y); o.b.setAttribute("opacity", Math.min(1, o.t * 5, (1 - o.t) * 8));
      }
      requestAnimationFrame(mover);
    }
    if (!quieto) new IntersectionObserver(es => es.forEach(e => { vivo = e.isIntersecting; if (vivo) { ultimo = 0; requestAnimationFrame(mover); } })).observe(campo);
    addEventListener("resize", () => tubos());

    const pintar = () => { jefe(); equipo(); misiones(); requestAnimationFrame(tubos); };
    document.querySelectorAll(".modo button").forEach(b => b.addEventListener("click", () => {
      document.querySelectorAll(".modo button").forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-selected", x === b); });
      h = +b.dataset.h; pintar();
    }));
    pintar();
  }

  // Las gráficas se dibujan al aparecer en pantalla (los futuros «se convierten» en ellas)
  const polvo = $("polvo"), px = polvo.getContext("2d"), dprP = Math.min(2, devicePixelRatio || 1); let parts = [], andando = false;
  const tamP = () => { polvo.width = innerWidth * dprP; polvo.height = innerHeight * dprP; }; tamP(); addEventListener("resize", tamP);
  function nacerGrafica(svg) {
    const pl = svg.querySelector("polyline");
    if (!pl || !centro3D || quieto) { svg.classList.add("dibujar"); return; }
    const vb = svg.viewBox.baseVal, pts = pl.getAttribute("points").trim().split(/\s+/).map(q => q.split(",").map(Number));
    const col = getComputedStyle(pl).stroke, c = centro3D(), n = innerWidth < 640 ? 34 : 46, ahora = performance.now();
    for (let i = 0; i < n; i++) {
      const f = i / (n - 1), j = f * (pts.length - 1), a = pts[Math.floor(j)], b = pts[Math.min(pts.length - 1, Math.ceil(j))], u = j - Math.floor(j);
      const ang = Math.random() * 6.283, rr = Math.sqrt(Math.random()) * c.r;
      parts.push({ svg, vb, ux: a[0] + (b[0] - a[0]) * u, uy: a[1] + (b[1] - a[1]) * u, sx: c.x + Math.cos(ang) * rr, sy: c.y + Math.sin(ang) * rr * 0.6,
                   t0: ahora + f * 520 + Math.random() * 140, dur: 900 + Math.random() * 350, col });
    }
    pulsoGlobal = 1;
    setTimeout(() => svg.classList.add("dibujar"), 1050);
    if (!andando) { andando = true; requestAnimationFrame(volar); }
  }
  function volar(ahora) {
    px.setTransform(dprP, 0, 0, dprP, 0, 0); px.clearRect(0, 0, innerWidth, innerHeight);
    const rects = new Map();
    parts = parts.filter(p => {
      let r = rects.get(p.svg); if (!r) { r = p.svg.getBoundingClientRect(); rects.set(p.svg, r); }
      const tx = r.left + p.ux / p.vb.width * r.width, ty = r.top + p.uy / p.vb.height * r.height;
      const t = (ahora - p.t0) / p.dur; if (t < 0) return true;
      if (t > 1.35) return false;
      const e = Math.min(1, t), q = 1 - Math.pow(1 - e, 3), cx = (p.sx + tx) / 2, cy = Math.min(p.sy, ty) - 140;
      const bx = (1 - q) * (1 - q) * p.sx + 2 * (1 - q) * q * cx + q * q * tx, by = (1 - q) * (1 - q) * p.sy + 2 * (1 - q) * q * cy + q * q * ty;
      const q0 = Math.max(0, q - 0.06), ax = (1 - q0) * (1 - q0) * p.sx + 2 * (1 - q0) * q0 * cx + q0 * q0 * tx, ay = (1 - q0) * (1 - q0) * p.sy + 2 * (1 - q0) * q0 * cy + q0 * q0 * ty;
      const alfa = t > 1 ? 1 - (t - 1) / 0.35 : Math.min(1, t * 4);
      px.globalAlpha = alfa * 0.5; px.strokeStyle = p.col; px.lineWidth = 1; px.beginPath(); px.moveTo(ax, ay); px.lineTo(bx, by); px.stroke();
      px.globalAlpha = alfa; px.fillStyle = p.col; px.beginPath(); px.arc(bx, by, 1.6, 0, 6.283); px.fill();
      return true;
    });
    if (parts.length) requestAnimationFrame(volar); else { andando = false; px.clearRect(0, 0, innerWidth, innerHeight); }
  }
  const obs = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { nacerGrafica(e.target); obs.unobserve(e.target); } }), { threshold: 0.6 });
  document.querySelectorAll("main svg").forEach(s => obs.observe(s));
})();

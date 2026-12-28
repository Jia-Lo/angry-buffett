// Página «Mi agente»: entrar, configurar el agente y ver su cartera en directo.
(async function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const eur = (x, d = 0) => (+x).toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d }) + " €";
  const pct = (x, d = 2) => (x >= 0 ? "+" : "−") + Math.abs(x).toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d }) + " %";
  const num = (x, d = 1) => (+x).toLocaleString("es-ES", { maximumFractionDigits: d });
  const VISTAS = ["v-cargando", "v-sin-conexion", "v-login", "v-config", "v-panel", "v-admin", "v-cuenta"];
  const ver = id => { VISTAS.forEach(v => $(v).hidden = v !== id); document.querySelector(".barra-accion").style.display = id === "v-config" ? "" : "none"; window.scrollTo(0, 0); };

  const U = await fetch("agentes/universo.json").then(r => r.json());
  const CFG = window.AGENTES_CONFIG || {};
  if (!CFG.supabaseUrl || !CFG.supabaseAnonKey || !window.supabase) { ver("v-sin-conexion"); return; }
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
  let fila = null, sesion = null, refresco = null, grafica = null, esAdmin = false, soloLectura = false;
  let recuperando = false, enCuenta = false;   // mientras se cambia la contraseña, un inicio de sesión no mueve de pantalla

  // ------------------------------------------------------------ mercado
  function pastillaMercado() {
    const ny = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" }));
    const m = ny.getHours() * 60 + ny.getMinutes(), lab = ny.getDay() > 0 && ny.getDay() < 6;
    const abierto = lab && m >= 570 && m < 960;
    const el = $("mercado"); el.hidden = false;
    el.textContent = abierto ? "Wall Street abierto" : "Wall Street cerrado";
    el.classList.toggle("abierto", abierto);
    return abierto;
  }
  pastillaMercado(); setInterval(pastillaMercado, 60000);

  // ------------------------------------------------------------ sesión
  async function arrancar(s) {
    sesion = s;
    $("quien").hidden = $("salir").hidden = !s;
    if (!s) $("ir-admin").hidden = $("ir-cerebro").hidden = true;
    if (!s) { clearInterval(refresco); recuperando = enCuenta = false; ver("v-login"); return; }
    const adm = await sb.rpc("mi_rol_admin");
    esAdmin = !!adm.data; soloLectura = adm.data === "lector";
    $("ir-admin").hidden = !esAdmin;
    $("ir-cerebro").hidden = !(esAdmin && !soloLectura);   // la puerta trasera: solo la administradora principal
    const { data, error } = await sb.from("agentes").select("id, config, creado, pausado, aprobado, foto").eq("user_id", s.user.id).maybeSingle();
    if (error) { ver("v-login"); msg(`No se pudo leer tu agente: ${error.message}`, "error"); return; }
    fila = data;
    if (!fila) abrirConfig(null); else panel();
  }
  $("salir").onclick = async () => { await sb.auth.signOut(); };
  sb.auth.onAuthStateChange(async (ev, s) => {
    if (ev === "PASSWORD_RECOVERY") {
      recuperando = true; sesion = s; $("quien").hidden = true; $("salir").hidden = false;
      abrirCuenta(); return;
    }
    if (s && (recuperando || enCuenta)) { sesion = s; return; }
    if (["INITIAL_SESSION", "SIGNED_IN", "SIGNED_OUT"].includes(ev)) arrancar(s);
  });

  // ------------------------------------------------------------ mi cuenta
  const aviso = (id, t, tipo = "") => { $(id).textContent = t; $(id).className = "mensaje " + tipo; };
  function abrirCuenta() {
    enCuenta = true; clearInterval(refresco);
    $("k-titulo").textContent = recuperando ? "Elige una contraseña nueva" : "Tu cuenta";
    $("k-correo").textContent = sesion.user.email; $("k-usuario").value = sesion.user.email;
    $("k-actual-caja").hidden = $("k-zona").hidden = recuperando;
    $("k-volver").hidden = recuperando;
    ["k-actual", "k-nueva", "k-repite", "k-confirma"].forEach(i => $(i).value = "");
    $("k-borrar").disabled = true; aviso("k-msg", ""); aviso("k-msg2", "");
    ver("v-cuenta");
    // Sin el centro de control instalado en la base de datos (agentes/control.sql) no se ofrece borrar
    if (!recuperando) { $("k-zona").hidden = true; sb.rpc("estado_registro").then(r => { if (!recuperando) $("k-zona").hidden = !!r.error; }); }
  }
  $("quien").onclick = abrirCuenta;
  $("k-volver").onclick = () => { enCuenta = false; arrancar(sesion); };
  $("f-clave").onsubmit = async ev => {
    ev.preventDefault();
    const nueva = $("k-nueva").value, b = $("k-guardar");
    if (!recuperando && !$("k-actual").value) return aviso("k-msg", "Escribe tu contraseña actual.", "error");
    if (nueva.length < 8) return aviso("k-msg", "La nueva necesita al menos 8 caracteres.", "error");
    if (nueva !== $("k-repite").value) return aviso("k-msg", "Las dos contraseñas nuevas no coinciden.", "error");
    b.disabled = true; aviso("k-msg", "Un momento…");
    try {
      if (!recuperando) {
        const { error } = await sb.auth.signInWithPassword({ email: sesion.user.email, password: $("k-actual").value });
        if (error) throw /invalid login/i.test(error.message) ? new Error("La contraseña actual no es correcta.") : error;
      }
      const { error } = await sb.auth.updateUser({ password: nueva });
      if (error) throw error;
      const venia = recuperando; recuperando = false;
      abrirCuenta(); aviso("k-msg", "Contraseña cambiada.", "ok");
      if (venia) $("quien").hidden = false;
    } catch (e) { aviso("k-msg", traducir(e), "error"); }
    b.disabled = false;
  };
  $("k-confirma").oninput = e => { $("k-borrar").disabled = e.target.value.trim().toUpperCase() !== "BORRAR"; };
  $("k-borrar").onclick = async () => {
    const b = $("k-borrar"); b.disabled = true; aviso("k-msg2", "Borrando…");
    try {
      const f = await sb.from("agentes").select("foto").eq("user_id", sesion.user.id).maybeSingle();
      const { error } = await sb.rpc("borrar_mi_cuenta");
      if (error) throw error;
      const ruta = f.data && rutaFoto(f.data.foto);
      if (ruta) await sb.storage.from("avatares").remove([ruta]).catch(() => {});
      fila = null; enCuenta = false;
      await sb.auth.signOut({ scope: "local" });
      msg("Tu cuenta se ha borrado. Tu agente desaparecerá de la clasificación en unos minutos.", "ok");
    } catch (e) { aviso("k-msg2", "No se pudo borrar: " + (e.message || e), "error"); b.disabled = false; }
  };

  // ------------------------------------------------------------ entrar / crear cuenta
  const CERRADO = { cerrado: "El registro está cerrado ahora mismo. Si ya tienes cuenta, puedes entrar.", lleno: "Ya no quedan plazas: se ha llegado al máximo de agentes. Si ya tienes cuenta, puedes entrar." };
  let registro = null;
  async function mirarRegistro() {
    const { data } = await sb.rpc("estado_registro");
    registro = data || null; pintarRegistro();
  }
  function pintarRegistro() {
    const no = modo === "registro" && registro && !registro.abierto;
    $("l-cerrado").hidden = !no; if (no) $("l-cerrado").textContent = CERRADO[registro.motivo] || CERRADO.cerrado;
    $("l-boton").disabled = !!no;
  }
  let modo = "entrar";
  const msg = (t, tipo = "") => { const m = $("l-msg"); m.textContent = t; m.className = "mensaje " + tipo; };
  document.querySelectorAll(".pestanas button").forEach(b => b.onclick = () => {
    modo = b.dataset.modo;
    document.querySelectorAll(".pestanas button").forEach(x => x.setAttribute("aria-selected", x === b));
    $("l-boton").textContent = modo === "entrar" ? "Entrar" : "Crear cuenta";
    $("l-clave").autocomplete = modo === "entrar" ? "current-password" : "new-password";
    $("l-pista").hidden = modo === "entrar"; $("l-olvido").hidden = modo !== "entrar"; msg("");
    $("l-acepto").hidden = modo === "entrar";
    pintarRegistro(); if (modo === "registro") mirarRegistro();
  });
  if (location.hash === "#registro") document.querySelector('.pestanas button[data-modo="registro"]').click();
  const traducir = e => {
    const t = (e && e.message) || String(e);
    if (/invalid login/i.test(t)) return "Correo o contraseña incorrectos.";
    if (/not confirmed/i.test(t)) return "Aún no has confirmado tu correo: abre el enlace que te enviamos.";
    if (/REGISTRO_CERRADO|database error saving new user/i.test(t)) return CERRADO[(registro || {}).motivo] || CERRADO.cerrado;
    if (/different from the old/i.test(t)) return "La nueva tiene que ser distinta de la actual.";
    if (/already registered|already exists/i.test(t)) return "Ese correo ya tiene cuenta: pulsa «Entrar».";
    if (/signups? not allowed|signup is disabled/i.test(t)) return "El registro está cerrado: de momento solo puede entrar el dueño de la web.";
    if (/email.*rate limit|over_email_send/i.test(t) || (e && e.code === "over_email_send_rate_limit"))
      return "Ahora mismo no podemos enviar más correos de confirmación. Tu solicitud no se ha perdido: vuelve a intentarlo en una hora y, si sigue fallando, escríbenos.";
    if (/rate limit|too many/i.test(t)) return "Demasiados intentos. Espera unos minutos.";
    if (/password/i.test(t) && /6|8|characters|weak/i.test(t)) return "La contraseña es demasiado corta o débil (mínimo 8 caracteres).";
    return t;
  };
  $("f-login").onsubmit = async ev => {
    ev.preventDefault();
    const email = $("l-correo").value.trim(), password = $("l-clave").value;
    if (!/^\S+@\S+\.\S+$/.test(email)) return msg("Escribe un correo válido.", "error");
    if (password.length < 8) return msg("La contraseña necesita al menos 8 caracteres.", "error");
    $("l-boton").disabled = true; msg("Un momento…");
    try {
      if (modo === "entrar") {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else {
        if (!$("l-acepto-check").checked) { $("l-boton").disabled = false; return msg("Para crear la cuenta tienes que aceptar la política de privacidad y las condiciones.", "error"); }
        const { data, error } = await sb.auth.signUp({ email, password, options: {
          emailRedirectTo: location.origin + location.pathname,
          data: { acepta_privacidad: new Date().toISOString().slice(0, 16).replace("T", " ") + " · v2" } } });
        if (error) throw error;
        if (!data.session) msg("¡Cuenta creada! Te hemos enviado un correo: abre el enlace para confirmarla y luego entra.", "ok");
      }
    } catch (e) { msg(traducir(e), "error"); }
    $("l-boton").disabled = false;
  };
  $("l-olvido").onclick = async () => {
    const email = $("l-correo").value.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) return msg("Escribe primero tu correo y vuelve a pulsar.", "error");
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    msg(error ? traducir(error) : "Si el correo existe, te llegará un enlace para cambiar la contraseña.", error ? "error" : "ok");
  };

  // ------------------------------------------------------------ configurador
  const perfDef = r => U.perfiles[r];
  const porDefecto = () => {
    const p = perfDef("moderado");
    return {
      version: 1, nombre: "", personalidad: "equilibrado", riesgo: "moderado", rentabilidad_mensual: p.rent_def,
      capital: 100000, mercados: ["sp500"], cripto: false, sectores: U.sectores.filter(s => s.por_defecto).map(s => s.id),
      horizonte: "meses", max_posicion_pct: p.max_pos_def, estilo: "mixto", efectivo_min_pct: p.efectivo_def,
    };
  };
  let c = porDefecto(), editando = false;
  const capDe = x => { const v = 1000 * Math.pow(1000, x / 100); const paso = v < 10000 ? 500 : v < 100000 ? 1000 : 5000; return Math.min(1e6, Math.max(1000, Math.round(v / paso) * paso)); };
  const xDe = cap => Math.round(Math.log(cap / 1000) / Math.log(1000) * 100);

  function chips(campo, opciones, unico, clase = "chip") {
    const caja = document.querySelector(`[data-campo="${campo}"]`);
    caja.innerHTML = "";
    opciones.forEach(o => {
      const b = document.createElement("button");
      b.type = "button"; b.className = clase; b.dataset.v = o.v; b.innerHTML = o.html;
      b.onclick = () => {
        if (unico) { c[campo] = campo === "cripto" ? o.v === "si" : o.v; if (campo === "riesgo") aplicarPerfil(o.v); }
        else { const s = new Set(c[campo]); s.has(o.v) ? s.delete(o.v) : s.add(o.v); c[campo] = [...s]; }
        pintarConfig();
      };
      caja.appendChild(b);
    });
  }
  chips("personalidad", Object.entries(U.personalidades).map(([v, n]) => ({ v, html: esc(n) })), true);
  chips("riesgo", Object.entries(U.perfiles).map(([v, p], i) => ({ v, html: `<span class="medidor">${[0, 1, 2, 3].map(k => `<i class="${k <= i ? "on" : ""}"></i>`).join("")}</span><b>${esc(p.nombre)}</b>${esc(p.texto)}` })), true, "tarjeta-op");
  chips("mercados", U.mercados.map(m => ({ v: m.id, html: `<span>${esc(m.nombre)}<small>${esc(m.texto)}</small></span>` })), false);
  chips("cripto", [{ v: "no", html: "No" }, { v: "si", html: "Sí, solo bitcoin" }], true, "");
  chips("sectores", U.sectores.map(s => ({ v: s.id, html: esc(s.nombre) })), false);
  chips("horizonte", Object.entries(U.horizontes).map(([v, n]) => ({ v, html: esc(n) })), true, "");
  chips("estilo", Object.entries(U.estilos).map(([v, n]) => ({ v, html: esc(n) })), true, "");

  function aplicarPerfil(r) {
    const p = perfDef(r);
    c.max_posicion_pct = p.max_pos_def; c.efectivo_min_pct = p.efectivo_def;
    if (r === "conservador") c.cripto = false;
  }
  const rangos = { "c-rent": "rentabilidad_mensual", "c-maxpos": "max_posicion_pct", "c-efectivo": "efectivo_min_pct" };
  Object.entries(rangos).forEach(([id, campo]) => $(id).oninput = e => { c[campo] = +e.target.value; pintarConfig(); });
  $("c-capital").oninput = e => { c.capital = capDe(+e.target.value); pintarConfig(); };
  $("c-nombre").oninput = e => { c.nombre = e.target.value; pintarConfig(false); };

  function relleno(inp) { const p = (inp.value - inp.min) / (inp.max - inp.min) * 100; inp.style.setProperty("--p", p + "%"); }
  function pintarConfig(sincronizarCampos = true) {
    const p = perfDef(c.riesgo);
    if (sincronizarCampos) {
      $("c-nombre").value = c.nombre;
      $("c-rent").value = c.rentabilidad_mensual; $("c-maxpos").value = c.max_posicion_pct;
      $("c-efectivo").value = c.efectivo_min_pct; $("c-capital").value = xDe(c.capital);
    }
    document.querySelectorAll("[data-campo]").forEach(caja => {
      const v = c[caja.dataset.campo];
      const val = caja.dataset.campo === "cripto" ? (v ? "si" : "no") : v;
      caja.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", Array.isArray(val) ? val.includes(b.dataset.v) : val === b.dataset.v));
    });
    document.querySelectorAll('[data-campo="cripto"] button').forEach(b => b.disabled = c.riesgo === "conservador" && b.dataset.v === "si");
    $("o-rent").textContent = num(c.rentabilidad_mensual) + " % al mes";
    $("o-rent").classList.toggle("fuera", c.rentabilidad_mensual > p.rent_max);
    $("o-capital").textContent = eur(c.capital);
    $("o-maxpos").textContent = c.max_posicion_pct + " %";
    $("o-maxpos").classList.toggle("fuera", c.max_posicion_pct > p.max_pos);
    $("o-efectivo").textContent = c.efectivo_min_pct + " %";
    $("o-efectivo").classList.toggle("fuera", c.efectivo_min_pct < p.efectivo_min);
    document.querySelectorAll("#f-config input[type=range]").forEach(relleno);
    $("c-capital").disabled = editando;

    const { err, av } = window.validarAgente(c, U);
    const caja = $("coherencia");
    const tecnicos = err.some(e => /pesar más|efectivo como colchón/.test(e));
    caja.innerHTML = err.map(e => `<p class="err">✕ <span>${esc(e)}</span></p>`).join("")
      + av.map(a => `<p class="av">• <span>${esc(a)}</span></p>`).join("")
      + (err.length ? "" : `<p class="ok">✓ <span>Todo encaja: tu agente está listo.</span></p>`)
      + (tecnicos ? `<p><button type="button" class="boton-texto arreglar" id="arreglar">Ajustar peso y efectivo a mi perfil</button></p>` : "");
    if (tecnicos) $("arreglar").onclick = () => { aplicarPerfil(c.riesgo); pintarConfig(); };
    $("c-crear").disabled = err.length > 0;
  }

  function abrirConfig(conf) {
    editando = !!conf;
    c = conf ? { ...porDefecto(), ...structuredClone(conf) } : porDefecto();
    delete c.stop_pct; c.cripto = Array.isArray(c.cripto) ? c.cripto.length > 0 : !!c.cripto;
    $("c-sello").textContent = editando ? "AJUSTES" : "PASO ÚNICO";
    $("c-titulo").textContent = editando ? `Cambia los parámetros de ${c.nombre}` : "Configura tu agente de IA";
    $("c-crear").textContent = editando ? "Guardar cambios" : "¡Vamos a ganar dinero!";
    $("c-cancelar").hidden = !editando;
    ver("v-config"); pintarConfig();
  }
  $("c-cancelar").onclick = () => fila ? panel() : null;
  $("c-crear").onclick = async () => {
    const { err } = window.validarAgente(c, U);
    if (err.length) return;
    const boton = $("c-crear"); boton.disabled = true; boton.textContent = "Guardando…";
    const conf = { ...c, nombre: c.nombre.trim(), version: 2 };
    delete conf.stop_pct;
    const r = fila
      ? await sb.from("agentes").update({ config: conf, actualizado: new Date().toISOString() }).eq("id", fila.id).select("id, config, creado, pausado, aprobado, foto").single()
      : await sb.from("agentes").insert({ config: conf }).select("id, config, creado, pausado, aprobado, foto").single();
    if (r.error) { alert(/AGENTES_AL_MAXIMO/.test(r.error.message) ? "Ya no quedan plazas: se ha llegado al máximo de agentes." : "No se pudo guardar: " + r.error.message); pintarConfig(); boton.textContent = fila ? "Guardar cambios" : "¡Vamos a ganar dinero!"; return; }
    fila = r.data; panel();
  };

  // ------------------------------------------------------------ panel del agente
  const json = async ruta => { try { const r = await fetch(`${ruta}?v=${Date.now()}`, { cache: "no-store" }); return r.ok ? r.json() : null; } catch { return null; } };
  const diaN = desde => {
    const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());
    return Math.round((Date.parse(hoy) - Date.parse(desde)) / 86400000) + 1;
  };
  const fCorta = f => new Date(f + "T12:00:00Z").toLocaleDateString("es-ES", { day: "numeric", month: "short" }).replace(".", "");

  let viendo = null;  // fila que se está viendo (la propia o, en administración, la de otro usuario)
  // ---------- Foto de perfil (Supabase Storage, carpeta avatares/<usuario>/) ----------
  function pintarFoto(url, nombre) {
    const c = $("p-foto");
    c.innerHTML = url ? `<img src="${esc(url)}" alt="Foto de ${esc(nombre)}">` : `<span>${esc((nombre || "?").trim().charAt(0).toUpperCase())}</span>`;
  }
  function recortar(file) {   // cuadrado de 256 px en JPEG, para que pese poco
    return new Promise((ok, mal) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const lado = Math.min(img.width, img.height), cv = document.createElement("canvas");
        cv.width = cv.height = 256;
        cv.getContext("2d").drawImage(img, (img.width - lado) / 2, (img.height - lado) / 2, lado, lado, 0, 0, 256, 256);
        URL.revokeObjectURL(url);
        cv.toBlob(b => b ? ok(b) : mal(new Error("No se pudo preparar la foto")), "image/jpeg", 0.85);
      };
      img.onerror = () => mal(new Error("Ese archivo no parece una imagen"));
      img.src = url;
    });
  }
  const rutaFoto = url => (url || "").split("/object/public/avatares/")[1];
  async function guardarFoto(url) {
    const antes = fila.foto;
    const { error } = await sb.from("agentes").update({ foto: url }).eq("id", fila.id);
    if (error) throw error;
    if (antes && rutaFoto(antes)) await sb.storage.from("avatares").remove([rutaFoto(antes)]);
    fila.foto = url; pintarFoto(url, fila.config.nombre); $("p-foto-quitar").hidden = !url;
    window.MI_FOTO = url; if (window.pintarRanking) window.pintarRanking();
  }
  // El botón es un <label> del campo de archivo: así el móvil (iPhone incluido) abre la galería sin trucos
  $("p-foto-btn").onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("p-foto-archivo").click(); } };
  $("p-foto-archivo").onchange = async e => {
    const file = e.target.files && e.target.files[0]; e.target.value = "";
    if (!file || !fila) return;
    const b = $("p-foto-btn"); b.style.pointerEvents = "none"; b.textContent = "Subiendo…";
    try {
      const blob = await recortar(file);
      const ruta = `${sesion.user.id}/foto-${Date.now()}.jpg`;
      const up = await sb.storage.from("avatares").upload(ruta, blob, { contentType: "image/jpeg", upsert: false });
      if (up.error) throw up.error;
      await guardarFoto(sb.storage.from("avatares").getPublicUrl(ruta).data.publicUrl);
    } catch (err) { alert("No se pudo subir la foto: " + (err.message || err)); }
    b.style.pointerEvents = ""; b.textContent = "Cambiar foto";
  };
  $("p-foto-quitar").onclick = async () => {
    if (!confirm("¿Quitar tu foto de perfil?")) return;
    try { await guardarFoto(null); } catch (err) { alert("No se pudo quitar: " + (err.message || err)); }
  };

  // Pestañas del panel: «Mi agente» y «Ranking»
  // Pestañas del panel: «Mi agente», «Duelo» y «Ranking»
  let datosDuelo = null;
  function pestanaPanel(cual) {
    if (!["agente", "duelo", "ranking"].includes(cual)) cual = "agente";
    for (const k of ["agente", "duelo", "ranking"]) {
      $("p-vista-" + k).hidden = k !== cual; $("t-" + k).setAttribute("aria-selected", String(k === cual));
    }
    const h = cual === "agente" ? "" : "#" + cual;
    if (location.hash !== h) history.replaceState(null, "", h || location.pathname);
    if (cual === "duelo") {
      if (datosDuelo && window.Duelo) window.Duelo.preparar(datosDuelo);
      else $("p-vista-duelo").innerHTML = `<div class="panel"><p class="discreto">El duelo se abre cuando tu agente tenga su cartera montada.</p></div>`;
    }
  }
  $("t-agente").onclick = () => pestanaPanel("agente");
  $("t-duelo").onclick = () => pestanaPanel("duelo");
  $("t-ranking").onclick = () => pestanaPanel("ranking");
  // Su puesto en la clasificación, en la propia pestaña
  async function miPuesto(f) {
    $("t-puesto").textContent = ""; $("t-puesto-texto").textContent = "";
    try {
      const r = await (await fetch("data/ranking.json?t=" + Date.now(), { cache: "no-cache" })).json();
      const lista = (r.agentes || []).slice().sort((a, b) => b.vs_sp_pts - a.vs_sp_pts);
      const nombre = ((f && f.config && f.config.nombre) || "").trim();
      window.MI_AGENTE = nombre; window.MI_FOTO = (f && f === fila && f.foto) || window.MI_FOTO; if (window.pintarRanking) window.pintarRanking();
      const i = lista.findIndex(a => a.tipo === "personal" && (a.nombre || "").trim() === nombre);
      if (i < 0) { $("t-puesto-texto").textContent = "Tu agente aparecerá aquí tras su primera revisión con Wall Street abierto."; return; }
      $("t-puesto").textContent = `· ${i + 1}.º`;
      $("t-puesto-texto").textContent = `${nombre} va ${i + 1}.º de ${lista.length}.`;
    } catch (e) { /* sin clasificación todavía */ }
  }

  async function panel(f = fila) {
    viendo = f;
    ver("v-panel"); datosDuelo = null; pestanaPanel(location.hash.slice(1)); miPuesto(f);
    const ajeno = f !== fila;
    $("p-editar").hidden = ajeno; $("p-volver-admin").hidden = !ajeno;
    $("p-pausado").hidden = !f.pausado;
    $("p-pendiente").hidden = f.aprobado !== false;
    const conf = f.config, p = perfDef(conf.riesgo);
    const base = `data/agentes/${f.id}/`;
    const [est, notas, ords] = await Promise.all([json(base + "estado.json"), json(base + "notas.json"), json(base + "ordenes.json")]);
    const inicio = (est && est.inicio.fecha) || (f.creado || "").slice(0, 10);
    $("p-nombre").textContent = conf.nombre;
    pintarFoto(f.foto, conf.nombre);
    $("p-foto-btn").hidden = ajeno; $("p-foto-quitar").hidden = ajeno || !f.foto;
    $("p-perfil").textContent = `Perfil ${p.nombre.toLowerCase()} · objetivo ${num(conf.rentabilidad_mensual)} % al mes · horizonte ${U.horizontes[conf.horizonte].toLowerCase()}`;
    $("p-dia").textContent = `Día ${Math.max(1, diaN(inicio))}`;
    $("p-desde").innerHTML = `invirtiendo desde el <b>${esc(new Date(inicio + "T12:00:00Z").toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" }).replace(".", ""))}</b>`;
    clearInterval(refresco); refresco = setInterval(() => viendo && !$("v-panel").hidden && panel(viendo), 5 * 60000);

    if (!est && f.aprobado === false) {
      $("p-preparando").hidden = true; $("p-datos").hidden = true;
      return;
    }
    if (!est) {
      $("p-preparando").hidden = false; $("p-datos").hidden = true;
      $("p-prep-texto").textContent = pastillaMercado()
        ? "Tu agente está guardado. El robot montará tu cartera en su próxima revisión (como mucho en 15 minutos) y comprará al precio real de ese momento."
        : "Tu agente está guardado. El robot montará tu cartera en la próxima apertura de Wall Street (de lunes a viernes, a las 15:30) y comprará al precio real de ese momento.";
      return;
    }
    $("p-preparando").hidden = true; $("p-datos").hidden = false;
    datosDuelo = { sb, f, est, propio: !ajeno, U };   // su propio duelo lo juega cualquiera, también un administrador de solo lectura
    if (!$("p-vista-duelo").hidden && window.Duelo) window.Duelo.preparar(datosDuelo);
    else if (window.Duelo && datosDuelo.propio) setTimeout(() => window.Duelo.novedad(datosDuelo, () => { pestanaPanel("duelo"); scrollTo({ top: 0, behavior: "smooth" }); }), 900);
    const cap = est.inicio.capital, fx = est.eurusd_actual || 1;
    const h = est.historial || [];
    const valor = h.length ? h[h.length - 1].valor : est.efectivo + est.posiciones.reduce((s, x) => s + x.acciones * x.precio_actual / fx, 0);
    const bench = h.length ? h[h.length - 1].benchmark : cap;
    const r = (valor / cap - 1) * 100, rb = (bench / cap - 1) * 100;
    $("p-valor").textContent = eur(valor, 2);
    $("p-var").innerHTML = `<span class="${r >= 0 ? "sube" : "baja"}">${r >= 0 ? "+" : "−"}${eur(Math.abs(valor - cap), 2)} (${pct(r)}) desde el inicio</span>`;
    const dif = r - rb;
    $("p-vs").innerHTML = `<span class="${dif >= 0 ? "sube" : "baja"}">${dif >= 0 ? "+" : "−"}${num(Math.abs(dif), 2)} pts</span>`;
    $("p-meta").textContent = `S&P 500: ${pct(rb)} · tu meta: +${num(conf.rentabilidad_mensual)} % al mes`;

    // Gráfica: tu agente frente al S&P 500
    const serie = est.serie || [];
    $("p-sin-grafica").hidden = serie.length > 1; $("p-grafica").parentElement.hidden = serie.length <= 1;
    if (serie.length > 1 && window.Chart) {
      const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
      const etq = serie.map(x => { const [f, hh] = x[0].split(" "); return `${fCorta(f)} ${hh === "cierre" ? "· cierre" : hh}`; });
      const ticks = serie.map((x, i) => i === 0 || serie[i - 1][0].slice(0, 10) !== x[0].slice(0, 10) ? fCorta(x[0].slice(0, 10)) : "");
      const datos = { labels: etq, datasets: [
        { label: conf.nombre, data: serie.map(x => x[1]), borderColor: css("--cobalto"), backgroundColor: "rgba(43,61,255,.08)", fill: "origin", borderWidth: 2.5, pointRadius: 0, tension: .25 },
        { label: "S&P 500 (en euros)", data: serie.map(x => x[2]), borderColor: css("--rival"), borderDash: [5, 4], borderWidth: 1.5, pointRadius: 0, tension: .25, fill: false },
      ] };
      if (grafica) grafica.destroy();
      grafica = new Chart($("p-grafica"), { type: "line", data: datos, options: {
        responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: "index", intersect: false },
        plugins: { legend: { labels: { boxWidth: 14, color: css("--tinta-2") } }, tooltip: { callbacks: { label: ctx => `${ctx.dataset.label}: ${eur(ctx.parsed.y, 2)}` } } },
        scales: {
          x: { grid: { display: false }, ticks: { autoSkip: false, maxRotation: 0, color: css("--tinta-3"), callback: (v, i) => ticks[i] } },
          y: { position: "right", grid: { color: css("--rejilla") }, ticks: { color: css("--tinta-3"), callback: v => num(v / 1000, 1) + "k" } },
        } } });
    }

    // Órdenes preparadas
    const pend = (ords && ords.pendientes) || [];
    $("p-pend-sec").hidden = !pend.length;
    $("p-pendientes").innerHTML = pend.map(o => `<li><span class="t">${o.tipo === "COMPRA" ? "Comprar" : "Vender"} ${esc(o.nombre || o.ticker)}</span>
      <span class="d">${o.importe ? eur(o.importe) : esc(o.acciones || "")}</span><span class="s">${esc(o.ticker)} · ${esc(o.sector || o.estrategia || "")}</span><span></span>
      ${o.motivo && o.motivo.length ? `<p class="motivo">${esc(o.motivo.join(" "))}</p>` : ""}</li>`).join("");

    // Cartera
    const pos = est.posiciones || [];
    $("p-posiciones").innerHTML = pos.length ? pos.map(x => {
      const v = x.acciones * x.precio_actual / fx;
      const coste = x.coste_eur || x.acciones * (x.precio_medio_eur || x.precio_medio / fx);
      return { x, v, euros: v - coste, g: coste ? (v / coste - 1) * 100 : 0 };
    }).sort((a, b) => b.v - a.v).map(({ x, v, euros, g }) => {
      const sube = g >= 0, signo = euros >= 0 ? "+" : "−";
      return `<li><span class="t">${esc(x.nombre)}</span><span class="d">${eur(v)}</span>
        <span class="s">${esc(x.ticker)} · ${esc(x.sector)} · stop ${x.stop_pct} %</span>
        <span class="s d gan ${sube ? "sube" : "baja"}"><b>${sube ? "▲" : "▼"} ${pct(g)}</b> (${signo}${eur(Math.abs(euros), Math.abs(euros) < 100 ? 2 : 0)})</span></li>`;
    }).join("") : `<li><span class="s">Todavía sin inversiones.</span></li>`;
    $("p-efectivo").textContent = `Efectivo: ${eur(est.efectivo, 2)} · comisiones pagadas: ${eur(est.comisiones || 0, 0)}`;

    // Diario
    const diario = ((notas && notas.diario) || []).slice().reverse().slice(0, 10);
    $("p-diario").innerHTML = diario.length ? diario.map(d => `<div class="entrada-diario"><span class="discreto">${esc(fCorta(d.fecha))}</span>
      <h3>${esc(d.titulo)}</h3><p>${esc(d.nota)}</p></div>`).join("") : `<p class="discreto">Aún no ha escrito nada.</p>`;

    // Operaciones
    const ops = (est.operaciones || []).slice().reverse().slice(0, 20);
    $("p-ops").innerHTML = ops.length ? ops.map(o => `<li><span class="t">${o.tipo === "COMPRA" ? "Compra" : "Venta"} ${esc(o.nombre || o.ticker)}</span>
      <span class="d">${eur(o.importe, 0)}</span><span class="s">${esc(o.fecha)} ${esc(o.hora || "")} · ${num(o.acciones, 4)} a ${num(o.precio, 2)} $</span>
      <span class="s d">${o.resultado != null ? `<span class="${o.resultado >= 0 ? "sube" : "baja"}">${o.resultado >= 0 ? "+" : "−"}${eur(Math.abs(o.resultado), 0)}</span>` : ""}</span></li>`).join("")
      : `<li><span class="s">Sin operaciones todavía.</span></li>`;
  }
  $("p-editar").onclick = () => abrirConfig(fila.config);
  $("p-volver-admin").onclick = () => admin();

  // ------------------------------------------------------------ administración
  const hace = iso => {
    if (!iso) return "nunca";
    const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (min < 2) return "ahora mismo";
    if (min < 60) return `hace ${min} min`;
    const h = Math.round(min / 60); if (h < 24) return `hace ${h} h`;
    const d = Math.round(h / 24); return d === 1 ? "ayer" : `hace ${d} días`;
  };
  const fecha = iso => iso ? new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(".", "") : "—";
  const FEAS = /(puta|puto|mierda|polla|co[ñn]o|cabr[oó]n|gilipollas|subnormal|maric[oó]n|nazi|hitler|follar|http|www\.|@)/i;
  let filtro = "todos", usuarios = [], ajustes = null, buscar = "";
  $("a-buscar").oninput = e => { buscar = e.target.value.trim().toLowerCase(); pintarAdmin(); };
  const nomUsuario = u => u.email || (u.config ? `Dueño de «${u.config.nombre}»` : "Usuario sin agente");
  document.querySelectorAll("#a-filtros button").forEach(b => b.onclick = () => {
    filtro = b.dataset.f; document.querySelectorAll("#a-filtros button").forEach(x => x.setAttribute("aria-selected", x === b)); pintarAdmin();
  });
  $("ir-admin").onclick = () => admin();
  $("a-recargar").onclick = () => admin();
  $("a-mio").onclick = () => fila ? panel() : abrirConfig(null);

  // ---------------------------------------------------------------- Botón «Poner todo en marcha» (solo la administradora principal)
  let todoTic = null;
  async function botonTodo() {
    $("a-todo").hidden = !esAdmin || soloLectura;
    if ($("a-todo").hidden) return;
    $("a-todo-btn").onclick = pedirTodo;
    await estadoTodo();
  }
  const hora = iso => iso ? new Date(iso).toLocaleString("es-ES", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
  async function estadoTodo() {
    const { data, error } = await sb.from("peticiones_actualizar").select("id, estado, resumen, creada, terminada").order("id", { ascending: false }).limit(1);
    const caja = $("a-todo-estado"), p = (data || [])[0];
    clearTimeout(todoTic);
    if (error) { caja.innerHTML = `<p class="mensaje error">${esc(error.message)}</p>`; return; }
    const ocupado = p && (p.estado === "pendiente" || p.estado === "en_marcha");
    $("a-todo-btn").disabled = ocupado;
    $("a-todo").classList.toggle("girando", !!ocupado);
    if (!p) { caja.innerHTML = `<p class="discreto">Úsalo si ves que algo no se actualiza. Con la bolsa abierta también actualiza los precios.</p>`; return; }
    if (p.estado === "pendiente") caja.innerHTML = `<p class="discreto">⏳ Pedido ${hora(p.creada)}. El robot lo recoge en 1 minuto (o en unos 10 si estaba parado).</p>`;
    else if (p.estado === "en_marcha") caja.innerHTML = `<p class="discreto">⚙️ En marcha… suele tardar entre 2 y 10 minutos (más si tiene que recalcular el oráculo).</p>`;
    else caja.innerHTML = `<p class="discreto">${p.estado === "hecha" ? "✅ Última actualización" : "⚠️ La última actualización tuvo problemas"}: ${hora(p.terminada || p.creada)}</p>
      <ul class="todo-hecho">${(p.resumen || "").split("\n").filter(Boolean).map(l => `<li>${esc(l)}</li>`).join("")}</ul>`;
    if (ocupado && !$("v-admin").hidden) todoTic = setTimeout(estadoTodo, 10000);
  }
  async function pedirTodo() {
    $("a-todo-btn").disabled = true;
    const { error } = await sb.from("peticiones_actualizar").insert({ user_id: sesion.user.id });
    if (error) { $("a-todo-estado").innerHTML = `<p class="mensaje error">${esc(/en marcha/.test(error.message) ? "Ya hay una actualización en marcha: espera a que termine." : error.message)}</p>`; $("a-todo-btn").disabled = false; return; }
    await estadoTodo();
  }

  async function admin() {
    if (!esAdmin) return;
    ver("v-admin"); clearInterval(refresco);
    $("a-quien").textContent = soloLectura ? "Acceso de solo lectura: no puedes cambiar nada y los correos están ocultos." : "Solo tú y los administradores que nombres veis esta página.";
    $("a-lista").innerHTML = `<p class="discreto">Cargando usuarios…</p>`;
    const { data, error } = await sb.rpc("admin_usuarios");
    if (error) { $("a-lista").innerHTML = `<p class="mensaje error">${esc(error.message)}</p>`; return; }
    usuarios = data || [];
    if (soloLectura) usuarios.forEach(u => u.email = null);
    botonTodo();
    sistema();
    const [aj, hi] = await Promise.all([sb.from("ajustes").select("*").eq("id", 1).maybeSingle(), sb.from("historial").select("cuando, quien, accion, detalle").order("id", { ascending: false }).limit(60)]);
    ajustes = aj.data || null; pintarAjustes(); document.querySelectorAll("[data-borrar]").forEach(b => b.hidden = !ajustes); pintarHistorial(hi.data || []);
    await Promise.all(usuarios.filter(u => u.agente_id).map(async u => {
      const b = `data/agentes/${u.agente_id}/`;
      [u.est, u.ords] = await Promise.all([json(b + "estado.json"), json(b + "ordenes.json")]);
    }));
    $("a-hora").textContent = "Datos de " + new Date().toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" }) + ".";
    pintarAdmin();
  }

  // ---------- Estado del sistema: datos publicados + tareas de GitHub ----------
  async function sistema() {
    const REPO = "https://api.github.com/repos/Jia-Lo/angry-buffett/actions/workflows/";
    const tareas = { robot: "Robot", cerebro: "Cerebro", oraculo: "Oráculo", archivero: "Archivero" };
    const runs = async w => { try { const r = await fetch(`${REPO}${w}.yml/runs?per_page=8`); return r.ok ? (await r.json()).workflow_runs : null; } catch { return null; } };
    const [est, not, sim, orc, ...R] = await Promise.all([json("data/estado.json"), json("data/noticias.json"), json("data/cerebro/simulacion.json"), json("data/oraculo/cerebro.json"), ...Object.keys(tareas).map(runs)]);
    const abierto = pastillaMercado(), min = est ? (Date.now() - Date.parse(est.actualizado)) / 60000 : Infinity;
    const vivo = R[0] && R[0].some(x => ["in_progress", "queued", "pending", "waiting"].includes(x.status));
    const filas = [];
    const pon = (ok, t, d) => filas.push(`<li class="${ok === true ? "ok" : ok === false ? "mal" : "duda"}"><b>${t}</b><span>${d}</span></li>`);
    const parado = abierto && min > 40;
    pon(!est || parado || (R[0] && !vivo) ? false : true, "Robot de mercado", `Última revisión ${est ? hace(est.actualizado) : "desconocida"}. ` + (parado ? "Debería revisar cada 15 minutos: puede estar parado, o hoy es festivo." : R[0] ? (vivo ? "Encendido." : "Apagado: la sesión de noche lo despierta.") : "No se pudo preguntar a GitHub si está encendido."));
    const tarde = est && not && not.fecha < est.ultimo_cierre_ny && min > 180;
    pon(not ? !tarde : false, "Sesión de noche de la IA", not ? `La última fue la del ${fCorta(not.fecha)}.${tarde ? " Falta la de la última sesión de bolsa." : ""}` : "Sin datos.");
    const deTarea = i => { const u = (R[i] || []).find(x => x.status === "completed" && x.conclusion !== "cancelled"); return u ? u.conclusion === "success" : null; };
    pon(sim ? deTarea(1) ?? true : false, "Cerebro", sim ? `Última simulación: ${esc(fCorta(sim.generado.slice(0, 10)))} a las ${esc(sim.generado.slice(11))}.` : "Sin datos.");
    pon(orc ? deTarea(2) ?? true : false, "Equipo de IAs", orc ? `Últimas predicciones: ${esc(fCorta(orc.fecha))}.` : "Sin datos.");
    const fallos = R.flatMap((l, i) => (l || []).filter(x => x.conclusion === "failure" || x.conclusion === "timed_out").map(x => ({ n: Object.values(tareas)[i], x })))
      .filter(f => Date.now() - Date.parse(f.x.created_at) < 7 * 864e5).sort((a, b) => Date.parse(b.x.created_at) - Date.parse(a.x.created_at));
    if (R.every(l => !l)) pon(null, "Errores", "GitHub no responde ahora mismo. Prueba en unos minutos.");
    else pon(fallos.length ? null : true, "Errores de la última semana", fallos.length ? `${fallos.length}. El último, ${hace(fallos[0].x.created_at)}: ${fallos[0].n}. <a href="${esc(fallos[0].x.html_url)}" target="_blank" rel="noopener">Ver qué pasó</a>` : "Ninguno.");
    $("a-sistema").innerHTML = `<ul class="sistema">${filas.join("")}</ul>`;
  }

  // ---------- Parada de emergencia y registro ----------
  async function guardarAjustes(cambio) {
    const { data, error } = await sb.from("ajustes").update(cambio).eq("id", 1).select("*").maybeSingle();
    if (error || !data) { alert("No se pudo guardar" + (error ? ": " + error.message : ".")); pintarAjustes(); return; }
    ajustes = data; pintarAjustes();
    const hi = await sb.from("historial").select("cuando, quien, accion, detalle").order("id", { ascending: false }).limit(60);
    pintarHistorial(hi.data || []);
  }
  function pintarAjustes() {
    const a = ajustes, em = $("a-emergencia"), re = $("a-registro");
    em.hidden = re.hidden = !a; if (!a) return;
    em.classList.toggle("activa", a.compras_pausadas);
    em.innerHTML = `<h2>${a.compras_pausadas ? "Compras paradas" : "Parada de emergencia"}</h2>
      <p class="discreto">${a.compras_pausadas ? "Nadie está comprando. Las ventas de protección siguen funcionando y las compras en cola esperan (caducan a los 5 días)." : "Para las compras de todas las carteras: Little Warren, Angry Buffett y los agentes. Las ventas de protección siguen funcionando."}</p>
      ${soloLectura ? "" : `<button type="button" class="boton-parada" id="a-parar">${a.compras_pausadas ? "Reanudar las compras" : "Parar todas las compras"}</button>`}`;
    if (!soloLectura) $("a-parar").onclick = () => {
      const parar = !a.compras_pausadas;
      if (confirm(parar ? "¿Parar todas las compras de todas las carteras?" : "¿Reanudar las compras? Las que estén en cola se harán en la próxima revisión con la bolsa abierta.")) guardarAjustes({ compras_pausadas: parar });
    };
    const total = usuarios.filter(u => u.agente_id).length, lleno = total >= a.max_agentes;
    re.innerHTML = `<h2>Registro de usuarios</h2>
      <label class="interruptor"><input type="checkbox" id="a-abierto" ${a.registro_abierto ? "checked" : ""} ${soloLectura ? "disabled" : ""}><span class="pista"></span><span><b>${!a.registro_abierto ? "Cerrado" : lleno ? "Lleno" : "Abierto"}</b> <small>${!a.registro_abierto ? "(nadie puede crear cuentas nuevas)" : lleno ? "(sube el máximo para admitir más)" : "(cualquiera puede crear su cuenta)"}</small></span></label>
      <form class="tope" id="a-tope"><label>Máximo de agentes<input type="number" id="a-max" min="1" max="1000" value="${a.max_agentes}" ${soloLectura ? "disabled" : ""}></label>${soloLectura ? "" : `<button type="submit" class="boton-peq">Guardar</button>`}<span class="discreto">Ahora hay ${total}.</span></form>`;
    $("a-abierto").onchange = e => guardarAjustes({ registro_abierto: e.target.checked });
    $("a-tope").onsubmit = e => {
      e.preventDefault(); const v = Math.round(+$("a-max").value);
      if (!(v >= 1 && v <= 1000)) return alert("El máximo tiene que estar entre 1 y 1.000.");
      guardarAjustes({ max_agentes: v });
    };
  }
  function pintarHistorial(l) {
    $("a-historial").innerHTML = l.length ? `<ul class="lista">${l.map(x => `<li><span class="t">${esc(x.accion)}</span><span class="d s">${fecha(x.cuando)}</span><span class="s">${esc([x.detalle, x.quien].filter(Boolean).join(" · "))}</span></li>`).join("")}</ul>`
      : `<p class="discreto">Aún no hay cambios apuntados.</p>`;
  }

  function rendimiento(u) {
    const e = u.est; if (!e) return null;
    const h = e.historial || [], cap = e.inicio.capital;
    const valor = h.length ? h[h.length - 1].valor : e.efectivo;
    return { valor, r: (valor / cap - 1) * 100, ops: (e.operaciones || []).length, ultima: (e.operaciones || []).slice(-1)[0] };
  }

  // Pesos de cada valor en la cartera (posiciones + compras pendientes), para medir parecidos
  function pesos(u) {
    const w = {}, e = u.est || {}, fx = e.eurusd_actual || 1;
    (e.posiciones || []).forEach(x => w[x.ticker] = (w[x.ticker] || 0) + x.acciones * x.precio_actual / fx);
    ((u.ords && u.ords.pendientes) || []).filter(o => o.tipo === "COMPRA" && o.importe).forEach(o => w[o.ticker] = (w[o.ticker] || 0) + o.importe);
    const t = Object.values(w).reduce((a, b) => a + b, 0);
    if (!t) return null;
    Object.keys(w).forEach(k => w[k] /= t);
    return w;
  }
  function originalidad(u, conAg) {
    const a = pesos(u); if (!a) return null;
    let peor = { sim: 0, nombre: "" };
    conAg.forEach(o => {
      if (o === u) return;
      const b = pesos(o); if (!b) return;
      const sim = Object.keys(a).reduce((s, k) => s + (b[k] ? Math.min(a[k], b[k]) : 0), 0);
      if (sim > peor.sim) peor = { sim, nombre: o.config.nombre };
    });
    return { orig: (1 - peor.sim) * 100, parecido: peor.sim * 100, con: peor.nombre };
  }

  function pintarAdmin() {
    const conAg = usuarios.filter(u => u.agente_id);
    const sinConf = usuarios.filter(u => !u.confirmado);
    const activos7 = usuarios.filter(u => u.ultimo_acceso && Date.now() - Date.parse(u.ultimo_acceso) < 7 * 864e5);
    const capital = conAg.reduce((s, u) => s + (+u.config.capital || 0), 0);
    $("a-kpis").innerHTML = [
      [usuarios.length, "usuarios"], [conAg.length, "con agente"], [sinConf.length, "sin confirmar"],
      [activos7.length, "activos 7 días"], [eur(capital), "capital virtual"],
    ].map(([n, t]) => `<div class="kpi"><b>${esc(n)}</b><span>${t}</span></div>`).join("");

    // Avisos: lo que conviene mirar
    const av = [];
    usuarios.forEach(u => {
      const quien = esc(nomUsuario(u));
      if (!u.confirmado && Date.now() - Date.parse(u.alta) > 864e5) av.push(["⏳", `${quien} se registró ${hace(u.alta)} y no ha confirmado el correo.`]);
      if (!u.agente_id) return;
      const c = u.config, rr = rendimiento(u);
      if (FEAS.test(c.nombre || "")) av.push(["🚩", `${quien} ha llamado a su agente «${esc(c.nombre)}».`, true]);
      if (u.cambios >= 5) av.push(["🔁", `${quien} ha cambiado los parámetros ${u.cambios} veces.`, u.cambios >= 10]);
      if (+c.capital >= 500000) av.push(["💰", `${quien} ha puesto ${eur(c.capital)} de capital virtual.`]);
      if (rr && rr.r <= -15) av.push(["📉", `«${esc(c.nombre)}» (${quien}) pierde un ${num(Math.abs(rr.r))} %.`, true]);
      if (u.pausado) av.push(["⏸", `«${esc(c.nombre)}» (${quien}) está en pausa.`]);
      if (u.aprobado === false) av.push(["🕓", `«${esc(c.nombre)}» (${quien}) espera que lo actives.`, true]);
      const og = originalidad(u, conAg);
      if (og && og.parecido > 60) av.push(["👯", `«${esc(c.nombre)}» se parece un ${num(og.parecido, 0)} % a «${esc(og.con)}». Puede ser normal: la regla de oro es la rentabilidad.`]);
    });
    const hoy = usuarios.filter(u => Date.now() - Date.parse(u.alta) < 864e5).length;
    if (hoy) av.unshift(["👋", `${hoy} ${hoy === 1 ? "usuario nuevo" : "usuarios nuevos"} en las últimas 24 h.`]);
    $("a-avisos").innerHTML = av.length ? av.map(([i, t, rojo]) => `<p class="aviso${rojo ? " rojo" : ""}"><i>${i}</i><span>${t}</span></p>`).join("")
      : `<p class="discreto">Todo en orden.</p>`;

    const lista = usuarios.filter(u => filtro === "todos" || (filtro === "activos" && u.agente_id) || (filtro === "sin" && !u.agente_id) || (filtro === "pausados" && u.pausado))
      .filter(u => !buscar || `${u.email || ""} ${(u.config && u.config.nombre) || ""}`.toLowerCase().includes(buscar));
    const nombreDe = (arr, ids) => ids.map(id => (arr.find(x => x.id === id) || {}).nombre || id);
    const espera = u => u.agente_id && u.aprobado === false;
    const ficha = u => {
      const estado = !u.confirmado ? ["Sin confirmar", ""] : !u.agente_id ? ["Sin agente", ""] : u.aprobado === false ? ["Pendiente de activar", "mal"] : u.pausado ? ["En pausa", "mal"] : ["Activo", "ok"];
      let ag = "";
      if (u.agente_id) {
        const c = u.config, p = perfDef(c.riesgo), rr = rendimiento(u);
        const excl = U.sectores.filter(s => !(c.sectores || []).includes(s.id)).map(s => s.nombre);
        const pend = (u.ords && u.ords.pendientes || []).length;
        ag = `<div class="u-agente"><h3>${esc(c.nombre)}</h3>
            <span class="u-num">${rr ? `${eur(rr.valor)} <span class="${rr.r >= 0 ? "sube" : "baja"}">${pct(rr.r)}</span>` : `<span class="discreto">sin cartera aún</span>`}</span>
            <span class="u-meta">Perfil ${esc(p ? p.nombre.toLowerCase() : c.riesgo)} · objetivo ${num(c.rentabilidad_mensual)} % al mes · capital ${eur(c.capital)}</span>
            <span class="u-meta u-num">${rr ? `${rr.ops} operaciones${rr.ultima ? ` · última ${esc(rr.ultima.fecha.slice(5).split("-").reverse().join("/"))}` : ""}` : ""}${pend ? ` · ${pend} pendientes` : ""}</span></div>
          <div class="u-params">
            ${nombreDe(U.mercados, c.mercados || []).map(n => `<span>${esc(n)}</span>`).join("")}
            ${(Array.isArray(c.cripto) ? c.cripto.length : c.cripto) ? `<span>₿ Cripto: sí</span>` : ""}
            <span>${esc(U.horizontes[c.horizonte] || "")}</span><span>${esc(U.estilos[c.estilo] || "")}</span>
            <span>máx. ${c.max_posicion_pct} % por valor</span><span>efectivo ≥ ${c.efectivo_min_pct} %</span>
            <span>${esc(U.personalidades[c.personalidad] || "")}</span>
            ${excl.length ? `<span>sin: ${esc(excl.join(", "))}</span>` : ""}
          </div>
          ${(() => { const og = originalidad(u, conAg), adn = u.est && u.est.agente && u.est.agente.adn;
            return og || adn ? `<p class="u-meta">${adn ? `ADN: ${esc(adn.texto)}` : ""}${og && adn ? " · " : ""}${og ? `Originalidad <b class="${og.parecido > 60 ? "baja" : "sube"}">${num(og.orig, 0)} %</b>${og.con ? ` · se parece más a «${esc(og.con)}»` : ""}` : ""}</p>` : ""; })()}
          <p class="u-meta">Agente creado ${fecha(u.agente_creado)} · parámetros cambiados ${u.cambios} ${u.cambios === 1 ? "vez" : "veces"}${u.cambios ? ` (último cambio ${hace(u.agente_editado)})` : ""}</p>
          <div class="u-acciones">
            <button type="button" class="boton-peq" data-ver="${u.agente_id}">Ver su panel</button>
          </div>
          ${soloLectura ? "" : `<label class="interruptor interruptor-activar"><input type="checkbox" data-aprobar="${u.agente_id}" ${u.aprobado === false ? "" : "checked"}><span class="pista"></span><span><b>Agente activado</b> <small>${u.aprobado === false ? "(apagado: el robot no le crea cartera)" : "(el robot le gestiona la cartera)"}</small></span></label>`}
          <div class="u-acciones">
            ${!soloLectura && u.foto ? `<button type="button" class="boton-peq" data-quitar-foto="${u.agente_id}">Quitar foto</button>` : ""}
            ${soloLectura || u.aprobado === false ? "" : `<button type="button" class="boton-peq ${u.pausado ? "" : "peligro"}" data-pausa="${u.agente_id}" data-valor="${!u.pausado}">${u.pausado ? "▶ Reanudar agente" : "⏸ Pausar agente"}</button>`}
          </div>`;
      }
      return `<article class="usuario${u.pausado ? " pausado" : ""}">
        <div class="u-cab">${u.foto ? `<img class="u-foto" src="${esc(u.foto)}" alt="">` : ""}<span class="u-correo">${esc(u.email || "Correo oculto")}</span>${u.rol === "total" ? `<span class="chip-estado ok">Administradora</span>` : u.rol === "lector" ? `<span class="chip-estado">👁 Admin solo lectura</span>` : ""}<span class="chip-estado ${estado[1]}">${estado[0]}</span></div>
        <p class="u-meta" style="margin:0">Alta ${fecha(u.alta)} · último acceso ${hace(u.ultimo_acceso)} · ${u.privacidad ? `privacidad aceptada (${esc(u.privacidad)})` : `<span class="baja">privacidad no aceptada (cuenta anterior)</span>`}</p>${ag}
        ${!soloLectura && u.rol !== "total" ? `<label class="interruptor"><input type="checkbox" data-lector="${u.user_id}" ${u.rol === "lector" ? "checked" : ""}><span class="pista"></span><span>Administrador de solo lectura <small>(no ve correos ni puede cambiar nada)</small></span></label>
          <div class="u-acciones"><button type="button" class="boton-peq peligro" data-borrar="${u.user_id}" ${ajustes ? "" : "hidden"}>Borrar usuario</button></div>` : ""}</article>`;
    };
    // Los pendientes de activar van arriba del todo, no mezclados en la lista
    const pendientes = usuarios.filter(espera), resto = lista.filter(u => !espera(u));
    $("a-pend-sec").hidden = !pendientes.length; $("a-pend").innerHTML = pendientes.map(ficha).join("");
    $("a-lista").innerHTML = resto.length ? resto.map(ficha).join("") : `<p class="discreto">${buscar ? "Nadie coincide con la búsqueda." : "No hay usuarios en este filtro."}</p>`;

    document.querySelectorAll("[data-borrar]").forEach(b => b.onclick = async () => {
      const u = usuarios.find(x => x.user_id === b.dataset.borrar);
      const t = prompt(`Vas a borrar para siempre a ${nomUsuario(u)}${u.config ? `, con su agente «${u.config.nombre}» y su cartera` : ""}. No se puede deshacer.\n\nEscribe BORRAR para confirmarlo:`);
      if ((t || "").trim().toUpperCase() !== "BORRAR") return;
      b.disabled = true;
      const { error } = await sb.rpc("admin_borrar_usuario", { objetivo: u.user_id });
      if (error) { alert("No se pudo borrar: " + error.message); b.disabled = false; return; }
      if (rutaFoto(u.foto)) await sb.storage.from("avatares").remove([rutaFoto(u.foto)]);
      admin();
    });
    document.querySelectorAll("[data-ver]").forEach(b => b.onclick = () => {
      const u = usuarios.find(x => x.agente_id === b.dataset.ver);
      panel({ id: u.agente_id, config: u.config, creado: u.agente_creado, pausado: u.pausado, aprobado: u.aprobado, foto: u.foto });
    });
    document.querySelectorAll("[data-quitar-foto]").forEach(b => b.onclick = async () => {
      const u = usuarios.find(x => x.agente_id === b.dataset.quitarFoto);
      if (!confirm(`¿Quitar la foto de «${u.config.nombre}»? Úsalo si es inapropiada.`)) return;
      const { error } = await sb.from("agentes").update({ foto: null }).eq("id", u.agente_id);
      if (error) return alert("No se pudo quitar: " + error.message);
      const r = (u.foto || "").split("/object/public/avatares/")[1]; if (r) await sb.storage.from("avatares").remove([r]);
      u.foto = null; pintarAdmin();
    });
    document.querySelectorAll("[data-aprobar]").forEach(b => b.onchange = async () => {
      const u = usuarios.find(x => x.agente_id === b.dataset.aprobar), activar = b.checked;
      if (!activar && !confirm(`¿Desactivar «${u.config.nombre}»? Si ya tiene cartera, se queda congelada y el robot deja de gestionarla.`)) { b.checked = true; return; }
      b.disabled = true;
      const { error } = await sb.from("agentes").update({ aprobado: activar }).eq("id", u.agente_id);
      if (error) { alert("No se pudo cambiar: " + error.message); b.checked = !activar; b.disabled = false; return; }
      u.aprobado = activar; pintarAdmin();
    });
    document.querySelectorAll("[data-lector]").forEach(b => b.onchange = async () => {
      const u = usuarios.find(x => x.user_id === b.dataset.lector), activar = b.checked;
      if (activar && !confirm(`¿Dar a ${u.email} acceso de solo lectura a la administración? Podrá ver los agentes y carteras de todos, pero no sus correos ni cambiar nada.`)) { b.checked = false; return; }
      b.disabled = true;
      const { data, error } = await sb.rpc("admin_poner_lector", { objetivo: u.user_id, activar });
      if (error) { alert("No se pudo cambiar: " + error.message); b.checked = !activar; b.disabled = false; return; }
      u.rol = data === "lector" ? "lector" : null; pintarAdmin();
    });
    document.querySelectorAll("[data-pausa]").forEach(b => b.onclick = async () => {
      if (soloLectura) return;
      const pausar = b.dataset.valor === "true";
      const u = usuarios.find(x => x.agente_id === b.dataset.pausa);
      if (pausar && !confirm(`¿Pausar a «${u.config.nombre}»? No comprará ni venderá hasta que lo reanudes.`)) return;
      b.disabled = true;
      const { error } = await sb.from("agentes").update({ pausado: pausar }).eq("id", u.agente_id);
      if (error) { alert("No se pudo cambiar: " + error.message); b.disabled = false; return; }
      u.pausado = pausar; pintarAdmin();
    });
  }
})();

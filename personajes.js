/* Los personajes y su estado, según los puntos que le sacan al S&P 500 desde el Día 1 (los mismos tramos que en los Reels) */
window.PERSONAJES = (() => {
  const N = "#14110F";                                   // contorno
  const t = (d, f, w = 4) => `<path d="${d}" fill="${f}" stroke="${N}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`;
  const l = (d, c = N, w = 5) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`;
  const c = (x, y, r, f, w = 4) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${f}" stroke="${N}" stroke-width="${w}"/>`;
  const PIEL = "#F6C193", PIEL2 = "#EFC39B";
  // Un brazo o una pierna: trazo negro ancho con el color encima
  const miembro = (d, col, w = 12) => l(d, N, w + 7) + l(d, col, w);

  /* ---------- Little Warren ---------- */
  function cabezaNino(x, y, animo) {
    const triste = animo === "mal";
    return `<g transform="translate(${x} ${y})">
      ${t("M-33 -4C-40 6 -36 20 -28 22L30 -4C36 -20 20 -40 0 -40C-20 -40 -34 -22 -33 -4Z", "#8A4B1F")}
      ${t("M-27 -8C-30 18 -14 34 6 33C26 32 35 14 32 -6C30 -20 -24 -22 -27 -8Z", PIEL)}
      ${c(-27, 6, 7, PIEL)}
      ${t("M-30 -8C-20 -4 -14 -14 -8 -12C2 -8 6 -16 12 -12C22 -8 28 -12 34 -8C34 -24 20 -32 2 -32C-16 -32 -30 -24 -30 -8Z", "#A65E2A", 3)}
      ${t("M-36 -14C-38 -44 -14 -56 4 -55C26 -54 40 -38 39 -17C26 -23 -20 -25 -36 -14Z", "#5FD84A")}
      ${l("M-16 -23C-16 -38 -10 -47 -4 -53M8 -24C10 -38 9 -47 6 -53M26 -22C26 -36 22 -43 18 -48", "#2C8F22", 4)}
      ${l("M-26 -12C-24 8 -10 34 8 35", "#2C8F22", 4)}
      ${c(0, 2, 11, "#fff", 4)}${c(24, 1, 10, "#fff", 4)}${l("M11 1L14 1", N, 4)}
      ${triste ? `<circle cx="2" cy="4" r="3.4" fill="${N}"/><circle cx="25" cy="3" r="3.4" fill="${N}"/>${l("M-9 -13L6 -17M20 -17L33 -13", N, 3.5)}`
               : `${l("M-6 3C-3 7 3 7 6 3M19 2C21 6 27 6 29 2", N, 3)}`}
      ${triste ? l("M6 24C11 19 19 19 23 23", N, 3.5) : t("M4 18C10 28 22 27 26 17Z", "#fff", 3)}
      ${l("M14 9C18 10 18 14 14 14", "#C98A57", 3)}
    </g>`;
  }
  const rueda = (x, y, r, radios = true, plana = false) => plana
    ? `<g>${t(`M${x - r} ${y}A${r} ${r} 0 1 1 ${x + r} ${y}C${x + r + 2} ${y + 14} ${x + r + 9} ${y + r} ${x + r - 2} ${y + r}L${x - r + 2} ${y + r}C${x - r - 9} ${y + r} ${x - r - 2} ${y + 14} ${x - r} ${y}Z`, "#2B2B33")}${c(x, y, r - 9, "#EDEFF4", 3)}${l(`M${x} ${y - r + 9}L${x} ${y + r - 9}M${x - r + 9} ${y}L${x + r - 9} ${y}`, "#8A8F9C", 2.5)}${c(x, y, 4, N, 0)}</g>`
    : `<g>${c(x, y, r, "#2B2B33")}<g class="gira" style="transform-origin:${x}px ${y}px">${c(x, y, r - 8, "#EDEFF4", 3)}${radios ? l(`M${x} ${y - r + 8}L${x} ${y + r - 8}M${x - r + 8} ${y}L${x + r - 8} ${y}M${x - r * .5} ${y - r * .5}L${x + r * .5} ${y + r * .5}M${x + r * .5} ${y - r * .5}L${x - r * .5} ${y + r * .5}`, "#8A8F9C", 2.5) : ""}${c(x, y, 5, N, 0)}</g></g>`;
  const cuadro = (col) => { const d = "M92 178L128 128L204 128L156 178ZM128 128L156 178M204 128L232 178M120 116L128 128M204 128L198 104L214 98"; return l(d, N, 11) + l(d, col, 5); };
  const torso = (x, y, giro = 0) => `<g transform="translate(${x} ${y}) rotate(${giro})">
      ${t("M-20 -4C-24 20 -22 46 -18 54L20 54C24 34 24 12 18 -4C8 -10 -10 -10 -20 -4Z", "#fff")}
      ${t("M-20 0C-23 22 -22 44 -18 55L20 55C24 34 23 14 18 0L4 20Z", "#1F7A34")}
      ${t("M0 -4L9 -4L8 4L12 20L5 26L-1 20L2 4Z", "#2FA84B", 3)}</g>`;
  const estela = (y0, col) => l(`M20 ${y0}L58 ${y0}M8 ${y0 + 22}L50 ${y0 + 22}M26 ${y0 + 44}L56 ${y0 + 44}`, col, 5);

  function montado(extra, animo, opt = {}) {
    return `${opt.atras || ""}${rueda(92, 178, 33, true)}${rueda(232, 178, 33, true, opt.plana)}
      ${opt.antesCuadro || ""}${cuadro(opt.color || "#5FD84A")}${extra || ""}
      ${t("M104 110C112 106 130 106 138 112C132 120 112 120 104 110Z", "#2B2B33")}
      ${miembro("M128 106C152 112 164 126 158 150L160 176", "#5B5F6B", 13)}${t("M150 172L176 176C180 182 176 186 170 186L150 184Z", "#7A3E1D")}
      ${torso(134, 58, 14)}
      ${miembro("M146 66C160 84 178 94 204 98", "#fff", 11)}${c(207, 98, 7, PIEL)}
      ${cabezaNino(154, 32, animo)}`;
  }
  const NINO = {
    empuja: () => `${rueda(150, 184, 30, true)}${rueda(268, 184, 30, true, true)}
      ${`<g transform="translate(66 14) scale(.92)">${cuadro("#5FD84A")}</g>`}
      ${t("M160 116C168 112 184 112 192 118C186 126 168 126 160 116Z", "#2B2B33")}
      ${miembro("M88 150L70 206", "#5B5F6B", 13)}${miembro("M92 150C104 168 108 184 112 206", "#5B5F6B", 13)}
      ${t("M58 200L84 204C88 210 84 215 78 215L58 214ZM102 200L128 204C132 210 128 215 122 215L102 214Z", "#7A3E1D")}
      ${torso(88, 98, 10)}${miembro("M98 106C116 120 138 124 162 118", "#fff", 11)}${c(165, 117, 7, PIEL)}
      ${cabezaNino(104, 68, "mal")}<g class="sudor">${t("M60 40C54 50 56 56 60 56C64 56 66 50 60 40Z", "#7CC8FF", 3)}</g>`,
    pinchada: () => montado(`${l("M262 216L274 222M200 218L190 224", "#8A8F9C", 4)}`, "mal", { plana: true }) + `<g class="aire">${l("M276 196C288 192 290 200 300 196M278 208C288 206 292 212 302 210", "#8A8F9C", 4)}</g>`,
    bici: () => `<g class="bota">${montado("", "bien", { atras: estela(130, "#9FE69A") })}</g>`,
    electrica: () => `<g class="bota">${montado(`${t("M138 136L186 136L172 160L152 160Z", "#FFE14D")}${t("M166 139L156 150L163 150L158 158L171 146L164 146Z", "#14110F", 1)}`, "bien", { atras: estela(126, "#5FD84A"), color: "#2B3DFF" })}</g>`,
    moto: () => `<g class="bota">${estela(118, "#5FD84A")}${estela(140, "#9FE69A")}
      ${rueda(92, 180, 34, false)}${rueda(240, 180, 34, false)}
      ${l("M240 180L212 112L198 100L214 92", N, 13)}${l("M240 180L212 112L198 100L214 92", "#C9CED8", 6)}
      ${t("M70 138C84 122 112 120 136 126L186 118C206 116 222 128 220 142C214 158 196 172 176 176L124 176C108 172 92 156 70 138Z", "#5FD84A")}
      ${t("M136 150L178 146L172 172L132 172Z", "#8A8F9C", 3)}${l("M70 188L128 188", N, 12)}${l("M66 188L126 188", "#C9CED8", 6)}
      ${t("M212 118C224 112 236 118 236 128C234 136 222 138 214 134Z", "#FFE14D")}
      ${t("M84 122C100 114 126 116 142 124C126 132 100 132 84 122Z", "#2B2B33")}
      ${miembro("M126 116C152 118 166 132 158 154L162 176", "#5B5F6B", 13)}${t("M152 172L178 176C182 182 178 186 172 186L152 184Z", "#7A3E1D")}
      ${torso(130, 66, 16)}${miembro("M144 74C160 90 178 98 206 94", "#fff", 11)}${c(210, 93, 7, PIEL)}${cabezaNino(152, 38, "bien")}</g>`,
  };

  /* ---------- Angry Buffett ---------- */
  function cabezaAbuelo(x, y, casco, contento) {
    return `<g transform="translate(${x} ${y})">
      ${t("M-26 2C-42 -4 -46 12 -38 18C-46 26 -36 38 -24 32L-14 8Z", "#F4F4F6")}
      ${t("M-28 -6C-30 -30 -12 -44 6 -43C28 -42 38 -24 36 -4C35 10 36 20 28 30C16 40 -10 38 -20 26C-26 18 -27 6 -28 -6Z", PIEL2)}
      ${c(-22, 8, 7.5, PIEL2)}
      ${l("M-2 -30C6 -34 16 -34 22 -30", "#D9A376", 3)}
      ${t("M-10 -14L10 -5C9 0 -4 2 -8 -4ZM34 -14L18 -5C19 0 30 2 33 -4Z", "#fff", 3)}
      <circle cx="4" cy="-3" r="3" fill="${N}"/><circle cx="24" cy="-3" r="3" fill="${N}"/>
      ${contento ? t("M-14 -20C-6 -26 4 -24 11 -16L9 -10C2 -14 -6 -16 -13 -14ZM38 -20C32 -26 24 -24 18 -16L20 -10C26 -14 32 -16 37 -14Z", "#F4F4F6", 3)
                 : t("M-15 -24C-6 -24 6 -18 12 -8L8 -4C0 -12 -8 -16 -15 -16ZM40 -24C32 -24 22 -18 17 -8L21 -4C28 -12 34 -16 40 -16Z", "#F4F4F6", 3)}
      ${t("M12 -2C22 0 25 8 21 12C16 14 10 13 9 9Z", PIEL2, 3)}
      ${t("M15 12C4 10 -10 14 -15 28C-6 26 0 27 4 25C10 28 20 28 25 25C30 28 34 26 40 28C38 14 26 10 15 12Z", "#F4F4F6")}
      ${contento ? t("M6 27C10 34 20 34 25 27Z", "#8E1D1F", 3) : ""}
      ${casco ? `${t("M-32 -8C-36 -40 -12 -56 8 -55C32 -54 44 -34 41 -10L33 -10C28 -26 -16 -28 -24 -8Z", casco)}${l("M4 -54L4 -34", "rgba(255,255,255,.75)", 6)}` : ""}
    </g>`;
  }
  const llama = (x, y, e = 1) => `<g class="llama" style="transform-origin:${x}px ${y}px">
      ${t(`M${x} ${y - 20 * e}C${x - 34 * e} ${y - 18 * e} ${x - 44 * e} ${y - 6 * e} ${x - 74 * e} ${y}C${x - 44 * e} ${y + 6 * e} ${x - 34 * e} ${y + 18 * e} ${x} ${y + 20 * e}Z`, "#FF7A1A")}
      ${t(`M${x} ${y - 11 * e}C${x - 20 * e} ${y - 9 * e} ${x - 28 * e} ${y - 3 * e} ${x - 44 * e} ${y}C${x - 28 * e} ${y + 3 * e} ${x - 20 * e} ${y + 9 * e} ${x} ${y + 11 * e}Z`, "#FFE14D", 0)}</g>`;
  const humo = (col) => `<g class="humo">${[[60, 150, 13], [40, 138, 17], [18, 150, 14], [30, 162, 15]].map(([x, y, r]) => c(x, y, r, col, 3)).join("")}</g>`;
  const cohete = (col, ala, franja = "#fff") => `
      ${t("M112 128L84 96L128 112ZM112 172L84 204L128 188Z", ala)}
      ${t("M92 134L110 130L110 170L92 166Z", "#5B5F6B")}
      ${t("M106 124C150 108 214 108 252 128C272 138 284 146 288 150C284 154 272 162 252 172C214 192 150 192 106 176C100 160 100 140 106 124Z", col)}
      ${t("M252 128C272 138 284 146 288 150C284 154 272 162 252 172C258 158 258 142 252 128Z", franja)}
      ${l("M124 119C120 138 120 162 124 181", N, 4)}`;
  const jinete = (casco, contento) => `
      ${t("M140 114C136 92 140 70 152 62L184 62C196 74 198 96 194 114Z", "#1D1D24")}
      ${t("M160 62L182 62L176 92Z", "#fff", 3)}${t("M167 64L176 64L176 72L180 88L173 96L168 86Z", "#E5383B", 3)}
      ${miembro("M186 74C200 88 208 98 220 108", "#1D1D24", 12)}${c(223, 110, 8, PIEL2)}
      ${cabezaAbuelo(168, 36, casco, contento)}
      ${t("M130 116C150 104 196 104 212 114C200 124 146 126 130 116Z", "#2B2B33")}`;
  const pareja = (d) => `<g transform="translate(24 -8) scale(.88)">${d}</g>`;
  const vuelo = (d) => `<g class="vuela"><g transform="rotate(-10 160 140)">${d}</g></g>`;
  const ABUELO = {
    andando: () => `${miembro("M142 158L124 210", "#1D1D24", 15)}${miembro("M156 158C168 176 172 190 178 210", "#1D1D24", 15)}
      ${t("M108 204L138 208C142 214 138 220 130 220L108 219ZM166 204L196 208C200 214 196 220 188 220L166 219Z", "#5A2A18")}
      ${t("M120 164C112 130 116 100 130 90L168 90C182 102 184 134 178 164Z", "#1D1D24")}${t("M140 90L164 90L156 124Z", "#fff", 3)}${t("M148 92L157 92L157 100L161 118L154 126L149 116Z", "#E5383B", 3)}
      ${miembro("M172 102C190 118 196 134 200 150", "#1D1D24", 13)}${c(201, 154, 8, PIEL2)}
      ${t("M182 188C178 164 194 152 210 154C230 156 238 170 234 190C220 184 196 182 182 188Z", "#E5383B")}${l("M208 155L208 180", "rgba(255,255,255,.75)", 6)}
      ${miembro("M126 104C110 118 106 132 112 146", "#1D1D24", 13)}${c(113, 150, 8, PIEL2)}
      ${cabezaAbuelo(148, 62, null, false)}<g class="rabia">${l("M96 34L82 26M92 50L76 50M98 18L90 6", "#E5383B", 5)}</g>`,
    abollado: () => humo("#4A4C55") + vuelo(`${cohete("#C93337", "#8E1D1F")}${l("M150 170C160 160 172 166 178 158M214 126C220 134 230 130 236 138", N, 4)}${t("M196 150L222 146L226 166L200 170Z", "#C9CED8", 3)}${l("M202 154L204 154M218 151L220 151M206 166L208 166M220 162L221 162", N, 4)}${jinete("#E5383B", false)}`),
    cohete: () => vuelo(`${llama(94, 150, 1)}${cohete("#E5383B", "#8E1D1F")}${c(236, 150, 11, "#BFE4FF")}${jinete("#E5383B", false)}`),
    doble: () => pareja(vuelo(`${llama(94, 150, 1.1)}<g transform="translate(14 104) scale(.62)">${llama(94, 150, 1.25)}${cohete("#FF7A1A", "#B8480A")}</g>${cohete("#E5383B", "#8E1D1F")}${c(236, 150, 11, "#BFE4FF")}${jinete("#E5383B", true)}`)),
    dorado: () => pareja(vuelo(`${llama(94, 150, 1.25)}<g transform="translate(14 104) scale(.62)">${llama(94, 150, 1.25)}${cohete("#F5B700", "#A87400")}</g>${cohete("#F5B700", "#A87400", "#FFF1B8")}${c(236, 150, 11, "#BFE4FF")}${jinete("#F5B700", true)}`))
      + `<g class="brillo">${[[40, 40], [286, 70], [262, 206]].map(([x, y]) => t(`M${x} ${y - 13}L${x + 4} ${y - 4}L${x + 13} ${y}L${x + 4} ${y + 4}L${x} ${y + 13}L${x - 4} ${y + 4}L${x - 13} ${y}L${x - 4} ${y - 4}Z`, "#FFE14D", 3)).join("")}</g>`,
  };

  const TRAMOS = {
    warren: [["empuja", "Empujando la bici", "Rueda pinchada y a pie"], ["pinchada", "Con la rueda pinchada", "Va por detrás de la bolsa"], ["bici", "En bici, a su ritmo", "Va por delante de la bolsa"], ["electrica", "En bici eléctrica", "Le saca una buena ventaja a la bolsa"], ["moto", "¡En moto!", "Muy por delante de la bolsa"]],
    angry: [["andando", "A pie y con el casco en la mano", "Se ha quedado sin cohete"], ["abollado", "Cohete abollado", "Va por detrás de la bolsa"], ["cohete", "En cohete", "Va por delante de la bolsa"], ["doble", "¡Cohete doble!", "Le saca una buena ventaja a la bolsa"], ["dorado", "¡Cohete dorado!", "Muy por delante de la bolsa"]],
  };
  const tramo = d => d < -10 ? 0 : d < 0 ? 1 : d < 5 ? 2 : d <= 15 ? 3 : 4;
  function estado(quien, puntos) {
    const [id, titulo, texto] = TRAMOS[quien][tramo(puntos)];
    const dibujo = (quien === "angry" ? ABUELO : NINO)[id]();
    return { id, titulo, texto, svg: `<svg class="personaje p-${quien} e-${id}" viewBox="0 -28 320 256" role="img" aria-label="${quien === "angry" ? "Angry Buffett" : "Little Warren"}: ${titulo}"><ellipse cx="164" cy="219" rx="112" ry="7" fill="#14110F" opacity=".12"/>${dibujo}</svg>` };
  }
  return { estado };
})();

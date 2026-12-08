// ════════════════════════════════════════════════════════════════
//  NoAbonados.gs — Hoja "No Abonados" (clientes que no están en Base Abonos)
//
//  Archivo NUEVO: en Apps Script → "+" → Secuencia de comandos → pegá todo esto
//  (podés llamarlo NoAbonados). No pisa nada del Backend.js existente.
//
//  Además hay que agregar 5 líneas en doPost (ver al final de este archivo).
//
//  Hoja "No Abonados" — fila 1 = encabezados:  Cliente | CUIT | Correo
//  (también reconoce "Gimnasio"/"Nombre" y "Mail" si usaste esos títulos)
//
//  Usa helpers que ya existen en Backend.js: getSpreadsheet, buscarColumna,
//  normalizarTexto y la constante PLANILLA_ABONOS.
// ════════════════════════════════════════════════════════════════

const HOJA_NO_ABONADOS = "No Abonados";
const HOJA_PRESUP_REP  = "Presupuestos de Reparacion";
const NA_SIN_NOMBRE    = "⚠️ SIN NOMBRE";

// ── helpers ──────────────────────────────────────────────────────
function _naDigitos(s) { return String(s == null ? "" : s).replace(/\D/g, ""); }

function _naFormatearCuit(s) {
  const d = _naDigitos(s);
  return d.length === 11 ? d.slice(0, 2) + "-" + d.slice(2, 10) + "-" + d.slice(10) : String(s == null ? "" : s).trim();
}

// Nombre vacío o de los que genera la importación de ARCA ("⚠️ IMPORTADO ARCA (Reparación)")
function _naEsPlaceholder(n) {
  n = String(n || "").trim();
  return !n || /IMPORTADO|ARCA|⚠|^sin nombre$/i.test(n);
}

function _naHoja(crear) {
  const ss = getSpreadsheet();
  let sh = ss.getSheetByName(HOJA_NO_ABONADOS);
  if (!sh && crear) {
    sh = ss.insertSheet(HOJA_NO_ABONADOS);
    sh.appendRow(["Cliente", "CUIT", "Correo"]);
    sh.getRange("A1:C1").setBackground("#1a73e8").setFontColor("white").setFontWeight("bold");
    sh.setFrozenRows(1);
  }
  return sh;
}

function _naColumnas(sh) {
  const lc = Math.max(sh.getLastColumn(), 3);
  const h  = sh.getRange(1, 1, 1, lc).getValues()[0];
  const pick = (claves, def) => {
    for (const k of claves) { const i = buscarColumna(h, k); if (i !== -1) return i; }
    return def;
  };
  return { gym: pick(["cliente", "gimnasio", "nombre"], 0), cuit: pick(["cuit"], 1), correo: pick(["correo", "mail"], 2) };
}

function _naLeer(sh) {
  if (!sh) return [];
  const last = sh.getLastRow();
  if (last < 2) return [];
  const col  = _naColumnas(sh);
  const vals = sh.getRange(2, 1, last - 1, Math.max(sh.getLastColumn(), 3)).getValues();
  const out  = [];
  vals.forEach((r, i) => {
    const gym    = String(r[col.gym]    || "").trim();
    const cuit   = String(r[col.cuit]   || "").trim();
    const correo = String(r[col.correo] || "").trim();
    if (!gym && !cuit && !correo) return;            // fila vacía
    out.push({ fila: i + 2, gym: gym, cuit: _naFormatearCuit(cuit), correo: correo });
  });
  return out;
}

// CUITs y nombres que ya están en Base Abonos
function _naAbonosSets() {
  const res = { cuits: new Set(), nombres: new Set() };
  const sh = getSpreadsheet().getSheetByName(PLANILLA_ABONOS);
  if (!sh) return res;
  const data = sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), 4).getValues();
  for (let i = 0; i < data.length; i++) {
    const orden = String(data[i][0] || "").trim().toLowerCase();
    if (!orden || orden.includes("orden") || orden.includes("abono")) continue;
    const c = _naDigitos(data[i][3]);
    if (c.length >= 8) res.cuits.add(c);
    const n = normalizarTexto(String(data[i][1] || ""));
    if (n) res.nombres.add(n);
  }
  return res;
}

// ── 1) LISTAR ────────────────────────────────────────────────────
function obtenerNoAbonadosBD() {
  return _naLeer(_naHoja(true));
}

// ── 2) CREAR / EDITAR (+ renombrar facturas por CUIT) ────────────
// payload: { fila|null, gym, cuit, correo, gymAnterior, cuitAnterior, renombrarFacturas }
function guardarNoAbonado(payload) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw new Error("Hay otra operación en curso. Probá de nuevo en unos segundos.");
  try {
    payload = payload || {};
    const gym     = String(payload.gym || "").trim().replace(/\s+/g, " ");
    const cuitDig = _naDigitos(payload.cuit);
    const correo  = String(payload.correo || "").trim();
    const fila    = payload.fila ? Number(payload.fila) : null;

    if (!gym) throw new Error("Falta el nombre del cliente.");
    if (cuitDig && cuitDig.length !== 11) throw new Error("El CUIT debe tener 11 dígitos.");
    const cuit = cuitDig ? _naFormatearCuit(cuitDig) : "";

    const sh  = _naHoja(true);
    const col = _naColumnas(sh);

    // CUIT repetido (en Base Abonos o en otra fila de esta hoja)
    if (cuitDig) {
      if (_naAbonosSets().cuits.has(cuitDig)) throw new Error("Ese CUIT ya está en Base Abonos.");
      _naLeer(sh).forEach(r => {
        if (r.fila !== fila && _naDigitos(r.cuit) === cuitDig) throw new Error('Ese CUIT ya lo tiene "' + r.gym + '" en No Abonados.');
      });
    }

    let filaFinal;
    if (fila) {
      if (fila < 2 || fila > sh.getLastRow()) throw new Error("La fila ya no existe. Recargá la lista.");
      filaFinal = fila;
    } else {
      filaFinal = sh.getLastRow() + 1;
    }

    sh.getRange(filaFinal, col.cuit + 1).setNumberFormat("@");      // que el CUIT se guarde como texto
    sh.getRange(filaFinal, col.gym + 1).setValue(gym);
    sh.getRange(filaFinal, col.cuit + 1).setValue(cuit);
    sh.getRange(filaFinal, col.correo + 1).setValue(correo);

    let facturasActualizadas = 0;
    if (payload.renombrarFacturas && !_naEsPlaceholder(gym)) {
      facturasActualizadas = _naActualizarFacturas(_naDigitos(payload.cuitAnterior), cuitDig, gym, String(payload.gymAnterior || ""));
    }
    return { fila: filaFinal, gym: gym, cuit: cuit, correo: correo, facturasActualizadas: facturasActualizadas };
  } finally { lock.releaseLock(); }
}

// Cambia nombre/CUIT en "Presupuestos de Reparacion" de las facturas de ese cliente.
// Las reconoce por el CUIT anterior; si antes no tenía CUIT, por el CUIT nuevo o por el nombre anterior (solo facturas sin CUIT).
function _naActualizarFacturas(oldDig, newDig, gymNuevo, gymAnterior) {
  const sh = getSpreadsheet().getSheetByName(HOJA_PRESUP_REP);
  if (!sh) return 0;
  const last = sh.getLastRow();
  if (last < 2) return 0;

  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  let cNom = buscarColumna(headers, "gimnasio"); if (cNom === -1) cNom = 2;
  let cCui = buscarColumna(headers, "cuit");     if (cCui === -1) cCui = 8;

  const n    = last - 1;
  const rNom = sh.getRange(2, cNom + 1, n, 1);
  const rCui = sh.getRange(2, cCui + 1, n, 1);
  const noms = rNom.getValues();
  const cuis = rCui.getValues();

  const antNorm = _naEsPlaceholder(gymAnterior) ? "" : normalizarTexto(gymAnterior);
  if (!oldDig && !newDig && !antNorm) return 0;

  let tocadas = 0, cambioNom = false, cambioCui = false;
  for (let i = 0; i < n; i++) {
    const rc = _naDigitos(cuis[i][0]);
    let coincide = false;
    if (oldDig)                         coincide = (rc === oldDig);
    else if (newDig && rc === newDig)   coincide = true;
    if (!coincide && !rc && antNorm && normalizarTexto(String(noms[i][0] || "")) === antNorm) coincide = true;
    if (!coincide) continue;

    let toco = false;
    if (String(noms[i][0] || "").trim() !== gymNuevo) { noms[i][0] = gymNuevo; cambioNom = true; toco = true; }
    if (newDig && rc !== newDig) {
      const orig = String(cuis[i][0] || "");
      cuis[i][0] = orig.indexOf("-") > -1 ? _naFormatearCuit(newDig) : newDig;
      cambioCui = true; toco = true;
    }
    if (toco) tocadas++;
  }
  if (cambioNom) rNom.setValues(noms);
  if (cambioCui) rCui.setValues(cuis);
  return tocadas;
}

// Pone el mismo nombre en las filas de "No Abonados" que tengan ese CUIT
function _naRenombrarNoAbonadosPorCuit(dig, nombre) {
  const sh = _naHoja(false);
  if (!sh) return 0;
  const col = _naColumnas(sh);
  let n = 0;
  _naLeer(sh).forEach(r => {
    if (_naDigitos(r.cuit) === dig && r.gym !== nombre) {
      sh.getRange(r.fila, col.gym + 1).setValue(nombre);
      n++;
    }
  });
  return n;
}

// ── 3) ELIMINAR ──────────────────────────────────────────────────
function eliminarNoAbonado(payload) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw new Error("Hay otra operación en curso. Probá de nuevo en unos segundos.");
  try {
    const sh = _naHoja(false);
    const fila = Number((payload || {}).fila);
    if (!sh || !fila || fila < 2 || fila > sh.getLastRow()) throw new Error("La fila ya no existe. Recargá la lista.");
    sh.deleteRow(fila);
    return { ok: true };
  } finally { lock.releaseLock(); }
}

// ── 4) IMPORTAR (lista de {gym, cuit, correo}) ───────────────────
function importarNoAbonados(payload) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error("Hay otra operación en curso. Probá de nuevo en unos segundos.");
  try {
    const lista = Array.isArray((payload || {}).lista) ? payload.lista : [];
    const sh    = _naHoja(true);
    const col   = _naColumnas(sh);

    const cuitsEx = new Set(), nomsEx = new Set();
    _naLeer(sh).forEach(r => {
      const d = _naDigitos(r.cuit); if (d.length >= 8) cuitsEx.add(d);
      if (!_naEsPlaceholder(r.gym)) nomsEx.add(normalizarTexto(r.gym));
    });
    const abonos = _naAbonosSets();

    const ancho = Math.max(sh.getLastColumn(), col.gym + 1, col.cuit + 1, col.correo + 1);
    const filas = [];
    let omitidos = 0;
    lista.forEach(it => {
      const gym = String(it.gym || "").trim().replace(/\s+/g, " ");
      const d   = _naDigitos(it.cuit);
      const nrm = normalizarTexto(gym);
      if (!gym && !d)                                        { omitidos++; return; }
      if (d && (cuitsEx.has(d) || abonos.cuits.has(d)))      { omitidos++; return; }
      if (!d && (_naEsPlaceholder(gym) || nomsEx.has(nrm) || abonos.nombres.has(nrm))) { omitidos++; return; }
      const fila = new Array(ancho).fill("");
      fila[col.gym]    = gym || NA_SIN_NOMBRE;
      fila[col.cuit]   = d ? _naFormatearCuit(d) : "";
      fila[col.correo] = String(it.correo || "").trim();
      filas.push(fila);
      if (d) cuitsEx.add(d); else nomsEx.add(nrm);
    });

    if (filas.length) {
      const ini = sh.getLastRow() + 1;
      sh.getRange(ini, col.cuit + 1, filas.length, 1).setNumberFormat("@");
      sh.getRange(ini, 1, filas.length, ancho).setValues(filas);
    }
    return { agregados: filas.length, omitidos: omitidos };
  } finally { lock.releaseLock(); }
}

// ── 5) CANDIDATOS: clientes de "Presupuestos de Reparacion" que NO están en Base Abonos ──
// Devuelve [{gym, cuit, facturas, sinNombre}]. Los "⚠️ IMPORTADO ARCA" salen solo con su CUIT (sinNombre:true).
function obtenerCandidatosNoAbonados() {
  const sh = getSpreadsheet().getSheetByName(HOJA_PRESUP_REP);
  if (!sh) throw new Error("No se encontró la hoja '" + HOJA_PRESUP_REP + "'.");
  const data = sh.getDataRange().getValues();
  if (data.length < 2) return [];

  const headers = data[0];
  let cNom = buscarColumna(headers, "gimnasio"); if (cNom === -1) cNom = 2;
  let cCui = buscarColumna(headers, "cuit");     if (cCui === -1) cCui = 8;

  const abonos = _naAbonosSets();
  const cuitsEx = new Set(), nomsEx = new Set();
  _naLeer(_naHoja(false)).forEach(r => {
    const d = _naDigitos(r.cuit); if (d.length >= 8) cuitsEx.add(d);
    if (!_naEsPlaceholder(r.gym)) nomsEx.add(normalizarTexto(r.gym));
  });

  const grupos = {};
  for (let i = 1; i < data.length; i++) {
    const nombre = String(data[i][cNom] || "").trim();
    const d      = _naDigitos(data[i][cCui]);
    const tieneCuit = d.length >= 8;
    const placeholder = _naEsPlaceholder(nombre);
    const nrm = normalizarTexto(nombre);

    if (!tieneCuit && placeholder) continue;                                   // no hay forma de identificarlo
    if (tieneCuit && (abonos.cuits.has(d) || cuitsEx.has(d))) continue;        // ya es abonado / ya está cargado
    if (!placeholder && (abonos.nombres.has(nrm) || nomsEx.has(nrm))) continue;

    const clave = tieneCuit ? "c" + d : "n" + nrm;
    let g = grupos[clave];
    if (!g) { g = grupos[clave] = { cuit: tieneCuit ? _naFormatearCuit(d) : "", nombres: {}, facturas: 0 }; }
    if (!placeholder) g.nombres[nombre] = (g.nombres[nombre] || 0) + 1;
    g.facturas++;
  }

  const out = Object.keys(grupos).map(k => {
    const g = grupos[k];
    const nombres = Object.keys(g.nombres).sort((a, b) => g.nombres[b] - g.nombres[a]);
    return { gym: nombres.length ? nombres[0] : NA_SIN_NOMBRE, cuit: g.cuit, facturas: g.facturas, sinNombre: !nombres.length };
  });
  out.sort((a, b) => (a.sinNombre - b.sinNombre) || a.gym.localeCompare(b.gym));
  return out;
}

// ── 6) RENOMBRAR por CUIT: deja el mismo nombre en TODAS las facturas de ese CUIT y en "No Abonados" ──
// Lo usa el panel al editar el nombre de un documento (así el cambio no se "revierte" al recargar).
function renombrarClientePorCuit(payload) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw new Error("Hay otra operación en curso. Probá de nuevo en unos segundos.");
  try {
    const d = _naDigitos((payload || {}).cuit);
    const nombre = String((payload || {}).nombre || "").trim().replace(/\s+/g, " ");
    if (d.length < 8 || !nombre) throw new Error("Faltan el CUIT o el nombre.");
    if (_naEsPlaceholder(nombre)) return { facturasActualizadas: 0, noAbonadosActualizados: 0 };
    const n  = _naActualizarFacturas(d, d, nombre, "");
    const na = _naRenombrarNoAbonadosPorCuit(d, nombre);   // también en la hoja "No Abonados"
    return { facturasActualizadas: n, noAbonadosActualizados: na };
  } finally { lock.releaseLock(); }
}

// ── ATAJO: carga TODO de una vez (ejecutar a mano desde el editor, una sola vez) ──
// Elegí "poblarNoAbonadosDesdePresupuestos" en el menú de funciones y tocá ▶ Ejecutar.
function poblarNoAbonadosDesdePresupuestos() {
  const cand = obtenerCandidatosNoAbonados();
  const r = importarNoAbonados({ lista: cand.map(c => ({ gym: c.sinNombre ? "" : c.gym, cuit: c.cuit, correo: "" })) });
  const sinNombre = cand.filter(c => c.sinNombre).length;
  Logger.log("No Abonados: " + r.agregados + " agregados (" + sinNombre + " solo con CUIT, sin nombre), " + r.omitidos + " omitidos.");
  return r;
}

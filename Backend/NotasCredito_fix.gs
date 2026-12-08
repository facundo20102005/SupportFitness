
// Suma a arca.facturas las facturas de Presupuestos que no estén ya en Base ARCA.
// Si la misma factura está en las dos, manda la de ARCA.
function _sumarFacturasDePresupuestos(arca, P, zona) {
  if (!arca || !Array.isArray(arca.facturas) || !P || !P.col || !Array.isArray(P.datos) || !zona) {
    Logger.log("Esta es una función auxiliar interna. No la ejecutes directamente desde el editor; se invoca desde el proceso de sincronización de notas de crédito.");
    return 0;
  }
  const ya = new Set(arca.facturas.map(f => f.nroFinal.toUpperCase()));
  const c = P.col, datos = P.datos;
  let sumadas = 0;

  for (let i = 1; i < datos.length; i++) {
    const facRaw = String(datos[i][c.factura] || "").trim();
    if (!facRaw) continue;                                                // sin número de factura
    // Las facturas que YA tienen una nota de crédito vinculada SÍ se incluyen: así la nota
    // dueña de esa vinculación la sigue viendo y la confirma. Las que están vinculadas a OTRA nota
    // las descarta el algoritmo solo (mapa "usadas"). Solo se saltean las anuladas SIN nota asociada.
    const ncLink  = c.nc !== -1 ? String(datos[i][c.nc] || "").trim() : "";
    const anulada = /^ANULADA/i.test(facRaw) || /cancelada/i.test(String(datos[i][c.estado] || ""));
    if (anulada && !ncLink) continue;

    const m = facRaw.match(/([ABC])\s*-\s*(\d+)/i);
    if (!m) continue;
    const letra    = m[1].toUpperCase();
    const nroFinal = letra + "-" + m[2].slice(-4);
    if (ya.has(nroFinal)) continue;

    const cuit    = String(datos[i][c.cuit] || "").replace(/\D/g, "");
    const importe = Math.round(Number(datos[i][c.total]));
    if (cuit.length < 8 || isNaN(importe) || importe <= 0) continue;

    const fechaObj = parseDateSeguro(datos[i][c.fecha]) || new Date(0);
    const dia = fechaObj.getTime() > 0 ? Number(Utilities.formatDate(fechaObj, zona, "yyyyMMdd")) : 0;

    arca.facturas.push({
      cuit: cuit, importe: importe, letra: letra, tipoOriginal: "PRESUPUESTO",
      nroFinal: nroFinal, fechaObj: fechaObj, fechaStr: datos[i][c.fecha], dia: dia,
      isNC: false, origen: "presup"
    });
    ya.add(nroFinal);
    sumadas++;
  }
  return sumadas;
}

// ── DIAGNÓSTICO ──────────────────────────────────────────────────
// Elegí "diagnosticarNotaCredito" en el menú de funciones y tocá ▶ Ejecutar.
// Cambiá el número de nota en la línea de abajo y mirá el registro (Ver → Registros).
function diagnosticarNotaCredito(nroNC) {
  nroNC = nroNC || "NC B-0208";
  const ss   = getSpreadsheet();
  const zona = Session.getScriptTimeZone();
  const sheetARCA = ss.getSheetByName("Base ARCA");
  if (!sheetARCA) { Logger.log("No se encontró la pestaña 'Base ARCA'."); return; }

  const P    = _leerPresup(ss);
  const arca = _leerARCA(sheetARCA, zona);
  const key  = String(nroNC).trim().toUpperCase();
  const nc   = arca.notasCredito.find(n => n.nroFinal.toUpperCase() === key);
  if (!nc) { Logger.log("❌ " + key + " no está en Base ARCA (¿está pegada la lista de comprobantes hasta esa fecha?)."); return; }

  Logger.log("══ " + nc.nroFinal + " · CUIT " + nc.cuit + " · $" + nc.importe + " · letra " + nc.letra + " · " + _diaALabel(nc.dia));

  const usadas = {};
  P.vinculos.forEach((fac, n) => { if (n !== key) usadas[fac] = n; });
  const limite = nc.dia > 0 ? _diaMas(nc.dia, NC_VENTANA_FUTURA_DIAS) : 99991231;

  // 1) Facturas de Base ARCA con el mismo importe (de cualquier CUIT)
  const deArca = arca.facturas.filter(f => Math.abs(f.importe - nc.importe) <= 1);
  Logger.log("── Base ARCA: facturas con importe $" + nc.importe + ": " + deArca.length);
  deArca.forEach(f => {
    const motivos = [];
    if (f.cuit !== nc.cuit)               motivos.push("CUIT distinto (" + f.cuit + ")");
    if (f.letra !== nc.letra)             motivos.push("letra " + f.letra);
    if (usadas[f.nroFinal.toUpperCase()]) motivos.push("ya anulada por " + usadas[f.nroFinal.toUpperCase()]);
    if (f.dia > limite)                   motivos.push("es posterior a la nota");
    Logger.log("   " + f.nroFinal + " · " + _diaALabel(f.dia) + " → " + (motivos.length ? "DESCARTADA: " + motivos.join(", ") : "✅ candidata válida"));
  });

  // 2) Facturas de Presupuestos con ese CUIT e importe
  const datos = P.datos, c = P.col;
  let hallo = 0;
  for (let i = 1; i < datos.length; i++) {
    const cuit = String(datos[i][c.cuit] || "").replace(/\D/g, "");
    const tot  = Math.round(Number(datos[i][c.total]));
    if (cuit !== nc.cuit || Math.abs(tot - nc.importe) > 1) continue;
    hallo++;
    const fac = String(datos[i][c.factura] || "").trim();
    const nroKey = (fac.match(/([ABC])\s*-\s*(\d+)/i) || []);
    const nroFinal = nroKey[1] ? nroKey[1].toUpperCase() + "-" + nroKey[2].slice(-4) : "";
    const enArca = nroFinal ? arca.facturas.some(f => f.nroFinal.toUpperCase() === nroFinal && f.origen !== "presup") : false;
    Logger.log("── Presupuestos fila " + (i + 1) + ": factura '" + fac + "' · estado '" + datos[i][c.estado] + "' · nota '" + (datos[i][c.nc] || "—")
      + "' · " + (enArca ? "está en Base ARCA" : "NO está en Base ARCA"));
  }
  if (!hallo) Logger.log("── Presupuestos: no hay ninguna fila con CUIT " + nc.cuit + " e importe $" + nc.importe + ".");
}

// ════════════════════════════════════════════════════════════════
//  SUPPORT FITNESS — Backend.js  v3.3
//  Google Apps Script — API para el panel web
//
//  FIXES v3.3 (respecto a v3.2):
//  ① obtenerReparacionesPendientes: foto leída con getRichTextValues()
//    en batch (un solo call al rango completo, no celda por celda).
//  ② linkCarpeta: corregido nombre de variable idxGymCol → idxGym.
//  ③ linkCarpeta: búsqueda en Drive optimizada con caché en memoria
//    por sesión (evita buscar la misma carpeta N veces).
//  ④ procesarYGuardarTodo: guarda linkCarpeta en la hoja cuando
//    se crea la carpeta del gimnasio.
// ════════════════════════════════════════════════════════════════

// ── CONSTANTES DE HOJAS ───────────────────────────────────────
const ID_PLANILLA          = "1NnEQh_ZxdljdreZih1ClSUEHdwOAm3MAtOsXpKy55mw";
const PLANILLA_ABONOS      = "Base Abonos";
const PLANILLA_PRESUPUESTO = "Plantilla_Presupuesto";
const PLANILLA_EMITIDOS    = "Presupuestos_Emitidos";
const FACTURAS_CARPETA_NOMBRE = "Facturas Support";
const FACTURAS_MAX_BYTES      = 8 * 1024 * 1024;   // 8 MB: por encima se ofrece solo el link a Drive
 

// ── AUTENTICACIÓN, SESIONES Y PERMISOS ─────────────────────────
// Roles:
//   JEFE  → contraseña PASS_JEFE. Puede todo, incluidas las operaciones sensibles.
//   ADMIN → solo existe si se configura la propiedad opcional PASS_ADMIN.
//           Puede consultar y operar, pero NO las operaciones marcadas 'jefe'.
// PASS_TAPICERO es la clave de acceso del formulario técnico/tapicería y NO da
// acceso a Jefatura ni a Informes.
// Los tokens son firmados (HMAC-SHA256) con un secreto guardado en Propiedades
// del script (SF_TOKEN_SECRET, se genera solo). Duran 8 horas reales: no dependen
// de CacheService, cuyo máximo es 6 horas y puede vaciarse en cualquier momento.
const SF_SESION_MS        = 8 * 60 * 60 * 1000;
const SF_PROP_SECRETO     = 'SF_TOKEN_SECRET';
const SF_PROP_REVOCADOS   = 'SF_SESIONES_REVOCADAS';
const SF_PROP_DESDE       = 'SF_SESIONES_DESDE';
const SF_MAX_INTENTOS     = 8;      // fallos de contraseña permitidos...
const SF_BLOQUEO_SEG      = 600;    // ...dentro de esta ventana (10 min)

function errorSF_(mensaje, codigo) {
  const e = new Error(mensaje);
  e.codigo = codigo || 'ERROR';
  return e;
}

function secretoTokens_() {
  const props = PropertiesService.getScriptProperties();
  let s = props.getProperty(SF_PROP_SECRETO);
  if (s) return s;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    s = props.getProperty(SF_PROP_SECRETO);
    if (!s) {
      s = Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid();
      props.setProperty(SF_PROP_SECRETO, s);
    }
  } finally { lock.releaseLock(); }
  return s;
}

function firmarToken_(cuerpoB64) {
  const bytes = Utilities.computeHmacSha256Signature(cuerpoB64, secretoTokens_());
  return Utilities.base64EncodeWebSafe(bytes);
}

function igualesSeguro_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function crearSesionAdmin_(rol) {
  const ahora = Date.now();
  const datos = { r: rol, i: ahora, e: ahora + SF_SESION_MS, j: Utilities.getUuid() };
  const cuerpo = Utilities.base64EncodeWebSafe(JSON.stringify(datos), Utilities.Charset.UTF_8);
  return 'v1.' + cuerpo + '.' + firmarToken_(cuerpo);
}

function leerSesion_(token) {
  const partes = String(token || '').split('.');
  if (partes.length !== 3 || partes[0] !== 'v1') throw errorSF_('Sesión inválida. Volvé a ingresar.', 'AUTH_INVALID');
  if (!igualesSeguro_(partes[2], firmarToken_(partes[1]))) throw errorSF_('Sesión inválida. Volvé a ingresar.', 'AUTH_INVALID');
  let d;
  try { d = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(partes[1])).getDataAsString()); }
  catch (e) { throw errorSF_('Sesión inválida. Volvé a ingresar.', 'AUTH_INVALID'); }
  if (!d || !d.e || Date.now() > d.e) throw errorSF_('La sesión venció. Volvé a ingresar.', 'AUTH_EXPIRED');
  const props = PropertiesService.getScriptProperties();
  const desde = Number(props.getProperty(SF_PROP_DESDE) || 0);
  if (d.i < desde) throw errorSF_('La sesión fue revocada. Volvé a ingresar.', 'AUTH_REVOKED');
  let rev = {};
  try { rev = JSON.parse(props.getProperty(SF_PROP_REVOCADOS) || '{}'); } catch (e) {}
  if (rev[d.j]) throw errorSF_('La sesión fue cerrada. Volvé a ingresar.', 'AUTH_REVOKED');
  return { rol: d.r, jti: d.j, emitida: d.i, expira: d.e };
}

// nivel: 'admin' (ADMIN o JEFE) | 'jefe' (solo JEFE)
function exigirSesion_(payload, nivel) {
  const token = (payload && (payload.tokenAdmin || payload.sesionAdmin)) || '';
  if (!token) throw errorSF_('Se necesita iniciar sesión.', 'AUTH_REQUIRED');
  const sesion = leerSesion_(token);
  if (sesion.rol !== 'JEFE' && sesion.rol !== 'ADMIN') throw errorSF_('Sesión inválida. Volvé a ingresar.', 'AUTH_INVALID');
  if (nivel === 'jefe' && sesion.rol !== 'JEFE') {
    throw errorSF_('Esta operación está reservada al jefe.', 'FORBIDDEN');
  }
  return sesion;
}
// Compatibilidad con el nombre usado por la versión anterior.
function validarSesionAdmin_(payload, rolMinimo) {
  return exigirSesion_(payload, rolMinimo === 'JEFE' ? 'jefe' : 'admin');
}

function revocarSesion_(payload) {
  const token = (payload && (payload.tokenAdmin || payload.sesionAdmin)) || '';
  if (!token) return { ok: true };
  let s;
  try { s = leerSesion_(token); } catch (e) { return { ok: true }; }
  const props = PropertiesService.getScriptProperties();
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    let rev = {};
    try { rev = JSON.parse(props.getProperty(SF_PROP_REVOCADOS) || '{}'); } catch (e) {}
    const ahora = Date.now();
    Object.keys(rev).forEach(k => { if (rev[k] < ahora) delete rev[k]; });   // poda vencidas
    rev[s.jti] = s.expira;
    props.setProperty(SF_PROP_REVOCADOS, JSON.stringify(rev));
  } finally { lock.releaseLock(); }
  return { ok: true };
}

// Ejecutable a mano desde el editor de Apps Script: cierra TODAS las sesiones activas.
function revocarTodasLasSesiones() {
  PropertiesService.getScriptProperties().setProperty(SF_PROP_DESDE, String(Date.now()));
  Logger.log('Todas las sesiones emitidas antes de ahora quedaron revocadas.');
}

// ── Freno a la adivinanza de contraseñas ──
function bloqueadoPorIntentos_(clave) {
  return Number(CacheService.getScriptCache().get('sf_fail_' + clave) || 0) >= SF_MAX_INTENTOS;
}
function registrarFallo_(clave) {
  const c = CacheService.getScriptCache();
  c.put('sf_fail_' + clave, String(Number(c.get('sf_fail_' + clave) || 0) + 1), SF_BLOQUEO_SEG);
}
function limpiarFallos_(clave) { CacheService.getScriptCache().remove('sf_fail_' + clave); }

function verificarPasswordServidor(pass, destino) {
  const props = PropertiesService.getScriptProperties();
  const passJefe = props.getProperty('PASS_JEFE');
  const passAdmin = props.getProperty('PASS_ADMIN');          // opcional
  const passTapicero = props.getProperty('PASS_TAPICERO');
  const entrada = String(pass || '');
  const clave = 'pw_' + String(destino || '');
  if (destino !== 'jefatura' && destino !== 'tapizados') return { ok: false, isJefe: false };
  if (bloqueadoPorIntentos_(clave)) {
    return { ok: false, isJefe: false, bloqueado: true, error: 'Demasiados intentos. Esperá unos minutos y volvé a probar.' };
  }
  if (!passJefe) return { ok: false, isJefe: false, error: 'Falta PASS_JEFE en Propiedades del script.' };

  if (destino === 'jefatura') {
    let rol = '';
    if (entrada && igualesSeguro_(entrada, passJefe)) rol = 'JEFE';
    else if (entrada && passAdmin && igualesSeguro_(entrada, passAdmin)) rol = 'ADMIN';
    if (!rol) { registrarFallo_(clave); return { ok: false, isJefe: false }; }
    limpiarFallos_(clave);
    return { ok: true, isJefe: rol === 'JEFE', rol: rol, tokenAdmin: crearSesionAdmin_(rol), expiresIn: SF_SESION_MS / 1000 };
  }
  // destino 'tapizados' (comportamiento previo, sin token)
  if (entrada && igualesSeguro_(entrada, passJefe)) { limpiarFallos_(clave); return { ok: true, isJefe: true }; }
  if (entrada && passTapicero && igualesSeguro_(entrada, passTapicero)) { limpiarFallos_(clave); return { ok: true, isJefe: false }; }
  registrarFallo_(clave);
  return { ok: false, isJefe: false };
}

// ── FIX ①: UNA SOLA declaración ───────────────────────────────
function buscarColumna(headers, nombreAprox) {
  if (!headers || !Array.isArray(headers)) return -1;
  const target = String(nombreAprox).toLowerCase().trim();
  for (let i = 0; i < headers.length; i++) {
    if (String(headers[i]).toLowerCase().trim().includes(target)) return i;
  }
  return -1;
}

let _ss;
function getSpreadsheet()   { return _ss || (_ss = SpreadsheetApp.openById(ID_PLANILLA)); }
function getHojaPrincipal() {
  // La base maestra de visitas es siempre esta pestaña; nunca depender del orden.
  const nombre = "Respuestas de formulario 4";
  const sheet = getSpreadsheet().getSheetByName(nombre);
  if (!sheet) throw new Error('No se encontró la hoja maestra "' + nombre + '". No se modificó ninguna otra pestaña.');
  return sheet;
}

function normalizarTexto(str) {
  return str
    ? str.toLowerCase().normalize("NFD")
         .replace(/[\u0300-\u036f]/g, "")
         .replace(/[<>:"/\\|?*]+/g, "")
         .replace(/\s+/g, " ").trim()
    : "";
}
function sanitizarNombre(str) {
  return str ? str.replace(/[<>:"/\\|?*]+/g, "").replace(/\s+/g, " ").trim() : "";
}

function parseDateSeguro(fechaRaw) {
  if (!fechaRaw) return null;
  if (fechaRaw instanceof Date) return fechaRaw;
  if (typeof fechaRaw === 'number') return new Date(Math.round((fechaRaw - 25569) * 86400 * 1000));
  const str    = String(fechaRaw).trim();
  const partes = str.split(" ")[0].split("/");
  if (partes.length === 3) {
    const d = new Date(parseInt(partes[2],10), parseInt(partes[1],10)-1, parseInt(partes[0],10));
    if (!isNaN(d.getTime())) return d;
  }
  const d2 = new Date(str);
  return isNaN(d2.getTime()) ? null : d2;
}

function aplicarDiseñoHoja(sheet) {
  const rango = sheet.getDataRange();
  rango.setBorder(true,true,true,true,true,true,'#cccccc',SpreadsheetApp.BorderStyle.SOLID);
  rango.setVerticalAlignment("middle");
  sheet.getRange(1,1,1,sheet.getLastColumn())
       .setBackground("#1a73e8").setFontColor("white")
       .setFontWeight("bold").setHorizontalAlignment("center");
  sheet.autoResizeColumns(1, sheet.getLastColumn());
}

function obtenerOCrearCarpeta(parent, nombre) {
  const folders = parent.getFoldersByName(nombre);
  return folders.hasNext() ? folders.next() : parent.createFolder(nombre);
}

// ── FIX v3.3: helper para obtener URL de carpeta con caché en memoria ──
// Evita llamar a Drive N veces para el mismo gym/mes/año dentro de una ejecución.
const _carpetaUrlCache = {};
function _obtenerUrlCarpetaGimnasio(gymNombre, fechaObj) {
  try {
    if (!gymNombre || !fechaObj) return '';
    const mesesEsp = ["Enero","Febrero","Marzo","Abril","Mayo","Junio",
                      "Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
    const tz     = Session.getScriptTimeZone();
    const añoStr = String(fechaObj.getFullYear());
    const mesStr = Utilities.formatDate(fechaObj, tz, "MM") + "-" + mesesEsp[fechaObj.getMonth()];
    const cacheKey = añoStr + '/' + mesStr + '/' + gymNombre;
    if (_carpetaUrlCache[cacheKey] !== undefined) return _carpetaUrlCache[cacheKey];
    const raiz = DriveApp.getFoldersByName("Fotos Gimnasios");
    if (!raiz.hasNext()) { _carpetaUrlCache[cacheKey] = ''; return ''; }
    const fAño = raiz.next().getFoldersByName(añoStr);
    if (!fAño.hasNext()) { _carpetaUrlCache[cacheKey] = ''; return ''; }
    const fMes = fAño.next().getFoldersByName(mesStr);
    if (!fMes.hasNext()) { _carpetaUrlCache[cacheKey] = ''; return ''; }
    const fGym = fMes.next().getFoldersByName(gymNombre);
    if (!fGym.hasNext()) { _carpetaUrlCache[cacheKey] = ''; return ''; }
    const url = fGym.next().getUrl();
    _carpetaUrlCache[cacheKey] = url;
    return url;
  } catch(e) {
    Logger.log("_obtenerUrlCarpetaGimnasio ERROR: " + e.message);
    return '';
  }
}

// ════════════════════════════════════════════════════════════════
//  procesarYGuardarTodo — v3.3: guarda linkCarpeta en la hoja
// ════════════════════════════════════════════════════════════════
function procesarYGuardarTodo(data) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const props          = PropertiesService.getScriptProperties();
    const submitId       = String(data._submitId || '').trim();

    const sheet          = getHojaPrincipal();
    const spreadsheet    = getSpreadsheet();

    // El ID persistente vive en la misma hoja maestra. Se crea al final
    // solo si falta; nunca se agrega otra pestaña ni se modifica el orden existente.
    let lastCol = Math.max(sheet.getLastColumn(), 1);
    let headersActuales = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    let idxSubmitId = headersActuales.findIndex(h => String(h).trim().toLowerCase() === '_submitid');
    if (idxSubmitId === -1) {
      idxSubmitId = lastCol;
      sheet.getRange(1, idxSubmitId + 1).setValue('_submitId');
      try { sheet.hideColumns(idxSubmitId + 1); } catch (e) {
        Logger.log('No se pudo ocultar la columna técnica _submitId: ' + e.message);
      }
      headersActuales.push('_submitId');
    }

    if (submitId) {
      // Compatibilidad con los envíos ya registrados en Script Properties.
      const previo = props.getProperty('sid_' + submitId);
      if (previo) {
        Logger.log("DUPLICADO ignorado por propiedad — submitId=" + submitId);
        return previo;
      }

      // La búsqueda en la hoja es la fuente persistente y sobrevive a la
      // limpieza/expiración de propiedades. LockService evita carreras simultáneas.
      const lastRow = sheet.getLastRow();
      if (lastRow >= 2) {
        const ids = sheet.getRange(2, idxSubmitId + 1, lastRow - 1, 1).getDisplayValues();
        const existe = ids.some(row => String(row[0]).trim() === submitId);
        if (existe) {
          const mensajeExistente = 'Visita ya registrada (envío duplicado ignorado).';
          try { props.setProperty('sid_' + submitId, mensajeExistente); } catch (e) {}
          Logger.log('DUPLICADO ignorado por columna _submitId — submitId=' + submitId);
          return mensajeExistente;
        }
      }
    }

    // Fecha/hora real de la visita capturada en el dispositivo.
    // Compatibilidad: clientes antiguos que no envíen este campo usan la hora del servidor.
    let fecha = new Date();
    if (data._fechaVisitaISO) {
      const fechaDispositivo = new Date(data._fechaVisitaISO);
      if (!isNaN(fechaDispositivo.getTime())) fecha = fechaDispositivo;
    }

    const gimnasioLimpio = sanitizarNombre(data.gimnasio || "Sin Gimnasio");

    let motivoMuestra = "";
    const motivoRaw   = data.motivos !== undefined ? data.motivos
                      : data.motivo  !== undefined ? data.motivo : "";
    if (Array.isArray(motivoRaw)) {
      motivoMuestra = motivoRaw.filter(m => m && String(m).trim()).join(" + ");
    } else {
      motivoMuestra = String(motivoRaw).trim();
    }
    const otroRaw = String(data.otroMotivo || "").trim();
    if (otroRaw) motivoMuestra = motivoMuestra ? motivoMuestra + " + " + otroRaw : otroRaw;
    if (!motivoMuestra) motivoMuestra = "Sin especificar";

    Logger.log("MOTIVO: " + motivoMuestra);
    Logger.log("GIMNASIO: " + gimnasioLimpio);
    Logger.log("TÉCNICO: " + (data.tecnico || "—"));
    Logger.log("FOTOS: " + (Array.isArray(data.archivos) ? data.archivos.length : typeof data.archivos));

    let numero   = Number(props.getProperty("contador_remitos")) || 0;
    if (numero < 1) numero = Math.max(sheet.getLastRow(), 1);
    const remitoGenerado = "R-" + ("0000" + numero).slice(-4);
    props.setProperty("contador_remitos", numero + 1);
    Logger.log("REMITO: " + remitoGenerado);

    const headers   = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    Logger.log("HEADERS: " + JSON.stringify(headers));

    const nuevaFila = new Array(headers.length).fill("");
    function setVal(col, val) {
      const idx = buscarColumna(headers, col);
      if (idx !== -1) nuevaFila[idx] = val;
      else Logger.log("COLUMNA NO ENCONTRADA: '" + col + "'");
    }

    setVal("marca temporal", fecha);
    setVal("técnico",        data.tecnico   || "");
    setVal("gimnasio",       gimnasioLimpio);
    setVal("motivo",         motivoMuestra);
    setVal("remito",         remitoGenerado);
    setVal("reparación",     data.reparacion || "No");
    setVal("tapizado",       data.tapizado   || "No");
    setVal("ubicación",      (data.lat && data.lng) ? `${data.lat}, ${data.lng}` : "");
    setVal("facturado",      "Pendiente");
    setVal("pagado",         "Pendiente");
    if (submitId) nuevaFila[idxSubmitId] = submitId;

    let linkPrimeraFoto    = "";
    let nombrePrimeraFoto  = "";
    let linksTodasLasFotos = [];
    let linkCarpetaGimnasio = "";
    const tz      = Session.getScriptTimeZone();
    const añoStr  = Utilities.formatDate(fecha, tz, "yyyy");
    const mesesEsp = ["Enero","Febrero","Marzo","Abril","Mayo","Junio",
                      "Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
    const mesStr  = Utilities.formatDate(fecha, tz, "MM") + "-" + mesesEsp[fecha.getMonth()];

    let carpetaGimnasio = null;
    try {
      const carpetaPrincipal = obtenerOCrearCarpeta(DriveApp, "Fotos Gimnasios");
      carpetaGimnasio = obtenerOCrearCarpeta(
        obtenerOCrearCarpeta(obtenerOCrearCarpeta(carpetaPrincipal, añoStr), mesStr),
        gimnasioLimpio
      );
      // FIX v3.3: guardar URL de la carpeta para meterla en la fila
      linkCarpetaGimnasio = carpetaGimnasio.getUrl();
      Logger.log("CARPETA DRIVE: " + carpetaGimnasio.getName() + " | URL: " + linkCarpetaGimnasio);
    } catch(errCarpeta) {
      Logger.log("ERROR creando carpeta: " + errCarpeta.message);
    }

    // PDF de visita
    if (carpetaGimnasio) {
      try {
        const fechaStr = Utilities.formatDate(fecha, tz, "dd/MM/yyyy HH:mm");
        const htmlPDF  = `<div style="font-family:Arial,sans-serif;color:#333;padding:20px;">
          <h1 style="color:#1a73e8;">Informe de Visita: ${remitoGenerado}</h1>
          <p><b>Fecha:</b> ${fechaStr}</p>
          <p><b>Gimnasio:</b> ${gimnasioLimpio}</p>
          <p><b>Técnico:</b> ${data.tecnico || "—"}</p>
          <p><b>Motivo:</b> ${motivoMuestra}</p>
        </div>`;
        const blobPDF = Utilities.newBlob(htmlPDF, MimeType.HTML).getAs(MimeType.PDF);
        blobPDF.setName(`${remitoGenerado}.pdf`);
        carpetaGimnasio.createFile(blobPDF);
        Logger.log("PDF de visita OK");
      } catch(errPDF) {
        Logger.log("ERROR PDF: " + errPDF.message);
      }
    }

    // Subir fotos
    if (carpetaGimnasio && Array.isArray(data.archivos) && data.archivos.length > 0) {
      Logger.log("Subiendo " + data.archivos.length + " foto(s)...");
      data.archivos.forEach((archivo, i) => {
        try {
          if (!archivo.base64Data || !archivo.mimeType || !archivo.name) {
            Logger.log("Foto " + i + " inválida: faltan campos"); return;
          }
          const bytes     = Utilities.base64Decode(archivo.base64Data);
          const extension = (archivo.name.split('.').pop() || 'jpg').toLowerCase();
          const nombre    = `${remitoGenerado} - ${gimnasioLimpio} - ${i + 1}.${extension}`;
          const blob      = Utilities.newBlob(bytes, archivo.mimeType, nombre);
          const file      = carpetaGimnasio.createFile(blob);
          const url       = file.getUrl();
          linksTodasLasFotos.push(url);
          if (i === 0) { linkPrimeraFoto = url; nombrePrimeraFoto = nombre; }
          Logger.log("Foto " + (i+1) + " SUBIDA OK → " + url);
        } catch(errFoto) {
          Logger.log("ERROR foto " + i + ": " + errFoto.message);
        }
      });
    } else {
      Logger.log("Sin archivos adjuntos para subir a Drive.");
    }

    // ── Encontrar columna de foto ──────────────────────────────
    let idxFotos = -1;
    const nombresColumnaFoto = ["foto", "fotos", "link", "imagen", "picture", "archivo"];
    for (const nombre of nombresColumnaFoto) {
      idxFotos = buscarColumna(headers, nombre);
      if (idxFotos !== -1) {
        Logger.log("Columna foto encontrada: '" + headers[idxFotos] + "' en col " + (idxFotos+1));
        break;
      }
    }
    if (idxFotos === -1) {
      Logger.log("ADVERTENCIA: No se encontró columna de foto. Agregando al final...");
      idxFotos = headers.length;
      sheet.getRange(1, idxFotos + 1).setValue("Foto");
      while (nuevaFila.length <= idxFotos) nuevaFila.push("");
    }
    if (linkPrimeraFoto) {
      nuevaFila[idxFotos] = linkPrimeraFoto;
      Logger.log("Link primera foto asignado: " + linkPrimeraFoto);
    }

    // FIX v3.3: guardar linkCarpeta en columna "Carpeta" (se crea si no existe)
    if (linkCarpetaGimnasio) {
      let idxCarpeta = buscarColumna(headers, "carpeta");
      if (idxCarpeta === -1) {
        idxCarpeta = headers.length + (idxFotos === headers.length ? 1 : 0);
        sheet.getRange(1, idxCarpeta + 1).setValue("Carpeta Drive");
        while (nuevaFila.length <= idxCarpeta) nuevaFila.push("");
      }
      nuevaFila[idxCarpeta] = linkCarpetaGimnasio;
    }

    // ── Insertar fila ────────────────────────────────────────────
    sheet.appendRow(nuevaFila);
    const filaInsertada = sheet.getLastRow();
    Logger.log("Fila insertada en: " + filaInsertada);

    // ── RichText del link de foto ──────────────────────────────
    if (linkPrimeraFoto && nombrePrimeraFoto) {
      try {
        const rich = SpreadsheetApp.newRichTextValue()
          .setText(nombrePrimeraFoto)
          .setLinkUrl(linkPrimeraFoto)
          .build();
        sheet.getRange(filaInsertada, idxFotos + 1).setRichTextValue(rich);
        Logger.log("RichText aplicado OK");
      } catch(errRich) {
        Logger.log("RichText falló (no crítico): " + errRich.message);
      }
    }

    // Tapizados
    if (data.reparacion === "Si" && data.tapizado === "Si") {
      try {
        verificarYCrearPestañaTapizados(spreadsheet);
        const sheetTap   = spreadsheet.getSheetByName("Tapizados");
        const headersTap = sheetTap.getDataRange().getValues()[0];
        const filaTap    = new Array(headersTap.length).fill("");
        const setTV      = (col, val) => { const idx = buscarColumna(headersTap, col); if (idx !== -1) filaTap[idx] = val; };
        setTV("remito",           remitoGenerado);
        setTV("fecha",            fecha);
        setTV("gimnasio",         gimnasioLimpio);
        setTV("técnico",          data.tecnico || "");
        setTV("fotos originales", linksTodasLasFotos.join(","));
        setTV("estado",           "Pendiente");
        sheetTap.appendRow(filaTap);
        Logger.log("Tapizados OK");
      } catch(errTap) { Logger.log("ERROR Tapizados: " + errTap.message); }
    }

    CacheService.getScriptCache().remove("historial_visitas_turbo");
    registrarEnHistorialAnual(fecha, gimnasioLimpio, data.tecnico || "", motivoMuestra, remitoGenerado);
    try { aplicarDiseñoHoja(sheet); } catch(e) {}

    const msg = `Remito ${remitoGenerado} creado ✅` +
      (linksTodasLasFotos.length > 0 ? ` (${linksTodasLasFotos.length} foto(s) en Drive)` : " (sin fotos en Drive)");
    Logger.log(msg);

    if (submitId) {
      try {
        props.setProperty('sid_' + submitId, msg);
        const sidKeys = Object.keys(props.getProperties()).filter(function(k) { return k.startsWith('sid_'); });
        if (sidKeys.length > 200) {
          sidKeys.slice(0, sidKeys.length - 200).forEach(function(k) { try { props.deleteProperty(k); } catch(de) {} });
        }
      } catch(pe) { Logger.log("WARN submitId: " + pe.message); }
    }

    return msg;

  } catch(error) {
    Logger.log("ERROR CRÍTICO procesarYGuardarTodo: " + error.message + "\n" + error.stack);
    throw new Error("Error al guardar: " + error.message);
  } finally {
    lock.releaseLock();
  }
}

// ── HISTORIAL TURBO ───────────────────────────────────────────
function obtenerRegistroHistorico(payload) {
  const cache = CacheService.getScriptCache();
  const cacheKey = "historial_visitas_presupuesto_v2";
  if (payload && payload.forzar) cache.remove(cacheKey);
  else { const cd=cache.get(cacheKey); if(cd) return JSON.parse(cd); }
  try {
    const sheet=getHojaPrincipal(), datos=sheet.getDataRange().getValues();
    if(datos.length<2) return [];
    const headers=datos[0], idxFecha=buscarColumna(headers,"marca temporal"),
      idxGym=buscarColumna(headers,"gimnasio"), idxMotivo=buscarColumna(headers,"motivo"),
      idxTecnico=buscarColumna(headers,"técnico"), idxRemito=buscarColumna(headers,"remito"),
      idxFacturado=buscarColumna(headers,"facturado"), idxFoto=buscarColumna(headers,"subir foto"),
      idxCarpeta=buscarColumna(headers,"carpeta drive");
    if(idxFecha<0||idxGym<0) throw new Error("No se encontraron las columnas Marca temporal y Gimnasio.");
    const usados=new Set(), emit=getSpreadsheet().getSheetByName(PLANILLA_EMITIDOS);
    if(emit&&emit.getLastRow()>=2){
      const ed=emit.getDataRange().getValues(), eh=ed[0], ixR=buscarColumna(eh,"remito"), ixT=buscarColumna(eh,"marca temporal visita");
      for(let i=1;i<ed.length;i++){
        if(ixR>=0&&String(ed[i][ixR]||"").trim()) usados.add("R:"+String(ed[i][ixR]).trim().toLowerCase());
        if(ixT>=0&&String(ed[i][ixT]||"").trim()) usados.add("T:"+String(ed[i][ixT]).trim());
      }
    }
    let fotoRich=[];
    if(idxFoto>=0) try{fotoRich=sheet.getRange(2,idxFoto+1,datos.length-1,1).getRichTextValues();}catch(e){}
    const historial=[], zona=Session.getScriptTimeZone();
    for(let i=1;i<datos.length;i++){
      const fechaObj=parseDateSeguro(datos[i][idxFecha]); if(!fechaObj) continue;
      const facturado=idxFacturado>=0?String(datos[i][idxFacturado]||"").trim():"";
      const remito=idxRemito>=0?String(datos[i][idxRemito]||"").trim():"";
      const marcaTemporal=datos[i][idxFecha] instanceof Date
        ?Utilities.formatDate(datos[i][idxFecha],zona,"yyyy-MM-dd'T'HH:mm:ss"):String(datos[i][idxFecha]||"").trim();
      if((remito&&usados.has("R:"+remito.toLowerCase()))||usados.has("T:"+marcaTemporal)) continue;
      let fotoUrl="";
      try{const rt=fotoRich[i-1]&&fotoRich[i-1][0];if(rt){fotoUrl=rt.getLinkUrl()||"";if(!fotoUrl&&rt.getRuns)rt.getRuns().some(run=>{const u=run.getLinkUrl();if(u){fotoUrl=u;return true;}return false;});}}catch(e){}
      const fotoRaw=idxFoto>=0?String(datos[i][idxFoto]||"").trim():"";
      if(!fotoUrl&&/^https?:\/\//i.test(fotoRaw))fotoUrl=fotoRaw;
      historial.push({
        gym:normalizarTexto(String(datos[i][idxGym]||"")), año:fechaObj.getFullYear(), mes:fechaObj.getMonth(), dia:fechaObj.getDate(),
        fechaStr:Utilities.formatDate(fechaObj,zona,"dd/MM/yyyy"), fechaHoraStr:Utilities.formatDate(fechaObj,zona,"dd/MM/yyyy HH:mm"),
        fechaKey:marcaTemporal, fila:i+1, motivo:idxMotivo!==-1?String(datos[i][idxMotivo]||""):"",
        tecnico:idxTecnico!==-1?String(datos[i][idxTecnico]||""):"", remito:remito, fotoUrl:fotoUrl, fotoTexto:fotoRaw,
        facturado:facturado, necesitaReparacion:buscarColumna(headers,"necesita reparación")!==-1?String(datos[i][buscarColumna(headers,"necesita reparación")]||""):"",
        carpetaUrl:idxCarpeta!==-1?String(datos[i][idxCarpeta]||""):""
      });
    }
    cache.put(cacheKey,JSON.stringify(historial),21600); return historial;
  }catch(e){Logger.log("ERROR obtenerRegistroHistorico: "+e.message);throw e;}
}

// ── REPARACIONES PENDIENTES v3.3 ──────────────────────────────
// ── REPARACIONES PENDIENTES OPTIMIZADA ──────────────────────────────
function obtenerReparacionesPendientes(payload) {
  try {
    const dias    = Number((payload || {}).dias) || 90;
    const sheet   = getHojaPrincipal();
    const datos   = sheet.getDataRange().getValues();
    if (datos.length < 2) return [];
    
    const headers      = datos[0];
    const idxFecha     = buscarColumna(headers, "marca temporal");
    const idxGym       = buscarColumna(headers, "gimnasio");
    const idxMotivo    = buscarColumna(headers, "motivo");
    const idxTecnico   = buscarColumna(headers, "técnico");
    const idxFoto      = buscarColumna(headers, "foto");
    const idxCarpeta   = buscarColumna(headers, "carpeta");
    const idxRemito    = buscarColumna(headers, "remito");
    const idxNecesita  = buscarColumna(headers, "necesita reparaci");
    const idxFacturado = buscarColumna(headers, "facturado");
    const idxPago      = buscarColumna(headers, "pagado");

    const zona  = Session.getScriptTimeZone();
    const corte = new Date(Date.now() - dias * 24 * 60 * 60 * 1000);

    // OPTIMIZACIÓN 1: Encontrar desde qué fila empezar para NO procesar miles de filas viejas
    let filaInicio = 1;
    for (let i = Math.max(1, datos.length - 1500); i < datos.length; i++) {
      const fObj = parseDateSeguro(datos[i][idxFecha]);
      if (fObj && fObj >= corte) { filaInicio = i; break; }
    }

    // Leer RichText solo del bloque que nos importa
    let richTextsFoto = null;
    if (idxFoto !== -1) {
      try {
        const cantFilas = datos.length - filaInicio;
        if (cantFilas > 0) {
          richTextsFoto = sheet.getRange(filaInicio + 1, idxFoto + 1, cantFilas, 1).getRichTextValues();
        }
      } catch(e) { Logger.log("WARN getRichTextValues: " + e.message); }
    }

    // Cross-reference con Presupuestos_Emitidos
    const facturaByRemito = {}, totalByRemito = {};
    try {
      const emitSheet = getSpreadsheet().getSheetByName("Presupuestos_Emitidos");
      if (emitSheet) {
        const ed = emitSheet.getDataRange().getValues();
        const eh = ed[0];
        const iER = buscarColumna(eh, "remito"), iEF = buscarColumna(eh, "factura"), iET = buscarColumna(eh, "importe");
        for (let j = 1; j < ed.length; j++) {
          const r = String(ed[j][iER] || "").trim();
          const f = String(ed[j][iEF] || "").trim();
          const t = Number(ed[j][iET] || 0);
          if (r && f) { facturaByRemito[r] = f; totalByRemito[r] = t; }
        }
      }
    } catch(ex) { }

    const result = [];
    for (let i = filaInicio; i < datos.length; i++) {
      const fechaObj = parseDateSeguro(datos[i][idxFecha]);
      if (!fechaObj || fechaObj < corte) continue;
      
      const motivo = String(datos[i][idxMotivo] || "").trim();
      const tieneRep = motivo.toLowerCase().includes("reparaci") || motivo.includes("+")
                    || motivo.toLowerCase().includes("revision") || motivo.toLowerCase().includes("revisión");
      if (!tieneRep) continue;

      const remito    = idxRemito    !== -1 ? String(datos[i][idxRemito]  || "").trim() : "";
      const facturado = facturaByRemito[remito] || (idxFacturado !== -1 ? String(datos[i][idxFacturado]).trim() : "");
      const pago      = idxPago      !== -1 ? String(datos[i][idxPago]).trim() : "";

      let fotoUrl = '';
      if (richTextsFoto && richTextsFoto[i - filaInicio]) {
        try {
          const rt = richTextsFoto[i - filaInicio][0];
          if (rt) {
            const runs = rt.getRuns();
            for (const run of runs) {
              const url = run.getLinkUrl();
              if (url && url.startsWith('http')) { fotoUrl = url; break; }
            }
            if (!fotoUrl) {
              const u = rt.getLinkUrl();
              if (u && u.startsWith('http')) fotoUrl = u;
            }
          }
        } catch(e) {}
      }

      // OPTIMIZACIÓN 2: Evitamos hacer peticiones a DriveApp aquí. Directamente leemos la celda.
      let linkCarpeta = '';
      if (idxCarpeta !== -1) {
        linkCarpeta = String(datos[i][idxCarpeta] || '').trim();
      }

      result.push({
        fechaStr:    Utilities.formatDate(fechaObj, zona, "dd/MM/yyyy"),
        gym:         String(datos[i][idxGym] || "").toUpperCase().trim(),
        tecnico:     idxTecnico !== -1 ? String(datos[i][idxTecnico] || "").trim() : "",
        motivo:      motivo,
        remito:      remito,
        facturado:   facturado,
        pago:        pago,
        necesitaRep: idxNecesita !== -1 ? String(datos[i][idxNecesita]).toLowerCase().trim() === "si" : false,
        totalARCA:   totalByRemito[remito] || 0,
        foto:        fotoUrl,
        linkCarpeta: linkCarpeta,
      });
    }

    result.sort(function(a, b) {
      return b.fechaStr.split('/').reverse().join('').localeCompare(a.fechaStr.split('/').reverse().join(''));
    });
    return result;
  } catch(e) {
    Logger.log("ERROR obtenerReparacionesPendientes: " + e.message);
    return [];
  }
}

// ── ACTUALIZAR PAGO EN COL H ──────────────────────────────────
function actualizarPagoReparacion(payload) {
  try {
    const gym    = normalizarTexto(String(payload.gym   || ""));
    const remito = String(payload.remito || "").trim();
    const pago   = String(payload.pago   || "Pagado").trim();
    const sheet   = getHojaPrincipal();
    const datos   = sheet.getDataRange().getValues();
    const headers = datos[0];
    const idxGym    = buscarColumna(headers, "gimnasio");
    const idxRemito = buscarColumna(headers, "remito");
    const idxPago   = buscarColumna(headers, "pagado");
    if (idxPago === -1) return false;
    for (let i = 1; i < datos.length; i++) {
      if (remito && idxRemito !== -1) { if (String(datos[i][idxRemito]).trim() !== remito) continue; }
      else { if (normalizarTexto(String(datos[i][idxGym] || "")) !== gym) continue; }
      sheet.getRange(i + 1, idxPago + 1).setValue(pago);
      Logger.log("actualizarPagoReparacion: fila " + (i+1) + " → " + pago);
      return true;
    }
    return false;
  } catch(e) { Logger.log("ERROR actualizarPagoReparacion: " + e.message); return false; }
}

// ── ACTUALIZAR DESCRIPCIÓN EN PRESUPUESTOS_EMITIDOS ───────────
function actualizarDescripcionEmitido(payload) {
  try {
    const ss    = getSpreadsheet();
    const sheet = ss.getSheetByName("Presupuestos_Emitidos");
    if (!sheet) return { ok: false, error: "Hoja no encontrada" };
    const datos   = sheet.getDataRange().getValues();
    const headers = datos[0];
    const idxRemito = buscarColumna(headers, "remito");
    const idxFact   = buscarColumna(headers, "factura");
    const idxTotal  = buscarColumna(headers, "importe");
    let idxDesc = buscarColumna(headers, "descripcion");
    if (idxDesc === -1) { idxDesc = headers.length; sheet.getRange(1, idxDesc + 1).setValue("Descripcion"); }
    const remitoTarget = String(payload.remito  || "").trim();
    const factTarget   = String(payload.factura || "").trim();
    const descripcion  = String(payload.descripcion || "").trim();
    const total        = Number(payload.total || 0);
    let modificadas = 0;
    for (let i = 1; i < datos.length; i++) {
      const r = idxRemito !== -1 ? String(datos[i][idxRemito] || "").trim() : "";
      const f = idxFact   !== -1 ? String(datos[i][idxFact]   || "").trim() : "";
      if (!(remitoTarget && r === remitoTarget) && !(factTarget && f === factTarget)) continue;
      if (descripcion) sheet.getRange(i + 1, idxDesc + 1).setValue(descripcion);
      if (total > 0 && idxTotal !== -1 && Number(datos[i][idxTotal] || 0) === 0)
        sheet.getRange(i + 1, idxTotal + 1).setValue(total);
      modificadas++;
      if (remitoTarget && r === remitoTarget) break;
    }
    return { ok: true, modificadas };
  } catch(e) { Logger.log("ERROR actualizarDescripcionEmitido: " + e.message); return { ok: false, error: e.message }; }
}

// ── CALENDARIO WEB ────────────────────────────────────────────
function obtenerDatosCalendarioWeb() {
  try {
    const sheet   = getHojaPrincipal();
    const datos   = sheet.getDataRange().getValues();
    if (datos.length < 2) return [];
    const headers    = datos[0];
    const idxFecha   = buscarColumna(headers, "marca temporal");
    const idxTecnico = buscarColumna(headers, "técnico");
    const idxGym     = buscarColumna(headers, "gimnasio");
    const resultado  = [];
    const zona       = Session.getScriptTimeZone();
    for (let i = 1; i < datos.length; i++) {
      const dateObj = parseDateSeguro(datos[i][idxFecha]);
      const tecnico = String(datos[i][idxTecnico] || "").trim();
      const gym     = idxGym !== -1 ? String(datos[i][idxGym]).trim() : "Gimnasio";
      if (!dateObj || !tecnico) continue;
      resultado.push({
        año:     Number(dateObj.getFullYear()),
        mes:     Number(dateObj.getMonth()),
        dia:     Number(dateObj.getDate()),
        hora:    Utilities.formatDate(dateObj, zona, "HH:mm"),
        tecnico: tecnico.charAt(0).toUpperCase() + tecnico.slice(1).toLowerCase(),
        gym:     gym
      });
    }
    return resultado;
  } catch(e) { return []; }
}

// ── TAPIZADOS — CREAR PESTAÑA ─────────────────────────────────
function verificarYCrearPestañaTapizados(spreadsheet) {
  let sheet = spreadsheet.getSheetByName("Tapizados");
  if (!sheet) {
    sheet = spreadsheet.insertSheet("Tapizados");
    const headers = ["Remito","Fecha","Gimnasio","Técnico","Fotos Originales","Fotos Cotizadas",
                     "Detalle (Cantidades)","Precios Unitarios","Subtotales",
                     "Total Tapicero","Total Cliente","Estado"];
    sheet.appendRow(headers);
    sheet.getRange("A1:L1").setBackground("#1a73e8").setFontColor("white").setFontWeight("bold");
    sheet.setFrozenRows(1);
  }
}

// ── FACTURACIÓN (utilidad interna) ────────────────────────────
function sincronizarFacturacionForm4(gymLimpio, fechaStr, nuevoEstado, remito) {
  try {
    const sheet   = getHojaPrincipal();
    const datos   = sheet.getDataRange().getValues();
    const headers = datos[0];
    const idxFecha     = buscarColumna(headers, "marca temporal");
    const idxGym       = buscarColumna(headers, "gimnasio");
    const idxFacturado = buscarColumna(headers, "facturado");
    const idxPago      = buscarColumna(headers, "pagado");
    const idxRemito    = buscarColumna(headers, "remito");
    if (idxFacturado === -1) return false;
    const zona         = Session.getScriptTimeZone();
    const gymNorm      = normalizarTexto(gymLimpio || "");
    const remitoLimpio = String(remito || "").trim();
    const esPago       = String(nuevoEstado).toLowerCase().startsWith("pagado");
    let modificados    = 0;
    for (let i = 1; i < datos.length; i++) {
      if (remitoLimpio && idxRemito !== -1) {
        if (String(datos[i][idxRemito] || "").trim() !== remitoLimpio) continue;
      } else {
        const gRow = normalizarTexto(String(datos[i][idxGym] || ""));
        if (gRow !== gymNorm) continue;
        if (fechaStr) {
          const dateObj = parseDateSeguro(datos[i][idxFecha]);
          if (!dateObj) continue;
          if (Utilities.formatDate(dateObj, zona, "dd/MM/yyyy") !== fechaStr) continue;
        }
      }
      if (esPago) {
        if (idxPago !== -1) sheet.getRange(i + 1, idxPago + 1).setValue("Pagado");
      } else {
        const valorColG = String(nuevoEstado).toLowerCase().startsWith("factura ")
          ? "facturado" : nuevoEstado;
        sheet.getRange(i + 1, idxFacturado + 1).setValue(valorColG);
      }
      modificados++;
      if (remitoLimpio || fechaStr) break;
    }
    Logger.log("sincronizarFacturacionForm4: " + modificados + " fila(s) — " + (esPago ? "col H" : "col G") + " = " + nuevoEstado);
    return modificados > 0;
  } catch (e) {
    Logger.log("ERROR sincronizarFacturacionForm4: " + e.message);
    return false;
  }
}

function verificarYCrearPestañaGenerica(spreadsheet, nombreHoja) {
  let sheet = spreadsheet.getSheetByName(nombreHoja);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(nombreHoja);
    // FIX v3.3 ③: agregadas columnas "Tipo" y "Remito" para clasificar Abono vs Reparacion
    const headers = ["ID","Fecha","Gimnasio","Atributo Extra","Total",
                     "Items (JSON)","Estado","Pagado","CUIT","Fecha Visita","Nº Factura",
                     "Tipo","Remito"];
    sheet.appendRow(headers);
    sheet.getRange("A1:M1").setBackground("#1a73e8").setFontColor("white").setFontWeight("bold");
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(6, 400);
  } else {
    // Si la hoja ya existe, verificar que tenga las columnas nuevas y agregarlas si no
    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    if (buscarColumna(headers, "tipo") === -1) {
      sheet.getRange(1, headers.length + 1).setValue("Tipo");
    }
    if (buscarColumna(headers, "remito") === -1) {
      const hActualizado = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
      sheet.getRange(1, hActualizado.length + 1).setValue("Remito");
    }
  }
  return sheet;
}

// ── DOCUMENTOS BD ────────────────────────────────────────────
function guardarDocumentoBD(payload) {
  const ss    = getSpreadsheet();
  const sheet = ss.getSheetByName(payload.hoja);
  if (!sheet) throw new Error("No se encontró la hoja: " + payload.hoja);
  const d        = payload.datos;
  const itemsStr = typeof d.items === 'string' ? d.items : JSON.stringify(d.items || []);
 
  const data    = sheet.getDataRange().getValues();      // UNA sola lectura (antes eran dos)
  const headers = data[0].slice();
  let idxTipo   = buscarColumna(headers, "tipo");
  let idxRemito = buscarColumna(headers, "remito");
  let idxNC     = buscarColumna(headers, "nota cr");
 
  // AUTO-CREAR COLUMNAS SI NO EXISTEN EN EL SHEET
  if (idxTipo === -1) {
    idxTipo = headers.length;
    sheet.getRange(1, idxTipo + 1).setValue("Tipo");
    headers.push("Tipo");
  }
  if (idxRemito === -1) {
    idxRemito = headers.length;
    sheet.getRange(1, idxRemito + 1).setValue("Remito");
    headers.push("Remito");
  }
  // "Nota Credito" sólo se crea si el documento ya trae una (la crea el sincronizador)
  if (idxNC === -1 && d.numNC) {
    idxNC = headers.length;
    sheet.getRange(1, idxNC + 1).setValue(COL_NC_HEADER);
    headers.push(COL_NC_HEADER);
  }
 
  const fila = [d.id, d.fecha||"", d.cliente||"", d.atributoExtra||"",
                d.total||0, itemsStr, d.estado||"Pendiente", d.pagado||"Pendiente",
                d.cuit||"", d.fechaVisita||"", d.numFactura||""];
  while (fila.length < headers.length) fila.push("");
  fila[idxTipo]   = d.tipoDoc  || "";
  fila[idxRemito] = d.remito   || "";
 
  let modificado = false;
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(d.id)) {
      const existente = data[i];
      // No pisar columnas que el panel no maneja (ni la Nota Crédito que puso el sincronizador)
      for (let k = 11; k < fila.length; k++) {
        if (k === idxTipo || k === idxRemito || k === idxNC) continue;
        if (existente[k] !== undefined && fila[k] === "") fila[k] = existente[k];
      }
      if (idxNC !== -1) fila[idxNC] = d.numNC ? d.numNC : (existente[idxNC] || "");
      sheet.getRange(i+1,1,1,fila.length).setValues([fila]);
      modificado = true; break;
    }
  }
  if (!modificado) {
    if (idxNC !== -1) fila[idxNC] = d.numNC || "";
    sheet.appendRow(fila);
  }
  return "Guardado exitoso";
}
 

function obtenerDocumentosBD(payload) {
  try {
    const sheet = getSpreadsheet().getSheetByName(payload.hoja);
    if (!sheet) return [];
    const data    = sheet.getDataRange().getValues();
    const headers = data[0];
    const idxTipo   = buscarColumna(headers, "tipo");
    const idxRemito = buscarColumna(headers, "remito");
    const idxNC     = buscarColumna(headers, "nota cr");
    const docs = [];
    for (let i = 1; i < data.length; i++) {
      let parsedItems = [];
      try { parsedItems = JSON.parse(data[i][5] || "[]"); }
      catch(e) { parsedItems = [{tipo:"Error",desc:"Datos ilegibles",cant:1,precio:0}]; }
      const tipoDoc = idxTipo   !== -1 ? String(data[i][idxTipo]   || "").trim() : "";
      const remito  = idxRemito !== -1 ? String(data[i][idxRemito] || "").trim() : "";
      const numNC   = idxNC     !== -1 ? String(data[i][idxNC]     || "").trim() : "";
      docs.push({
        id: data[i][0], fecha: data[i][1], cliente: data[i][2],
        atributoExtra: data[i][3], total: data[i][4], items: parsedItems,
        estado: data[i][6]||"Pendiente", pagado: data[i][7]||"Pendiente",
        cuit: data[i][8]||"", fechaVisita: data[i][9]||"", numFactura: data[i][10]||"",
        tipoDoc: tipoDoc,   // "Abono" | "Reparacion" | ""
        remito:  remito,
        numNC:   numNC,     // "NC B-0203" si la factura fue anulada por una nota de crédito
      });
    }
    return docs.reverse();
  } catch(e) { return []; }
}
function eliminarDocumentoBD(payload) {
  try {
    const sheet = getSpreadsheet().getSheetByName(payload.hoja);
    if (!sheet) return "No hay hoja";
    const data  = sheet.getDataRange().getValues();
    const idStr = String(payload.id);
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]) === idStr) { sheet.deleteRow(i+1); return "Eliminado 🗑️"; }
    }
    return "No encontrado";
  } catch(e) { throw new Error(e.message); }
}

// ── TRIGGERS ─────────────────────────────────────────────────
function setupTriggers() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (['recordatorioFacturacionMensual','alertaPresupuestosSinRespuesta','enviarResumenVisitas']
        .includes(t.getHandlerFunction())) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('recordatorioFacturacionMensual').timeBased().onMonthDay(4).atHour(8).create();
  ScriptApp.newTrigger('alertaPresupuestosSinRespuesta').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(9).create();
  ScriptApp.newTrigger('enviarResumenVisitas').timeBased().everyHours(2).create();
  Logger.log('✅ Triggers configurados.');
}

function recordatorioFacturacionMensual() {
  try {
    const ss    = getSpreadsheet();
    const sheet = ss.getSheetByName(PLANILLA_ABONOS);
    if (!sheet) return;
    const zona      = Session.getScriptTimeZone();
    const hoy       = new Date();
    const mesActual = hoy.getMonth();
    const nombresMeses = ['Enero','Febrero','Marzo','Abril','Mayo','Junio',
                          'Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
    const periodoStr = nombresMeses[mesActual] + ' ' + hoy.getFullYear();
    const maxRows    = Math.max(sheet.getLastRow(), 1);
    const data       = sheet.getRange(1,1,maxRows,22).getValues();
    const bgs        = sheet.getRange(1,1,maxRows,22).getBackgrounds();
    const pendientes = [], yaFacturados = [];
    for (let i = 0; i < data.length; i++) {
      if (!data[i][0] || String(data[i][0]).toLowerCase().includes('orden')) continue;
      const col     = 10 + mesActual;
      const factura = String(data[i][col]  || '').trim();
      const colorBg = String(bgs[i][col]   || '').toLowerCase();
      const enviado = colorBg.includes('93c47d') || colorBg.includes('6aa84f');
      if (!factura && !enviado) pendientes.push({ gym: String(data[i][1]).trim(), tipo: String(data[i][2]).trim() });
      else yaFacturados.push({ gym: String(data[i][1]).trim(), factura });
    }
    const lineas = ['RECORDATORIO DE FACTURACION — ' + periodoStr, '',
                    'PENDIENTES (' + pendientes.length + '):', ''];
    pendientes.forEach((a,i)  => lineas.push((i+1) + '. ' + a.gym + ' — ' + a.tipo));
    lineas.push('', 'YA FACTURADOS (' + yaFacturados.length + '):', '');
    yaFacturados.forEach((a,i) => lineas.push((i+1) + '. ' + a.gym + (a.factura ? ' — ' + a.factura : '')));
    lineas.push('', 'Panel: https://supporfitness.vercel.app/Informes/');
    MailApp.sendEmail({ to: 'serviciotecnico@support-fitness.com',
      subject: 'Facturacion ' + periodoStr + ' — ' + pendientes.length + ' pendientes',
      body: lineas.join('\n') });
    Logger.log('Recordatorio mensual OK. Pendientes: ' + pendientes.length);
  } catch(e) { Logger.log('recordatorioFacturacionMensual ERROR: ' + e.toString()); }
}

function alertaPresupuestosSinRespuesta() {
  try {
    const ss    = getSpreadsheet();
    const sheet = ss.getSheetByName('Presupuestos de Reparacion');
    if (!sheet) return;
    const data      = sheet.getDataRange().getValues();
    const headers   = data[0];
    const hoy       = new Date();
    const zona      = Session.getScriptTimeZone();
    const colFecha   = buscarColumna(headers, 'fecha');
    const colCliente = buscarColumna(headers, 'gimnasio');
    const colEstado  = buscarColumna(headers, 'estado');
    const colTotal   = buscarColumna(headers, 'total');
    const viejos     = [];
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][colEstado]||'').trim() !== 'Pendiente') continue;
      const fechaObj = parseDateSeguro(data[i][colFecha]);
      if (!fechaObj) continue;
      const dias = Math.floor((hoy - fechaObj) / (1000*60*60*24));
      if (dias < 7) continue;
      viejos.push({ cliente: String(data[i][colCliente]||'—'), dias,
                    total: Number(data[i][colTotal]||0),
                    fecha: Utilities.formatDate(fechaObj, zona, 'dd/MM/yyyy') });
    }
    if (!viejos.length) { Logger.log('alertaPresupuestos: ninguno +7 dias.'); return; }
    viejos.sort((a,b) => b.dias - a.dias);
    const lineas = ['PRESUPUESTOS SIN RESPUESTA — ' + Utilities.formatDate(hoy, zona, 'dd/MM/yyyy'),
                    'Presupuestos con mas de 7 dias en estado Pendiente:', ''];
    viejos.forEach((p,i) => {
      lineas.push((i+1) + '. ' + p.cliente);
      lineas.push('   Enviado: ' + p.fecha + ' (' + p.dias + ' dias sin respuesta)');
      lineas.push('   Monto: ' + (p.total > 0 ? '$' + Math.round(p.total).toLocaleString() : '—'));
      lineas.push('');
    });
    lineas.push('Panel: https://supporfitness.vercel.app/Informes/');
    MailApp.sendEmail({ to: 'serviciotecnico@support-fitness.com',
      subject: viejos.length + ' presupuesto(s) sin respuesta hace +7 dias',
      body: lineas.join('\n') });
    Logger.log('Alerta semanal OK. Viejos: ' + viejos.length);
  } catch(e) { Logger.log('alertaPresupuestosSinRespuesta ERROR: ' + e.toString()); }
}

// ── ENDPOINTS ─────────────────────────────────────────────────
function doGet(e) {
  return ContentService.createTextOutput(JSON.stringify({
    status: "ok", mensaje: "Support Fitness API v3.3 funcionando.",
    timestamp: new Date().toISOString()
  })).setMimeType(ContentService.MimeType.JSON);
}

// Nivel de acceso de cada acción. Toda acción debe figurar acá: lo que no está, se rechaza.
//   'public' → no necesita sesión (login, formulario de técnicos, tienda pública)
//   'admin'  → sesión válida de ADMIN o JEFE
//   'jefe'   → sesión válida de JEFE (operaciones sensibles: borrar, precios, notas de crédito, envíos de mail)

// ── CATÁLOGO Y CLIENTES DE PRESUPUESTOS DESDE GOOGLE SHEETS ──────────────
// El catálogo puede estar en stock!A:E (formato de la lista de precios) o,
// si A:E está ocupado por el inventario de la tienda, en stock!G:K.
// Se detecta por encabezados para no pisar datos de inventario.
const SF_CAT_COL_FALLBACK = 7;
function _sfColumnaCatalogo_(sh) {
  const lastCol = Math.max(5, sh.getLastColumn());
  const a = sh.getRange(1, 1, 1, 5).getDisplayValues()[0].map(_sfNormalizarHeader_);
  const tieneCatalogoA = a.includes('categoria') && a.includes('producto') && a.includes('precio') && a.includes('moneda') && a.includes('activo');
  if (tieneCatalogoA) return 1;
  const g = lastCol >= 11 ? sh.getRange(1, 7, 1, 5).getDisplayValues()[0].map(_sfNormalizarHeader_) : [];
  const tieneCatalogoG = g.includes('categoria') && g.includes('producto') && g.includes('precio') && g.includes('moneda') && g.includes('activo');
  return tieneCatalogoG ? 7 : SF_CAT_COL_FALLBACK;
}
function _sfIdxHeaderCat_(h, aliases, fallback) {
  const n = (h || []).map(_sfNormalizarHeader_);
  for (const a of aliases) { const i=n.indexOf(_sfNormalizarHeader_(a)); if(i>=0) return i; }
  return fallback;
}
function obtenerCatalogoPresupuestos() {
  const sh=getSpreadsheet().getSheetByName("stock");
  if(!sh) throw new Error("No existe la pestaña stock.");
  const n=sh.getLastRow(); if(n<2) return [];
  const colCatalogo=_sfColumnaCatalogo_(sh);
  const v=sh.getRange(1,colCatalogo,n,5).getValues(), h=v[0];
  const c=[_sfIdxHeaderCat_(h,["categoria","rubro"],0),_sfIdxHeaderCat_(h,["producto","item","repuesto","servicio","nombre"],1),_sfIdxHeaderCat_(h,["precio","valor","importe"],2),_sfIdxHeaderCat_(h,["moneda","divisa"],3),_sfIdxHeaderCat_(h,["activo","habilitado","estado"],4)];
  return v.slice(1).map(r=>({categoria:String(r[c[0]]||"Otros").trim()||"Otros",nombre:String(r[c[1]]||"").trim(),precio:(typeof r[c[2]]==="number"?r[c[2]]:Number(String(r[c[2]]||"0").replace(/[^0-9,.-]/g,"").replace(/\./g,"").replace(",","."))),moneda:String(r[c[3]]||"ARS").trim().toUpperCase()==="USD"?"USD":"ARS",activo:String(r[c[4]]||"SI").toUpperCase()}))
    .filter(x=>x.nombre && !["NO","FALSE","INACTIVO","0"].includes(x.activo) && isFinite(x.precio) && x.precio>=0);
}
function guardarPrecioCatalogo(p) {
  p=p||{}; const nombre=String(p.nombre||"").trim(), categoria=String(p.categoria||"Otros").trim(), precio=Number(p.precio), moneda=String(p.moneda||"ARS").toUpperCase()==="USD"?"USD":"ARS";
  if(!nombre || !isFinite(precio) || precio<0) throw new Error("Ingresá nombre y precio válido.");
  const sh=getSpreadsheet().getSheetByName("stock"); if(!sh) throw new Error("No existe la pestaña stock.");
  const lock=LockService.getScriptLock(); if(!lock.tryLock(10000)) throw new Error("La lista está ocupada. Reintentá.");
  try {
    const start=_sfColumnaCatalogo_(sh), headers=sh.getRange(1,start,1,5).getDisplayValues()[0];
    if(!headers.some(x=>String(x).trim())) sh.getRange(1,start,1,5).setValues([["Categoria","Producto","Precio","Moneda","Activo"]]);
    const last=sh.getLastRow(), rows=last>=2?sh.getRange(2,start,last-1,5).getValues():[];
    let fila=-1; for(let i=0;i<rows.length;i++) if(String(rows[i][1]||"").trim().toLowerCase()===nombre.toLowerCase()){fila=i+2;break;}
    if(fila<0) fila=Math.max(2,last+1);
    sh.getRange(fila,start,1,5).setValues([[categoria,nombre,precio,moneda,"SI"]]);
    return {ok:true,catalogo:obtenerCatalogoPresupuestos()};
  } finally {lock.releaseLock();}
}
function eliminarPrecioCatalogo(p) {
  const nombre=String((p||{}).nombre||"").trim(), sh=getSpreadsheet().getSheetByName("stock");
  if(!nombre || !sh) throw new Error("Falta producto o pestaña stock.");
  const last=sh.getLastRow(); if(last<2) return {ok:false};
  const start=_sfColumnaCatalogo_(sh), rows=sh.getRange(2,start,last-1,5).getValues();
  for(let i=0;i<rows.length;i++) if(String(rows[i][1]||"").trim().toLowerCase()===nombre.toLowerCase()){sh.getRange(i+2,start+4).setValue("NO");return {ok:true};}
  return {ok:false};
}
function obtenerClientesPresupuesto() {
  const ss=getSpreadsheet(), out=new Map(), cuitIndex=new Map();
  const src=[{hoja:"Base Abonos",tipo:"Abonado",gym:1,cuit:3,mail:8},{hoja:"No Abonados",tipo:"No abonado",gym:0,cuit:1,mail:2}];
  src.forEach(f=>{
    const sh=ss.getSheetByName(f.hoja); if(!sh || sh.getLastRow()<1) return;
    const data=sh.getDataRange().getDisplayValues(), h=data[0]||[];
    const cg=_sfIdxHeaderCat_(h,["cliente","gimnasio","nombre","consorcio"],f.gym), cc=_sfIdxHeaderCat_(h,["cuit","cuil","cuit cuil"],f.cuit), cm=_sfIdxHeaderCat_(h,["correo","correo electronico","mail","e-mail","email"],f.mail);
    data.forEach(r=>{
      const nombre=String(r[cg]||"").trim(); if(!nombre || /^(cliente|gimnasio|nombre)$/i.test(nombre)) return;
      const cuit=String(r[cc]||"").trim(), correo=String(r[cm]||"").trim(), dig=cuit.replace(/\D/g,"");
      const nombreKey=normalizarTexto(nombre), cuitKey=dig.length===11?"cuit:"+dig:"";
      let key=(cuitKey && cuitIndex.get(cuitKey)) || "nombre:"+nombreKey;
      let prev=out.get(key);
      if(!prev){prev={nombre,cuit,correo,tipo:f.tipo};out.set(key,prev);}
      else {
        if(!prev.cuit && cuit) prev.cuit=cuit;
        const mails=(String(prev.correo||"")+" / "+correo).split(/[;,/]+/).map(x=>x.trim()).filter(Boolean);
        prev.correo=Array.from(new Set(mails.map(x=>x.toLowerCase()))).join(" / ");
        if(f.tipo==="Abonado"){prev.nombre=nombre;prev.tipo=f.tipo;}
      }
      if(cuitKey)cuitIndex.set(cuitKey,key);
    });
  });
  return Array.from(out.values()).sort((a,b)=>a.nombre.localeCompare(b.nombre,"es"));
}
const SF_PERMISOS = {
  // Públicas
  verificarPassword: 'public', verificarPassTapicero: 'public', verificarVersion: 'public',
  cerrarSesionAdmin: 'public',
  obtenerRegistroHistorico: 'public', obtenerCronogramaDesdeSheet: 'public',
  procesarYGuardarTodo: 'public', obtenerUltimasCargasTecnico: 'public', obtenerAbonosTecnico: 'public',
  obtenerStock: 'public', comprarCarrito: 'public',
  // Administración
  validarSesionAdmin: 'admin', obtenerDatosCalendarioWeb: 'admin', obtenerHistorialAnual: 'admin',
  diagnosticarCompatibilidadZonas: 'admin',
  obtenerDocumentosBD: 'admin', guardarDocumentoBD: 'admin', sincronizarConBaseARCA: 'admin',
  obtenerAbonosBD: 'admin', actualizarFacturaAbono: 'admin',
  obtenerTapizadosPendientes: 'admin', guardarCotizacionDetallada: 'admin', obtenerPresupuestosArmados: 'admin',
  actualizarEstadoPresupuesto: 'admin', guardarPresupuestoEmitido: 'admin', actualizarPlantillaYExportarPDF: 'admin', obtenerHistorialPresupuestosEmitidos: 'admin', obtenerPDFPresupuestoEmitido: 'admin', actualizarEstadoPresupuestoEmitido: 'admin', guardarCorreoClientePresupuesto: 'admin',
  sincronizarFacturacionForm4: 'admin', actualizarPagoReparacion: 'admin', obtenerReparacionesPendientes: 'admin',
  actualizarDescripcionEmitido: 'admin', obtenerFacturaPDFDrive: 'admin', obtenerRevisionNotasCredito: 'admin',
  obtenerNoAbonadosBD: 'admin', guardarNoAbonado: 'admin', obtenerCandidatosNoAbonados: 'admin',
  renombrarClientePorCuit: 'admin',
  obtenerCatalogoPresupuestos: 'admin', obtenerClientesPresupuesto: 'admin', guardarPrecioCatalogo: 'admin', eliminarPrecioCatalogo: 'admin',
  // Sensibles (solo JEFE)
  eliminarDocumentoBD: 'jefe', actualizarPrecioDesde: 'jefe', eliminarPrecioDesde: 'jefe',
  actualizarPreciosMasivos: 'jefe', aplicarNotaCredito: 'jefe', eliminarNoAbonado: 'jefe',
  importarNoAbonados: 'jefe', sincronizarHistorialEnZonas: 'jefe', enviarCorreoAbono: 'jefe'
};

const SF_ACCIONES = {
  verificarPassword:            p => verificarPasswordServidor(p.pass, p.destino),
  verificarPassTapicero:        p => verificarPassTapicero(p),
  verificarVersion:             p => verificarVersion(),
  cerrarSesionAdmin:            p => revocarSesion_(p),
  validarSesionAdmin:           (p, s) => ({ ok: true, rol: s.rol, expira: s.expira }),
  obtenerRegistroHistorico:     p => obtenerRegistroHistorico(p),
  obtenerCronogramaDesdeSheet:  p => obtenerCronogramaDesdeSheet(),
  procesarYGuardarTodo:         p => procesarYGuardarTodo(p),
  obtenerUltimasCargasTecnico:  p => obtenerUltimasCargasTecnico(p),
  obtenerAbonosTecnico:         p => obtenerAbonosTecnico(),
  obtenerStock:                 p => obtenerStock(),
  obtenerCatalogoPresupuestos:  p => obtenerCatalogoPresupuestos(),
  obtenerClientesPresupuesto:   p => obtenerClientesPresupuesto(),
  guardarPrecioCatalogo:        p => guardarPrecioCatalogo(p),
  eliminarPrecioCatalogo:       p => eliminarPrecioCatalogo(p),
  comprarCarrito:               p => comprarCarrito(p),
  obtenerDatosCalendarioWeb:    p => obtenerDatosCalendarioWeb(),
  obtenerHistorialAnual:        p => obtenerHistorialAnual(p),
  diagnosticarCompatibilidadZonas: p => diagnosticarCompatibilidadZonas(),
  obtenerDocumentosBD:          p => obtenerDocumentosBD(p),
  guardarDocumentoBD:           p => guardarDocumentoBD(p),
  sincronizarConBaseARCA:       p => sincronizarConBaseARCA(),
  obtenerAbonosBD:              p => obtenerAbonosBD(),
  actualizarFacturaAbono:       p => actualizarFacturaAbono(p),
  obtenerTapizadosPendientes:   p => obtenerTapizadosPendientes(),
  guardarCotizacionDetallada:   p => guardarCotizacionDetallada(p),
  obtenerPresupuestosArmados:   p => obtenerPresupuestosArmados(),
  actualizarEstadoPresupuesto:  p => actualizarEstadoPresupuesto(p),
  guardarPresupuestoEmitido:    p => guardarPresupuestoEmitido(p),
  actualizarPlantillaYExportarPDF: p => actualizarPlantillaYExportarPDF(p),
  obtenerHistorialPresupuestosEmitidos: p => obtenerHistorialPresupuestosEmitidos(p),
  obtenerPDFPresupuestoEmitido: p => obtenerPDFPresupuestoEmitido(p),
  actualizarEstadoPresupuestoEmitido: p => actualizarEstadoPresupuestoEmitido(p),
  guardarCorreoClientePresupuesto: p => guardarCorreoClientePresupuesto(p),
  sincronizarFacturacionForm4:  p => sincronizarFacturacionForm4(p.gym, p.fecha, p.estado, p.remito),
  actualizarPagoReparacion:     p => actualizarPagoReparacion(p),
  obtenerReparacionesPendientes: p => obtenerReparacionesPendientes(p),
  actualizarDescripcionEmitido: p => actualizarDescripcionEmitido(p),
  obtenerFacturaPDFDrive:       p => obtenerFacturaPDFDrive(p),
  obtenerRevisionNotasCredito:  p => obtenerRevisionNotasCredito(p),
  obtenerNoAbonadosBD:          p => obtenerNoAbonadosBD(),
  guardarNoAbonado:             p => guardarNoAbonado(p),
  obtenerCandidatosNoAbonados:  p => obtenerCandidatosNoAbonados(),
  renombrarClientePorCuit:      p => renombrarClientePorCuit(p),
  eliminarDocumentoBD:          p => eliminarDocumentoBD(p),
  actualizarPrecioDesde:        p => actualizarPrecioDesde(p),
  eliminarPrecioDesde:          p => eliminarPrecioDesde(p),
  actualizarPreciosMasivos:     p => actualizarPreciosMasivos(p),
  aplicarNotaCredito:           p => aplicarNotaCredito(p),
  eliminarNoAbonado:            p => eliminarNoAbonado(p),
  importarNoAbonados:           p => importarNoAbonados(p),
  sincronizarHistorialEnZonas:  p => sincronizarHistorialEnZonas(),
  enviarCorreoAbono:            p => enviarCorreoAbono(p)
};

function doPost(e) {
  const output = ContentService.createTextOutput();
  output.setMimeType(ContentService.MimeType.JSON);
  try {
    const peticion = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const accion   = String(peticion.accion || '');
    const payload  = (peticion.payload && typeof peticion.payload === 'object') ? peticion.payload : {};
    const nivel    = Object.prototype.hasOwnProperty.call(SF_PERMISOS, accion) ? SF_PERMISOS[accion] : null;
    const manejador = Object.prototype.hasOwnProperty.call(SF_ACCIONES, accion) ? SF_ACCIONES[accion] : null;
    if (!nivel || !manejador) throw errorSF_('Acción no reconocida: ' + accion, 'UNKNOWN_ACTION');

    // Los permisos se validan SIEMPRE acá, antes de ejecutar nada.
    let sesion = null;
    if (nivel === 'admin' || nivel === 'jefe') sesion = exigirSesion_(payload, nivel);

    // El token no debe llegar a las funciones de negocio (ni terminar escrito en una hoja).
    // En cerrarSesionAdmin se necesita para revocarlo.
    const limpio = Object.assign({}, payload);
    if (accion !== 'cerrarSesionAdmin') { delete limpio.tokenAdmin; delete limpio.sesionAdmin; }

    const resultado = manejador(limpio, sesion);
    output.setContent(JSON.stringify({ status: "success", data: resultado }));
  } catch(error) {
    Logger.log("ERROR doPost: " + error.message);
    output.setContent(JSON.stringify({ status: "error", message: error.message, code: error.codigo || 'ERROR' }));
  }
  return output;
}

// ── NOTIFICACIONES ────────────────────────────────────────────
function enviarResumenVisitas() {
  const sheet              = getHojaPrincipal();
  const ultimaFilaActual   = sheet.getLastRow();
  const props              = PropertiesService.getScriptProperties();
  let ultimaFilaNotificada = Number(props.getProperty("ULTIMA_FILA_NOTIFICADA"));
  if (!ultimaFilaNotificada) {
    props.setProperty("ULTIMA_FILA_NOTIFICADA", ultimaFilaActual); return;
  }
  if (ultimaFilaActual <= ultimaFilaNotificada) return;
  const cantNuevas  = ultimaFilaActual - ultimaFilaNotificada;
  const datosNuevos = sheet.getRange(ultimaFilaNotificada+1,1,cantNuevas,sheet.getLastColumn()).getValues();
  const headers     = sheet.getRange(1,1,1,sheet.getLastColumn()).getValues()[0];
  const idxTecnico  = buscarColumna(headers, "técnico");
  const idxGym      = buscarColumna(headers, "gimnasio");
  const idxMotivo   = buscarColumna(headers, "motivo");
  let cuerpoEmail = `<div style="font-family:Arial,sans-serif;color:#3c4043;padding:20px;
    border:1px solid #dadce0;border-radius:8px;max-width:600px;">
    <h2 style="color:#1a73e8;margin-top:0;">Nuevos Registros en Support Fitness</h2>
    <p>Hola Facundo, se registraron <b>${cantNuevas}</b> visita(s):</p>
    <ul style="background:#f8f9fa;padding:15px 15px 15px 35px;border-radius:8px;border-left:4px solid #34a853;">`;
  for (let i = 0; i < datosNuevos.length; i++) {
    cuerpoEmail += `<li style="margin-bottom:10px;"><b>${datosNuevos[i][idxGym]||'—'}</b>
      — Técnico: ${datosNuevos[i][idxTecnico]||'—'}
      <br><i style="color:#5f6368;font-size:13px;">Motivo: ${datosNuevos[i][idxMotivo]||'—'}</i></li>`;
  }
  cuerpoEmail += `</ul><p style="color:#999;font-size:12px;border-top:1px solid #eee;
    padding-top:10px;margin-top:20px;">Sincronizado desde la App de Visitas.</p></div>`;
  MailApp.sendEmail({ to: "duranfacundo20102005@gmail.com",
    subject: `🔔 Support Fitness: ${cantNuevas} nuevas visitas`, htmlBody: cuerpoEmail });
  props.setProperty("ULTIMA_FILA_NOTIFICADA", ultimaFilaActual);
}

function activarAlarmaDeNotificaciones() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === "enviarResumenVisitas") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("enviarResumenVisitas").timeBased().everyHours(2).create();
}

// ── ABONOS BD ─────────────────────────────────────────────────
function obtenerAbonosBD() {
  const ss          = getSpreadsheet();
  const sheet       = ss.getSheetByName(PLANILLA_ABONOS);
  if (!sheet) return [];
  const maxRows     = Math.max(sheet.getLastRow(), 1);
  const range       = sheet.getRange(1,1,maxRows,22);
  const data        = range.getValues();
  const backgrounds = range.getBackgrounds();
  const abonos      = [];
  for (let i = 0; i < data.length; i++) {
    const ordenVal = String(data[i][0]||"").trim();
    if (!ordenVal) continue;
    if (ordenVal.toLowerCase().includes("orden") || ordenVal.toLowerCase().includes("abono")) continue;
    let historialObj = {};
    try { historialObj = JSON.parse(data[i][9]||"{}"); } catch(e) {}
    const coloresMeses  = [];
    const facturasMeses = [];
    for (let m = 0; m < 12; m++) {
      coloresMeses.push(String(backgrounds[i][10+m]));
      facturasMeses.push(String(data[i][10+m]||""));
    }
    abonos.push({
      orden: data[i][0], gym: data[i][1], tipoFact: data[i][2],
      cuit:  data[i][3], precio: data[i][4],
      pideRemito: String(data[i][5]).trim().toUpperCase() === "SI",
      pideOC:     String(data[i][6]).trim().toUpperCase() === "SI",
      mesIncrem: data[i][7], correo: data[i][8],
      historial: historialObj, preciosHistorial: historialObj.precios||[],
      coloresMeses, facturasMeses
    });
  }
  return abonos;
}

// Versión mínima para el formulario del técnico: solo qué gimnasios exigen remito u orden
// de compra. NO incluye precios, CUIT, correos, historial de precios ni facturación.
function obtenerAbonosTecnico() {
  const sheet = getSpreadsheet().getSheetByName(PLANILLA_ABONOS);
  if (!sheet) return [];
  const maxRows = Math.max(sheet.getLastRow(), 1);
  const data = sheet.getRange(1, 1, maxRows, 8).getValues();   // A..H, mismas columnas que obtenerAbonosBD
  const salida = [];
  for (let i = 0; i < data.length; i++) {
    const ordenVal = String(data[i][0] || "").trim();
    if (!ordenVal) continue;
    if (ordenVal.toLowerCase().includes("orden") || ordenVal.toLowerCase().includes("abono")) continue;
    const gym = String(data[i][1] || "").trim();
    if (!gym) continue;
    salida.push({
      gym: gym,
      pideRemito: String(data[i][5]).trim().toUpperCase() === "SI",
      pideOC:     String(data[i][6]).trim().toUpperCase() === "SI"
    });
  }
  return salida;
}

function actualizarFacturaAbono(payload) {
  if (!payload || !payload.orden) return "ERROR";
  const sheet = getSpreadsheet().getSheetByName("Base Abonos");
  if (!sheet) return "ERROR";
  const data     = sheet.getDataRange().getValues();
  const mesNum   = parseInt((payload.mesAnio||"1/2026").split("/")[0], 10);
  const colIndex = 10 + mesNum - 1;
  for (let i = 0; i < data.length; i++) {
    if (String(data[i][0]) === String(payload.orden)) {
      const cell = sheet.getRange(i+1, colIndex+1);
      if (payload.datosMes.factura !== undefined) cell.setValue(payload.datosMes.factura);
      if (payload.datosMes.enviado === true)  cell.setBackground("#93c47d");
      if (payload.datosMes.enviado === false) cell.setBackground("#ffffff");
      return "OK";
    }
  }
  return "ERROR: Orden no encontrada.";
}

function actualizarPrecioDesde(payload) {
  if (!payload || !payload.orden || !payload.desde || payload.precio == null)
    return "ERROR: datos incompletos";
  const sheet = getSpreadsheet().getSheetByName("Base Abonos");
  if (!sheet) return "ERROR";
  const data  = sheet.getDataRange().getValues();
  for (let i = 0; i < data.length; i++) {
    if (String(data[i][0]) === String(payload.orden)) {
      let h = {};
      try { h = JSON.parse(data[i][9]||"{}"); } catch(e) {}
      if (!h.precios) h.precios = [];
      h.precios = h.precios.filter(e => e.desde !== payload.desde);
      h.precios.push({ desde: payload.desde, precio: Number(payload.precio) });
      h.precios.sort((a,b) => {
        const [am,ay] = a.desde.split('/').map(Number);
        const [bm,by] = b.desde.split('/').map(Number);
        return (ay*12+am) - (by*12+bm);
      });
      sheet.getRange(i+1,10).setValue(JSON.stringify(h));
      return "OK: precio registrado";
    }
  }
  return "ERROR: orden no encontrada";
}

function eliminarPrecioDesde(payload) {
  if (!payload || !payload.orden || !payload.desde) return "ERROR: datos incompletos";
  const sheet = getSpreadsheet().getSheetByName("Base Abonos");
  if (!sheet) return "ERROR";
  const data  = sheet.getDataRange().getValues();
  for (let i = 0; i < data.length; i++) {
    if (String(data[i][0]) === String(payload.orden)) {
      let h = {};
      try { h = JSON.parse(data[i][9]||"{}"); } catch(e) {}
      if (h.precios) h.precios = h.precios.filter(e => e.desde !== payload.desde);
      sheet.getRange(i+1,10).setValue(JSON.stringify(h));
      return "OK";
    }
  }
  return "ERROR: orden no encontrada";
}

// ── ARCA ──────────────────────────────────────────────────────

// ───────────────────────── NUEVO: constantes y helpers ─────────────────────────
const COL_NC_HEADER   = "Nota Credito";
const PREFIJO_ANULADA = "ANULADA ";
 
// Devuelve el índice de una columna; si no existe la crea al final de la fila 1.
function _asegurarColumna(sheet, nombreHeader, claveBusqueda) {
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  let idx = buscarColumna(headers, claveBusqueda);
  if (idx === -1) {
    idx = headers.length;
    if (idx + 1 > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), idx + 1 - sheet.getMaxColumns());
    sheet.getRange(1, idx + 1).setValue(nombreHeader);
  }
  return idx;
}
 
// "ANULADA B-4240" → "B-4240"
function _sinPrefijoAnulada(s) {
  return String(s || "").trim().replace(/^ANULADA\s+/i, "");
}
 
 
// ───────────────────────── REEMPLAZA a la existente ─────────────────────────
const COL_NC_REV_HEADER      = "NC Revisada";
const NC_VENTANA_FUTURA_DIAS = 5;
const PROP_NC_IGNORADAS      = "NC_IGNORADAS";
 
 
// ───────────────────────── utilidades de fecha ─────────────────────────
function _diaMas(dia, n) {                         // yyyymmdd + n días
  const y = Math.floor(dia / 10000), m = Math.floor(dia / 100) % 100, d = dia % 100;
  const f = new Date(y, m - 1, d + n);
  return f.getFullYear() * 10000 + (f.getMonth() + 1) * 100 + f.getDate();
}
function _diaALabel(dia) {
  if (!dia || dia <= 0 || dia > 99990000) return "";
  const y = Math.floor(dia / 10000), m = Math.floor(dia / 100) % 100, d = dia % 100;
  return ("0" + d).slice(-2) + "/" + ("0" + m).slice(-2) + "/" + y;
}
function _diffDias(a, b) {                         // días entre dos yyyymmdd (a - b)
  const fa = new Date(Math.floor(a / 10000), Math.floor(a / 100) % 100 - 1, a % 100);
  const fb = new Date(Math.floor(b / 10000), Math.floor(b / 100) % 100 - 1, b % 100);
  return Math.round((fa - fb) / 86400000);
}
 
 
// ───────────────────────── lectura de Base ARCA ─────────────────────────
function _leerARCA(sheetARCA, zona) {
  const datos   = sheetARCA.getDataRange().getValues();
  const headers = datos[0];
  const colFecha = buscarColumna(headers, "fecha");
  const colTipo  = buscarColumna(headers, "tipo");
  const colCuit  = buscarColumna(headers, "cuit");
  const colTotal = buscarColumna(headers, "importe");
  const colNro   = buscarColumna(headers, "número") !== -1 ? buscarColumna(headers, "número") : buscarColumna(headers, "numero");
 
  const facturas = [], notasCredito = [], vistos = new Set();
  for (let j = 1; j < datos.length; j++) {
    const cuit    = String(datos[j][colCuit]).replace(/\D/g, "");
    const importe = Math.round(Number(datos[j][colTotal]));
    const tipoRaw = String(datos[j][colTipo]).trim().toUpperCase();
    const nroStr  = String(datos[j][colNro]).trim();
    const fechaRaw = datos[j][colFecha];
    if (!cuit || isNaN(importe) || importe === 0 || !nroStr) continue;
 
    let fechaObj = new Date(0);
    if (fechaRaw instanceof Date) fechaObj = fechaRaw;
    else {
      const p = String(fechaRaw).split("/");
      if (p.length === 3) fechaObj = new Date(p[2], p[1] - 1, p[0]);
    }
 
    let letra = "C";
    const mL = tipoRaw.match(/(?:^|\s)([ABC])\s*$/);
    if (mL) letra = mL[1];
    else if (tipoRaw.includes(" A")) letra = "A";
    else if (tipoRaw.includes(" B")) letra = "B";
 
    const isNC = /CR[ÉE]DITO/.test(tipoRaw);
    if (!isNC && /D[ÉE]BITO/.test(tipoRaw)) continue;          // notas de débito: no se usan
 
    const nroFinal = (isNC ? "NC " : "") + letra + "-" + nroStr.slice(-4);
    if (vistos.has(nroFinal)) continue;                         // lista pegada dos veces
    vistos.add(nroFinal);
 
    const dia = fechaObj.getTime() > 0 ? Number(Utilities.formatDate(fechaObj, zona, "yyyyMMdd")) : 0;
    const item = { cuit, importe, letra, tipoOriginal: tipoRaw, nroFinal, fechaObj, fechaStr: fechaRaw, dia, isNC };
    (isNC ? notasCredito : facturas).push(item);
  }
  notasCredito.sort((a, b) => (a.dia - b.dia) || a.nroFinal.localeCompare(b.nroFinal));   // de la más vieja a la más nueva
  return { facturas, notasCredito };
}
 
 
// ───────────────────────── lectura de Presupuestos ─────────────────────────
function _leerPresup(ss) {
  const sheet = ss.getSheetByName("Presupuestos de Reparacion");
  if (!sheet) throw new Error("No se encontró la pestaña 'Presupuestos de Reparacion'.");
  _asegurarColumna(sheet, COL_NC_HEADER, "nota cr");
  _asegurarColumna(sheet, COL_NC_REV_HEADER, "nc revis");
 
  const datos   = sheet.getDataRange().getValues();
  const headers = datos[0];
  const g = (clave, def) => { const i = buscarColumna(headers, clave); return i !== -1 ? i : def; };
  const col = {
    id: g("id", 0), fecha: g("fecha", 1), cliente: g("gimnasio", 2), total: g("total", 4), items: g("item", 5),
    estado: g("estado", 6), pagado: g("pagado", 7), cuit: g("cuit", 8), factura: g("factura", 10),
    tipo: buscarColumna(headers, "tipo"), nc: buscarColumna(headers, "nota cr"), rev: buscarColumna(headers, "nc revis")
  };
 
  const filaPorFactura = new Map();          // "B-4240" → índice de fila
  const vinculos       = new Map();          // "NC B-0203" → "B-4240"
  const confirmadas    = new Set();          // NC que el usuario ya revisó
  const clientePorFactura = {}, clientePorCuit = {};
  for (let i = 1; i < datos.length; i++) {
    const fLimpia = _sinPrefijoAnulada(datos[i][col.factura]).toUpperCase();
    const nc      = String(datos[i][col.nc] || "").trim().toUpperCase();
    const nombre  = String(datos[i][col.cliente] || "").trim();
    const cuit    = String(datos[i][col.cuit] || "").replace(/\D/g, "");
    const esReal  = nombre && !/IMPORTADO|ARCA|⚠/i.test(nombre);
    if (fLimpia) {
      if (!filaPorFactura.has(fLimpia)) filaPorFactura.set(fLimpia, i);
      if (esReal) clientePorFactura[fLimpia] = nombre;
    }
    if (cuit && esReal && !clientePorCuit[cuit]) clientePorCuit[cuit] = nombre;
    if (nc && fLimpia) {
      vinculos.set(nc, fLimpia);
      if (String(datos[i][col.rev] || "").trim().toUpperCase() === "SI") confirmadas.add(nc);
    }
  }
  return { sheet, datos, headers, col, filaPorFactura, vinculos, confirmadas, clientePorFactura, clientePorCuit };
}
 
 
// ───────────────────────── Base Abonos (una sola lectura) ─────────────────────────
function _esMesActivo(c) {
  if (!c) return true;
  c = String(c).toLowerCase();
  return c === '#ffffff' || c.includes('fff') || c === '#6aa84f' || c === '#93c47d' ||
         c === '#34a853' || c === '#0f9d58' || c === '#b6d7a8';
}
function _detectarFrecuenciaBackend(coloresMeses) {
  const colores = coloresMeses || Array(12).fill("#ffffff");
  let primerActivo = -1;
  for (let i = 0; i < 12; i++) { if (_esMesActivo(colores[i])) { primerActivo = i; break; } }
  if (primerActivo === -1) return "Mensual";
  let negros = 0;
  for (let i = primerActivo + 1; i < 12; i++) { if (!_esMesActivo(colores[i])) negros++; else break; }
  if (negros >= 2) return "Trimestral";
  if (negros === 1) return "Bimestral";
  return "Mensual";
}
function _contextoAbonos(sheetAbonos) {
  const ctx = { dataAb: [], bgAb: [], dict: {} };
  if (!sheetAbonos) return ctx;
  const maxRows = Math.max(sheetAbonos.getLastRow(), 1);
  const rangeAb = sheetAbonos.getRange(1, 1, maxRows, 22);
  ctx.dataAb = rangeAb.getValues();
  ctx.bgAb   = rangeAb.getBackgrounds();
  for (let i = 0; i < ctx.dataAb.length; i++) {
    const o = String(ctx.dataAb[i][0] || "").toLowerCase();
    if (!o || o.includes("orden") || o.includes("abono")) continue;
    const colores = [];
    for (let m = 0; m < 12; m++) colores.push(String(ctx.bgAb[i][10 + m]));
    for (let m = 0; m < 12; m++) {
      const numF = String(ctx.dataAb[i][10 + m]).trim();
      if (numF) ctx.dict[numF.slice(-4)] = { gym: ctx.dataAb[i][1], mesNum: m + 1, colores };
    }
  }
  return ctx;
}
 
// Fila nueva en "Presupuestos de Reparacion" a partir de una factura de ARCA
function _armarFilaImportada(f, nc, P, ctxAb, id, zona) {
  const meses = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
  let itemDesc = "Servicio de reparación y/o mantenimiento según remito adjunto.";
  let nombreCliente = "⚠️ IMPORTADO ARCA (Reparación)";
  let esAbono = false;
  let abonoMatch = ctxAb.dict[(f.nroFinal.split("-")[1] || f.nroFinal).slice(-4)];
 
  if (!abonoMatch && f.cuit) {
    for (let i = 0; i < ctxAb.dataAb.length; i++) {
      if (!ctxAb.dataAb[i][0] || String(ctxAb.dataAb[i][0]).toLowerCase().includes("orden")) continue;
      const cuitAbono = String(ctxAb.dataAb[i][3]).replace(/\D/g, "");
      if (cuitAbono && cuitAbono === f.cuit) {
        const cols = [];
        for (let mm = 0; mm < 12; mm++) cols.push(String(ctxAb.bgAb[i][10 + mm]));
        abonoMatch = { gym: ctxAb.dataAb[i][1], mesNum: f.fechaObj.getMonth() + 1, colores: cols };
        break;
      }
    }
  }
  if (abonoMatch) {
    esAbono = true;
    const mIdx = abonoMatch.mesNum - 1;
    let periodo = meses[mIdx];
    const frec = _detectarFrecuenciaBackend(abonoMatch.colores);
    if (frec === "Bimestral")  periodo += " - " + meses[(mIdx + 1) % 12];
    if (frec === "Trimestral") periodo += " - " + meses[(mIdx + 1) % 12] + " - " + meses[(mIdx + 2) % 12];
    const anio = f.fechaObj.getFullYear() > 2000 ? f.fechaObj.getFullYear() : new Date().getFullYear();
    itemDesc = `Mantenimiento preventivo del gimnasio correspondiente al periodo ${periodo} ${anio}.`;
    nombreCliente = abonoMatch.gym;
  }
 
  let fStr = f.fechaStr;
  if (f.fechaObj.getTime() > 0) fStr = Utilities.formatDate(f.fechaObj, zona, "dd/MM/yyyy");
 
  const c = P.col;
  const fila = new Array(Math.max(P.headers.length, 12)).fill("");
  fila[c.id] = id;
  fila[c.fecha] = fStr;
  fila[c.cliente] = nombreCliente;
  fila[c.total] = f.importe;
  fila[c.items] = JSON.stringify([{ tipo: f.tipoOriginal, desc: itemDesc, cant: 1, precio: f.importe }]);
  fila[c.estado] = nc ? "Cancelada (NC)" : "Facturado / Aprobado";
  fila[c.pagado] = "Pendiente";
  fila[c.cuit] = f.cuit;
  fila[c.factura] = nc ? PREFIJO_ANULADA + f.nroFinal : f.nroFinal;
  if (c.tipo !== -1) fila[c.tipo] = esAbono ? "Abono" : "Reparacion";
  if (nc) fila[c.nc] = nc.nroFinal;
  return fila;
}
 
 
// ═════════════════════════ EL ALGORITMO ═════════════════════════
const _ordPasada = (a, b) => (b.dia - a.dia) || b.nroFinal.localeCompare(a.nroFinal);   // la más cercana hacia atrás primero
 
function _candidatosNC(nc, facturas, usadas) {
  const diaNC = nc.dia > 0 ? nc.dia : 99991231;
  const lim   = nc.dia > 0 ? _diaMas(nc.dia, NC_VENTANA_FUTURA_DIAS) : 99991231;
  const mismas = facturas.filter(f => f.cuit === nc.cuit && f.letra === nc.letra &&
                                      !usadas.has(f.nroFinal.toUpperCase()) && f.dia <= lim);
  let exactas = mismas.filter(f => f.importe === nc.importe);
  if (!exactas.length) exactas = mismas.filter(f => Math.abs(f.importe - nc.importe) <= 1);
  return {
    diaNC,
    exactas,
    pasadas:  exactas.filter(f => f.dia <  diaNC).sort(_ordPasada),
    cercanas: exactas.filter(f => f.dia >= diaNC).sort((a, b) => (a.dia - b.dia) || a.nroFinal.localeCompare(b.nroFinal)),
    anchas:   mismas.slice().sort(_ordPasada)                     // mismo CUIT y letra, cualquier importe
  };
}
 
// → { estado: 'auto' | 'ambigua' | 'sin_factura', elegida, sugerida, candidatas[] }
function _decidirNC(nc, facturas, usadas) {
  const c = _candidatosNC(nc, facturas, usadas);
  if (!c.exactas.length) return { estado: "sin_factura", elegida: null, sugerida: null, candidatas: c.anchas.slice(0, 6), c };
 
  if (c.cercanas.length && c.pasadas.length) {                    // ← caso "anulo y emito la misma por corrección"
    const cands = [c.pasadas[0]].concat(c.cercanas.slice(0, 2));
    return { estado: "ambigua", elegida: null, sugerida: c.pasadas[0], candidatas: cands, c };
  }
  if (c.cercanas.length) {
    if (c.cercanas.length === 1 && c.cercanas[0].dia === c.diaNC)
      return { estado: "auto", elegida: c.cercanas[0], candidatas: [c.cercanas[0]], c };
    return { estado: "ambigua", elegida: null, sugerida: c.cercanas[0], candidatas: c.cercanas.slice(0, 3), c };
  }
  if (c.pasadas.length >= 2 && c.pasadas[0].dia === c.pasadas[1].dia) {
    const empate = c.pasadas.filter(f => f.dia === c.pasadas[0].dia).slice(0, 3);
    return { estado: "ambigua", elegida: null, sugerida: empate[0], candidatas: empate, c };
  }
  return { estado: "auto", elegida: c.pasadas[0], candidatas: [c.pasadas[0]], c };
}
 
// Evalúa una nota de crédito frente a lo que ya está vinculado en la hoja
function _evaluarNC(nc, facturas, P, ignoradas) {
  const ncKey = nc.nroFinal.toUpperCase();
  const link  = P.vinculos.get(ncKey) || "";
  const usadas = new Set();
  P.vinculos.forEach((fac, n) => { if (n !== ncKey) usadas.add(fac); });      // facturas ya tomadas por OTRAS notas
  const dec = _decidirNC(nc, facturas, usadas);
  if (!link) {
    if (ignoradas.has(ncKey)) return { accion: "ignorada", dec, link };
    if (dec.estado === "auto") return { accion: "auto", dec, link };
    return { accion: "revisar", motivo: dec.estado, dec, link };
  }
  if (P.confirmadas.has(ncKey)) return { accion: "ok", dec, link };
  if (dec.estado === "auto" && dec.elegida.nroFinal.toUpperCase() === link) return { accion: "ok", dec, link };
  return { accion: "revisar", motivo: "revisar_asignada", dec, link };
}
 
function _leerIgnoradas() {
  try { return new Set(JSON.parse(PropertiesService.getScriptProperties().getProperty(PROP_NC_IGNORADAS) || "[]")); }
  catch (e) { return new Set(); }
}
 
 
// ═════════════════════════ SINCRONIZAR ═════════════════════════
function sincronizarConBaseARCA() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) throw new Error("Sincronización en curso. Esperá unos segundos.");
  try {
    const ss   = getSpreadsheet();
    const zona = Session.getScriptTimeZone();
    const sheetARCA   = ss.getSheetByName("Base ARCA");
    const sheetAbonos = ss.getSheetByName("Base Abonos");
    if (!sheetARCA) throw new Error("No se encontró la pestaña 'Base ARCA'.");
 
    const P       = _leerPresup(ss);
    const arca    = _leerARCA(sheetARCA, zona);
    _sumarFacturasDePresupuestos(arca, P, zona);          // ◀◀ NUEVO
    const ctxAb   = _contextoAbonos(sheetAbonos);
    const ignoradas = _leerIgnoradas();
    const c = P.col, datos = P.datos;
 
    // ── 1) Evaluar cada nota de crédito (más vieja → más nueva) ──
    const anulaciones = [];            // asignaciones seguras (se aplican solas)
    let aRevisar = 0, dudosasYaVinculadas = 0;
    for (const nc of arca.notasCredito) {
      const ev = _evaluarNC(nc, arca.facturas, P, ignoradas);
      if (ev.accion === "auto") {
        anulaciones.push({ factura: ev.dec.elegida, nc });
        P.vinculos.set(nc.nroFinal.toUpperCase(), ev.dec.elegida.nroFinal.toUpperCase());   // la toma para las siguientes
      } else if (ev.accion === "revisar") {
        if (ev.motivo === "revisar_asignada") dudosasYaVinculadas++; else aRevisar++;
      }
    }
 
    // ── 2) Aplicar las anulaciones seguras ──
    const nuevasFilas = [];
    let anuladasActualizadas = 0, anuladasAgregadas = 0, idSeq = Date.now();
    for (const par of anulaciones) {
      const f = par.factura, nc = par.nc, key = f.nroFinal.toUpperCase();
      const idx = P.filaPorFactura.get(key);
      if (idx !== undefined) {
        const fila = datos[idx];
        let cambio = false;
        if (String(fila[c.estado]).trim() !== "Cancelada (NC)") { fila[c.estado] = "Cancelada (NC)"; cambio = true; }
        if (!/^ANULADA\s/i.test(String(fila[c.factura]).trim())) { fila[c.factura] = PREFIJO_ANULADA + f.nroFinal; cambio = true; }
        if (String(fila[c.nc] || "").trim() !== nc.nroFinal) { fila[c.nc] = nc.nroFinal; cambio = true; }
        if (cambio) anuladasActualizadas++;
      } else {
        nuevasFilas.push(_armarFilaImportada(f, nc, P, ctxAb, idSeq++, zona));
        anuladasAgregadas++;
        P.filaPorFactura.set(key, -1);
      }
    }
 
    // ── 3) Facturas vigentes: vincular a presupuestos sin factura o importar ──
    const tomadas = new Set(); P.vinculos.forEach(fac => tomadas.add(fac));
    const yaExisten = new Set(P.filaPorFactura.keys());
    const pendientesPresup = new Map();
    for (let i = 1; i < datos.length; i++) {
      if (_sinPrefijoAnulada(datos[i][c.factura])) continue;
      const cP = String(datos[i][c.cuit]).replace(/\D/g, "");
      const tP = Math.round(Number(datos[i][c.total]));
      if (cP && tP) {
        const key = `${cP}_${tP}`;
        if (!pendientesPresup.has(key)) pendientesPresup.set(key, []);
        pendientesPresup.get(key).push(i);
      }
    }
    let vinculados = 0, importadas = 0;
    for (const f of arca.facturas) {
      const key = f.nroFinal.toUpperCase();
      if (tomadas.has(key) || yaExisten.has(key)) continue;
      let matchIndex = -1;
      for (const k of [`${f.cuit}_${f.importe}`, `${f.cuit}_${f.importe + 1}`, `${f.cuit}_${f.importe - 1}`]) {
        if (pendientesPresup.has(k) && pendientesPresup.get(k).length > 0) { matchIndex = pendientesPresup.get(k).shift(); break; }
      }
      if (matchIndex !== -1) {
        datos[matchIndex][c.estado]  = "Facturado / Aprobado";
        datos[matchIndex][c.factura] = f.nroFinal;
        vinculados++;
      } else {
        nuevasFilas.push(_armarFilaImportada(f, null, P, ctxAb, idSeq++, zona));
        importadas++;
      }
      yaExisten.add(key);
    }
 
    // ── 4) Guardar ──
    if (vinculados > 0 || anuladasActualizadas > 0) {
      P.sheet.getRange(1, 1, datos.length, datos[0].length).setValues(datos);
    }
    if (nuevasFilas.length > 0) {
      const ancho = datos[0].length;
      nuevasFilas.forEach(f => { while (f.length < ancho) f.push(""); });
      P.sheet.getRange(P.sheet.getLastRow() + 1, 1, nuevasFilas.length, ancho).setValues(nuevasFilas);
    }
    try { CacheService.getScriptCache().remove("fact_idx_n"); } catch (e) {}
 
    let msg = `ARCA Analizada: se vincularon ${vinculados} y se importaron ${importadas} nuevas. 🚀`;
    if (anulaciones.length) msg += ` · 🚫 Anuladas por nota de crédito: ${anulaciones.length}`;
    const totalRev = aRevisar + dudosasYaVinculadas;
    if (totalRev) msg += ` · ⚠️ ${totalRev} notas de crédito para revisar`;
    return msg;
  } finally { lock.releaseLock(); }
}
 
 
 

// ═════════════════════════ REVISIÓN (lista para el panel) ═════════════════════════
// payload (opcional): { nc: "NC B-0202" }  → fuerza esa nota aunque no esté dudosa (para corregirla)
function obtenerRevisionNotasCredito(payload) {
  try {
    const ss   = getSpreadsheet();
    const zona = Session.getScriptTimeZone();
    const sheetARCA = ss.getSheetByName("Base ARCA");
    if (!sheetARCA) return { ok: false, error: "No se encontró la pestaña 'Base ARCA'." };
 
    const P = _leerPresup(ss);
    const arca = _leerARCA(sheetARCA, zona);
    _sumarFacturasDePresupuestos(arca, P, zona);          // ◀◀ NUEVO
    const ignoradas = _leerIgnoradas();
    const forzada = String((payload && payload.nc) || "").trim().toUpperCase();
    const facturaPorKey = {}; arca.facturas.forEach(f => { facturaPorKey[f.nroFinal.toUpperCase()] = f; });
 
    const describir = (f, diaNC, tipoForzado) => {
      let rel = "anterior";
      const dd = diaNC > 0 && f.dia > 0 ? _diffDias(f.dia, diaNC) : 0;
      if (dd === 0) rel = "mismo_dia"; else if (dd > 0) rel = "posterior";
      return {
        nro: f.nroFinal, fecha: _diaALabel(f.dia), importe: f.importe, relacion: rel, difDias: dd,
        cliente: P.clientePorFactura[f.nroFinal.toUpperCase()] || "",
        existe: P.filaPorFactura.has(f.nroFinal.toUpperCase()),
        mismoImporte: !!tipoForzado ? tipoForzado === "mismo" : true
      };
    };
 
    const items = [];
    for (const nc of arca.notasCredito) {
      const key = nc.nroFinal.toUpperCase();
      const ev  = _evaluarNC(nc, arca.facturas, P, ignoradas);
      const esForzada = forzada && key === forzada;
      if (!esForzada && ev.accion !== "revisar") continue;
 
      // candidatas: la actual (si hay) + las del algoritmo + (si no hay buenas) las del mismo CUIT
      const orden = [];
      const agregar = (f) => { if (f && !orden.some(o => o.nroFinal === f.nroFinal)) orden.push(f); };
      if (ev.link && facturaPorKey[ev.link]) agregar(facturaPorKey[ev.link]);
      (ev.dec.candidatas || []).forEach(agregar);
      if (esForzada || orden.length < 2) ev.dec.c.anchas.slice(0, 6).forEach(agregar);
 
      const sugerida = ev.dec.sugerida ? ev.dec.sugerida.nroFinal.toUpperCase() : "";
      items.push({
        nc: nc.nroFinal, fecha: _diaALabel(nc.dia), cuit: nc.cuit, importe: nc.importe,
        cliente: P.clientePorCuit[nc.cuit] || "",
        motivo: esForzada && ev.accion !== "revisar" ? "corregir" : ev.motivo,
        asignada: ev.link ? (facturaPorKey[ev.link] ? facturaPorKey[ev.link].nroFinal : ev.link) : "",
        sugerida: sugerida && facturaPorKey[sugerida] ? facturaPorKey[sugerida].nroFinal : "",
        candidatas: orden.slice(0, 7).map(f => {
          const d = describir(f, nc.dia);
          d.mismoImporte = Math.abs(f.importe - nc.importe) <= 1;
          return d;
        })
      });
    }
    // Las más recientes primero
    items.sort((a, b) => b.fecha.split("/").reverse().join("").localeCompare(a.fecha.split("/").reverse().join("")));
    return { ok: true, total: items.length, items };
  } catch (e) {
    Logger.log("ERROR obtenerRevisionNotasCredito: " + e.message);
    return { ok: false, error: e.message };
  }
}
 
 
 

// ═════════════════════════ APLICAR UNA DECISIÓN ═════════════════════════
// payload: { nc: "NC B-0202", factura: "B-4254" }          → esa factura queda anulada por esa nota
//          { nc: "NC B-0202", ignorar: true }               → esa nota no anula nada (no vuelve a preguntar)
function aplicarNotaCredito(payload) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return { ok: false, error: "Hay otra operación en curso. Probá de nuevo en unos segundos." };
  try {
    const ncKey = String((payload && payload.nc) || "").trim().toUpperCase();
    if (!ncKey) return { ok: false, error: "Falta la nota de crédito." };
 
    // Ignorar
    if (payload.ignorar) {
      const props = PropertiesService.getScriptProperties();
      const set = _leerIgnoradas(); set.add(ncKey);
      props.setProperty(PROP_NC_IGNORADAS, JSON.stringify(Array.from(set)));
      return { ok: true, mensaje: ncKey + ": se ignora (no anula ninguna factura)." };
    }
 
    const facKey = _sinPrefijoAnulada(payload.factura).toUpperCase();
    if (!facKey) return { ok: false, error: "Falta la factura a anular." };
 
    const ss   = getSpreadsheet();
    const zona = Session.getScriptTimeZone();
    const sheetARCA = ss.getSheetByName("Base ARCA");
    if (!sheetARCA) return { ok: false, error: "No se encontró la pestaña 'Base ARCA'." };
 
    const P    = _leerPresup(ss);
    const arca = _leerARCA(sheetARCA, zona);
    _sumarFacturasDePresupuestos(arca, P, zona);          // ◀◀ NUEVO
    const nc = arca.notasCredito.find(n => n.nroFinal.toUpperCase() === ncKey);
    const f  = arca.facturas.find(x => x.nroFinal.toUpperCase() === facKey);
    if (!nc) return { ok: false, error: "La nota de crédito " + ncKey + " no está en Base ARCA." };
    if (!f)  return { ok: false, error: "La factura " + facKey + " no está en Base ARCA." };
 
    // ¿esa factura ya la anula OTRA nota?
    let otra = "";
    P.vinculos.forEach((fac, n) => { if (fac === facKey && n !== ncKey) otra = n; });
    if (otra) return { ok: false, error: `La factura ${f.nroFinal} ya está anulada por ${otra}. Corregí primero esa nota.` };
 
    const c = P.col, datos = P.datos, ancho = datos[0].length;
    const filasModificadas = new Set();
 
    // 1) Soltar la factura que esta nota tenía antes (si era otra)
    const previa = P.vinculos.get(ncKey);
    if (previa && previa !== facKey) {
      const ip = P.filaPorFactura.get(previa);
      if (ip !== undefined && ip >= 0) {
        datos[ip][c.estado]  = "Facturado / Aprobado";
        datos[ip][c.factura] = _sinPrefijoAnulada(datos[ip][c.factura]);
        datos[ip][c.nc]      = "";
        datos[ip][c.rev]     = "";
        filasModificadas.add(ip);
      }
    }
 
    // 2) Anular la elegida (si no estaba en la hoja, se agrega ya anulada)
    const idx = P.filaPorFactura.get(facKey);
    let agregada = false;
    if (idx !== undefined && idx >= 0) {
      datos[idx][c.estado]  = "Cancelada (NC)";
      datos[idx][c.factura] = PREFIJO_ANULADA + f.nroFinal;
      datos[idx][c.nc]      = nc.nroFinal;
      datos[idx][c.rev]     = "SI";
      filasModificadas.add(idx);
    } else {
      const ctxAb = _contextoAbonos(ss.getSheetByName("Base Abonos"));
      const fila = _armarFilaImportada(f, nc, P, ctxAb, Date.now(), zona);
      while (fila.length < ancho) fila.push("");
      fila[c.rev] = "SI";
      P.sheet.getRange(P.sheet.getLastRow() + 1, 1, 1, ancho).setValues([fila]);
      agregada = true;
    }
 
    // Se escriben SOLO las filas tocadas (no toda la hoja)
    filasModificadas.forEach(i => P.sheet.getRange(i + 1, 1, 1, ancho).setValues([datos[i]]));
 
    // Si antes estaba "ignorada", deja de estarlo
    try {
      const ign = _leerIgnoradas();
      if (ign.delete(ncKey)) PropertiesService.getScriptProperties().setProperty(PROP_NC_IGNORADAS, JSON.stringify(Array.from(ign)));
    } catch (e) {}
 
    return { ok: true, mensaje: `${nc.nroFinal} → anula ${f.nroFinal}` + (previa && previa !== facKey ? ` (se restauró ${previa})` : "") + (agregada ? " (factura agregada)" : "") };
  } catch (e) {
    Logger.log("ERROR aplicarNotaCredito: " + e.message);
    return { ok: false, error: e.message };
  } finally { lock.releaseLock(); }
}
 

// ── TAPIZADOS ─────────────────────────────────────────────────
function obtenerTapizadosPendientes() {
  const sheet = getSpreadsheet().getSheetByName("Tapizados");
  if (!sheet) return [];
  const data       = sheet.getDataRange().getValues();
  const pendientes = [];
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][11]).trim() !== "Pendiente") continue;
    const fotosArr = String(data[i][4]).split(",").filter(f => f.trim());
    const fObj     = data[i][1];
    const fStr     = (fObj instanceof Date)
      ? Utilities.formatDate(fObj, Session.getScriptTimeZone(), "dd/MM/yyyy")
      : String(fObj);
    pendientes.push({ fila:i+1, remito:data[i][0], fecha:fStr,
                      gym:data[i][2], tecnico:data[i][3], fotos:fotosArr });
  }
  return pendientes;
}

function guardarCotizacionDetallada(payload) {
  const sheet = getSpreadsheet().getSheetByName("Tapizados");
  if (!sheet) return "No hay hoja";
  const data  = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(payload.remito)) {
      sheet.getRange(i+1,6).setValue(payload.urls.join(", "));
      sheet.getRange(i+1,7).setValue(payload.descripciones.join("\n"));
      sheet.getRange(i+1,8).setValue(payload.precios.join("\n"));
      sheet.getRange(i+1,9).setValue(payload.subtotales.join("\n"));
      sheet.getRange(i+1,10).setValue(payload.totalT);
      sheet.getRange(i+1,11).setValue(payload.totalC);
      sheet.getRange(i+1,12).setValue("Cotizado");
      return "Cotización Guardada ✅";
    }
  }
  return "Remito no encontrado";
}

function obtenerPresupuestosArmados() {
  const sheet = getSpreadsheet().getSheetByName("Tapizados");
  if (!sheet) return [];
  const data    = sheet.getDataRange().getValues();
  const armados = [];
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][11]).trim() !== "Cotizado") continue;
    const fObj = data[i][1];
    const fStr = (fObj instanceof Date)
      ? Utilities.formatDate(fObj, Session.getScriptTimeZone(), "dd/MM/yyyy")
      : String(fObj);
    armados.push({ fila:i+1, remito:data[i][0], fecha:fStr, gym:data[i][2],
      detalle:     String(data[i][6]).split("\n"),
      precios:     String(data[i][7]).split("\n"),
      subtotales:  String(data[i][8]).split("\n"),
      totalTapicero: data[i][9], totalCliente: data[i][10] });
  }
  return armados;
}

function actualizarEstadoPresupuesto(payload) {
  const sheet = getSpreadsheet().getSheetByName("Tapizados");
  if (!sheet) return "No hay hoja";
  if (payload.accion === "enviar") {
    sheet.getRange(payload.fila,12).setValue("Enviado al Cliente");
    return "Marcado como enviado";
  }
  if (payload.accion === "actualizar") {
    sheet.getRange(payload.fila,11).setValue(payload.nuevoPrecio);
    return "Precio actualizado ✅";
  }
  return "Acción inválida";
}


// FASE 7 — Resolución de pestañas de cronograma por sufijo estable.
// Acepta nombres como "MANTENIMIENTO PREVENTIVO PERIODO 2027 Zona 4".
function obtenerHojasZonas_(ss) {
  const hojas = ss.getSheets();
  const resultado = [];
  for (let n = 1; n <= 5; n++) {
    const sufijo = "Zona " + n;
    const candidatas = hojas.filter(sh => {
      const nombre = String(sh.getName() || "").trim();
      return new RegExp("(?:^|\\s)" + sufijo + "$", "i").test(nombre);
    });
    if (candidatas.length > 1) throw new Error("Hay más de una pestaña que termina en " + sufijo + ". No se modificó ninguna hoja.");
    resultado.push({ zona: sufijo, sheet: candidatas[0] || null, nombreHoja: candidatas[0] ? candidatas[0].getName() : "" });
  }
  return resultado;
}

function obtenerAnioDeNombreHojaZona_(nombre) {
  const m = String(nombre || "").match(/PERIODO\s*(20\d{2})/i);
  return m ? Number(m[1]) : null;
}

// ── ZONAS ─────────────────────────────────────────────────────
function sincronizarHistorialEnZonas() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return "⚠️ Sincronización en curso. Esperá y reintentá.";
  try {
    const ss             = getSpreadsheet();
    const sheetPrincipal = getHojaPrincipal();
    const datos          = sheetPrincipal.getDataRange().getValues();
    if (datos.length < 2) return "Sin registros en la hoja principal.";
    const headers    = datos[0];
    const idxFecha   = buscarColumna(headers,"marca temporal");
    const idxGym     = buscarColumna(headers,"gimnasio");
    const idxMotivo  = buscarColumna(headers,"motivo");
    if (idxFecha===-1||idxGym===-1) return "❌ Columnas no encontradas.";
    const hojasZonas = obtenerHojasZonas_(ss);
    const COL_NOMBRE   = 1, COL_MES_INI = 2, FILA_DATOS = 3;
    const aniosZonas = [...new Set(hojasZonas.map(x => obtenerAnioDeNombreHojaZona_(x.nombreHoja)).filter(Boolean))];
    if (hojasZonas.some(x => !x.sheet) || aniosZonas.length !== 1 || hojasZonas.some(x => !obtenerAnioDeNombreHojaZona_(x.nombreHoja)))
      return "❌ Deben existir las cinco pestañas y todas deben indicar el mismo PERIODO 20xx en su nombre. No se modificó el cronograma.";
    const anioOperativo = aniosZonas[0];
    const mapaGym      = {};
    hojasZonas.forEach(item => {
      const sheet = item.sheet;
      if (!sheet) return;
      const lastRow = sheet.getLastRow();
      if (lastRow < FILA_DATOS) return;
      const vals = sheet.getRange(FILA_DATOS,1,lastRow-FILA_DATOS+1,14).getValues();
      for (let r = 0; r < vals.length; r++) {
        const nroStr    = String(vals[r][0]||"").trim();
        if (!nroStr||isNaN(nroStr)) continue;
        const nombreGym = String(vals[r][COL_NOMBRE]||"").trim();
        if (!nombreGym) continue;
        const gymNorm   = normalizarTexto(nombreGym);
        if (!mapaGym[gymNorm]) mapaGym[gymNorm] = { sheet, filaSheet: FILA_DATOS+r };
      }
    });
    const acumulado  = {};
    const añoActual  = anioOperativo;
    for (let i = 1; i < datos.length; i++) {
      const fechaObj = parseDateSeguro(datos[i][idxFecha]);
      if (!fechaObj||fechaObj.getFullYear()!==añoActual) continue;
      const motivoRaw = idxMotivo!==-1 ? String(datos[i][idxMotivo]||"").toLowerCase() : "";
      if (!motivoRaw.includes("preventivo") && !motivoRaw.includes(" mp")) continue;
      const gymNorm = normalizarTexto(String(datos[i][idxGym]||"").trim());
      if (!mapaGym[gymNorm]) continue;
      const mesIdx = fechaObj.getMonth(), dia = fechaObj.getDate();
      if (!acumulado[gymNorm]) acumulado[gymNorm] = {};
      if (!acumulado[gymNorm][mesIdx]) acumulado[gymNorm][mesIdx] = new Set();
      acumulado[gymNorm][mesIdx].add(dia);
    }
    let celdasActualizadas = 0, celdasCorrectas = 0;
    for (const gymNorm in acumulado) {
      const { sheet, filaSheet } = mapaGym[gymNorm];
      for (const mesIdxStr in acumulado[gymNorm]) {
        const mesIdx     = parseInt(mesIdxStr,10);
        const diasNuevos = acumulado[gymNorm][mesIdx];
        const colSheet   = COL_MES_INI+1+mesIdx;
        const celda      = sheet.getRange(filaSheet,colSheet);
        const valorActual = String(celda.getValue()||"").trim();
        const diasActuales = new Set();
        if (valorActual && !["B","T","M"].includes(valorActual)) {
          valorActual.split(",").forEach(d => {
            const n = parseInt(d.trim(),10);
            if (!isNaN(n)&&n>=1&&n<=31) diasActuales.add(n);
          });
        }
        const diasUnion = new Set([...diasActuales,...diasNuevos]);
        if (diasUnion.size===diasActuales.size && [...diasNuevos].every(d=>diasActuales.has(d))) {
          celdasCorrectas++; continue;
        }
        celda.setValue([...diasUnion].sort((a,b)=>a-b).join(", "));
        celda.setBackground("#1a73e8").setFontColor("#ffffff").setFontWeight("bold");
        celdasActualizadas++;
      }
    }
    const cache = CacheService.getScriptCache();
    cache.remove("cronograma_zonas_v2");
    cache.remove("historial_visitas_turbo");
    return `✅ Sincronización completa.\n• Celdas actualizadas: ${celdasActualizadas}\n• Celdas ya correctas: ${celdasCorrectas}\n• Gimnasios reconocidos: ${Object.keys(acumulado).length}`;
  } catch(e) { return "❌ Error: " + e.message; }
  finally { lock.releaseLock(); }
}

function verificarVersion() {
  const props = PropertiesService.getScriptProperties();
  return {
    versionActual: parseFloat(props.getProperty("VERSION_ACTUAL")||"1.0"),
    linkDescarga:  props.getProperty("LINK_DESCARGA_APK")||"",
    mensaje:       props.getProperty("MENSAJE_ACTUALIZACION")||"Hay una nueva versión disponible."
  };
}

function obtenerHistorialAnual(payload) {
  try {
    const ss    = getSpreadsheet();
    let sheet   = ss.getSheetByName("Historial Anual");
    if (!sheet) {
      sheet = ss.insertSheet("Historial Anual");
      const headers = ["Fecha","Gimnasio","Técnico","Motivo","Remito","Año","Mes","Día"];
      sheet.appendRow(headers);
      sheet.getRange("A1:H1").setBackground("#1a73e8").setFontColor("white").setFontWeight("bold");
      sheet.setFrozenRows(1);
      return [];
    }
    const datos    = sheet.getDataRange().getValues();
    if (datos.length < 2) return [];
    const headers  = datos[0];
    const idxFecha = buscarColumna(headers,"fecha");
    const idxGym   = buscarColumna(headers,"gimnasio");
    const idxMotivo = buscarColumna(headers,"motivo");
    const idxAño   = buscarColumna(headers,"año");
    const idxMes   = buscarColumna(headers,"mes");
    const idxDia   = buscarColumna(headers,"día")!==-1 ? buscarColumna(headers,"día") : buscarColumna(headers,"dia");
    const zona     = Session.getScriptTimeZone();
    const historial = [];
    for (let i = 1; i < datos.length; i++) {
      const row = datos[i];
      if (idxAño!==-1&&idxMes!==-1&&idxDia!==-1&&row[idxAño]) {
        historial.push({
          gym:      normalizarTexto(String(row[idxGym]||"")),
          año:      Number(row[idxAño]),
          mes:      Number(row[idxMes])-1,
          dia:      Number(row[idxDia]),
          fechaStr: String(row[idxFecha]||""),
          motivo:   idxMotivo!==-1 ? String(row[idxMotivo]||"") : ""
        });
      } else if (idxFecha!==-1&&row[idxFecha]) {
        const fechaObj = parseDateSeguro(row[idxFecha]);
        if (!fechaObj) continue;
        historial.push({
          gym:      normalizarTexto(String(row[idxGym]||"")),
          año:      fechaObj.getFullYear(),
          mes:      fechaObj.getMonth(),
          dia:      fechaObj.getDate(),
          fechaStr: Utilities.formatDate(fechaObj, zona, "dd/MM/yyyy"),
          motivo:   idxMotivo!==-1 ? String(row[idxMotivo]||"") : ""
        });
      }
    }
    return historial;
  } catch(e) { Logger.log("ERROR obtenerHistorialAnual: " + e.message); return []; }
}

function obtenerCronogramaDesdeSheet() {
  try {
    const ss = getSpreadsheet();
    const hojasZonas = obtenerHojasZonas_(ss);
    const COL_NOMBRE = 1, COL_MES_INI = 2, FILA_DATOS = 3;
    const zonas = [], historial = [];
    let anioCronograma = 0;

    function esNegro(colorHex) {
      if (!colorHex) return false;
      const c = String(colorHex).toLowerCase().trim();
      if (['#000000','#0d0d0d','#1c1c1c','#1a1a1a','#434343','#222222','#111111','#333333'].includes(c)) return true;
      if (c.startsWith('#') && c.length === 7) {
        const r=parseInt(c.slice(1,3),16), g=parseInt(c.slice(3,5),16), b=parseInt(c.slice(5,7),16);
        if (!isNaN(r) && r < 80 && g < 80 && b < 80) return true;
      }
      return false;
    }

    hojasZonas.forEach(item => {
      const nombreZona = item.zona;
      const sheet = item.sheet;
      if (!sheet) return;
      const anioNombre = obtenerAnioDeNombreHojaZona_(item.nombreHoja);
      if (anioNombre) {
        if (anioCronograma && anioCronograma !== anioNombre) throw new Error("Las pestañas de zonas no tienen el mismo año operativo.");
        anioCronograma = anioNombre;
      }
      const lastRow = sheet.getLastRow();
      if (lastRow < FILA_DATOS) return;
      const cantFilas = lastRow - FILA_DATOS + 1;
      const rango = sheet.getRange(FILA_DATOS,1,cantFilas,14);
      const valores = rango.getValues();
      const colores = rango.getBackgrounds();
      const clientesZona = [];

      for (let r=0; r<valores.length; r++) {
        const fila = valores[r], coloresFila = colores[r];
        const nro = String(fila[0] || '').trim();
        if (!nro || isNaN(nro)) continue;
        const nombreGym = String(fila[COL_NOMBRE] || '').trim();
        if (!nombreGym) continue;

        const meses = [];
        for (let m=0; m<12; m++) {
          const valor = String(fila[COL_MES_INI + m] || '').trim().toUpperCase();
          const negro = esNegro(coloresFila[COL_MES_INI + m]);
          let plan;
          if (negro) plan = { tipo: 'BLACK', dias: [] };
          else if (valor === 'B' || valor === 'T') plan = { tipo: valor, dias: [] };
          else {
            const dias = valor.split(',').map(x => parseInt(x.trim(),10)).filter(d => Number.isInteger(d) && d >= 1 && d <= 31);
            plan = dias.length ? { tipo: 'DIAS', dias: Array.from(new Set(dias)).sort((a,b)=>a-b) } : { tipo: 'M', dias: [] };
          }
          meses.push(plan);
          if (plan.tipo === 'DIAS') {
            plan.dias.forEach(dia => historial.push({
              gym: normalizarTexto(nombreGym), año: anioCronograma || new Date().getFullYear(),
              mes: m, dia, fechaStr: '', motivo: 'mantenimiento preventivo', origen: 'cronograma'
            }));
          }
        }

        // Frecuencia se conserva como dato descriptivo; la grilla utiliza meses exactos.
        const marcadores = meses.map(x => x.tipo);
        const freq = marcadores.every(x => x === 'M' || x === 'DIAS' || x === 'BLACK') ? 'Mensual' :
          (marcadores.filter(x => x === 'B').length ? 'Bimestral' :
          (marcadores.filter(x => x === 'T').length ? 'Trimestral' : 'Mensual'));
        clientesZona.push({ nombre: nombreGym, freq, mesInicio: 0, meses });
      }
      if (clientesZona.length) zonas.push({ zona: nombreZona, clientes: clientesZona });
    });

    if (!anioCronograma) anioCronograma = new Date().getFullYear();
    const resultado = { anio: anioCronograma, zonas, historial };
    try {
      const json = JSON.stringify(resultado);
      const cache = CacheService.getScriptCache();
      if (json.length < 90000) cache.put('cronograma_zonas_v3', json, 300);
      cache.remove('cronograma_zonas_v2');
    } catch(ec) {}
    return resultado;
  } catch(e) {
    Logger.log('obtenerCronogramaDesdeSheet ERROR: ' + e.message);
    return { anio: new Date().getFullYear(), zonas: [], historial: [] };
  }
}

function registrarEnHistorialAnual(fecha, gimnasio, tecnico, motivo, remito) {
  try {
    const ss       = getSpreadsheet();
    const zona     = Session.getScriptTimeZone();
    const año      = fecha.getFullYear();
    const mes      = fecha.getMonth()+1;
    const dia      = fecha.getDate();
    let sheetH     = ss.getSheetByName("Historial Anual");
    if (!sheetH) {
      sheetH = ss.insertSheet("Historial Anual");
      sheetH.appendRow(["Fecha","Gimnasio","Técnico","Motivo","Remito","Año","Mes","Día"]);
      sheetH.getRange("A1:H1").setBackground("#1a73e8").setFontColor("white").setFontWeight("bold");
      sheetH.setFrozenRows(1);
    }
    sheetH.appendRow([Utilities.formatDate(fecha,zona,"dd/MM/yyyy HH:mm"), gimnasio, tecnico, motivo, remito, año, mes, dia]);
    const cache = CacheService.getScriptCache();
    cache.remove("historial_visitas_turbo");
    cache.remove("historial_anual_cache");
  } catch(e) { Logger.log("ERROR registrarEnHistorialAnual: " + e.message); }
}

// ── CORREOS Y PDF ─────────────────────────────────────────────
function gestionarPeticionWeb(e) {
  try {
    const params  = JSON.parse(e.postData.contents);
    const accion  = params.accion;
    const payload = params.payload;
    if (accion === "enviarCorreoAbono")
      return ContentService.createTextOutput(JSON.stringify(enviarMailAbonoMensual(payload))).setMimeType(ContentService.MimeType.JSON);
    if (accion === "enviarPresupuestoActivo")
      return ContentService.createTextOutput(JSON.stringify(generarYEnviarPDFPresupuesto(payload))).setMimeType(ContentService.MimeType.JSON);
  } catch(err) {
    return ContentService.createTextOutput(JSON.stringify({ok:false,error:err.toString()})).setMimeType(ContentService.MimeType.JSON);
  }
}

function enviarMailAbonoMensual(payload) {
  const correoDestino = payload.correoCliente || "serviciotecnico@support-fitness.com";
  const mesAnio       = payload.mesAnio || "Periodo Actual";
  const gimnasio      = payload.gimnasio || "Gimnasio Cliente";
  const asunto        = `Envío de Factura - Mantenimiento Preventivo ${gimnasio}`;
  const cuerpoTexto   = `Buenas tardes, Señores de administración.\n\nAdjunto factura por el mantenimiento preventivo del Gimnasio periodo ${mesAnio} y número de cuenta para realizar transferencia a la brevedad.\n\nPor favor, confirmar recepción.\n\nCordiales saludos.\nFacundo Durán\n\nSUPPORT FITNESS\nSERVICIO TÉCNICO PARA GIMNASIOS.\nCEL. 11 6117-7878.`;
  try {
    MailApp.sendEmail({ to: correoDestino, subject: asunto, body: cuerpoTexto });
    return { ok:true, mensaje:"Correo de Abono enviado a " + correoDestino };
  } catch(error) { return { ok:false, error:error.toString() }; }
}

function generarYEnviarPDFPresupuesto(payload) {
  const ss    = SpreadsheetApp.openById(ID_PLANILLA);
  const sheet = ss.getSheetByName(PLANILLA_PRESUPUESTO);
  if (!sheet) return { ok:false, error:"No se encontró la pestaña: " + PLANILLA_PRESUPUESTO };
  const datosFormulario = sheet.getDataRange().getValues();
  let cliente      = "Cliente";
  const tipoMensaje = payload.tipo || "Presupuesto";
  for (let i = 0; i < datosFormulario.length; i++)
    for (let j = 0; j < datosFormulario[i].length; j++)
      if (String(datosFormulario[i][j]).includes("CLIENTE :"))
        cliente = String(datosFormulario[i][j]).replace("CLIENTE :","").trim();
  const exportOptions = { exportFormat:'pdf',format:'pdf',size:'letter',portrait:'true',
    fitw:'true',gridlines:'false',printtitle:'false',sheetnames:'false',fzr:'false',
    gid: sheet.getSheetId() };
  const exportUrl = ss.getUrl().replace(/edit$/,'') + 'export?' +
    Object.entries(exportOptions).map(([k,v]) => k+'='+v).join('&');
  const response = UrlFetchApp.fetch(exportUrl, {
    headers:{'Authorization':'Bearer '+ScriptApp.getOAuthToken()}, muteHttpExceptions:true });
  const blob = response.getBlob().setName(`Presupuesto_${cliente}_${new Date().toLocaleDateString('es-AR')}.pdf`);
  let cuerpoTexto = tipoMensaje==="Reparacion"
    ? `Buenas tardes, Señores de administración.\n\nAdjunto presupuesto solicitado para realizar la reparación en el gimnasio. Esperamos su confirmación para hacerle su factura correspondiente.\n\nPor favor, confirmar recepción.\n\nCordiales saludos.\n\nFacundo Durán\nSUPPORT FITNESS\nSERVICIO TÉCNICO PARA GIMNASIOS.\nCEL. 11 6117-7878.`
    : `Buenas tardes, Señores de administración.\n\nAdjunto presupuesto solicitado para realizar reparaciones en los equipos del gimnasio, una vez aprobado emitiremos la factura correspondiente para su posterior transferencia.\n\nCordiales saludos.\nFacundo Durán\nSUPPORT FITNESS\nSERVICIO TÉCNICO PARA GIMNASIOS.`;
  const correoDestino = String(payload.correoCliente || "").trim();
  if (!correoDestino) return { ok:false, error:"El gimnasio no tiene un correo registrado. Prepará el correo manualmente desde el historial o cargá su dirección." };
  try {
    MailApp.sendEmail({ to:correoDestino, subject:`Presupuesto Solicitado - SUPPORT FITNESS (${cliente})`,
                        body:cuerpoTexto, attachments:[blob] });
    return { ok:true, mensaje:`PDF enviado a ${correoDestino}` };
  } catch(err) { return { ok:false, error:err.toString() }; }
}

const SF_PDF_LOGO_COMPANY_B64 = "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";
const SF_PDF_LOGO_OCTANE_B64 = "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";
const SF_PDF_LOGO_PARAMOUNT_B64 = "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";
const SF_PDF_LOGO_SPINNING_B64 = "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";
const SF_PDF_LOGO_STARTRAC_B64 = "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";

function _sfBlobImagen_(b64, nombre) {
  return Utilities.newBlob(Utilities.base64Decode(b64), "image/png", nombre);
}

function _sfNormalizarHeader_(v) {
  return String(v || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"");
}

function actualizarPlantillaYExportarPDF(payload) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return {ok:false,error:"Ya se está generando este presupuesto. Esperá unos segundos."};
  let archivoCreadoId = "";
  try {
    payload = payload || {};
    const ss = getSpreadsheet();
    const zona = Session.getScriptTimeZone();
    const id = String(payload.id || "").trim();
    const cliente = String(payload.cliente || "").trim();
    let cuit = String(payload.cuit || "").trim();
    if (!cuit && typeof _sfBuscarDatosClientePresupuesto_ === "function") {
      try { cuit = String(_sfBuscarDatosClientePresupuesto_(cliente, "").cuit || "").trim(); } catch (e) { Logger.log("No se pudo recuperar CUIT para PDF: " + e); }
    }
    const fotos = Array.isArray(payload.fotos) ? payload.fotos : [];
    const fecha = String(payload.fecha || Utilities.formatDate(new Date(), zona, "dd/MM/yyyy"));
    const items = Array.isArray(payload.items) ? payload.items : [];
    const total = Number(payload.total || 0);
    if (!id) throw new Error("Falta el identificador único del presupuesto. Guardalo nuevamente desde Crear Nuevo.");
    if (!cliente) throw new Error("Ingresá el nombre del gimnasio o cliente.");
    if (!items.length) throw new Error("El presupuesto no tiene ítems.");

    const subtotal = items.reduce((sum,it) => sum + (Number(it.cant)||1) * (Number(it.precio)||0), 0);
    const iva = items.reduce((sum,it) => sum + (it.iva === "sin" ? 0 : ((Number(it.cant)||1) * (Number(it.precio)||0) * 0.21)), 0);
    const totalCalculado = Math.round(subtotal + iva);
    const totalFinal = total > 0 ? total : totalCalculado;
    const fmt = n => "$ " + Math.round(Number(n)||0).toLocaleString("es-AR");
    const safe = sanitizarNombre(cliente).substring(0,70) || "Gimnasio";
    const nombreArchivo = "Presupuesto_" + safe.replace(/\s+/g,"_") + "_" + id + ".pdf";
    const esc = v => String(v == null ? "" : v).replace(/[&<>\"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'\"':"&quot;","'":"&#39;"}[ch]));
    const img = (b64, alt, width) => `<img class="${alt === "Support Fitness" ? "company-logo" : "brand-logo"}" src="data:image/png;base64,${b64}" alt="${esc(alt)}" style="display:inline-block;width:${width}px;max-height:${alt === "Support Fitness" ? 82 : 58}px;object-fit:contain;margin:0 9px;vertical-align:middle;">`;
    // PDF de hasta dos páginas. Se elige vertical cuando hay muchos ítems
    // o descripciones largas; cada página repite el mismo encabezado y tabla.
    const textoEstimado = items.reduce((n,it)=>n+String(it.desc||"").length+String(it.tipo||"").length,0);
    const lineasEstimadas = items.reduce((n,it)=>n+Math.max(1,Math.ceil(String(it.desc||"").length/58))+Math.max(0,Math.ceil(String(it.tipo||"").length/82)),0);
    const orientacion = (items.length > 5 || textoEstimado > 420 || lineasEstimadas > 10) ? "portrait" : "landscape";
    const paginas = (items.length > 8 || lineasEstimadas > 12 || textoEstimado > 650) ? 2 : 1;
    const corte = paginas === 2 ? Math.ceil(items.length / 2) : items.length;
    const grupos = paginas === 2 ? [items.slice(0,corte), items.slice(corte)] : [items];
    const escala = Math.max(0.78, Math.min(1, 11 / Math.max(11, Math.ceil(items.length / paginas) + lineasEstimadas / paginas * 0.35)));
    const fmtFila = grupo => grupo.map(it => {
      const cant = Number(it.cant)||1;
      const precio = Number(it.precio)||0;
      const maquina = String(it.desc||"").trim();
      const descripcion = String(it.tipo||"").trim();
      const detalleExtra = (!/cable/i.test([maquina,descripcion].join(" ")) && it.metros && it.terminales) ? ` · ${esc(it.metros)} m / ${esc(it.terminales)} terminales` : "";
      const ivaLabel = it.iva === "sin" ? "Sin IVA" : "+ IVA";
      return `<tr><td class="center">${cant}</td><td><div class="machine-name">${esc(maquina || "Trabajo / equipo")}</div>${descripcion ? `<div class="machine-desc">${esc(descripcion)}${detalleExtra}</div>` : (detalleExtra ? `<div class="machine-desc">${detalleExtra}</div>` : "")}</td><td class="right">${fmt(precio)} ${ivaLabel}</td><td class="right">${fmt(cant*precio)} ${ivaLabel}</td></tr>`;
    }).join("");
    const paginasHtml = grupos.map((grupo, indice) => {
      const esUltima = indice === grupos.length - 1;
      return `<section class="pdf-page">
        <div class="content">
          <div class="head">${img(SF_PDF_LOGO_COMPANY_B64,"Support Fitness",126)}<div class="title">PRESUPUESTO</div>
          <div class="company">SUPPORT FITNESS · SERVICIO TÉCNICO PARA GIMNASIOS</div>
          <div class="contact">Chile 1239 · CP 1098 · CABA · 11 6117-7878 · serviciotecnico@support-fitness.com</div></div>
          <hr class="rule">
          <table class="data"><tr><td class="label">CLIENTE / GIMNASIO</td><td class="value">${esc(cliente.toUpperCase())}</td><td class="label">FECHA</td><td class="value">${esc(fecha)}</td></tr>
          ${indice === 0 ? `<tr><td class="label">CUIT / CUIL</td><td class="value" colspan="3">${esc(cuit || "No informado")}</td></tr>` : ''}</table>
          <h3>DETALLE DE TRABAJOS Y REPUESTOS</h3>
          <table class="items"><thead><tr><th style="width:9%">CANT.</th><th>MAQUINARIA / DESCRIPCIÓN</th><th style="width:22%">PRECIO UNITARIO</th><th style="width:20%">IMPORTE</th></tr></thead><tbody>${fmtFila(grupo)}</tbody></table>
          ${esUltima ? `<table class="totals"><tr><td>SUBTOTAL</td><td class="right">${fmt(subtotal)}</td></tr><tr><td>IVA (según cada ítem)</td><td class="right">${fmt(iva)}</td></tr><tr class="grand"><td>TOTAL PRESUPUESTADO</td><td class="right">${fmt(totalFinal)}</td></tr></table>
          <div class="conditions">CONDICIONES COMERCIALES · Pago anticipado · Validez: 3 días corridos · Los ítems indican individualmente si corresponde adicionar IVA.</div>
          <div class="brands-title">ESPECIALISTAS EN EQUIPAMIENTO</div><div class="brands">${img(SF_PDF_LOGO_OCTANE_B64,"Octane",82)}${img(SF_PDF_LOGO_PARAMOUNT_B64,"Paramount",82)}${img(SF_PDF_LOGO_SPINNING_B64,"Spinning",72)}${img(SF_PDF_LOGO_STARTRAC_B64,"Star Trac",76)}</div>
          <div class="footer">SUPPORT FITNESS · Servicio técnico para gimnasios · serviciotecnico@support-fitness.com</div>` : `<div class="continuation">CONTINÚA EN LA SIGUIENTE PÁGINA</div>`}
        </div></section>`;
    }).join("");
    // Una fotografía por página. Se descartan adjuntos que no sean imágenes válidas.
    // El contador usa sólo las fotos que realmente se incorporan al PDF.
    const fotosValidas = fotos.filter(f => f && /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(String(f.dataUrl||"")));
    const paginasFotos = fotosValidas.map((f, i) => {
      const dataUrl = String(f.dataUrl);
      // Una foto por hoja, sin títulos, logos, datos ni marco: sólo la imagen.
      return `<section class="photo-page"><img src="${dataUrl}" alt="Fotografía ${i+1}"></section>`;
    }).join("");
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      @page{size:A4 ${orientacion};margin:8mm 9mm}
      @page foto{size:A4 ${orientacion};margin:0}
      *{box-sizing:border-box}
      html,body{margin:0;padding:0;width:100%;font-family:Arial,Helvetica,sans-serif;color:#202939;font-size:14px;line-height:1.3;text-align:center}
      .pdf-page{width:100%;min-height:1px;margin:0 auto;page-break-after:always;break-after:page;page-break-inside:avoid;break-inside:avoid}
      .pdf-page:last-child{page-break-after:auto;break-after:auto}
      /* Cada foto usa una página A4 sin márgenes ni elementos de la plantilla. */
      .photo-page{page:foto;width:100%;height:${orientacion === "landscape" ? "210mm" : "297mm"};margin:0;padding:0;display:flex;align-items:center;justify-content:center;overflow:hidden;page-break-before:always;break-before:page;page-break-after:always;break-after:page;page-break-inside:avoid;break-inside:avoid}
      .photo-page img{display:block;width:100%;height:100%;max-width:100%;max-height:100%;object-fit:contain;object-position:center;margin:0;padding:0;border:0}
      .photo-page:last-child{page-break-after:auto;break-after:auto}
      .content{width:100%;margin:0 auto;text-align:center;zoom:${escala.toFixed(3)}}
      .head{text-align:center}.company-logo{width:118px;height:66px;object-fit:contain}.brand-logo{max-height:45px;object-fit:contain}
      .title{font-size:27px;letter-spacing:2px;color:#17365d;font-weight:800;margin:5px 0}
      .company{font-size:15px;color:#17365d;font-weight:800}.contact{font-size:11px;color:#465468;margin:5px 0 9px}
      .rule{border:0;border-top:2px solid #17365d;margin:6px auto 9px;width:100%}
      table{width:100%;border-collapse:collapse;margin-left:auto;margin-right:auto}
      .data td{border:1px solid #cbd5e1;padding:7px 8px;text-align:center}
      .label{background:#eaf0f7;color:#17365d;font-weight:bold;width:17%;font-size:12px}
      .value{width:33%;font-weight:700;font-size:13px}
      h3{font-size:15px;color:#17365d;margin:9px 0 6px;text-align:center}
      .items{table-layout:fixed}.items tr{break-inside:avoid;page-break-inside:avoid}
      .items th{background:#17365d;color:#fff;padding:9px 7px;text-align:center;font-size:12px}
      .items td{border:1px solid #c9d2df;padding:7px 6px;vertical-align:middle;text-align:center;font-size:12px}
      .machine-name{font-size:13px;font-weight:800;color:#17365d;margin-bottom:3px}
      .machine-desc{font-size:11px;color:#334155;line-height:1.35;white-space:pre-wrap}
      .center{text-align:center}.right{text-align:center;white-space:nowrap}
      .totals{width:58%;margin:9px auto 0}.totals td{padding:6px 9px;font-size:12px;text-align:center}
      .totals .grand td{border-top:2px solid #17365d;color:#17365d;font-weight:bold;font-size:17px;padding-top:9px}
      .conditions{font-size:10px;color:#465468;border-top:1px solid #cbd5e1;margin-top:8px;padding-top:6px;text-align:center}
      .brands-title{text-align:center;font-size:11px;color:#475569;font-weight:bold;letter-spacing:.5px;margin:8px 0 4px}
      .brands{text-align:center;white-space:nowrap}.footer{text-align:center;color:#17365d;font-weight:bold;font-size:10px;margin-top:5px}
      .photo-frame{width:100%;display:flex;align-items:center;justify-content:center;margin:5px auto;border:1px solid #cbd5e1;padding:5px;overflow:hidden;break-inside:avoid;page-break-inside:avoid}.photo-frame img{display:block;width:auto;height:auto;max-width:100%;max-height:100%;object-fit:contain}
      .continuation{font-size:11px;color:#64748b;border-top:1px solid #cbd5e1;margin-top:12px;padding-top:6px}
    </style></head><body>${paginasHtml}${paginasFotos}</body></html>`;

    const pdfBlob = Utilities.newBlob(html, "text/html", "presupuesto.html").getAs(MimeType.PDF).setName(nombreArchivo);
    if (!pdfBlob || pdfBlob.getBytes().length < 1200) throw new Error("El PDF generado está vacío o incompleto.");

    const carpetaRaiz = obtenerOCrearCarpeta(DriveApp, "Presupuestos Support");
    const carpetaGym = obtenerOCrearCarpeta(carpetaRaiz, safe);
    let emitSheet = ss.getSheetByName(PLANILLA_EMITIDOS);
    if (!emitSheet) emitSheet = ss.insertSheet(PLANILLA_EMITIDOS);
    if (emitSheet.getLastRow() === 0) {
      emitSheet.getRange(1,1,1,7).setValues([["CREADO","NOMBRE","CUIT","FECHA","IMPORTE","CANT","Presupuesto"]]);
      emitSheet.setFrozenRows(1);
    }
    let headers = emitSheet.getRange(1,1,1,Math.max(1,emitSheet.getLastColumn())).getValues()[0].map(v=>String(v||"").trim());
    // Respetar el esquema que ya existe y crear únicamente columnas realmente ausentes.
    const gruposColumnas = {
      cliente:["cliente","nombre","gimnasio","cliente gimnasio","cliente / gimnasio"],
      importe:["importe","total","total $","total presupuestado","monto"],
      fecha:["fecha","fecha doc","creado"],
      cuit:["cuit","cuil","cuit cuil"],
      cant:["cant","cantidad","n items"],
      estado:["estado","presupuesto"],
      id:["id documento"], url:["url pdf"], archivo:["id archivo drive"],
      carpeta:["carpeta drive"], items:["items json"], remito:["remito"],
      fechaVisita:["marca temporal visita"]
    };
    const canonicos = {cliente:"Cliente",importe:"Importe",fecha:"Fecha",cuit:"CUIT",cant:"Cant",estado:"Estado",id:"ID Documento",url:"URL PDF",archivo:"ID Archivo Drive",carpeta:"Carpeta Drive",items:"Items JSON",remito:"Remito",fechaVisita:"Marca temporal visita"};
    const normalizados = () => headers.map(_sfNormalizarHeader_);
    Object.keys(gruposColumnas).forEach(k=>{
      const hs=normalizados();
      if(!hs.some(h=>gruposColumnas[k].some(alias=>h===_sfNormalizarHeader_(alias)))){
        headers.push(canonicos[k]);
        emitSheet.getRange(1,headers.length).setValue(canonicos[k]);
      }
    });
    const hnorm = headers.map(_sfNormalizarHeader_);
    const col = aliases => hnorm.findIndex(h=>aliases.some(a=>h===_sfNormalizarHeader_(a)));
    const iId = col(["ID Documento"]), iEstado = col(["Estado","Presupuesto"]), last = emitSheet.getLastRow();
    let filaExistente = 0; const filasDuplicadas = [];
    if (last >= 2 && iId >= 0) {
      emitSheet.getRange(2,iId+1,last-1,1).getDisplayValues().flat().forEach((v,ix)=>{ if(String(v).trim()===id) filasDuplicadas.push(ix+2); });
      if (filasDuplicadas.length) filaExistente = filasDuplicadas[0];
    }
    // Al editar un presupuesto existente, conservar el estado comercial y todos
    // los metadatos (fechas de envío/aprobación/facturación, factura, etc.).
    const filaAnterior = filaExistente
      ? emitSheet.getRange(filaExistente,1,1,headers.length).getValues()[0]
      : [];
    const estadoAnterior = filaExistente && iEstado >= 0
      ? String(filaAnterior[iEstado] || "Pendiente de envío")
      : "Pendiente de envío";
    // Si ya existe el mismo ID, actualizar esa fila y reemplazar el PDF anterior.
    if (filasDuplicadas.length) {
      const iFile = col(["ID Archivo Drive"]);
      if (iFile >= 0) filasDuplicadas.forEach(rowNum=>{ const oldId=String(emitSheet.getRange(rowNum,iFile+1).getValue()||""); if(oldId) { try{DriveApp.getFileById(oldId).setTrashed(true);}catch(ignore){} } });
      filasDuplicadas.slice(1).sort((a,b)=>b-a).forEach(rowNum=>emitSheet.deleteRow(rowNum));
    }
    const archivoDrive = carpetaGym.createFile(pdfBlob);
    archivoCreadoId = archivoDrive.getId();
    archivoDrive.setDescription("Presupuesto Support Fitness · " + cliente + " · " + fecha + " · ID " + id);
    const creadoStr=Utilities.formatDate(new Date(),zona,"dd/MM/yyyy HH:mm");
    const valores = {
      cliente, nombre:cliente, gimnasio:cliente, "cliente gimnasio":cliente,
      cuit, fecha, "fecha doc":fecha, creado:creadoStr,
      importe:totalFinal, total:totalFinal, "total $":totalFinal, "total presupuestado":totalFinal, monto:totalFinal,
      cant:items.length, cantidad:items.length, "n items":items.length,
      presupuesto:"Pendiente de envío", estado:"Pendiente de envío", tipo:"Presupuesto",
      "id documento":id, "url pdf":archivoDrive.getUrl(), "id archivo drive":archivoDrive.getId(),
      "carpeta drive":carpetaGym.getUrl(), "items json":JSON.stringify(items),
      remito:String(payload.remito||""), "marca temporal visita":String(payload.fechaVisitaKey||""),
      estado:estadoAnterior, presupuesto:estadoAnterior
    };
    const valoresNormalizados = {};
    Object.keys(valores).forEach(k=>valoresNormalizados[_sfNormalizarHeader_(k)] = valores[k]);
    // Partir de la fila previa evita borrar columnas de seguimiento que no
    // forman parte de los datos editables del presupuesto.
    const fila = filaExistente
      ? filaAnterior.slice(0, headers.length)
      : new Array(headers.length).fill("");
    while (fila.length < headers.length) fila.push("");
    headers.forEach((h,i)=>{
      const k=_sfNormalizarHeader_(h);
      if(Object.prototype.hasOwnProperty.call(valoresNormalizados,k)) fila[i]=valoresNormalizados[k];
      else {
        // Compatibilidad con encabezados habituales que incluyen rótulos adicionales.
        if(gruposColumnas.cliente.some(a=>k===_sfNormalizarHeader_(a))) fila[i]=cliente;
        if(gruposColumnas.importe.some(a=>k===_sfNormalizarHeader_(a))) fila[i]=totalFinal;
        if(gruposColumnas.fecha.some(a=>k===_sfNormalizarHeader_(a))) fila[i]=fecha;
        if(gruposColumnas.cuit.some(a=>k===_sfNormalizarHeader_(a))) fila[i]=cuit;
        if(gruposColumnas.estado.some(a=>k===_sfNormalizarHeader_(a))) fila[i]=estadoAnterior;
      }
    });
    if(filaExistente) emitSheet.getRange(filaExistente,1,1,fila.length).setValues([fila]); else emitSheet.appendRow(fila);
    CacheService.getScriptCache().remove("historial_visitas_presupuesto_v2");
    CacheService.getScriptCache().remove("historial_visitas_turbo");
    return {ok:true,base64:Utilities.base64Encode(pdfBlob.getBytes()),nombre:nombreArchivo,driveUrl:archivoDrive.getUrl(),carpetaUrl:carpetaGym.getUrl(),archivoId:archivoDrive.getId(),id:id};
  } catch(e) {
    Logger.log("ERROR PDF presupuesto: " + e.toString());
    if (archivoCreadoId) { try { DriveApp.getFileById(archivoCreadoId).setTrashed(true); } catch(cleanErr) {} }
    return {ok:false,error:"Error generando PDF: "+e.toString()};
  } finally { try { lock.releaseLock(); } catch(le) {} }
}


/**
 * Busca los datos de contacto del cliente en las dos fuentes existentes.
 * La clave principal es el CUIT (11 dígitos); el nombre se usa como respaldo.
 * No modifica hojas ni duplica contactos. Extrae todos los emails aunque la
 * celda también contenga teléfonos, nombres o texto libre.
 */
function _sfBuscarDatosClientePresupuesto_(cliente, cuitIngresado) {
  const ss = getSpreadsheet();
  const normalizarNombreCliente = v => String(v == null ? "" : v).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
  const objetivo = normalizarNombreCliente(cliente);
  const cuitObjetivo = String(cuitIngresado || "").replace(/\D/g, "");
  const fuentes = [];

  const resolverCol = (headers, aliases, fallback) => {
    const hs = (headers || []).map(_sfNormalizarHeader_);
    for (const alias of aliases) {
      const ix = hs.indexOf(_sfNormalizarHeader_(alias));
      if (ix >= 0) return ix;
    }
    return fallback;
  };
  const agregarFuente = (nombreHoja, origen, mapa) => {
    const sh = ss.getSheetByName(nombreHoja);
    if (!sh || sh.getLastRow() < 2) return;
    const valores = sh.getDataRange().getValues();
    const headers = valores[0] || [];
    fuentes.push({
      origen,
      filas: valores.slice(1),
      gym: resolverCol(headers, ["cliente", "gimnasio", "nombre", "consorcio"], mapa.gym),
      cuit: resolverCol(headers, ["cuit", "cuil", "cuit cuil"], mapa.cuit),
      correo: resolverCol(headers, ["correo", "correo electronico", "mail", "e-mail", "email"], mapa.correo)
    });
  };

  // Base Abonos: B=nombre, D=CUIT, I=correo.
  agregarFuente(PLANILLA_ABONOS, "Base Abonos", { gym: 1, cuit: 3, correo: 8 });
  // No Abonados: A=cliente, B=CUIT, C=correo.
  agregarFuente("No Abonados", "No Abonados", { gym: 0, cuit: 1, correo: 2 });

  const extraerCorreos = valor => {
    const texto = String(valor == null ? "" : valor);
    const encontrados = texto.match(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+/gi) || [];
    return encontrados.map(x => x.replace(/[.,;:]+$/g, "").trim().toLowerCase())
      .filter(x => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
  };
  const normalizarCuit = valor => String(valor == null ? "" : valor).replace(/\D/g, "");
  const correos = [];
  const origenes = [];
  let cuitEncontrado = "";
  let coincidencias = 0;

  // Primera pasada: coincidencia exacta de CUIT. Puede reunir correos de ambas hojas.
  if (cuitObjetivo.length === 11) {
    fuentes.forEach(f => f.filas.forEach(row => {
      const cuitFila = normalizarCuit(row[f.cuit]);
      if (cuitFila !== cuitObjetivo) return;
      coincidencias++;
      cuitEncontrado = cuitEncontrado || String(row[f.cuit] || "").trim();
      extraerCorreos(row[f.correo]).forEach(mail => correos.push(mail));
      if (origenes.indexOf(f.origen) < 0) origenes.push(f.origen);
    }));
  }

  // Respaldo por nombre: coincidencia exacta únicamente, para evitar elegir
  // otro consorcio por compartir palabras genéricas como CONSORCIO o EDIFICIO.
  if (!coincidencias && objetivo) {
    fuentes.forEach(f => f.filas.forEach(row => {
      const nombreFila = normalizarNombreCliente(row[f.gym]);
      if (!nombreFila || nombreFila !== objetivo) return;
      coincidencias++;
      cuitEncontrado = cuitEncontrado || String(row[f.cuit] || "").trim();
      extraerCorreos(row[f.correo]).forEach(mail => correos.push(mail));
      if (origenes.indexOf(f.origen) < 0) origenes.push(f.origen);
    }));
  }

  const correosUnicos = Array.from(new Set(correos));
  return {
    correo: correosUnicos.join(","),
    correos: correosUnicos,
    cuit: cuitEncontrado || cuitIngresado || "",
    origen: origenes.join(" + "),
    coincidencias
  };
}

/** Guarda un correo manual en la ficha existente del cliente, sin crear una tercera base. */
function guardarCorreoClientePresupuesto(payload) {
  payload = payload || {};
  const cliente = String(payload.cliente || "").trim();
  const cuitObjetivo = String(payload.cuit || "").replace(/\D/g, "");
  const nuevos = String(payload.correo || "").match(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+/gi) || [];
  const correosNuevos = Array.from(new Set(nuevos.map(x => x.toLowerCase())));
  if (!correosNuevos.length) throw new Error("Ingresá al menos un correo válido.");
  const ss = getSpreadsheet();
  const fuentes = [
    { nombre: PLANILLA_ABONOS, origen: "Base Abonos", gym: 1, cuit: 3, correo: 8 },
    { nombre: "No Abonados", origen: "No Abonados", gym: 0, cuit: 1, correo: 2 }
  ];
  let destino = null;
  for (const f of fuentes) {
    const sh = ss.getSheetByName(f.nombre);
    if (!sh || sh.getLastRow() < 2) continue;
    const values = sh.getDataRange().getValues();
    const headers = values[0] || [];
    const findCol = (aliases, fallback) => {
      const normalized = headers.map(_sfNormalizarHeader_);
      for (const a of aliases) { const ix = normalized.indexOf(_sfNormalizarHeader_(a)); if (ix >= 0) return ix; }
      return fallback;
    };
    const cGym = findCol(["cliente", "gimnasio", "nombre", "consorcio"], f.gym);
    const cCuit = findCol(["cuit", "cuil", "cuit cuil"], f.cuit);
    const cMail = findCol(["correo", "correo electronico", "mail", "e-mail", "email"], f.correo);
    for (let i = 1; i < values.length; i++) {
      const matchCuit = cuitObjetivo.length === 11 && String(values[i][cCuit] || "").replace(/\D/g, "") === cuitObjetivo;
      const matchNombre = !cuitObjetivo && cliente && normalizarTexto(values[i][cGym]) === normalizarTexto(cliente);
      if (matchCuit || matchNombre) { destino = { sh, fila: i + 1, columna: cMail + 1, origen: f.origen }; break; }
    }
    if (destino) break;
  }
  if (!destino) throw new Error("No encontré una ficha existente para guardar el correo. Completá primero el cliente en la ventana CLIENTES.");
  const celda = destino.sh.getRange(destino.fila, destino.columna);
  const actual = String(celda.getValue() || "");
  const existentes = actual.match(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+/gi) || [];
  const combinados = Array.from(new Set(existentes.concat(correosNuevos).map(x => x.toLowerCase())));
  celda.setValue(combinados.join(" / "));
  return { ok: true, origen: destino.origen, correos: combinados, mensaje: "Correo guardado en " + destino.origen + "." };
}

/** Verifica la factura ingresada contra Base ARCA por CUIT, importe, letra y últimos cuatro dígitos. */
function _sfValidarFacturaEnARCA_(cliente, cuitIngresado, total, tipo, numero) {
  const ss=getSpreadsheet(), sh=ss.getSheetByName("Base ARCA");
  if (!sh || sh.getLastRow()<2) throw new Error("No se encuentra Base ARCA o no contiene facturas para verificar.");
  const datosCliente=_sfBuscarDatosClientePresupuesto_(cliente);
  const cuit=String(cuitIngresado||datosCliente.cuit||"").replace(/\D/g,"");
  if (cuit.length<8) throw new Error("El gimnasio no tiene CUIT válido. Completá el CUIT del presupuesto o Base Abonos antes de facturar.");
  const letra=String(tipo||"").toUpperCase().trim();
  const digitos=String(numero||"").replace(/\D/g,"");
  if (!/[ABC]/.test(letra) || digitos.length<4) throw new Error("Ingresá tipo A/B/C y un número de factura válido.");
  const sufijo=digitos.slice(-4), importe=Math.round(Number(total)||0);
  const data=sh.getDataRange().getValues(), headers=data[0];
  // Usar el mismo criterio flexible que utiliza el sincronizador ARCA existente.
  const iCuit=buscarColumna(headers,"cuit"), iImporte=buscarColumna(headers,"importe"),
        iTipo=buscarColumna(headers,"tipo"), iNumero=(buscarColumna(headers,"número")!==-1?buscarColumna(headers,"número"):buscarColumna(headers,"numero"));
  if ([iCuit,iImporte,iTipo,iNumero].some(x=>x<0)) throw new Error("Base ARCA no tiene las columnas necesarias: CUIT, Tipo, Número e Importe.");
  const coincidencias=[];
  for(let i=1;i<data.length;i++){
    const rowCuit=String(data[i][iCuit]||"").replace(/\D/g,"");
    const rowImporte=Math.round(Number(data[i][iImporte])||0);
    const rowTipo=String(data[i][iTipo]||"").toUpperCase();
    const rowNum=String(data[i][iNumero]||"").replace(/\D/g,"");
    const rowLetra=(rowTipo.match(/(?:^|\s)([ABC])\s*$/)||rowTipo.match(/FACTURA\s*([ABC])/));
    if(rowCuit===cuit && Math.abs(rowImporte-importe)<=1 && rowLetra && rowLetra[1]===letra && rowNum.slice(-4)===sufijo) coincidencias.push(i+1);
  }
  if(coincidencias.length!==1) throw new Error(coincidencias.length ? "Hay más de una coincidencia en Base ARCA para esa factura, cliente e importe. Revisá los datos antes de facturar." : "No se encontró coincidencia exacta en Base ARCA por CUIT, importe, tipo y número. No se marcó como facturado.");
  return {cuit, factura:letra+"-"+sufijo, filaARCA:coincidencias[0]};
}

/**
 * Actualiza el ciclo comercial de un presupuesto emitido.
 * Al pasar a Facturado, hace upsert en "Presupuestos de Reparacion"
 * usando el mismo ID Documento para impedir duplicados.
 */
function obtenerPDFPresupuestoEmitido(payload) {
  payload = payload || {};
  const id = String(payload.id || "").trim();
  if (!id) throw new Error("Falta el ID del presupuesto.");
  const sh = getSpreadsheet().getSheetByName(PLANILLA_EMITIDOS);
  if (!sh || sh.getLastRow() < 2) throw new Error("No hay presupuestos emitidos.");
  const data = sh.getDataRange().getValues();
  const h = data[0].map(_sfNormalizarHeader_);
  const ix = names => h.findIndex(x => names.some(n => x === _sfNormalizarHeader_(n)));
  const iId = ix(["ID Documento"]), iFile = ix(["ID Archivo Drive","Archivo Drive"]), iUrl = ix(["URL PDF"]);
  if (iId < 0 || iFile < 0) throw new Error("No se encontró la columna del archivo PDF.");
  const row = data.slice(1).find(r => String(r[iId] || "").trim() === id);
  if (!row) throw new Error("No se encontró el presupuesto solicitado.");
  const fileId = String(row[iFile] || "").trim();
  if (!fileId) throw new Error("El presupuesto no tiene un archivo de Drive asociado.");
  const file = DriveApp.getFileById(fileId);
  if (file.getSize() > 12 * 1024 * 1024) throw new Error("El PDF supera 12 MB. Abrilo directamente desde Drive.");
  const blob = file.getBlob();
  return {ok:true,nombre:file.getName(),mime:blob.getContentType()||"application/pdf",
    base64:Utilities.base64Encode(blob.getBytes()),
    driveUrl:iUrl>=0?String(row[iUrl]||file.getUrl()):file.getUrl()};
}

function actualizarEstadoPresupuestoEmitido(payload) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error("Hay otra actualización en curso. Reintentá en unos segundos.");
  try {
    payload = payload || {};
    const id = String(payload.id || "").trim();
    if (!id) throw new Error("Falta el ID del presupuesto.");
    const ss = getSpreadsheet();
    const sheet = ss.getSheetByName(PLANILLA_EMITIDOS);
    if (!sheet || sheet.getLastRow() < 2) throw new Error("No hay presupuestos emitidos para actualizar.");

    let headers = sheet.getRange(1,1,1,sheet.getLastColumn()).getValues()[0].map(v=>String(v||"").trim());
    const norm = headers.map(_sfNormalizarHeader_);
    const col = names => norm.findIndex(h=>names.some(n=>h===_sfNormalizarHeader_(n)));
    const ensure = name => {
      let ix = col([name]);
      if (ix < 0) { headers.push(name); sheet.getRange(1,headers.length).setValue(name); norm.push(_sfNormalizarHeader_(name)); ix=headers.length-1; }
      return ix;
    };
    const iId = col(["ID Documento"]);
    if (iId < 0) throw new Error("No existe la columna ID Documento en Presupuestos_Emitidos.");
    const iEstado = ensure("Estado");
    const iPago = ensure("Estado de pago");
    const iEnviado = ensure("Fecha enviado");
    const iAprobado = ensure("Fecha aprobado");
    const iFacturado = ensure("Fecha facturado");
    const iTipoFactura = ensure("Tipo factura");
    const iNumeroFactura = ensure("Número factura");
    const iIdDestino = ensure("ID Reparacion");
    const iUrlDestino = ensure("URL Reparacion");

    const last = sheet.getLastRow();
    const ids = sheet.getRange(2,iId+1,last-1,1).getDisplayValues().flat();
    const found = ids.findIndex(v=>String(v).trim()===id);
    if (found < 0) throw new Error("No se encontró el presupuesto " + id + ".");
    const rowNum = found + 2;
    const row = sheet.getRange(rowNum,1,1,headers.length).getValues()[0];
    let estadoActual = String(row[iEstado] || "Pendiente de envío").trim();
    let pagoActual = String(row[iPago] || "Pendiente de pago").trim();
    const nuevoEstado = String(payload.estado || "").trim();
    const nuevoPago = String(payload.estadoPago || "").trim();
    const ahora = Utilities.formatDate(new Date(),Session.getScriptTimeZone(),"dd/MM/yyyy HH:mm");

    if (nuevoPago) {
      if (estadoActual !== "Facturado") throw new Error("La revisión de pagos se habilita después de facturar.");
      const pagosPermitidos = ["Pendiente de pago","Pago parcial","Pagado"];
      if (!pagosPermitidos.includes(nuevoPago)) throw new Error("Estado de pago no válido.");
      row[iPago] = nuevoPago;
      const pickPago = names => { const ix=col(names); return ix>=0 ? row[ix] : ""; };
      const itemsPagoRaw = pickPago(["Items JSON"]);
      let itemsPago = [];
      try { itemsPago = Array.isArray(itemsPagoRaw) ? itemsPagoRaw : JSON.parse(String(itemsPagoRaw || "[]")); } catch(e) {}
      const hojaReparacion = ss.getSheetByName("Presupuestos de Reparacion");
      if (!hojaReparacion || hojaReparacion.getLastRow() < 2) throw new Error("No se encuentra el registro facturado en Presupuestos de Reparacion.");
      const pagoSheetData = hojaReparacion.getDataRange().getValues();
      const idReparacionPago=String(row[iIdDestino]||id).trim();
      const filaPago = pagoSheetData.findIndex((r,ix)=>ix>0 && String(r[0]||"").trim()===idReparacionPago);
      if (filaPago < 1) throw new Error("No se encontró el registro vinculado en Presupuestos de Reparacion. No se actualizó el estado de pago.");
      const pickRow = names => { const ix=col(names); return ix>=0 ? row[ix] : ""; };
      guardarDocumentoBD({hoja:"Presupuestos de Reparacion",datos:{
        id:idReparacionPago, fecha:pickRow(["Fecha","Fecha Doc","Creado"]), cliente:pickRow(["Nombre","Cliente","Gimnasio"]),
        total:Number(pickRow(["Importe","Total"])||0), items:itemsPago,
        estado:"Pendiente", pagado:nuevoPago==="Pagado"?"Pagado":(nuevoPago==="Pago parcial"?"Parcial":"Pendiente"),
        cuit:String(pickRow(["CUIT"])||""), tipoDoc:"Reparacion", remito:""
      }});
    }

    if (nuevoEstado) {
      const estadosPermitidos = ["Pendiente de envío","Enviado","Aprobado","Cancelado","Facturado"];
      if (!estadosPermitidos.includes(nuevoEstado)) throw new Error("Estado comercial no válido.");
      if (estadoActual === "Facturado" && nuevoEstado !== "Facturado") throw new Error("Un presupuesto facturado no puede volver a un estado anterior.");
            if (nuevoEstado === "Aprobado" && estadoActual !== "Enviado" && estadoActual !== "Aprobado" && estadoActual !== "Facturado") {
        throw new Error("Primero marcá el presupuesto como Enviado.");
      }
      if (nuevoEstado === "Facturado" && estadoActual !== "Aprobado" && estadoActual !== "Facturado") {
        throw new Error("Primero necesitás marcar el presupuesto como Aprobado.");
      }

      if (nuevoEstado === "Enviado" && !row[iEnviado]) row[iEnviado] = ahora;
      if (nuevoEstado === "Aprobado" && !row[iAprobado]) row[iAprobado] = ahora;

      if (nuevoEstado === "Facturado") {
        const pick = names => { const ix=col(names); return ix>=0 ? row[ix] : ""; };
        const itemsRaw = pick(["Items JSON"]);
        let items = [];
        try { items = Array.isArray(itemsRaw) ? itemsRaw : JSON.parse(String(itemsRaw || "[]")); } catch(e) {}
        if (!Array.isArray(items) || !items.length) throw new Error("El presupuesto no tiene detalle de ítems. No se transfirió.");
        const fecha = pick(["Fecha","Fecha Doc","Creado"]);
        const cliente = pick(["Nombre","Cliente","Gimnasio"]);
        const total = Number(pick(["Importe","Total"]) || 0);
        const cuit = String(pick(["CUIT"]) || "");
        const facturaVerificada = _sfValidarFacturaEnARCA_(cliente,cuit,total,payload.tipoFactura,payload.numeroFactura);
        const destino = "Presupuestos de Reparacion";
        const hojaDestino=ss.getSheetByName(destino);
        if (!hojaDestino) throw new Error("No se encuentra la pestaña Presupuestos de Reparacion.");
        const destinoData=hojaDestino.getDataRange().getValues();
        const destinoHeaders=destinoData[0].map(_sfNormalizarHeader_);
        const ixDest=(...names)=>destinoHeaders.findIndex(x=>names.some(n=>x===_sfNormalizarHeader_(n)));
        const iFacturaDest=buscarColumna(destinoData[0],"factura");
        const iCuitDest=buscarColumna(destinoData[0],"cuit"), iTotalDest=(buscarColumna(destinoData[0],"total")!==-1?buscarColumna(destinoData[0],"total"):buscarColumna(destinoData[0],"importe")), iIdDest=buscarColumna(destinoData[0],"id");
        let idDestino=id;
        if(iFacturaDest>=0){
          const existentes=destinoData.slice(1).map((r,j)=>({r,j:j+1})).filter(x=>String(x.r[iFacturaDest]||"").toUpperCase().replace(/[^ABC0-9]/g,"")===facturaVerificada.factura.replace(/[^ABC0-9]/g,""));
          if(existentes.length>1) throw new Error("La factura ya aparece más de una vez en Presupuestos de Reparacion. Corregí los duplicados antes de continuar.");
          if(existentes.length===1){
            const ex=existentes[0].r;
            const cuitEx=iCuitDest>=0?String(ex[iCuitDest]||"").replace(/\D/g,""):"";
            const totalEx=iTotalDest>=0?Math.round(Number(ex[iTotalDest])||0):0;
            if((cuitEx && cuitEx!==facturaVerificada.cuit) || (totalEx && Math.abs(totalEx-total)>1)) throw new Error("El número de factura ya existe en Reparaciones, pero el CUIT o importe no coincide. No se modificó ese registro.");
            idDestino=String(ex[iIdDest>=0?iIdDest:0]||id);
          }
        }
        const result = guardarDocumentoBD({hoja:destino,datos:{
          id:idDestino, fecha:fecha, cliente:cliente, atributoExtra:"", total:total, estado:"Pendiente", items:items,
          fechaVisita:"", pagado:"Pendiente", cuit:facturaVerificada.cuit,
          numFactura:facturaVerificada.factura, tipoDoc:"Reparacion", remito:""
        }});
        if (!result) throw new Error("No se pudo vincular con Presupuestos de Reparacion.");
        row[iFacturado] = ahora;
        row[iTipoFactura] = facturaVerificada.factura.split("-")[0];
        row[iNumeroFactura] = facturaVerificada.factura.split("-").slice(1).join("");
        row[iIdDestino] = idDestino;
        row[iUrlDestino] = ss.getUrl() + "#gid=" + hojaDestino.getSheetId();
        row[iPago] = pagoActual || "Pendiente de pago";
      }
      row[iEstado] = nuevoEstado;
    }

    sheet.getRange(rowNum,1,1,headers.length).setValues([row]);
    return {ok:true, id:id, estado:String(row[iEstado]||estadoActual), estadoPago:String(row[iPago]||pagoActual),
      vinculado: String(row[iEstado])==="Facturado", mensaje: nuevoEstado==="Facturado" ? "Presupuesto vinculado a Presupuestos de Reparacion sin duplicar." : "Estado actualizado."};
  } catch(e) {
    throw new Error("No se pudo actualizar el presupuesto: " + e.message);
  } finally {
    try { lock.releaseLock(); } catch(e) {}
  }
}

function obtenerHistorialPresupuestosEmitidos(payload) {
  try {
    const ss = getSpreadsheet();
    const sheet = ss.getSheetByName(PLANILLA_EMITIDOS);
    if (!sheet || sheet.getLastRow() < 2) return [];
    const data = sheet.getDataRange().getValues();
    const headers = data[0].map(_sfNormalizarHeader_);
    const col = aliases => {
      for (const a of aliases) { const ix=headers.findIndex(h=>h===_sfNormalizarHeader_(a)); if(ix>=0) return ix; }
      return -1;
    };
    const iFecha=col(["fecha","creado"]), iCliente=col(["nombre","cliente","gimnasio"]),
      iTotal=col(["importe","total"]), iTipo=col(["tipo"]),
      iEstado=col(["estado","presupuesto"]), iUrl=col(["url pdf"]),
      iCarpeta=col(["carpeta drive"]), iDoc=col(["id documento"]), iPago=col(["estado de pago"]), iDestino=col(["id reparacion"]), iCuit=col(["cuit", "cuil", "cuit cuil"]), iItems=col(["items json","items"]), iTipoFactura=col(["tipo factura"]), iNumeroFactura=col(["numero factura","número factura"]), iEnviado=col(["fecha enviado"]), iAprobado=col(["fecha aprobado"]), iFacturado=col(["fecha facturado"]);
    const out=[];
    data.slice(1).forEach(r=>{
      const id=iDoc>=0?String(r[iDoc]||""):"";
      const url=iUrl>=0?String(r[iUrl]||""):"";
      const cliente=iCliente>=0?String(r[iCliente]||""):"";
      if (!id && !cliente && !url) return;
      const tipo=iTipo>=0?String(r[iTipo]||"Presupuesto"):"Presupuesto";
      if (tipo && !tipo.toLowerCase().includes("presupuesto")) return;
      out.push({
        id, fecha:iFecha>=0?r[iFecha]:"",
        cliente, total:iTotal>=0?r[iTotal]:0,
        tipo:"Presupuesto", estado:iEstado>=0?r[iEstado]:"Pendiente de envío",
        estadoPago:iPago>=0?r[iPago]:"Pendiente de pago", idReparacion:iDestino>=0?String(r[iDestino]||""):"",
        url, carpetaUrl:iCarpeta>=0?r[iCarpeta]:"",
        archivoId:(()=>{const ix=col(["ID Archivo Drive","Archivo Drive"]);return ix>=0?String(r[ix]||""):"";})(),
        cuit:iCuit>=0?String(r[iCuit]||""):"",
        items:(()=>{try{const v=iItems>=0?r[iItems]:[];return Array.isArray(v)?v:JSON.parse(String(v||"[]"));}catch(e){return [];}})(),
        tipoFactura:iTipoFactura>=0?String(r[iTipoFactura]||""):"",
        numeroFactura:iNumeroFactura>=0?String(r[iNumeroFactura]||""):"",
        fechaEnviado:iEnviado>=0?r[iEnviado]:"", fechaAprobado:iAprobado>=0?r[iAprobado]:"", fechaFacturado:iFacturado>=0?r[iFacturado]:"",
        correo:_sfBuscarDatosClientePresupuesto_(cliente, iCuit>=0?r[iCuit]:"").correo
      });
    });
    return out.sort((a,b)=>{
      const da=parseDateSeguro(a.fecha), db=parseDateSeguro(b.fecha);
      return (db?db.getTime():0)-(da?da.getTime():0);
    });
  } catch(e) {
    throw new Error("No se pudo cargar el historial de presupuestos emitidos: " + e.message);
  }
}

function enviarCorreoAbono(payload) {
  const correoDestino = payload.correoCliente || "serviciotecnico@support-fitness.com";
  const gimnasio      = payload.gimnasio      || "Gimnasio Cliente";
  const periodo       = payload.periodo       || payload.mesAnio || "Periodo Actual";
  const factura       = payload.factura       ? "\nFactura N°: "+payload.factura : "";
  const precioNum     = Number(payload.precio||0);
  const precioStr     = precioNum>0 ? "\nImporte: $"+precioNum.toLocaleString() : "";
  const asunto        = "Factura Gimnasio - " + gimnasio;
  const cuerpo        = "Buenas tardes, Señores de administración.\n\nAdjunto la factura por el mantenimiento preventivo del gimnasio correspondiente al periodo "+periodo+"."+factura+precioStr+"\n\nJunto con los datos de cuenta para realizar la transferencia a la brevedad, con el fin de avanzar en las reparaciones.\n\nLas reparaciones quedarán confirmadas una vez se envíe el comprobante de pago correspondiente.\n\nPor favor Confirmar recepción.\n\nCordiales saludos.\nFacundo Durán\nSUPPORT FITNESS — SERVICIO TÉCNICO PARA GIMNASIOS\nCEL. 11 6117-7878 | serviciotecnico@support-fitness.com";
  try {
    MailApp.sendEmail({ to:correoDestino, subject:asunto, body:cuerpo });
    try {
      const ss    = getSpreadsheet();
      let sheet   = ss.getSheetByName("Presupuestos_Emitidos");
      if (!sheet) {
        sheet = ss.insertSheet("Presupuestos_Emitidos");
        sheet.appendRow(["Fecha","Gimnasio","Factura","Periodo","Importe","Correo","Tipo"]);
        sheet.getRange("A1:G1").setBackground("#1a73e8").setFontColor("white").setFontWeight("bold");
        sheet.setFrozenRows(1);
      }
      const zona = Session.getScriptTimeZone();
      sheet.appendRow([Utilities.formatDate(new Date(),zona,"dd/MM/yyyy HH:mm"),
        gimnasio, payload.factura||"", periodo, precioNum, correoDestino, "Abono"]);
    } catch(regErr) { Logger.log("No se pudo registrar en Emitidos: "+regErr.message); }
    return { ok:true, mensaje:"Correo enviado a "+correoDestino };
  } catch(e) { return { ok:false, error:e.toString() }; }
}

function guardarPresupuestoEmitido(payload) {
  try {
    const ss  = getSpreadsheet();
    let sheet = ss.getSheetByName("Presupuestos_Emitidos");
    if (!sheet) {
      sheet = ss.insertSheet("Presupuestos_Emitidos");
      sheet.appendRow(["Fecha","Gimnasio","Factura","Periodo","Importe","Correo","Tipo","Remito"]);
      sheet.getRange("A1:H1").setBackground("#1a73e8").setFontColor("white").setFontWeight("bold");
      sheet.setFrozenRows(1);
    }
    const facturaNew = String(payload.factura || "").trim();
    const remitoNew  = String(payload.remito  || "").trim();
    if (facturaNew || remitoNew) {
      const ed = sheet.getDataRange().getValues();
      for (let i = 1; i < ed.length; i++) {
        const fE = String(ed[i][2] || "").trim();
        const rE = String(ed[i][7] || "").trim();
        const gE = normalizarTexto(String(ed[i][1] || ""));
        const gN = normalizarTexto(String(payload.cliente || ""));
        if (facturaNew && fE === facturaNew) return { ok:true, duplicado:true, mensaje:"Ya existía — factura " + facturaNew };
        if (remitoNew  && rE === remitoNew && gE === gN) return { ok:true, duplicado:true, mensaje:"Ya existía — remito " + remitoNew };
      }
    }
    const zona = Session.getScriptTimeZone();
    sheet.appendRow([Utilities.formatDate(new Date(), zona, "dd/MM/yyyy HH:mm"),
      payload.cliente||"", facturaNew, payload.periodo||payload.fecha||"",
      Number(payload.total||0), payload.correo||"", "Presupuesto", remitoNew]);
    return { ok:true, mensaje:"Registrado en Presupuestos_Emitidos" };
  } catch(e) { return { ok:false, error:e.toString() }; }
}

// ── DIAGNÓSTICO ───────────────────────────────────────────────
function diagnosticarHeaders() {
  const sheet   = getHojaPrincipal();
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  Logger.log("=== HEADERS DE LA HOJA PRINCIPAL ===");
  headers.forEach((h, i) => Logger.log("Col " + (i+1) + " [" + i + "]: '" + h + "'"));
  Logger.log("Total columnas: " + headers.length);
  const idxFoto = headers.findIndex(h =>
    String(h).toLowerCase().includes("foto") || String(h).toLowerCase().includes("link") || String(h).toLowerCase().includes("imagen"));
  Logger.log("Columna foto en índice: " + idxFoto + (idxFoto >= 0 ? " ('" + headers[idxFoto] + "')" : " (NO ENCONTRADA)"));
  const idxCarpeta = headers.findIndex(h => String(h).toLowerCase().includes("carpeta"));
  Logger.log("Columna carpeta en índice: " + idxCarpeta + (idxCarpeta >= 0 ? " ('" + headers[idxCarpeta] + "')" : " (NO ENCONTRADA)"));
}

function diagnosticarDrive() {
  Logger.log("=== TEST DRIVE ===");
  try {
    const carpeta = obtenerOCrearCarpeta(DriveApp, "Fotos Gimnasios");
    Logger.log("✅ Carpeta raíz OK. ID: " + carpeta.getId());
    const testBlob = Utilities.newBlob("test", "text/plain", "test.txt");
    const file     = carpeta.createFile(testBlob);
    Logger.log("✅ Archivo de prueba: " + file.getUrl());
    file.setTrashed(true);
    Logger.log("✅ Drive funciona.");
  } catch(e) {
    Logger.log("❌ ERROR Drive: " + e.message);
  }
}

function diagnosticarUltimasFilas() {
  const sheet   = getHojaPrincipal();
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const lastRow = sheet.getLastRow();
  const desde   = Math.max(2, lastRow - 4);
  const datos   = sheet.getRange(desde, 1, lastRow - desde + 1, headers.length).getValues();
  Logger.log("=== ÚLTIMAS " + datos.length + " FILAS ===");
  datos.forEach((fila, r) => {
    Logger.log("--- Fila " + (desde + r) + " ---");
    fila.forEach((val, c) => { if (val !== "" && val !== null) Logger.log("  [" + headers[c] + "]: " + String(val).substring(0, 100)); });
  });
}

function testSubidaFotoManual() {
  Logger.log("=== TEST SUBIDA FOTO MANUAL ===");
  try {
    const pixelBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const bytes       = Utilities.base64Decode(pixelBase64);
    const blob        = Utilities.newBlob(bytes, "image/png", "test_foto.png");
    const carpetaPrincipal = obtenerOCrearCarpeta(DriveApp, "Fotos Gimnasios");
    const carpetaTest      = obtenerOCrearCarpeta(carpetaPrincipal, "_TEST");
    const file             = carpetaTest.createFile(blob).setName("foto_test_" + Date.now() + ".png");
    Logger.log("✅ URL: " + file.getUrl());
    file.setTrashed(true);
    Logger.log("✅ Drive funciona correctamente.");
  } catch(e) {
    Logger.log("❌ ERROR: " + e.message);
  }
}
/**
 * Actualiza el estado/tipo de un informe guardado en la hoja "Presupuestos_Emitidos".
 * @param {string} idDoc - El identificador único o link del documento/informe.
 * @param {string} nuevoEstado - El nuevo estado seleccionado (Reparacion-Presu., Reparacion, Abonos Men.).
 * @return {object} Resultado de la operación para manejo de errores en el frontend.
 */
function actualizarEstadoInformeEnSheet(idDoc, nuevoEstado) {
  try {
    // Validar entradas básicas para prevenir ejecuciones con datos nulos
    if (!idDoc || !nuevoEstado) {
      return { exito: false, mensaje: "Datos de actualización incompletos (ID o Estado ausente)." };
    }

    const ss = SpreadsheetApp.openById(ID_PLANILLA);
    const sheet = ss.getSheetByName(PLANILLA_EMITIDOS);
    
    if (!sheet) {
      return { exito: false, mensaje: "No se encontró la hoja: " + PLANILLA_EMITIDOS };
    }

    const data = sheet.getDataRange().getValues();
    let filaDestino = -1;

    // --- PUNTO DE CONTROL 1: AJUSTE DE COLUMNA DE BÚSQUEDA ---
    // Cambia el índice [0] si el ID o Link del documento se guarda en otra columna (0 = Columna A, 1 = Columna B, etc.)
    const COLUMNA_BUSQUEDA_IDX = 0; 

    for (let i = 1; i < data.length; i++) {
      if (String(data[i][COLUMNA_BUSQUEDA_IDX]).trim() === String(idDoc).trim()) {
        filaDestino = i + 1; // Conversión a índice de fila de Sheets (base 1)
        break;
      }
    }

    if (filaDestino !== -1) {
      // --- PUNTO DE CONTROL 2: AJUSTE DE COLUMNA DE DESTINO DEL ESTADO ---
      // Define en qué columna exacta de "Presupuestos_Emitidos" se debe almacenar el Estado/Tipo.
      // Nota: En la API de Sheets, las columnas son base 1 (1 = A, 2 = B, 3 = C, 4 = D, etc.)
      const COLUMNA_ESTADO_SHEET = 4; 

      sheet.getRange(filaDestino, COLUMNA_ESTADO_SHEET).setValue(nuevoEstado);
      
      return { 
        exito: true, 
        mensaje: "Estado actualizado a '" + nuevoEstado + "' en la fila " + filaDestino + "." 
      };
    } else {
      return { 
        exito: false, 
        mensaje: "No se encontró ningún registro coincidente con el ID proporcionado en 'Presupuestos_Emitidos'." 
      };
    }

  } catch (e) {
    Logger.log("❌ ERROR en actualizarEstadoInformeEnSheet: " + e.message);
    return { exito: false, error: e.message };
  }
}
function actualizarPreciosMasivos(payload) {
  if (!payload || !payload.aumentos || !Array.isArray(payload.aumentos)) {
    return "ERROR: datos incompletos";
  }
  const sheet = getSpreadsheet().getSheetByName("Base Abonos");
  if (!sheet) return "ERROR";
  
  const data = sheet.getDataRange().getValues();
  let modificados = 0;

  // Procesamos todos los aumentos en un solo barrido
  payload.aumentos.forEach(aum => {
    for (let i = 0; i < data.length; i++) {
      if (String(data[i][0]) === String(aum.orden)) {
        let h = {};
        try { h = JSON.parse(data[i][9] || "{}"); } catch(e) {}
        
        if (!h.precios) h.precios = [];
        
        // Filtramos si ya existía un precio para esa misma fecha y agregamos el nuevo
        h.precios = h.precios.filter(e => e.desde !== aum.desde);
        h.precios.push({ desde: aum.desde, precio: Number(aum.precio) });
        
        // Ordenamos el historial cronológicamente
        h.precios.sort((a,b) => {
          const [am,ay] = a.desde.split('/').map(Number);
          const [bm,by] = b.desde.split('/').map(Number);
          return (ay * 12 + am) - (by * 12 + bm);
        });
        
        // Guardamos en la columna J (índice 9 = 10)
        sheet.getRange(i + 1, 10).setValue(JSON.stringify(h));
        modificados++;
        break; // Pasamos al siguiente aumento
      }
    }
  });

  return "OK: " + modificados + " precios actualizados";
}


function obtenerStock() {
  const sheet = getSpreadsheet().getSheetByName("stock");
  if (!sheet) return { error: "No existe la hoja 'stock'" };
  
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return []; // Solo tiene encabezados o está vacía

  let productos = [];
  for (let i = 1; i < data.length; i++) {
    if (Number(data[i][3]) > 0) { // Solo enviamos si hay stock mayor a 0
      productos.push({
        id: String(data[i][0] || i),
        nombre: String(data[i][1]),
        precioUSD: Number(data[i][2] || 0),
        stock: Number(data[i][3] || 0),
        imagen: String(data[i][4] || "https://via.placeholder.com/150")
      });
    }
  }
  return productos;
}
function comprarCarrito(payload) {
  // Bloqueo de seguridad: evita que dos usuarios editen el stock exactamente al mismo tiempo
  const lock = LockService.getScriptLock();
  
  // Intenta bloquear el script por 10 segundos. Si está ocupado, devuelve error.
  if (!lock.tryLock(10000)) {
    return { success: false, error: "El servidor está procesando otra compra. Intentá de nuevo en unos segundos." };
  }
  
  try {
    const sheet = getSpreadsheet().getSheetByName("stock");
    const data = sheet.getDataRange().getValues();
    const carritoCrudo = (payload && Array.isArray(payload.carrito)) ? payload.carrito : [];
    if (!carritoCrudo.length) return { success: false, error: "El carrito está vacío." };
    if (carritoCrudo.length > 100) return { success: false, error: "El carrito tiene demasiados productos." };
    // Se agrupa por producto y se valida la cantidad: debe ser un entero positivo.
    // (Antes, una cantidad negativa enviada a mano habría AUMENTADO el stock.)
    const agrupado = {};
    for (let q = 0; q < carritoCrudo.length; q++) {
      const it = carritoCrudo[q] || {};
      const cant = Number(it.cantidad);
      if (!isFinite(cant) || cant < 1 || cant > 1000 || Math.floor(cant) !== cant) {
        return { success: false, error: "Cantidad inválida en el carrito." };
      }
      const clave = String(it.id);
      if (agrupado[clave]) agrupado[clave].cantidad += cant;
      else agrupado[clave] = { id: it.id, nombre: String(it.nombre || ''), cantidad: cant };
    }
    const carrito = Object.keys(agrupado).map(k => agrupado[k]);
    
    // 1. Verificación: Revisamos que TODO el carrito tenga stock antes de descontar nada
    let errores = [];
    let actualizaciones = []; 
    
    for (let i = 0; i < carrito.length; i++) {
      let item = carrito[i];
      let encontrado = false;
      
      for (let f = 1; f < data.length; f++) {
        if (String(data[f][0]) === String(item.id)) {
          encontrado = true;
          let stockActual = Number(data[f][3]);
          
          if (stockActual < item.cantidad) {
            errores.push(`Stock insuficiente para: ${item.nombre} (Quedan ${stockActual}).`);
          } else {
            // Guardamos la fila (f + 1 porque Sheets empieza en 1) y el nuevo stock
            actualizaciones.push({ fila: f + 1, nuevoStock: stockActual - item.cantidad });
          }
          break;
        }
      }
      if (!encontrado) errores.push(`El producto ${item.nombre} ya no está disponible.`);
    }
    
    // Si hay errores de stock, cancelamos la compra y avisamos qué falló
    if (errores.length > 0) {
      return { success: false, error: errores.join(" ") };
    }
    
    // 2. Ejecución: Si llegamos acá, TODO tiene stock. Procedemos a descontar en el Excel.
    for (let k = 0; k < actualizaciones.length; k++) {
      sheet.getRange(actualizaciones[k].fila, 4).setValue(actualizaciones[k].nuevoStock);
    }
    
    return { success: true };
    
  } catch(e) {
    return { success: false, error: "Error en el servidor: " + e.message };
  } finally {
    // Siempre liberamos el bloqueo al terminar
    lock.releaseLock();
  }
}
function verificarPassTapicero(payload) {
  // La contraseña se obtiene exclusivamente de Propiedades del script.
  const passCorrecta = PropertiesService.getScriptProperties().getProperty("PASS_TAPICERO");
  if (!passCorrecta) return { success: false, error: "Falta configurar PASS_TAPICERO." };
  if (bloqueadoPorIntentos_('tapicero')) {
    return { success: false, bloqueado: true, error: "Demasiados intentos. Esperá unos minutos y volvé a probar." };
  }
  const ingresada = String((payload && payload.pass) || '').trim();
  if (ingresada && igualesSeguro_(ingresada, passCorrecta)) {
    limpiarFallos_('tapicero');
    return { success: true };
  }
  registrarFallo_('tapicero');
  return { success: false };
}
function obtenerUltimasCargasTecnico(payload) {
  try {
    const tecnico = String(payload.tecnico || "").trim().toLowerCase();
    if (!tecnico) return [];

    const sheet = getHojaPrincipal();
    const datos = sheet.getDataRange().getValues();
    if (datos.length < 2) return [];
    
    const headers = datos[0];
    const idxFecha   = buscarColumna(headers, "marca temporal");
    const idxGym     = buscarColumna(headers, "gimnasio");
    const idxMotivo  = buscarColumna(headers, "motivo");
    const idxTecnico = buscarColumna(headers, "técnico");
    const idxFoto    = buscarColumna(headers, "foto");
    const idxCarpeta = buscarColumna(headers, "carpeta");

    const resultados = [];
    const zona = Session.getScriptTimeZone();

    // Extraer todos los links ocultos en la columna Foto de una sola vez (como en Informes)
    let richTextsFoto = null;
    if (idxFoto !== -1) {
      richTextsFoto = sheet.getRange(1, idxFoto + 1, datos.length, 1).getRichTextValues();
    }

    // Buscamos de abajo hacia arriba para traer los últimos 10
    for (let i = datos.length - 1; i >= 1; i--) {
      if (resultados.length >= 10) break;

      const tecRow = String(datos[i][idxTecnico] || "").trim().toLowerCase();
      
      if (tecRow === tecnico) {
        const fechaObj = parseDateSeguro(datos[i][idxFecha]);
        
        // --- EXTRAER FOTO (Igual que en Informes) ---
        let fotoUrl = '';
        if (richTextsFoto && richTextsFoto[i]) {
          try {
            const rt = richTextsFoto[i][0];
            if (rt) {
              const runs = rt.getRuns();
              for (const run of runs) {
                const url = run.getLinkUrl();
                if (url && url.startsWith('http')) { fotoUrl = url; break; }
              }
              if (!fotoUrl) {
                const u = rt.getLinkUrl();
                if (u && u.startsWith('http')) fotoUrl = u;
              }
            }
          } catch(e) {}
        }
        
        // Respaldo por si se pegó como texto plano
        if (!fotoUrl) {
            const txt = String(datos[i][idxFoto] || "");
            if (txt.includes('http')) {
                fotoUrl = txt.split(',')[0].trim(); 
            }
        }
        // --------------------------------------------

        resultados.push({
          fecha: fechaObj ? Utilities.formatDate(fechaObj, zona, "dd/MM/yyyy HH:mm") : "",
          gym: String(datos[i][idxGym] || "").trim(),
          motivo: String(datos[i][idxMotivo] || "").trim(),
          foto: fotoUrl, 
          linkCarpeta: idxCarpeta !== -1 ? String(datos[i][idxCarpeta] || "").trim() : ""
        });
      }
    }
    return resultados;
  } catch(e) {
    Logger.log("Error obtenerUltimasCargasTecnico: " + e.message);
    return [];
  }
}

// ── Carpeta raíz (el ID se guarda para no buscarla por nombre cada vez) ──
function _obtenerCarpetaFacturas() {
  const props   = PropertiesService.getScriptProperties();
  const idGuard = props.getProperty("FACTURAS_FOLDER_ID");
  if (idGuard) {
    try { return DriveApp.getFolderById(idGuard); } catch (e) { /* se busca por nombre */ }
  }
  const it = DriveApp.getFoldersByName(FACTURAS_CARPETA_NOMBRE);
  if (!it.hasNext()) return null;
  const carpeta = it.next();
  props.setProperty("FACTURAS_FOLDER_ID", carpeta.getId());
  return carpeta;
}
 
// ── Índice [id, nombre] de todos los archivos (incluye subcarpetas) ──
// Drive solo busca por prefijo de palabra en el nombre, así que "4237" no
// encontraría "00004237". Por eso se lista y se filtra acá, con caché de 10 min.
function _indiceFacturasDrive(carpeta, forzar) {
  const cache = CacheService.getScriptCache();
  if (!forzar) {
    const n = Number(cache.get("fact_idx_n") || 0);
    if (n > 0) {
      const keys = [];
      for (let i = 0; i < n; i++) keys.push("fact_idx_" + i);
      const partes = cache.getAll(keys);
      if (keys.every(k => partes[k])) {
        try { return JSON.parse(keys.map(k => partes[k]).join("")); } catch (e) { /* se reconstruye */ }
      }
    }
  }
 
  const indice = [];
  const pendientes = [carpeta];
  while (pendientes.length) {
    const c = pendientes.pop();
    const files = c.getFiles();
    while (files.hasNext()) { const f = files.next(); indice.push([f.getId(), f.getName()]); }
    const subs = c.getFolders();
    while (subs.hasNext()) pendientes.push(subs.next());
  }
 
  try {
    const json = JSON.stringify(indice);
    const TAM  = 40000;
    const n    = Math.ceil(json.length / TAM);
    const obj  = { fact_idx_n: String(n) };
    for (let i = 0; i < n; i++) obj["fact_idx_" + i] = json.substr(i * TAM, TAM);
    cache.putAll(obj, 600);
  } catch (e) { Logger.log("WARN caché índice facturas: " + e.message); }
 
  return indice;
}
 
// ── Nombres de ARCA: CUITEMISOR_TTT_PPPPP_NNNNNNNN ──
// TTT = código de comprobante, PPPPP = punto de venta, NNNNNNNN = número.
// Ej.: 20262856136_006_00003_00004254  → Factura B nº 4254
const ARCA_TIPOS = {
  "001": { letra: "A", nc: false }, "006": { letra: "B", nc: false }, "011": { letra: "C", nc: false },
  "003": { letra: "A", nc: true  }, "008": { letra: "B", nc: true  }, "013": { letra: "C", nc: true  }
};
 
// ── Puntaje de coincidencia entre un archivo y la factura buscada ──
// 0 = no coincide.
//  · Nombre con formato ARCA: el número debe terminar en los últimos 4 dígitos y el
//    código de comprobante debe coincidir con la letra y con si es Nota de Crédito.
//  · Otros nombres: algún grupo de dígitos termina en los últimos 4 (se ignoran
//    CUIT de 11 dígitos y fechas yyyymmdd); puntaje bajo, por si hay archivos manuales.
function _puntuarArchivoFactura(nombre, ultimos4, letra, esNC) {
  const m = String(nombre).match(/(\d{11})_(\d{3})_(\d{4,5})_(\d{8})/);
  if (m) {
    const tipo = ARCA_TIPOS[m[2]];
    if (!tipo || !m[4].endsWith(ultimos4)) return 0;
    if (tipo.nc !== esNC) return 0;
    if (letra && tipo.letra !== letra) return 0;
    return 10;
  }
 
  const grupos = String(nombre).match(/\d+/g) || [];
  let coincide = false;
  for (const g of grupos) {
    if (g.length > 8) continue;
    if (g.length === 8 && /^(19|20)\d{6}$/.test(g)) continue;
    if (g.endsWith(ultimos4)) { coincide = true; break; }
  }
  if (!coincide) return 0;
 
  let puntos = 1;
  if (letra && new RegExp("(^|[^A-Za-z])" + letra + "([^A-Za-z]|$)", "i").test(nombre)) puntos += 2;
  const nombreEsNC = /cr[eé]dito|(^|[^A-Za-z])NC([^A-Za-z]|$)/i.test(nombre);
  if (nombreEsNC === esNC) puntos += 1;
  return puntos;
}
 
const FACT_CACHE_TTL   = 21600;    // 6 h = máximo que permite CacheService
const FACT_CHUNK       = 90000;    // cada valor de caché admite hasta ~100 KB
const FACT_CACHE_MAX_B64 = 1000000; // no cachear PDFs cuyo base64 supere ~1 MB

function _cachePutTrozos(cache, prefijo, texto, ttl) {
  const n = Math.ceil(texto.length / FACT_CHUNK);
  const obj = {};
  obj[prefijo + "_n"] = String(n);
  for (let i = 0; i < n; i++) obj[prefijo + "_" + i] = texto.substr(i * FACT_CHUNK, FACT_CHUNK);
  cache.putAll(obj, ttl);
}

function _cacheGetTrozos(cache, prefijo) {
  const n = Number(cache.get(prefijo + "_n") || 0);
  if (!n) return null;
  const keys = [];
  for (let i = 0; i < n; i++) keys.push(prefijo + "_" + i);
  const partes = cache.getAll(keys);
  if (!keys.every(k => partes[k])) return null;
  return keys.map(k => partes[k]).join("");
}

function obtenerFacturaPDFDrive(payload) {
  try {
    const numFactura = String((payload && payload.numFactura) || "").trim();
    const digitos    = numFactura.replace(/\D/g, "");
    if (digitos.length < 4) return { ok: false, error: "Número de factura inválido." };

    const ultimos4 = digitos.slice(-4);
    const mLetra   = numFactura.match(/(?:^|[^A-Za-z])([ABC])\s*-\s*\d/i);
    const letra    = mLetra ? mLetra[1].toUpperCase() : "";
    const esNC     = /^\s*NC\b/i.test(numFactura);
    const cache    = CacheService.getScriptCache();

    // ── 1) ¿Qué archivo(s) corresponden a esta factura? (con caché) ──
    const claveLista = "fpdf_lista_" + (esNC ? "NC" : "F") + letra + ultimos4;
    let empatados = null;
    const guardada = cache.get(claveLista);
    if (guardada) { try { empatados = JSON.parse(guardada); } catch (e) { empatados = null; } }

    if (!empatados) {
      const carpeta = _obtenerCarpetaFacturas();
      if (!carpeta) return { ok: false, error: "No se encontró la carpeta '" + FACTURAS_CARPETA_NOMBRE + "' en Drive." };

      const buscar = (indice) => indice
        .map(([id, name]) => ({ id, name, puntos: _puntuarArchivoFactura(name, ultimos4, letra, esNC) }))
        .filter(a => a.puntos > 0)
        .sort((a, b) => b.puntos - a.puntos);

      let candidatos = buscar(_indiceFacturasDrive(carpeta, false));
      if (!candidatos.length) candidatos = buscar(_indiceFacturasDrive(carpeta, true)); // por si se subió hace poco
      if (!candidatos.length) {
        return { ok: false, error: "No hay ningún archivo en '" + FACTURAS_CARPETA_NOMBRE + "' para la factura " + numFactura + "." };
      }
      const mejor = candidatos[0].puntos;
      empatados = candidatos.filter(a => a.puntos === mejor).slice(0, 5).map(a => ({ id: a.id, name: a.name }));
      try { cache.put(claveLista, JSON.stringify(empatados), FACT_CACHE_TTL); } catch (e) {}
    }

    let elegido = empatados[0];
    const fileIdPedido = String((payload && payload.fileId) || "").trim();
    if (fileIdPedido) {
      const pedido = empatados.find(a => a.id === fileIdPedido);   // solo archivos ya validados de la carpeta
      if (!pedido) return { ok: false, error: "Ese archivo no pertenece a '" + FACTURAS_CARPETA_NOMBRE + "'." };
      elegido = pedido;
    }

    // ── 2) ¿Ya tenemos ese PDF codificado en caché? ──
    const pMeta = "fpdf_m_" + elegido.id;
    const pB64  = "fpdf_b_" + elegido.id;
    const metaTxt = cache.get(pMeta);
    if (metaTxt) {
      const b64 = _cacheGetTrozos(cache, pB64);
      if (b64) {
        try {
          const meta = JSON.parse(metaTxt);
          return { ok: true, archivos: empatados,
                   seleccionado: { id: elegido.id, name: meta.name, mime: meta.mime, base64: b64, driveUrl: meta.driveUrl } };
        } catch (e) { /* si algo falla, seguimos por Drive */ }
      }
    }

    // ── 3) Leer de Drive ──
    const file = DriveApp.getFileById(elegido.id);
    if (file.getSize() > FACTURAS_MAX_BYTES) {
      return { ok: false, error: "El archivo es muy pesado para la vista previa. Abrilo desde Drive: " + file.getUrl() };
    }
    const blob   = file.getBlob();
    const base64 = Utilities.base64Encode(blob.getBytes());
    const sel = { id: elegido.id, name: file.getName(), mime: blob.getContentType(), base64: base64, driveUrl: file.getUrl() };

    if (base64.length <= FACT_CACHE_MAX_B64) {
      try {
        cache.put(pMeta, JSON.stringify({ name: sel.name, mime: sel.mime, driveUrl: sel.driveUrl }), FACT_CACHE_TTL);
        _cachePutTrozos(cache, pB64, base64, FACT_CACHE_TTL);
      } catch (e) { Logger.log("WARN caché PDF: " + e.message); }
    }

    return { ok: true, archivos: empatados, seleccionado: sel };
  } catch (e) {
    Logger.log("ERROR obtenerFacturaPDFDrive: " + e.message);
    return { ok: false, error: "Error buscando la factura: " + e.message };
  }
}











// ── FASE 6: DIAGNÓSTICO DE COMPATIBILIDAD DE ZONAS (SOLO LECTURA) ──
// No modifica celdas, formatos, pestañas ni datos. Valida el contrato
// que debe respetar el editor de zonas antes de habilitar operaciones CRUD.
function diagnosticarCompatibilidadZonas() {
  const ss = getSpreadsheet();
  const hojasZonas = obtenerHojasZonas_(ss);
  const mesesEsperados = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  const resultado = { ok: true, soloLectura: true, estructura: {
    titulo: "decorativo; el año operativo se obtiene del nombre de la pestaña", encabezados: "fila 2; A=Nº, B=Clientes Abonados, C:N=meses",
    datosDesdeFila: 3, columnas: { numero: "A", gimnasio: "B", meses: "C:N" }
  }, anios: [], zonas: [], errores: [], advertencias: [] };
  const vistos = {};
  hojasZonas.forEach(item => {
    const nombre = item.zona;
    const sh = item.sheet;
    if (!sh) {
      resultado.ok = false; resultado.errores.push(nombre + ": falta la pestaña.");
      resultado.zonas.push({ nombre, existe: false }); return;
    }
    const titulo = String(sh.getRange(1,1).getDisplayValue() || "").trim();
    const mAnio = titulo.match(/20\d{2}/);
    const anio = mAnio ? Number(mAnio[0]) : null;
    if (!anio) { resultado.ok = false; resultado.errores.push(nombre + ": A1 no contiene un año 20xx."); }
    else resultado.anios.push(anio);
    const headers = sh.getRange(2,1,1,14).getDisplayValues()[0];
    const headGym = String(headers[1] || "").trim().toLowerCase();
    if (!headGym || !headGym.includes("cliente")) resultado.advertencias.push(nombre + ": B2 debería identificar Clientes Abonados.");
    const filas = Math.max(0, sh.getLastRow()-2);
    let gimnasios=0, filasIgnoradas=0, celdasB=0, celdasT=0, celdasMensuales=0, celdasNegras=0, celdasDias=0, celdasInvalidas=0;
    if (filas) {
      const rg=sh.getRange(3,1,filas,14), vals=rg.getDisplayValues(), bgs=rg.getBackgrounds();
      for (let r=0;r<filas;r++) {
        const numero=String(vals[r][0]||"").trim(), gym=String(vals[r][1]||"").trim();
        if (!numero && !gym) continue;
        if (!/^\d+$/.test(numero) || !gym) { filasIgnoradas++; resultado.advertencias.push(nombre+" fila "+(r+3)+": se espera número en A y nombre de gimnasio en B."); continue; }
        gimnasios++;
        const key=normalizarTexto(gym);
        if (vistos[key]) resultado.advertencias.push("Gimnasio repetido: \""+gym+"\" aparece en "+vistos[key]+" y "+nombre+".");
        else vistos[key]=nombre;
        for(let c=2;c<14;c++) {
          const v=String(vals[r][c]||"").trim().toUpperCase();
          const bg=String(bgs[r][c]||"").toLowerCase();
          const negro=(bg==="#000000" || bg==="#0d0d0d" || bg==="#1c1c1c" || bg==="#1a1a1a" || bg==="#222222" || bg==="#111111" || bg==="#333333" || bg==="#434343" || (/^#[0-9a-f]{6}$/.test(bg) && parseInt(bg.slice(1,3),16)<80 && parseInt(bg.slice(3,5),16)<80 && parseInt(bg.slice(5,7),16)<80));
          if (negro) { celdasNegras++; continue; }
          if (!v) { celdasMensuales++; continue; }
          if (v==="B") { celdasB++; continue; }
          if (v==="T") { celdasT++; continue; }
          const ds=v.split(",").map(x=>x.trim());
          if (ds.length && ds.every(x=>/^([1-9]|[12]\d|3[01])$/.test(x))) celdasDias++;
          else { celdasInvalidas++; resultado.advertencias.push(nombre+"!"+String.fromCharCode(67+c)+ (r+3)+": valor no reconocido ("+v+")."); }
        }
      }
    }
    resultado.zonas.push({ nombre, existe:true, titulo, anio, filasConGimnasio:gimnasios, filasIncompletas:filasIgnoradas,
      celdas:{ B:celdasB, T:celdasT, mensuales:celdasMensuales, negras:celdasNegras, dias:celdasDias, invalidas:celdasInvalidas } });
  });
  const unicos=[...new Set(resultado.anios)];
  if (unicos.length>1) { resultado.ok=false; resultado.errores.push("Las cinco zonas no tienen el mismo año operativo: "+unicos.join(", ")+"."); }
  if (!ss.getSheetByName("Historial Anual")) resultado.advertencias.push("No existe Historial Anual; la función de registro puede crearla al recibir la primera visita.");
  if (!ss.getSheetByName("Respuestas de formulario 4")) { resultado.ok=false; resultado.errores.push('Falta la pestaña maestra "Respuestas de formulario 4".'); }
  resultado.anioOperativo = unicos.length===1 ? unicos[0] : null;
  resultado.totalGimnasios = resultado.zonas.reduce((n,z)=>n+(z.filasConGimnasio||0),0);
  return resultado;
}

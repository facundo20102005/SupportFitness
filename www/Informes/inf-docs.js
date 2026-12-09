console.info('[inf-docs] build 2026-12-04 · Fase 6.17 modal correo e informe con seguimiento / fechas');
// ── inf-docs.js — Documentos, ítems, PDF y correo ─────────────

// ── Refresco instantáneo: estilos (sin animación al redibujar, aviso flotante, resaltado) ──
(function () {
    if (document.getElementById('inf-docs-refresco-css')) return;
    const st = document.createElement('style');
    st.id = 'inf-docs-refresco-css';
    st.textContent = `
    #contenedor-informes-creados.sin-anim .doc-card-v3 { animation: none !important; }
    #status-informe {
        position: fixed !important; left: 50%; bottom: 18px; transform: translateX(-50%);
        z-index: 100001; width: auto; max-width: min(92vw, 520px); margin: 0 !important;
        box-shadow: 0 8px 28px rgba(0,0,0,.35); text-align: center; animation: none !important;
    }
    .doc-card-v3.doc-flash { animation: docFlash 1.6s ease-out 1 !important; }
    @keyframes docFlash {
        0%   { box-shadow: 0 0 0 0 rgba(26,115,232,.75); }
        60%  { box-shadow: 0 0 0 10px rgba(26,115,232,0); }
        100% { box-shadow: 0 0 0 0 rgba(26,115,232,0); }
    }`;
    document.head.appendChild(st);
})();

// Redibuja la lista SIN animación y SIN mover el scroll (para cambios de estado, edición, etc.)
function refrescarListaQuieto() {
    const cont = document.getElementById('contenedor-informes-creados');
    if (!cont) return;
    cont.classList.add('sin-anim');
    renderizarTarjetas();
    // se quita la clase recién después del próximo cuadro, así la animación no se repite
    requestAnimationFrame(() => requestAnimationFrame(() => cont.classList.remove('sin-anim')));
}

// Nombres cambiados a mano en esta sesión (por CUIT): ganan sobre el "nombre automático por CUIT"
window._nombreManualPorCuit = window._nombreManualPorCuit || {};

// Aplica un nombre a TODAS las facturas locales con ese CUIT (se ve al instante) y a la lista de No abonados.
// cuitAnterior (opcional): si además cambió el CUIT, las facturas se buscan por el viejo y quedan con el nuevo.
function _aplicarNombrePorCuitLocal(cuit, nombre, cuitAnterior) {
    const dig    = String(cuit || '').replace(/\D/g, '');
    const digOld = String(cuitAnterior || '').replace(/\D/g, '');
    if (!nombre || (dig.length < 8 && digOld.length < 8)) return 0;
    if (dig.length >= 8) window._nombreManualPorCuit[dig] = nombre;
    if (digOld && digOld !== dig) delete window._nombreManualPorCuit[digOld];

    let n = 0;
    const listas = [documentosGuardados, (window._docsPorHoja || {})[HOJA_PRESUPUESTOS]];
    const vistos = new Set();
    listas.forEach(l => (l || []).forEach(d => {
        if (vistos.has(d)) return; vistos.add(d);
        const dd = String(d.cuit || '').replace(/\D/g, '');
        if (dd !== dig && dd !== digOld) return;
        let toco = false;
        if (d.cliente !== nombre) { d.cliente = nombre; toco = true; }
        if (dig.length >= 8 && dd !== dig) { d.cuit = String(cuit); toco = true; }
        if (toco) n++;
    }));
    try {
        const dic = JSON.parse(localStorage.getItem('cuitGlobalDic')) || {};
        Object.keys(dic).forEach(k => {
            const kd = String(k).replace(/\D/g, '');
            if (kd === digOld && digOld !== dig) delete dic[k];
            else if (kd === dig) dic[k] = nombre;
        });
        if (dig.length >= 8) dic[dig] = nombre;
        localStorage.setItem('cuitGlobalDic', JSON.stringify(dic));
    } catch (e) {}

    // lista de No abonados (si ya está cargada en memoria)
    (window.listaNoAbonados || []).forEach(r => {
        const rd = String(r.cuit || '').replace(/\D/g, '');
        if (rd && (rd === dig || rd === digOld)) r.gym = nombre;
    });
    try { if (typeof window._iclRefrescar === 'function') window._iclRefrescar(); } catch (e) {}
    return n;
}

// Lo usa la pestaña "No abonados" al guardar: deja el nombre nuevo en todas las facturas y repinta sin mover la lista
window.aplicarNombreClienteEnTodo = function (cuit, nombre, cuitAnterior) {
    const n = _aplicarNombrePorCuitLocal(cuit, nombre, cuitAnterior);
    const cont = document.getElementById('contenedor-informes-creados');
    if (cont && cont.children.length && documentosGuardados.length) refrescarListaQuieto();
    return n;
};

// Alta / modificación de un documento en la memoria local (para verlo sin recargar)
function _guardarDocumentoLocal(datos, hoja) {
    window._docsPorHoja = window._docsPorHoja || {};
    const listas = [];
    if (!window._hojaDocsCargada || window._hojaDocsCargada === hoja) listas.push(documentosGuardados);
    const otra = window._docsPorHoja[hoja];
    if (otra && !listas.includes(otra)) listas.push(otra);
    if (!listas.length) listas.push(documentosGuardados);

    listas.forEach(lista => {
        const clon = Object.assign({}, datos, { items: Array.isArray(datos.items) ? datos.items.slice() : datos.items });
        const idx = lista.findIndex(d => String(d.id) === String(datos.id));
        if (idx >= 0) Object.assign(lista[idx], clon);
        else lista.unshift(clon);
    });
    if (!window._docsPorHoja[hoja]) window._docsPorHoja[hoja] = documentosGuardados;
    _invalidarCuitSet();
}

// Vuelve a la posición de la lista donde estabas antes de tocar "Editar"
function _restaurarPosicionLista() {
    const v = window._volverA;
    if (!v) return;
    window._volverA = null;
    requestAnimationFrame(() => {
        window.scrollTo(0, v.scrollY || 0);
        const card = v.id != null ? document.querySelector(`#contenedor-informes-creados .doc-card-v3[data-id="${v.id}"]`) : null;
        if (!card) return;
        const r = card.getBoundingClientRect();
        if (r.top < 70 || r.bottom > window.innerHeight - 10) card.scrollIntoView({ block: 'center' });
        card.classList.remove('doc-flash'); void card.offsetWidth; card.classList.add('doc-flash');
        setTimeout(() => card.classList.remove('doc-flash'), 1800);
    });
}

async function _comprimirImagenPresupuesto(src) {
    if (!src || !String(src).startsWith('data:image/')) return '';
    try {
        const img = new Image();
        img.src = src;
        await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; });
        const max = 1500, scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/jpeg', 0.76);
    } catch (e) { console.warn('No se pudo preparar una foto del presupuesto', e); return ''; }
}

async function guardarDocumento() {
    const cliente = document.getElementById('input-gym').value.trim();
    const frecObj = modoApp === 'ofertas' ? document.getElementById('informe-frecuencia').value : "";
    const totalFinal = parseFloat(document.getElementById('input-total-manual').value) || 0;
    
    // Capturamos el CUIT
    let cuitVal = document.getElementById('input-cuit') ? document.getElementById('input-cuit').value.trim() : "";
    if (!cuitVal && modoApp === 'presupuestos' && typeof _autocompletarDatosClientePresupuesto === 'function') {
        const datosCliente = _autocompletarDatosClientePresupuesto(cliente);
        if (datosCliente?.cuit) { cuitVal = String(datosCliente.cuit).trim(); const ci=document.getElementById('input-cuit'); if(ci) ci.value=cuitVal; }
    }
    
    if (!cliente) { mostrarMensaje('⚠️ Identificá el gimnasio.', 'error'); return; }

    const itemsDOM = document.querySelectorAll('.maquina-item');
    if (itemsDOM.length === 0) { mostrarMensaje('⚠️ Agregá al menos un ítem.', 'error'); return; }

    let maquinas = [];
    const fotosPDF = [];
    for (const item of itemsDOM) {
        const tipo = item.querySelector('.maq-tipo').value.trim() || "Sin Especificar";
        let isCable = tipo.toLowerCase().includes('cable');
        let metros = isCable ? (parseFloat(item.querySelector('.maq-metros').value) || 0) : null;
        let terminales = isCable ? (parseInt(item.querySelector('.maq-terminales').value) || 0) : null;
        
        const desc = item.querySelector('.maq-desc').value.trim();
        maquinas.push({
            tipo: tipo, desc: desc,
            cant: parseInt(item.querySelector('.maq-cant').value) || 1,
            precio: parseFloat(item.querySelector('.maq-precio').value) || 0,
            iva: item.querySelector('.maq-iva-modo')?.value || 'con',
            metros: metros, terminales: terminales
        });
        // Las fotos se previsualizan antes de guardar. Se comprimen para no exceder límites de Apps Script.
        const imgs = Array.from(item.querySelectorAll('.foto-preview-thumb img'));
        for (const img of imgs) {
            const dataUrl = await _comprimirImagenPresupuesto(img.src);
            if (dataUrl) fotosPDF.push({ dataUrl, detalle: desc || tipo, nombre: `Item ${maquinas.length}` });
        }
    }

    let estadoActual = "Pendiente";
    if (idEditando) {
        const prev = documentosGuardados.find(i => i.id === idEditando);
        if (prev && prev.estado) estadoActual = prev.estado;
    }

    let fechaText = "";
    if (modoApp === 'presupuestos') {
        fechaText = document.getElementById('input-fecha-presup').value.trim();
    } else {
        const hoy = new Date();
        fechaText = `${String(hoy.getDate()).padStart(2, '0')}/${String(hoy.getMonth()+1).padStart(2, '0')}/${hoy.getFullYear()}`;
    }

    const payloadDoc = {
        hoja: modoApp === 'ofertas' ? HOJA_OFERTAS : HOJA_PRESUPUESTOS,
        datos: {
            id: idEditando || Date.now(), 
            fecha: fechaText,
            cliente: cliente,
            atributoExtra: frecObj,
            total: totalFinal,
            estado: estadoActual,
            items: maquinas,
            fechaVisita: fechaSeleccionadaOriginal, 
            pagado: idEditando ? (documentosGuardados.find(i => i.id === idEditando)?.pagado || "Pendiente") : "Pendiente",
            cuit: cuitVal,
            numFactura: idEditando ? (documentosGuardados.find(i => i.id === idEditando)?.numFactura || "") : "",
            // Presupuestos NUEVOS creados a mano son Reparacion; al editar se respeta el tipo que ya tenía
            tipoDoc: idEditando ? (documentosGuardados.find(i => i.id === idEditando)?.tipoDoc || "") : (modoApp === "presupuestos" ? "Presupuesto" : "Reparacion"),
            remito: idEditando ? (documentosGuardados.find(i => i.id === idEditando)?.remito || "") : ""
        }
    };

    const btn = document.getElementById('btn-guardar');
    btn.disabled = true;
    mostrarMensaje('Sincronizando con la nube... ☁️', 'cargando');

    // Datos de antes (para saber si cambió el nombre y poder propagarlo por CUIT)
    const _prevDoc = idEditando ? documentosGuardados.find(i => i.id === idEditando) : null;
    const _nombreAntes = _prevDoc ? String(_prevDoc.cliente || '') : (window._editarPptoEmitido ? String(window._pptoNombreAntes || '') : '');

    let avisoPDF = '';
    try {
        // Los presupuestos nuevos pertenecen a la etapa de EMISIÓN.
        // No se insertan en "Presupuestos de Reparacion": esa hoja se reserva para la etapa posterior a la aprobación.
        const _editadoId = idEditando;
        if (modoApp === 'presupuestos' && (!_editadoId || window._editarPptoEmitido)) {
            mostrarMensaje('⏳ Generando presupuesto y archivando el PDF...', 'cargando');
            const pdfResult = await llamarAPI({ accion: 'actualizarPlantillaYExportarPDF', payload: {
                id: String(payloadDoc.datos.id), cliente: payloadDoc.datos.cliente, cuit: payloadDoc.datos.cuit,
                fecha: payloadDoc.datos.fecha, total: payloadDoc.datos.total, tipoDoc: 'Presupuesto',
                items: payloadDoc.datos.items, fotos: fotosPDF,
                remito: remitoSeleccionadoPresupuesto || "",
                fechaVisitaKey: fechaSeleccionadaKey || ""
            }});
            if (!pdfResult || !pdfResult.ok || !pdfResult.driveUrl) {
                throw new Error(pdfResult?.error || 'No se pudo generar y archivar el PDF.');
            }
            window._ultimoPresupuestoPDF = pdfResult;
            _guardarDocumentoLocal(payloadDoc.datos, payloadDoc.hoja);
            // En presupuestos, al finalizar se abrirá directamente el historial.
            // Se evita mostrar el aviso verde intermedio para no duplicar notificaciones.
            // La visita queda fuera de la lista de presupuestables sólo después
            // de que el PDF se haya creado correctamente.
            if (typeof cargarDatosBase === 'function') {
                await cargarDatosBase();
                if (typeof mostrarBurbujasFecha === 'function') mostrarBurbujasFecha(cliente);
            }
        } else {
            // Ofertas y ediciones de documentos ya existentes mantienen su flujo original.
            await llamarAPI({ accion: "guardarDocumentoBD", payload: payloadDoc });
            _guardarDocumentoLocal(payloadDoc.datos, payloadDoc.hoja);
        }
        const _cuitDig = String(cuitVal || '').replace(/\D/g, '');
        if (_editadoId && _cuitDig.length >= 8 && cliente !== _nombreAntes) {
            _aplicarNombrePorCuitLocal(cuitVal, cliente);
            if (modoApp === 'presupuestos') {
                // en segundo plano: que las demás facturas de ese CUIT también queden con el nombre nuevo en el Sheet
                llamarAPI({ accion: 'renombrarClientePorCuit', payload: { cuit: cuitVal, nombre: cliente } })
                    .catch(() => mostrarMensaje('⚠️ Se cambió el nombre acá, pero no se pudo actualizar en las otras facturas de ese CUIT.', 'error'));
            }
        }
        idEditando = null;
        window._editarPptoEmitido = false;
        window._pptoNombreAntes = '';
        document.getElementById('_ppto-revision-banner')?.remove();
        
        document.getElementById('input-gym').value = '';
        if (document.getElementById('input-cuit')) document.getElementById('input-cuit').value = '';
        
        document.getElementById('lista-maquinas-dom').innerHTML = '';
        
        const contBurbujas = document.getElementById('contenedor-burbujas-fecha');
        if(contBurbujas) contBurbujas.innerHTML = '';
        const detBurbujas = document.getElementById('detalle-motivo-burbuja');
        if(detBurbujas) detBurbujas.style.display = 'none';
        
        agregarItem();
        // Los presupuestos nuevos se confirman visualmente desde el historial;
        // no mostramos el toast verde inferior ni el panel de acciones rápidas.
        if (modoApp !== 'presupuestos' || avisoPDF) {
            mostrarMensaje(avisoPDF || '✅ Guardado exitosamente.', avisoPDF ? 'error' : 'exito');
        }

        // Usar el id que ya tenemos en el payload (el backend devuelve string, no objeto con id)
        const nuevoId = payloadDoc.datos.id;
        const accesoPDF = document.getElementById('acceso-rapido-pdf');
        const btnPDF    = document.getElementById('btn-rapido-pdf');
        const btnMail   = document.getElementById('btn-rapido-mail');
        if (accesoPDF && modoApp === 'presupuestos') {
            accesoPDF.style.display = 'none';
        } else if (accesoPDF && nuevoId) {
            accesoPDF.style.display = 'block';
            if (btnPDF)  btnPDF.onclick  = (e) => abrirVistaPresupuesto(nuevoId, e.currentTarget);
            if (btnMail) btnMail.onclick = () => prepararMail(nuevoId);
        }
        if (modoApp === 'presupuestos') {
            // Abre el historial directamente; switchTab carga la lista actualizada.
            setTimeout(() => {
                switchTab('historial-presupuestos');
                document.getElementById('historial-presupuestos-emitidos')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 180);
        } else {
            setTimeout(() => switchTab('creados'), 450);
        }
    } catch (e) {
        const msg = e?.message || String(e) || 'Error desconocido';
        // [debug removed] console.error('guardarDocumento error:', e...)
        mostrarMensaje('❌ Error de conexión: ' + msg + '\n(Verificá tu internet y que el script de Google esté activo)', 'error');
    } finally { btn.disabled = false; }
}
// Para que la lista se cierre si tocas en cualquier otra parte de la pantalla
document.addEventListener('click', (e) => {
    if (!e.target.closest('#container-gym')) {
        const box = document.getElementById('sugerencias-gym');
        if(box) box.style.display = 'none';
    }
});
// 🔥 ACTUALIZACIÓN: Hace que la carga de "Ver Guardados" sea INSTANTÁNEA
async function obtenerYRenderizarCreados(forzarRecarga = false) {
    const contenedor = document.getElementById('contenedor-informes-creados');
    if (!contenedor) return;

    const hojaReq = modoApp === 'ofertas' ? HOJA_OFERTAS : HOJA_PRESUPUESTOS;

    // Los documentos en memoria deben ser de la hoja del modo actual; si no, se descartan.
    // (Evita mostrar datos de "Ofertas" dentro de "Presupuestos" o al revés.)
    if (!forzarRecarga && window._hojaDocsCargada !== hojaReq) {
        const pre = window._docsPorHoja && window._docsPorHoja[hojaReq];
        if (pre && pre.length) { documentosGuardados = pre; window._hojaDocsCargada = hojaReq; }
        else documentosGuardados = [];
    }

    // Si no tenemos documentos o forzamos recarga, pedimos al servidor
    if (forzarRecarga || !documentosGuardados || documentosGuardados.length === 0) {
        contenedor.innerHTML = `
            <div style="padding:12px 0;">
                ${[1,2,3].map(() => `
                <div style="background:var(--inf-card,rgba(255,255,255,0.03)); border-radius:14px; padding:16px; margin-bottom:10px; border:1px solid var(--inf-border,rgba(255,255,255,0.06));">
                    <div class="inf-skeleton inf-skeleton-line inf-skeleton-line--medium" style="margin-bottom:10px;"></div>
                    <div class="inf-skeleton inf-skeleton-line inf-skeleton-line--short"></div>
                </div>`).join('')}
            </div>`;

        try {
            const docsNuevos = await llamarAPI({ accion: "obtenerDocumentosBD", payload: { hoja: hojaReq } });
            // Si mientras tanto cambió el modo, esta respuesta ya no corresponde a lo que se está viendo
            const hojaAhora = modoApp === 'ofertas' ? HOJA_OFERTAS : HOJA_PRESUPUESTOS;
            window._docsPorHoja = window._docsPorHoja || {};
            window._docsPorHoja[hojaReq] = docsNuevos;
            if (hojaAhora !== hojaReq) return;
            documentosGuardados = docsNuevos;
            window._hojaDocsCargada = hojaReq;
            _invalidarCuitSet();
        } catch(e) {
            const esRedeploy = e.message && (e.message.includes('Failed to fetch') || e.message.includes('NetworkError'));
            const mensajeError = esRedeploy
                ? 'Sin conexión con el servidor de Google. Verificá tu internet.'
                : (e.message || 'Error desconocido');

            contenedor.innerHTML = `
                <div style="padding:24px 20px; text-align:center; background:var(--inf-rojo-lt,#fce8e6);
                     border-radius:14px; border:1px solid rgba(217,48,37,0.3); margin-top:8px;">
                    <div style="font-size:28px; margin-bottom:10px;">🔌</div>
                    <div style="font-weight:900; font-size:15px; color:#d93025; margin-bottom:6px;">Error de conexión</div>
                    <div style="font-size:13px; color:#5f6368; margin-bottom:16px; font-family:monospace; background:rgba(0,0,0,0.05);
                         padding:8px 12px; border-radius:8px; text-align:left; word-break:break-all;">
                        ${mensajeError}
                    </div>
                    <div style="font-size:13px; color:#475467; margin-bottom:16px; text-align:left; line-height:1.7;">
                        <b>Causas comunes:</b><br>
                        1️⃣ El Apps Script no está desplegado como <b>"Acceso: Cualquier persona"</b><br>
                        2️⃣ Agregaste funciones nuevas al Backend y no lo <b>volviste a desplegar</b><br>
                        3️⃣ La URL del script en <code>API_URL</code> es incorrecta
                    </div>
                    <button onclick="obtenerYRenderizarCreados(true)"
                            style="background:#1a73e8; color:white; border:none; padding:12px 24px;
                                   border-radius:10px; font-weight:900; font-size:14px; cursor:pointer;">
                        🔄 Reintentar
                    </button>
                </div>`;
            return; // Cortar ejecución si falla
        }
    }
    
    // Si ya teníamos los datos precargados, los dibuja instantáneamente
    if (window._volverA) refrescarListaQuieto(); else renderizarTarjetas();
    _restaurarPosicionLista();
}

// 🔥 FUNCIÓN TRADUCTORA DE FECHAS GOOGLE 🔥
function limpiarFecha(fechaRaw) {
    if (!fechaRaw) return "Sin Fecha";
    let f = String(fechaRaw);
    if (f.includes('T') && f.includes('Z')) {
        const d = new Date(f);
        return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
    } else if (f.includes('-')) {
        const partes = f.split('-');
        if (partes.length === 3) return `${partes[2]}/${partes[1]}/${partes[0]}`;
    }
    return f;
}

// 🔥 VARIABLES GLOBALES PARA LOS FILTROS (Pegar donde estaba renderizarTarjetas) 🔥
let filtroPagoActual = 'Todos';   // ← inicia mostrando TODO (antes: 'Pendiente')
let filtroMesActual = 'Todos';

function setFiltroPago(valor) {
    // Normalizar: el nuevo HTML pasa 'pendiente','pagado','todos' en minúsculas
    const map = { pendiente: 'Pendiente', pagado: 'Pagado', todos: 'Todos' };
    filtroPagoActual = map[valor.toLowerCase()] || valor;
    renderizarTarjetas();
}
function setFiltroMes(valor) { filtroMesActual = valor; renderizarTarjetas(); }

// ── Debounce para el buscador (evita renderizar en cada tecla) ───
let _searchTimer = null;
function _debounceSearch(val) {
    clearTimeout(_searchTimer);
    _searchTimer = setTimeout(() => {
        window._paginaDocsActual = 0;  // reset a página 1 en nueva búsqueda
        renderizarTarjetas();
    }, 280);  // 280ms — suficiente para no percibir el delay
}
 
let filtroTipoActual = 'todos'; // 'todos' | 'abono' | 'reparacion' | 'sin_desc'
 
function setFiltroTipo(valor) {
    filtroTipoActual = valor;
    window._paginaDocsActual = 0;
    renderizarTarjetas();
}
//////////////////////////////////////
let _cuitSetAbonos = null;
function _getCuitSetAbonos() {
    // No cachear si la lista todavía no cargó — así el próximo render lo intenta de nuevo
    if (_cuitSetAbonos && _cuitSetAbonos.size > 0) return _cuitSetAbonos;
    _cuitSetAbonos = new Set();
    if (typeof listaAbonosBase !== 'undefined' && listaAbonosBase.length > 0) {
        listaAbonosBase.forEach(a => {
            const c = String(a.cuit || '').replace(/\D/g, '');
            if (c.length >= 8) _cuitSetAbonos.add(c);
        });
    }
    // Si quedó vacío, no guardar caché para que se reintente
    if (_cuitSetAbonos.size === 0) _cuitSetAbonos = null;
    return _cuitSetAbonos || new Set();
}
// Invalidar el set cuando se recarguen los abonos
function _invalidarCuitSet() { _cuitSetAbonos = null; }
 ////////////////////////////////////
 
/**
 * Clasifica un documento en:
 *   'abono'          → mantenimiento preventivo mensual
 *   'reparacion'     → reparación con descripción manual
 *   'presup_enviado' → presupuesto enviado al cliente (en proceso de aprobación)
 *   'sin_desc'       → importado de ARCA sin identificar
 *
 * PRIORIDAD (de mayor a menor):
 * 1. Si el CUIT está en Base Abonos → SIEMPRE es abono (más confiable que tipoDoc)
 * 2. Si la descripción dice "mantenimiento preventivo" → abono
 * 3. tipoDoc del backend → para distinguir presup_enviado vs reparacion
 * 4. Heurística por estado y descripción
 */
/**
 * Clasifica un documento con UNA SOLA REGLA DETERMINISTA:
 *
 *   Si el CUIT del documento existe en Base Abonos  → 'abono'
 *   Si no existe                                    → 'reparacion' o 'presup_enviado'
 *
 * No hay heurísticas por nombre ni por descripción.
 * La única fuente de verdad es Base Abonos (listaAbonosBase).
 *
 * Excepción: si el estado es "Enviado" y NO es abono → 'presup_enviado'
 */
/**
 * Clasifica un documento con prioridad en la selección manual de tipoDoc.
 * Si no posee una selección explícita, recurre a las reglas deterministas de la Base de Abonos.
 */
function clasificarDocumento(doc) {
    // ── PRIORIDAD MÁXIMA: Selector manual ──
    if (doc.tipoDoc) {
        const tipo = doc.tipoDoc.toLowerCase();
        if (tipo.includes('abono')) return 'abono';
        if (tipo.includes('reparaci')) return 'reparacion';
    }

    const estado = (doc.estado || '').toLowerCase().trim();

    // ── REGLA SECUNDARIA: CUIT ──
    if (doc.cuit) {
        const cuitDoc = String(doc.cuit).replace(/\D/g, '');
        if (cuitDoc.length >= 8) {
            const setAbonos = _getCuitSetAbonos();
            if (setAbonos.size > 0 && setAbonos.has(cuitDoc)) {
                return 'abono';
            }
        }
    }

    // ── POR DEFECTO ──
    return 'reparacion';
}
 
 
/**
 * Badge HTML del tipo de documento.
 * NUEVO: el badge 'abono' distingue entre identificado por descripción
 * o solo por CUIT (muestra "📅 Abono (por CUIT)" en el segundo caso).
 */
function badgeTipoDoc(tipo, doc) {
    // Detectar si el abono fue identificado por CUIT...
    let esPorCuit = false;
    if (tipo === 'abono' && doc) {
        const descs = (doc.items || []).map(i => String(i.desc || '').toLowerCase());
        const tieneDescExplicita = descs.some(d => d.includes('mantenimiento preventivo'));
        esPorCuit = !tieneDescExplicita;
    }
 
    const conf = {
        abono: {
            label: esPorCuit ? '📅 Abono (CUIT)' : '📅 Abono',
            bg:    '#1e3a5f',
            color: '#60a5fa',
            border:'rgba(96,165,250,0.3)',
            title: esPorCuit
                ? 'Identificado como Abono por coincidencia de CUIT con Base Abonos'
                : 'Mantenimiento Preventivo identificado en la descripción'
        },
        reparacion: {
            label: '🔧 Reparación',
            bg:    '#1a3520',
            color: '#4ade80',
            border:'rgba(74,222,128,0.3)',
            title: 'Presupuesto de reparación con detalle manual'
        },
        // FIX 2: nuevo tipo para presupuestos enviados al cliente
        presup_enviado: {
            label: '📤 Presup. Enviado',
            bg:    '#2d1f4e',
            color: '#c084fc',
            border:'rgba(192,132,252,0.35)',
            title: 'Presupuesto enviado al cliente — en proceso de aprobación'
        },
        sin_desc: {
            label: '⚠️ Sin CUIT',
            bg:    '#3d2500',
            color: '#fb923c',
            border:'rgba(251,146,60,0.4)',
            title: 'Reparación sin CUIT verificable — no se puede confirmar si es abono o reparación'
        },
    };
    const c = conf[tipo] || conf['sin_desc'];
    const docId = doc ? doc.id : 'temp'; // Aseguramos que tenga un ID

    // 🔥 AGREGAMOS id="badge-tipo-${docId}" AL SPAN 🔥
    return `<span id="badge-tipo-${docId}" title="${c.title}"
        style="background:${c.bg}; color:${c.color}; border:1px solid ${c.border};
               padding:2px 8px; border-radius:6px; font-size:10px; font-weight:800;
               letter-spacing:0.3px; white-space:nowrap; flex-shrink:0; cursor:help;">
        ${c.label}
    </span>`;
}

// ════════════════════════════════════════════════════════════════
//  Estado operativo simplificado: Facturado / Anulado
//  ("Cancelada (NC)" lo escribe el backend al detectar una Nota de Crédito)
// ════════════════════════════════════════════════════════════════
function _estadoOperativo(doc) {
    const e = String(doc.estado || '').toLowerCase();
    if (/anulad|cancelad/.test(e)) return 'anulado';
    if (e.startsWith('facturado')) return 'facturado';
    return 'sinfacturar'; // estados viejos (Pendiente / Enviado)
}

// ════════════════════════════════════════════════════════════════
// VISOR PDF MULTIPLATAFORMA (Chrome + Android WebView)
// No depende del visor PDF nativo del navegador: dibuja cada página
// en canvas mediante PDF.js. Esto evita las hojas blancas en WebView.
// ════════════════════════════════════════════════════════════════
function _sfCargarPDFJS() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (window._sfPdfJsPromise) return window._sfPdfJsPromise;
    window._sfPdfJsPromise = new Promise((resolve, reject) => {
        const sources = [
            ['https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'],
            ['https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js', 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js']
        ];
        const cargar = index => {
            if (index >= sources.length) { reject(new Error('No se pudo cargar el visor PDF. Comprobá tu conexión a Internet.')); return; }
            const script = document.createElement('script');
            script.src = sources[index][0];
            script.async = true;
            script.onload = () => {
                if (!window.pdfjsLib) { script.remove(); cargar(index + 1); return; }
                window.pdfjsLib.GlobalWorkerOptions.workerSrc = sources[index][1];
                resolve(window.pdfjsLib);
            };
            script.onerror = () => { script.remove(); cargar(index + 1); };
            document.head.appendChild(script);
        };
        cargar(0);
    });
    return window._sfPdfJsPromise;
}

async function _sfRenderizarPDF(contenedor, fuente) {
    if (!contenedor) throw new Error('No se encontró el área de visualización del PDF.');
    contenedor.innerHTML = '<div style="padding:24px;text-align:center;color:#cbd5e1;">Preparando documento…</div>';
    const pdfjs = await _sfCargarPDFJS();
    let bytes;
    if (typeof fuente === 'string') {
        const response = await fetch(fuente);
        if (!response.ok) throw new Error('No se pudo leer el archivo PDF (' + response.status + ').');
        bytes = new Uint8Array(await response.arrayBuffer());
    } else {
        bytes = fuente instanceof Uint8Array ? fuente : new Uint8Array(fuente);
    }
    if (!bytes || bytes.length < 8 || String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') {
        throw new Error('El archivo recibido no tiene un formato PDF válido.');
    }
    const loadingTask = pdfjs.getDocument({ data: bytes, isEvalSupported: false });
    const pdf = await loadingTask.promise;
    contenedor.innerHTML = '';
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        const page = await pdf.getPage(pageNum);
        const base = page.getViewport({ scale: 1 });
        const available = Math.max(280, contenedor.clientWidth - 28);
        const scale = Math.min(2, Math.max(0.65, available / base.width));
        const viewport = page.getViewport({ scale });
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const wrap = document.createElement('div');
        wrap.style.cssText = 'width:100%;display:flex;justify-content:center;padding:12px 8px;box-sizing:border-box;';
        const canvas = document.createElement('canvas');
        canvas.style.cssText = 'display:block;width:min(100%,' + Math.ceil(viewport.width) + 'px);height:auto;background:#fff;box-shadow:0 2px 12px rgba(0,0,0,.28);';
        canvas.width = Math.ceil(viewport.width * ratio);
        canvas.height = Math.ceil(viewport.height * ratio);
        wrap.appendChild(canvas);
        contenedor.appendChild(wrap);
        const ctx = canvas.getContext('2d', { alpha: false });
        await page.render({ canvasContext: ctx, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null }).promise;
    }
    return pdf.numPages;
}

// ════════════════════════════════════════════════════════════════
//  📄 VER PDF — busca la factura en la carpeta Drive "Facturas Support"
//  por número de factura y la muestra como vista previa.
// ════════════════════════════════════════════════════════════════
// ── Caché de PDFs (en memoria): la 2ª vez que se abre una factura es instantáneo ──
const _pdfCache    = new Map();   // clave -> { res, url }   (url = blob: ya decodificado)
const _pdfPromesas = new Map();   // clave -> Promise en vuelo (evita pedir dos veces lo mismo)
const _PDF_CACHE_MAX = 16;

// "ANULADA B-4240" -> "B-4240"  (el backend marca así las facturas anuladas por nota de crédito)
function _numFacturaLimpio(n) { return String(n || '').trim().replace(/^ANULADA\s+/i, ''); }
function _esAnulado(doc) { return _estadoOperativo(doc) === 'anulado'; }

function _base64ABlobUrl(b64, mime) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return URL.createObjectURL(new Blob([arr], { type: mime || 'application/pdf' }));
}

// Carga (con caché) el PDF de un comprobante por su número: "B-4240" o "NC B-0203"
function _cargarPDFPorNumero(num, cuit, fileId) {
    const clave = String(num).trim() + '|' + (fileId || '');
    if (_pdfCache.has(clave))    return Promise.resolve(_pdfCache.get(clave));
    if (_pdfPromesas.has(clave)) return _pdfPromesas.get(clave);

    const p = llamarAPI({
        accion: 'obtenerFacturaPDFDrive',
        payload: { numFactura: String(num).trim(), cuit: cuit || '', fileId: fileId || '' }
    }, 60000).then(res => {
        if (!res || !res.ok) throw new Error((res && res.error) || 'No se pudo obtener el comprobante.');
        const entry = { res, url: _base64ABlobUrl(res.seleccionado.base64, res.seleccionado.mime) };
        res.seleccionado.base64 = null;                       // liberar memoria: ya tenemos el blob
        _pdfCache.set(clave, entry);
        if (_pdfCache.size > _PDF_CACHE_MAX) {                // descartar el más viejo
            for (const [k, v] of _pdfCache) {
                if (k === clave) continue;
                URL.revokeObjectURL(v.url); _pdfCache.delete(k); break;
            }
        }
        return entry;
    }).finally(() => _pdfPromesas.delete(clave));

    _pdfPromesas.set(clave, p);
    return p;
}

function _cargarPDFFactura(doc, fileId) {
    return _cargarPDFPorNumero(_numFacturaLimpio(doc.numFactura), doc.cuit, fileId);
}
// Devuelve null si el documento no tiene nota de crédito asociada
function _cargarPDFNotaCredito(doc) {
    const nc = String(doc.numNC || '').trim();
    return nc ? _cargarPDFPorNumero(nc, doc.cuit, '') : null;
}

// Se llama al expandir la tarjeta / pasar el mouse por "Ver PDF": empieza a bajar los PDFs antes del clic
function precargarPDFFactura(id) {
    try {
        const doc = documentosGuardados.find(d => String(d.id) === String(id));
        if (!doc || !/\d{4}/.test(String(doc.numFactura || ''))) return;
        _cargarPDFFactura(doc).catch(() => {});                // silencioso: el error real se muestra al hacer clic
        const pn = _cargarPDFNotaCredito(doc);
        if (pn) pn.catch(() => {});
    } catch (e) {}
}

// ════════════════════════════════════════════════════════════════
//  📄 VER PDF — factura (y su nota de crédito si fue anulada) desde Drive "Facturas Support"
// ════════════════════════════════════════════════════════════════
async function verPDFFactura(id, btnEl, fileId) {
    const doc = documentosGuardados.find(d => String(d.id) === String(id));
    if (!doc) { mostrarMensaje('❌ Documento no encontrado.', 'error'); return; }

    if (!/\d{4}/.test(_numFacturaLimpio(doc.numFactura))) {
        mostrarMensaje('⚠️ Este documento no tiene número de factura cargado.', 'error');
        return;
    }

    const textoOriginal = btnEl ? btnEl.innerHTML : '';
    let reloj = null;
    if (btnEl) {
        btnEl.disabled = true;
        const t0 = Date.now();
        const pintar = () => { btnEl.innerHTML = `<span class="spinner-mini"></span> Buscando… ${Math.floor((Date.now() - t0) / 1000)}s`; };
        pintar();
        reloj = setInterval(pintar, 1000);
    }

    try {
        // Factura y nota de crédito se piden EN PARALELO (y desde caché si ya estaban)
        const pF = _cargarPDFFactura(doc, fileId);
        const pN = _cargarPDFNotaCredito(doc);
        const envolver = p => p.then(v => ({ ok: true, v }), e => ({ ok: false, e }));
        const [rF, rN] = await Promise.all([envolver(pF), pN ? envolver(pN) : Promise.resolve(null)]);

        if (!rF.ok && !(rN && rN.ok)) throw rF.e;             // no hay nada para mostrar
        _mostrarVisorFactura(doc, rF.ok ? rF.v : null, rN && rN.ok ? rN.v : null,
            { errFactura: rF.ok ? '' : rF.e.message, errNC: (rN && !rN.ok) ? rN.e.message : '' });
    } catch (e) {
        mostrarMensaje('❌ ' + e.message, 'error');
    } finally {
        if (reloj) clearInterval(reloj);
        if (btnEl) { btnEl.disabled = false; btnEl.innerHTML = textoOriginal; }
    }
}

// "Factura B N°4251 Libertador 8008.pdf" / "Nota de Crédito B N°0203 Libertador 8008.pdf"
function _nombreDescargaComprobante(doc, esNC) {
    const raw   = esNC ? String(doc.numNC || '') : _numFacturaLimpio(doc.numFactura);
    const m     = raw.match(/([ABC])\s*-\s*(\d+)/i);
    const letra = m ? m[1].toUpperCase() : '';
    const nro   = m ? m[2] : raw.replace(/\D/g, '');
    const tipo  = esNC ? 'Nota de Crédito' : 'Factura';
    const cliente = String(doc.cliente || '').replace(/[<>:"\/\\|?*\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    return [tipo + (letra ? ' ' + letra : '') + (nro ? ' N°' + nro : ''), cliente].filter(Boolean).join(' ') + '.pdf';
}

// Descarga el comprobante que se está viendo, con nombre prolijo (el botón ⬇ del visor de Chrome usa un código raro)
function _visorDescargar() {
    const it  = (window._visorItems || [])[window._visorIdx || 0];
    const doc = window._visorDoc;
    if (!it || !doc) return;
    const a = document.createElement('a');
    a.href = it.entry.url;
    a.download = _nombreDescargaComprobante(doc, !!it.esNC);
    document.body.appendChild(a);
    a.click();
    a.remove();
}

function _visorSeleccionar(i) {
    const items = window._visorItems || [];
    const it = items[i];
    if (!it) return;
    window._visorIdx = i;
    const sel = it.entry.res.seleccionado;
    const $ = id => document.getElementById(id);
    if ($('_visor-nombre'))  $('_visor-nombre').textContent = sel.name || 'Comprobante PDF';
    if ($('_visor-drive'))   $('_visor-drive').href = sel.driveUrl || '#';
    window._visorUrlActual = it.entry.url;
    document.querySelectorAll('#_visor-factura .visor-tab').forEach((b, k) => b.classList.toggle('activo', k === i));
    const pages = $('_visor-pdf-pages');
    if (pages) _sfRenderizarPDF(pages, it.entry.url).catch(err => {
        pages.innerHTML = `<div style="padding:24px;text-align:center;color:#fecaca;">No se pudo mostrar el PDF: ${String(err.message || err)}<br><br><button onclick="window.open(window._visorUrlActual, '_blank')" style="padding:9px 14px;border:0;border-radius:8px;background:#2563eb;color:white;font-weight:800;">Abrir / Descargar comprobante</button></div>`;
    });
}

function _mostrarVisorFactura(doc, entryF, entryN, avisos) {
    document.getElementById('_visor-factura')?.remove();
    avisos = avisos || {};

    const items = [];
    if (entryF) items.push({ tab: '📄 Factura ' + _numFacturaLimpio(doc.numFactura), entry: entryF, esNC: false });
    if (entryN) items.push({ tab: '🔄 Nota de Crédito ' + String(doc.numNC || '').replace(/^NC\s*/i, ''), entry: entryN, esNC: true });
    window._visorItems = items;
    window._visorDoc = doc;

    const selF = entryF ? entryF.res.seleccionado : null;
    const otros = (entryF && (entryF.res.archivos || []).length > 1)
        ? `<div style="display:flex; gap:6px; flex-wrap:wrap; padding:8px 14px; background:#111827;">
              <span style="font-size:12px; color:#fbbf24; font-weight:700; align-self:center;">Hay ${entryF.res.archivos.length} archivos parecidos:</span>
              ${entryF.res.archivos.map(a => `
                  <button onclick="verPDFFactura(${doc.id}, null, '${a.id}')"
                          style="padding:5px 10px; border-radius:8px; font-size:11px; font-weight:700; cursor:pointer;
                                 border:1.5px solid #60a5fa; color:${a.id===selF.id?'white':'#60a5fa'};
                                 background:${a.id===selF.id?'#1a73e8':'transparent'};">${a.name}</button>`).join('')}
           </div>` : '';

    const tabs = items.length > 1
        ? `<div class="visor-tabs">${items.map((it, i) =>
              `<button class="visor-tab ${i === 0 ? 'activo' : ''}" onclick="_visorSeleccionar(${i})">${it.tab}</button>`).join('')}</div>` : '';

    const aviso = (avisos.errNC || avisos.errFactura)
        ? `<div style="padding:7px 14px; background:#3d2500; color:#fdba74; font-size:12px; font-weight:700;">
              ⚠️ ${avisos.errFactura ? 'Factura: ' + avisos.errFactura : 'Nota de crédito: ' + avisos.errNC}</div>` : '';

    const ov = document.createElement('div');
    ov.id = '_visor-factura';
    ov.style.cssText = 'position:fixed; inset:0; z-index:99999; background:rgba(0,0,0,0.75); display:flex; align-items:center; justify-content:center; padding:12px;';
    ov.innerHTML = `
        <div style="background:#0f172a; border-radius:14px; width:100%; max-width:900px; height:94vh; display:flex; flex-direction:column; overflow:hidden; border:1px solid rgba(255,255,255,0.1);">
            <div style="display:flex; align-items:center; gap:8px; padding:10px 14px; background:#1e293b;">
                <div style="flex:1; min-width:0;">
                    <div id="_visor-nombre" style="font-weight:800; font-size:14px; color:#e2e8f0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;"></div>
                    <div style="font-size:11px; color:#94a3b8;">${doc.cliente} · ${doc.numFactura}</div>
                </div>
                <button onclick="window.open(window._visorUrlActual,'_blank')" style="padding:8px 12px; border-radius:8px; border:1px solid rgba(255,255,255,0.15); background:transparent; color:#e2e8f0; font-weight:700; font-size:12px; cursor:pointer;">↗ Abrir</button>
                <button onclick="_visorDescargar()" title="Descargar con nombre prolijo" style="padding:8px 12px; border-radius:8px; border:1px solid rgba(96,165,250,0.5); background:rgba(26,115,232,0.18); color:#93c5fd; font-weight:800; font-size:12px; cursor:pointer;">⬇ Descargar</button>
                <a id="_visor-drive" href="#" target="_blank" rel="noopener" style="padding:8px 12px; border-radius:8px; border:1px solid rgba(255,255,255,0.15); color:#e2e8f0; font-weight:700; font-size:12px; text-decoration:none;">Drive</a>
                <button onclick="document.getElementById('_visor-factura').remove()" style="padding:8px 12px; border-radius:8px; border:none; background:#d93025; color:white; font-weight:900; font-size:12px; cursor:pointer;">✕ Cerrar</button>
            </div>
            ${tabs}
            ${aviso}
            ${otros}
            <div id="_visor-pdf-pages" style="flex:1;min-height:0;width:100%;overflow:auto;background:#525659;overscroll-behavior:contain;"></div>
        </div>`;
    ov.addEventListener('click', e => { if (e.target === ov) ov.remove(); });
    document.body.appendChild(ov);
    _visorSeleccionar(0);
}

function renderizarTarjetas() {
    const contenedor = document.getElementById('contenedor-informes-creados');
    // Si ya había tarjetas dibujadas, se conserva el scroll (no volver a la primera fila al redibujar)
    const _yAntes = contenedor && contenedor.children.length ? window.scrollY : null;
    _renderizarTarjetasBase();
    if (_yAntes !== null && Math.abs(window.scrollY - _yAntes) > 2) window.scrollTo(0, _yAntes);
}

function _renderizarTarjetasBase() {
    const contenedor = document.getElementById('contenedor-informes-creados');
    
    // 1. 🔥 MAGIA: RECUERDA QUÉ TARJETAS ESTABAN ABIERTAS ANTES DE BORRAR 🔥
    const tarjetasAbiertas = Array.from(contenedor.querySelectorAll('.doc-expand-v3.abierto'))
        .map(el => el.closest('.doc-card-v3').getAttribute('data-id'));

    contenedor.innerHTML = '';

    // 2. Auto-nombre por CUIT y parseo de fechas
    let cuitDic = JSON.parse(localStorage.getItem('cuitGlobalDic')) || {};
    documentosGuardados.forEach(d => {
        let clienteStr = String(d.cliente || "Sin Nombre");
        const _nm = window._nombreManualPorCuit[String(d.cuit || '').replace(/\D/g, '')];
        if (_nm) clienteStr = _nm;                                   // nombre cambiado a mano: gana
        if (d.cuit && !clienteStr.includes("⚠️ IMPORTADO")) cuitDic[d.cuit] = clienteStr;
        d.fechaLimpia = limpiarFecha(d.fecha);
        const partes  = d.fechaLimpia.split('/');
        d.mesAnio     = partes.length === 3 ? `${partes[1]}/${partes[2]}` : "Sin Fecha";
        d._tipo = clasificarDocumento(d);
    });
    localStorage.setItem('cuitGlobalDic', JSON.stringify(cuitDic));
    documentosGuardados.forEach(d => {
        if (d.cuit && cuitDic[d.cuit]) d.cliente = cuitDic[d.cuit];
        d.cliente = String(d.cliente || "Sin Nombre");
    });

    // 3. Buscador
    const textoBuscado = (document.getElementById('buscador-global')?.value || "").toLowerCase().trim();
    let filtrados = documentosGuardados.filter(d => {
        // Los presupuestos emitidos viven en Presupuestos_Emitidos y NO son reparaciones
        // hasta que la factura se verifica en ARCA y el backend los transfiere como Reparacion.
        if (/presupuesto/i.test(String(d.tipoDoc || ''))) return false;
        let itemsStr  = d.items && Array.isArray(d.items) ? d.items.map(i => i.tipo + " " + i.desc).join(" ") : "";
        let numFactFix = String(d.numFactura || "");
        let tipoFacturaOculto = "";
        if (numFactFix.startsWith("NC ")) tipoFacturaOculto = `nota de credito ${numFactFix.replace("NC ", "")}`;
        else if (numFactFix.includes("-")) tipoFacturaOculto = `factura ${numFactFix}`;
        let busqueda = `${d.cliente} ${d.cuit} ${d.fechaLimpia} ${d.total} ${numFactFix} ${tipoFacturaOculto} ${itemsStr}`.toLowerCase();
        return textoBuscado.split(" ").every(p => busqueda.includes(p));
    });

    // 4. Meses y filtros
    let mesesSet = new Set();
    filtrados.forEach(d => mesesSet.add(d.mesAnio));
    let mesesArr = Array.from(mesesSet).sort((a, b) => {
        if (a === "Sin Fecha") return 1; if (b === "Sin Fecha") return -1;
        let [ma, ya] = a.split('/'); let [mb, yb] = b.split('/');
        return new Date(yb, mb-1) - new Date(ya, ma-1);
    });

    if (filtroMesActual !== 'Todos' && !mesesSet.has(filtroMesActual)) filtroMesActual = 'Todos';

    // 5. Aplicar filtros (pago + mes + TIPO)
    let finales = filtrados.filter(d => {
        const pagadoNorm = String(d.pagado || '').trim();
        // Una factura anulada (nota de crédito) no es ni "pendiente" ni "pagada": solo se ve en "Todos"
        const matchPago = _esAnulado(d)
            ? (filtroPagoActual === 'Todos')
            : (filtroPagoActual === 'Todos'
               || pagadoNorm === filtroPagoActual
               || pagadoNorm.toLowerCase() === filtroPagoActual.toLowerCase());
        const matchMes  = (filtroMesActual  === 'Todos' || d.mesAnio === filtroMesActual);
        const matchTipo = filtroTipoActual === 'todos' ? true
            : filtroTipoActual === 'sin_cuit' ? (d._tipo === 'reparacion' && !String(d.cuit || '').replace(/\D/g,'').length)
            : d._tipo === filtroTipoActual;
        return matchPago && matchMes && matchTipo;
    });

    // Ordenar de más nuevo a más viejo
    finales.sort((a, b) => {
        if (a.fechaLimpia === "Sin Fecha") return 1;
        if (b.fechaLimpia === "Sin Fecha") return -1;
        let [da, ma, ya] = a.fechaLimpia.split('/');
        let [db, mb, yb] = b.fechaLimpia.split('/');
        let tiempoA = new Date(ya, ma-1, da).getTime();
        let tiempoB = new Date(yb, mb-1, db).getTime();
        if (tiempoA !== tiempoB) return tiempoB - tiempoA;
        const factA = String(a.numFactura || '').trim();
        const factB = String(b.numFactura || '').trim();
        return factB.localeCompare(factA);
    });

    // 6. Chips de mes
    const mesesScrollEl = document.getElementById('meses-scroll');
    if (mesesScrollEl) {
        let chipsHTML = `<button class="mes-chip ${filtroMesActual==='Todos'?'activo':''}" onclick="setFiltroMes('Todos')">Ver todos</button>`;
        mesesArr.forEach(m => {
            chipsHTML += `<button class="mes-chip ${filtroMesActual===m?'activo':''}" onclick="setFiltroMes('${m}')">${m}</button>`;
        });
        const _prevLeft = mesesScrollEl.scrollLeft;          // no perder la posición al redibujar
        mesesScrollEl.innerHTML = chipsHTML;
        mesesScrollEl.scrollLeft = _prevLeft;
        _initMesesScroll(mesesScrollEl);
        const _act = mesesScrollEl.querySelector('.mes-chip.activo');
        if (_act && window._mesAnteriorScroll !== filtroMesActual) {
            mesesScrollEl.scrollTo({ left: Math.max(0, _act.offsetLeft - (mesesScrollEl.clientWidth - _act.offsetWidth) / 2), behavior: 'smooth' });
        }
        window._mesAnteriorScroll = filtroMesActual;
        requestAnimationFrame(() => _actualizarFlechasMeses(mesesScrollEl));
    }

    // 7. Chips de tipo
    let tipoScrollEl = document.getElementById('tipo-scroll');
    if (!tipoScrollEl && mesesScrollEl) {
        tipoScrollEl = document.createElement('div');
        tipoScrollEl.id = 'tipo-scroll';
        tipoScrollEl.style.cssText = 'display:flex; gap:6px; overflow-x:auto; padding:4px 0 10px; flex-wrap:wrap;';
        const _refMeses = mesesScrollEl.closest('.meses-wrap') || mesesScrollEl;
        _refMeses.parentNode.insertBefore(tipoScrollEl, _refMeses);
    }
    if (tipoScrollEl) {
        const conteos = { todos: filtrados.length, abono: 0, reparacion: 0, presup_enviado: 0 };
        filtrados.forEach(d => { if (conteos[d._tipo] !== undefined) conteos[d._tipo]++; });
        const sinCuitCount = filtrados.filter(d => d._tipo === 'reparacion' && !String(d.cuit || '').replace(/\D/g,'').length).length;
        const tiposChips = [
            { val: 'todos',          label: `Todos (${conteos.todos})`,                   color: '#1a73e8' },
            { val: 'abono',          label: `📅 Abonos (${conteos.abono})`,               color: '#60a5fa' },
            { val: 'reparacion',     label: `🔧 Reparaciones (${conteos.reparacion})`,    color: '#4ade80' },
            sinCuitCount > 0 ? { val: 'sin_cuit', label: `⚠️ Sin CUIT (${sinCuitCount})`, color: '#fb923c' } : null,
        ].filter(Boolean);
        tipoScrollEl.innerHTML = tiposChips.map(t => `
            <button onclick="setFiltroTipo('${t.val}')"
                    style="padding:5px 12px; border-radius:20px; font-size:12px; font-weight:700;
                           cursor:pointer; white-space:nowrap; transition:all 0.2s; border:1.5px solid ${t.color};
                           background:${filtroTipoActual===t.val ? t.color : 'transparent'};
                           color:${filtroTipoActual===t.val ? 'white' : t.color};">
                ${t.label}
            </button>`).join('');
    }

    // 8. Botones filtro pago — el aspecto (claro/oscuro) lo define el CSS con la clase .activo
    const filtroMap = { pendiente:'Pendiente', pagado:'Pagado', todos:'Todos' };
    Object.entries(filtroMap).forEach(([k, v]) => {
        const btn = document.getElementById('filtro-' + k);
        if (!btn) return;
        const isActive = filtroPagoActual === v;
        const eraActivo = btn.classList.contains('activo');
        btn.style.background = ''; btn.style.color = ''; btn.style.boxShadow = '';   // limpiar estilos viejos en línea
        btn.classList.toggle('activo', isActive);
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        if (isActive && !eraActivo) { btn.classList.remove('pop'); void btn.offsetWidth; btn.classList.add('pop'); }
    });

    // 9. Paginación
    const DOCS_POR_PAG = 15;
    if (typeof window._paginaDocsActual === 'undefined') window._paginaDocsActual = 0;
    const _keyFiltro = textoBuscado + filtroPagoActual + filtroMesActual + filtroTipoActual;
    if (window._keyFiltroAnterior !== _keyFiltro) {
        window._paginaDocsActual  = 0;
        window._keyFiltroAnterior = _keyFiltro;
    }
    const totalPags = Math.ceil(finales.length / DOCS_POR_PAG);
    const paginados = finales.slice(window._paginaDocsActual * DOCS_POR_PAG, (window._paginaDocsActual + 1) * DOCS_POR_PAG);

    if (finales.length === 0) {
        contenedor.innerHTML = `<div style="text-align:center; padding:40px 20px; color:#9aa0a6;">
            <div class="inf-empty__icon">🗂️</div>
            <div style="font-weight:700; font-size:15px;">No hay documentos en esta categoría</div>
        </div>`;
        return;
    }

    paginados.forEach((doc, animIdx) => {
        const estadoReal = doc.estado || "Pendiente";
        const esPagado   = doc.pagado === "Pagado";
        const estadoNorm = _estadoOperativo(doc);
        const colorEst   = estadoNorm === 'facturado' ? "#34a853" : estadoNorm === 'anulado' ? "#f87171" : "#fbbc04";
        
        const badgeCuit  = doc.cuit ? `<span style="background:#f1f3f4; color:#5f6368; padding:2px 8px; border-radius:8px; font-size:11px; font-weight:700; border:1px solid #e0e0e0; margin-right:4px;">${doc.cuit}</span>` : '';
        let factStr      = String(doc.numFactura || '');
        const anulado    = estadoNorm === 'anulado';
        const factLimpia = _numFacturaLimpio(factStr);
        let displayFact  = factStr.startsWith("NC ") ? `🔄 NC ${factStr.replace("NC ","")}` : factLimpia.includes("-") ? `${anulado ? '🚫' : '📄'} Factura ${factLimpia}` : factLimpia ? `📄 ${factLimpia}` : '';
        const badgeFact  = displayFact ? `<span class="badge-fact ${anulado ? 'badge-anulada' : ''}">${displayFact}</span>` : '';
        const badgeNC    = doc.numNC ? `<span class="badge-fact badge-nc" title="Nota de crédito que anuló esta factura">🔄 ${doc.numNC}</span>` : '';
        const bdgTipo    = badgeTipoDoc(doc._tipo, doc);

        let maquinasHTML = '';
        if (doc.items && Array.isArray(doc.items)) {
            maquinasHTML = `<ul style="margin:0 0 10px; padding-left:18px; font-size:13px; color:#475467; line-height:1.7;">` +
                doc.items.map(m => {
                    let extra = (m.metros && m.terminales) ? ` <span style="color:#0f9d58; font-size:11px;">(${m.metros}m / ${m.terminales} term.)</span>` : '';
                    return `<li><b>${m.cant}x ${m.desc||'—'}</b> — ${m.tipo} <span style="color:#d93025; font-size:11px;">($${(m.precio||0).toLocaleString('es-AR')} c/u)</span>${extra}</li>`;
                }).join('') + `</ul>`;
        }

        const esPendientePago = String(doc.pagado || '').trim() !== 'Pagado';
        const esPagadoPago    = !esPendientePago;
        const selectsHTML = modoApp === 'presupuestos' ? `
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:12px;">
                <div>
                    <div style="font-size:11px; font-weight:800; text-transform:uppercase; letter-spacing:0.4px; color:#94a3b8; margin-bottom:4px;">Estado Operativo</div>
                    <select onchange="cambiarEstado(${doc.id}, this.value, 'estado')"
                            style="width:100%; padding:10px; border-radius:10px; border:2px solid ${colorEst};
                                   font-weight:800; color:${colorEst}; outline:none;
                                   background:#1e293b; cursor:pointer; font-size:13px;">
                        ${estadoNorm==='sinfacturar' ? `<option value="${estadoReal}" selected disabled>⏳ Sin facturar</option>` : ''}
                        <option value="Facturado / Aprobado" ${estadoNorm==='facturado'?'selected':''}>✅ Facturado</option>
                        <option value="Anulado"              ${estadoNorm==='anulado'?'selected':''}>🚫 Anulado</option>
                    </select>
                </div>
                <div>
                    <div style="font-size:11px; font-weight:800; text-transform:uppercase; letter-spacing:0.4px; color:#94a3b8; margin-bottom:4px;">Estado de Pago</div>
                    <div style="display:flex; gap:6px;">
                        <button onclick="cambiarEstado(${doc.id}, 'Pendiente', 'pagado')"
                                style="flex:1; padding:10px 6px; border-radius:10px; border:2px solid #f87171;
                                       background:${esPendientePago?'rgba(239,68,68,0.2)':'rgba(255,255,255,0.04)'};
                                       color:${esPendientePago?'#f87171':'#64748b'};
                                       font-weight:${esPendientePago?900:600}; font-size:12px;
                                       cursor:pointer; transition:all 0.2s;">
                            🔴 Pendiente
                        </button>
                        <button onclick="cambiarEstado(${doc.id}, 'Pagado', 'pagado')"
                                style="flex:1; padding:10px 6px; border-radius:10px; border:2px solid #4ade80;
                                       background:${esPagadoPago?'rgba(74,222,128,0.2)':'rgba(255,255,255,0.04)'};
                                       color:${esPagadoPago?'#4ade80':'#64748b'};
                                       font-weight:${esPagadoPago?900:600}; font-size:12px;
                                       cursor:pointer; transition:all 0.2s;">
                            ✅ Pagado
                        </button>
                    </div>
                </div>
            </div>` : '';

        const tipoInformeActual = doc._tipo === 'abono' ? 'Abono' : 'Reparación';
        const selectTipoDocHTML = `
            <div style="margin-bottom:12px;">
                <div style="font-size:11px; font-weight:800; text-transform:uppercase; letter-spacing:0.4px; color:#94a3b8; margin-bottom:4px;">Tipo de Informe (PDF)</div>
                <select onchange="cambiarEstado(${doc.id}, this.value, 'tipoDoc')"
                        style="width:100%; padding:10px; border-radius:10px; border:2px solid #60a5fa;
                               font-weight:800; color:#60a5fa; outline:none;
                               background:#1e293b; cursor:pointer; font-size:13px;">
                    <option value="Reparación" ${tipoInformeActual === 'Reparación' ? 'selected' : ''}>Reparación</option>
                    <option value="Abono" ${tipoInformeActual === 'Abono' ? 'selected' : ''}>Abono</option>
                </select>
            </div>`;

        // 🔥 VERIFICA SI LA TARJETA ESTABA ABIERTA ANTES DEL REFRESH 🔥
        const estabaAbierta = tarjetasAbiertas.includes(String(doc.id));
        const claseAbierto = estabaAbierta ? 'abierto' : '';
        const flechaIcono = estabaAbierta ? '▲' : '▼';

        const div = document.createElement('div');
        div.className = `doc-card-v3 ${anulado ? 'anulada' : (esPagado?'pagado':'pendiente')}`;
        div.setAttribute('data-id', doc.id); // 🔥 VITAL para recordar si estaba abierta
        div.style.animationDelay = (animIdx * 0.035) + 's';

        div.innerHTML = `
            <div class="doc-header-v3" onclick="
                const body = this.nextElementSibling;
                const open = body.classList.toggle('abierto');
                this.querySelector('.arrow').innerText = open ? '▲' : '▼';
                if (open) precargarPDFFactura(${doc.id});
            ">
                <div class="inf-flex-1">
                    <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:3px;">
                        <span class="doc-gym-v3">${doc.cliente}</span>
                        ${badgeCuit}
                        ${badgeFact}${badgeNC}
                    </div>
                    <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-top:3px;">
                        ${bdgTipo}
                        <span class="doc-meta-v3">
                            ${doc.fechaLimpia}
                            &nbsp;·&nbsp;
                            Total: <strong style="color:#1a73e8;${anulado ? 'text-decoration:line-through; opacity:.55;' : ''}">$${Number(doc.total).toLocaleString('es-AR')}</strong>
                        </span>
                    </div>
                </div>
                <div style="display:flex; align-items:center; gap:8px; flex-shrink:0;">
                    ${anulado ? `<span class="badge-estado anulado">ANULADA</span>` : (modoApp==='presupuestos' ? `<span class="badge-estado ${esPagado?'pagado':'pendiente'}">${doc.pagado}</span>` : '')}
                    <span class="arrow" style="font-size:13px; color:#1a73e8; font-weight:800;">${flechaIcono}</span>
                </div>
            </div>
            
            <div class="doc-expand-v3 ${claseAbierto}">
                ${maquinasHTML}
                ${selectsHTML}
                ${selectTipoDocHTML} 
                ${anulado && doc.numNC ? `<button class="btn-ncr-fix" onclick="abrirRevisionNC('${doc.numNC}')">🔧 Corregir qué factura anula ${doc.numNC}</button>` : ''}
                <div style="display:flex; gap:8px; margin-top:4px;">
                    <button class="btn-doc-edit" style="flex:1; min-height:44px;" onclick="editarDocumento(${doc.id})">✏️ Editar</button>
                    <button onclick="verPDFFactura(${doc.id}, this)" onmouseenter="precargarPDFFactura(${doc.id})" ontouchstart="precargarPDFFactura(${doc.id})"
                            style="flex:1; padding:11px; background:linear-gradient(135deg,#1a73e8,#1155cc);
                                   color:white; border:none; border-radius:10px; font-weight:900;
                                   font-size:13px; cursor:pointer; box-shadow:0 3px 10px rgba(26,115,232,0.35);
                                   display:flex; align-items:center; justify-content:center; gap:6px; min-height:44px;">
                        📄 Ver PDF
                    </button>
                </div>
            </div>
        `;
        contenedor.appendChild(div);
    });

    if (totalPags > 1) {
        const navEl = document.createElement('div');
        navEl.style.cssText = 'display:flex; align-items:center; justify-content:center; gap:10px; padding:18px 0 8px; flex-wrap:wrap;';
        
        const btnAnterior = document.createElement('button');
        btnAnterior.textContent = '← Anterior';
        btnAnterior.disabled    = window._paginaDocsActual === 0;
        btnAnterior.className   = 'inf-btn inf-btn--gris inf-btn--sm';
        btnAnterior.onclick     = () => { window._paginaDocsActual--; renderizarTarjetas(); contenedor.scrollIntoView({ behavior:'smooth', block:'start' }); };
        
        const info = document.createElement('span');
        info.style.cssText  = 'font-size:13px; font-weight:700; color:var(--inf-sub,#94a3b8);';
        info.textContent    = `Página ${window._paginaDocsActual + 1} de ${totalPags}  (${finales.length} docs)`;
        
        const btnSiguiente = document.createElement('button');
        btnSiguiente.textContent = 'Siguiente →';
        btnSiguiente.disabled    = window._paginaDocsActual >= totalPags - 1;
        btnSiguiente.className   = 'inf-btn inf-btn--gris inf-btn--sm';
        btnSiguiente.onclick     = () => { window._paginaDocsActual++; renderizarTarjetas(); contenedor.scrollIntoView({ behavior:'smooth', block:'start' }); };
        
        navEl.appendChild(btnAnterior); navEl.appendChild(info); navEl.appendChild(btnSiguiente);
        contenedor.appendChild(navEl);
    }
}

// ════════════════════════════════════════════════════════════════
//  🗂️ HISTORIAL LOCAL DE PDFs GENERADOS
// ════════════════════════════════════════════════════════════════


// ── MEJORA 7: Ver fotos de la visita en Google Drive ─────────────
// Abre Google Drive filtrado por el nombre del cliente y la fecha.
function verFotosEnDrive(cliente, fechaVisita) {
    // Construir query de búsqueda: carpeta del gimnasio en Drive
    var query = encodeURIComponent(cliente.substring(0, 30));
    // Abre Drive con búsqueda del nombre del gym
    var driveUrl = 'https://drive.google.com/drive/search?q=' + query;
    window.open(driveUrl, '_blank');
}

// ── Registrar PDF con base64 para previsualización ──────────────
function registrarPDFGenerado(doc, base64, nombre) {
    try {
        const historial = JSON.parse(localStorage.getItem('historial_pdfs') || '[]');
        const entrada = {
            ts:      Date.now(),
            id:      doc.id,
            cliente: doc.cliente || '—',
            fecha:   doc.fechaLimpia || doc.fecha || '—',
            total:   doc.total || 0,
            modo:    typeof modoApp !== 'undefined' ? modoApp : '—',
            nombre:  nombre || ('Presupuesto_' + (doc.cliente || 'doc') + '.pdf'),
            base64:  base64 || null   // null si no se guardó por tamaño
        };
        historial.unshift(entrada);

        // Guardar — si excede 4MB de localStorage, guardar sin base64
        const json = JSON.stringify(historial.slice(0, 50));
        if (json.length < 4_000_000) {
            localStorage.setItem('historial_pdfs', json);
        } else {
            // Guardar sin base64 los más viejos
            const sinBlob = historial.slice(0, 50).map((e, i) =>
                i === 0 ? e : { ...e, base64: null }
            );
            localStorage.setItem('historial_pdfs', JSON.stringify(sinBlob));
        }
    } catch(e) { console.warn('historial_pdfs error:', e); }
}

// ── Ver historial con buscador y previsualización ────────────────
function verHistorialPDFs() {
    const modal = document.getElementById('modal-historial-pdfs');
    const lista = document.getElementById('lista-historial-pdfs');
    if (!modal || !lista) { mostrarMensaje('Modal no encontrado.', 'error'); return; }

    // Renderizar con buscador
    const renderLista = (filtro) => {
        let historial = [];
        try { historial = JSON.parse(localStorage.getItem('historial_pdfs') || '[]'); }
        catch(e) {}

        const q = (filtro || '').toLowerCase().trim();
        const filtrados = q
            ? historial.filter(r => (r.cliente || '').toLowerCase().includes(q) ||
                                    (r.fecha   || '').includes(q) ||
                                    (r.nombre  || '').toLowerCase().includes(q))
            : historial;

        if (filtrados.length === 0) {
            lista.innerHTML = `
                <div style="text-align:center; padding:40px 20px; color:var(--inf-muted);">
                    <div class="inf-empty__icon">${q ? '🔍' : '📭'}</div>
                    <div style="font-weight:700;">${q ? 'Sin resultados para "' + q + '"' : 'No hay PDFs generados todavía.'}</div>
                </div>`;
            return;
        }

        lista.innerHTML = filtrados.map((r, i) => {
            const d          = new Date(r.ts);
            const cuandoStr  = d.toLocaleDateString('es-AR') + ' ' +
                               d.toLocaleTimeString('es-AR', { hour:'2-digit', minute:'2-digit' });
            const totalStr   = r.total > 0
                ? '$' + Math.round(r.total).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
                : '—';
            const tieneBlob  = !!r.base64;
            const btnVer     = tieneBlob
                ? `<button onclick="abrirPDFDesdeHistorial(${i})"
                           style="background:var(--inf-azul); color:white; border:none;
                                  padding:7px 14px; border-radius:8px; font-weight:800;
                                  font-size:12px; cursor:pointer; white-space:nowrap;
                                  transition:all 0.2s;">
                       👁️ Ver PDF
                   </button>`
                : `<span style="font-size:11px; color:var(--inf-muted); white-space:nowrap;">Sin preview</span>`;

            return `<div style="display:flex; align-items:center; justify-content:space-between;
                        padding:13px 16px; border-bottom:1px solid var(--inf-border); gap:10px;
                        flex-wrap:wrap; animation:scaleIn 0.2s ease ${i*0.025}s both;">
                <div class="inf-flex-1">
                    <div style="font-weight:900; font-size:14px; color:var(--inf-text);
                                overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                        ${r.cliente}
                    </div>
                    <div style="font-size:12px; color:var(--inf-sub); margin-top:2px;">
                        ${r.fecha} &nbsp;·&nbsp;
                        ${r.modo === 'presupuestos' ? '💰 Presupuesto' : '🛠️ Oferta'}
                        &nbsp;·&nbsp; <span style="color:var(--inf-muted);">${cuandoStr}</span>
                    </div>
                    <div style="font-size:11px; color:var(--inf-muted); margin-top:2px;
                                overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                        📄 ${r.nombre || '—'}
                    </div>
                </div>
                <div style="display:flex; flex-direction:column; align-items:flex-end; gap:6px; flex-shrink:0;">
                    <div style="font-weight:900; color:var(--inf-azul); font-size:15px;">${totalStr}</div>
                    ${btnVer}
                </div>
            </div>`;
        }).join('');

        // Guardar filtrados en window para que abrirPDFDesdeHistorial pueda acceder por índice
        window._historialFiltrado = filtrados;
    };

    // Construir modal con buscador
    lista.innerHTML = '';
    // Inyectar buscador si no existe
    let buscadorHist = document.getElementById('buscador-historial-pdfs');
    if (!buscadorHist) {
        buscadorHist = document.createElement('div');
        buscadorHist.id = 'buscador-historial-pdfs';
        buscadorHist.style.cssText = 'padding:12px 16px; border-bottom:1px solid var(--inf-border);';
        buscadorHist.innerHTML = `
            <input type="text" id="input-busq-hist"
                   placeholder="🔍 Buscar por cliente, fecha, nombre..."
                   style="width:100%; padding:10px 14px; border:2px solid var(--inf-border);
                          border-radius:10px; font-size:14px; font-weight:600; outline:none;
                          background:var(--inf-card); color:var(--inf-text);
                          transition:border-color 0.2s;"
                   oninput="verHistorialPDFs._render(this.value)"
                   onfocus="this.style.borderColor='var(--inf-azul)'"
                   onblur="this.style.borderColor='var(--inf-border)'">`;
        lista.parentNode.insertBefore(buscadorHist, lista);
    } else {
        // Limpiar buscador al abrir
        const inp = document.getElementById('input-busq-hist');
        if (inp) inp.value = '';
    }

    // Exponer función de render para el input
    verHistorialPDFs._render = renderLista;
    renderLista('');

    modal.style.display = 'flex';
    setTimeout(() => {
        modal.classList.add('mostrar');
        document.getElementById('input-busq-hist')?.focus();
    }, 50);
}

// ── Abrir PDF desde el historial local ──────────────────────────
async function abrirPDFDesdeHistorial(idx) {
    const historial = window._historialFiltrado || [];
    const entrada   = historial[idx];
    if (!entrada || !entrada.base64) {
        mostrarMensaje('Este PDF ya no está en caché. Regeneralo desde "Ver Guardados".', 'error');
        return;
    }
    try {
        const raw = atob(entrada.base64);
        const arr = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
        const blob = new Blob([arr], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        document.getElementById('_visor-historial-pdf')?.remove();
        const overlay = document.createElement('div');
        overlay.id = '_visor-historial-pdf';
        overlay.style.cssText = 'position:fixed;inset:0;z-index:100010;background:rgba(2,6,23,.92);display:flex;flex-direction:column;padding:10px;box-sizing:border-box;';
        overlay.innerHTML = `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:5px 0 10px;color:#fff;">
          <b style="flex:1;min-width:140px;">${String(entrada.nombre || 'Documento PDF').replace(/[<>]/g,'')}</b>
          <button id="_hist-pdf-open" style="padding:9px 12px;border:1px solid #475569;border-radius:8px;background:#1e293b;color:#fff;font-weight:800;">Abrir externo</button>
          <button id="_hist-pdf-down" style="padding:9px 12px;border:0;border-radius:8px;background:#2563eb;color:#fff;font-weight:800;">Descargar</button>
          <button id="_hist-pdf-close" style="padding:9px 12px;border:0;border-radius:8px;background:#dc2626;color:#fff;font-weight:900;">Cerrar</button>
        </div><div id="_hist-pdf-status" style="color:#e2e8f0;text-align:center;padding:12px;">Cargando documento…</div>
        <div id="_hist-pdf-pages" style="display:none;flex:1;min-height:0;overflow:auto;background:#525659;border-radius:8px;"></div>`;
        document.body.appendChild(overlay);
        const close = () => { overlay.remove(); URL.revokeObjectURL(url); };
        overlay.querySelector('#_hist-pdf-close').onclick = close;
        overlay.querySelector('#_hist-pdf-open').onclick = () => window.open(url, '_blank');
        overlay.querySelector('#_hist-pdf-down').onclick = () => { const a=document.createElement('a');a.href=url;a.download=entrada.nombre||'Documento.pdf';document.body.appendChild(a);a.click();a.remove(); };
        overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
        const pages = overlay.querySelector('#_hist-pdf-pages');
        pages.style.display = 'block';
        await _sfRenderizarPDF(pages, arr);
        overlay.querySelector('#_hist-pdf-status').style.display = 'none';
    } catch(e) {
        mostrarMensaje('Error al abrir el PDF: ' + e.message, 'error');
    }
}



// ── Barra de progreso para PDF ──────────────────────────────────
let _pdfEnProceso = false;

function _mostrarProgressPDF(btnEl) {
    if (!btnEl) return;
    btnEl.disabled = true;
    btnEl.dataset.textoOriginal = btnEl.innerHTML;
    btnEl.innerHTML = `
        <span style="display:flex; align-items:center; gap:8px; justify-content:center;">
            <span style="display:inline-block; width:16px; height:16px; border:2px solid rgba(255,255,255,0.4);
                         border-top-color:white; border-radius:50%; animation:spin 0.7s linear infinite;"></span>
            Generando PDF...
        </span>`;
}
function _ocultarProgressPDF(btnEl) {
    if (!btnEl) return;
    btnEl.disabled = false;
    btnEl.innerHTML = btnEl.dataset.textoOriginal || '📄 Ver y Exportar PDF';
    _pdfEnProceso  = false;
}

// ════════════════════════════════════════════════════════════════
//  📄 GENERADOR DE PRESUPUESTO PDF
// ════════════════════════════════════════════════════════════════

// Historial persistente de PDFs generados. La fuente es la hoja Presupuestos_Emitidos.
async function cargarHistorialPresupuestosEmitidos() {
    if (!window._ordenHistorialPresupuestos) window._ordenHistorialPresupuestos = 'desc';
    const cont = document.getElementById('lista-historial-presupuestos-emitidos');
    if (!cont || modoApp !== 'presupuestos') return;
    cont.innerHTML = '<div style="padding:10px 0;color:var(--inf-muted);font-size:13px;">Cargando presupuestos...</div>';
    try {
        const rows = await llamarAPI({ accion: 'obtenerHistorialPresupuestosEmitidos', payload: {} });
        window._historialPresupuestosEmitidosRows = Array.isArray(rows) ? rows : [];
        if (!window._historialPresupuestosEmitidosRows.length) {
            const contador = document.getElementById('contador-historial-presupuestos');
            if (contador) contador.textContent = '';
            cont.innerHTML = '<div style="padding:16px;text-align:center;color:var(--inf-muted);font-size:13px;">Todavía no hay presupuestos emitidos.</div>';
            return;
        }
        _renderizarHistorialPresupuestosEmitidos();
    } catch (e) {
        cont.innerHTML = `<div style="padding:12px;color:var(--inf-rojo);font-size:13px;">No se pudo cargar el historial: ${String(e.message || e).replace(/</g,'&lt;')}</div>`;
    }
}

// Filtra el historial sin volver a consultar Google Sheets en cada tecla.
function filtrarHistorialPresupuestosEmitidos(valor) {
    window._filtroHistorialPresupuestosEmitidos = String(valor || '');
    _renderizarHistorialPresupuestosEmitidos();
}
function filtrarEstadoHistorialPresupuestos(estado) {
    window._filtroEstadoHistorialPresupuestos = String(estado || 'Todos');
    document.querySelectorAll('#filtros-estado-historial-presupuestos [data-estado-ppto]').forEach(btn => {
        btn.classList.toggle('activo', btn.dataset.estadoPpto === window._filtroEstadoHistorialPresupuestos);
    });
    _renderizarHistorialPresupuestosEmitidos();
}
function limpiarBusquedaHistorialPresupuestos() {
    const input = document.getElementById('buscador-historial-presupuestos');
    if (input) input.value = '';
    filtrarHistorialPresupuestosEmitidos('');
    input?.focus();
}
function cambiarOrdenHistorialPresupuestos() {
    window._ordenHistorialPresupuestos = window._ordenHistorialPresupuestos === 'asc' ? 'desc' : 'asc';
    const btn = document.getElementById('btn-orden-historial-ppto');
    if (btn) btn.textContent = window._ordenHistorialPresupuestos === 'asc' ? '↑ Más antiguos primero' : '↓ Más recientes primero';
    _renderizarHistorialPresupuestosEmitidos();
}
function _fechaPptoDate(v) {
    if (v instanceof Date) return v;
    const x=String(v||'').trim(); let m=x.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if(m) return new Date(Number(m[1]),Number(m[2])-1,Number(m[3]));
    m=x.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);
    if(m) return new Date(Number(m[3]),Number(m[2])-1,Number(m[1]));
    const d=new Date(x); return Number.isNaN(d.getTime())?null:d;
}
function _renderizarHistorialPresupuestosEmitidos() {
    const cont = document.getElementById('lista-historial-presupuestos-emitidos');
    if (!cont) return;
    const todas = window._historialPresupuestosEmitidosRows || [];
    const normalizar = v => String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const q = normalizar(window._filtroHistorialPresupuestosEmitidos || document.getElementById('buscador-historial-presupuestos')?.value || '').trim();
    const terminos = q.split(/\s+/).filter(Boolean);
    const estadoFiltro = window._filtroEstadoHistorialPresupuestos || 'Todos';
    let rows = todas.filter(r => {
        const campos = [r.cliente,r.cuit,r.total,r.fecha,r.estado,r.estadoPago,r.correo,r.id];
        const texto = normalizar(campos.join(' '));
        const totalPlano=String(Number(r.total||0)), totalLocale=Number(r.total||0).toLocaleString('es-AR');
        const busqueda=texto+' '+normalizar(totalPlano)+' '+normalizar(totalLocale);
        const estado=normalizar(r.estado||'Pendiente de envío');
        // Cancelados no ocupan la vista general; siguen disponibles en su filtro y en informes.
        const esCancelado=estado.includes('cancel')||estado.includes('anulad');
        const coincideEstado = estadoFiltro === 'Todos' ? !esCancelado :
            (estadoFiltro === 'Creados' && (estado.includes('pendiente de envio')||estado.includes('pendiente de aprobacion')||estado==='pendiente'||estado==='creado')) ||
            (estadoFiltro === 'Enviado' && estado === 'enviado') ||
            (estadoFiltro === 'Aprobado' && estado === 'aprobado') ||
            (estadoFiltro === 'Facturado' && estado === 'facturado') ||
            (estadoFiltro === 'Cancelado' && esCancelado);
        return coincideEstado && terminos.every(t=>busqueda.includes(t));
    });
    // Ordena por fecha y hora real de creación cuando está disponible.
    // Si dos presupuestos tienen la misma fecha, el más nuevo queda primero.
    const orden=window._ordenHistorialPresupuestos||'desc';
    const marcaTiempo = r => {
        const ts = Number(r.ordenTs || 0);
        if (ts > 0) return ts;
        const d = _fechaPptoDate(r.fecha);
        return d ? d.getTime() : 0;
    };
    rows.sort((a,b)=>{
        const delta = marcaTiempo(a) - marcaTiempo(b);
        if (delta !== 0) return orden === 'asc' ? delta : -delta;
        // Desempate estable para que el orden no cambie entre renderizados.
        return String(a.id||'').localeCompare(String(b.id||'')) * (orden === 'asc' ? 1 : -1);
    });
    const contador=document.getElementById('contador-historial-presupuestos');
    if(contador) contador.textContent=q?`${rows.length} de ${todas.length} presupuestos encontrados`:`${rows.length} presupuestos activos`;
    if(!rows.length){cont.innerHTML='<div style="padding:18px;text-align:center;color:var(--inf-muted);font-size:13px;border:1px dashed var(--inf-border);border-radius:10px;">No se encontraron presupuestos con esa búsqueda.</div>';return;}
    const escHtml=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const fmtFecha=v=>{const d=_fechaPptoDate(v);return d?`${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`:String(v||'—');};
    const grupos={};
    rows.forEach(r=>{const d=_fechaPptoDate(r.fecha);const key=d?`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`:'Sin fecha';(grupos[key] ||= []).push(r);});
    const nombresMes=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
    const htmlMes=Object.entries(grupos).map(([key,items],ix)=>{
        const [yy,mm]=key.split('-');const titulo=key==='Sin fecha'?key:`${nombresMes[Number(mm)-1]} ${yy}`;
        const tarjetas=items.map(r=>{
            const id=String(r.id||'').replace(/[^a-zA-Z0-9_-]/g,'');
            const cliente=escHtml(r.cliente||'Gimnasio sin nombre');
            const total=Number(r.total||0).toLocaleString('es-AR',{style:'currency',currency:'ARS',maximumFractionDigits:0});
            const estado=String(r.estado||'Pendiente de envío');
            const estadoN=normalizar(estado);
            const esPendiente=estadoN.includes('pendiente')||estadoN==='creado'||estadoN==='creada';
            const cls=estadoN.includes('cancel')?'cancelado':estadoN.includes('factur')?'facturado':estadoN.includes('aprob')?'aprobado':esPendiente?'creado':estadoN.includes('envi')?'enviado':'creado';
            const link=r.url?`<button type="button" onclick="abrirPDFPresupuestoEmitido('${id}','${escHtml(r.url)}')" class="ppto-action-link">📄 Ver PDF</button>`:'<span class="ppto-muted">Sin PDF</span>';
            const folder=r.carpetaUrl?`<a href="${escHtml(r.carpetaUrl)}" target="_blank" rel="noopener" class="ppto-action-link">📁 Carpeta</a>`:'';
            const meta=`${fmtFecha(r.fecha)} · ${total}`;
            let acciones='';
            if(cls==='creado') acciones=`<button class="ppto-action ppto-edit" onclick="editarPresupuestoEmitido('${id}')">✏️ Editar</button><button class="ppto-action ppto-send" onclick="prepararMailPresupuestoEmitido('${id}')">✉ Enviar Mail</button><button class="ppto-action ppto-cancel" onclick="cancelarPresupuestoEmitido('${id}')">✕ Cancelar</button>`;
            else if(cls==='enviado') acciones=`<button class="ppto-action ppto-edit" onclick="editarPresupuestoEmitido('${id}')">✏️ Editar</button><button class="ppto-action ppto-approve" onclick="actualizarEstadoPresupuestoEmitidoUI('${id}','Aprobado','')">✓ Aprobado</button><button class="ppto-action ppto-send" onclick="prepararMailPresupuestoEmitido('${id}')">✉ Reenviar / otro correo</button>`;
            else if(cls==='aprobado') acciones=`<div class="ppto-extra">CUIT: <b>${escHtml(r.cuit||'No informado')}</b></div><button class="ppto-action ppto-send" onclick="prepararMailFacturaPresupuestoEmitido('${id}')">✉ Preparar Mail</button><button class="ppto-action ppto-approve" onclick="abrirModalFacturaPresupuestoEmitido('${id}')">🧾 Pasar a Facturado</button>`;
            else if(cls==='facturado') acciones=`<div class="ppto-extra">Factura: <b>${escHtml(r.tipoFactura||'')} ${escHtml(r.numeroFactura||'')}</b></div><div class="ppto-extra">Pago: ${escHtml(r.estadoPago||'Pendiente de pago')}</div>`;
            else acciones='<span class="ppto-muted">Presupuesto cancelado</span>';
            return `<article class="ppto-card ppto-estado-${cls}"><div class="ppto-main"><div class="ppto-client">${cliente}</div><div class="ppto-meta">${escHtml(meta)}</div><div class="ppto-status"><span class="ppto-pill ppto-pill-${cls}">${escHtml(estado)}</span>${cls==='facturado'&&r.estadoPago?`<span class="ppto-pill ppto-pill-pago">${escHtml(r.estadoPago)}</span>`:''}</div><div class="ppto-actions">${acciones}</div></div><div class="ppto-links">${link}${folder}</div></article>`;
        }).join('');
        return `<details class="ppto-month" ${ix===0?'open':''}><summary><span>📅 ${escHtml(titulo)}</span><span>${items.length} presupuesto${items.length===1?'':'s'}　⌄</span></summary><div class="ppto-month-list">${tarjetas}</div></details>`;
    }).join('');
    cont.innerHTML=htmlMes;
}
async function cancelarPresupuestoEmitido(id){
    const row=(window._historialPresupuestosEmitidosRows||[]).find(r=>String(r.id)===String(id));
    const cliente=row?.cliente||'este presupuesto';
    const ok=await modalConfirmar({titulo:'¿Cancelar presupuesto?',mensaje:`¿Estás seguro de cancelar el presupuesto de ${cliente}?\n\nDejará de aparecer en la lista principal, pero se conservará en el registro histórico y en los informes.`,icono:'🗑️',color:'#dc2626',btnOk:'Sí, cancelar',btnCancel:'Volver'});
    if(!ok)return;
    await _guardarEstadoPresupuestoEmitido(id,'Cancelado','',null);
}
async function editarPresupuestoEmitido(id){
    const row=(window._historialPresupuestosEmitidosRows||[]).find(r=>String(r.id)===String(id));
    if(!row){mostrarMensaje('No se encontró el presupuesto. Actualizá el historial.','error');return;}
    if(!Array.isArray(row.items)||!row.items.length){mostrarMensaje('Este presupuesto no tiene sus ítems guardados en el historial. No se puede crear una revisión automática.','error');return;}
    if(typeof setModoApp==='function') setModoApp('presupuestos');
    if(typeof switchTab==='function') switchTab('crear');
    idEditando = row.id;
    window._editarPptoEmitido = true;
    window._pptoNombreAntes = row.cliente || ''; 
    document.getElementById('_ppto-revision-banner')?.remove();
    const gym=document.getElementById('input-gym'),cuit=document.getElementById('input-cuit'),fecha=document.getElementById('input-fecha-presup'),lista=document.getElementById('lista-maquinas-dom');
    if(gym) gym.value=row.cliente||''; if(cuit)cuit.value=row.cuit||''; if(fecha)fecha.value=fmtFechaPresupuesto(row.fecha);
    if(lista)lista.innerHTML='';
    row.items.forEach(it=>{
        agregarItem(it.tipo||'',it.desc||'',Number(it.cant)||1,Number(it.precio)||0,Number(it.metros)||1,Number(it.terminales)||2);
        const el=lista?.lastElementChild; if(!el)return;
        const iva=el.querySelector('.maq-iva-modo'); if(iva)iva.value=it.iva==='sin'?'sin':'con';
        const precio=el.querySelector('.maq-precio'); if(precio)precio.value=Number(it.precio)||0;
    });
    if(typeof calcularTotal==='function')calcularTotal();
    const total=document.getElementById('input-total-manual'); if(total)total.value=Number(row.total)||0;
    const banner=document.createElement('div');banner.id='_ppto-revision-banner';banner.style.cssText='display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:12px;margin:8px 0 12px;border:1px solid #2563eb;border-radius:10px;background:#1e3a5f;color:#fff;font-size:12px';
    banner.innerHTML='<span><b>Editar presupuesto enviado</b><br>Podés agregar trabajos o actualizar precios. Se reemplazará el PDF del mismo presupuesto y conservará su estado.</span><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" style="border:0;border-radius:8px;padding:9px 11px;background:#2563eb;color:white;font-weight:900;cursor:pointer" onclick="actualizarPreciosRevisionPresupuesto()">↻ Actualizar precios vigentes</button><button type="button" style="border:1px solid #64748b;border-radius:8px;padding:9px 11px;background:#334155;color:white;font-weight:800;cursor:pointer" onclick="salirEdicionPresupuestoEmitido()">✕ Salir de edición</button></div>';
    lista?.parentElement?.insertBefore(banner,lista);
    mostrarMensaje('Se cargó el presupuesto para editarlo. Al guardar se actualizará el PDF del mismo registro. Podés actualizar los precios o agregar trabajos.','exito');
}

async function actualizarPreciosRevisionPresupuesto(){
    const items=[...document.querySelectorAll('#lista-maquinas-dom .maq-tipo')];
    if(!items.length){mostrarMensaje('No hay componentes para actualizar.','aviso');return;}
    const ok=await modalConfirmar({titulo:'Actualizar precios vigentes',mensaje:'Se reemplazarán los precios unitarios de los componentes reconocidos por los valores actuales del catálogo. Los componentes sin coincidencia conservarán su precio. ¿Querés continuar?',icono:'↻',color:'#2563eb',btnOk:'Actualizar precios',btnCancel:'Ahora no'});
    if(!ok)return;
    let actualizados=0;
    items.forEach(input=>{try{const antes=Number(input.closest('.maquina-item')?.querySelector('.maq-precio')?.value||0);actualizarPrecioItem(input);const despues=Number(input.closest('.maquina-item')?.querySelector('.maq-precio')?.value||0);if(despues!==antes)actualizados++;}catch(e){console.warn('No se pudo actualizar precio',e);}});
    if(typeof calcularTotal==='function')calcularTotal();
    mostrarMensaje(`Precios revisados. ${actualizados} componente(s) actualizaron su importe. Revisá los valores antes de guardar.`,'exito');
}
async function salirEdicionPresupuestoEmitido(){
    const ok=await modalConfirmar({titulo:'¿Salir de la edición?',mensaje:'Se descartarán los cambios que todavía no guardaste y volverás al formulario de presupuesto nuevo.',icono:'↩️',color:'#64748b',btnOk:'Salir y descartar',btnCancel:'Seguir editando'});
    if(!ok)return;
    idEditando=null;window._editarPptoEmitido=false;window._pptoNombreAntes='';
    document.getElementById('_ppto-revision-banner')?.remove();
    const gym=document.getElementById('input-gym'),cuit=document.getElementById('input-cuit'),lista=document.getElementById('lista-maquinas-dom'),total=document.getElementById('input-total-manual');
    if(gym)gym.value='';if(cuit)cuit.value='';if(lista)lista.innerHTML='';if(total)total.value='';
    if(typeof agregarItem==='function')agregarItem();
    if(typeof calcularTotal==='function')calcularTotal();
    mostrarMensaje('Saliste de la edición. El presupuesto enviado original no fue modificado.','exito');
}
window.actualizarPreciosRevisionPresupuesto=actualizarPreciosRevisionPresupuesto;
window.salirEdicionPresupuestoEmitido=salirEdicionPresupuestoEmitido;

function fmtFechaPresupuesto(v){
    const d=_fechaPptoDate(v);
    return d?`${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`:String(v||'');
}
function _fmtFechaHoraInforme(v){
    if(v===null||v===undefined||String(v).trim()==='') return '—';
    const raw=String(v).trim();
    // Las fechas sin hora se muestran como fecha simple; los timestamps conservan hora.
    const tieneHora=/T\d{2}:\d{2}| \d{1,2}:\d{2}/.test(raw);
    if(!tieneHora) return fmtFechaPresupuesto(raw);
    const d=new Date(raw);
    if(Number.isNaN(d.getTime())) return raw;
    return d.toLocaleString('es-AR',{
        timeZone:'America/Argentina/Buenos_Aires',
        day:'2-digit',month:'2-digit',year:'numeric',
        hour:'2-digit',minute:'2-digit',hour12:false
    })+' hs';
}
function _estadoSeguimientoInforme(r){
    const estado=String(r.estado||'Pendiente de envío').trim().toLowerCase();
    if(estado.includes('factur')){
        const tipo=String(r.tipoFactura||'').trim();
        const numero=String(r.numeroFactura||'').trim();
        const factura=[tipo?`Factura ${tipo}`:'Factura',numero].filter(Boolean).join(' ');
        return `Facturado${numero||tipo?' · '+factura:''}`;
    }
    if(estado.includes('aprob')) return 'Aprobado';
    if(estado.includes('cancel')) return 'Cancelado';
    if(estado.includes('envi')) return 'Enviado · Sin respuesta';
    return 'Creado · Sin enviar';
}
function _fechaMovimientoInforme(r){
    const estado=String(r.estado||'').toLowerCase();
    if(estado.includes('factur')) return r.fechaFacturado||r.fechaAprobado||r.fechaEnviado||r.fechaCreado||r.tsEstado||'';
    if(estado.includes('aprob')) return r.fechaAprobado||r.fechaEnviado||r.fechaCreado||r.tsEstado||'';
    if(estado.includes('envi')) return r.fechaEnviado||r.fechaCreado||r.tsEstado||'';
    return r.fechaCreado||r.tsEstado||r.fecha||'';
}
function abrirInformePresupuestos(){
    document.getElementById('_modal-informe-presupuestos')?.remove();
    const overlay=document.createElement('div');overlay.id='_modal-informe-presupuestos';overlay.style.cssText='position:fixed;inset:0;z-index:100010;background:#020617cc;display:flex;align-items:center;justify-content:center;padding:16px;';
    const estados=['Creados','Enviado','Aprobado','Facturado','Cancelado'];
    overlay.innerHTML=`<section style="width:min(560px,100%);max-height:90vh;overflow:auto;background:var(--inf-card,#1e293b);color:var(--inf-text,#f8fafc);border:1px solid var(--inf-border,#475569);border-radius:16px;padding:20px;box-shadow:0 20px 60px #0008"><h3 style="margin:0 0 8px">📊 Informe de presupuestos</h3><p style="color:var(--inf-muted);font-size:12px">Elegí el período y los estados que querés incluir. Los cancelados también se conservan para auditoría.</p><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><label>Desde<input id="_inf-ppto-desde" type="date" style="display:block;width:100%;padding:10px;margin-top:5px"></label><label>Hasta<input id="_inf-ppto-hasta" type="date" style="display:block;width:100%;padding:10px;margin-top:5px"></label></div><div style="margin:15px 0 8px;font-weight:800">Estados a incluir</div><div style="display:flex;flex-wrap:wrap;gap:10px">${estados.map(e=>`<label style="font-size:12px"><input type="checkbox" class="_inf-ppto-estado" value="${e}" checked> ${e}</label>`).join('')}</div><div style="display:flex;gap:8px;margin-top:18px"><button id="_inf-ppto-cerrar" style="flex:1;padding:11px;border-radius:9px;border:1px solid var(--inf-border);background:transparent;color:inherit">Cancelar</button><button id="_inf-ppto-generar" style="flex:1;padding:11px;border:0;border-radius:9px;background:#6d28d9;color:white;font-weight:900">Generar PDF</button></div></section>`;
    document.body.appendChild(overlay);overlay.querySelector('#_inf-ppto-cerrar').onclick=()=>overlay.remove();overlay.addEventListener('click',e=>{if(e.target===overlay)overlay.remove();});
    const hoy=new Date(),desde=new Date(hoy.getFullYear(),hoy.getMonth(),1);const iso=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    overlay.querySelector('#_inf-ppto-desde').value=iso(desde);overlay.querySelector('#_inf-ppto-hasta').value=iso(hoy);
    overlay.querySelector('#_inf-ppto-generar').onclick=()=>{
        const a=overlay.querySelector('#_inf-ppto-desde').value,b=overlay.querySelector('#_inf-ppto-hasta').value;
        if(!a||!b||a>b){mostrarMensaje('Revisá el rango de fechas.','error');return;}
        const selected=[...overlay.querySelectorAll('._inf-ppto-estado:checked')].map(x=>x.value);
        const data=(window._historialPresupuestosEmitidosRows||[]).filter(r=>{const d=_fechaPptoDate(r.fecha);if(!d)return false;const key=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;const estado=String(r.estado||'Pendiente de envío');const st=estado.toLowerCase().includes('pendiente')?'Creados':estado;return key>=a&&key<=b&&selected.includes(st);});
        overlay.remove();_imprimirInformePresupuestos(data,a,b);
    };
}
function _imprimirInformePresupuestos(rows,desde,hasta){
    const win=window.open('','_blank');if(!win){mostrarMensaje('Permití las ventanas emergentes para generar el informe.','error');return;}
    const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const money=n=>Number(n||0).toLocaleString('es-AR',{style:'currency',currency:'ARS',maximumFractionDigits:0});
    const conteo={};const sumas={};rows.forEach(r=>{const e=_estadoSeguimientoInforme(r);conteo[e]=(conteo[e]||0)+1;sumas[e]=(sumas[e]||0)+Number(r.total||0);});
    const total=rows.reduce((a,r)=>a+Number(r.total||0),0);
    const generado=_fmtFechaHoraInforme(new Date().toISOString());
    win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Informe de presupuestos</title><style>
      body{font:12px Arial;color:#172033;margin:22px}h1{color:#17365d;margin:0 0 5px}
      .muted{color:#64748b}.resumen{display:flex;flex-wrap:wrap;gap:7px;margin:14px 0}
      .tag{padding:5px 9px;border-radius:7px;background:#eef2f7;font-weight:bold}
      table{width:100%;border-collapse:collapse;margin-top:14px}
      th,td{border:1px solid #cbd5e1;padding:8px;text-align:left;vertical-align:top}
      th{background:#eaf0f8}.tot{font-size:16px;font-weight:bold;margin-top:18px}
      .estado{font-weight:bold}.fecha{white-space:nowrap}
      @media print{button{display:none}}
    </style></head><body>
      <h1>SUPPORT FITNESS — INFORME DE PRESUPUESTOS</h1>
      <div class="muted">Período: ${esc(fmtFechaPresupuesto(desde))} al ${esc(fmtFechaPresupuesto(hasta))} · Generado: ${esc(generado)}</div>
      <div class="resumen">${Object.entries(conteo).map(([k,v])=>`<span class="tag">${esc(k)}: ${v} · ${money(sumas[k])}</span>`).join('')}</div>
      <table><thead><tr><th>Gimnasio</th><th>CUIT</th><th>Fecha del presupuesto</th><th>Importe</th><th>Seguimiento</th><th>Fecha y hora del movimiento</th></tr></thead>
      <tbody>${rows.map(r=>`<tr>
        <td>${esc(r.cliente)}</td><td>${esc(r.cuit||'—')}</td>
        <td class="fecha">${esc(fmtFechaPresupuesto(r.fecha))}</td>
        <td>${money(r.total)}</td>
        <td class="estado">${esc(_estadoSeguimientoInforme(r))}</td>
        <td class="fecha">${esc(_fmtFechaHoraInforme(_fechaMovimientoInforme(r)))}</td>
      </tr>`).join('')}</tbody></table>
      <div class="tot">Total presupuestado: ${money(total)}</div>
      <p class="muted">“Enviado · Sin respuesta” indica que se registró el envío, pero no hay una aprobación registrada en el sistema.</p>
      <script>window.onload=()=>window.print();</script></body></html>`);win.document.close();
}
window.cambiarOrdenHistorialPresupuestos=cambiarOrdenHistorialPresupuestos;
window.abrirInformePresupuestos=abrirInformePresupuestos;
window.editarPresupuestoEmitido=editarPresupuestoEmitido;
window.cancelarPresupuestoEmitido=cancelarPresupuestoEmitido;

async function abrirPDFPresupuestoEmitido(id, driveUrl) {
    document.getElementById('_visor-pdf-presupuesto')?.remove();
    const overlay=document.createElement('div');
    overlay.id='_visor-pdf-presupuesto';
    overlay.style.cssText='position:fixed;inset:0;z-index:100005;background:rgba(2,6,23,.88);display:flex;flex-direction:column;padding:12px;box-sizing:border-box;';
    overlay.innerHTML=`<div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;padding:5px 0 10px;">
      <button id="_ppto-pdf-drive" style="padding:9px 13px;border:1px solid #475569;border-radius:9px;background:#1e293b;color:#fff;font-weight:800;">Drive ↗</button>
      <button id="_ppto-pdf-download" style="padding:9px 13px;border:0;border-radius:9px;background:#2563eb;color:#fff;font-weight:800;">↓ Descargar</button>
      <button id="_ppto-pdf-print" style="padding:9px 13px;border:0;border-radius:9px;background:#475569;color:#fff;font-weight:800;">Imprimir</button>
      <button id="_ppto-pdf-close" style="padding:9px 13px;border:0;border-radius:9px;background:#dc2626;color:#fff;font-weight:900;">✕ Cerrar</button>
    </div>
    <div id="_ppto-pdf-status" style="color:#e2e8f0;text-align:center;padding:12px;">Cargando presupuesto...</div>
    <div id="_ppto-pdf-pages" role="document" aria-label="Vista previa del presupuesto" style="display:none;flex:1;min-height:0;width:100%;overflow:auto;border-radius:8px;background:#525659;"></div>`;
    document.body.appendChild(overlay);
    let objectUrl='';
    const close=()=>{overlay.remove();if(objectUrl)URL.revokeObjectURL(objectUrl);};
    overlay.querySelector('#_ppto-pdf-close').onclick=close;
    overlay.querySelector('#_ppto-pdf-drive').onclick=()=>{if(driveUrl)window.open(driveUrl,'_blank','noopener');};
    overlay.addEventListener('click',e=>{if(e.target===overlay)close();});
    try {
      const result=await llamarAPI({accion:'obtenerPDFPresupuestoEmitido',payload:{id}});
      if(!result || !result.base64) throw new Error(result?.error||'El servidor no devolvió el PDF.');
      const raw=atob(result.base64), bytes=new Uint8Array(raw.length);
      for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
      objectUrl=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
      const pages=overlay.querySelector('#_ppto-pdf-pages');
      pages.style.display='block';
      await _sfRenderizarPDF(pages, bytes);
      overlay.querySelector('#_ppto-pdf-status').style.display='none';
      overlay.querySelector('#_ppto-pdf-download').onclick=()=>{
        const a=document.createElement('a');a.href=objectUrl;a.download=result.nombre||`Presupuesto_${id}.pdf`;document.body.appendChild(a);a.click();a.remove();
      };
      overlay.querySelector('#_ppto-pdf-print').onclick=()=>{
        const tab=window.open(objectUrl,'_blank');
        if (!tab) mostrarMensaje('Permití las ventanas emergentes para imprimir el PDF.', 'error');
      };
    } catch(e) {
      overlay.querySelector('#_ppto-pdf-status').textContent='No se pudo visualizar el PDF: '+(e.message||e)+'. Podés intentar abrirlo desde Drive o descargarlo.';
      if (!objectUrl) {
        overlay.querySelector('#_ppto-pdf-download').style.display='none';
        overlay.querySelector('#_ppto-pdf-print').style.display='none';
      } else {
        overlay.querySelector('#_ppto-pdf-download').onclick=()=>{ const a=document.createElement('a');a.href=objectUrl;a.download=`Presupuesto_${id}.pdf`;document.body.appendChild(a);a.click();a.remove(); };
        overlay.querySelector('#_ppto-pdf-print').onclick=()=>window.open(objectUrl,'_blank');
      }
    }
}

async function actualizarEstadoPresupuestoEmitidoUI(id, estado, estadoPago) {
    if (estado === 'Facturado') { abrirModalFacturaPresupuestoEmitido(id); return; }
    await _guardarEstadoPresupuestoEmitido(id, estado, estadoPago, null);
}
async function _guardarEstadoPresupuestoEmitido(id, estado, estadoPago, factura) {
    try {
        mostrarMensaje('Actualizando estado del presupuesto...', 'cargando');
        const payload={ id, estado:estado||'', estadoPago:estadoPago||'' };
        if (factura) { payload.tipoFactura=factura.tipo; payload.numeroFactura=factura.numero; }
        const result = await llamarAPI({ accion:'actualizarEstadoPresupuestoEmitido', payload });
        if (result && result.ok === false) throw new Error(result.error || result.mensaje || 'No se pudo actualizar.');
        mostrarMensaje(result?.mensaje || '✅ Estado actualizado.', 'exito');
        await cargarHistorialPresupuestosEmitidos();
    } catch(e) {
        mostrarMensaje('❌ ' + (e.message || e), 'error');
        await cargarHistorialPresupuestosEmitidos();
    }
}
function abrirModalFacturaPresupuestoEmitido(id) {
    document.getElementById('_modal-factura-presupuesto')?.remove();
    const modal=document.createElement('div'); modal.id='_modal-factura-presupuesto';
    modal.style.cssText='position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.72);display:flex;align-items:center;justify-content:center;padding:18px;';
    modal.innerHTML=`<section style="width:100%;max-width:440px;background:var(--inf-card,#1e293b);color:var(--inf-text,#f8fafc);border:1px solid var(--inf-border,#475569);border-radius:16px;padding:22px;box-shadow:0 18px 55px #0008;">
      <h3 style="margin:0 0 7px;font-size:18px;">🧾 Confirmar facturación</h3>
      <p style="margin:0 0 16px;color:var(--inf-muted);font-size:12px;line-height:1.5;">Se verificará la factura en Base ARCA por CUIT, importe, tipo y número. Si no coincide, el presupuesto seguirá aprobado.</p>
      <label style="display:block;font-size:12px;font-weight:800;margin-bottom:6px;">Tipo de factura</label>
      <select id="_ppto-tipo-factura" style="width:100%;padding:11px;border-radius:9px;background:var(--inf-input,var(--inf-bg,#111827));color:var(--inf-text);border:1px solid var(--inf-border);margin-bottom:13px;"><option value="A">Factura A</option><option value="B" selected>Factura B</option><option value="C">Factura C</option></select>
      <label style="display:block;font-size:12px;font-weight:800;margin-bottom:6px;">Número de factura</label>
      <input id="_ppto-num-factura" type="text" placeholder="Últimos 4 dígitos (ej.: 1234)" style="width:100%;box-sizing:border-box;padding:11px;border-radius:9px;background:var(--inf-input,var(--inf-bg,#111827));color:var(--inf-text);border:1px solid var(--inf-border);margin-bottom:17px;">
      <div style="display:flex;gap:9px;"><button type="button" onclick="document.getElementById('_modal-factura-presupuesto').remove()" style="flex:1;padding:11px;border-radius:9px;border:1px solid var(--inf-border);background:transparent;color:var(--inf-text);font-weight:800;">Cancelar</button><button type="button" onclick="confirmarFacturaPresupuestoEmitido('${id}')" style="flex:1;padding:11px;border:0;border-radius:9px;background:#16834b;color:white;font-weight:900;">Verificar y facturar</button></div>
    </section>`;
    modal.addEventListener('click',e=>{if(e.target===modal)modal.remove();}); document.body.appendChild(modal);
    document.getElementById('_ppto-num-factura')?.focus();
}
async function confirmarFacturaPresupuestoEmitido(id) {
    const tipo=document.getElementById('_ppto-tipo-factura')?.value||'B';
    const numero=(document.getElementById('_ppto-num-factura')?.value||'').trim();
    if(numero.replace(/\D/g,'').length!==4){mostrarMensaje('Ingresá exactamente los últimos 4 dígitos de la factura.','error');return;}
    document.getElementById('_modal-factura-presupuesto')?.remove();
    await _guardarEstadoPresupuestoEmitido(id,'Facturado','',{tipo,numero});
}
function _abrirModalDestinatariosPresupuesto({cliente, correos, cuit, link, modoFactura=false, id=null, estadoActual=""}) {
    document.getElementById('_modal-mail-presupuesto')?.remove();
    const overlay = document.createElement('div');
    overlay.id = '_modal-mail-presupuesto';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:100001;background:rgba(2,6,23,.76);backdrop-filter:blur(5px);display:flex;align-items:center;justify-content:center;padding:18px;';
    const safe = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const lista = Array.isArray(correos) ? correos : [];
    overlay.innerHTML = `
      <section role="dialog" aria-modal="true" aria-labelledby="_mail-ppto-title" style="width:100%;max-width:540px;background:var(--inf-card,#1e293b);color:var(--inf-text,#f8fafc);border:1px solid var(--inf-border,#475569);border-radius:18px;padding:22px;box-shadow:0 22px 70px #0009;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px;">
          <h3 id="_mail-ppto-title" style="margin:0;font-size:19px;font-weight:900;">✉ Preparar correo</h3>
          <button type="button" id="_mail-ppto-close" aria-label="Cerrar" style="border:0;background:transparent;color:var(--inf-muted,#94a3b8);font-size:24px;cursor:pointer;">×</button>
        </div>
        <p style="margin:0 0 16px;color:var(--inf-muted,#94a3b8);font-size:13px;line-height:1.5;">Elegí o corregí los destinatarios. Se abrirá Gmail con la cuenta empresarial y el mensaje listo para revisar y enviar.</p>
        <label for="_mail-ppto-to" style="display:block;font-size:12px;font-weight:800;margin-bottom:7px;">Para</label>
        <textarea id="_mail-ppto-to" rows="3" placeholder="correo@cliente.com, otro@cliente.com" style="width:100%;box-sizing:border-box;resize:vertical;min-height:76px;padding:12px;border-radius:10px;background:var(--inf-input,var(--inf-bg,#111827));color:var(--inf-text,#f8fafc);border:1px solid var(--inf-border,#475569);font:inherit;font-size:13px;line-height:1.5;">${safe(lista.join(', '))}</textarea>
        <div style="display:flex;align-items:flex-start;gap:9px;margin:12px 0 18px;color:var(--inf-muted,#94a3b8);font-size:12px;line-height:1.45;">
          <input id="_mail-ppto-save" type="checkbox" style="margin-top:2px;accent-color:#2563eb;">
          <label for="_mail-ppto-save">Guardar estos correos en la ficha del cliente para próximas veces (si corresponde).</label>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button type="button" id="_mail-ppto-cancel" style="flex:1;min-width:110px;padding:12px;border-radius:10px;border:1px solid var(--inf-border,#475569);background:transparent;color:var(--inf-text,#f8fafc);font-weight:800;cursor:pointer;">Cancelar</button>
          <button type="button" id="_mail-ppto-open" style="flex:2;min-width:180px;padding:12px;border:0;border-radius:10px;background:#1d4ed8;color:white;font-weight:900;cursor:pointer;">Abrir Gmail ↗</button>
        </div>
        <div style="margin-top:12px;font-size:11px;color:var(--inf-muted,#94a3b8);">Asunto: Presupuesto Support Fitness – ${safe(cliente)}</div>
      </section>`;
    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    overlay.querySelector('#_mail-ppto-close').onclick = close;
    overlay.querySelector('#_mail-ppto-cancel').onclick = close;
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    overlay.querySelector('#_mail-ppto-open').onclick = async () => {
        const raw = overlay.querySelector('#_mail-ppto-to').value;
        const encontrados = raw.match(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+/gi) || [];
        const destinatarios = [...new Set(encontrados.map(x => x.toLowerCase()))];
        if (!destinatarios.length) {
            overlay.querySelector('#_mail-ppto-to').focus();
            mostrarMensaje('Ingresá al menos una dirección de correo válida.', 'error');
            return;
        }
        const guardar = overlay.querySelector('#_mail-ppto-save').checked;
        // Abrir una pestaña dentro del gesto del usuario evita bloqueos del navegador
        // cuando antes de abrir Gmail hay que guardar los destinatarios en Sheets.
        const gmailWindow = window.open('about:blank', '_blank');
        const boton = overlay.querySelector('#_mail-ppto-open');
        boton.disabled = true;
        boton.textContent = guardar ? 'Guardando y abriendo…' : 'Abriendo Gmail…';
        if (guardar) {
            try {
                const guardado = await llamarAPI({accion:'guardarCorreoClientePresupuesto',payload:{cliente,cuit,correo:destinatarios.join(',')}});
                if (guardado && guardado.ok === false) throw new Error(guardado.error || guardado.mensaje || 'No se pudieron guardar los correos.');
            } catch (e) {
                boton.disabled = false;
                boton.textContent = 'Abrir Gmail ↗';
                mostrarMensaje('No se pudieron guardar los correos: ' + (e.message || e), 'error');
                return;
            }
        }
        const asunto = (modoFactura ? 'Factura correspondiente al presupuesto aprobado - ' : 'Presupuesto Support Fitness - ') + cliente;
        // Mensaje de aprobación/facturación acordado para administración.
        const cuerpo = modoFactura
          ? 'Buenas tardes, Señores de administración.\n\nAdjunto la factura por el presupuesto aprobado, así como los datos de la cuenta para realizar la transferencia a la brevedad, con el fin de avanzar en las reparaciones.\n\nLas reparaciones quedarán confirmadas una vez se envíe el comprobante de pago de la factura correspondiente.\n\nPor favor confirmar recepción.\n\n' + (link || '')
          : 'Buenas tardes,\n\nAdjuntamos el presupuesto solicitado para los trabajos y repuestos detallados. Quedamos a la espera de su confirmación.\n\nPuede consultar el PDF desde el siguiente enlace:\n' + (link || '');
        const url = _urlGmail(destinatarios.join(','), asunto, cuerpo);
        if (gmailWindow) { gmailWindow.location.href = url; }
        else { window.open(url, '_blank', 'noopener'); }
        // Gmail no informa al sitio si el usuario finalmente pulsó Enviar.
        // Se ofrece confirmar el envío al regresar, para no marcarlo antes de tiempo.
        boton.disabled = false;
        boton.textContent = '✓ Confirmar que ya envié el correo';
        boton.onclick = async () => {
            if (!id || modoFactura || String(estadoActual).toLowerCase()==='enviado') { close(); mostrarMensaje('Correo preparado. El estado comercial se mantiene sin cambios.','exito'); return; }
            const confirmar = await modalConfirmar({
                titulo: '¿Correo enviado?',
                mensaje: 'Gmail se abrió para que revises y envíes el mensaje. ¿Confirmás que ya lo enviaste?',
                icono: '✉️',
                color: '#16a34a',
                btnOk: 'Sí, confirmar envío',
                btnCancel: 'Todavía no'
            });
            if (!confirmar) return;
            close();
            await _guardarEstadoPresupuestoEmitido(id, 'Enviado', '', null);
        };
        boton.dataset.mailOpened = '1';
    };
    overlay.querySelector('#_mail-ppto-to').focus();
}

async function prepararMailPresupuestoEmitido(id) {
    const row=(window._historialPresupuestosEmitidosRows||[]).find(r=>String(r.id)===String(id));
    if(!row){mostrarMensaje('No se encontró el presupuesto en el historial. Actualizá la lista.','error');return;}
    const encontrados=String(row.correo||'').match(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+/gi)||[];
    const correos=[...new Set(encontrados.map(x=>x.toLowerCase()))];
    _abrirModalDestinatariosPresupuesto({cliente:row.cliente||'Gimnasio',correos,cuit:row.cuit||'',link:row.url||'',id,estadoActual:row.estado||''});
}
async function prepararMailFacturaPresupuestoEmitido(id){
    const row=(window._historialPresupuestosEmitidosRows||[]).find(r=>String(r.id)===String(id));
    if(!row){mostrarMensaje('No se encontró el presupuesto.','error');return;}
    const correos=String(row.correo||'').match(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+/gi)||[];
    _abrirModalDestinatariosPresupuesto({cliente:row.cliente||'Gimnasio',correos:[...new Set(correos.map(x=>x.toLowerCase()))],cuit:row.cuit||'',link:row.url||'',modoFactura:true,id,estadoActual:row.estado||''});
}

window.actualizarEstadoPresupuestoEmitidoUI = actualizarEstadoPresupuestoEmitidoUI;
window.abrirModalFacturaPresupuestoEmitido = abrirModalFacturaPresupuestoEmitido;
window.confirmarFacturaPresupuestoEmitido = confirmarFacturaPresupuestoEmitido;
window.prepararMailPresupuestoEmitido = prepararMailPresupuestoEmitido;
window.prepararMailFacturaPresupuestoEmitido = prepararMailFacturaPresupuestoEmitido;
window.cargarHistorialPresupuestosEmitidos = cargarHistorialPresupuestosEmitidos;

// ════════════════════════════════════════════════════════════════
//  PDF de presupuesto: el backend genera un documento autónomo.
//  No depende de Plantilla_Presupuesto ni de la hoja de reparaciones.
// ════════════════════════════════════════════════════════════════

function abrirVistaPresupuesto(id, btnEl) {
    if (_pdfEnProceso) return;
    _pdfEnProceso = true;
    _mostrarProgressPDF(btnEl);

    const doc = documentosGuardados.find(d => String(d.id) === String(id));
    if (!doc) {
        mostrarMensaje('❌ Documento no encontrado.', 'error');
        _ocultarProgressPDF(btnEl);
        _pdfEnProceso = false;
        return;
    }

    // ── Fecha limpia ─────────────────────────────────────────────
    const fechaLimpia = (() => {
        if (doc.fechaLimpia && doc.fechaLimpia !== 'Sin Fecha') return doc.fechaLimpia;
        const f = String(doc.fecha || '');
        if (!f) return new Date().toLocaleDateString('es-AR');
        if (f.includes('T')) {
            const d = new Date(f);
            return `${String(d.getUTCDate()).padStart(2,'0')}/${String(d.getUTCMonth()+1).padStart(2,'0')}/${d.getUTCFullYear()}`;
        }
        return f;
    })();

    // ── Payload para el backend ──────────────────────────────────
    const payload = {
        id:      String(doc.id || id || ''),
        cliente: doc.cliente  || '',
        cuit:    doc.cuit     || '',
        fecha:   fechaLimpia,
        total:   Number(doc.total) || 0,
        tipoDoc: doc.tipoDoc || "Presupuesto",
        items:   (doc.items || []).map(m => ({
            desc:       m.desc      || '',
            tipo:       m.tipo      || '',
            cant:       Number(m.cant)   || 1,
            precio:     Number(m.precio) || 0,
            iva:        m.iva === 'sin' ? 'sin' : 'con',
            metros:     m.metros     || '',
            terminales: m.terminales || ''
        }))  
    };

    // ── Llamar al backend ────────────────────────────────────────
    mostrarMensaje('⏳ Generando el PDF del presupuesto... puede tardar unos segundos.', 'cargando');

    llamarAPI({ accion: 'actualizarPlantillaYExportarPDF', payload })
        .then(result => {
            if (!result.ok || !result.base64) {
                throw new Error(result.error || 'El backend no devolvió el PDF.');
            }

            // ── Descargar PDF desde base64 ───────────────────────
            const bytes    = atob(result.base64);
            const arr      = new Uint8Array(bytes.length);
            for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
            const blob     = new Blob([arr], { type: 'application/pdf' });
            const url      = URL.createObjectURL(blob);
            const link     = document.createElement('a');
            link.href      = url;
            link.download  = result.nombre || `Presupuesto_${doc.cliente}.pdf`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 30000);

            // Registrar en historial con base64 para preview posterior
            registrarPDFGenerado(doc, result.base64, result.nombre);
            mostrarMensaje(`✅ PDF descargado: ${result.nombre}`, 'exito');
        })
        .catch(err => {
        // [debug removed] console.error('PDF error:', err...)
            mostrarMensaje('❌ Error al generar PDF: ' + err.message, 'error');
        })
        .finally(() => {
            setTimeout(() => _ocultarProgressPDF(btnEl), 600);
        });
}


// ─────────────────────────────────────────────────────────────────
//  📧 PREPARAR MAIL — abre Gmail Compose directamente
//  FIX: usa encodeURIComponent (no URLSearchParams) para evitar
//  que los espacios se conviertan en "+" en Gmail.
//  Templates exactos de Notas_SupportFitness.md
// ─────────────────────────────────────────────────────────────────

// Helper: construye URL de Outlook sin el bug del "+"
/*
function _urlOutlook(to, subject, body) {
    const base = 'https://outlook.live.com/mail/0/deeplink/compose?';
    const q = (to      ? 'to='      + encodeURIComponent(to)      + '&' : '') +
              'subject=' + encodeURIComponent(subject) + '&' +
              'body='    + encodeURIComponent(body);
    return base + q;
}*/

// Abre la ventana de redacción de Gmail con la cuenta empresarial ya elegida
function _urlGmail(to, subject, body) {
    const limpios = String(to || '')
        .replace(/\([^)]*\)/g, '')
        .split(/[,;\/\s]+/)
        .map(e => e.trim())
        .filter(e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
        .filter((e, i, a) => a.indexOf(e) === i)
        .join(',');

    // Abrir directamente el redactor de Gmail, seleccionando la cuenta empresarial.
    // Gmail conserva su firma automática configurada en esa cuenta.
    const base = 'https://mail.google.com/mail/u/0/?authuser=' + encodeURIComponent(SF_GMAIL_CUENTA);
    return base
        + '&view=cm&fs=1'
        + '&to=' + encodeURIComponent(limpios)
        + '&su=' + encodeURIComponent(String(subject || ''))
        + '&body=' + encodeURIComponent(String(body || '').replace(/\n/g, '\r\n'));
}

const _FIRMA = [
    '',
].join('\n');

function prepararMail(id) {
    const doc = documentosGuardados.find(d => String(d.id) === String(id));
    if (!doc) return;

    const cliente = doc.cliente || '—';
    let asunto, cuerpo;

    if (modoApp === 'presupuestos') {
        // REPARACIÓN APROBADA
        asunto = 'Factura Gimnasio - ' + cliente;
        cuerpo = [
            'Buenas tardes, Señores de Administración.',
            '',
            'Adjunto la factura por el presupuesto aprobado, así como los datos de la cuenta para realizar la transferencia a la brevedad, con el fin de avanzar en las reparaciones.',
            '',
            'Las reparaciones quedarán confirmadas una vez se envíe el comprobante de pago de la factura correspondiente.',
            '',
            'Por favor, confirmar recepción.',
            _FIRMA
        ].join('\n');
    } else {
        // REPARACIÓN / OFERTA
        asunto = 'Presupuesto Support Fitness - ' + cliente;
        cuerpo = [
            'Buenas tardes, Señores de administración.',
            '',
            'Adjunto presupuesto solicitado para realizar la reparación en el gimnasio. Esperamos su confirmación para hacerle su factura correspondiente.',
            '',
            'Por favor, confirmar recepción.',
            _FIRMA
        ].join('\n');
    }

    window.open(_urlGmail('', asunto, cuerpo), '_blank');
}



// ─────────────────────────────────────────────────────────────────
// 🔥 NUEVO CAMBIO DE ESTADO (Actualización Inmediata y Silenciosa) 🔥
// ─────────────────────────────────────────────────────────────────
let tempDocParaFactura = null;

async function cambiarEstado(id, nuevoValor, tipoCambiado) {
    const doc = documentosGuardados.find(i => i.id === id);
    if (!doc) return;
    // Foto del estado anterior: si el guardado falla, se vuelve a esto
    const previo = { estado: doc.estado, pagado: doc.pagado, numFactura: doc.numFactura, tipoDoc: doc.tipoDoc };
    
    if (tipoCambiado === 'estado') {
        if (nuevoValor === 'Anulado') {
            const ok = await modalConfirmar({
                titulo: '¿Anular este documento?',
                mensaje: `${doc.cliente}\n${doc.numFactura || ''}\nQuedará marcado como Anulado.`,
                icono: '🚫', color: '#d93025', btnOk: 'Anular', btnCancel: 'Cancelar'
            });
            if (!ok) { refrescarListaQuieto(); return; }
            doc.estado = 'Anulado';
        } else if ((nuevoValor === 'Facturado / Aprobado' || nuevoValor === 'Facturado')
                   && !(doc.numFactura && !/anulad/i.test(doc.numFactura))) {
            tempDocParaFactura = { id: id, nuevoValor: nuevoValor, previo: previo };
            document.getElementById('input-modal-factura').value = ""; 
            const modal = document.getElementById('modalFactura');
            modal.style.display = 'flex';
            setTimeout(() => modal.classList.add('mostrar'), 10);
            return; 
        } else {
            doc.estado = nuevoValor; 
        }
        
        // 🔥 ACTUALIZACIÓN INMEDIATA SIN BLOQUEAR PANTALLA 🔥
        refrescarListaQuieto();
        ejecutarGuardadoDeEstado(doc, true, previo); // Guardado fantasma en Google
        return;
    }
    
    if (tipoCambiado === 'pagado') {
        doc.pagado = nuevoValor;
        // 🔥 ACTUALIZACIÓN INMEDIATA SIN BLOQUEAR PANTALLA 🔥
        refrescarListaQuieto();
        ejecutarGuardadoDeEstado(doc, true, previo); // Guardado fantasma en Google
        return;
    }
    
    // 🔥 CAMBIO DE TIPO: se actualiza etiqueta, contadores y filtros al instante, sin mover la lista 🔥
    if (tipoCambiado === 'tipoDoc') {
        doc.tipoDoc = nuevoValor;
        doc._tipo = clasificarDocumento(doc); 
        refrescarListaQuieto();
        ejecutarGuardadoDeEstado(doc, true, previo);
        return;
    }
}

// Función que se ejecuta si tocás "Guardar" en el cartel de la Factura
function confirmarModalFactura() {
    let inputFact = document.getElementById('input-modal-factura').value.trim();
    let tipoFact = document.getElementById('tipo-modal-factura').value; // 🔥 Capturamos si es A, B o NC
    
    if (!inputFact) {
        mostrarMensaje('⚠️ Debes ingresar el Nº de Factura.', 'error');
        return;
    }

    // Nos quedamos solo con los últimos 4 dígitos
    inputFact = inputFact.slice(-4);
    
    // 🔥 MAGIA: Armamos el código idéntico al de ARCA (Ej: "B-1234" o "NC A-1234") 🔥
    let facturaFinal = `${tipoFact}-${inputFact}`;

    const doc = documentosGuardados.find(i => i.id === tempDocParaFactura.id);
    if (!doc) return;
    
    const previoFact = tempDocParaFactura.previo || { estado: doc.estado, pagado: doc.pagado, numFactura: doc.numFactura, tipoDoc: doc.tipoDoc };
    doc.estado = tempDocParaFactura.nuevoValor;
    doc.numFactura = facturaFinal; // Guardamos con el nuevo formato seguro
    
    const modal = document.getElementById('modalFactura');
    modal.classList.remove('mostrar');
    setTimeout(() => { modal.style.display = 'none'; tempDocParaFactura = null; }, 300);
    
    // 🔥 Se ve YA en la lista; el guardado en Google corre en segundo plano 🔥
    refrescarListaQuieto();
    ejecutarGuardadoDeEstado(doc, true, previoFact);
}

// Función que se ejecuta si tocás "Cancelar"
function cerrarModalFactura() {
    const modal = document.getElementById('modalFactura');
    modal.classList.remove('mostrar');
    setTimeout(() => { modal.style.display = 'none'; tempDocParaFactura = null; }, 300);
    
    // MAGIA: Como canceló, repintamos la pantalla para que el selector vuelva a su estado anterior ("Pendiente" o el que haya tenido) y no quede como "Facturado" por error.
    refrescarListaQuieto();
}

async function ejecutarGuardadoDeEstado(doc, silencioso = false, previo = null) {
    mostrarMensaje('Actualizando base de datos...', 'cargando');
    try {
        await llamarAPI({ accion: "guardarDocumentoBD", payload: { hoja: HOJA_PRESUPUESTOS, datos: doc } });
        mostrarMensaje('✅ Actualizado.', 'exito');
        
        // 🔥 Si NO es silencioso, repinta todo. Si ES silencioso, no hace nada visualmente 🔥
        if (!silencioso) {
            refrescarListaQuieto(); 
        }
    } catch (e) { 
        // Si no se pudo guardar, se vuelve a lo de antes para que la pantalla no mienta
        if (previo) {
            Object.assign(doc, previo);
            doc._tipo = clasificarDocumento(doc);
            refrescarListaQuieto();
            mostrarMensaje('❌ No se pudo guardar, se restauró el valor anterior. Revisá la conexión.', 'error');
        } else {
            mostrarMensaje('❌ Error.', 'error'); 
        }
    }
}

function editarDocumento(id) {
    const doc = documentosGuardados.find(i => i.id === id);
    if (!doc) return;

    idEditando = doc.id;
    window._volverA = { id: doc.id, scrollY: window.scrollY };       // para volver al mismo lugar al guardar
    document.getElementById('input-gym').value = doc.cliente;
    
    // 🔥 CARGAR CUIT SI EXISTE 🔥
    if (document.getElementById('input-cuit')) {
        document.getElementById('input-cuit').value = doc.cuit || "";
    }
    
    if (modoApp === 'ofertas') {
        document.getElementById('informe-frecuencia').value = doc.atributoExtra;
    } else {
        document.getElementById('input-fecha-presup').value = limpiarFecha(doc.fecha);
    }
    
    document.getElementById('lista-maquinas-dom').innerHTML = '';
    doc.items.forEach(m => {
        agregarItem(m.tipo, m.desc, m.cant, m.precio, m.metros, m.terminales);
        const ultimo = document.querySelector('#lista-maquinas-dom .maquina-item:last-child');
        const selIva = ultimo?.querySelector('.maq-iva-modo');
        if (selIva) selIva.value = m.iva === 'sin' ? 'sin' : 'con';
    });
    if (typeof calcularTotal === 'function') calcularTotal();
    // RESTAURAMOS EL TOTAL ORIGINAL POR SI HABÍA SIDO MODIFICADO A MANO
    document.getElementById('input-total-manual').value = doc.total;
    switchTab('crear');
    document.getElementById('titulo-form').innerText = modoApp === 'ofertas' ? "✏️ Modificando Oferta" : "✏️ Modificando Presupuesto";
}

// ════════════════════════════════════════════════════════════════
//  🎨 SISTEMA DE MODALES PERSONALIZADOS
//  Reemplaza confirm(), alert() y prompt() del navegador por modales
//  con el diseño del sistema — sin el popup feo del sistema operativo.
// ════════════════════════════════════════════════════════════════

// ── Modal de confirmación (reemplaza confirm()) ──────────────────
// Uso: const ok = await modalConfirmar({ titulo, mensaje, btnOk, btnCancel, icono, color })
function modalConfirmar({ titulo = '¿Confirmar acción?', mensaje = '', btnOk = 'Confirmar',
                           btnCancel = 'Cancelar', icono = '❓', color = '#1a73e8' } = {}) {
    return new Promise(resolve => {
        // Crear o reutilizar el modal
        let overlay = document.getElementById('_modal-confirmar-custom');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = '_modal-confirmar-custom';
            overlay.style.cssText = `
                display:none; position:fixed; inset:0; z-index:100020;
                background:rgba(0,0,0,0.55); align-items:center; justify-content:center;
                padding:20px; backdrop-filter:blur(3px); animation:fadeIn 0.15s ease;`;
            overlay.innerHTML = `
                <div id="_mc-box" style="
                    background:var(--inf-card,white); border-radius:20px;
                    padding:30px 26px 24px; max-width:380px; width:100%;
                    box-shadow:0 20px 60px rgba(0,0,0,0.3); animation:scaleIn 0.2s cubic-bezier(0.34,1.4,0.64,1);
                    border:1px solid var(--inf-border,rgba(0,0,0,0.07));">
                    <div id="_mc-icon" style="font-size:40px; text-align:center; margin-bottom:12px;"></div>
                    <div id="_mc-titulo" style="font-size:18px; font-weight:900; text-align:center;
                         margin-bottom:8px; color:var(--inf-text,#1d2939);"></div>
                    <div id="_mc-msg" style="font-size:14px; color:var(--inf-sub,#475467); text-align:center;
                         line-height:1.6; margin-bottom:22px; white-space:pre-wrap;"></div>
                    <div style="display:flex; gap:10px;">
                        <button id="_mc-btn-cancel"
                            style="flex:1; padding:13px; border-radius:10px; border:1.5px solid var(--inf-border,#e0e0e0);
                                   background:var(--inf-card,white); color:var(--inf-sub,#475467);
                                   font-size:14px; font-weight:800; cursor:pointer; transition:all 0.2s;"></button>
                        <button id="_mc-btn-ok"
                            style="flex:1; padding:13px; border-radius:10px; border:none;
                                   font-size:14px; font-weight:900; cursor:pointer; transition:all 0.2s;
                                   box-shadow:0 4px 14px rgba(0,0,0,0.2);"></button>
                    </div>
                </div>`;
            document.body.appendChild(overlay);
        }

        // Poblar contenido
        document.getElementById('_mc-icon').innerText   = icono;
        document.getElementById('_mc-titulo').innerText = titulo;
        document.getElementById('_mc-msg').innerText    = mensaje;

        const btnOkEl = document.getElementById('_mc-btn-ok');
        const btnCnEl = document.getElementById('_mc-btn-cancel');
        btnOkEl.innerText = btnOk;
        btnCnEl.innerText = btnCancel;
        btnOkEl.style.background = color;
        btnOkEl.style.color      = 'white';
        document.getElementById('_mc-titulo').style.color = color;

        overlay.style.zIndex = '100020';
        overlay.style.display = 'flex';
        setTimeout(() => btnOkEl.focus(), 50);

        // Handlers
        const cleanup = (val) => {
            overlay.style.display = 'none';
            btnOkEl.onclick = null;
            btnCnEl.onclick = null;
            overlay.onclick = null;
            resolve(val);
        };
        btnOkEl.onclick = () => cleanup(true);
        btnCnEl.onclick = () => cleanup(false);
        overlay.onclick = (e) => { if (e.target === overlay) cleanup(false); };
    });
}

// ── Modal de alerta/aviso (reemplaza alert()) ────────────────────
// Uso: await modalAviso({ titulo, mensaje, icono, color })
function modalAviso({ titulo = 'Aviso', mensaje = '', icono = 'ℹ️',
                       color = '#1a73e8', btnOk = 'Entendido' } = {}) {
    return modalConfirmar({ titulo, mensaje, icono, color, btnOk, btnCancel: '' })
        .then(() => {});  // ignora el resultado, siempre resolve
}

// Sobrescribir el botón de borrar historial para que use el modal propio
function borrarHistorialPDFs() {
    modalConfirmar({
        titulo:    '¿Borrar historial?',
        mensaje:   'Se eliminarán todos los PDFs guardados en este dispositivo.\nEsta acción no se puede deshacer.',
        icono:     '🗑️',
        color:     '#d93025',
        btnOk:     'Borrar todo',
        btnCancel: 'Cancelar'
    }).then(ok => {
        if (!ok) return;
        localStorage.removeItem('historial_pdfs');
        const lista = document.getElementById('lista-historial-pdfs');
        if (lista) lista.innerHTML = `
            <div style="text-align:center; padding:40px 20px; color:var(--inf-muted);">
                <div class="inf-empty__icon">📭</div>
                <div style="font-weight:700;">Historial borrado.</div>
            </div>`;
    });
}

// Abre el modal personalizado en lugar del confirm() del navegador
function eliminarDocumento(id) {
    idAEliminar = id;
    const modal = document.getElementById('modalConfirmacion');
    modal.style.display = 'flex';
    setTimeout(() => modal.classList.add('mostrar'), 10);

    // Configuramos el botón de confirmación para que ejecute la acción
    document.getElementById('btn-confirmar-borrado').onclick = ejecutarEliminacionReal;
}

function cerrarModalConfirmacion() {
    const modal = document.getElementById('modalConfirmacion');
    modal.classList.remove('mostrar');
    setTimeout(() => { modal.style.display = 'none'; idAEliminar = null; }, 300);
}

// Esta es la función que realmente borra los datos en la nube
async function ejecutarEliminacionReal() {
    if (!idAEliminar) return;
    
    const idLocal = idAEliminar;
    cerrarModalConfirmacion();
    
    mostrarMensaje('Eliminando de la nube... 🗑️', 'cargando');
    const hojaReq = modoApp === 'ofertas' ? HOJA_OFERTAS : HOJA_PRESUPUESTOS;
    
    try {
        await llamarAPI({ accion: "eliminarDocumentoBD", payload: { hoja: hojaReq, id: idLocal } });
        // Recargamos la lista
        documentosGuardados = documentosGuardados.filter(doc => doc.id !== idLocal);
        if (window._docsPorHoja && window._docsPorHoja[hojaReq]) window._docsPorHoja[hojaReq] = documentosGuardados;
        refrescarListaQuieto();
        mostrarMensaje('✅ Documento eliminado con éxito.', 'exito');
    } catch (e) {
        mostrarMensaje('❌ Error al eliminar. Intente de nuevo.', 'error');
    }
}

function mostrarMensaje(texto, tipo) {
    const status = document.getElementById('status-informe');
    status.style.display = 'block';
    status.innerText = texto;
    if (tipo === 'exito') {
        status.style.background = '#e6f4ea'; status.style.color = '#0b7a42'; status.style.border = '1px solid #a8d5b5';
    } else if (tipo === 'cargando') {
        status.style.background = '#e8f0fe'; status.style.color = '#1a73e8'; status.style.border = '1px solid #aecbfa';
    } else {
        status.style.background = '#fce8e6'; status.style.color = '#d93025'; status.style.border = '1px solid #f28b82';
    }
    if(tipo !== 'cargando') setTimeout(() => { status.style.display = 'none'; }, 3000);
}
// 1. Abre la ventana emergente al tocar el botón violeta
function ejecutarSincronizacionARCA() {
    const modal = document.getElementById('modalArca');
    modal.style.display = 'flex';
    setTimeout(() => modal.classList.add('mostrar'), 10);
}

// 2. Cierra la ventana si te arrepentís
function cerrarModalArca() {
    const modal = document.getElementById('modalArca');
    modal.classList.remove('mostrar');
    setTimeout(() => { modal.style.display = 'none'; }, 300);
}

// 3. Ejecuta la magia si tocás "Sincronizar" en la ventanita
async function confirmarSincronizacionARCA() {
    cerrarModalArca();
    mostrarMensaje('Analizando base de datos de AFIP... ⏳', 'cargando');
    
    // Apagamos el botón violeta para evitar dobles clics
    const btnArca = document.querySelector('#arca-container .btn-submit');
    if (btnArca) {
        btnArca.disabled = true;
        btnArca.style.opacity = '0.5';
    }
    
    try {
        const respuesta = await llamarAPI({ accion: "sincronizarConBaseARCA" }, 120000);
        mostrarMensaje('🚀 ' + respuesta, 'exito');
        await obtenerYRenderizarCreados(true);
        if (/para revisar/.test(String(respuesta))) abrirRevisionNC();
    } catch (e) {
        mostrarMensaje('❌ Error: ' + e.message, 'error');
    } finally {
        // Prendemos el botón nuevamente cuando termina
        if (btnArca) {
            btnArca.disabled = false;
            btnArca.style.opacity = '1';
        }
    }
}

function setSectorAbono(sec) { sectorAbonoActual = sec; renderizarAbonos(); }

// ════════════════════════════════════════════════════════════════
//  FIX 3: Vincular ARCA desde la pestaña Presupuestar
//  Marca las facturas en documentosGuardados cruzando por CUIT+importe
//  con lo que devuelve sincronizarConBaseARCA (mismo algoritmo del backend).
// ════════════════════════════════════════════════════════════════
async function vincularARCADesdePresupuestar() {
    const btn = document.getElementById('btn-vincular-arca-presup');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ Vinculando...'; }
    mostrarMensaje('Analizando ARCA para presupuestos... ⏳', 'cargando');
    try {
        const respuesta = await llamarAPI({ accion: 'sincronizarConBaseARCA' }, 120000);
        mostrarMensaje('🚀 ' + respuesta, 'exito');
        // Recargar documentos para reflejar facturas vinculadas
        await obtenerYRenderizarCreados(true);
        if (/para revisar/.test(String(respuesta))) abrirRevisionNC();
    } catch(e) {
        mostrarMensaje('❌ Error: ' + e.message, 'error');
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = '🔗 Vincular ARCA'; }
    }
}

// ════════════════════════════════════════════════════════════════
//  📋 PDF LISTA MENSUAL — Control de facturas en papel
// ════════════════════════════════════════════════════════════════

function generarPDFListaMensual() {
    let modal = document.getElementById('_modal-lista-pdf');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = '_modal-lista-pdf';
        modal.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;padding:20px;backdrop-filter:blur(4px);';

        const hoy = new Date();
        const y = hoy.getFullYear(), m = String(hoy.getMonth()+1).padStart(2,'0');
        const primerDia = `${y}-${m}-01`;
        const ultimoDia = new Date(y, hoy.getMonth()+1, 0);
        const lastStr   = `${y}-${m}-${String(ultimoDia.getDate()).padStart(2,'0')}`;

        // 🔥 OBTENER GIMNASIOS LIMPIOS PARA EL BUSCADOR 🔥
        let clientesUnicos = [];
        if (typeof documentosGuardados !== 'undefined') {
            clientesUnicos = [...new Set(documentosGuardados
                .map(d => (d.cliente || '').trim())
                .filter(c => c && !c.toUpperCase().includes('IMPORTADO') && !c.toUpperCase().includes('ARCA') && !c.toUpperCase().includes('⚠️'))
            )].sort((a,b) => a.localeCompare(b));
        }

        modal.innerHTML = `
        <div style="background:var(--inf-card,#1a1f2e);border-radius:18px;width:100%;max-width:440px;
                    border:1px solid rgba(255,255,255,0.1);padding:28px 24px;box-shadow:0 20px 60px rgba(0,0,0,0.5);max-height:95vh;overflow-y:auto;">
            <div style="font-size:18px;font-weight:900;color:var(--inf-text,#e2e8f0);margin-bottom:6px;">📋 Reportes PDF v2.1</div>
            <div style="font-size:12px;color:var(--inf-sub,#94a3b8);margin-bottom:20px;">Configuración de impresión y auditoría</div>

            <label style="font-size:11px;font-weight:800;color:var(--inf-sub,#94a3b8);text-transform:uppercase;letter-spacing:0.4px;display:block;margin-bottom:6px;">Formato del Reporte</label>
            <select id="_lpdf-formato-reporte" 
                    onchange="const fmt=this.value; document.getElementById('_lpdf-contenedor-columnas').style.display=(fmt==='control'?'block':'none'); _lpdfActualizarPreview();"
                    style="width:100%; padding:10px; border-radius:8px; border:1.5px solid rgba(255,255,255,0.1);
                           background:#1e293b; color:white; font-size:13px; font-weight:700; margin-bottom:16px; box-sizing:border-box; cursor:pointer; outline:none;">
                <option value="control">📊 Control de Facturación (Tabla Completa)</option>
                <option value="clientes">🔤 Lista de Clientes y CUIT (Orden Alfabético)</option>
            </select>

            <label style="font-size:11px;font-weight:800;color:var(--inf-sub,#94a3b8);text-transform:uppercase;letter-spacing:0.4px;display:block;margin-bottom:6px;">Buscar Gimnasio</label>
            <input type="text" id="_lpdf-filtro-cliente" list="_lpdf-lista-gimnasios" 
                   placeholder="🔍 Escribí para buscar (Dejá vacío para Todos)"
                   oninput="_lpdfActualizarPreview()"
                   style="width:100%; padding:10px; border-radius:8px; border:1.5px solid rgba(255,255,255,0.1);
                          background:rgba(255,255,255,0.04); color:#60a5fa; font-size:13px; font-weight:800; margin-bottom:16px; box-sizing:border-box; outline:none;">
            <datalist id="_lpdf-lista-gimnasios">
                ${clientesUnicos.map(c => `<option value="${c}">`).join('')}
            </datalist>

            <label style="font-size:11px;font-weight:800;color:var(--inf-sub,#94a3b8);text-transform:uppercase;letter-spacing:0.4px;display:block;margin-bottom:6px;">Accesibilidad Visual</label>
            <div style="background:rgba(255,255,255,0.04); padding:10px 12px; border-radius:8px; border:1px dashed rgba(255,255,255,0.15); margin-bottom:16px;">
                <label style="display:flex; align-items:center; gap:8px; font-size:13px; color:white; font-weight:700; cursor:pointer;">
                    <input type="checkbox" id="_lpdf-fuente-grande" style="width:18px; height:18px; accent-color:#7c3aed;">
                    🔎 Agrandar texto para fácil lectura
                </label>
            </div>

            <div id="_lpdf-contenedor-columnas" style="display: block; margin-bottom: 16px;">
                <label style="font-size:11px;font-weight:800;color:var(--inf-sub,#94a3b8);text-transform:uppercase;letter-spacing:0.4px;display:block;margin-bottom:6px;">COLUMNAS DE ESTADO (en papel)</label>
                <div style="display:flex;gap:12px;flex-wrap:wrap;background:rgba(255,255,255,0.02);padding:10px;border-radius:8px;border:1px solid rgba(255,255,255,0.06);">
                    ${[['Pagado','#22c55e'],['Adeuda','#f87171'],['Reclamo','#fb923c']].map(([l,c]) =>
                        `<label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--inf-text,#e2e8f0);cursor:pointer;">
                            <input type="checkbox" id="_lpdf-col-${l.toLowerCase()}" checked
                                style="accent-color:${c};width:16px;height:16px;"> ${l}
                        </label>`
                    ).join('')}
                </div>
            </div>

            <label style="font-size:11px;font-weight:800;color:var(--inf-sub,#94a3b8);text-transform:uppercase;letter-spacing:0.4px;display:block;margin-bottom:6px;">RANGO DE FECHAS</label>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:16px;">
                <div>
                    <div style="font-size:10px;color:var(--inf-muted,#6b7db3);margin-bottom:4px;">Desde</div>
                    <input type="date" id="_lpdf-desde" value="${primerDia}"
                        style="width:100%;padding:10px;border-radius:8px;border:1.5px solid rgba(255,255,255,0.1);
                               background:rgba(255,255,255,0.06);color:var(--inf-text,#e2e8f0);font-size:13px;box-sizing:border-box; outline:none;">
                </div>
                <div>
                    <div style="font-size:10px;color:var(--inf-muted,#6b7db3);margin-bottom:4px;">Hasta</div>
                    <input type="date" id="_lpdf-hasta" value="${lastStr}"
                        style="width:100%;padding:10px;border-radius:8px;border:1.5px solid rgba(255,255,255,0.1);
                               background:rgba(255,255,255,0.06);color:var(--inf-text,#e2e8f0);font-size:13px;box-sizing:border-box; outline:none;">
                </div>
            </div>

            <label style="font-size:11px;font-weight:800;color:var(--inf-sub,#94a3b8);text-transform:uppercase;letter-spacing:0.4px;display:block;margin-bottom:6px;">FILTRAR POR TIPO</label>
            <div style="display:flex;gap:8px;margin-bottom:20px;flex-wrap:wrap;">
                ${[['todos','Todos','#1a73e8'],['abono','Abonos','#60a5fa'],['reparacion','Reparaciones','#4ade80']].map(([v,l,c]) =>
                    `<button data-tipo="${v}" onclick="_lpdfSetTipo(this,'${v}')"
                        style="padding:6px 12px;border-radius:8px;border:1.5px solid ${c};
                               background:${v==='todos'?c:'transparent'};color:${v==='todos'?'white':c};
                               font-size:12px;font-weight:700;cursor:pointer;">
                        ${l}
                    </button>`
                ).join('')}
            </div>

            <label style="font-size:11px;font-weight:800;color:var(--inf-sub,#94a3b8);text-transform:uppercase;letter-spacing:0.4px;display:block;margin-bottom:6px;">FILTRAR POR CLIENTE</label>
            <div style="display:flex;gap:8px;margin-bottom:20px;flex-wrap:wrap;">
                ${[['todos','Todos','#1a73e8'],['abonados','Abonados','#60a5fa'],['noabonados','No abonados','#fb923c']].map(([v,l,c]) =>
                    `<button data-cli="${v}" onclick="_lpdfSetCliente('${v}')"
                        style="padding:6px 12px;border-radius:8px;border:1.5px solid ${c};
                               background:${v==='todos'?c:'transparent'};color:${v==='todos'?'white':c};
                               font-size:12px;font-weight:700;cursor:pointer;">
                        ${l}
                    </button>`
                ).join('')}
            </div>

            <div id="_lpdf-preview" style="font-size:12px;color:var(--inf-muted,#94a3b8);margin-bottom:18px;padding:8px 12px;
                background:rgba(255,255,255,0.04);border-radius:8px;border:1px solid rgba(255,255,255,0.06);">
                Calculando...
            </div>

            <div style="display:flex;gap:10px;">
                <button onclick="document.getElementById('_modal-lista-pdf').remove()"
                    style="flex:1;padding:12px;border-radius:10px;border:1px solid rgba(255,255,255,0.1);
                           background:rgba(255,255,255,0.04);color:var(--inf-sub,#94a3b8);font-weight:700;cursor:pointer;">
                    Cancelar
                </button>
                <button onclick="_generarListaPDFEjecutar()"
                    style="flex:1;padding:12px;border-radius:10px;border:none;font-weight:900;cursor:pointer;
                           background:linear-gradient(135deg,#7c3aed,#4c1d95);color:white;font-size:14px;">
                    📄 Generar PDF
                </button>
            </div>
        </div>`;

        modal.addEventListener('click', function(e) { if (e.target === modal) modal.remove(); });
        document.body.appendChild(modal);
    }

    window._lpdfTipoActual = 'todos';
    window._lpdfClienteActual = 'todos';
    _lpdfActualizarPreview();

    ['_lpdf-desde','_lpdf-hasta'].forEach(function(id) {
        const el = document.getElementById(id);
        if (el) el.addEventListener('change', _lpdfActualizarPreview);
    });
}

window._lpdfTipoActual = 'todos';

function _lpdfSetTipo(btn, tipo) {
    window._lpdfTipoActual = tipo;
    document.querySelectorAll('[data-tipo]').forEach(function(b) {
        const t = b.dataset.tipo;
        const colors = {todos:'#1a73e8',abono:'#60a5fa',reparacion:'#4ade80',presup_enviado:'#c084fc'};
        const c = colors[t] || '#1a73e8';
        b.style.background = t === tipo ? c : 'transparent';
        b.style.color      = t === tipo ? 'white' : c;
    });
    _lpdfActualizarPreview();
}

window._lpdfClienteActual = 'todos';

function _lpdfSetCliente(valor) {
    window._lpdfClienteActual = valor;
    document.querySelectorAll('[data-cli]').forEach(function(b) {
        const colors = {todos:'#1a73e8', abonados:'#60a5fa', noabonados:'#fb923c'};
        const c = colors[b.dataset.cli] || '#1a73e8';
        b.style.background = b.dataset.cli === valor ? c : 'transparent';
        b.style.color      = b.dataset.cli === valor ? 'white' : c;
    });
    _lpdfActualizarPreview();
}

// Un cliente es "abonado" si su CUIT (o, si la factura no tiene CUIT, su nombre) está en la hoja Base Abonos
function _lpdfCrearEsAbonado() {
    const norm = function(s) {
        return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
    };
    const cuits = new Set();
    const nombres = new Set();
    (window.listaAbonosBase || []).forEach(function(a) {
        const c = String(a.cuit || '').replace(/\D/g, '');
        if (c.length >= 8) cuits.add(c);
        const n = norm(a.gym);
        if (n) nombres.add(n);
    });
    return function(doc) {
        const c = String(doc.cuit || '').replace(/\D/g, '');
        if (c.length >= 8 && cuits.has(c)) return true;
        return nombres.has(norm(doc.cliente));
    };
}

function _lpdfFiltrarDocs() {
    const desde = document.getElementById('_lpdf-desde')?.value;
    const hasta = document.getElementById('_lpdf-hasta')?.value;
    const tipo  = window._lpdfTipoActual || 'todos';
    const filtroCliente = window._lpdfClienteActual || 'todos';
    const esAbonado = filtroCliente === 'todos' ? null : _lpdfCrearEsAbonado();
    
    // 🔥 CAPTURA EL TEXTO MIENTRAS ESCRIBÍS 🔥
    const textoBuscado = (document.getElementById('_lpdf-filtro-cliente')?.value || '').toLowerCase().trim();

    if (!Array.isArray(documentosGuardados) || !documentosGuardados.length) return [];

    return documentosGuardados.filter(function(doc) {
        const f  = (doc.fechaLimpia || doc.fecha || '').split('/');
        let fecha;
        if (f.length === 3) fecha = `${f[2]}-${f[1]}-${f[0]}`;
        else fecha = String(doc.fecha || '').slice(0,10);
        
        if (desde && fecha < desde) return false;
        if (hasta && fecha > hasta) return false;
        if (tipo !== 'todos' && doc._tipo !== tipo) return false;
        if (esAbonado) {
            const abonado = esAbonado(doc);
            if (filtroCliente === 'abonados' && !abonado) return false;
            if (filtroCliente === 'noabonados' && abonado) return false;
        }
        
        // 🔥 FILTRO INTELIGENTE TIPO GOOGLE 🔥
        if (textoBuscado) {
            const nombreGym = String(doc.cliente || '').toLowerCase();
            if (!nombreGym.includes(textoBuscado)) return false; 
        }

        return true;
    }).sort(function(a, b) {
        const fa = (a.fechaLimpia || '').split('/').reverse().join('');
        const fb = (b.fechaLimpia || '').split('/').reverse().join('');
        const comparacionFecha = fb.localeCompare(fa);
        if (comparacionFecha !== 0) return comparacionFecha;
        
        const factA = String(a.numFactura || '').trim();
        const factB = String(b.numFactura || '').trim();
        return factB.localeCompare(factA);
    });
}

function _lpdfActualizarPreview() {
    const docs = _lpdfFiltrarDocs();
    const el   = document.getElementById('_lpdf-preview');
    if (el) {
        const vigentes = docs.filter(function(d) { return !_esAnulado(d); });
        const nAnul = docs.length - vigentes.length;
        const total = vigentes.reduce(function(s, d) { return s + Number(d.total || 0); }, 0);
        el.innerHTML = `<strong>${vigentes.length} facturas</strong>${nAnul ? ` (+${nAnul} anulada${nAnul>1?'s':''}, no suman)` : ''} encontradas (${vigentes.filter(d => String(d.pagado||'').trim().toLowerCase()==='pagado').length} pagadas) · Total: <strong style="color:#60a5fa;">$${Math.round(total).toLocaleString('es-AR')}</strong>`;
    }
}

async function _generarListaPDFEjecutar() {
    let docs = _lpdfFiltrarDocs();

    if (!docs.length) { 
        mostrarMensaje('No hay documentos que coincidan con la búsqueda o filtros.', 'error'); 
        return; 
    }

    const desde = document.getElementById('_lpdf-desde')?.value || '';
    const hasta = document.getElementById('_lpdf-hasta')?.value || '';
    const formatoReporte = document.getElementById('_lpdf-formato-reporte')?.value || 'control';
    const fuenteGrande   = document.getElementById('_lpdf-fuente-grande')?.checked;
    const colPagado   = document.getElementById('_lpdf-col-pagado')?.checked;
    const colAdeuda   = document.getElementById('_lpdf-col-adeuda')?.checked;
    const colReclamo  = document.getElementById('_lpdf-col-reclamo')?.checked;
    
    // Captura para el cartel superior del PDF
    const textoBuscado = document.getElementById('_lpdf-filtro-cliente')?.value.trim();
    const _etqCliente = { abonados: 'Solo abonados', noabonados: 'Solo no abonados' }[window._lpdfClienteActual];
    const subTituloCliente = (textoBuscado ? `Filtro: "${textoBuscado}"` : 'Todos los Gimnasios') + (_etqCliente ? ' · ' + _etqCliente : '');
    
    document.getElementById('_modal-lista-pdf')?.remove();
    mostrarMensaje('⏳ Generando PDF...', 'cargando');

    const szBody    = fuenteGrande ? '15px' : '11px';
    const szHead    = fuenteGrande ? '14px' : '10px';
    const szTitle   = fuenteGrande ? '25px' : '20px';
    const szSub     = fuenteGrande ? '15px' : '12px';
    const szMeta    = fuenteGrande ? '13px' : '9px';
    const paddingTd = fuenteGrande ? '12px 10px' : '7px 8px';

    let tablaHTML = '';

    if (formatoReporte === 'clientes') {
        let clientesLimpios = [];
        let registradosVistos = new Set();

        docs.forEach(doc => {
            if (_esAnulado(doc)) return;   // una factura anulada no representa al cliente
            const nombreDoc = String(doc.cliente || "").trim();
            const nombreUpper = nombreDoc.toUpperCase();
            const cuitDoc = String(doc.cuit || "").replace(/\D/g, "");

            if (!nombreDoc || nombreUpper.includes("IMPORTADO") || nombreUpper.includes("ARCA") || nombreUpper.includes("⚠️")) return;

            const claveUnica = cuitDoc || nombreUpper;
            if (!registradosVistos.has(claveUnica)) {
                registradosVistos.add(claveUnica);
                clientesLimpios.push(doc);
            }
        });

        docs = clientesLimpios;
        docs.sort((a, b) => (a.cliente || '').localeCompare(b.cliente || ''));

        tablaHTML = `
        <table>
            <thead>
                <tr>
                    <th style="width:40px; text-align:center; font-size:${szHead}; padding:${paddingTd};">#</th>
                    <th style="font-size:${szHead}; padding:${paddingTd};">Cliente / Gimnasio</th>
                    <th style="width:160px; font-size:${szHead}; padding:${paddingTd};">CUIT</th>
                    <th style="width:100px; text-align:center; font-size:${szHead}; padding:${paddingTd};">Tipo Factura</th>
                    <th style="width:130px; text-align:center; font-size:${szHead}; padding:${paddingTd};">Última Factura</th>
                </tr>
            </thead>
            <tbody>
                ${docs.map((doc, i) => {
                    const bgRow = i % 2 === 0 ? '#ffffff' : '#f8f9fc';
                    const factNum = String(doc.numFactura || '—');
                    let tipoLetra = 'B';
                    if (factNum.toUpperCase().includes('A')) tipoLetra = 'A';
                    else if (factNum.toUpperCase().includes('NC')) tipoLetra = 'NC';

                    return `
                    <tr style="background:${bgRow};">
                        <td style="padding:${paddingTd}; font-size:${szBody}; color:#6b7280; text-align:center; border-bottom:1px solid #e5e7eb;">${i+1}</td>
                        <td style="padding:${paddingTd}; font-size:${szBody}; font-weight:700; color:#111827; border-bottom:1px solid #e5e7eb;">${doc.cliente || '—'}</td>
                        <td style="padding:${paddingTd}; font-size:${szBody}; font-weight:700; color:#475467; border-bottom:1px solid #e5e7eb;">${doc.cuit || '—'}</td>
                        <td style="padding:${paddingTd}; font-size:${szBody}; font-weight:900; text-align:center; border-bottom:1px solid #e5e7eb;">
                            <span style="background:${tipoLetra==='A'?'#10b981':'#3b82f6'}22; color:${tipoLetra==='A'?'#047857':'#1d4ed8'}; padding:3px 10px; border-radius:4px;">${tipoLetra}</span>
                        </td>
                        <td style="padding:${paddingTd}; font-size:${szBody}; font-weight:700; text-align:center; color:#374151; border-bottom:1px solid #e5e7eb;">${factNum}</td>
                    </tr>`;
                }).join('')}
            </tbody>
        </table>`;
    } else {
        const columnasSeleccionadas = [colPagado && 'Pagado', colAdeuda && 'Adeuda', colReclamo && 'Reclamo'].filter(Boolean);
        const headerColsHtml = columnasSeleccionadas.map(c => `<th style="width:70px; text-align:center; font-size:${szHead}; padding:${paddingTd};">${c} <span style="font-size:${fuenteGrande?'10px':'8px'}; font-weight:400; display:block;">(✓/✗)</span></th>`).join('');

        tablaHTML = `
        <table>
            <thead>
                <tr>
                    <th style="width:28px; text-align:center; font-size:${szHead}; padding:${paddingTd};">#</th>
                    <th>Cliente / CUIT</th>
                    <th style="width:45px;">Tipo</th>
                    <th style="width:80px;">Factura</th>
                    <th style="width:85px; text-align:right;">Monto</th>
                    <th style="width:62px; text-align:center;">Fecha</th>
                    ${headerColsHtml}
                </tr>
            </thead>
            <tbody>
                ${docs.map((doc, i) => {
                    const anul  = _esAnulado(doc);
                    const bgRow = anul ? '#f3f4f6' : (i % 2 === 0 ? '#ffffff' : '#f8f9fc');
                    const factNum = _numFacturaLimpio(doc.numFactura) || '—';
                    const tachado = anul ? 'text-decoration:line-through; color:#9ca3af;' : '';
                    const tipoBadge = doc._tipo === 'abono' ? '#1d4ed8' : doc._tipo === 'reparacion' ? '#15803d' : doc._tipo === 'presup_enviado' ? '#6b21a8' : '#92400e';
                    const tipoLabel = doc._tipo === 'abono' ? 'Abono' : doc._tipo === 'reparacion' ? 'Rep.' : doc._tipo === 'presup_enviado' ? 'Env.' : '?';

                    const pagadoDoc = String(doc.pagado || '').trim().toLowerCase() === 'pagado';
                    const szBox = fuenteGrande ? '20px' : '15px';
                    const checkBoxesHtml = anul
                      ? (columnasSeleccionadas.length
                          ? `<td colspan="${columnasSeleccionadas.length}" style="text-align:center; border-bottom:1px solid #e5e7eb; padding:${paddingTd}; font-size:${szMeta}; font-weight:900; color:#b91c1c; letter-spacing:.5px;">ANULADA${doc.numNC ? '<br><span style="font-weight:700; color:#6b7280;">' + doc.numNC + '</span>' : ''}</td>`
                          : '')
                      : columnasSeleccionadas.map(col => {
                        if (pagadoDoc && col === 'Pagado') {
                            return `<td style="text-align:center; border-bottom:1px solid #e5e7eb; padding:${paddingTd};">
                                <div style="width:${szBox}; height:${szBox}; border:1.5px solid #111; border-radius:4px; margin:0 auto; background:#fff; color:#111; font-weight:900; font-size:${fuenteGrande?'16px':'12px'}; line-height:${szBox}; text-align:center;">✓</div>
                            </td>`;
                        }
                        if (pagadoDoc) {
                            return `<td style="background:#000; border-bottom:1px solid #e5e7eb; padding:${paddingTd};"></td>`;
                        }
                        return `<td style="text-align:center; border-bottom:1px solid #e5e7eb; padding:${paddingTd};">
                            <div style="width:${szBox}; height:${szBox}; border:1.5px solid #9ca3af; border-radius:4px; margin:0 auto; background:#fff;"></div>
                        </td>`;
                    }).join('');

                    return `
                    <tr style="background:${bgRow};">
                        <td style="padding:${paddingTd}; font-size:${szBody}; color:#6b7280; text-align:center; border-bottom:1px solid #e5e7eb;">${i+1}</td>
                        <td style="padding:${paddingTd}; border-bottom:1px solid #e5e7eb;">
                            <div style="font-size:${szBody}; font-weight:700; color:#111827;">${doc.cliente || '—'}</div>
                            <div style="font-size:${szMeta}; color:#6b7280;">${doc.cuit || ''}</div>
                        </td>
                        <td style="padding:${paddingTd}; border-bottom:1px solid #e5e7eb;">
                            <span style="display:inline-block; background:${tipoBadge}1a; color:${tipoBadge}; border-radius:4px; padding:1px 5px; font-size:${szMeta}; font-weight:700;">${tipoLabel}</span>
                        </td>
                        <td style="padding:${paddingTd}; font-size:${szBody}; font-weight:700; color:#1e3a8a; border-bottom:1px solid #e5e7eb; ${tachado}">${factNum}</td>
                        <td style="padding:${paddingTd}; font-size:${fuenteGrande?'16px':'12px'}; font-weight:900; color:#1d4ed8; text-align:right; border-bottom:1px solid #e5e7eb; ${tachado}">
                            $${Number(doc.total || 0).toLocaleString('es-AR')}
                        </td>
                        <td style="padding:${paddingTd}; font-size:${szBody}; color:#374151; text-align:center; border-bottom:1px solid #e5e7eb;">${doc.fechaLimpia || ''}</td>
                        ${checkBoxesHtml}
                    </tr>`;
                }).join('')}
            </tbody>
        </table>`;
    }

    const docsVigentes = docs.filter(d => !_esAnulado(d));          // las anuladas se listan pero NO suman
    const nAnuladasLista = docs.length - docsVigentes.length;
    const totalGeneral = docsVigentes.reduce((s, d) => s + Number(d.total || 0), 0);
    const tituloRango  = desde && hasta ? `${desde.split('-').reverse().join('/')} al ${hasta.split('-').reverse().join('/')}` : 'Todos los registros';

    const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
    <style>
        @page { size: A4 portrait; margin: 15mm 12mm; }
        * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        body { font-family: 'Arial', sans-serif; font-size: ${szBody}; color: #1f2937; margin:0; }
        table { width: 100%; border-collapse: collapse; margin-top: 10px; }
        thead tr { background: #1e40af; color: white; }
        thead th { font-weight: 700; text-align: left; padding: 8px; }
        .firma-box { border: 1.5px solid #d1d5db; border-radius: 6px; padding: 8px; text-align: center; background: #f9fafb; }
    </style>
    </head><body>
    <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:16px; padding-bottom:12px; border-bottom:2px solid #1e40af;">
        <div>
            <div style="font-size:${szTitle}; font-weight:900; color:#1e40af;">Support Fitness</div>
            <div style="font-size:${szSub}; color:#6b7280; margin-top:2px;">Servicio Técnico para Gimnasios</div>
        </div>
        <div style="text-align:right;">
            <div style="font-size:${szSub}; font-weight:800; color:#111827;">${formatoReporte==='clientes'?'📋 Lista de Clientes y CUIT':'📋 Control de Facturación'}</div>
            <div style="font-size:${szBody}; font-weight:800; color:#4c1d95; margin-top:4px; background:#f3e8ff; padding:2px 8px; border-radius:4px; display:inline-block; border: 1px solid #d8b4fe;">${subTituloCliente}</div>
            <div style="font-size:${szBody}; color:#6b7280; margin-top:4px;">${tituloRango}</div>
            <div style="font-size:${szMeta}; color:#9ca3af; margin-top:2px;">Generado: ${new Date().toLocaleDateString('es-AR')}</div>
        </div>
    </div>

    ${tablaHTML}

    <div style="text-align:right; margin-top:0px; padding:10px; background:#eff6ff; border-bottom:2px solid #1e40af; font-size:${szBody}; font-weight:900; color:#1e3a8a;">
        TOTAL EN RANGO: $${Math.round(totalGeneral).toLocaleString('es-AR')} (${docsVigentes.length} Documentos${nAnuladasLista ? ' · ' + nAnuladasLista + ' anulada' + (nAnuladasLista>1?'s':'') + ' no incluida' + (nAnuladasLista>1?'s':'') : ''})
    </div>

    ${formatoReporte==='control' && colPagado ? `<div style="font-size:${szMeta}; color:#6b7280; margin-top:8px;">✓ = pagado &nbsp;·&nbsp; celda negra = no corresponde (documento ya pagado)</div>` : ''}

    <div style="margin-top:30px; display:grid; grid-template-columns:1fr 1fr 1fr; gap:12px;">
        ${['Revisado por','Aprobado por','Fecha de revisión'].map(l => 
            `<div class="firma-box"><div style="font-size:${szMeta}; color:#6b7280; margin-bottom:30px;">${l}</div><div style="border-top:1px solid #9ca3af; padding-top:4px; font-size:${szMeta}; color:#9ca3af;">Firma / Aclaración</div></div>`
        ).join('')}
    </div>
    </body></html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url  = URL.createObjectURL(blob);
    const win  = window.open(url, '_blank');
    if (win) {
        win.onload = function() {
            setTimeout(() => { win.print(); URL.revokeObjectURL(url); }, 600);
        };
    } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = `Reporte_${textoBuscado ? textoBuscado.replace(/\s+/g, '_') : 'General'}_${desde}_${hasta}.html`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
    mostrarMensaje(`✅ Reporte generado exitosamente.`, 'exito');
}

// ════════════════════════════════════════════════════════════════
//  📅 BARRA DE DESPLAZAMIENTO DE FECHAS (chips de mes)
//  · barra visible · flechas ‹ › · rueda del mouse · arrastrar · centra el mes activo
// ════════════════════════════════════════════════════════════════
function _actualizarFlechasMeses(el) {
    const wrap = el && el.closest('.meses-wrap');
    if (!wrap) return;
    const hayOverflow = el.scrollWidth > el.clientWidth + 2;
    wrap.classList.toggle('sin-overflow', !hayOverflow);
    wrap.classList.toggle('scroll-ini', el.scrollLeft <= 2);
    wrap.classList.toggle('scroll-fin', el.scrollLeft + el.clientWidth >= el.scrollWidth - 2);
}

function scrollMeses(dir) {
    const el = document.getElementById('meses-scroll');
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(140, el.clientWidth * 0.7), behavior: 'smooth' });
}

function _initMesesScroll(el) {
    if (!el || el.dataset.scrollInit) return;
    el.dataset.scrollInit = '1';

    // Rueda del mouse -> desplazamiento horizontal
    el.addEventListener('wheel', e => {
        if (el.scrollWidth <= el.clientWidth) return;
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { el.scrollLeft += e.deltaY; e.preventDefault(); }
    }, { passive: false });

    // Arrastrar con el mouse
    let abajo = false, movido = false, x0 = 0, l0 = 0;
    el.addEventListener('pointerdown', e => {
        if (e.pointerType !== 'mouse') return;
        abajo = true; movido = false; x0 = e.clientX; l0 = el.scrollLeft;
    });
    window.addEventListener('pointermove', e => {
        if (!abajo) return;
        const dx = e.clientX - x0;
        if (Math.abs(dx) > 4) { movido = true; el.classList.add('arrastrando'); }
        if (movido) el.scrollLeft = l0 - dx;
    });
    window.addEventListener('pointerup', () => {
        if (!abajo) return;
        abajo = false; el.classList.remove('arrastrando');
        setTimeout(() => { movido = false; }, 0);
    });
    el.addEventListener('click', e => { if (movido) { e.stopPropagation(); e.preventDefault(); } }, true);

    el.addEventListener('scroll', () => _actualizarFlechasMeses(el), { passive: true });
    window.addEventListener('resize', () => _actualizarFlechasMeses(el));
}

// ════════════════════════════════════════════════════════════════
//  🔎 REVISIÓN DE NOTAS DE CRÉDITO
//  Pregunta qué factura anula cada nota cuando el algoritmo no puede decidirlo solo
//  (hay una igual del mismo día / hasta 5 días después, o el importe no coincide)
//  y permite corregir vínculos anteriores.
// ════════════════════════════════════════════════════════════════
function _ncrEsc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
const _ncrMoneda = n => '$' + Math.round(Number(n) || 0).toLocaleString('es-AR');

function cerrarRevisionNC() {
    document.getElementById('_modal-nc')?.remove();
    if (window._ncrCambios) {
        window._ncrCambios = false;
        obtenerYRenderizarCreados(true);        // refresca la lista con lo corregido
    }
}

async function abrirRevisionNC(ncForzada) {
    document.getElementById('_modal-nc')?.remove();
    window._ncrCambios = false;

    const ov = document.createElement('div');
    ov.id = '_modal-nc';
    ov.className = 'ncr-overlay';
    ov.innerHTML = `
        <div class="ncr-box">
            <div class="ncr-head">
                <div>
                    <h3>🔎 ${ncForzada ? 'Corregir nota de crédito' : 'Notas de crédito para revisar'}</h3>
                    <p id="ncr-sub">Buscando en Base ARCA…</p>
                </div>
                <button class="ncr-x" onclick="cerrarRevisionNC()">✕</button>
            </div>
            <div class="ncr-body" id="ncr-body">
                <div class="ncr-cargando"><span class="spinner-mini"></span> Analizando notas de crédito…</div>
            </div>
        </div>`;
    ov.addEventListener('click', e => { if (e.target === ov) cerrarRevisionNC(); });
    document.body.appendChild(ov);

    try {
        const res = await llamarAPI({ accion: 'obtenerRevisionNotasCredito', payload: ncForzada ? { nc: ncForzada } : {} }, 90000);
        if (!res || !res.ok) throw new Error((res && res.error) || 'No se pudo analizar.');
        window._ncrItems = res.items || [];
        _ncrRender();
    } catch (e) {
        const b = document.getElementById('ncr-body');
        if (b) b.innerHTML = `<div class="ncr-vacio">❌ ${_ncrEsc(e.message)}</div>`;
    }
}

function _ncrRender() {
    const items = window._ncrItems || [];
    const sub = document.getElementById('ncr-sub');
    const body = document.getElementById('ncr-body');
    if (!body) return;
    const pend = items.filter(i => !i._hecho).length;
    if (sub) sub.textContent = items.length
        ? (pend ? `${pend} pendiente${pend > 1 ? 's' : ''} · elegí qué factura anula cada nota` : '✅ Todo resuelto')
        : 'Nada para revisar';

    if (!items.length) {
        body.innerHTML = `<div class="ncr-vacio">✅ No hay notas de crédito dudosas.<br><span>Todas las notas de ARCA están vinculadas a una factura.</span></div>`;
        return;
    }

    const textoMotivo = {
        ambigua:          'Hay una factura igual del <b>mismo día (o hasta 5 días después)</b> y otra anterior. Si se anuló y se volvió a emitir igual, elegí cuál es la que se anula.',
        sin_factura:      'Ninguna factura de este CUIT tiene el <b>mismo importe</b> (¿nota de crédito parcial?). Elegí la factura que corresponde:',
        revisar_asignada: 'Se vinculó automáticamente, pero hay otra posibilidad. Confirmá cuál es la correcta.',
        corregir:         'Elegí la factura que realmente anula esta nota de crédito.'
    };
    const relTxt = c => c.relacion === 'mismo_dia' ? 'mismo día de la nota'
                     : c.relacion === 'posterior' ? `${c.difDias} día${c.difDias > 1 ? 's' : ''} después de la nota`
                     : `${Math.abs(c.difDias)} día${Math.abs(c.difDias) === 1 ? '' : 's'} antes de la nota`;

    body.innerHTML = items.map((it, i) => {
        if (it._hecho) return `<div class="ncr-card ncr-hecho"><b>✅ ${_ncrEsc(it.nc)}</b> — ${_ncrEsc(it._hecho)}</div>`;
        const cands = (it.candidatas || []).map(c => `
            <label class="ncr-cand">
                <input type="radio" name="ncr-${i}" value="${_ncrEsc(c.nro)}" onchange="document.getElementById('ncr-ok-${i}').disabled=false">
                <div class="ncr-cand-txt">
                    <div><b>Factura ${_ncrEsc(c.nro)}</b>
                        ${c.nro === it.asignada ? '<span class="ncr-tag actual">vinculada ahora</span>' : ''}
                        ${c.nro === it.sugerida && c.nro !== it.asignada ? '<span class="ncr-tag sug">anterior más cercana</span>' : ''}
                        ${c.relacion !== 'anterior' ? '<span class="ncr-tag cerca">' + (c.relacion === 'mismo_dia' ? 'mismo día' : 'posterior') + '</span>' : ''}
                        ${!c.mismoImporte ? '<span class="ncr-tag dif">importe distinto</span>' : ''}
                        ${!c.existe ? '<span class="ncr-tag nueva">se agrega a la lista</span>' : ''}
                    </div>
                    <div class="ncr-cand-meta">${_ncrEsc(c.fecha)} (${relTxt(c)}) · <b>${_ncrMoneda(c.importe)}</b>${c.cliente ? ' · ' + _ncrEsc(c.cliente) : ''}</div>
                </div>
            </label>`).join('') || `<div class="ncr-vacio" style="padding:10px;">No se encontraron facturas de este CUIT en Base ARCA.</div>`;

        return `
        <div class="ncr-card" id="ncr-card-${i}">
            <div class="ncr-nc">🔄 <b>${_ncrEsc(it.nc)}</b> · ${_ncrEsc(it.fecha)} · <b>${_ncrMoneda(it.importe)}</b></div>
            <div class="ncr-sub">${it.cliente ? _ncrEsc(it.cliente) + ' · ' : ''}CUIT ${_ncrEsc(it.cuit)}</div>
            <div class="ncr-motivo">${textoMotivo[it.motivo] || ''}</div>
            <div class="ncr-cands">${cands}</div>
            <div class="ncr-err" id="ncr-err-${i}"></div>
            <div class="ncr-actions">
                <button class="ncr-ok" id="ncr-ok-${i}" disabled onclick="_ncrAplicar(${i})">✔ Anula la seleccionada</button>
                <button class="ncr-no" onclick="_ncrIgnorar(${i})" title="Esta nota de crédito no anula ninguna factura (ej. nota parcial). No se vuelve a preguntar.">No anula ninguna</button>
            </div>
        </div>`;
    }).join('');
}

async function _ncrAplicar(i) {
    const it = (window._ncrItems || [])[i];
    const sel = document.querySelector(`input[name="ncr-${i}"]:checked`);
    if (!it || !sel) return;
    const btn = document.getElementById('ncr-ok-' + i);
    const err = document.getElementById('ncr-err-' + i);
    if (err) err.textContent = '';
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-mini"></span> Guardando…'; }
    try {
        const r = await llamarAPI({ accion: 'aplicarNotaCredito', payload: { nc: it.nc, factura: sel.value } }, 60000);
        if (!r || !r.ok) throw new Error((r && r.error) || 'No se pudo guardar.');
        it._hecho = r.mensaje || ('anula ' + sel.value);
        window._ncrCambios = true;
        _ncrRender();
    } catch (e) {
        if (err) err.textContent = '❌ ' + e.message;
        if (btn) { btn.disabled = false; btn.textContent = '✔ Anula la seleccionada'; }
    }
}

async function _ncrIgnorar(i) {
    const it = (window._ncrItems || [])[i];
    if (!it) return;
    const ok = await modalConfirmar({
        titulo: '¿No anula ninguna factura?',
        mensaje: `${it.nc} quedará sin vincular y no se volverá a preguntar.` + (it.asignada ? `\nLa factura ${it.asignada} seguirá anulada hasta que la reasignes.` : ''),
        icono: '🔄', color: '#d93025', btnOk: 'Confirmar', btnCancel: 'Volver'
    });
    if (!ok) return;
    try {
        const r = await llamarAPI({ accion: 'aplicarNotaCredito', payload: { nc: it.nc, ignorar: true } }, 60000);
        if (!r || !r.ok) throw new Error((r && r.error) || 'No se pudo guardar.');
        it._hecho = 'no anula ninguna factura';
        _ncrRender();
    } catch (e) {
        const err = document.getElementById('ncr-err-' + i);
        if (err) err.textContent = '❌ ' + e.message;
    }
}
// ── inf-ui.js — Interfaz, modales, notificaciones, modo app ────

async function obtenerDolar(forzarActualizacion = false) {
    // 1. Mostrar caché si es válida (< 1 hora)
    try {
        const cached = JSON.parse(localStorage.getItem('dolar_oficial_cache') || 'null');
        if (!forzarActualizacion && cached && cached.valor > 500 && (Date.now() - (cached.ts || 0)) < 3_600_000) {
            valorDolarOficial = cached.valor;
            _actualizarLabelDolar('caché');
            return;
        }
    } catch(e) {}
 
    // 2. Fetch con timeout compatible con TODOS los navegadores
    //    (usa AbortController + setTimeout, NO AbortSignal.timeout)
    function fetchConTimeout(url, ms) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), ms);
        return fetch(url, { signal: controller.signal })
            .finally(() => clearTimeout(timer));
    }
 
    const fuentes = (typeof FUENTES_DOLAR !== 'undefined' && FUENTES_DOLAR.length > 0)
        ? FUENTES_DOLAR
        : [{
            url: 'https://dolarapi.com/v1/dolares/oficial',
            parse: d => ({ venta: d.venta, fecha: null })
          }];
 
    // 3. Intentar todas las fuentes en paralelo
    const resultados = await Promise.allSettled(
        fuentes.map(async fuente => {
            try {
                const r    = await fetchConTimeout(fuente.url, 7000);
                const data = await r.json();
                const parsed = fuente.parse(data);
                if (!parsed || !parsed.venta || Number(parsed.venta) < 100) {
                    throw new Error('Valor inválido: ' + parsed?.venta);
                }
                return Number(parsed.venta);
            } catch(e) {
                throw e;
            }
        })
    );
 
    const valores = resultados
        .filter(r => r.status === 'fulfilled' && r.value > 100)
        .map(r => r.value);
 
    if (valores.length > 0) {
        // Mediana para filtrar outliers
        valores.sort((a, b) => a - b);
        const mediana = valores[Math.floor(valores.length / 2)];
        valorDolarOficial = mediana;
        localStorage.setItem('dolar_oficial_cache', JSON.stringify({ valor: mediana, ts: Date.now() }));
        _actualizarLabelDolar('api');
    } else {
        // Todas las fuentes fallaron — usar caché vieja o default
        try {
            const oldCached = JSON.parse(localStorage.getItem('dolar_oficial_cache') || 'null');
            if (oldCached && oldCached.valor > 100) {
                valorDolarOficial = oldCached.valor;
                _actualizarLabelDolar('caché-vieja');
                return;
            }
        } catch(e) {}
        // Sin caché: actualizar el label con el valor por defecto y advertencia
        _actualizarLabelDolar('sin-conexion');
    }
}
 
// ── Actualiza TODOS los elementos que muestran el valor del dólar ──
// Limpia cualquier estado "Cotizando..." o spinner anterior.
function _actualizarLabelDolar(fuente) {
    const valor = valorDolarOficial || 1000;
    const esFallback = !fuente || fuente === 'sin-conexion';
 
    // Texto del label (con indicador de estado)
    let labelText;
    if (fuente === 'sin-conexion') {
        labelText = `💱 USD ~$${valor.toLocaleString('es-AR')} ⚠️ sin red`;
    } else if (fuente === 'caché-vieja') {
        labelText = `💱 USD $${valor.toLocaleString('es-AR')} (desactualizado)`;
    } else {
        labelText = `💱 USD Oficial: $${valor.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;
    }
 
    // Actualizar burbuja-dolar-label (dentro del panel de precios)
    const labelEl = document.getElementById('burbuja-dolar-label');
    if (labelEl) labelEl.innerText = modoApp === 'presupuestos' ? labelText : '';
 
    // Actualizar CUALQUIER elemento con clase "dolar-display" (por si hay más en el HTML)
    document.querySelectorAll('.dolar-display').forEach(el => {
        el.innerText = labelText;
        el.style.color = esFallback ? '#fb923c' : 'inherit';
    });
 
    // Ocultar spinners/cotizando activos
    document.querySelectorAll('.dolar-loading, #dolar-cotizando, [data-dolar-loading]').forEach(el => {
        el.style.display = 'none';
    });
 
    // Si la burbuja de precios ya está abierta, refrescarla con el nuevo valor
    const burbuja = document.getElementById('burbuja-precios');
    if (burbuja && burbuja.style.display !== 'none') {
        renderizarBurbujaPrecios();
    }
}
 

function toggleBurbujaPrecios() {
    const burbuja = document.getElementById('burbuja-precios');
    const btn = document.getElementById('btn-ver-precios');
    if (!burbuja) return;

    if (burbuja.style.display === 'none') {
        // Construir el contenido
        renderizarBurbujaPrecios();
        burbuja.style.display = 'block';
        btn.innerText = '✖ Cerrar Lista';
        btn.style.background = '#fce8e6';
        btn.style.color = '#d93025';
    } else {
        burbuja.style.display = 'none';
        btn.innerText = '📋 Ver Lista de Precios';
        btn.style.background = '#e8f0fe';
        btn.style.color = '#1a73e8';
    }
}

function actualizarListaPreciosUI() {
    const btn=document.getElementById('btn-actualizar-precios');
    if(btn){btn.disabled=true;btn.textContent='Actualizando…';}
    Promise.allSettled([
      typeof obtenerDolar==='function' ? obtenerDolar(true) : Promise.resolve(),
      typeof cargarCatalogoPreciosSheet==='function' ? cargarCatalogoPreciosSheet() : Promise.resolve()
    ]).finally(()=>{
        renderizarBurbujaPrecios();
        if(btn){btn.disabled=false;btn.textContent='↻ Actualizar lista';}
        if(typeof mostrarMensaje==='function') mostrarMensaje('Lista actualizada desde stock y cotización renovada.','exito');
      });
}
window.actualizarListaPreciosUI=actualizarListaPreciosUI;

function renderizarBurbujaPrecios() {
    const contenedor   = document.getElementById('burbuja-precios-contenido');
    const labelDolar   = document.getElementById('burbuja-dolar-label');
    const tituloBurbuja = document.getElementById('burbuja-titulo');
    if (!contenedor) return;
 
    const tasaDolar = valorDolarOficial;
 
    if (labelDolar) {
        labelDolar.innerText = modoApp === 'presupuestos'
            ? `💱 USD Oficial: $${tasaDolar.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`
            : '';
    }
    if (tituloBurbuja) {
        tituloBurbuja.innerText = modoApp === 'ofertas' ? '🛠️ Precios de Mantenimiento' : '📋 Lista de Precios';
    }
 
    // ── Elegir estructura de precios ──────────────────────────────
    const usarCategorias = modoApp === 'presupuestos' && typeof PRECIOS_POR_CATEGORIA !== 'undefined';
    const precios        = modoApp === 'presupuestos' ? PRECIOS_PRESUPUESTOS : PRECIOS_OFERTAS;
 
    // ── Construir HTML del buscador ───────────────────────────────
    const searchId = '_precio-search-input';
    let html = `
        <div style="padding:10px 12px 6px; position:sticky; top:0; background:var(--inf-surface,#1a2035); z-index:5; border-bottom:1px solid var(--inf-border,rgba(255,255,255,0.06));">
            <div style="position:relative;">
                <span style="position:absolute; left:10px; top:50%; transform:translateY(-50%); font-size:15px; pointer-events:none;">🔍</span>
                <input id="${searchId}" type="text" placeholder="Buscar repuesto o servicio..."
                    oninput="_filtrarListaPrecios(this.value)"
                    style="width:100%; padding:9px 12px 9px 34px; border-radius:8px;
                           border:1.5px solid var(--inf-border,rgba(255,255,255,0.15));
                           background:var(--inf-card,rgba(255,255,255,0.05));
                           color:var(--inf-text,#f1f5f9); font-size:13px; outline:none;
                           box-sizing:border-box;"
                    autocomplete="off">
            </div>
        </div>
        <div id="_precio-lista-completa">
    `;
 
    // ── Renderizar por categorías (modo presupuesto) ──────────────
    if (usarCategorias) {
        Object.entries(PRECIOS_POR_CATEGORIA).forEach(([cat, items], catIdx) => {
            const catId = '_cat-' + catIdx;
            html += `
                <div class="_precio-categoria" data-cat="${cat.toLowerCase()}">
                    <div onclick="this.nextElementSibling.classList.toggle('_cat-cerrada')"
                         style="display:flex; align-items:center; justify-content:space-between;
                                padding:9px 14px; cursor:pointer; font-weight:800; font-size:12px;
                                text-transform:uppercase; letter-spacing:0.5px;
                                color:var(--inf-accent,#60a5fa);
                                border-top:1px solid var(--inf-border,rgba(255,255,255,0.06));
                                user-select:none; background:var(--inf-card,rgba(255,255,255,0.02));">
                        <span>${cat}</span>
                        <span style="font-size:16px; transition:transform 0.2s;">▾</span>
                    </div>
                    <div id="${catId}">
            `;
            Object.entries(items).forEach(([nombre, info]) => {
                const esUSD    = info.moneda === 'USD';
                const precioARS = esUSD ? Math.round(info.precio * tasaDolar) : Math.round(info.precio);
                const conIVA   = Math.round(precioARS * 1.21);
                const badgeUSD = esUSD
                    ? `<span style="font-size:10px; background:#1e3a5f; color:#60a5fa; padding:1px 5px; border-radius:4px; font-weight:700;">U$D ${info.precio}</span>`
                    : `<span style="font-size:10px; opacity:0.5;">ARS</span>`;
 
                html += `
                    <div class="precio-row _precio-item" data-nombre="${nombre.toLowerCase()}"
                         onclick="_agregarItemDesdeListaPrecios('${nombre.replace(/'/g,"\\'")}', ${precioARS})"
                         title="Clic para agregar al presupuesto"
                         style="cursor:pointer;">
                        <span class="precio-nombre">${nombre}</span>
                        ${badgeUSD}
                        <span class="precio-valor">$${precioARS.toLocaleString('es-AR')}</span>
                        ${modoApp === 'presupuestos' ? `<span class="precio-iva">+IVA: $${conIVA.toLocaleString('es-AR')}</span>` : ''}
                    </div>`;
            });
            html += `</div></div>`;
        });
    } else {
        // ── Sin categorías: lista plana (modo ofertas o sin PRECIOS_POR_CATEGORIA) ──
        Object.entries(precios).forEach(([nombre, info]) => {
            const esUSD     = info.moneda === 'USD';
            const precioARS = esUSD ? Math.round(info.precio * tasaDolar) : Math.round(info.precio);
            const conIVA    = Math.round(precioARS * 1.21);
            const badgeUSD  = esUSD
                ? `<span class="precio-badge-usd">U$D ${info.precio}</span>`
                : `<span style="font-size:11px; color:var(--inf-muted);">ARS</span>`;
 
            html += `
                <div class="precio-row _precio-item" data-nombre="${nombre.toLowerCase()}"
                     onclick="_agregarItemDesdeListaPrecios('${nombre.replace(/'/g,"\\'")}', ${precioARS})"
                     title="Clic para agregar">
                    <span class="precio-nombre">${nombre}</span>
                    ${badgeUSD}
                    <span class="precio-valor">$${precioARS.toLocaleString('es-AR')}</span>
                    ${modoApp === 'presupuestos' ? `<span class="precio-iva">+IVA: $${conIVA.toLocaleString('es-AR')}</span>` : ''}
                </div>`;
        });
    }
 
    html += `</div>`; // cierre _precio-lista-completa

    if (modoApp === 'presupuestos') {
        html += `<details style="padding:12px;border-top:1px solid var(--inf-border);background:var(--inf-card);">
          <summary style="cursor:pointer;font-weight:800;font-size:12px;">➕ Agregar o modificar precio</summary>
          <div style="padding-top:10px;">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:7px;">
            <input id="sf-cat-categoria" placeholder="Categoría" style="min-width:0;padding:8px;border-radius:7px;border:1px solid var(--inf-border);background:var(--inf-surface);color:var(--inf-text);">
            <input id="sf-cat-nombre" placeholder="Nombre del producto / servicio" style="min-width:0;padding:8px;border-radius:7px;border:1px solid var(--inf-border);background:var(--inf-surface);color:var(--inf-text);">
            <input id="sf-cat-precio" type="number" min="0" step="0.01" placeholder="Precio" style="min-width:0;padding:8px;border-radius:7px;border:1px solid var(--inf-border);background:var(--inf-surface);color:var(--inf-text);">
            <select id="sf-cat-moneda" style="padding:8px;border-radius:7px;border:1px solid var(--inf-border);background:var(--inf-surface);color:var(--inf-text);"><option value="ARS">Pesos (ARS)</option><option value="USD">Dólares (USD)</option></select>
          </div>
          <button onclick="guardarPrecioCatalogoUI()" style="margin-top:8px;width:100%;padding:9px;border:0;border-radius:7px;background:#1674df;color:white;font-weight:800;cursor:pointer;">Guardar en Google Sheets</button>
          <div style="font-size:10px;color:var(--inf-muted);margin-top:5px;">Si el nombre ya existe, actualiza su categoría, precio y moneda. Si es nuevo, lo agrega.</div>
          </div>
        </details>`;
    }
 
    if (modoApp === 'presupuestos') {
        html += `<div style="padding:8px 14px; font-size:11px; color:var(--inf-muted); text-align:center; font-style:italic; border-top:1px solid var(--inf-border);">
            Los precios en USD se calculan al tipo de cambio oficial del día.
            Tocá un ítem para agregarlo al presupuesto.
        </div>`;
    }
 
    contenedor.innerHTML = html;
 
    // Focus en el buscador al abrir
    setTimeout(() => document.getElementById(searchId)?.focus(), 80);
}
 

async function guardarPrecioCatalogoUI() {
    const categoria = document.getElementById('sf-cat-categoria')?.value.trim() || 'Otros';
    const nombre = document.getElementById('sf-cat-nombre')?.value.trim() || '';
    const precio = Number(document.getElementById('sf-cat-precio')?.value);
    const moneda = document.getElementById('sf-cat-moneda')?.value || 'ARS';
    if (!nombre || !Number.isFinite(precio) || precio < 0) {
        if (typeof mostrarMensaje === 'function') mostrarMensaje('Completá nombre y precio válido.', 'error');
        return;
    }
    try {
        await llamarAPI({ accion: 'guardarPrecioCatalogo', payload: { categoria, nombre, precio, moneda } });
        await cargarCatalogoPreciosSheet();
        renderizarBurbujaPrecios();
        if (typeof mostrarMensaje === 'function') mostrarMensaje('Precio guardado en la pestaña stock.', 'exito');
    } catch (e) {
        if (typeof mostrarMensaje === 'function') mostrarMensaje('No se pudo guardar el precio: ' + e.message, 'error');
        else console.error(e);
    }
}
window.guardarPrecioCatalogoUI = guardarPrecioCatalogoUI;

// ── Filtrado en tiempo real ───────────────────────────────────
function _filtrarListaPrecios(texto) {
    const q = texto.toLowerCase().trim();
    document.querySelectorAll('._precio-item').forEach(row => {
        const nombre = row.dataset.nombre || '';
        const visible = !q || nombre.includes(q);
        row.style.display = visible ? '' : 'none';
    });
 
    // Mostrar/ocultar encabezados de categoría según si tienen ítems visibles
    document.querySelectorAll('._precio-categoria').forEach(cat => {
        const hayVisibles = Array.from(cat.querySelectorAll('._precio-item')).some(i => i.style.display !== 'none');
        cat.style.display = hayVisibles ? '' : 'none';
        // Si hay búsqueda activa, expandir todas las categorías
        if (q) {
            const cuerpo = cat.querySelector('div:nth-child(2)');
            if (cuerpo) cuerpo.classList.remove('_cat-cerrada');
        }
    });
}
 
// ── Agregar ítem desde la lista al formulario ─────────────────
function _agregarItemDesdeListaPrecios(nombre, precio) {
    if (typeof agregarItem === 'function') {
        agregarItem(nombre, precio);
        // Animar el ítem recién agregado
        const items = document.querySelectorAll('.maquina-item');
        if (items.length) {
            const ultimo = items[items.length - 1];
            ultimo.style.animation = 'none';
            ultimo.style.outline = '2px solid #1a73e8';
            setTimeout(() => { ultimo.style.outline = ''; }, 1200);
        }
    }
}

let cacheHistorial = [];
let fechaSeleccionadaOriginal = "";
let fechaSeleccionadaKey = "";
let remitoSeleccionadoPresupuesto = "";
let _visitaItemGeneradoId = "";

async function cargarCatalogoPreciosSheet() {
    const catalogo = await llamarAPI({ accion: "obtenerCatalogoPresupuestos" });
    if (!Array.isArray(catalogo)) throw new Error("El servidor no devolvió un catálogo válido.");
    const plano = {}, categorias = {};
    catalogo.forEach(p => {
        if (!p || !p.nombre) return;
        const item = { precio: Number(p.precio) || 0, moneda: p.moneda === "USD" ? "USD" : "ARS" };
        plano[p.nombre] = item;
        const cat = p.categoria || "Otros";
        if (!categorias[cat]) categorias[cat] = {};
        categorias[cat][p.nombre] = item;
    });
    PRECIOS_PRESUPUESTOS = plano;
    PRECIOS_POR_CATEGORIA = categorias;
    return catalogo;
}

async function cargarDatosBase() {
    try { cacheHistorial = await llamarAPI({ accion: "obtenerRegistroHistorico", payload: { forzar: true } }); }
    catch (e) { console.error("No se pudo cargar historial de visitas", e); cacheHistorial = []; }
    const gymsOfertas = new Map();
    (cacheHistorial || []).forEach(v => {
        const n = String(v.gym || "").trim();
        const k = n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
        if (k && !gymsOfertas.has(k)) gymsOfertas.set(k, n);
    });
    globalGymsOfertas = Array.from(gymsOfertas.values());

    // Clientes desde Base Abonos + No Abonados: el Sheet es la única fuente de verdad.
    try {
        const clientes = await llamarAPI({ accion: "obtenerClientesPresupuesto" });
        if (Array.isArray(clientes)) {
            window._clientesPresupuestoCache = clientes.slice();
            const unicos = new Map();
            clientes.forEach(c => {
                const nombre = String(c.nombre || "").trim();
                const key = nombre.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
                if (nombre && key && !unicos.has(key)) unicos.set(key, nombre);
            });
            globalGymsPresupuestos = Array.from(unicos.values());
        }
    } catch (e) { console.error("No se pudo cargar clientes desde Sheets", e); }

    // El backend detecta el catálogo en stock!A:E o stock!G:K según sus encabezados.
    try { await cargarCatalogoPreciosSheet(); }
    catch (e) { console.error("No se pudo cargar catálogo desde stock", e); }
}

// 🔥 NUEVAS FUNCIONES PARA BURBUJAS Y DESGLOSE 🔥
function mostrarBurbujasFecha(gymNombre) {
    const contenedor = document.getElementById('contenedor-burbujas-fecha');
    const detalleDiv = document.getElementById('detalle-motivo-burbuja');
    
    if (contenedor) contenedor.innerHTML = "";
    if (detalleDiv) detalleDiv.style.display = "none";
    
    // Al cambiar de gimnasio, retirar únicamente el ítem automático de la visita anterior.
    if (_visitaItemGeneradoId) {
        const anterior = document.getElementById(_visitaItemGeneradoId);
        if (anterior && anterior.dataset.visitaKey) anterior.remove();
    }
    fechaSeleccionadaOriginal = "";
    fechaSeleccionadaKey = "";
    remitoSeleccionadoPresupuesto = "";
    _visitaItemGeneradoId = "";
    window._visitaSeleccionadaPresupuesto = null;
    window._visitaItemGeneradoKey = "";

    if (modoApp !== 'presupuestos' || !gymNombre) return;

    const normalizarGymLocal = x => String(x||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"").trim();
    const claveGym = normalizarGymLocal(gymNombre);
    let visitas = cacheHistorial.filter(v => normalizarGymLocal(v.gym) === claveGym);
    // Respaldo para diferencias de abreviaturas o sufijos legales entre las hojas.
    if (!visitas.length && claveGym.length >= 10) {
        visitas = cacheHistorial.filter(v => {
            const k = normalizarGymLocal(v.gym);
            return k.length >= 10 && (k.includes(claveGym) || claveGym.includes(k));
        });
    }

    visitas.forEach(v => {
        const span = document.createElement('span');
        span.style.cssText = "background:#e8f0fe; color:#1a73e8; padding:6px 12px; border-radius:20px; cursor:pointer; font-size:12px; font-weight:bold; border:1px solid #1a73e8; transition: 0.2s;";
        span.innerText = v.fechaHoraStr || v.fechaStr;
        if (String(v.facturado || "").toLowerCase().match(/^(si|sí|facturado|true)$/)) {
            span.title = "Esta visita figura como facturada en Respuestas de formulario 4";
        }
        
        // Al hacer clic, le pasamos la visita y el propio elemento burbuja (this)
        span.onclick = function() { seleccionarVisitaParaPresupuesto(v, this); };
        
        contenedor.appendChild(span);
    });
}

function seleccionarVisitaParaPresupuesto(visita, spanElement) {
    fechaSeleccionadaOriginal = visita.fechaStr || "";
    fechaSeleccionadaKey = visita.fechaKey || "";
    remitoSeleccionadoPresupuesto = visita.remito || "";
    window._visitaSeleccionadaPresupuesto = visita;
    const cont = document.getElementById('contenedor-burbujas-fecha');
    if (cont) Array.from(cont.children).forEach(b => b.classList.remove('activa'));
    if (spanElement) spanElement.classList.add('activa');
    const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const detalleDiv = document.getElementById('detalle-motivo-burbuja');
    const motivo = String(visita.motivo || "").trim();
    const foto = visita.fotoUrl ? `<a href="${esc(visita.fotoUrl)}" target="_blank" rel="noopener">📷 Ver remito / foto cargada</a>` : (visita.fotoTexto ? `<span>📎 ${esc(visita.fotoTexto)}</span>` : `<span>Sin foto de remito adjunta</span>`);
    const carpeta = visita.carpetaUrl && /^https?:\/\//i.test(visita.carpetaUrl) ? ` · <a href="${esc(visita.carpetaUrl)}" target="_blank" rel="noopener">Abrir carpeta Drive</a>` : "";
    if (detalleDiv) {
        detalleDiv.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:start;gap:12px;margin-bottom:8px;">
            <b style="color:#1a73e8;font-size:14px;">📅 Visita ${esc(visita.fechaHoraStr || visita.fechaStr)}</b>
            <button type="button" onclick="limpiarVisitaSeleccionadaPresupuesto()" style="border:0;background:transparent;color:#d93025;font-weight:800;cursor:pointer;">Quitar selección ×</button>
          </div>
          <div style="font-size:12px;color:var(--inf-text,#475569);line-height:1.7;">
            <b>Técnico:</b> ${esc(visita.tecnico || "No informado")} · <b>Remito:</b> ${esc(visita.remito || "No informado")}<br>
            <b>Descripción:</b><div style="margin:5px 0 8px;white-space:pre-wrap;">${esc(motivo || "Sin descripción cargada")}</div>
            ${foto}${carpeta}
          </div>`;
        detalleDiv.style.cssText = "display:block;margin-top:12px;background:var(--inf-card,#fff);color:var(--inf-text,#1f2937);padding:14px;border-radius:10px;border:1px solid #1a73e8;border-left:5px solid #1a73e8;line-height:1.5;";
    }
    if (motivo && window._visitaItemGeneradoKey !== fechaSeleccionadaKey && typeof agregarItem === 'function') {
        agregarItem("Reparación", motivo, 1, 0);
        const items = document.querySelectorAll('.maquina-item'), ultimo = items[items.length - 1];
        if (ultimo) {
            _visitaItemGeneradoId = ultimo.id;
            ultimo.dataset.visitaKey = fechaSeleccionadaKey;
            ultimo.style.outline = "2px solid #1a73e8";
            setTimeout(() => { ultimo.style.outline = ""; }, 1300);
        }
        window._visitaItemGeneradoKey = fechaSeleccionadaKey;
        if (typeof calcularTotal === 'function') calcularTotal();
    }
}
function limpiarVisitaSeleccionadaPresupuesto() {
    if (_visitaItemGeneradoId) {
        const item = document.getElementById(_visitaItemGeneradoId);
        if (item && item.dataset.visitaKey === fechaSeleccionadaKey) item.remove();
    }
    _visitaItemGeneradoId = "";
    window._visitaItemGeneradoKey = "";
    window._visitaSeleccionadaPresupuesto = null;
    fechaSeleccionadaOriginal = ""; fechaSeleccionadaKey = ""; remitoSeleccionadoPresupuesto = "";
    const detalle = document.getElementById('detalle-motivo-burbuja');
    if (detalle) detalle.style.display = "none";
    const cont = document.getElementById('contenedor-burbujas-fecha');
    if (cont) Array.from(cont.children).forEach(b => b.classList.remove('activa'));
    if (typeof calcularTotal === 'function') calcularTotal();
}
// Función para el auto-formateo de la fecha (DD/MM/AAAA)
function formatearFechaManual(e) {
    let v = e.target.value.replace(/\D/g, ''); // Quitar lo que no sea número
    if (v.length > 8) v = v.slice(0,8);
    if (v.length >= 5) {
        e.target.value = `${v.slice(0,2)}/${v.slice(2,4)}/${v.slice(4)}`;
    } else if (v.length >= 3) {
        e.target.value = `${v.slice(0,2)}/${v.slice(2)}`;
    } else {
        e.target.value = v;
    }
}


function setModoApp(modo) {
    // 🔥 AGREGA ESTAS 3 LÍNEAS AL PRINCIPIO:
    if (typeof modoApp !== 'undefined' && modoApp !== modo) {
        documentosGuardados = []; // Borra la memoria al cambiar de pestaña
    }

    modoApp = modo;
    
    const msjInicial = document.getElementById('mensaje-inicial');
    if(msjInicial) msjInicial.style.display = 'none';
    const areaTrabajo = document.getElementById('area-trabajo');
    if(areaTrabajo) areaTrabajo.style.display = 'block';

    // Actualizar tabs con nueva clase
    ['ofertas','presupuestos','abonos'].forEach(m => {
        const btn = document.getElementById('btn-modo-' + m);
        if (!btn) return;
        btn.classList.toggle('activo', m === modo);
    });

    // Abonos: mostrar/ocultar sección
    const secAbonos = document.getElementById('seccion-abonos');
    if (secAbonos) secAbonos.style.display = modo === 'abonos' ? 'block' : 'none';
    if (areaTrabajo) areaTrabajo.style.display = modo === 'abonos' ? 'none' : 'block';
    if (msjInicial)  msjInicial.style.display  = modo === 'abonos' ? 'none' : 'none';

    if (modo === 'abonos') {
        // Ocultar vista de reparaciones — NO tiene nada que ver con Abonos
        const repRootAb = document.getElementById('_rep-root');
        if (repRootAb) repRootAb.style.display = 'none';
        const tabRepAb = document.getElementById('tab-reparaciones');
        if (tabRepAb) tabRepAb.style.display = 'none';
        const hoy = new Date();
        const mm  = String(hoy.getMonth() + 1).padStart(2,'0');
        const yyyy = String(hoy.getFullYear());
        const sel = document.getElementById('selector-mes-abono');
        if (sel && !sel.value) sel.value = `${yyyy}-${mm}`;
        cargarAbonos();
        return;
    }

    // Dólar: solo en presupuestos (los precios de ofertas son en ARS fijos)
    const domDolar = document.getElementById('valor-dolar');
    if (domDolar) domDolar.style.display = modo === 'presupuestos' ? 'inline-block' : 'none';

    // Botón lista precios: SIEMPRE visible (tanto en ofertas como presupuestos)
    const btnPrecios = document.getElementById('btn-ver-precios');
    if (btnPrecios) {
        btnPrecios.style.display = 'inline-block';
        const burbuja = document.getElementById('burbuja-precios');
        if (burbuja) burbuja.style.display = 'none';
        btnPrecios.innerText = modo === 'ofertas' ? '📋 Precios Mantenimiento' : '📋 Lista de Precios';
        btnPrecios.style.background = modo === 'ofertas' ? '#e6f4ea' : '#e8f0fe';
        btnPrecios.style.color      = modo === 'ofertas' ? '#0f9d58' : '#1a73e8';
    }

    // Pestaña independiente para el historial de presupuestos.
    const tabHistPres = document.getElementById('tab-historial-presupuestos');
    if (tabHistPres) tabHistPres.style.display = modo === 'presupuestos' ? 'inline-block' : 'none';
    const secHistPres = document.getElementById('seccion-historial-presupuestos');
    if (secHistPres && modo !== 'presupuestos') secHistPres.style.display = 'none';

    // ARCA solo en presupuestos
    const arcaC = document.getElementById('arca-container');
    if (arcaC) arcaC.style.display = modo === 'presupuestos' ? 'block' : 'none';

    // Título y descripción de la sección guardados
    const tit = document.getElementById('titulo-guardados');
    const desc = document.getElementById('desc-guardados');
    const titForm = document.getElementById('titulo-form');
    if (modo === 'ofertas') {
        if (tit) tit.innerText = '📁 Ofertas Guardadas';
        if (desc) desc.innerText = 'Lista de ofertas de mantenimiento.';
        if (titForm) titForm.innerText = '🛠️ Nueva Oferta';
    } else {
        if (tit) tit.innerText = '📁 Presupuestos Guardados';
        if (desc) desc.innerText = 'Facturas y presupuestos en la nube.';
        if (titForm) titForm.innerText = '💰 Nuevo Presupuesto';
    }

    // La antigua pestaña Presupuestar se elimina: su acceso queda integrado en Crear Nuevo.
    const tabRep = document.getElementById('tab-reparaciones');
    if (tabRep) tabRep.style.display = 'none';
    const repRootHidden = document.getElementById('_rep-root');
    if (repRootHidden) repRootHidden.style.display = 'none';

    // Mostrar/ocultar campos según modo
    const contFecha = document.getElementById('container-fecha');
    const contFrec  = document.getElementById('container-frecuencia');
    if (contFecha) contFecha.style.display = modo === 'presupuestos' ? 'block' : 'none';
    if (contFrec)  contFrec.style.display  = modo === 'presupuestos' ? 'none'  : 'block';
    const labelGym = document.getElementById('label-gym');
    if (labelGym) labelGym.innerText = modo === 'presupuestos' ? 'Gimnasio / Cliente *' : 'Gimnasio *';

    // ── Auto-rellenar fecha con HOY si el campo está vacío ──────
    if (modo === 'presupuestos') {
        const inputFecha = document.getElementById('input-fecha-presup');
        if (inputFecha && !inputFecha.value.trim()) {
            const hoy = new Date();
            inputFecha.value = String(hoy.getDate()).padStart(2,'0') + '/' +
                               String(hoy.getMonth()+1).padStart(2,'0') + '/' +
                               hoy.getFullYear();
        }
    }

    // Limpiar reparaciones si estaban inyectadas
    const repRoot = document.getElementById('_rep-root');
    if (repRoot) repRoot.style.display = 'none';

    // Restaurar área de trabajo
    const areaTrab = document.getElementById('area-trabajo');
    if (areaTrab) areaTrab.style.display = 'block';

    switchTab('crear');
    // GARANTÍA EXTRA: forzar visibilidad del formulario en caso de race condition o error previo
    (function() {
        var sc = document.getElementById('seccion-crear');
        if (sc) sc.style.display = 'block';
        var at = document.getElementById('area-trabajo');
        if (at) at.style.display = 'block';
    })();
    // Limpiar form inline (limpiarFormulario no existe como función separada)
    const gymIn = document.getElementById('input-gym');
    if (gymIn) gymIn.value = '';
    const cuitIn = document.getElementById('input-cuit');
    if (cuitIn) cuitIn.value = '';
    const listaMaq = document.getElementById('lista-maquinas-dom');
    if (listaMaq) listaMaq.innerHTML = '';
    const burbs = document.getElementById('contenedor-burbujas-fecha');
    if (burbs) burbs.innerHTML = '';
    const detBurb = document.getElementById('detalle-motivo-burbuja');
    if (detBurb) detBurb.style.display = 'none';
    idEditando = null;
    try { agregarItem(); } catch(e) { console.warn('[inf-ui] agregarItem error:', e?.message || e); }
}

function switchTab(tab) {
    tabActivo = tab;
    const crear   = document.getElementById('seccion-crear');
    const creados = document.getElementById('seccion-creados');
    const arcaCont = document.getElementById('arca-container');
    const historialPres = document.getElementById('seccion-historial-presupuestos');
    const tabC = document.getElementById('tab-crear');
    const tabG = document.getElementById('tab-creados');
    const tabH = document.getElementById('tab-historial-presupuestos');

    if (crear) crear.style.display = tab === 'crear' ? 'block' : 'none';
    if (creados) creados.style.display = tab === 'creados' ? 'block' : 'none';
    if (historialPres) historialPres.style.display = tab === 'historial-presupuestos' ? 'block' : 'none';
    if (tabC) tabC.classList.toggle('activo', tab === 'crear');
    if (tabG) tabG.classList.toggle('activo', tab === 'creados');
    if (tabH) tabH.classList.toggle('activo', tab === 'historial-presupuestos');

    if (tab === 'crear') {
        if (tabC) { tabC.classList.add('activo'); }
        if (tabG) { tabG.classList.remove('activo'); }
        if (tabH) { tabH.classList.remove('activo'); }
        if (arcaCont) arcaCont.style.display = 'none';
        // Ocultar vista de reparaciones si estaba abierta
        const repRoot = document.getElementById('_rep-root');
        if (repRoot) repRoot.style.display = 'none';
        // Activar/desactivar tab de reparaciones
        const tabRep = document.getElementById('tab-reparaciones');
        if (tabRep) tabRep.classList.remove('activo');
    } else if (tab === 'historial-presupuestos') {
        if (modoApp !== 'presupuestos') { switchTab('crear'); return; }
        if (arcaCont) arcaCont.style.display = 'none';
        const repRoot = document.getElementById('_rep-root');
        if (repRoot) repRoot.style.display = 'none';
        const tabRep = document.getElementById('tab-reparaciones');
        if (tabRep) tabRep.classList.remove('activo');
        if (typeof cargarHistorialPresupuestosEmitidos === 'function') cargarHistorialPresupuestosEmitidos();
    } else if (tab === 'reparaciones') {
        if (crear)   crear.style.display   = 'none';
        if (creados) creados.style.display  = 'none';
        if (arcaCont) arcaCont.style.display = 'none';
        if (tabC) tabC.classList.remove('activo');
        if (tabG) tabG.classList.remove('activo');
        const tabRep = document.getElementById('tab-reparaciones');
        if (tabRep) tabRep.classList.add('activo');
        if (typeof mostrarVistaReparaciones === 'function') mostrarVistaReparaciones();
    } else {
        if (crear)   crear.style.display   = 'none';
        if (creados) creados.style.display  = 'block';
        if (tabC) { tabC.classList.remove('activo'); }
        if (tabG) { tabG.classList.add('activo'); }
        if (arcaCont) arcaCont.style.display = modoApp === 'presupuestos' ? 'block' : 'none';
        const repRoot = document.getElementById('_rep-root');
        if (repRoot) repRoot.style.display = 'none';
        const tabRep = document.getElementById('tab-reparaciones');
        if (tabRep) tabRep.classList.remove('activo');
        obtenerYRenderizarCreados();
    }
}


// Recibe metros y terminales para el armado del HTML
function agregarItem(tipoBase = "", desc = "", cant = 1, precioForzado = null, metros = 1, terminales = 2) {
    const contenedor = document.getElementById('lista-maquinas-dom');
    const idUnico = Date.now() + Math.random(); 
    const dictPrecios = modoApp === 'ofertas' ? PRECIOS_OFERTAS : PRECIOS_PRESUPUESTOS;
    
    let opcionesHTML = "";
    for (const [nombre, data] of Object.entries(dictPrecios)) {
        let lblPrecio = `(${data.moneda === 'USD' ? 'U$D' : '$'} ${data.precio.toLocaleString('es-AR')})`;
        opcionesHTML += `<option value="${nombre}">${lblPrecio}</option>`;
    }

    const div = document.createElement('div');
    div.className = "maquina-item";
    div.style.cssText = "background: white; padding: 15px; margin-bottom: 15px; border-radius: 8px; border-left: 4px solid #1a73e8; box-shadow: 0 1px 4px rgba(0,0,0,0.08);";
    div.id = `maq-${idUnico}`;
    
    let gridColumnas = modoApp === 'presupuestos' ? '1fr 1fr 1fr 1.2fr' : '1fr 1fr';

    div.innerHTML = `
        <div style="display:flex; justify-content:space-between; margin-bottom:10px;">
            <h4 style="margin:0; color:#1a73e8;">Ítem</h4>
            <span style="color:#d93025; font-weight:bold; cursor:pointer;" onclick="eliminarMaquinaDOM('${div.id}')">✖ Quitar</span>
        </div>
        <div style="display: grid; grid-template-columns: 1fr; gap: 10px;">
            
            <div>
                <label style="font-size: 12px; font-weight: bold; color: #5f6368;">Detalle / Marca:</label>
                <input type="text" class="maq-desc" value="${desc}" placeholder="Ej: Cinta StarTrac / Pantalla..." style="width:100%; padding:8px; border-radius:6px; border:1px solid #ccc;">
            </div>

            <div>
                <label style="font-size: 12px; font-weight: bold; color: #5f6368;">Componente:</label>
                <input type="text" class="maq-tipo" value="${tipoBase}" placeholder="Buscá en la lista o escribí libremente..." style="width:100%; padding:8px; border-radius:6px; border:1px solid #ccc; font-weight:bold;" oninput="actualizarPrecioItem(this); _mostrarSugerenciasComponente(this)" onfocus="_mostrarSugerenciasComponente(this)" autocomplete="off">
                <div class="maq-sugerencias"></div>
            </div>
            
            <div class="cable-options" style="display:none; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 5px; background: #f1f3f4; padding: 10px; border-radius: 6px; border-left: 3px solid #fbbc04;">
                <div>
                    <label style="font-size: 11px; font-weight: bold; color: #5f6368;">Metros de Cable:</label>
                    <input type="number" class="maq-metros" value="${metros}" min="0.1" step="0.1" oninput="actualizarPrecioItem(this.closest('.maquina-item').querySelector('.maq-tipo'))" style="width:100%; padding:6px; border-radius:4px; border:1px solid #ccc;">
                </div>
                <div>
                    <label style="font-size: 11px; font-weight: bold; color: #5f6368;">Cant. Terminales:</label>
                    <input type="number" class="maq-terminales" value="${terminales}" min="0" oninput="actualizarPrecioItem(this.closest('.maquina-item').querySelector('.maq-tipo'))" style="width:100%; padding:6px; border-radius:4px; border:1px solid #ccc;">
                </div>
            </div>

            <div style="display: grid; grid-template-columns: ${gridColumnas}; gap: 10px; margin-top: 5px;">
                <div>
                    <label style="font-size: 11px; font-weight: bold; color: #5f6368;">Cant:</label>
                    <input type="number" class="maq-cant" value="${cant}" min="1" oninput="calcularTotal()" style="width:100%; padding:8px; border-radius:6px; border:1px solid #ccc; text-align:center;">
                </div>
                <div>
                    <label style="font-size: 11px; font-weight: bold; color: #5f6368;">Unit. (ARS):</label>
                    <input type="number" class="maq-precio" placeholder="$" style="width:100%; padding:8px; border-radius:6px; border:1px solid #1a73e8; font-weight:bold;" oninput="calcularTotal()">
                </div>
                ${modoApp === 'presupuestos' ? `
                <div>
                    <label style="font-size: 11px; font-weight: bold; color:#d93025;">IVA 21%:</label>
                    <input type="text" class="maq-iva" disabled value="$0" style="width:100%; padding:8px; border-radius:6px; border:none; background:#fce8e6; color:#d93025; font-weight:bold;">
                </div>
                <div>
                    <label style="font-size: 11px; font-weight: bold; color:#0f9d58;">P. Final:</label>
                    <input type="text" class="maq-final" disabled value="$0" style="width:100%; padding:8px; border-radius:6px; border:none; background:#e6f4ea; color:#0f9d58; font-weight:bold;">
                </div>
                ` : ''}
            </div>

            ${modoApp === 'presupuestos' ? `
            <div class="maq-iva-config">
                <label for="iva-${idUnico}">Tratamiento de IVA:</label>
                <select id="iva-${idUnico}" class="maq-iva-modo" onchange="calcularTotal()">
                    <option value="con" selected>Con IVA (+21%)</option>
                    <option value="sin">Sin IVA (no adicionar)</option>
                </select>
            </div>` : ''}

            <!-- 🔥 PREVISUALIZACIÓN DE IMÁGENES DEL ÍTEM 🔥 -->
            <div style="margin-top:12px; border-top:1px dashed #e0e0e0; padding-top:10px;">
                <label style="font-size:11px; font-weight:800; color:#5f6368; text-transform:uppercase; letter-spacing:0.4px; cursor:pointer; display:flex; align-items:center; gap:6px;"
                       onclick="document.getElementById('img-input-${idUnico}').click()">
                    📎 Adjuntar foto del ítem (opcional)
                    <span style="background:#e8f0fe; color:#1a73e8; padding:2px 8px; border-radius:10px; font-size:11px;">+ Agregar</span>
                </label>
                <input type="file" id="img-input-${idUnico}" accept="image/*" multiple style="display:none;"
                       onchange="previewItemImages(this, 'img-preview-${idUnico}')">
                <div id="img-preview-${idUnico}" style="display:flex; flex-wrap:wrap; gap:6px; margin-top:8px;"></div>
            </div>
        </div>
    `;
    
    contenedor.appendChild(div);
    
    if (precioForzado !== null) {
        div.querySelector('.maq-precio').value = precioForzado;
        actualizarPrecioItem(div.querySelector('.maq-tipo'), true);
    } else if (tipoBase !== "") {
        actualizarPrecioItem(div.querySelector('.maq-tipo'));
    }
}

// 🔥 PREVISUALIZACIÓN DE IMÁGENES EN ÍTEMS 🔥
function previewItemImages(inputEl, previewContainerId) {
    const container = document.getElementById(previewContainerId);
    if (!container) return;

    Array.from(inputEl.files).forEach(file => {
        if (!file.type.startsWith('image/')) return;

        const reader = new FileReader();
        reader.onload = (e) => {
            const url = e.target.result;
            const thumb = document.createElement('div');
            thumb.className = 'foto-preview-thumb';
            thumb.innerHTML = `
                <img src="${url}" alt="${file.name}" title="${file.name}" loading="lazy"
                     onclick="abrirPreviewImagen('${url}')">
                <button class="foto-remove" title="Quitar foto"
                        onclick="this.parentElement.remove()">✕</button>
            `;
            container.appendChild(thumb);
        };
        reader.readAsDataURL(file);
    });
    inputEl.value = ''; // Resetear para permitir re-selección
}

function abrirPreviewImagen(url) {
    const modal = document.getElementById('modal-img-preview');
    const img   = document.getElementById('modal-img-preview-src');
    if (modal && img) {
        img.src = url;
        modal.classList.add('open');
    } else if (window.mostrarPreviaImagen) {
        window.mostrarPreviaImagen(url);
    }
}

function actualizarPrecioItem(inputElement, skipPriceUpdate = false) {
    const item = inputElement.closest('.maquina-item');
    const tipo = inputElement.value.trim();
    const inputPrecio = item.querySelector('.maq-precio');
    const dictPrecios = modoApp === 'ofertas' ? PRECIOS_OFERTAS : PRECIOS_PRESUPUESTOS;
    
    const cableOptions = item.querySelector('.cable-options');
    let isCable = tipo.toLowerCase().includes('cable');
    cableOptions.style.display = isCable ? 'grid' : 'none';

    // 🔥 Usar siempre el dólar real — valorDolarOficial se actualiza automáticamente 🔥
    const tasaDolar = valorDolarOficial;

    if (dictPrecios[tipo] && !skipPriceUpdate) {
        const info = dictPrecios[tipo];
        
        if (isCable) {
            let mts = parseFloat(item.querySelector('.maq-metros').value) || 0;
            let terms = parseInt(item.querySelector('.maq-terminales').value) || 0;
            let costoMtsUSD = mts * info.precio;
            let costoTermsUSD = terms * 10;
            let totalUSD = costoMtsUSD + costoTermsUSD;
            inputPrecio.value = Math.round(totalUSD * tasaDolar);
            
            // Mostrar info del dólar en el item si es USD
            let infoDiv = item.querySelector('.info-usd');
            if (!infoDiv) {
                infoDiv = document.createElement('div');
                infoDiv.className = 'info-usd';
                infoDiv.style.cssText = 'font-size:11px; color:#0f9d58; background:#e6f4ea; padding:4px 8px; border-radius:4px; margin-top:4px; font-weight:bold;';
                inputPrecio.parentElement.appendChild(infoDiv);
            }
            infoDiv.innerText = `U$D ${totalUSD.toFixed(2)} × $${tasaDolar.toLocaleString('es-AR')} = $${Math.round(totalUSD * tasaDolar).toLocaleString('es-AR')}`;
        } else if (info.moneda === "USD") {
            let precioEnPesos = Math.round(info.precio * tasaDolar);
            inputPrecio.value = precioEnPesos;
            
            // Mostrar info del dólar
            let infoDiv = item.querySelector('.info-usd');
            if (!infoDiv) {
                infoDiv = document.createElement('div');
                infoDiv.className = 'info-usd';
                infoDiv.style.cssText = 'font-size:11px; color:#0f9d58; background:#e6f4ea; padding:4px 8px; border-radius:4px; margin-top:4px; font-weight:bold;';
                inputPrecio.parentElement.appendChild(infoDiv);
            }
            infoDiv.innerText = `U$D ${info.precio} × $${tasaDolar.toLocaleString('es-AR')} = $${precioEnPesos.toLocaleString('es-AR')}`;
        } else {
            inputPrecio.value = Math.round(info.precio);
            // Quitar info de dólar si no aplica
            let infoDiv = item.querySelector('.info-usd');
            if (infoDiv) infoDiv.remove();
        }
    } 
    
    calcularTotal();
}

function eliminarMaquinaDOM(idDiv) {
    document.getElementById(idDiv).remove();
    calcularTotal();
}

function calcularTotal() {
    let subtotal = 0;
    let ivaAcumulado = 0;
    const items = document.querySelectorAll('.maquina-item');
    items.forEach(item => {
        const cant = parseInt(item.querySelector('.maq-cant').value) || 0;
        const precioUnitario = parseFloat(item.querySelector('.maq-precio').value) || 0;
        const subtotalItem = cant * precioUnitario;
        subtotal += subtotalItem;
        if (modoApp === 'presupuestos') {
            const modoIva = item.querySelector('.maq-iva-modo')?.value || 'con';
            const ivaItem = modoIva === 'con' ? subtotalItem * 0.21 : 0;
            const ivaCampo = item.querySelector('.maq-iva');
            const finalCampo = item.querySelector('.maq-final');
            if (ivaCampo) ivaCampo.value = `$${Math.round(ivaItem).toLocaleString('es-AR')}`;
            if (finalCampo) finalCampo.value = `$${Math.round(subtotalItem + ivaItem).toLocaleString('es-AR')}`;
            ivaAcumulado += ivaItem;
        }
    });
    let totalFinal = subtotal;
    if (modoApp === 'presupuestos') {
        totalFinal = subtotal + ivaAcumulado;
        const subEl = document.getElementById('subtotal-precio');
        const ivaEl = document.getElementById('iva-precio');
        if (subEl) subEl.innerText = `$${Math.round(subtotal).toLocaleString('es-AR')}`;
        if (ivaEl) ivaEl.innerText = `$${Math.round(ivaAcumulado).toLocaleString('es-AR')}`;
    }
    const totalEl = document.getElementById('input-total-manual');
    if (totalEl) totalEl.value = Math.round(totalFinal);
    return totalFinal;
}

function _normalizarClaveClientePpto(v) {
    return String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
}
function _autocompletarDatosClientePresupuesto(nombre) {
    const key = _normalizarClaveClientePpto(nombre);
    const clientes = window._clientesPresupuestoCache || [];
    const match = clientes.find(c => _normalizarClaveClientePpto(c.nombre) === key);
    const cuitInput = document.getElementById('input-cuit');
    if (cuitInput) cuitInput.value = match && match.cuit ? String(match.cuit).trim() : '';
    return match || null;
}
function _escapeHtmlPpto(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function _mostrarSugerenciasComponente(input) {
    const item = input.closest('.maquina-item');
    if (!item) return;
    const query = _normalizarClaveClientePpto(input.value);
    let box = item.querySelector('.maq-sugerencias');
    if (!box) {
        box = document.createElement('div');
        box.className = 'maq-sugerencias';
        // El menú ocupa su propio espacio debajo del input: nunca tapa el texto.
        box.style.cssText = 'position:relative;display:block;width:100%;z-index:20;';
        input.insertAdjacentElement('afterend', box);
    }
    const catalogo = Object.entries(PRECIOS_PRESUPUESTOS || {});
    const resultados = catalogo.filter(([nombre]) => !query || _normalizarClaveClientePpto(nombre).includes(query)).slice(0,12);
    if (!resultados.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<div style="position:relative;width:100%;max-height:230px;overflow:auto;margin-top:6px;background:var(--inf-card,#20283a);border:1px solid var(--inf-border,#475569);border-radius:9px;box-shadow:0 8px 20px #0005;">` +
        resultados.map(([nombre,info]) => {
            const usd = info.moneda === 'USD';
            const ars = usd ? Math.round(Number(info.precio||0) * (Number(valorDolarOficial)||1000)) : Math.round(Number(info.precio||0));
            const price = usd ? `U$D ${Number(info.precio||0).toLocaleString('es-AR')} · $${ars.toLocaleString('es-AR')} + IVA` : `$${ars.toLocaleString('es-AR')} + IVA`;
            return `<button type="button" data-componente="${_escapeHtmlPpto(nombre)}" style="display:flex;width:100%;justify-content:space-between;gap:12px;text-align:left;padding:10px 12px;background:transparent;border:0;border-bottom:1px solid var(--inf-border,rgba(255,255,255,.08));color:var(--inf-text,#f8fafc);cursor:pointer;"><span style="font-weight:750">${_escapeHtmlPpto(nombre)}</span><span style="white-space:nowrap;color:var(--inf-muted,#94a3b8);font-size:11px">${price}</span></button>`;
        }).join('') + '</div>';
    box.querySelectorAll('button[data-componente]').forEach(btn => btn.addEventListener('click', () => {
        input.value = btn.dataset.componente;
        box.innerHTML = '';
        actualizarPrecioItem(input);
    }));
}

// Completa CUIT también cuando el nombre se escribe/pega manualmente y no se elige del menú.
document.addEventListener('DOMContentLoaded', () => {
    const gym = document.getElementById('input-gym');
    if (gym) {
        gym.addEventListener('change', () => {
            if (modoApp === 'presupuestos') _autocompletarDatosClientePresupuesto(gym.value.trim());
        });
        gym.addEventListener('blur', () => setTimeout(() => {
            if (modoApp === 'presupuestos') _autocompletarDatosClientePresupuesto(gym.value.trim());
        }, 120));
    }
});

function filtrarGimnasiosPersonalizado() {
    const input = document.getElementById('input-gym');
    const normalizarBusqueda = x => String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "");
    const texto = normalizarBusqueda(input.value);
    const sugerenciasBox = document.getElementById('sugerencias-gym');
    
    // Limpiamos lo anterior
    document.getElementById('contenedor-burbujas-fecha').innerHTML = '';
    document.getElementById('detalle-motivo-burbuja').style.display = 'none';

    if (!texto) {
        sugerenciasBox.style.display = 'none';
        return;
    }

    const listaUsar = modoApp === 'ofertas' ? globalGymsOfertas : globalGymsPresupuestos;
    const vistos = new Set();
    const filtrados = listaUsar.filter(g => {
        const key = String(g || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
        if (!key || vistos.has(key) || !normalizarBusqueda(g).includes(texto)) return false;
        vistos.add(key); return true;
    });

    sugerenciasBox.innerHTML = '';
    
    if (filtrados.length === 0) {
        sugerenciasBox.style.display = 'none';
        return;
    }

    filtrados.forEach(gym => {
        const div = document.createElement('div');
        div.className = "sugerencia-item";
        div.innerText = gym;
        
        div.onclick = () => {
            input.value = gym;
            sugerenciasBox.style.display = 'none'; // Cerramos la lista
            if (modoApp === 'presupuestos') {
                const clienteMatch = _autocompletarDatosClientePresupuesto(gym);
                const cuitInput = document.getElementById('input-cuit');
                if (cuitInput && !clienteMatch?.cuit) cuitInput.value = '';
            }
            
            // 🔥 IMPORTANTE: Forzamos que aparezcan las burbujas
            if (modoApp === 'presupuestos') {
                mostrarBurbujasFecha(gym);
            }
        };
        sugerenciasBox.appendChild(div);
    });

    sugerenciasBox.style.display = 'block';
}
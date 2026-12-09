function obtenerHistorialPresupuestosEmitidos(payload) {
  try {
    const ss = getSpreadsheet();
    const sheet = ss.getSheetByName(PLANILLA_EMITIDOS);
    if (!sheet || sheet.getLastRow() < 2) return [];

    // Leer cada fuente de contactos una sola vez. La versión anterior llamaba
    // _sfBuscarDatosClientePresupuesto_ por cada presupuesto y releía ambas hojas
    // repetidamente, lo que hacía lenta la carga cuando crecía el historial.
    const normalizarNombre = v => String(v == null ? "" : v).toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
    const normalizarCuit = v => String(v == null ? "" : v).replace(/\D/g, "");
    const extraerCorreos = v => {
      const encontrados = String(v == null ? "" : v).match(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+/gi) || [];
      return encontrados.map(x => x.replace(/[.,;:]+$/g, "").trim().toLowerCase());
    };
    const porCuit = new Map(), porNombre = new Map();
    const cargarContactos = (nombreHoja, mapa) => {
      const sh = ss.getSheetByName(nombreHoja);
      if (!sh || sh.getLastRow() < 2) return;
      const values = sh.getDataRange().getValues();
      const hs = values[0].map(_sfNormalizarHeader_);
      const ix = aliases => {
        for (const a of aliases) { const p = hs.indexOf(_sfNormalizarHeader_(a)); if (p >= 0) return p; }
        return -1;
      };
      const iGym = ix(["cliente", "gimnasio", "nombre", "consorcio"]);
      const iCuit = ix(["cuit", "cuil", "cuit cuil"]);
      const iMail = ix(["correo", "correo electronico", "mail", "e-mail", "email"]);
      for (let n=1; n<values.length; n++) {
        const row=values[n];
        const mails=iMail>=0?extraerCorreos(row[iMail]):[];
        if (!mails.length) continue;
        const c= iCuit>=0 ? normalizarCuit(row[iCuit]) : "";
        const g= iGym>=0 ? normalizarNombre(row[iGym]) : "";
        if (c) { if(!porCuit.has(c)) porCuit.set(c,new Set()); mails.forEach(m=>porCuit.get(c).add(m)); }
        if (g) { if(!porNombre.has(g)) porNombre.set(g,new Set()); mails.forEach(m=>porNombre.get(g).add(m)); }
      }
    };
    cargarContactos(PLANILLA_ABONOS, {gym:1,cuit:3,correo:8});
    cargarContactos("No Abonados", {gym:0,cuit:1,correo:2});

    const data = sheet.getDataRange().getValues();
    const headers = data[0].map(_sfNormalizarHeader_);
    const col = aliases => {
      for (const a of aliases) { const ix=headers.findIndex(h=>h===_sfNormalizarHeader_(a)); if(ix>=0) return ix; }
      return -1;
    };
    const iFecha=col(["fecha"]), iCreado=col(["creado"]),
      iCliente=col(["nombre","cliente","gimnasio"]), iTotal=col(["importe","total"]),
      iTipo=col(["tipo"]), iEstado=col(["estado","presupuesto"]), iUrl=col(["url pdf"]),
      iCarpeta=col(["carpeta drive"]), iDoc=col(["id documento"]), iPago=col(["estado de pago"]),
      iDestino=col(["id reparacion"]), iCuit=col(["cuit","cuil","cuit cuil"]),
      iItems=col(["items json","items"]), iTipoFactura=col(["tipo factura"]),
      iNumeroFactura=col(["numero factura","número factura"]), iEnviado=col(["fecha enviado"]),
      iAprobado=col(["fecha aprobado"]), iFacturado=col(["fecha facturado"]),
      iArchivo=col(["id archivo drive","archivo drive"]);
    const out=[];
    for (let n=1; n<data.length; n++) {
      const r=data[n];
      const id=iDoc>=0?String(r[iDoc]||""):"";
      const url=iUrl>=0?String(r[iUrl]||""):"";
      const cliente=iCliente>=0?String(r[iCliente]||""):"";
      if (!id && !cliente && !url) continue;
      const tipo=iTipo>=0?String(r[iTipo]||"Presupuesto"):"Presupuesto";
      if (tipo && !tipo.toLowerCase().includes("presupuesto")) continue;
      const cuit=iCuit>=0?String(r[iCuit]||""):"";
      const mails=(normalizarCuit(cuit).length===11?porCuit.get(normalizarCuit(cuit)):null) || porNombre.get(normalizarNombre(cliente)) || new Set();
      const fecha=iFecha>=0?r[iFecha]:"";
      const creado=iCreado>=0?r[iCreado]:"";
      const fechaOrden=parseDateSeguro(creado)||parseDateSeguro(fecha);
      let items=[];
      try { const v=iItems>=0?r[iItems]:[]; items=Array.isArray(v)?v:JSON.parse(String(v||"[]")); } catch(e) {}
      out.push({
        id, fecha, ordenTs:fechaOrden?fechaOrden.getTime():0,
        cliente, total:iTotal>=0?r[iTotal]:0, tipo:"Presupuesto",
        estado:iEstado>=0?r[iEstado]:"Pendiente de envío",
        estadoPago:iPago>=0?r[iPago]:"Pendiente de pago",
        idReparacion:iDestino>=0?String(r[iDestino]||""):"", url,
        carpetaUrl:iCarpeta>=0?r[iCarpeta]:"",
        archivoId:iArchivo>=0?String(r[iArchivo]||""):"", cuit, items,
        tipoFactura:iTipoFactura>=0?String(r[iTipoFactura]||""):"",
        numeroFactura:iNumeroFactura>=0?String(r[iNumeroFactura]||""):"",
        fechaEnviado:iEnviado>=0?r[iEnviado]:"", fechaAprobado:iAprobado>=0?r[iAprobado]:"",
        fechaFacturado:iFacturado>=0?r[iFacturado]:"", correo:Array.from(mails).join(",")
      });
    }
    return out.sort((a,b)=>b.ordenTs-a.ordenTs);
  } catch(e) {
    throw new Error("No se pudo cargar el historial de presupuestos emitidos: " + e.message);
  }
}
// Plazo total del chat, incluida la consulta de MongoDB.
const TIEMPO_MAXIMO_CHAT_MS = 120000;
// Debe coincidir con LIMITE_PREGUNTA del gateway.
const LIMITE_PREGUNTA = 600;

const parametrosChat = new URLSearchParams(location.search);
const referenciaChat = parametrosChat.get("fecha");
let alertaChat = $("chat_pagina") && referenciaChat && Number.isFinite(Date.parse(referenciaChat))
  && VARIABLES.includes(parametrosChat.get("variable")) ? {
    fecha: referenciaChat, variable: parametrosChat.get("variable"), lecturaId: parametrosChat.get("lecturaId")
  } : null;
function mostrarReferenciaChat() {
  $("alerta_chat").hidden = !alertaChat;
  if (alertaChat) $("referencia_chat").textContent = "Alerta de " + UMBRALES[alertaChat.variable].nombre + " · " + formatearFecha(alertaChat.fecha);
  const sugerencias = alertaChat ? ["¿Por qué esta alerta?", "pH", "Ver predicción"] : ["Último pH", "Turbidez actual", "Última lectura"];
  if ($("consultas_rapidas")) {
    [...$("consultas_rapidas").children].forEach((b,i) => b.textContent = sugerencias[i]);
  }
}
const MENSAJE_BIENVENIDA = "¿Qué quieres consultar del tanque seleccionado? Puedes pedir la última medición o comparar sus parámetros.";
const MENSAJE_ERROR = "No pude conectar con el servicio de análisis en este momento. Mientras tanto, puedes revisar la categoría de calidad y los valores del Dashboard. Si el problema continúa, avisa al administrador del sistema.";
const MENSAJE_LARGO = `Tu pregunta supera el límite de ${LIMITE_PREGUNTA} caracteres. Resume tu consulta e inténtalo de nuevo.`;
const MENSAJE_DETENIDO = "Generación detenida. Puedes escribir otra pregunta cuando quieras.";

let chatEnviando = false;
// AbortController de la generación en curso; permite el botón Detener.
let chatAbort = null;
// Metadatos del último evento 'meta' recibido (tanque, fecha de lectura, origen).
let ultimoMetaChat = null;
// Historial reciente de la conversación para que la IA mantenga el contexto.
let chatHistorial = [];

// Devuelve la hora actual en formato corto para la marca de tiempo del mensaje.
function horaChat() {
  return new Date().toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit" });
}

// Agrega texto al mensaje respetando saltos de línea y viñetas sin usar innerHTML.
function agregarTextoFormateado(contenedor, texto) {
  const lineas = String(texto ?? "").replace(/\r/g, "").split("\n");
  let lista = null;

  const agregarEnLinea = (nodo, cadena) => {
    // Convierte **negrita** en <strong> y limpia marcas de Markdown sueltas.
    cadena.split(/\*\*(.+?)\*\*/g).forEach((parte, indice) => {
      if (!parte) return;
      if (indice % 2) nodo.append(Object.assign(document.createElement("strong"), { textContent: parte }));
      else nodo.append(document.createTextNode(parte.replace(/[*_`#]/g, "")));
    });
  };

  const cerrarLista = () => { lista = null; };

  for (const lineaOriginal of lineas) {
    const linea = lineaOriginal.trim();
    if (!linea) { cerrarLista(); continue; }

    const vineta = linea.match(/^(?:[-•*]|\d+[.)])\s+(.*)$/);
    if (vineta) {
      if (!lista) {
        lista = document.createElement("ul");
        contenedor.append(lista);
      }
      const elemento = document.createElement("li");
      agregarEnLinea(elemento, vineta[1]);
      lista.append(elemento);
      continue;
    }

    cerrarLista();
    const parrafo = document.createElement("p");
    agregarEnLinea(parrafo, linea);
    contenedor.append(parrafo);
  }
}

// Añade al historial un mensaje del usuario o de la IA sin avatares, solo burbujas limpias.
function agregarMensaje(autor, texto) {
  const esIA = autor === "ia";
  const mensaje = document.createElement("li");
  mensaje.dataset.autor = autor;

  const burbuja = document.createElement("div");
  burbuja.className = "chat_burbuja";

  const cuerpo = document.createElement("div");
  cuerpo.className = "chat_texto";
  agregarTextoFormateado(cuerpo, texto);

  burbuja.append(cuerpo);

  if (esIA) {
    const copiar = document.createElement("button");
    copiar.type = "button";
    copiar.className = "chat_copiar";
    copiar.innerHTML = '<svg class="icono" aria-hidden="true"><use href="#i_copiar"/></svg> Copiar';
    copiar.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(cuerpo.textContent);
        copiar.lastChild.textContent = " Copiado";
        setTimeout(() => { copiar.lastChild.textContent = " Copiar"; }, 1800);
      } catch {
        copiar.lastChild.textContent = " No se pudo copiar";
        setTimeout(() => { copiar.lastChild.textContent = " Copiar"; }, 1800);
      }
    });
    burbuja.append(copiar);
  }

  mensaje.append(burbuja);
  $("chat_mensajes").append(mensaje);
  $("chat_mensajes").scrollTop = $("chat_mensajes").scrollHeight;
  return mensaje;
}

// Actualiza el texto de contexto del encabezado con el tanque y la clasificación vigente.
function actualizarContextoChat(ultima) {
  // Solo aplica al chat flotante del dashboard; en la página completa no hay contexto
  if (!$("chat_contexto_texto") || !ultima) return;
  const tanque = typeof nombreTanque === "function" ? nombreTanque(ultima.nodoId) : ultima.nodoId;
  $("chat_contexto_texto").textContent = `En línea · ${tanque} · Calidad ${ultima.clasificacion.toLowerCase()}`;
}

// Detiene la generación en curso si la hay.
function detenerGeneracion() {
  if (chatAbort) chatAbort.abort();
}

// Limpia el historial y comienza una conversación nueva con el saludo inicial.
function nuevaConversacion() {
  detenerGeneracion();
  chatHistorial = [];
  $("chat_mensajes").replaceChildren();
  agregarMensaje("ia", alertaChat ? "¿Qué quieres saber de la medición que generó esta alerta?" : MENSAJE_BIENVENIDA);
  $("chat_entrada").value = "";
  actualizarContadorChat();
  $("chat_estado").hidden = true;
  $("chat_entrada").focus();
}

// Abre el chat y, opcionalmente, envía una pregunta inicial desde el panel de interpretación.
function abrirChat(preguntaInicial) {
  $("chat_ia").hidden = false;
  $("boton_chat").hidden = true;
  if (!$("chat_mensajes").children.length) agregarMensaje("ia", alertaChat ? "¿Qué quieres saber de la medición que generó esta alerta?" : MENSAJE_BIENVENIDA);
  if (preguntaInicial) enviarPregunta(preguntaInicial);
  else $("chat_entrada").focus();
}

function cerrarChat() {
  $("chat_ia").hidden = true;
  $("boton_chat").hidden = false;
  $("boton_chat").focus();
}

// Entrada flexible: se aceptan errores de escritura, texto pegado, símbolos
// (µS/cm), comillas, emojis y saltos de línea. Solo se quitan caracteres de
// control que no tienen sentido en una pregunta.
function limpiarPregunta(texto) {
  return String(texto ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

// Respuesta simulada. En producción el backend consulta la IA con la lectura y los registros recientes.
function responderDemo(pregunta) {
  const ultima = (typeof nodoActual === "function" && $("selector_tanque")) ? ultimaLectura(nodoActual()) : lecturas.at(-1);
  if (!ultima) return "Aún no hay lecturas disponibles para analizar. Intenta de nuevo cuando el sensor envíe datos.";
  const reporteDemo = REPORTES_DEMO[ultima.clasificacion] || REPORTES_DEMO["Aceptable"];
  const preguntaNormalizada = pregunta.toLowerCase();
  const resumen = `Última lectura: pH ${ultima.ph.toFixed(1)}, turbidez ${ultima.turbidez.toFixed(1)} NTU, conductividad ${ultima.conductividad.toFixed(0)} µS/cm. Clasificación: ${ultima.clasificacion}.`;
  const consejo = reporteDemo[1].join(". ");
  if (/beb|consum|tomar|cocin|segur|apta|interpret|lectura|diagn|recomend/.test(preguntaNormalizada)) return `${resumen}\n${reporteDemo[0]}\n${consejo}.`;
  if (/turbidez/.test(preguntaNormalizada)) return `La turbidez mide qué tan turbia está el agua por sedimentos. El límite de referencia es ${UMBRALES.turbidez.max} NTU y ahora está en ${ultima.turbidez.toFixed(1)} NTU. Después de lluvias suele subir.`;
  if (/conductividad/.test(preguntaNormalizada)) return `La conductividad indica la cantidad de sales disueltas. Ahora está en ${ultima.conductividad.toFixed(0)} µS/cm y el límite es ${UMBRALES.conductividad.max}.`;
  if (/ph|riego|agua|tanque|sensor|bater/.test(preguntaNormalizada)) return `${resumen}\nPara riego, estos valores son aceptables mientras la clasificación no sea "No apta".`;
  return "Soy un asistente especializado en el monitoreo del agua de tu comunidad. Hazme preguntas sobre la calidad del agua o las recomendaciones de uso.";
}

// Actualiza el contador de caracteres del compositor.
function actualizarContadorChat() {
  const entrada = $("chat_entrada");
  const contador = $("chat_contador");
  if (entrada && contador) {
    contador.textContent = `${entrada.value.length}/${LIMITE_PREGUNTA}`;
    contador.dataset.activo = entrada.value.length > 0 ? "si" : "no";
  }
  // El textarea crece con el texto hasta un máximo razonable.
  if (entrada) {
    entrada.style.height = "auto";
    entrada.style.height = `${Math.min(entrada.scrollHeight, 150)}px`;
  }
}

// Bloquea el envío mientras se espera la respuesta para evitar consultas duplicadas.
function establecerEstadoEnvio(activo) {
  chatEnviando = activo;
  $("chat_estado").hidden = !activo;
  $("boton_enviar_chat").disabled = activo;
  if ($("boton_detener_chat")) $("boton_detener_chat").hidden = !activo;
  $("chat_entrada").setAttribute("aria-busy", activo ? "true" : "false");
  if (!activo) $("chat_mensajes").scrollTop = $("chat_mensajes").scrollHeight;
}

// Llama al chat del gateway y procesa el flujo NDJSON: meta, token, fin, error.
async function llamarApiChat(cuerpo, { onMeta, onToken, onFin, signal } = {}) {
  let respuesta;
  try {
    respuesta = await fetch(CONFIG.apiBase + CONFIG.endpoints.chat, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${sesion?.token ?? ""}` },
      body: JSON.stringify(cuerpo),
      signal
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new Error(`No se pudo conectar con el gateway en ${window.location.origin}. Verifica que esté ejecutándose.`);
  }

  if (respuesta.status === 401 && sesion?.token) {
    sesion = null;
    sessionStorage.removeItem(CLAVE_SESION);
    window.location.replace("login.html");
    throw new Error("La sesión expiró. Vuelve a iniciar sesión.");
  }

  if (!respuesta.ok) {
    let mensaje = `Error ${respuesta.status}`;
    try {
      const cuerpoError = await respuesta.json();
      if (cuerpoError?.message) mensaje = cuerpoError.message;
    } catch {
      // La respuesta no traía JSON; se conserva el mensaje genérico.
    }
    throw new Error(mensaje);
  }

  const lector = respuesta.body?.getReader?.();
  if (!lector) throw new Error("El servidor no devolvió un flujo de respuesta válido.");

  const decodificador = new TextDecoder();
  let buffer = "";
  const procesarLinea = (linea) => {
    if (!linea.trim()) return null;
    let evento;
    try { evento = JSON.parse(linea); } catch { return null; }
    if (evento.tipo === "meta") onMeta?.(evento);
    else if (evento.tipo === "token" && typeof evento.texto === "string") onToken?.(evento.texto);
    else if (evento.tipo === "fin") onFin?.(evento);
    else if (evento.tipo === "error") throw new Error(evento.message || "Error del servidor");
    return evento;
  };

  const limite = new Promise((_, rechazar) => setTimeout(() => rechazar(new Error("tiempo agotado")), TIEMPO_MAXIMO_CHAT_MS));
  const consumir = (async () => {
    while (true) {
      const { done, value } = await lector.read();
      if (done) break;
      buffer += decodificador.decode(value, { stream: true });
      let corte;
      while ((corte = buffer.indexOf("\n")) >= 0) {
        procesarLinea(buffer.slice(0, corte));
        buffer = buffer.slice(corte + 1);
      }
    }
    buffer += decodificador.decode();
    if (buffer.trim()) procesarLinea(buffer);
  })();

  await Promise.race([consumir, limite]);
}

// Sección plegable con los datos verificables usados para generar la respuesta.
function agregarProgresoChat(burbuja, meta, fin) {
  const detalles = document.createElement("details");
  detalles.className = "chat_progreso";
  const resumen = document.createElement("summary");
  resumen.textContent = "Progreso y datos consultados";
  const lista = document.createElement("ul");

  const agregarLinea = (etiqueta, valor) => {
    if (valor === null || valor === undefined || valor === "") return;
    const item = document.createElement("li");
    const fuerte = document.createElement("strong");
    fuerte.textContent = etiqueta + ": ";
    item.append(fuerte, document.createTextNode(valor));
    lista.append(item);
  };

  const estado = fin?.cancelado ? "Detenida por el usuario"
    : fin?.fuente === "openrouter" ? "Respuesta generada por la IA"
    : "Respuesta de respaldo (Análisis local)";
  agregarLinea("Estado", estado);
  agregarLinea("Tanque", meta?.tanque ? (typeof nombreTanque === "function" ? nombreTanque(meta.tanque) : meta.tanque) : null);
  agregarLinea("Lectura utilizada", meta?.fechaLectura ? formatearFecha(meta.fechaLectura) : null);
  agregarLinea("Registros consultados", meta?.registros != null ? String(meta.registros) : null);
  agregarLinea("Fuente de datos", meta?.origen === "base_de_datos" ? "Base de datos" : meta?.origen ? "Base de datos de prueba" : null);
  agregarLinea("Proveedor", fin?.fuente === "openrouter" ? `OpenRouter · ${fin.modelo || "modelo configurado"}` : fin ? "Reglas locales" : null);

  detalles.append(resumen, lista);
  burbuja.append(detalles);
}

// Muestra el aviso de que la respuesta es un análisis local, no del proveedor.
function marcarAnalisisLocal(burbuja) {
  const etiqueta = document.createElement("p");
  etiqueta.className = "chat_etiqueta_fuente";
  const fuerte = document.createElement("strong");
  fuerte.textContent = "Análisis local";
  etiqueta.append(fuerte, document.createTextNode(" — el proveedor de IA no respondió; respuesta generada con las reglas del sistema."));
  burbuja.insertBefore(etiqueta, burbuja.querySelector(".chat_texto"));
}

async function enviarPregunta(preguntaOriginal) {
  if (chatEnviando) return;
  const pregunta = limpiarPregunta(preguntaOriginal);
  if (!pregunta) return;
  if (pregunta.length > LIMITE_PREGUNTA) {
    agregarMensaje("ia", MENSAJE_LARGO);
    return;
  }

  agregarMensaje("usuario", pregunta);
  $("chat_entrada").value = "";
  actualizarContadorChat();
  establecerEstadoEnvio(true);
  ultimoMetaChat = null;

  const selector = $("selector_tanque") || $("tanque_chat");
  const nodoId = selector.value;
  const abort = new AbortController();
  chatAbort = abort;

  // Burbuja de la IA que se va llenando conforme llegan los fragmentos.
  const mensajeIA = agregarMensaje("ia", "");
  const cuerpoIA = mensajeIA.querySelector(".chat_texto");
  const burbujaIA = mensajeIA.querySelector(".chat_burbuja");
  let textoParcial = "";
  let textoRenderizado = "";
  let programarRender = false;
  const alFrame = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn) => setTimeout(fn, 0);
  const renderParcial = () => {
    if (programarRender) return;
    programarRender = true;
    alFrame(() => {
      programarRender = false;
      if (textoParcial === textoRenderizado) return;
      textoRenderizado = textoParcial;
      cuerpoIA.replaceChildren();
      agregarTextoFormateado(cuerpoIA, textoParcial);
      $("chat_mensajes").scrollTop = $("chat_mensajes").scrollHeight;
    });
  };

  const estadoChat = $("chat_estado");
  const textoEstado = estadoChat?.querySelector("span:last-child");
  const marcarEstado = (texto) => { if (textoEstado) textoEstado.textContent = texto; };

  let finEvento = null;

  try {
    if (!nodoId) throw new Error("Sin tanque");

    if (CONFIG.usarDatosDemo) {
      // Modo demostración sin backend: respuesta simulada local.
      const respuesta = await new Promise((resolver) => setTimeout(() => resolver(responderDemo(pregunta)), 700));
      if (abort.signal.aborted) throw new DOMException("Detenido", "AbortError");
      textoParcial = respuesta;
      renderParcial();
      finEvento = { fuente: "local" };
    } else {
      await llamarApiChat(
        { nodoId, pregunta, alerta: alertaChat, historial: chatHistorial.slice(-8) },
        {
          signal: abort.signal,
          onMeta: (meta) => {
            ultimoMetaChat = meta;
            marcarEstado("Generando respuesta…");
          },
          onToken: (trozo) => { textoParcial += trozo; renderParcial(); },
          onFin: (evento) => { finEvento = evento; }
        }
      );
    }

    if (selector.value !== nodoId) return;
    if ($("selector_tanque") && finEvento?.lectura && finEvento.lectura.fecha !== ultimaLectura(nodoId)?.fecha) {
      lecturas.push(finEvento.lectura);
      lecturas.sort((a, b) => Date.parse(a.fecha) - Date.parse(b.fecha));
      actualizarDashboard();
      renderEstadoNodos();
      filtrarLecturas();
    }

    // Dibuja el texto final completo y la sección de progreso.
    cuerpoIA.replaceChildren();
    agregarTextoFormateado(cuerpoIA, textoParcial || finEvento?.respuesta || "");
    textoRenderizado = textoParcial;
    if (finEvento?.fuente === "local") marcarAnalisisLocal(burbujaIA);
    agregarProgresoChat(burbujaIA, ultimoMetaChat, finEvento);
    $("chat_mensajes").scrollTop = $("chat_mensajes").scrollHeight;

    const respuestaFinal = textoParcial || finEvento?.respuesta || "";
    if (respuestaFinal && !abort.signal.aborted) {
      chatHistorial.push({ rol: "usuario", contenido: pregunta }, { rol: "ia", contenido: respuestaFinal });
      chatHistorial = chatHistorial.slice(-12);
    }
  } catch (error) {
    if (error?.name === "AbortError" || abort.signal.aborted) {
      // Detención voluntaria: se conserva lo escrito y se avisa.
      cuerpoIA.replaceChildren();
      agregarTextoFormateado(cuerpoIA, (textoParcial || "") + (textoParcial ? "\n\n" : "") + MENSAJE_DETENIDO);
      agregarProgresoChat(burbujaIA, ultimoMetaChat, { cancelado: true });
      $("chat_mensajes").scrollTop = $("chat_mensajes").scrollHeight;
    } else if (selector.value === nodoId) {
      mensajeIA.remove();
      if (alertaChat && /medici[oó]n de la alerta/i.test(error?.message || "")) {
        agregarMensaje("ia", "No pude recuperar la medición de la alerta. Vuelve a abrirla desde las notificaciones.");
      } else {
        agregarMensajeError(error?.message || MENSAJE_ERROR, pregunta);
      }
    }
  } finally {
    chatAbort = null;
    establecerEstadoEnvio(false);
    $("chat_entrada").focus();
  }
}

// Mensaje de error con opción de reintentar la misma pregunta.
function agregarMensajeError(mensaje, pregunta) {
  const li = agregarMensaje("ia", mensaje);
  const burbuja = li.querySelector(".chat_burbuja");
  const reintentar = document.createElement("button");
  reintentar.type = "button";
  reintentar.className = "chat_copiar chat_reintentar";
  reintentar.textContent = "Reintentar";
  reintentar.addEventListener("click", () => enviarPregunta(pregunta));
  burbuja.append(reintentar);
}

async function prepararTanqueChat() {
  const selector = $("tanque_chat");
  try {
    await cargarTanques();
    selector.replaceChildren(...tanques.map(t => new Option(t.nombre, t.nodoId)));
    const elegido = alertaChat ? parametrosChat.get("nodoId") : sessionStorage.getItem("tanqueElegido");
    if (alertaChat) {
      selector.value = elegido;
      mostrarReferenciaChat();
      if (selector.value) sessionStorage.setItem("tanqueElegido", elegido);
    }
    if (tanques.some(t => t.nodoId === elegido)) selector.value = elegido;
    selector.disabled = !selector.value;
    if (!selector.value) {
      $("chat_mensajes").replaceChildren();
      agregarMensaje("ia", "Todavía no hay tanques registrados en la base de datos. Vuelve a abrir el chat cuando se reciba la primera medición.");
      $("boton_nueva_conversacion").disabled = true;
    }
  } catch {
    agregarMensaje("ia", MENSAJE_ERROR);
  }
}

function conectarChat() {
  // El chat existe en dos contextos: ventana flotante del dashboard y página completa chat.html.
  const esFlotante = Boolean($("boton_chat"));
  const esPagina = Boolean($("chat_pagina"));
  if (!esFlotante && !esPagina) return;

  if (esFlotante) {
    $("boton_chat").addEventListener("click", () => abrirChat());
    $("boton_interpretar")?.addEventListener("click", () => abrirChat("Interpreta la última lectura del tanque y dame recomendaciones."));
    $("boton_cerrar_chat")?.addEventListener("click", cerrarChat);
    document.addEventListener("keydown", (evento) => {
      if (evento.key === "Escape" && $("chat_ia") && !$("chat_ia").hidden) cerrarChat();
    });
  } else if (!$("chat_mensajes").children.length) {
    agregarMensaje("ia", alertaChat ? "¿Qué quieres saber de la medición que generó esta alerta?" : MENSAJE_BIENVENIDA);
    $("chat_entrada").focus();
  }

  if (esPagina) {
    const activar = disponible => {
      $("chat_entrada").disabled = !disponible;
      $("boton_enviar_chat").disabled = !disponible;
    };
    activar(false);
    prepararTanqueChat().then(() => activar(Boolean($("tanque_chat").value)));
  }
  ($("selector_tanque") || $("tanque_chat")).addEventListener("change", evento => {
    if (alertaChat) {
      alertaChat = null;
      history.replaceState(null, "", location.pathname);
      mostrarReferenciaChat();
    }
    sessionStorage.setItem("tanqueElegido", evento.target.value);
    nuevaConversacion();
  });
  $("boton_nueva_conversacion")?.addEventListener("click", nuevaConversacion);
  $("form_chat")?.addEventListener("submit", (evento) => { evento.preventDefault(); enviarPregunta($("chat_entrada").value); });
  $("chat_entrada")?.addEventListener("input", actualizarContadorChat);
  // Enter envía; Shift+Enter inserta un salto de línea.
  $("chat_entrada")?.addEventListener("keydown", (evento) => {
    if (evento.key === "Enter" && !evento.shiftKey) {
      evento.preventDefault();
      $("form_chat")?.requestSubmit();
    }
  });
  $("boton_detener_chat")?.addEventListener("click", () => { if (chatAbort) chatAbort.abort(); });
  // Las preguntas sugeridas solo aplican al chat flotante del dashboard
  if (esFlotante && $("chat_sugerencias")) {
    $("chat_sugerencias").addEventListener("click", (evento) => {
      const boton = evento.target.closest("button[data-pregunta]");
      if (boton) enviarPregunta(boton.dataset.pregunta);
    });
  }
  $("boton_salir_chat")?.addEventListener("click", cerrarSesion);
  actualizarContadorChat();
}

conectarChat();

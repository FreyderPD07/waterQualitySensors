import './env.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UMBRALES, estadoParametro } from './calidad.js';

const directorio = path.dirname(fileURLToPath(import.meta.url));
const RUTA_PROMPT = path.join(directorio, '..', 'prompts', 'asistente_agua.md');

const PROMPT_RESPALDO = `Eres HelioWater, el asistente de calidad del agua de WaterMLdetect. Responde en español, con un tono amable, claro y cercano para una comunidad rural. Usa únicamente los datos del contexto, explica los términos técnicos con palabras sencillas, varía la redacción en cada respuesta y no inventes valores. Si hay riesgo para la salud, sé directo y da recomendaciones concretas.`;

// El prompt vive en un .md para poder ajustarlo sin tocar el código.
function cargarPrompt() {
    try {
        const contenido = fs.readFileSync(RUTA_PROMPT, 'utf8').trim();
        return contenido || PROMPT_RESPALDO;
    } catch {
        return PROMPT_RESPALDO;
    }
}

const PROMPT = cargarPrompt();

function generarReporteLocal(lectura) {
    if (!lectura) return {
        explicacion: 'No hay lecturas disponibles para este tanque.',
        recomendaciones: [], fuente: 'local', fecha: null, clasificacion: 'Sin datos'
    };
    const observaciones = [];
    for (const [clave, config] of Object.entries(UMBRALES)) {
        const estado = estadoParametro(clave, lectura[clave]);
        if (estado === 'ok') continue;
        const detalle = { fuera: 'fuera del rango', alerta: 'cerca del límite', sin_dato: 'sin lectura' };
        observaciones.push(config.nombre + ' ' + detalle[estado]);
    }
    const resumen = observaciones.join(' · ') || 'Los parámetros están dentro de los rangos configurados';
    return {
        explicacion: resumen + '. Estas mediciones por sí solas no confirman la potabilidad.',
        recomendaciones: observaciones.length
            ? ['Verificar la medición y revisar el sensor correspondiente.']
            : ['Mantener el seguimiento de las próximas lecturas.'],
        fuente: 'local', fecha: lectura.fecha, clasificacion: lectura.clasificacion
    };
}

function responderConReglas(lectura, pregunta) {
    if (!lectura) {
        return 'Todavía no hay lecturas registradas para este tanque. Cuando el sensor envíe datos podré interpretarlos.';
    }

    const texto = pregunta.toLowerCase();
    const resumen = `Última lectura: pH ${lectura.ph.toFixed(2)}, turbidez ${lectura.turbidez.toFixed(2)} NTU, conductividad ${lectura.conductividad.toFixed(0)} µS/cm, temperatura ${lectura.temperatura.toFixed(1)} °C. Clasificación: ${lectura.clasificacion}.`;
    const reporte = generarReporteLocal(lectura);

    if (/beb|consum|tomar|cocin|segur|apta|interpret|lectura|diagn|recomend/.test(texto)) {
        return `${resumen}\n${reporte.explicacion}\n${reporte.recomendaciones.join('. ')}.`;
    }
    if (/turbidez/.test(texto)) {
        return `La turbidez mide sedimentos que enturbian el agua. Límite: ${UMBRALES.turbidez.max} NTU. Actual: ${lectura.turbidez.toFixed(2)} NTU. Sube tras lluvias.`;
    }
    if (/conductividad/.test(texto)) {
        return `La conductividad indica sales disueltas. Actual: ${lectura.conductividad.toFixed(0)} µS/cm. Rango: ${UMBRALES.conductividad.min}–${UMBRALES.conductividad.max} µS/cm.`;
    }
    if (/ph|riego|agua|tanque|sensor|bater/.test(texto)) {
        return resumen;
    }
    return 'Soy el asistente de calidad del agua de tu comunidad. Pregúntame si el agua es apta para consumo, qué significa la turbidez o la conductividad, o cómo interpretar la última lectura.';
}

function configuracionIA() {
    const claveOpenRouter = process.env.OPENROUTER_API_KEY?.trim();
    if (claveOpenRouter) {
        return {
            tipo: 'openrouter',
            url: process.env.OPENROUTER_URL?.trim() || 'https://openrouter.ai/api/v1/chat/completions',
            modelo: process.env.OPENROUTER_MODEL?.trim() || 'deepseek/deepseek-v4.1-flash',
            clave: claveOpenRouter,
            referer: process.env.OPENROUTER_SITE_URL?.trim() || 'http://localhost:4000',
            titulo: process.env.OPENROUTER_APP_NAME?.trim() || 'WaterMLdetect',
            respaldo: (process.env.OPENROUTER_FALLBACK_MODELS ?? '')
                .split(',')
                .map((modelo) => modelo.trim())
                .filter(Boolean)
        };
    }

    return null;
}

let ultimoEstado = null;
export function estadoIA() {
    const configuracion = configuracionIA();
    if (!configuracion) return { proveedor: 'local', modelo: 'reglas', disponible: true };
    return {
        proveedor: configuracion.tipo,
        modelo: configuracion.modelo,
        disponible: ultimoEstado === null ? null : ultimoEstado === 200,
        ultimoEstado
    };
}

async function consultarModelo(mensajes, { temperature = 0.85, maxTokens = 450 } = {}) {
    const configuracion = configuracionIA();
    if (!configuracion) return null;

    const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${configuracion.clave}`
    };

    // OpenRouter recomienda identificar la aplicación que consume el modelo.
    if (configuracion.tipo === 'openrouter') {
        headers['HTTP-Referer'] = configuracion.referer;
        headers['X-Title'] = configuracion.titulo;
    }

    const modelos = [configuracion.modelo, ...(configuracion.respaldo || [])]
        .filter((modelo, indice, lista) => modelo && lista.indexOf(modelo) === indice);

    for (const modelo of modelos) {
        try {
            const respuesta = await fetch(configuracion.url, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    model: modelo,
                    messages: mensajes,
                    temperature,
                    max_tokens: maxTokens,
                    reasoning: { enabled: false }
                }),
                signal: AbortSignal.timeout(18000)
            });

            ultimoEstado = respuesta.status;
            if (!respuesta.ok) {
                console.warn(`La IA (${modelo}) respondió con estado ${respuesta.status}; se probará otra opción o el análisis local.`);
                // Sin clave válida o sin saldo no tiene sentido seguir intentando.
                if (respuesta.status === 401) return null;
                continue;
            }

            const datos = await respuesta.json();
            const contenido = datos.choices?.[0]?.message?.content;
            if (typeof contenido === 'string' && contenido.trim()) return contenido.trim();

            console.warn(`La IA (${modelo}) devolvió una respuesta vacía; se probará otra opción o el análisis local.`);
        } catch (error) {
            ultimoEstado = 0;
            console.warn(`No se pudo consultar la IA (${modelo}): ${error.message}. Se probará otra opción o el análisis local.`);
        }
    }

    return null;
}

// Lee un flujo SSE de OpenRouter y entrega cada fragmento de texto a onDelta.
async function leerFlujoSSE(cuerpo, onDelta) {
    const decodificador = new TextDecoder();
    let buffer = '';
    let contenido = '';

    const procesarLinea = (linea) => {
        const datos = linea.startsWith('data:') ? linea.slice(5).trim() : null;
        if (!datos || datos === '[DONE]') return;
        try {
            const delta = JSON.parse(datos).choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta) {
                contenido += delta;
                onDelta?.(delta);
            }
        } catch {
            // Fragmento incompleto o evento sin contenido; se ignora.
        }
    };

    const procesarTrozo = (trozo) => {
        buffer += trozo;
        let corte;
        while ((corte = buffer.indexOf('\n')) >= 0) {
            procesarLinea(buffer.slice(0, corte).trim());
            buffer = buffer.slice(corte + 1);
        }
    };

    if (cuerpo?.getReader) {
        const lector = cuerpo.getReader();
        while (true) {
            const { done, value } = await lector.read();
            if (done) break;
            procesarTrozo(decodificador.decode(value, { stream: true }));
        }
    } else if (cuerpo) {
        for await (const valor of cuerpo) procesarTrozo(decodificador.decode(valor, { stream: true }));
    }

    procesarTrozo(decodificador.decode());
    if (buffer.trim()) procesarLinea(buffer.trim());
    return contenido;
}

// Consulta al modelo con streaming. Devuelve { contenido, modelo }, { cancelado: true }
// si el cliente abortó, o null si ningún modelo respondió.
async function consultarModeloStream(mensajes, { onToken, signal, temperature = 0.4, maxTokens = 700 } = {}) {
    const configuracion = configuracionIA();
    if (!configuracion) return null;

    const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${configuracion.clave}`
    };

    if (configuracion.tipo === 'openrouter') {
        headers['HTTP-Referer'] = configuracion.referer;
        headers['X-Title'] = configuracion.titulo;
    }

    const modelos = [configuracion.modelo, ...(configuracion.respaldo || [])]
        .filter((modelo, indice, lista) => modelo && lista.indexOf(modelo) === indice);

    for (const modelo of modelos) {
        try {
            const senales = [AbortSignal.timeout(60000)];
            if (signal) senales.push(signal);
            const respuesta = await fetch(configuracion.url, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    model: modelo,
                    messages: mensajes,
                    temperature,
                    max_tokens: maxTokens,
                    stream: true,
                    reasoning: { enabled: false }
                }),
                signal: AbortSignal.any(senales)
            });

            ultimoEstado = respuesta.status;
            if (!respuesta.ok) {
                console.warn(`La IA (${modelo}) respondió con estado ${respuesta.status}; se probará otra opción o el análisis local.`);
                if (respuesta.status === 401) return null;
                continue;
            }

            const tipoContenido = respuesta.headers.get('content-type') || '';
            let contenido;
            if (tipoContenido.includes('text/event-stream')) {
                contenido = await leerFlujoSSE(respuesta.body, onToken);
            } else {
                // Algunos entornos de prueba responden JSON clásico aunque se pida stream.
                const datos = await respuesta.json();
                const mensaje = datos.choices?.[0]?.message?.content;
                contenido = typeof mensaje === 'string' ? mensaje : '';
                if (contenido.trim()) onToken?.(contenido);
            }

            if (contenido.trim()) return { contenido: contenido.trim(), modelo };
            console.warn(`La IA (${modelo}) devolvió una respuesta vacía; se probará otra opción o el análisis local.`);
        } catch (error) {
            if (signal?.aborted) return { cancelado: true };
            ultimoEstado = 0;
            console.warn(`No se pudo consultar la IA (${modelo}): ${error.message}. Se probará otra opción o el análisis local.`);
        }
    }

    return null;
}

function compactarLectura(lectura) {
    return {
        fecha: lectura.fecha,
        ph: lectura.ph,
        turbidez: lectura.turbidez,
        conductividad: lectura.conductividad,
        temperatura: lectura.temperatura,
        clasificacion: lectura.clasificacion
    };
}

function muestrear(lecturas, cantidad) {
    const copia = [...lecturas];
    for (let i = copia.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [copia[i], copia[j]] = [copia[j], copia[i]];
    }

    return copia
        .slice(0, cantidad)
        .sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
}

function calcularEstadisticas(lecturas) {
    const variables = ['ph', 'turbidez', 'conductividad', 'temperatura'];
    const estadisticas = {};

    for (const variable of variables) {
        const valores = lecturas
            .map((lectura) => Number(lectura[variable]))
            .filter((valor) => Number.isFinite(valor));

        if (!valores.length) {
            estadisticas[variable] = null;
            continue;
        }

        const promedio = valores.reduce((total, valor) => total + valor, 0) / valores.length;
        estadisticas[variable] = {
            minimo: +Math.min(...valores).toFixed(2),
            maximo: +Math.max(...valores).toFixed(2),
            promedio: +promedio.toFixed(2)
        };
    }

    return estadisticas;
}

// Arma el bloque que el modelo interpretará como el resultado de una consulta a la base de datos.
function construirContexto(lectura, lecturas = [], prediccion = null) {
    const serie = [...lecturas]
        .filter((item) => item && item.fecha)
        .sort((a, b) => new Date(a.fecha) - new Date(b.fecha));

    const registros = serie.length ? serie : (lectura ? [lectura] : []);

    return {
        consulta: 'lecturas_recientes_por_tanque',
        prediccion_ml: prediccion ? {
            clase: prediccion.clase, modelo: prediccion.modelo, version: prediccion.version,
            fecha: prediccion.fecha, entrenamiento: prediccion.entrenamiento,
            acuerdo_arboles_porcentaje: Number.isFinite(prediccion.votos) ? Math.round(prediccion.votos * 100) : null
        } : null,
        origen: lectura?.origen === 'sintetico' || process.env.DEMO_MODE === 'true' ? 'base_de_datos_de_prueba' : 'base_de_datos',
        tanque: lectura?.nodoId || registros[0]?.nodoId || null,
        ventana: registros.length
            ? { desde: registros[0].fecha, hasta: registros.at(-1).fecha, total_registros: registros.length }
            : null,
        ultima_lectura: lectura ? compactarLectura(lectura) : null,
        estadisticas_ventana: registros.length ? calcularEstadisticas(registros) : null,
        muestra_aleatoria: muestrear(registros, Math.min(8, registros.length)).map(compactarLectura)
    };
}

function parsearReporteJSON(texto) {
    const limpio = texto.replace(/```json/gi, '').replace(/```/g, '').trim();
    const inicio = limpio.indexOf('{');
    const fin = limpio.lastIndexOf('}');
    if (inicio === -1 || fin <= inicio) return null;

    try {
        const datos = JSON.parse(limpio.slice(inicio, fin + 1));
        if (typeof datos.explicacion !== 'string' || !datos.explicacion.trim()) return null;

        const recomendaciones = Array.isArray(datos.recomendaciones)
            ? datos.recomendaciones
                .filter((item) => typeof item === 'string' && item.trim())
                .map((item) => item.trim())
                .slice(0, 3)
            : [];

        return {
            explicacion: datos.explicacion.trim(),
            recomendaciones
        };
    } catch {
        return null;
    }
}

function parsearReporteTexto(texto) {
    const lineas = texto
        .replace(/```/g, '')
        .split(/\r?\n/)
        .map((linea) => linea.replace(/^#+\s*/, '').trim())
        .filter(Boolean);

    const explicacion = [];
    const recomendaciones = [];

    for (const linea of lineas) {
        const vineta = linea.match(/^[-*•]\s+(.+)$/);
        if (vineta) {
            recomendaciones.push(vineta[1].replace(/^["“]|["”]$/g, '').trim());
            continue;
        }

        explicacion.push(
            linea.replace(/^(explicaci[oó]n|an[aá]lisis|reporte|resumen)\s*:\s*/i, '').trim()
        );
    }

    const textoExplicacion = explicacion.join(' ').replace(/\s+/g, ' ').trim();
    if (!textoExplicacion) return null;

    return {
        explicacion: textoExplicacion,
        recomendaciones: recomendaciones.filter(Boolean).slice(0, 3)
    };
}

function parsearReporte(texto) {
    return parsearReporteJSON(texto) || parsearReporteTexto(texto);
}

export async function generarReporte(lectura, contexto = {}) {
    const reporteLocal = generarReporteLocal(lectura);
    if (!lectura) return reporteLocal;

    const datos = construirContexto(lectura, contexto.lecturas, contexto.prediccion);
    const contenido = await consultarModelo(
        [
            { role: 'system', content: PROMPT },
            {
                role: 'user',
                content: `Tarea: genera el reporte de calidad del agua para el tanque ${lectura.nodoId}. Responde solo con el formato de reporte indicado en las instrucciones.\n\ncontexto_datos:\n${JSON.stringify(datos, null, 2)}`
            }
        ],
        { temperature: 0.2, maxTokens: 700 }
    );

    if (!contenido) {
        if (contexto.prediccion) reporteLocal.explicacion += ' Random Forest clasificó la lectura como ' +
            contexto.prediccion.clase + ' con un modelo entrenado sobre umbrales sintéticos.';
        return reporteLocal;
    }

    const parseado = parsearReporte(contenido);
    if (!parseado) {
        return {
            ...reporteLocal,
            fuente: "openrouter",
            explicacion: contenido.slice(0, 900)
        };
    }

    return {
        explicacion: parseado.explicacion,
        recomendaciones: parseado.recomendaciones.length
            ? parseado.recomendaciones
            : reporteLocal.recomendaciones,
        clasificacion: lectura.clasificacion,
        fecha: lectura.fecha,
        fuente: configuracionIA()?.tipo || 'local'
    };
}

// Las consultas puntuales se resuelven con la lectura original, incluso sin proveedor de IA.
function consultaActual(lectura, pregunta) {
    const texto = pregunta.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
    if (/ayer|promedio|histor|tendencia|compar|paso|cambio|anterior|semana|mes|maxim|minim|hace|evolu|por que|causa|recom|interpret|beber|consum|potable|riesgo|segur|tomar|apta|significa|que es|ideal|deberia|subi|bajo|variacion|horas|dias/.test(texto)) return null;
    const campos = Object.keys(UMBRALES).filter(k => texto.includes(k));
    if (!campos.length && /ultim[oa]s? (dato|valor|registro|medicion|lectura)|lectura actual/.test(texto)) {
        campos.push(...Object.keys(UMBRALES));
    }
    if (!campos.length) return null;
    const fecha = new Date(lectura.fecha).toLocaleString('es-CO', {
        timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'medium'
    });
    const lineas = campos.map(k => {
        const { nombre, unidad, min, max, decimales } = UMBRALES[k];
        const valor = lectura[k];
        if (!Number.isFinite(valor)) return nombre + ' sin dato';
        const estado = valor < min ? 'por debajo' : valor > max ? 'por encima' :
            estadoParametro(k, valor) === 'alerta' ? 'cerca del límite' : 'dentro';
        const rango = min == null ? 'hasta ' + max : min + '–' + max;
        return nombre + ' ' + valor.toFixed(decimales) + (unidad ? ' ' + unidad : '')
            + ', ' + estado + ' del rango configurado (' + rango + ').';
    });
    return lineas.join('\n') + '\nÚltima lectura · ' + lectura.nodoId + ' · ' + fecha + ' (Colombia)';
}

// Respuesta de respaldo cuando el proveedor de IA no está disponible o falla.
// Se identifica como "Análisis local" en la interfaz.
function respuestaLocalIA(lectura, pregunta, contexto = {}) {
    const historica = contexto.alerta;
    const situar = texto => historica ? texto.replaceAll('Última lectura', 'Lectura de la alerta') : texto;
    const directa = consultaActual(lectura, pregunta);
    const prediccion = contexto.prediccion;
    const resumenML = prediccion ? 'Random Forest · ' + prediccion.clase + ' (' +
        Math.round(prediccion.votos * 100) + ' % de votos). Entrenamiento con umbrales sintéticos.' : '';
    const actual = situar(consultaActual(lectura, 'última lectura'));

    if (directa && !/predic|forest|clasific|alerta|por qué/i.test(pregunta)) {
        return situar(/lectura|registro|ultimo dato/i.test(pregunta) && resumenML ? directa + '\n' + resumenML : directa);
    }
    if (historica && /alerta|ocurri|pas[oó]|motivo|por qu[eé]|explica/i.test(pregunta)) {
        const k = historica.variable;
        const c = UMBRALES[k];
        const estado = estadoParametro(k, lectura[k]);
        const detalle = { fuera: 'fuera del rango', alerta: 'cerca del límite', ok: 'dentro del rango' };
        return c.nombre + ' ' + lectura[k].toFixed(c.decimales) + (c.unidad ? ' ' + c.unidad : '') +
            ', ' + detalle[estado] + ' configurado (' + (c.min == null ? 'máximo ' : c.min + '–') + c.max + ').\n' +
            'Clasificación de esa lectura: ' + lectura.clasificacion + '.\n' + (resumenML || '') +
            '\nEl registro no permite determinar la causa física.';
    }
    if (/predic|forest|clasific|interpret|estado del agua/i.test(pregunta)) {
        return actual + '\n' + (resumenML || 'Esta lectura aún no tiene predicción.');
    }
    if (/ayer|promedio|histori|tendencia|compar|pasó|anterior|semana/i.test(pregunta)) {
        return 'No pude completar el análisis histórico.\n' + actual;
    }
    if (/\bph\b|temperatura|conductividad|turbidez/i.test(pregunta)) {
        return actual + '\n' + generarReporteLocal(lectura).explicacion;
    }
    return situar(responderConReglas(lectura, pregunta));
}

function origenDatos(lectura) {
    if (!lectura) return null;
    return lectura.origen === 'sintetico' || process.env.DEMO_MODE === 'true' ? 'base_de_datos_de_prueba' : 'base_de_datos';
}

// Versión con streaming: todas las preguntas, incluidas las consultas rápidas,
// se envían al modelo. onToken recibe cada fragmento para mostrarlo en vivo.
export async function responderPreguntaStream(lectura, pregunta, contexto = {}, opciones = {}) {
    const meta = {
        tanque: lectura?.nodoId ?? null,
        fechaLectura: lectura?.fecha ?? null,
        origen: origenDatos(lectura)
    };

    if (!lectura) {
        const texto = responderConReglas(lectura, pregunta);
        opciones.onToken?.(texto);
        return { respuesta: texto, fuente: 'local', modelo: null, meta };
    }

    const datos = construirContexto(lectura, contexto.lecturas, contexto.prediccion);
    if (contexto.alerta) datos.alerta_seleccionada = contexto.alerta;

    const mensajes = [{ role: 'system', content: PROMPT }];

    // Se envía el historial reciente para que la conversación tenga continuidad.
    for (const item of (contexto.historial || []).slice(-8)) {
        mensajes.push({
            role: item.rol === 'ia' ? 'assistant' : 'user',
            content: String(item.contenido).slice(0, 500)
        });
    }

    mensajes.push({
        role: 'user',
        content: `Pregunta del usuario: ${pregunta}\nResponde en texto plano, sin JSON. Sé preciso, profesional y organizado; evita textos largos.\n\ncontexto_datos:\n${JSON.stringify(datos, null, 2)}`
    });

    const resultado = await consultarModeloStream(mensajes, {
        onToken: opciones.onToken,
        signal: opciones.signal,
        temperature: 0.3,
        maxTokens: 600
    });

    if (resultado?.cancelado) {
        return { cancelado: true, respuesta: '', fuente: null, modelo: null, meta };
    }
    if (resultado?.contenido) {
        return { respuesta: resultado.contenido, fuente: 'openrouter', modelo: resultado.modelo, meta };
    }

    const respuesta = respuestaLocalIA(lectura, pregunta, contexto);
    opciones.onToken?.(respuesta);
    return { respuesta, fuente: 'local', modelo: null, meta };
}

export async function responderPregunta(lectura, pregunta, contexto = {}) {
    const resultado = await responderPreguntaStream(lectura, pregunta, contexto, {});
    return resultado.respuesta;
}

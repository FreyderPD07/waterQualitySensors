import { requireAuth, requireAdmin } from './auth.js';
import { generarAlertas } from './calidad.js';
import { obtenerLecturas, obtenerTanques, obtenerUltimaLectura } from './lecturasRepository.js';
import { prediccionDeLectura, obtenerPredicciones, obtenerPrediccionesDemo } from './prediccionesRepository.js';
import { estadoIA, generarReporte, responderPreguntaStream } from './ia.js';
import { obtenerLecturasDemo, obtenerTanquesDemo, obtenerUltimaLecturaDemo } from './simulador.js';

const modoDemo = () => process.env.DEMO_MODE === 'true';
const LIMITE_PREGUNTA = 600;

async function leerLecturas(opciones) {
    return modoDemo() ? obtenerLecturasDemo(opciones) : obtenerLecturas(opciones);
}

async function leerTanques() {
    return modoDemo() ? obtenerTanquesDemo() : obtenerTanques();
}

async function leerUltimaLectura(nodoId) {
    return modoDemo() ? obtenerUltimaLecturaDemo(nodoId) : obtenerUltimaLectura(nodoId);
}

async function leerPredicciones(opciones) {
    return modoDemo() ? obtenerPrediccionesDemo(opciones) : obtenerPredicciones(opciones);
}

async function contextoTanque(nodoId, alerta) {
    let lectura;
    if (alerta) {
        const { fecha, variable, lecturaId } = alerta;
        if (typeof nodoId !== 'string' || !nodoId || typeof fecha !== 'string' ||
            !Number.isFinite(Date.parse(fecha)) || new Date(fecha).toISOString() !== fecha ||
            !['ph', 'turbidez', 'conductividad', 'temperatura'].includes(variable)) {
            throw Object.assign(new Error('Referencia de alerta inválida.'), { statusCode: 400 });
        }
        const filas = await leerLecturas({ nodoId, desde: fecha, hasta: fecha, limite: 100 });
        lectura = filas.find(l => l.fecha === fecha && (!lecturaId || String(l.lecturaId) === lecturaId));
        if (!lectura) throw Object.assign(new Error('La lectura de la alerta no está disponible.'), { statusCode: 404 });
    } else {
        lectura = await leerUltimaLectura(nodoId);
    }
    if (!lectura) return { lectura: null, contexto: { lecturas: [] } };
    const desde = new Date(Date.parse(lectura.fecha) - 86400000).toISOString();
    const [lecturas, prediccion] = await Promise.all([
        leerLecturas({ nodoId: lectura.nodoId, desde, hasta: lectura.fecha, limite: 500 }),
        modoDemo() ? null : prediccionDeLectura(lectura)
    ]);
    return { lectura, contexto: { lecturas, prediccion,
        alerta: alerta ? { variable: alerta.variable, fecha: lectura.fecha } : null } };
}

export async function apiRoutes(fastify) {
    fastify.get('/api/health', async () => ({
        status: 'ok',
        servicio: 'waterQualitySensors gateway',
        modo: modoDemo() ? 'simulacion' : 'real',
        ia: estadoIA(),
        fecha: new Date().toISOString()
    }));

    // Estado general público para la página de inicio: no exige sesión ni expone datos para exportar.
    fastify.get('/api/publico/estado', async () => {
        const desde = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
        const [tanques, lecturas] = await Promise.all([
            leerTanques(),
            leerLecturas({ desde, limite: 5000 })
        ]);

        // Última lectura de cada tanque (las lecturas llegan ordenadas de más antigua a más reciente).
        const ultimaPorNodo = new Map();
        for (const lectura of lecturas) ultimaPorNodo.set(lectura.nodoId, lectura);

        // Un tanque puede llevar más de una semana sin transmitir.
        await Promise.all(tanques.filter(t => !ultimaPorNodo.has(t.nodoId)).map(async t => {
            ultimaPorNodo.set(t.nodoId, await leerUltimaLectura(t.nodoId));
        }));
        const resumenTanques = tanques.map((tanque) => {
            const ultima = ultimaPorNodo.get(tanque.nodoId) || null;
            return {
                nodoId: tanque.nodoId,
                nombre: tanque.nombre,
                clasificacion: ultima?.clasificacion || 'Sin datos',
                fecha: ultima?.fecha || null,
                ph: ultima?.ph ?? null,
                turbidez: ultima?.turbidez ?? null,
                conductividad: ultima?.conductividad ?? null,
                temperatura: ultima?.temperatura ?? null
            };
        });

        // Tendencia general: promedio por bloques de 6 horas para cada parámetro.
        const variables = ['ph', 'turbidez', 'conductividad', 'temperatura'];
        const tendencia = {};
        for (const variable of variables) {
            const bloques = new Map();
            for (const lectura of lecturas) {
                const valor = Number(lectura[variable]);
                if (!Number.isFinite(valor)) continue;
                const clave = Math.floor(new Date(lectura.fecha).getTime() / (6 * 3600000));
                const bloque = bloques.get(clave) || { total: 0, cantidad: 0 };
                bloque.total += valor;
                bloque.cantidad += 1;
                bloques.set(clave, bloque);
            }
            tendencia[variable] = [...bloques.entries()]
                .sort((a, b) => a[0] - b[0])
                .map(([clave, bloque]) => ({
                    t: new Date(clave * 6 * 3600000).toISOString(),
                    v: +(bloque.total / bloque.cantidad).toFixed(2)
                }));
        }

        return {
            tanques: resumenTanques,
            tendencia,
            generadoEn: new Date().toISOString()
        };
    });

    fastify.get('/api/tanques', { preHandler: requireAuth }, async () => {
        return leerTanques();
    });

    fastify.get('/api/lecturas/exportar', { preHandler: requireAdmin }, async (request, reply) => {
        const { nodoId, desde, hasta } = request.query;
        if (![desde, hasta].every(f => typeof f === 'string' && Number.isFinite(Date.parse(f))) ||
            Date.parse(desde) > Date.parse(hasta) || (nodoId && typeof nodoId !== 'string')) {
            return reply.code(400).send({ message: 'Rango de exportación inválido.' });
        }
        const filas = await leerLecturas({ nodoId, desde, hasta, limite: 10000 });
        const celda = valor => {
            const texto = String(valor);
            const seguro = typeof valor === 'string' && /^[\s]*[=+@-]/.test(texto) ? "'" + texto : texto;
            return '"' + seguro.replaceAll('"', '""') + '"';
        };
        const csv = filas.reverse().map(l => [l.fecha, l.nodoId, l.ph, l.turbidez, l.conductividad,
            l.temperatura, l.clasificacion].map(celda).join(','));
        csv.unshift('Fecha UTC,Nodo,pH,Turbidez (NTU),Conductividad (µS/cm),Temperatura (°C),Clasificación');
        return reply.type('text/csv; charset=utf-8').header('Cache-Control', 'no-store')
            .header('Content-Disposition', 'attachment; filename="lecturas.csv"').send('\uFEFF' + csv.join('\r\n'));
    });

    fastify.get('/api/lecturas/ultima', { preHandler: requireAuth }, async request =>
        ({ lectura: await leerUltimaLectura(request.query?.nodoId) }));

    fastify.get('/api/lecturas', { preHandler: requireAuth }, async (request) => {
        const { nodoId, desde, hasta, limite } = request.query || {};
        const limiteNumerico = Number(limite);
        return leerLecturas({
            nodoId,
            desde,
            hasta,
            limite: Number.isFinite(limiteNumerico) ? Math.min(Math.max(limiteNumerico, 1), 20000) : undefined
        });
    });

    // Predicciones del modelo Random Forest: colección separada de las lecturas crudas.
    fastify.get('/api/predicciones', { preHandler: requireAuth }, async (request) => {
        const { nodoId, desde, hasta, limite } = request.query || {};
        const limiteNumerico = Number(limite);
        return leerPredicciones({
            nodoId,
            desde,
            hasta,
            limite: Number.isFinite(limiteNumerico) ? Math.min(Math.max(limiteNumerico, 1), 20000) : undefined
        });
    });

    fastify.get('/api/alertas', { preHandler: requireAuth }, async () => {
        const desde = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
        const lecturas = await leerLecturas({ desde, limite: 5000 });
        // El volumen de un nodo no debe ocultar las alertas de otro.
        const porNodo = new Map();
        for (const lectura of lecturas) {
            if (!porNodo.has(lectura.nodoId)) porNodo.set(lectura.nodoId, []);
            porNodo.get(lectura.nodoId).push(lectura);
        }
        return [...porNodo.values()].flatMap(grupo => generarAlertas(grupo, 50))
            .sort((a, b) => Date.parse(b.fecha) - Date.parse(a.fecha));
    });

    fastify.get('/api/ia/reporte', { preHandler: requireAuth }, async (request) => {
        const nodoId = request.query?.nodoId;
        const { lectura, contexto } = await contextoTanque(nodoId);
        return generarReporte(lectura, contexto);
    });

    // Chat con la IA: responde en flujo NDJSON (una línea JSON por evento) para
    // que la interfaz muestre el texto conforme llega y pueda cancelar la generación.
    // Eventos: {tipo:'meta'|'token'|'fin'|'error', ...}
    fastify.post('/api/ia/chat', { preHandler: requireAuth }, async (request, reply) => {
        const { nodoId, pregunta } = request.body || {};

        if (typeof pregunta !== 'string' || !pregunta.trim()) {
            return reply.code(400).send({ status: 'error', message: 'La pregunta es obligatoria.' });
        }

        // Entrada flexible: se conservan letras, números, símbolos (µS/cm), comillas,
        // emojis y saltos de línea; solo se eliminan caracteres de control inválidos.
        const limpia = pregunta
            .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
            .replace(/\r\n?/g, '\n')
            .trim();
        if (!limpia) {
            return reply.code(400).send({ status: 'error', message: 'La pregunta no puede estar vacía.' });
        }
        if (limpia.length > LIMITE_PREGUNTA) {
            return reply.code(400).send({
                status: 'error',
                message: `La pregunta supera el límite de ${LIMITE_PREGUNTA} caracteres (${limpia.length}). Resume tu consulta e inténtalo de nuevo.`
            });
        }

        // Historial reciente de la conversación para dar continuidad a las respuestas.
        const historial = Array.isArray(request.body?.historial)
            ? request.body.historial
                .filter((item) => item && typeof item.contenido === 'string' && item.contenido.trim())
                .slice(-8)
                .map((item) => ({
                    rol: item.rol === 'ia' ? 'ia' : 'usuario',
                    contenido: item.contenido.trim().slice(0, 500)
                }))
            : [];

        let datos;
        try {
            datos = await contextoTanque(nodoId, request.body.alerta);
        } catch (error) {
            return reply.code(error.statusCode || 500).send({ status: 'error', message: error.message });
        }
        const { lectura, contexto } = datos;

        reply.hijack();
        reply.raw.writeHead(200, {
            'content-type': 'application/x-ndjson; charset=utf-8',
            'cache-control': 'no-store',
            'x-accel-buffering': 'no'
        });

        let cerrado = false;
        const abort = new AbortController();
        const enviar = (evento) => {
            if (!cerrado && reply.raw.writable && !reply.raw.destroyed) {
                reply.raw.write(JSON.stringify(evento) + '\n');
            }
        };
        // Si el cliente cancela o cierra la conexión, se detiene la consulta al proveedor.
        reply.raw.on('close', () => {
            if (!reply.raw.writableEnded) abort.abort();
        });

        const ia = estadoIA();
        enviar({
            tipo: 'meta',
            estado: 'datos_consultados',
            tanque: lectura?.nodoId ?? (typeof nodoId === 'string' ? nodoId : null),
            fechaLectura: lectura?.fecha ?? null,
            registros: contexto.lecturas?.length ?? 0,
            origen: lectura ? (lectura.origen === 'sintetico' || modoDemo() ? 'base_de_datos_de_prueba' : 'base_de_datos') : null,
            proveedor: ia.proveedor,
            modelo: ia.modelo
        });

        try {
            const resultado = await responderPreguntaStream(lectura, limpia, { ...contexto, historial }, {
                signal: abort.signal,
                onToken: (texto) => enviar({ tipo: 'token', texto })
            });
            if (cerrado) return;
            if (resultado.cancelado) {
                enviar({ tipo: 'fin', cancelado: true });
            } else {
                enviar({
                    tipo: 'fin',
                    fuente: resultado.fuente,
                    modelo: resultado.modelo ?? null,
                    lectura: lectura ?? null,
                    prediccion: contexto.prediccion ?? null
                });
            }
        } catch {
            if (!cerrado) enviar({ tipo: 'error', message: 'No se pudo generar la respuesta. Intenta de nuevo.' });
        } finally {
            cerrado = true;
            if (!reply.raw.writableEnded) reply.raw.end();
        }
    });
}

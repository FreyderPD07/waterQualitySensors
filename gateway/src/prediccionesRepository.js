import { getDb } from './db.js';
import { obtenerLecturasDemo } from './simulador.js';

// Colección independiente de "lecturas": aquí solo se guarda la salida del modelo
// (Random Forest) junto con las entradas que la produjeron, para poder auditar
// cada predicción sin mezclarla con los datos crudos del sensor.
const COLECCION = 'predicciones';
const MODELO = 'random_forest';

function normalizarFecha(valor, finDelDia = false) {
    if (!valor) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
        return `${valor}T${finDelDia ? '23:59:59.999' : '00:00:00.000'}Z`;
    }
    const fecha = new Date(valor);
    return Number.isNaN(fecha.getTime()) ? null : fecha.toISOString();
}

// Se exige el mismo ID, tanque y fecha. Nunca se une la predicción anterior.
export async function prediccionDeLectura(lectura) {
    if (!lectura?.lecturaId) return null;
    const p = await getDb().collection(COLECCION).findOne({
        lecturaId: lectura.lecturaId, nodoId: lectura.nodoId, fecha: lectura.fecha
    });
    if (!p) return null;
    return { clase: p.clase, modelo: p.modelo, version: p.version,
        votos: p.confianza, entrenamiento: p.entrenamiento, fecha: p.fecha };
}

// Consulta las predicciones guardadas, filtradas por nodo y rango de fechas.
export async function obtenerPredicciones({ nodoId, desde, hasta, limite = 5000 } = {}) {
    const filtro = {};
    if (nodoId) filtro.nodoId = String(nodoId);

    const desdeNormalizado = normalizarFecha(desde);
    const hastaNormalizado = normalizarFecha(hasta, true);
    if (desdeNormalizado || hastaNormalizado) {
        filtro.fecha = {};
        if (desdeNormalizado) filtro.fecha.$gte = desdeNormalizado;
        if (hastaNormalizado) filtro.fecha.$lte = hastaNormalizado;
    }

    const documentos = await getDb()
        .collection(COLECCION)
        .find(filtro)
        .sort({ fecha: -1 })
        .limit(Math.min(Math.max(Number(limite) || 5000, 1), 20000))
        .toArray();

    return documentos.reverse().map((documento) => ({
        lecturaId: documento.lecturaId, origen: documento.origen, version: documento.version,
        nodoId: documento.nodoId,
        fecha: documento.fecha,
        clase: documento.clase,
        confianza: documento.confianza ?? null,
        modelo: documento.modelo || MODELO,
        entradas: documento.entradas || {}
    }));
}

// Versión de demostración: deriva las predicciones de las lecturas simuladas.
// En modo demo nada se persiste, igual que las lecturas.
export function obtenerPrediccionesDemo({ nodoId, desde, hasta, limite = 5000 } = {}) {
    const lecturas = obtenerLecturasDemo({ nodoId, desde, hasta, limite });
    return lecturas.map((lectura) => ({
        nodoId: lectura.nodoId,
        fecha: lectura.fecha,
        clase: lectura.clasificacion,
        confianza: null,
        modelo: "Clasificación por umbrales",
        entradas: {
            ph: lectura.ph,
            turbidez: lectura.turbidez,
            conductividad: lectura.conductividad,
            temperatura: lectura.temperatura
        }
    }));
}


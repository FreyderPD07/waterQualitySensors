import { getDb } from './db.js';
import { normalizarLectura } from './calidad.js';

const COLECCION = 'lecturas';

export async function guardarLectura(lectura) {
    try {
        if (!lectura || !lectura.sensorId || !lectura.recibidoEn || !lectura.datos) {
            throw new Error('Faltan campos obligatorios en la lectura');
        }

        if (typeof lectura.datos !== 'object' ||
            Array.isArray(lectura.datos) ||
            Object.keys(lectura.datos).length === 0) {
            throw new Error('El campo datos debe ser un objeto no vacío');
        }

        const documento = {
            sensorId: String(lectura.sensorId),
            recibidoEn: lectura.recibidoEn,
            datos: lectura.datos
        };

        if (lectura.rssi !== undefined) documento.rssi = lectura.rssi;
        if (lectura.snr !== undefined) documento.snr = lectura.snr;
        if (lectura.bateria !== undefined) documento.bateria = lectura.bateria;

        const resultado = await getDb().collection(COLECCION).insertOne(documento);
        console.log('Lectura guardada correctamente', resultado.insertedId);

        return resultado.insertedId;
    } catch (error) {
        console.error('Error al guardar la lectura', error);
        throw error;
    }
}

function normalizarFecha(valor, finDelDia = false) {
    if (!valor) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
        return `${valor}T${finDelDia ? '23:59:59.999' : '00:00:00.000'}Z`;
    }
    const fecha = new Date(valor);
    return Number.isNaN(fecha.getTime()) ? null : fecha.toISOString();
}

// Atlas puede contener fechas ISO del gateway y fechas BSON de otras importaciones.
// Se ordena antes de limitar y se ignoran los paquetes incompletos.
export async function consultarLecturas(coleccion, { nodoId, desde, hasta, limite = 2000 } = {}) {
    const inicio = normalizarFecha(desde);
    const fin = normalizarFecha(hasta, true);
    const maximo = Math.max(1, Math.min(20000, Math.floor(Number(limite) || 2000)));
    async function consultarTipo(tipo) {
        const convertir = valor => tipo === 'date' ? new Date(valor) : valor;
        const recibidoEn = { $type: tipo };
        if (inicio) recibidoEn.$gte = convertir(inicio);
        if (fin) recibidoEn.$lte = convertir(fin);
        const filtro = { recibidoEn };
        if (nodoId) filtro.sensorId = String(nodoId);
        const cursor = coleccion.find(filtro).sort({ recibidoEn: -1, _id: -1 }).batchSize(Math.min(maximo, 500));
        const resultado = [];
        for await (const documento of cursor) {
            const lectura = normalizarLectura(documento);
            if (lectura) resultado.push(lectura);
            if (resultado.length >= maximo) break;
        }
        return resultado;
    }
    const grupos = await Promise.all(['string', 'date'].map(consultarTipo));
    return grupos.flat().sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, maximo).reverse();
}

export function obtenerLecturas(opciones) {
    return consultarLecturas(getDb().collection(COLECCION), opciones);
}

export async function obtenerTanques() {
    const db = getDb();
    const ids = new Set(
        (await db.collection(COLECCION).distinct('sensorId'))
            .filter(Boolean)
            .map((id) => String(id))
    );

    const tanques = await db.collection('tanques').find({}).toArray();
    const nombres = new Map();
    for (const tanque of tanques) {
        const id = String(tanque.nodoId ?? tanque.sensorId ?? '');
        if (!id) continue;
        ids.add(id);
        nombres.set(id, tanque.nombre || `Tanque ${id}`);
    }

    return [...ids]
        .sort((a, b) => a.localeCompare(b))
        .map((id) => ({ nodoId: id, nombre: nombres.get(id) || (/^prueba-0[12]$/.test(id) ? "Tanque " + id.slice(-2) + " · Datos sintéticos" : `Tanque ${id}`) }));
}

export async function obtenerUltimaLectura(nodoId) {
    const [ultima] = await obtenerLecturas({ nodoId, limite: 1 });
    return ultima || null;
}

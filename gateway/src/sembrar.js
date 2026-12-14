import { conectMongoDB, cerrarMongoDB, getDb } from './db.js';
import { obtenerLecturasDemo } from './simulador.js';

try {
    await conectMongoDB();
    const col = getDb().collection('lecturas');
    const lote = 'prueba-semana-v1';
    const filas = obtenerLecturasDemo().slice(-1344);
    const ops = filas.map(({ nodoId, fecha, ph, turbidez, conductividad, temperatura, bateria, rssi, snr }) => {
        const sensorId = nodoId.replace('nodo-', 'prueba-');
        const _id = lote + ':' + sensorId + ':' + fecha;
        return { updateOne: { filter: { _id }, upsert: true, update: { $setOnInsert: {
            sensorId, recibidoEn: fecha, datos: { ph, turbidez, conductividad, temperatura },
            bateria, rssi, snr, origen: 'sintetico', lote
        } } } };
    });
    const r = await col.bulkWrite(ops, { ordered: false });
    console.log('Insertadas', r.upsertedCount, 'existentes', r.matchedCount,
        'desde', filas[0].fecha, 'hasta', filas.at(-1).fecha);
} finally {
    await cerrarMongoDB();
}

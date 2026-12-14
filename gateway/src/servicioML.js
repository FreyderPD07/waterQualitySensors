import { conectMongoDB, cerrarMongoDB, getDb } from './db.js';
import { cargarBosque, predecir } from './bosque.js';
import { setTimeout as esperar } from 'node:timers/promises';

let activo = true;
process.on('disconnect', () => { activo = false; });
process.on('SIGTERM', () => { activo = false; });
process.on('SIGINT', () => { activo = false; });

async function procesar(db, bosque) {
    const pendientes = db.collection('lecturas').aggregate([
        { $lookup: { from: 'predicciones', localField: '_id', foreignField: 'lecturaId', as: 'resultado' } },
        { $match: { 'resultado.0': { $exists: false } } },
        { $project: { resultado: 0 } }
    ]);
    let ops = [], total = 0, omitidas = 0;
    async function guardar() {
        if (!ops.length) return;
        const r = await db.collection('predicciones').bulkWrite(ops, { ordered: false });
        total += r.upsertedCount;
        ops = [];
    }
    for await (const doc of pendientes) {
        const p = predecir(bosque, doc);
        if (!p) { omitidas++; continue; }
        ops.push({ updateOne: { filter: { lecturaId: doc._id }, update: { $setOnInsert: p }, upsert: true } });
        if (ops.length >= 250) await guardar();
    }
    await guardar();
    if (total || omitidas || process.argv.includes('--una-vez')) console.log({ predicciones: total, omitidas });
}

try {
    await conectMongoDB();
    const db = getDb();
    const salida = db.collection('predicciones');
    await salida.createIndex({ lecturaId: 1 }, { unique: true, sparse: true });
    await salida.createIndex({ nodoId: 1, fecha: -1 });
    const bosque = cargarBosque();
    console.log('Random Forest listo');
    do {
        await procesar(db, bosque);
        if (process.argv.includes('--una-vez') || !activo) break;
        await esperar(30000);
    } while (activo);
} catch (error) {
    console.error('Error del servicio ML', error.name, error.code || '');
    process.exitCode = 1;
} finally {
    await cerrarMongoDB();
}

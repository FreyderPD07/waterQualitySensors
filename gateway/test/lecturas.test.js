import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consultarLecturas } from '../src/lecturasRepository.js';

test('se limita a las últimas lecturas completas del tanque, con fechas BSON e ISO', async () => {
    const datos = { ph: 7.25, turbidez: 1, conductividad: 420, temperatura: 18 };
    const coleccion = {
        find(filtro) {
            assert.equal(filtro.sensorId, 'nodo-01');
            const bson = filtro.recibidoEn.$type === 'date';
            assert.equal(filtro.recibidoEn.$gte instanceof Date, bson);
            return {
                sort(orden) { assert.equal(orden.recibidoEn, -1); return this; },
                batchSize() { return this; },
                async *[Symbol.asyncIterator]() {
                    for (const dia of bson ? [4, 2] : [5, 3, 1]) {
                        const fecha = new Date(Date.UTC(2026, 0, dia));
                        yield { sensorId: 'nodo-01', recibidoEn: bson ? fecha : fecha.toISOString(),
                            datos: dia === 5 ? {} : { ...datos, ph: dia } };
                    }
                }
            };
        }
    };
    for (const limite of [1, 2]) {
        const lista = await consultarLecturas(coleccion, { nodoId: 'nodo-01', desde: '2026-01-01', limite });
        assert.deepEqual(lista.map(l => l.ph), [3, 4].slice(-limite));
    }
});

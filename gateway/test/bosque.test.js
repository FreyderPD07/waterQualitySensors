import test from 'node:test';
import assert from 'node:assert/strict';
import { cargarBosque, predecir } from '../src/bosque.js';
const bosque = cargarBosque();
test('el bosque carga la versión entrenada y conserva el documento original', () => {
    for (const [ph,turbidez,clase] of [[7.31,1.7,'Buena'],[7.1,4.6,'Aceptable'],[7.2,6.4,'Riesgo'],[9.1,7.8,'No apta']]) {
        const doc = { _id: 'ejemplo', sensorId:'x', recibidoEn:'2026-12-14T12:00:00Z',
            datos:{ph,turbidez,conductividad:430,temperatura:19} };
        const original = structuredClone(doc);
        const p = predecir(bosque, doc);
        assert.equal(p.clase, clase);
        assert.equal(p.lecturaId, doc._id);
        assert.ok(p.confianza > 0 && p.confianza <= 1);
        assert.deepEqual(doc, original);
        assert.deepEqual(p.entradas, doc.datos);
    }
    assert.equal(predecir(bosque, { sensorId:'x', recibidoEn:new Date(), datos:{ph:7} }), null);
});

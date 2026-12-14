import { readFileSync } from 'node:fs';
import { RandomForestClassifier } from 'ml-random-forest';
import { clasificarLectura, normalizarLectura } from './calidad.js';

const clases = ['Buena', 'Aceptable', 'Riesgo', 'No apta'];
const vector = l => [l.ph, l.turbidez, l.conductividad, l.temperatura];
export const version = 'rf-umbrales-v1';

// No hay etiquetas de laboratorio. Se entrena un clasificador de referencia
// con combinaciones independientes de las lecturas destinadas al panel.
export function entrenar() {
    const X = [], y = [];
    let semilla = 7531;
    function azar() {
        semilla = (Math.imul(1664525, semilla) + 1013904223) >>> 0;
        return semilla / 4294967296;
    }
    for (const ph of [5,6.3,6.49,6.5,6.6,6.79,6.8,7,7.4,7.9,8.2,8.21,8.4,8.5,8.51,9]) {
        for (const turbidez of [0,1,2,3,4,4.01,4.5,4.95,5,5.01,6,8,12]) {
            for (const conductividad of [30,99,100,130,179,180,250,420,600,850,920,921,980,1000,1001,1400]) {
                const l = { ph, turbidez, conductividad, temperatura: 10 + Math.floor(10 * azar()) * 2 };
                X.push(vector(l));
                y.push(clases.indexOf(clasificarLectura(l)));
            }
        }
    }
    const bosque = new RandomForestClassifier({ nEstimators: 41, seed: 7531,
        replacement: false, maxFeatures: 4, noOOB: true, useSampleBagging: true,
        treeOptions: { maxDepth: 18, minNumSamples: 2 } });
    bosque.train(X, y);
    return bosque;
}

export function cargarBosque() {
    const archivo = new URL('./' + version + '.json', import.meta.url);
    return RandomForestClassifier.load(JSON.parse(readFileSync(archivo, 'utf8')));
}

export function predecir(bosque, documento) {
    const l = normalizarLectura(documento);
    if (!l) return null;
    const votos = bosque.predictionValues([vector(l)]).getRow(0);
    const ganador = bosque.selection(votos);
    const { ph, turbidez, conductividad, temperatura } = l;
    return {
        lecturaId: documento._id, nodoId: l.nodoId, fecha: l.fecha,
        entradas: { ph, turbidez, conductividad, temperatura },
        clase: clases[ganador], confianza: votos.filter(v => v === ganador).length / votos.length,
        modelo: 'random_forest', version, entrenamiento: 'umbrales_sinteticos',
        origen: documento.origen || 'sensor', lote: documento.lote || null,
        procesadoEn: new Date().toISOString()
    };
}

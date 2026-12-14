import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
test('el marcador une ambos ejes y sigue la lectura activa con el color de la tarjeta', () => {
    let config;
    const sandbox = { Chart: class { constructor(_, c) { config = c; } }, estadoParametro: () => 'alerta',
        tonoEscala: (_, valor) => valor === 4.14 ? 'ambar' : 'verde' };
    vm.runInNewContext(readFileSync('../frontend/app/grafica.js','utf8') + '\nthis.graficas = DashboardCharts;', sandbox);
    sandbox.graficas.dibujar({id:'grafica_principal'}, [3,4.14].map(turbidez => ({fecha:new Date(),turbidez})),
        'turbidez', { nombre:'Turbidez', decimales:2, unidad:'NTU', max:5 });
    const puntos = [{x:20,y:85},{x:140,y:40}];
    for (const activo of [false,true]) {
        const trazo = [];
        const ctx = new Proxy({}, {get:(o,k) => o[k] ?? ((...args) => trazo.push([k,...args]))});
        config.plugins[0].afterDatasetsDraw({ctx, chartArea:{left:10,bottom:100},
            getActiveElements:()=> activo ? [{datasetIndex:0,index:0}] : [], getDatasetMeta:()=>({data:puntos})});
        const {x,y} = puntos[activo ? 0 : 1];
        assert.deepEqual(trazo.filter(([k])=>k==='lineTo'||k==='moveTo'),[['moveTo',10,y],['lineTo',x,y],['lineTo',x,100]]);
        assert.deepEqual(trazo.find(([k])=>k==='arc').slice(1,3), [x,y]);
        assert.equal(ctx.fillStyle, activo ? '#33936d' : '#d69a23');
        assert.equal(trazo.find(([k])=>k==='setLineDash')[1].length,2);
    }
});

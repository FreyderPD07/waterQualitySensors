import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { generarAlertas } from '../src/calidad.js';

const archivo = nombre => readFileSync(new URL('../../frontend/' + nombre, import.meta.url), 'utf8');

test('las tarjetas, el informe y la gráfica siguen la alerta y vuelven a la lectura actual', async t => {
    const dom = new JSDOM(archivo('dashboard.html'), {
        url: 'http://localhost/dashboard.html', runScripts: 'outside-only'
    });
    const w = dom.window;
    t.after(() => w.close());
    const $ = selector => w.document.querySelector(selector);
    const fecha = horas => new Date(Date.now() - horas * 3600000).toISOString();
    const actual = { nodoId: 'a', fecha: fecha(1), ph: 7.1, turbidez: 1.4, conductividad: 390,
        temperatura: 19, bateria: 86, rssi: -93, snr: 4, clasificacion: 'Buena' };
    const pasada = { ...actual, fecha: fecha(30), ph: 7.8, turbidez: 8.9,
        conductividad: 489, temperatura: 21, bateria: 82, clasificacion: 'Riesgo' };
    const otro = { ...actual, nodoId: 'b', ph: 7.6 };
    const lecturas = [pasada, actual, otro];
    const respuestas = {
        tanques: ['a','b'].map(nodoId => ({ nodoId, nombre: 'Tanque ' + nodoId })),
        lecturas, alertas: generarAlertas(lecturas), health: { modo: 'real', fecha: fecha(0) },
        'ia/reporte': { explicacion: 'Resumen actual', recomendaciones: [] }
    };
    w.fetch = async url => ({ ok: true, json: async () => respuestas[new URL(url).pathname.slice(5)] });
    w.matchMedia = () => ({ matches: false, addEventListener() {} });
    w.HTMLDialogElement.prototype.close = () => {};
    w.scrollTo = () => {};
    w.sessionStorage.setItem('WaterMLdetect-sesion', JSON.stringify({ nombre: 'Prueba', token: 'prueba' }));
    let grafica;
    w.DashboardCharts = { dibujar(canvas, datos, variable) {
        if (canvas.id === 'grafica_principal') grafica = { datos, variable };
    }};
    w.eval(archivo('app/index.js'));
    await new Promise(resolve => setImmediate(resolve));
    const valores = () => [...w.document.querySelectorAll('#tarjetas_metricas output')].map(el => parseFloat(el.textContent));
    assert.deepEqual(valores(), [7.1, 1.4, 390, 19]);
    $('[data-vista="vista_alertas"]').click();
    $('#lista_alertas [data-accion="ver"]').click();
    assert.deepEqual(valores(), [7.8, 8.9, 489, 21]);
    const tonos = () => [...w.document.querySelectorAll('.escala_parametro')].map(e => e.dataset.tono);
    assert.deepEqual(tonos(), ['verde', 'rojo', 'verde', 'verde']);
    for (const [valor, tono] of [[4, 'verde'], [4.25, 'ambar'], [5.5, 'naranja'], [6.67, 'rojo']]) {
        assert.equal(w.tonoEscala('turbidez', valor, w.estadoParametro('turbidez', valor)), tono);
    }
    assert.equal(w.tonoEscala('ph', 6.3, 'fuera'), 'naranja');
    assert.equal(w.tonoEscala('ph', 6.1, 'fuera'), 'rojo');
    assert.equal($('#fecha_ultima_lectura').dateTime, pasada.fecha);
    assert.equal($('[data-seleccionada="true"] .badge_estado').textContent, 'Fuera de rango');
    assert.equal($('#clasificacion_general').textContent, 'Calidad: Riesgo');
    assert.match($('#ia_explicacion').textContent, /8.90/);
    assert.equal(grafica.variable, 'turbidez');
    assert.equal(grafica.datos.at(-1).fecha, pasada.fecha);
    $('#volver_actual').click();
    assert.deepEqual(valores(), [7.1, 1.4, 390, 19]);
    $('#boton_notificaciones').click();
    assert.equal($('#estado_campana .calidad_texto').dataset.clase, 'buena');
    assert.equal($('.notificacion_item .calidad_texto').dataset.clase, 'riesgo');
    $('#ver_todas_notificaciones').click();
    assert.equal($('#vista_alertas').hidden, false);
    $('#boton_notificaciones').click();
    $('.notificacion_item').click();
    const destino = new URL($('.ia_cta').href);
    assert.equal(new URL($('.boton_flotante').href).search, '');
    assert.equal(destino.searchParams.get('fecha'), pasada.fecha);
    const chat = new JSDOM(archivo('chat.html'), {url: destino.href, runScripts: 'outside-only'});
    const c = chat.window;
    t.after(() => c.close());
    c.sessionStorage.setItem('WaterMLdetect-sesion', w.sessionStorage.getItem('WaterMLdetect-sesion'));
    c.matchMedia = w.matchMedia;
    c.HTMLDialogElement.prototype.close = () => {};
    let envio;
    const codificador = new TextEncoder();
    const flujoChat = texto => {
        const cuerpo = [
            JSON.stringify({ tipo: 'meta', tanque: 'a', fechaLectura: pasada.fecha, registros: 3, origen: 'base_de_datos_de_prueba', proveedor: 'local', modelo: null }),
            JSON.stringify({ tipo: 'token', texto }),
            JSON.stringify({ tipo: 'fin', fuente: 'local', lectura: null, prediccion: null })
        ].join('\n') + '\n';
        let enviado = false;
        const lector = {
            read: async () => {
                if (enviado) return { done: true, value: undefined };
                enviado = true;
                return { done: false, value: codificador.encode(cuerpo) };
            }
        };
        return { ok: true, body: { getReader: () => lector } };
    };
    c.fetch = async (url, op) => {
        if (!op.body) return w.fetch(url);
        envio = JSON.parse(op.body);
        return flujoChat('Medición seleccionada');
    };
    c.eval(archivo('app/index.js') + '\n' + archivo('app/chat.js'));
    await new Promise(resolve => setImmediate(resolve));
    c.document.querySelector('#chat_entrada').value = '¿Por qué esta alerta?';
    c.document.querySelector('#form_chat').dispatchEvent(new c.Event('submit', { cancelable: true }));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(envio.alerta.variable, 'turbidez');
    assert.equal(envio.alerta.fecha, pasada.fecha);
    assert.equal(envio.nodoId, 'a');
    assert.equal(c.document.querySelector('#alerta_chat').hidden, false);
    const selector = c.document.querySelector('#tanque_chat');
    selector.value = 'b';
    selector.dispatchEvent(new c.Event('change'));
    assert.equal(c.document.querySelector('#alerta_chat').hidden, true);
    await new Promise(resolve => setImmediate(resolve));
    assert.match($('#ia_explicacion').textContent, /8.90/);
    assert.equal($('#contexto_alerta').hidden, false);
    $('#selector_tanque').value = 'b';
    $('#selector_tanque').dispatchEvent(new w.Event('change'));
    assert.equal($('#contexto_alerta').hidden, true);
    assert.equal(valores()[0], 7.6);
    assert.equal(new URL($('.ia_cta').href).search, '');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal($('#ia_explicacion').textContent, 'Resumen actual');
    assert.doesNotMatch(archivo('styles/styles.css'), /\.badge_estado::before/);

    const cambiar = (id, valor) => {
        const elemento = $('#' + id);
        elemento.value = valor;
        elemento.dispatchEvent(new w.Event('change', { bubbles: true }));
    };
    assert.equal($('#filtro_nodo').value, 'b');
    assert.equal($('#filtro_nodo_ml').value, 'b');
    assert.equal($('#lista_alertas .alerta'), null);
    assert.equal($('#estado_nodos h3').textContent, 'Tanque b');
    assert.equal($('#cuerpo_tabla_lecturas tr td:nth-child(2)').textContent, 'Tanque b');
    $('[data-vista="vista_lecturas"]').click();
    cambiar('filtro_nodo', 'a');
    assert.equal($('#selector_tanque').value, 'a');
    assert.equal($('#filtro_nodo_ml').value, 'a');
    assert.equal($('#resumen_lecturas').textContent, '2 lecturas');
    cambiar('filtro_periodo', '24h');
    assert.equal($('#resumen_lecturas').textContent, '1 lectura');
    assert.equal($('#filtro_periodo_ml').value, '24');
    assert.equal($('#filtro_rango').value, '1');
    cambiar('filtro_periodo', 'personalizado');
    cambiar('filtro_desde', '2026-02-01');
    cambiar('filtro_hasta', '2026-01-01');
    assert.ok($('#error_filtros').value);
    assert.ok($('#boton_exportar').disabled);
    cambiar('filtro_periodo', '7d');
    $('[data-vista="vista_dashboard"]').click();
    $('.ver_parametro[data-variable="conductividad"]').click();
    assert.equal(grafica.variable, 'conductividad');
    assert.equal($('#variable_tendencia').value, 'conductividad');
    $('[data-vista="vista_tendencias"]').click();
    cambiar('variable_tendencia', 'turbidez');
    cambiar('filtro_rango', '1');
    assert.equal($('#variable_grafica_principal').value, 'turbidez');
    assert.equal($('#resumen_tendencia dd').textContent, '1.40 NTU');

    const pendientes = [];
    const fetchAnterior = w.fetch;
    w.fetch = (url, op) => url.includes('/predicciones') ? new Promise(resolve => {
        const nodoId = new URL(url).searchParams.get('nodoId');
        pendientes.push(() => resolve({ok:true, json:async () => [
            {nodoId, fecha: actual.fecha, clase: 'Buena', entradas: actual}
        ]}));
    }) : fetchAnterior(url, op);
    $('[data-vista="vista_predicciones"]').click();
    otro.turbidez = 4.25;
    otro.clasificacion = 'Aceptable';
    cambiar('filtro_nodo_ml', 'b');
    pendientes[1]();
    await new Promise(resolve => setImmediate(resolve));
    pendientes[0]();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal($('#predicciones_ml h3').textContent, 'Tanque b');
    assert.equal($('#selector_tanque').value, 'b');
    assert.equal($('#filtro_nodo').value, 'b');
    assert.equal($('[data-estado="alerta"] .badge_estado').textContent, 'Advertencia');
    assert.match($('.explicacion_estado').textContent, /0.75 NTU del máximo/);
    assert.equal($('#filtros_lecturas button[type="submit"]'), null);
});

test('la recuperación depende del parámetro y tanque, no de la edad', () => {
    const registro = (nodoId, horas, turbidez) => ({
        nodoId, fecha: new Date(Date.now() - horas * 3600000).toISOString(), turbidez
    });
    const lecturas = [registro('a', 48, 7), registro('b', 2, 1)];
    assert.equal(generarAlertas(lecturas)[0].severidad, 'critica');
    lecturas.push(registro('a', 1, 1));
    assert.equal(generarAlertas(lecturas)[0].severidad, 'resuelta');
});

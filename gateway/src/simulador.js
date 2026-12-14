import { clasificarLectura } from './calidad.js';

export const TANQUES_DEMO = [
    { nodoId: 'nodo-01', nombre: 'Tanque San Pedro 01' },
    { nodoId: 'nodo-02', nombre: 'Tanque San Pedro 02' }
];

// Datos sintéticos reproducibles relativos al momento de la consulta; nunca se guardan en MongoDB.
export function obtenerLecturasDemo({ nodoId, desde, hasta, limite = 2000 } = {}) {
    const intervalo = 15 * 60 * 1000;
    const ahora = Math.floor(Date.now() / intervalo) * intervalo;
    const lecturas = [];

    for (const [indice, tanque] of TANQUES_DEMO.entries()) {
        const id = tanque.nodoId;
        if (nodoId && nodoId !== id) continue;
        for (let horasAtras = 168; horasAtras >= 0; horasAtras -= 0.25) {
            const fechaMs = ahora - horasAtras * 3600000;
            const horas = fechaMs / 3600000;
            const fase = horas / 5 + indice;
            const eventoLluvia = indice === 0 ? Math.max(0, 1.5 + 4 * Math.sin(horas / 9)) : 0;
            const lectura = {
                nodoId: id,
                fecha: new Date(fechaMs).toISOString(),
                ph: +(7.2 + Math.sin(fase) * 0.25).toFixed(2),
                turbidez: +(1.3 + Math.abs(Math.sin(fase * 1.7)) * 0.8 + eventoLluvia).toFixed(2),
                conductividad: Math.round(410 + Math.sin(fase * 0.7) * 45 + indice * 30),
                temperatura: +(19 + Math.sin(fase * 0.45) * 2.2).toFixed(1),
                bateria: Math.max(62, Math.round(82 + 5 * Math.cos(horas / 24) - indice * 13)),
                rssi: -Math.round(91 + Math.abs(Math.sin(fase)) * 13),
                snr: +(4 + Math.abs(Math.cos(fase)) * 5).toFixed(1)
            };
            lectura.clasificacion = clasificarLectura(lectura);
            lecturas.push(lectura);
        }
    }

    const desdeMs = desde ? new Date(desde).getTime() : -Infinity;
    const hastaMs = hasta
        ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(hasta) ? `${hasta}T23:59:59.999` : hasta).getTime()
        : Infinity;

    return lecturas
        .filter((lectura) => {
            const fecha = new Date(lectura.fecha).getTime();
            return fecha >= desdeMs && fecha <= hastaMs;
        })
        .sort((a, b) => new Date(a.fecha) - new Date(b.fecha))
        .slice(-limite);
}

export function obtenerTanquesDemo() {
    return TANQUES_DEMO;
}

export function obtenerUltimaLecturaDemo(nodoId) {
    const lecturas = obtenerLecturasDemo({ nodoId, limite: 1000 });
    return lecturas.at(-1) || null;
}

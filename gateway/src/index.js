import { fork } from 'node:child_process';
import './env.js';
import Fastify from 'fastify';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyCors from '@fastify/cors';
import fastifyStatic from '@fastify/static';

import { conectMongoDB, cerrarMongoDB } from './db.js';
import { connectMqtt, cerrarMqtt } from './mqtt.js';
import { authRoutes, prepararIndices } from './auth.js';
import { apiRoutes } from './api.js';
import { reportesRoutes } from './reportes.js';
import { ttnSensorRoutes } from './ttnSensor.js';

const directorio = path.dirname(fileURLToPath(import.meta.url));
const app = Fastify({ logger: true });
const demoMode = process.env.DEMO_MODE === 'true';

await app.register(fastifyCors, { origin: true });
await app.register(fastifyStatic, {
    root: path.join(directorio, '..', '..', 'frontend'),
    prefix: '/'
});
await app.register(fastifyStatic, {
    root: path.join(directorio, '..', 'node_modules', 'chart.js', 'dist'),
    prefix: '/vendor/',
    decorateReply: false
});

await app.register(authRoutes);
await app.register(apiRoutes);
await app.register(reportesRoutes);
await app.register(ttnSensorRoutes);

app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) {
        return reply.code(404).send({ status: 'error', message: 'Ruta no encontrada' });
    }
    return reply.code(404).send({ status: 'error', message: 'Archivo no encontrado' });
});

let servicioML;
let cerrando = false;
function iniciarML() {
    servicioML = fork(new URL('./servicioML.js', import.meta.url), [], { execArgv: [], windowsHide: true });
    servicioML.on('error', error => app.log.error(error.code));
    servicioML.once('exit', () => {
        if (!cerrando) setTimeout(iniciarML, 15000).unref();
    });
}

const start = async () => {
    try {
        if (demoMode) {
            app.log.warn('DEMO_MODE activo: no se conectará a MongoDB ni MQTT y no se guardarán lecturas.');
        } else {
            await conectMongoDB();
            await prepararIndices();
            if (process.env.MQTT_ENABLED !== 'false' && process.env.MQTT_USERNAME && process.env.MQTT_PASSWORD) {
                await connectMqtt();
            } else {
                app.log.info('Historial de MongoDB disponible. MQTT desactivado o sin credenciales.');
            }
        }

        await app.listen({
            port: Number(process.env.PORT) || 4000,
            host: process.env.GATEWAY_HOST || '0.0.0.0'
        });

        if (!demoMode && process.env.ML_ENABLED !== 'false') iniciarML();
        app.log.info(`Frontend disponible en http://localhost:${Number(process.env.PORT) || 4000}`);
        console.log(app.printRoutes());
    } catch (error) {
        if (error.name?.startsWith('Mongo')) {
            app.log.error('Error de MongoDB (%s). Revisa la URI, los permisos y la red de Atlas.', error.code || error.name);
        } else app.log.error(error);
        process.exit(1);
    }
};

const cerrar = async () => {
    if (cerrando) return;
    cerrando = true;
    servicioML?.kill();
    await app.close();
    if (!demoMode) {
        await cerrarMqtt();
        await cerrarMongoDB();
    }
    process.exit(0);
};

if (process.send) process.once('disconnect', cerrar);
process.on('SIGINT', cerrar);
process.on('SIGTERM', cerrar);

start();

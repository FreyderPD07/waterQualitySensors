import './env.js';
import dns from 'node:dns';
import { MongoClient } from 'mongodb';

export const DB_NAME = process.env.MONGO_DB || 'Monitoreo_Agua';

let cliente = null;

export async function conectMongoDB() {
    // Se aceptan ambos nombres para no romper configuraciones anteriores.
    const mongoUrl = process.env.MONGO_URL || process.env.MONGO_URI;

    if (!mongoUrl) {
        throw new Error('Configura MONGO_URL en gateway/.env con la cadena de conexión de Atlas.');
    }

    // Configuración opcional del proceso para redes sin resolución SRV en Node.
    if (mongoUrl.startsWith('mongodb+srv://') && process.env.MONGO_DNS_SERVERS) {
        dns.setServers(process.env.MONGO_DNS_SERVERS.split(',').map(ip => ip.trim()));
    }
    cliente = new MongoClient(mongoUrl, { serverSelectionTimeoutMS: 15000 });
    await cliente.connect();
    await cliente.db(DB_NAME).command({ ping: 1 });

    console.log('Conectado a MongoDB');
    return cliente;
}

export function getDb() {
    if (!cliente) {
        throw new Error('MongoDB todavía no está conectado');
    }
    return cliente.db(DB_NAME);
}

export async function cerrarMongoDB() {
    if (cliente) {
        await cliente.close();
        cliente = null;
    }
}

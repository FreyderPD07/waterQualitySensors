import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { crearHashClave, validarRegistro, prepararIndices } from './auth.js';
import { conectMongoDB, cerrarMongoDB, getDb } from './db.js';

// Solo se ejecuta desde una consola local con acceso al archivo .env.
async function alta() {
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Abre una consola interactiva.');
    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    if (!email || process.env.DEMO_MODE === 'true') throw Error('Comprueba ADMIN_EMAIL y DEMO_MODE en gateway/.env.');
    await conectMongoDB();
    await prepararIndices();
    const usuarios = getDb().collection('usuarios');
    if (await usuarios.findOne({ email })) throw Error('El correo ya tiene una cuenta. No se modificó.');
    let ocultar = false;
    const salida = new Writable({ write(texto, _, fin) {
        if (!ocultar) process.stdout.write(texto);
        fin();
    }});
    const rl = createInterface({ input: process.stdin, output: salida, terminal: true, historySize: 0 });
    async function clave(mensaje) {
        process.stdout.write(mensaje);
        ocultar = true;
        try { return await rl.question(''); }
        finally { ocultar = false; console.log(); }
    }
    try {
        console.log('Correo de administración configurado:', email);
        const datos = { email };
        for (const campo of ['usuario', 'nombre', 'telefono', 'vereda']) {
            datos[campo] = (await rl.question('Ingrese ' + campo + ': ')).trim();
        }
        const password = await clave('Contraseña (8 a 12 caracteres, mayúscula, número y símbolo): ');
        const error = validarRegistro({ ...datos, password });
        if (error) throw Error(error);
        if (password !== await clave('Repita la contraseña: ')) throw Error('Las contraseñas no coinciden.');
        const { salt, hash } = await crearHashClave(password);
        await usuarios.insertOne({ ...datos, rol: 'admin', passwordSalt: salt, passwordHash: hash, creadoEn: new Date().toISOString() });
        console.log('Cuenta creada. Inicia sesión con el correo configurado.');
    } finally { rl.close(); }
}

try { await alta(); }
catch (error) {
    console.error(error.code === 11000 ? 'Correo o usuario ya registrado.' :
        error.name === 'Error' && !error.cause && !error.code ? error.message : 'No se pudo completar el registro. Comprueba la conexión.');
    process.exitCode = 1;
} finally { await cerrarMongoDB(); }

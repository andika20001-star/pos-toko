import { createCloud } from './cloud.js';
import fs from 'node:fs';
fs.mkdirSync('data', { recursive: true });
const port = await createCloud({ file: 'data/cloud.sqlite', key: process.env.CLOUD_KEY ?? 'uji' }).listen(Number(process.env.CLOUD_PORT ?? 9000));
console.log(`Cloud tiruan: http://localhost:${port}. Hentikan (Ctrl+C) untuk meniru internet mati.`);

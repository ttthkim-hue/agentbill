import fs from 'node:fs';
import path from 'node:path';

const src = path.resolve('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs');
const dest = path.resolve('public/pdf.worker.min.mjs');

fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.copyFileSync(src, dest);

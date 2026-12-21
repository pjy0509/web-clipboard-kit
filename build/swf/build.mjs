// Writes dist/clipboard-kit.swf.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMovie } from './movie.mjs';

export const SWF_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist', 'clipboard-kit.swf');

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const swf = buildMovie();
    mkdirSync(dirname(SWF_PATH), { recursive: true });
    writeFileSync(SWF_PATH, swf);
    console.log(`${SWF_PATH}: ${swf.length} bytes`);
}

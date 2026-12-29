// Sube al agente las piezas de un día: node scripts/subir.mjs /mnt/project-files/redes/diarias/2026-12-30
// Lee cada .json (formato del hilo de piezas) y manda sus archivos. Necesita REDES_URL y ADMIN_TOKEN en el entorno.
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

const carpeta = process.argv[2];
const { REDES_URL = 'https://chiquizone-redes.hola-0dc.workers.dev', ADMIN_TOKEN } = process.env;
if (!carpeta || !ADMIN_TOKEN) {
  console.error('Uso: ADMIN_TOKEN=... node scripts/subir.mjs <carpeta del día>');
  process.exit(1);
}
const tipos = { jpg: 'image/jpeg', jpeg: 'image/jpeg', mp4: 'video/mp4', mov: 'video/quicktime' };
const dia = basename(carpeta);
let fallos = 0;
for (const nombre of (await readdir(carpeta)).filter((n) => n.endsWith('.json')).sort()) {
  const pieza = JSON.parse(await readFile(join(carpeta, nombre), 'utf8'));
  const form = new FormData();
  form.set('id', `${dia}-${nombre.replace(/\.json$/, '')}`);
  form.set('pieza', JSON.stringify(pieza));
  for (const a of pieza.archivos) {
    const tipo = tipos[a.split('.').pop().toLowerCase()];
    if (!tipo) throw new Error(`${a}: Instagram solo acepta JPEG y MP4`);
    form.set(a, new Blob([await readFile(join(carpeta, a))], { type: tipo }), a);
  }
  const res = await fetch(`${REDES_URL}/admin/piezas`, { method: 'POST', headers: { authorization: `Bearer ${ADMIN_TOKEN}` }, body: form });
  const r = await res.json().catch(() => ({}));
  if (!res.ok) fallos++;
  console.log(res.ok ? `✓ ${r.id} · ${r.estado} · ${r.programado_para}` : `✗ ${nombre}: ${r.error ?? res.status}`);
}
process.exit(fallos ? 1 : 0);

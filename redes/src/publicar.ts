/*
 * Publica los posts aprobados cuya hora ya llegó. Instagram va en dos pasos: el contenedor se crea en una
 * pasada y se publica en la siguiente si Meta terminó de procesarlo (los videos tardan).
 */
import { cuentaInstagram, fbPublicar, igCrearContenedor, igEstadoContenedor, igPublicar, type EnvMeta } from './meta';

export interface Post {
  id: string;
  formato: string;
  redes: string;
  archivos: string;
  caption: string;
  programado_para: string;
  estado: string;
  ig_contenedor: string | null;
  ig_media_id: string | null;
  fb_post_id: string | null;
  error: string | null;
}

export interface EnvPublicar extends EnvMeta {
  DB: D1Database;
  URL_PUBLICA: string;
}

export const urlsDe = (env: { URL_PUBLICA: string }, p: Post) => (JSON.parse(p.archivos) as string[]).map((k) => `${env.URL_PUBLICA}/media/${k}`);

async function guardar(env: EnvPublicar, id: string, cambios: Partial<Post>) {
  const campos = Object.keys(cambios);
  await env.DB.prepare(`UPDATE posts SET ${campos.map((c) => `${c} = ?`).join(', ')}, actualizado = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`)
    .bind(...campos.map((c) => (cambios as any)[c]), id)
    .run();
}

/** Un paso para un post. Devuelve el estado en que queda. */
export async function avanzar(env: EnvPublicar, p: Post, ig?: { id: string }): Promise<string> {
  const redes: string[] = JSON.parse(p.redes);
  const urls = urlsDe(env, p);
  try {
    if (redes.includes('instagram') && !p.ig_media_id) {
      ig ??= await cuentaInstagram(env);
      if (!p.ig_contenedor) {
        const contenedor = await igCrearContenedor(env, ig.id, p.formato, urls, p.caption);
        await guardar(env, p.id, { ig_contenedor: contenedor, estado: 'procesando' });
        p.ig_contenedor = contenedor;
      }
      const estado = await igEstadoContenedor(env, p.ig_contenedor);
      if (estado === 'ERROR' || estado === 'EXPIRED') throw new Error(`Instagram no pudo procesar el archivo (${estado})`);
      if (estado !== 'FINISHED') return 'procesando';
      p.ig_media_id = await igPublicar(env, ig.id, p.ig_contenedor);
      await guardar(env, p.id, { ig_media_id: p.ig_media_id });
    }
    // Las historias de Facebook no van por esta vía: solo Instagram.
    if (redes.includes('facebook') && !p.fb_post_id && p.formato !== 'historia') {
      p.fb_post_id = await fbPublicar(env, p.formato, urls, p.caption);
      await guardar(env, p.id, { fb_post_id: p.fb_post_id });
    }
    await guardar(env, p.id, { estado: 'publicado', error: null });
    return 'publicado';
  } catch (e) {
    await guardar(env, p.id, { estado: 'error', error: String((e as Error).message).slice(0, 500) });
    return 'error';
  }
}

export async function publicarPendientes(env: EnvPublicar, ahora = new Date()): Promise<{ id: string; estado: string }[]> {
  const { results } = await env.DB.prepare(
    `SELECT * FROM posts WHERE estado IN ('aprobado','procesando') AND programado_para <= ? ORDER BY programado_para LIMIT 5`,
  )
    .bind(ahora.toISOString())
    .all<Post>();
  const hechos = [];
  for (const p of results) hechos.push({ id: p.id, estado: await avanzar(env, p) });
  return hechos;
}

/*
 * Revisa los comentarios nuevos de los posts de las últimas dos semanas y propone respuesta a cada uno.
 * Meta solo avisa al instante de comentarios a apps con acceso avanzado (revisión de la app), así que se consulta
 * cada 15 minutos. En modo "aprobacion" las respuestas esperan a Sant en /panel.
 */
import { proponer } from './borrador';
import { comentariosFacebook, comentariosInstagram, cuentaInstagram, responder, type ComentarioMeta, type EnvMeta } from './meta';

export interface EnvComentarios extends EnvMeta {
  DB: D1Database;
  ANTHROPIC_API_KEY: string;
  MODELO: string;
  MODO_RESPUESTAS: string;
}

/** Los que hay que atender: no son de Chiquizone, nadie de Chiquizone contestó y no se habían visto. */
export function nuevos(lista: ComentarioMeta[], vistos: Set<string>): ComentarioMeta[] {
  return lista.filter((c) => !c.propio && !c.contestado && !vistos.has(c.id) && c.texto.trim());
}

/** Devuelve cuántos quedaron esperando a Sant. */
export async function revisarComentarios(env: EnvComentarios): Promise<number> {
  const lista: ComentarioMeta[] = [];
  try {
    lista.push(...(await comentariosInstagram(env, await cuentaInstagram(env))));
  } catch (e) {
    console.error('instagram', (e as Error).message);
  }
  try {
    lista.push(...(await comentariosFacebook(env)));
  } catch (e) {
    console.error('facebook', (e as Error).message);
  }
  if (!lista.length) return 0;

  const ids = lista.map((c) => c.id);
  const vistos = new Set<string>();
  for (let i = 0; i < ids.length; i += 90) {
    const parte = ids.slice(i, i + 90);
    const { results } = await env.DB.prepare(`SELECT id FROM comentarios WHERE id IN (${parte.map(() => '?').join(',')})`).bind(...parte).all<{ id: string }>();
    results.forEach((r) => vistos.add(r.id));
  }

  let n = 0;
  for (const c of nuevos(lista, vistos).slice(0, 20)) {
    let propuesta, error;
    try {
      propuesta = await proponer(env, c.red, c.autor, c.texto);
    } catch (e) {
      error = (e as Error).message;
    }
    const estado = !propuesta ? 'pendiente' : propuesta.accion === 'ignorar' ? 'ignorado' : 'pendiente';
    await env.DB.prepare(
      `INSERT OR IGNORE INTO comentarios (id, red, media_id, autor, texto, creado_en_meta, propuesta, motivo, estado, error) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    )
      .bind(c.id, c.red, c.media_id, c.autor, c.texto, c.creado, propuesta?.respuesta ?? null, propuesta?.motivo ?? null, estado, error ?? null)
      .run();
    // Modo automático: solo sale sola una respuesta limpia; quejas y riesgos esperan a Sant.
    if (env.MODO_RESPUESTAS === 'auto' && propuesta?.accion === 'responder' && !/queja|Revisar/i.test(propuesta.motivo)) {
      await enviarRespuesta(env, c.id, propuesta.respuesta).catch(() => {});
    } else if (estado === 'pendiente') n++;
  }
  return n;
}

export async function enviarRespuesta(env: EnvComentarios, id: string, texto: string): Promise<void> {
  const c = await env.DB.prepare('SELECT red FROM comentarios WHERE id = ?').bind(id).first<{ red: string }>();
  if (!c) throw new Error('Comentario desconocido');
  try {
    const respuestaId = await responder(env, c.red, id, texto);
    await env.DB.prepare(`UPDATE comentarios SET estado = 'enviado', respuesta = ?, respuesta_id = ?, error = NULL WHERE id = ?`).bind(texto, respuestaId, id).run();
  } catch (e) {
    await env.DB.prepare(`UPDATE comentarios SET estado = 'error', respuesta = ?, error = ? WHERE id = ?`).bind(texto, (e as Error).message.slice(0, 500), id).run();
    throw e;
  }
}

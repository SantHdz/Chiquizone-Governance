/*
 * chiquizone-redes: el agente que publica en Instagram y Facebook y atiende comentarios.
 *   GET  /media/<llave>       archivos de los posts (Instagram los descarga de aquí)
 *   GET  /panel               lo que Sant aprueba (cookie de PANEL_TOKEN)
 *   POST /admin/piezas        sube una pieza con su .json (Bearer ADMIN_TOKEN)
 *   GET  /admin/estado        prueba la conexión con Meta (Bearer ADMIN_TOKEN)
 *   cron cada 5 min           publica lo aprobado; cada 15 revisa comentarios
 */
import { enviarRespuesta, revisarComentarios, type EnvComentarios } from './comentarios';
import { cuentaInstagram, graph } from './meta';
import { aUTC, pagina, type Comentario } from './panel';
import { publicarPendientes, type EnvPublicar, type Post } from './publicar';

export interface Env extends EnvPublicar, EnvComentarios {
  MEDIA: R2Bucket;
  ADMIN_TOKEN: string;
  PANEL_TOKEN: string;
  AVISOS_NTFY?: string;
}

const FORMATOS = ['post', 'carrusel', 'reel', 'historia'];
const REDES = ['instagram', 'facebook'];

export function igualSeguro(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const cookie = (req: Request, nombre: string) =>
  req.headers
    .get('cookie')
    ?.split(/;\s*/)
    .find((c) => c.startsWith(`${nombre}=`))
    ?.slice(nombre.length + 1) ?? '';

const html = (cuerpo: string, extra: HeadersInit = {}) =>
  new Response(cuerpo, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', ...extra } });
const json = (datos: unknown, status = 200) => Response.json(datos, { status });

export interface Pieza {
  fecha: string;
  hora: string;
  redes: string[];
  formato: string;
  archivos: string[];
  caption: string;
  hashtags?: string[];
  estado?: string;
}

/** Valida el .json que deja el hilo de piezas y arma el texto final. */
export function leerPieza(p: Pieza) {
  if (!FORMATOS.includes(p.formato)) throw new Error(`Formato desconocido: ${p.formato}`);
  const redes = (p.redes ?? []).filter((r) => REDES.includes(r));
  if (!redes.length) throw new Error('Sin redes');
  if (!p.archivos?.length) throw new Error('Sin archivos');
  if (p.formato === 'carrusel' && (p.archivos.length < 2 || p.archivos.length > 10)) throw new Error('Un carrusel lleva de 2 a 10 archivos');
  const hashtags = (p.hashtags ?? []).map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' ');
  const caption = [p.caption?.trim(), hashtags].filter(Boolean).join('\n\n');
  if (caption.length > 2200) throw new Error('El texto pasa de 2,200 caracteres');
  return { redes, caption, programado_para: aUTC(p.fecha, p.hora), estado: p.estado === 'aprobada' ? 'aprobado' : 'borrador' };
}

async function subirPieza(req: Request, env: Env) {
  const form = await req.formData();
  const id = String(form.get('id') ?? '').replace(/[^a-z0-9-]/gi, '').slice(0, 80);
  if (!id) return json({ error: 'Falta id' }, 400);
  const pieza = JSON.parse(String(form.get('pieza'))) as Pieza;
  let datos;
  try {
    datos = leerPieza(pieza);
  } catch (e) {
    return json({ error: (e as Error).message }, 400);
  }
  const llaves: string[] = [];
  for (const nombre of pieza.archivos) {
    const archivo = form.get(nombre);
    if (!(archivo instanceof File)) return json({ error: `Falta el archivo ${nombre}` }, 400);
    const llave = `${id}/${crypto.randomUUID().slice(0, 8)}-${nombre.replace(/[^\w.-]/g, '')}`;
    await env.MEDIA.put(llave, archivo.stream(), { httpMetadata: { contentType: archivo.type || undefined } });
    llaves.push(llave);
  }
  const previo = await env.DB.prepare('SELECT estado FROM posts WHERE id = ?').bind(id).first<{ estado: string }>();
  if (previo && !['borrador', 'descartado', 'error'].includes(previo.estado)) return json({ error: `Ya está ${previo.estado}; no se reemplaza` }, 409);
  await env.DB.prepare(
    `INSERT OR REPLACE INTO posts (id, formato, redes, archivos, caption, programado_para, estado) VALUES (?,?,?,?,?,?,?)`,
  )
    .bind(id, pieza.formato, JSON.stringify(datos.redes), JSON.stringify(llaves), datos.caption, datos.programado_para, datos.estado)
    .run();
  if (datos.estado === 'borrador') await avisar(env, `Nuevo post por aprobar: ${id}`);
  return json({ id, estado: datos.estado, programado_para: datos.programado_para, archivos: llaves });
}

async function avisar(env: Env, texto: string) {
  if (!env.AVISOS_NTFY) return;
  await fetch(`https://ntfy.sh/${env.AVISOS_NTFY}`, {
    method: 'POST',
    body: texto,
    headers: { Title: 'Chiquizone · redes', Click: `${env.URL_PUBLICA}/panel` },
  }).catch(() => {});
}

async function verPanel(env: Env, aviso?: string) {
  const posts = await env.DB.prepare(
    `SELECT * FROM posts WHERE estado != 'descartado' AND programado_para > datetime('now','-7 days') ORDER BY programado_para`,
  ).all<Post>();
  const comentarios = await env.DB.prepare(`SELECT * FROM comentarios ORDER BY estado = 'pendiente' DESC, creado_en_meta DESC LIMIT 60`).all<Comentario>();
  posts.results.sort((a, b) => (a.estado === 'publicado' && b.estado === 'publicado' ? b.programado_para.localeCompare(a.programado_para) : 0));
  return html(pagina(posts.results, comentarios.results, env.URL_PUBLICA, aviso));
}

async function accionPost(form: FormData, env: Env) {
  const id = String(form.get('id'));
  const accion = String(form.get('accion'));
  const p = await env.DB.prepare('SELECT * FROM posts WHERE id = ?').bind(id).first<Post>();
  if (!p || !['borrador', 'aprobado', 'error'].includes(p.estado)) return 'Ese post ya no se puede cambiar.';
  if (accion === 'descartar') {
    await env.DB.prepare(`UPDATE posts SET estado = 'descartado' WHERE id = ?`).bind(id).run();
    return 'Post descartado.';
  }
  const caption = String(form.get('caption') ?? '').slice(0, 2200);
  const cuando = aUTC(String(form.get('fecha')), String(form.get('hora')));
  const estado = accion === 'pausar' ? 'borrador' : 'aprobado';
  // Un reintento empieza de cero en la red que falló; lo que ya salió no se repite.
  await env.DB.prepare(
    `UPDATE posts SET caption = ?, programado_para = ?, estado = ?, error = NULL, ig_contenedor = CASE WHEN ig_media_id IS NULL THEN NULL ELSE ig_contenedor END, actualizado = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
  )
    .bind(caption, cuando, estado, id)
    .run();
  if (estado === 'aprobado' && cuando <= new Date().toISOString()) return 'Aprobado. Sale en los próximos 5 minutos.';
  return estado === 'aprobado' ? 'Aprobado. Sale a su hora.' : 'Regresó a borrador.';
}

async function accionComentario(form: FormData, env: Env) {
  const id = String(form.get('id'));
  const accion = String(form.get('accion'));
  if (accion === 'descartar') {
    await env.DB.prepare(`UPDATE comentarios SET estado = 'descartado' WHERE id = ? AND estado IN ('pendiente','error')`).bind(id).run();
    return 'Listo, ese no se contesta.';
  }
  if (accion === 'reabrir') {
    await env.DB.prepare(`UPDATE comentarios SET estado = 'pendiente' WHERE id = ? AND estado = 'ignorado'`).bind(id).run();
    return 'Lo pasé a pendientes.';
  }
  const texto = String(form.get('respuesta') ?? '').trim().slice(0, 1000);
  if (!texto) return 'La respuesta está vacía.';
  const c = await env.DB.prepare('SELECT estado FROM comentarios WHERE id = ?').bind(id).first<{ estado: string }>();
  if (!c || !['pendiente', 'error'].includes(c.estado)) return 'Ese comentario ya se atendió.';
  try {
    await enviarRespuesta(env, id, texto);
    return 'Respuesta enviada.';
  } catch (e) {
    return `No se pudo enviar: ${(e as Error).message}`;
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const ruta = url.pathname;

    if (ruta.startsWith('/media/') && req.method === 'GET') {
      const obj = await env.MEDIA.get(decodeURIComponent(ruta.slice(7)));
      if (!obj) return new Response('No existe', { status: 404 });
      const h = new Headers({ 'cache-control': 'public, max-age=86400' });
      obj.writeHttpMetadata(h);
      return new Response(obj.body, { headers: h });
    }

    if (ruta.startsWith('/admin/')) {
      if (!igualSeguro((req.headers.get('authorization') ?? '').replace(/^Bearer /, ''), env.ADMIN_TOKEN ?? '')) return json({ error: 'No autorizado' }, 401);
      if (ruta === '/admin/piezas' && req.method === 'POST') return subirPieza(req, env);
      if (ruta === '/admin/estado') {
        try {
          const pagina = await graph(env, 'GET', env.FB_PAGE_ID, { fields: 'id,name' });
          const ig = await cuentaInstagram(env);
          const limite = await graph(env, 'GET', `${ig.id}/content_publishing_limit`, { fields: 'quota_usage,config' });
          return json({ pagina, instagram: ig, limite: limite.data?.[0] });
        } catch (e) {
          return json({ error: (e as Error).message }, 502);
        }
      }
      return json({ error: 'No existe' }, 404);
    }

    if (ruta === '/panel' || ruta.startsWith('/panel/')) {
      const t = url.searchParams.get('t');
      if (t && igualSeguro(t, env.PANEL_TOKEN ?? '')) {
        return new Response(null, {
          status: 303,
          headers: { location: '/panel', 'set-cookie': `panel=${t}; Path=/panel; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict` },
        });
      }
      if (!igualSeguro(cookie(req, 'panel'), env.PANEL_TOKEN ?? '')) return new Response('Abre el enlace del panel que te mandé.', { status: 401 });
      if (req.method === 'POST') {
        const form = await req.formData();
        const aviso = ruta === '/panel/post' ? await accionPost(form, env).catch((e) => (e as Error).message) : await accionComentario(form, env);
        return verPanel(env, aviso);
      }
      return verPanel(env);
    }

    return new Response('Chiquizone', { status: 404 });
  },

  async scheduled(evento: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      (async () => {
        const hechos = await publicarPendientes(env);
        for (const h of hechos) if (h.estado === 'error') await avisar(env, `No salió el post ${h.id}. Revisa el panel.`);
        if (new Date(evento.scheduledTime).getUTCMinutes() % 15 === 0) {
          const n = await revisarComentarios(env);
          if (n) await avisar(env, n === 1 ? 'Hay un comentario nuevo por contestar.' : `Hay ${n} comentarios nuevos por contestar.`);
        }
      })(),
    );
  },
};

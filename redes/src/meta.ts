/*
 * Llamadas a la Graph API de Meta con el token del usuario del sistema.
 * Instagram por la "Instagram API with Facebook Login": la cuenta se alcanza desde la página.
 * Permisos que pide: instagram_basic, instagram_content_publish, instagram_manage_comments,
 * pages_show_list, pages_read_engagement, pages_manage_posts, pages_manage_engagement.
 */
export interface EnvMeta {
  GRAPH_VERSION: string;
  FB_PAGE_ID: string;
  META_TOKEN: string;
}

export class ErrorMeta extends Error {
  constructor(
    message: string,
    readonly codigo?: number,
  ) {
    super(message);
  }
}

type Params = Record<string, string | number | boolean | undefined>;

let tokenDePagina: { token: string; de: string } | undefined;

export async function graph<T = any>(env: EnvMeta, metodo: 'GET' | 'POST', ruta: string, params: Params = {}, token?: string): Promise<T> {
  const url = new URL(`https://graph.facebook.com/${env.GRAPH_VERSION}/${ruta.replace(/^\//, '')}`);
  const cuerpo = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) (metodo === 'GET' ? url.searchParams : cuerpo).set(k, String(v));
  const res = await fetch(url, {
    method: metodo,
    headers: { authorization: `Bearer ${token ?? env.META_TOKEN}` },
    body: metodo === 'POST' ? cuerpo : undefined,
  });
  const datos: any = await res.json().catch(() => ({}));
  if (!res.ok || datos.error) {
    const e = datos.error ?? {};
    throw new ErrorMeta(`${ruta}: ${e.message ?? res.status}${e.error_user_msg ? ` (${e.error_user_msg})` : ''}`, e.code);
  }
  return datos as T;
}

/** Token de la página, sacado del token del usuario del sistema. Facebook lo pide para publicar y para ver quién comenta. */
export async function tokenPagina(env: EnvMeta): Promise<string> {
  if (tokenDePagina?.de === env.META_TOKEN) return tokenDePagina.token;
  const r = await graph<{ access_token: string }>(env, 'GET', env.FB_PAGE_ID, { fields: 'access_token' });
  tokenDePagina = { token: r.access_token, de: env.META_TOKEN };
  return r.access_token;
}

export async function cuentaInstagram(env: EnvMeta): Promise<{ id: string; username: string }> {
  const r = await graph(env, 'GET', env.FB_PAGE_ID, { fields: 'instagram_business_account{id,username}' });
  if (!r.instagram_business_account) throw new ErrorMeta('La página no tiene una cuenta de Instagram vinculada');
  return r.instagram_business_account;
}

const esVideo = (url: string) => /\.(mp4|mov)$/i.test(url);

/* ---------------- Instagram ---------------- */

/** Crea el contenedor. Instagram descarga el archivo desde la URL pública; los videos tardan en procesarse. */
export async function igCrearContenedor(env: EnvMeta, igId: string, formato: string, urls: string[], caption: string): Promise<string> {
  if (formato === 'carrusel') {
    const hijos: string[] = [];
    for (const u of urls) {
      const h = await graph(env, 'POST', `${igId}/media`, esVideo(u) ? { media_type: 'VIDEO', video_url: u, is_carousel_item: true } : { image_url: u, is_carousel_item: true });
      hijos.push(h.id);
    }
    return (await graph(env, 'POST', `${igId}/media`, { media_type: 'CAROUSEL', children: hijos.join(','), caption })).id;
  }
  const [u] = urls;
  if (formato === 'reel') return (await graph(env, 'POST', `${igId}/media`, { media_type: 'REELS', video_url: u, caption, share_to_feed: true })).id;
  if (formato === 'historia') return (await graph(env, 'POST', `${igId}/media`, { media_type: 'STORIES', ...(esVideo(u) ? { video_url: u } : { image_url: u }) })).id;
  return (await graph(env, 'POST', `${igId}/media`, { image_url: u, caption })).id;
}

/** FINISHED, IN_PROGRESS, ERROR, EXPIRED o PUBLISHED. */
export async function igEstadoContenedor(env: EnvMeta, contenedor: string): Promise<string> {
  return (await graph(env, 'GET', contenedor, { fields: 'status_code' })).status_code;
}

export async function igPublicar(env: EnvMeta, igId: string, contenedor: string): Promise<string> {
  return (await graph(env, 'POST', `${igId}/media_publish`, { creation_id: contenedor })).id;
}

/* ---------------- Facebook ---------------- */

export async function fbPublicar(env: EnvMeta, formato: string, urls: string[], caption: string): Promise<string> {
  const token = await tokenPagina(env);
  const p = env.FB_PAGE_ID;
  if (formato === 'reel' || esVideo(urls[0])) return (await graph(env, 'POST', `${p}/videos`, { file_url: urls[0], description: caption }, token)).id;
  if (formato === 'carrusel') {
    const fotos: string[] = [];
    for (const u of urls) fotos.push((await graph(env, 'POST', `${p}/photos`, { url: u, published: false }, token)).id);
    const params: Params = { message: caption };
    fotos.forEach((id, i) => (params[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id })));
    return (await graph(env, 'POST', `${p}/feed`, params, token)).id;
  }
  const r = await graph(env, 'POST', `${p}/photos`, { url: urls[0], caption }, token);
  return r.post_id ?? r.id;
}

/* ---------------- Comentarios ---------------- */

export interface ComentarioMeta {
  id: string;
  red: 'instagram' | 'facebook';
  media_id: string;
  autor: string;
  texto: string;
  creado: string;
  /** Ya hay una respuesta de la cuenta de Chiquizone en el hilo. */
  contestado: boolean;
  propio: boolean;
}

const DIAS_A_REVISAR = 14;

export async function comentariosInstagram(env: EnvMeta, ig: { id: string; username: string }, ahora = Date.now()): Promise<ComentarioMeta[]> {
  const medios = await graph(env, 'GET', `${ig.id}/media`, { fields: 'id,timestamp,comments_count', limit: 25 });
  const lista: ComentarioMeta[] = [];
  for (const m of medios.data ?? []) {
    if (ahora - Date.parse(m.timestamp) > DIAS_A_REVISAR * 864e5 || !m.comments_count) continue;
    const r = await graph(env, 'GET', `${m.id}/comments`, { fields: 'id,text,username,timestamp,replies{username}', limit: 50 });
    for (const c of r.data ?? [])
      lista.push({
        id: c.id,
        red: 'instagram',
        media_id: m.id,
        autor: c.username ?? '',
        texto: c.text ?? '',
        creado: c.timestamp,
        propio: c.username === ig.username,
        contestado: (c.replies?.data ?? []).some((x: any) => x.username === ig.username),
      });
  }
  return lista;
}

export async function comentariosFacebook(env: EnvMeta, ahora = Date.now()): Promise<ComentarioMeta[]> {
  const token = await tokenPagina(env);
  const posts = await graph(env, 'GET', `${env.FB_PAGE_ID}/posts`, { fields: 'id,created_time', limit: 25 }, token);
  const lista: ComentarioMeta[] = [];
  for (const p of posts.data ?? []) {
    if (ahora - Date.parse(p.created_time) > DIAS_A_REVISAR * 864e5) continue;
    const r = await graph(env, 'GET', `${p.id}/comments`, { fields: 'id,message,from,created_time,comments{from}', filter: 'toplevel', limit: 50 }, token);
    for (const c of r.data ?? [])
      lista.push({
        id: c.id,
        red: 'facebook',
        media_id: p.id,
        autor: c.from?.name ?? 'Alguien',
        texto: c.message ?? '',
        creado: c.created_time,
        propio: c.from?.id === env.FB_PAGE_ID,
        contestado: (c.comments?.data ?? []).some((x: any) => x.from?.id === env.FB_PAGE_ID),
      });
  }
  return lista;
}

export async function responder(env: EnvMeta, red: string, comentarioId: string, mensaje: string): Promise<string> {
  if (red === 'instagram') return (await graph(env, 'POST', `${comentarioId}/replies`, { message: mensaje })).id;
  return (await graph(env, 'POST', `${comentarioId}/comments`, { message: mensaje }, await tokenPagina(env))).id;
}

/*
 * /panel: la página donde Sant aprueba posts y respuestas desde el iPhone.
 * Se entra una vez con /panel?t=PANEL_TOKEN; queda una cookie de 30 días (SameSite=Strict, así ningún otro sitio
 * puede mandar formularios en su nombre).
 */
import type { Post } from './publicar';

export interface Comentario {
  id: string;
  red: string;
  autor: string;
  texto: string;
  creado_en_meta: string;
  propuesta: string | null;
  motivo: string | null;
  estado: string;
  respuesta: string | null;
  error: string | null;
}

export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const ZONA = 'America/Mexico_City';
export const horaLocal = (iso: string) =>
  new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: ZONA }).format(new Date(iso));

/** "2026-12-30" + "11:00" en hora del centro de México (UTC-6, sin horario de verano desde 2022) a ISO UTC. */
export const aUTC = (fecha: string, hora: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !/^\d{1,2}:\d{2}$/.test(hora)) throw new Error('Fecha u hora inválida');
  return new Date(`${fecha}T${hora.padStart(5, '0')}:00-06:00`).toISOString();
};
/** Lo contrario, para el campo de fecha del formulario. */
export const aLocal = (iso: string) => {
  const d = new Date(Date.parse(iso) - 6 * 36e5).toISOString();
  return { fecha: d.slice(0, 10), hora: d.slice(11, 16) };
};

const ETIQUETA: Record<string, string> = {
  borrador: 'Por aprobar',
  aprobado: 'Aprobado, sale a su hora',
  procesando: 'Publicando…',
  publicado: 'Publicado',
  error: 'No salió',
  descartado: 'Descartado',
};

function tarjetaPost(p: Post, base: string) {
  const archivos: string[] = JSON.parse(p.archivos);
  const { fecha, hora } = aLocal(p.programado_para);
  const editable = ['borrador', 'aprobado', 'error'].includes(p.estado);
  const medios = archivos
    .map((k) => (/\.(mp4|mov)$/i.test(k) ? `<video src="${base}/media/${esc(k)}" controls playsinline preload="metadata"></video>` : `<img src="${base}/media/${esc(k)}" alt="">`))
    .join('');
  return `<article class="tarjeta ${esc(p.estado)}">
  <header><strong>${esc(horaLocal(p.programado_para))}</strong> · ${esc(p.formato)} · ${esc(JSON.parse(p.redes).join(' + '))}<span class="estado">${esc(ETIQUETA[p.estado] ?? p.estado)}</span></header>
  <div class="medios">${medios}</div>
  ${p.error ? `<p class="error">${esc(p.error)}</p>` : ''}
  ${
    editable
      ? `<form method="post" action="/panel/post">
    <input type="hidden" name="id" value="${esc(p.id)}">
    <label>Texto<textarea name="caption" rows="6">${esc(p.caption)}</textarea></label>
    <div class="fila"><label>Día<input type="date" name="fecha" value="${fecha}"></label><label>Hora<input type="time" name="hora" value="${hora}"></label></div>
    <div class="fila">
      <button name="accion" value="aprobar">${p.estado === 'borrador' ? 'Aprobar' : p.estado === 'error' ? 'Reintentar' : 'Guardar cambios'}</button>
      ${p.estado === 'aprobado' ? '<button name="accion" value="pausar" class="secundario">Regresar a borrador</button>' : ''}
      <button name="accion" value="descartar" class="secundario">Descartar</button>
    </div>
  </form>`
      : `<p class="caption">${esc(p.caption)}</p>`
  }
</article>`;
}

function tarjetaComentario(c: Comentario) {
  const pendiente = c.estado === 'pendiente' || c.estado === 'error';
  return `<article class="tarjeta ${esc(c.estado)}">
  <header><strong>@${esc(c.autor)}</strong> en ${esc(c.red)} · ${esc(horaLocal(c.creado_en_meta))}</header>
  <blockquote>${esc(c.texto)}</blockquote>
  ${c.motivo ? `<p class="nota">${esc(c.motivo)}</p>` : ''}
  ${c.error ? `<p class="error">${esc(c.error)}</p>` : ''}
  ${
    pendiente
      ? `<form method="post" action="/panel/comentario">
    <input type="hidden" name="id" value="${esc(c.id)}">
    <label>Respuesta<textarea name="respuesta" rows="3">${esc(c.respuesta ?? c.propuesta ?? '')}</textarea></label>
    <div class="fila"><button name="accion" value="enviar">Enviar respuesta</button><button name="accion" value="descartar" class="secundario">No contestar</button></div>
  </form>`
      : c.estado === 'ignorado'
        ? `<form method="post" action="/panel/comentario"><input type="hidden" name="id" value="${esc(c.id)}"><button name="accion" value="reabrir" class="secundario">Sí contestar</button></form>`
        : `<p class="caption">↳ ${esc(c.respuesta)}</p>`
  }
</article>`;
}

export function pagina(posts: Post[], comentarios: Comentario[], base: string, aviso?: string) {
  const porAprobar = posts.filter((p) => p.estado === 'borrador' || p.estado === 'error');
  const proximos = posts.filter((p) => p.estado === 'aprobado' || p.estado === 'procesando');
  const publicados = posts.filter((p) => p.estado === 'publicado').slice(0, 6);
  const pendientes = comentarios.filter((c) => c.estado === 'pendiente' || c.estado === 'error');
  const resto = comentarios.filter((c) => !pendientes.includes(c)).slice(0, 15);
  const seccion = (titulo: string, html: string[], vacio: string) => `<h2>${titulo}${html.length ? ` <small>${html.length}</small>` : ''}</h2>${html.join('') || `<p class="vacio">${vacio}</p>`}`;
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Redes · Chiquizone</title>
<style>
:root{--marino:#1d2b53;--crema:#fff8ec;--sol:#ffb703;--gris:#6b7280;font-family:system-ui,-apple-system,sans-serif;color:var(--marino);background:var(--crema)}
body{margin:0 auto;max-width:640px;padding:16px 14px 60px}
h1{font-size:1.4rem;margin:.2em 0 .6em}h2{font-size:1.05rem;margin:1.6em 0 .6em}h2 small{background:var(--sol);border-radius:99px;padding:0 .5em;font-size:.85rem}
.tarjeta{background:#fff;border-radius:14px;padding:12px;margin-bottom:12px;box-shadow:0 1px 3px #0001}
.tarjeta header{font-size:.9rem;display:flex;flex-wrap:wrap;gap:.3em;align-items:center}
.estado{margin-left:auto;font-size:.8rem;color:var(--gris)}
.medios{display:flex;gap:6px;overflow-x:auto;margin:8px 0}.medios img,.medios video{max-height:320px;max-width:100%;border-radius:8px}
label{display:block;font-size:.85rem;margin:.5em 0;flex:1}textarea,input{width:100%;box-sizing:border-box;font:inherit;font-size:16px;padding:8px;border:1px solid #d1d5db;border-radius:8px;margin-top:4px}
.fila{display:flex;gap:8px;flex-wrap:wrap}
button{font:inherit;font-size:15px;padding:10px 14px;border-radius:10px;border:0;background:var(--marino);color:#fff;flex:1}
button.secundario{background:#e5e7eb;color:var(--marino)}
blockquote{margin:8px 0;padding:8px 10px;background:var(--crema);border-radius:8px}
.nota{font-size:.85rem;color:#92400e}.error{color:#b91c1c;font-size:.85rem}.caption{white-space:pre-wrap;font-size:.9rem}.vacio{color:var(--gris)}
.aviso{background:#dcfce7;padding:10px;border-radius:10px}
.publicado,.enviado,.ignorado,.descartado{opacity:.75}
</style></head><body>
<h1>Redes de Chiquizone</h1>
${aviso ? `<p class="aviso">${esc(aviso)}</p>` : ''}
${seccion('Comentarios por contestar', pendientes.map(tarjetaComentario), 'Nada pendiente.')}
${seccion('Posts por aprobar', porAprobar.map((p) => tarjetaPost(p, base)), 'Nada por aprobar.')}
${seccion('Próximos', proximos.map((p) => tarjetaPost(p, base)), 'Nada programado.')}
${seccion('Ya publicados', publicados.map((p) => tarjetaPost(p, base)), 'Todavía nada.')}
${seccion('Comentarios recientes', resto.map(tarjetaComentario), 'Todavía nada.')}
</body></html>`;
}

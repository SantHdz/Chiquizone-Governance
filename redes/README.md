# Agente de redes de Chiquizone

Worker de Cloudflare aparte del asistente de WhatsApp (`bot/`): no comparte base, KV, webhook ni token con él.

Hace dos cosas:

1. **Publica** en Instagram (@somoschiquizone) y en la página de Facebook los posts aprobados, a su hora. Formatos: post, carrusel (2 a 10), reel e historia (historias solo en Instagram).
2. **Atiende comentarios.** Cada 15 minutos lee los comentarios nuevos de los posts de las últimas dos semanas y le propone a Sant una respuesta escrita por Claude con el mismo conocimiento del asistente. En público nunca da precios ni fechas: invita a WhatsApp. Spam y ofensas quedan como "ignorados".

Sant aprueba todo en `/panel` desde el iPhone. Con `MODO_RESPUESTAS = "auto"` las respuestas limpias salen solas; quejas y respuestas con montos, fechas o enlaces siempre esperan a Sant. Los posts siempre se aprueban.

| Pieza | Archivo |
|---|---|
| Rutas y cron | `src/index.ts` |
| Graph API (Instagram con inicio de sesión de Facebook, página) | `src/meta.ts` |
| Publicar en dos pasos (contenedor, luego publicar) | `src/publicar.ts` |
| Comentarios y respuestas | `src/comentarios.ts`, `src/borrador.ts` |
| Panel de aprobación | `src/panel.ts` |
| Subir las piezas de un día | `scripts/subir.mjs` |

## De dónde salen las piezas

El hilo de piezas deja cada día en `redes/diarias/AAAA-MM-DD/` los archivos (JPEG 1080×1350 o MP4 H.264+AAC) y un `.json` por pieza:

```json
{"fecha":"2026-12-30","hora":"11:00","redes":["instagram","facebook"],"formato":"post","archivos":["am-brincolin.jpg"],"caption":"…","hashtags":["fiestasinfantiles"],"estado":"borrador"}
```

`ADMIN_TOKEN=… npm run subir -- <carpeta del día>` las sube. Las que dicen `"aprobada"` quedan programadas; las demás esperan en el panel. La hora es del centro de México.

## Lo que dice Meta (revisado el 2026-12-29)

- Sin revisión de la app: con acceso estándar, la app publica y contesta en cuentas cuyos administradores tienen un rol en la app. Es el caso de Sant con "Chiquiz by Chiquizone".
- Avisos al instante de comentarios (webhooks) sí piden acceso avanzado, app en modo Live y revisión, y no cubren Reels. Por eso se consulta cada 15 minutos.
- Límite: 50 posts por API cada 24 horas por cuenta de Instagram (`/admin/estado` muestra cuántos van). Imágenes solo JPEG; la URL debe ser pública (por eso `/media`).
- Permisos del token: `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`, `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `pages_manage_engagement` (y `business_management`).

Fuentes: [Content Publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing), [Comment Moderation](https://developers.facebook.com/docs/instagram-platform/comment-moderation), [Webhooks](https://developers.facebook.com/docs/instagram-platform/webhooks).

## Ponerlo en marcha

Una sola vez:

1. **Portafolio.** La página de Facebook y la cuenta de Instagram dentro del portafolio Chiquizone (405588699299309), no en el de Trompitas.
2. **Usuario del sistema.** En Configuración del negocio › Usuarios del sistema, al usuario del sistema de Chiquizone asígnale la página y la cuenta de Instagram con control total, y la app "Chiquiz by Chiquizone". Genera un token sin vencimiento con los permisos de arriba. Es un token distinto del de WhatsApp.
3. **Cloudflare** (cuenta de hola@chiquizone.com): crea la base D1 `chiquizone-redes` (pon su id en `wrangler.toml`) y el bucket R2 `chiquizone-redes-media`.
4. **Workers Builds:** otro Worker conectado al mismo repositorio.

| Campo | Valor |
|---|---|
| Nombre del Worker | `chiquizone-redes` |
| Build command | `cd redes && npm ci` |
| Deploy command | `cd redes && npx wrangler d1 migrations apply chiquizone-redes --remote && npx wrangler deploy` |
| Build watch paths | `redes/*`, `bot/conocimiento/*` |
| Preview builds | Apagado |

5. **Secretos** (Worker › Settings › Variables and Secrets): `META_TOKEN`, `ANTHROPIC_API_KEY` (puede ser la misma del asistente), `ADMIN_TOKEN` y `PANEL_TOKEN` (24+ caracteres cada uno, distintos de los del asistente) y, opcional, `AVISOS_NTFY`: un nombre difícil de adivinar para un tema de la app ntfy en el iPhone, que avisa cuando hay algo por aprobar.

Prueba: `curl -H "authorization: Bearer $ADMIN_TOKEN" https://chiquizone-redes.hola-0dc.workers.dev/admin/estado` devuelve la página, la cuenta de Instagram y el límite usado. Después Sant entra una vez a `/panel?t=<PANEL_TOKEN>` y queda dentro 30 días.

`FB_PAGE_ID` es el id del enlace de la página (`profile.php?id=…`). Si `/admin/estado` dice que no existe, usa el que muestra la página en Configuración › Transparencia.

## Desarrollo

```bash
cd redes && npm ci
npm test
npm run typecheck
```

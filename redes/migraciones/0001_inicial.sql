-- Posts: una pieza con su texto, que sale en una o dos redes a su hora.
CREATE TABLE posts (
  id TEXT PRIMARY KEY,                 -- nombre base de la pieza, p. ej. 2026-12-30-am-brincolin
  formato TEXT NOT NULL,               -- post | carrusel | reel | historia
  redes TEXT NOT NULL,                 -- JSON: ["instagram","facebook"]
  archivos TEXT NOT NULL,              -- JSON: llaves en R2, en orden
  caption TEXT NOT NULL,
  programado_para TEXT NOT NULL,       -- ISO UTC
  estado TEXT NOT NULL DEFAULT 'borrador', -- borrador | aprobado | procesando | publicado | error | descartado
  ig_contenedor TEXT,
  ig_media_id TEXT,
  fb_post_id TEXT,
  error TEXT,
  creado TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  actualizado TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX posts_estado ON posts (estado, programado_para);

-- Comentarios vistos y la respuesta que se propone o se envió.
CREATE TABLE comentarios (
  id TEXT PRIMARY KEY,                 -- id del comentario en Meta
  red TEXT NOT NULL,                   -- instagram | facebook
  media_id TEXT NOT NULL,
  autor TEXT NOT NULL,
  texto TEXT NOT NULL,
  creado_en_meta TEXT NOT NULL,
  propuesta TEXT,
  motivo TEXT,
  estado TEXT NOT NULL DEFAULT 'pendiente', -- pendiente | enviado | descartado | ignorado | error
  respuesta TEXT,
  respuesta_id TEXT,
  error TEXT,
  visto TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX comentarios_estado ON comentarios (estado, visto);

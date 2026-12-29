import { describe, expect, it } from 'vitest';
import { leerPropuesta, riesgos, SISTEMA } from '../src/borrador';
import { nuevos } from '../src/comentarios';
import { igualSeguro, leerPieza } from '../src/index';
import type { ComentarioMeta } from '../src/meta';
import { aLocal, aUTC, esc, pagina } from '../src/panel';

describe('horas', () => {
  it('convierte la hora del centro de México a UTC y de regreso', () => {
    expect(aUTC('2026-12-30', '11:00')).toBe('2026-12-30T17:00:00.000Z');
    expect(aUTC('2026-12-30', '19:30')).toBe('2026-12-31T01:30:00.000Z');
    expect(aLocal('2026-12-31T01:30:00.000Z')).toEqual({ fecha: '2026-12-30', hora: '19:30' });
    expect(() => aUTC('30/12/2026', '11:00')).toThrow();
  });
});

describe('piezas', () => {
  const base = { fecha: '2026-12-30', hora: '11:00', redes: ['instagram', 'facebook'], formato: 'post', archivos: ['am.jpg'], caption: 'Hola' };
  it('arma el texto con hashtags y respeta el estado', () => {
    const p = leerPieza({ ...base, hashtags: ['fiestas', '#SanJuanDelRio'] });
    expect(p.caption).toBe('Hola\n\n#fiestas #SanJuanDelRio');
    expect(p.estado).toBe('borrador');
    expect(leerPieza({ ...base, estado: 'aprobada' }).estado).toBe('aprobado');
  });
  it('rechaza lo que Meta no acepta', () => {
    expect(() => leerPieza({ ...base, formato: 'tiktok' })).toThrow();
    expect(() => leerPieza({ ...base, formato: 'carrusel' })).toThrow();
    expect(() => leerPieza({ ...base, redes: ['x'] })).toThrow();
    expect(() => leerPieza({ ...base, caption: 'a'.repeat(2201) })).toThrow();
  });
});

describe('comentarios', () => {
  const c = (x: Partial<ComentarioMeta>): ComentarioMeta => ({ id: '1', red: 'instagram', media_id: 'm', autor: 'ana', texto: '¿Precio?', creado: '', contestado: false, propio: false, ...x });
  it('solo atiende los ajenos, sin respuesta y no vistos', () => {
    const lista = [c({ id: '1' }), c({ id: '2', propio: true }), c({ id: '3', contestado: true }), c({ id: '4' }), c({ id: '5', texto: '  ' })];
    expect(nuevos(lista, new Set(['4'])).map((x) => x.id)).toEqual(['1']);
  });
  it('lee la propuesta del modelo', () => {
    expect(leerPropuesta('```json\n{"accion":"responder","respuesta":"¡Gracias!","motivo":"halago"}\n```')).toEqual({ accion: 'responder', respuesta: '¡Gracias!', motivo: 'halago' });
    expect(leerPropuesta('{"accion":"ignorar","respuesta":"","motivo":"spam"}').accion).toBe('ignorar');
    expect(() => leerPropuesta('{"accion":"responder","respuesta":""}')).toThrow();
  });
  it('marca montos, fechas y enlaces para revisar', () => {
    expect(riesgos('Cuesta $1,800 el paquete')).toContain('menciona un monto');
    expect(riesgos('Tenemos libre el 3 de enero')).toContain('menciona una fecha');
    expect(riesgos('Escríbenos por WhatsApp al 427 150 3500 😊')).toEqual([]);
  });
  it('el prompt lleva el conocimiento del asistente', () => {
    expect(SISTEMA).toContain('Apartado, pagos y garantía');
  });
});

describe('panel', () => {
  it('escapa lo que escriben desconocidos', () => {
    const html = pagina([], [{ id: '1', red: 'instagram', autor: '<script>', texto: '"><img onerror=x>', creado_en_meta: '2026-12-29T18:00:00Z', propuesta: null, motivo: null, estado: 'pendiente', respuesta: null, error: null }], 'https://x');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img onerror');
    expect(esc(`'`)).toBe('&#39;');
  });
  it('compara tokens sin aceptar vacíos', () => {
    expect(igualSeguro('', '')).toBe(false);
    expect(igualSeguro('abc', 'abc')).toBe(true);
    expect(igualSeguro('abc', 'abd')).toBe(false);
  });
});

/* ════════════════════════════════════════════════════════════════
   BIBLIOTECA CREA TU PELÍCULA — Capa de datos pública e independiente
   ────────────────────────────────────────────────────────────────
   Lee la biblioteca de forma ANÓNIMA, pero YA NO directamente de la tabla:
   el rol anónimo tiene revocado el SELECT sobre `library_classes`. La única
   puerta pública es la RPC `library_public_list` / `library_public_get`, que
   entrega la metadata de todas las clases publicadas para los previews pero
   el `youtube_url` SOLO de las clases 'public' (el video principal). El
   youtube_url de los recursos bloqueados jamás viaja al navegador de un
   visitante sin verificar — ni por API ni por DevTools.

   Captación de leads: register → correo de verificación → verify (emite token
   de acceso) → content (entrega los recursos protegidos con ese token). Es un
   sistema APARTE de las membresías STAR: aquí no hay Stripe ni sesión de
   Supabase; el "acceso" es un token de lead guardado en este navegador.
   ════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var sb = window.CTPSB;

  /* Clave del token de acceso del lead en este dispositivo. Es un secreto de
     baja sensibilidad (solo desbloquea recursos gratuitos), no una sesión. */
  var TOKEN_KEY = 'ctp_lib_access';

  var CATEGORIES = ['Mentalidad', 'Hábitos', 'Físico', 'Relaciones', 'Propósito', 'Disciplina', 'Mejor versión', 'Espiritualidad', 'Dinero'];
  var SHOWCASE_CATEGORIES = ['Mentalidad', 'Físico', 'Relaciones', 'Espiritualidad', 'Dinero'];
  var STAGES = [
    { n: 1, key: 'entiende', title: 'Entiende', lead: 'Comprende cómo estás viviendo actualmente.' },
    { n: 2, key: 'reprograma', title: 'Reprograma', lead: 'Cambia la forma en la que interpretas tu realidad.' },
    { n: 3, key: 'rompe', title: 'Rompe', lead: 'Elimina patrones y comportamientos que te mantienen igual.' },
    { n: 4, key: 'construye', title: 'Construye', lead: 'Crea hábitos, disciplina y acciones nuevas.' },
    { n: 5, key: 'convierte', title: 'Conviértete', lead: 'Empieza a vivir como la persona que quieres ser.' }
  ];

  var YT_RE = /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/;
  function youtubeId(url) { var m = (url || '').match(YT_RE); return m ? m[1] : null; }

  function thumbFor(clase) {
    if (clase && clase.thumb_url) return clase.thumb_url;
    var id = youtubeId(clase && clase.youtube_url);
    return id ? 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg' : '';
  }

  /* ── Token de acceso del lead (este dispositivo) ── */
  function getAccessToken() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
  function setAccessToken(t) { try { if (t) localStorage.setItem(TOKEN_KEY, t); } catch (e) {} }
  function clearAccessToken() { try { localStorage.removeItem(TOKEN_KEY); } catch (e) {} }
  function hasAccess() { return !!getAccessToken(); }

  /* ── Lectura pública (previews): metadata de todas las publicadas; el
     youtube_url solo viene para las clases 'public'. ── */
  async function listPublished() {
    var res = await sb.rpc('library_public_list');
    if (res.error) throw res.error;
    return Array.isArray(res.data) ? res.data : [];
  }
  async function getBySlug(slug) {
    var res = await sb.rpc('library_public_get', { p_slug: slug });
    if (res.error) throw res.error;
    return res.data || null;
  }
  async function neighbors(slug) {
    var list = await listPublished();
    list.sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); });
    var i = list.findIndex(function (c) { return c.slug === slug; });
    return {
      prev: i > 0 ? list[i - 1] : null,
      next: i >= 0 && i < list.length - 1 ? list[i + 1] : null
    };
  }

  /* ── Captación de leads ── */
  /* payload: { name, email, consent, country, countryIso, countryCode, phone }
     Acceso inmediato: la función devuelve el token de acceso, que se guarda
     aquí mismo — el usuario NO tiene que abrir su correo para entrar. */
  async function register(payload) {
    var res = await sb.functions.invoke('library-register', { body: payload });
    var data = await unwrap(res);
    if (data && data.access_token) setAccessToken(data.access_token);
    return data;
  }
  /* Token de reproducción de Bunny para un video de la biblioteca (intro
     público sin sesión; recursos 'lead' con el token de acceso del lead). */
  async function bunnyToken(videoId, accessToken) {
    var res = await sb.functions.invoke('library-bunny-token', { body: { videoId: videoId, access_token: accessToken || getAccessToken() } });
    if (res.error) throw await errorFromAsync(res.error);
    return res.data;
  }
  async function verify(token) {
    var res = await sb.functions.invoke('library-verify', { body: { token: token } });
    var data = unwrap(res);
    if (data && data.access_token) setAccessToken(data.access_token);
    return data;
  }
  async function unsubscribe(token) {
    var res = await sb.functions.invoke('library-unsubscribe', { body: { token: token } });
    return unwrap(res);
  }
  /* Recursos protegidos: solo con un token de acceso válido. Si el servidor
     rechaza el token (revocado, baja), se limpia para volver a pedir registro. */
  async function unlockedContent() {
    var token = getAccessToken();
    if (!token) return null;
    var res = await sb.functions.invoke('library-content', { body: { access_token: token } });
    if (res.error) {
      var status = res.error.context && res.error.context.status;
      if (status === 401) clearAccessToken();
      throw errorFrom(res.error);
    }
    return res.data;
  }

  /* Traduce la respuesta de una Edge Function: propaga el mensaje real de
     error (no el genérico "Edge Function returned a non-2xx status code"). */
  async function unwrap(res) {
    if (res.error) throw await errorFromAsync(res.error);
    if (res.data && res.data.error) throw new Error(res.data.error);
    return res.data;
  }
  function errorFrom(e) { return new Error((e && e.message) || 'Error de red'); }
  async function errorFromAsync(e) {
    if (e && e.context && typeof e.context.json === 'function') {
      try { var j = await e.context.json(); if (j && j.error) return new Error(j.error); } catch (_) {}
    }
    return errorFrom(e);
  }

  function groupByStage(list) {
    return STAGES
      .map(function (s) { return { stage: s, classes: list.filter(function (c) { return c.stage === s.n; }) }; })
      .filter(function (g) { return g.classes.length > 0; });
  }
  function groupShowcase(list) {
    var main = list.find(function (c) { return c.is_main; }) || null;
    var groups = SHOWCASE_CATEGORIES
      .map(function (cat) {
        return {
          category: cat,
          classes: list
            .filter(function (c) { return c.showcase_category === cat; })
            .sort(function (a, b) { return (a.showcase_order || 0) - (b.showcase_order || 0); })
        };
      })
      .filter(function (g) { return g.classes.length > 0; });
    return { main: main, groups: groups };
  }

  window.CTPLib = {
    CATEGORIES: CATEGORIES,
    STAGES: STAGES,
    SHOWCASE_CATEGORIES: SHOWCASE_CATEGORIES,
    youtubeId: youtubeId,
    thumbFor: thumbFor,
    listPublished: listPublished,
    getBySlug: getBySlug,
    neighbors: neighbors,
    groupByStage: groupByStage,
    groupShowcase: groupShowcase,
    // Leads / acceso
    register: register,
    verify: verify,
    unsubscribe: unsubscribe,
    unlockedContent: unlockedContent,
    bunnyToken: bunnyToken,
    getAccessToken: getAccessToken,
    clearAccessToken: clearAccessToken,
    hasAccess: hasAccess
  };
})();

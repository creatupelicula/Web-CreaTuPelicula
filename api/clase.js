/* ════════════════════════════════════════════════════════════════
   BIBLIOTECA CREA TU PELÍCULA — Función serverless (Vercel Node)
   ────────────────────────────────────────────────────────────────
   Renderiza /biblioteca/<slug> en el servidor con metadata, Open Graph,
   Twitter Card y JSON-LD (VideoObject) INYECTADOS server-side, para SEO
   máximo en Google y previsualizaciones perfectas al compartir en redes.
   La parte interactiva (facade de YouTube, navegación) la hidrata
   js/clase.js en el cliente. Usa la clave pública (publishable) — no hay
   secretos: la seguridad real vive en la RLS de Supabase.
   ════════════════════════════════════════════════════════════════ */

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://qqguiepfffeavyplrwuy.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_wbnNdrn6z0zjbVXsAfgYcw_OE3wETXN';
const SITE = 'https://creatupelicula.online';

const YT_RE = /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/;
const youtubeId = (url) => { const m = (url || '').match(YT_RE); return m ? m[1] : null; };

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* El rol anónimo YA NO lee la tabla directamente (SELECT revocado): se usa la
   RPC pública library_public_get, que devuelve la metadata pero el youtube_url
   SOLO si la clase es 'public' (el video principal). Para una clase 'lead',
   youtube_url llega null y el video se entrega en cliente vía token de lead. */
async function fetchClass(slug) {
  const url = `${SUPABASE_URL}/rest/v1/rpc/library_public_get`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_slug: slug }),
  });
  if (!res.ok) return null;
  const row = await res.json();
  return row && row.id ? row : null;
}

const FAVICON = `
  <link rel="icon" href="/favicon.ico" sizes="any">
  <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">
  <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
  <link rel="icon" type="image/png" sizes="192x192" href="/android-chrome-192x192.png">
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
  <link rel="manifest" href="/site.webmanifest">`;

const FONTS = `
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600;9..144,700&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">`;

const TOPBAR = `
  <header class="bib-topbar solid" id="bibTopbar">
    <a href="/index.html" aria-label="Crea Tu Película"><img src="/Logo-CreaTupelicula.webp" alt="Crea Tu Película"></a>
    <a class="home-link" href="/biblioteca">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
      Biblioteca
    </a>
  </header>`;

const FOOTER = `
  <footer class="bib-footer">
    <div class="container"><div class="inner">
      <img src="/Logo-CreaTupelicula.webp" alt="Crea Tu Película">
      <span class="fcopy">© 2026 Crea Tu Película</span>
      <nav class="fsocial" aria-label="Redes"><a href="/index.html" aria-label="Inicio">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9.5 12 3l9 6.5V21a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></svg>
      </a></nav>
    </div></div>
  </footer>`;

function notFoundPage() {
  return `<!DOCTYPE html><html lang="es"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Clase no encontrada — Crea Tu Película</title>
<meta name="robots" content="noindex"><meta name="theme-color" content="#020203">
${FAVICON}${FONTS}<link rel="stylesheet" href="/css/biblioteca.css">
</head><body>
<canvas id="bibFx" aria-hidden="true"></canvas><div class="bib-vignette" aria-hidden="true"></div>
${TOPBAR}
<div class="clase-wrap">
  <div class="empty-state" style="padding-top:60px">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg>
    <h3>Esta clase no está disponible</h3>
    <p>Es posible que se haya movido o aún no esté publicada.</p>
    <p style="margin-top:22px"><a class="btn btn-primary" href="/biblioteca">Ver la biblioteca</a></p>
  </div>
</div>
${FOOTER}
</body></html>`;
}

function classPage(c) {
  // Clase bloqueada: el video no se entrega en el SSR (ni id, ni JSON-LD, ni
  // og:video). Solo metadata + preview; js/clase.js lo desbloquea con token.
  const locked = c.access === 'lead';
  const vid = locked ? null : youtubeId(c.youtube_url);
  const ytThumbId = youtubeId(c.youtube_url); // solo para miniatura (id no reproduce nada)
  const thumb = c.thumb_url || (ytThumbId ? `https://i.ytimg.com/vi/${ytThumbId}/maxresdefault.jpg` : `${SITE}/2026-Mia.png`);
  const canonical = `${SITE}/biblioteca/${c.slug}`;
  const plainDesc = (c.description || 'Una clase gratuita de la Biblioteca CreaTuPelicula.').replace(/\s+/g, ' ').trim();
  const metaDesc = plainDesc.length > 200 ? plainDesc.slice(0, 197) + '…' : plainDesc;
  const title = `${c.title} — Biblioteca CreaTuPelicula`;

  // JSON-LD VideoObject solo para clases públicas: una clase bloqueada no
  // expone su video (ni contentUrl ni embedUrl) al no estar verificado.
  const jsonLd = locked ? {
    '@context': 'https://schema.org', '@type': 'CreativeWork', name: c.title,
    description: metaDesc, thumbnailUrl: [thumb],
    publisher: { '@type': 'Organization', name: 'Crea Tu Película', logo: { '@type': 'ImageObject', url: `${SITE}/android-chrome-512x512.png` } }
  } : {
    '@context': 'https://schema.org', '@type': 'VideoObject', name: c.title,
    description: metaDesc, thumbnailUrl: [thumb], uploadDate: c.created_at,
    contentUrl: c.youtube_url, embedUrl: `https://www.youtube-nocookie.com/embed/${vid}`,
    publisher: { '@type': 'Organization', name: 'Crea Tu Película', logo: { '@type': 'ImageObject', url: `${SITE}/android-chrome-512x512.png` } }
  };

  // Datos que hidrata el cliente. Para una clase bloqueada, youtube_url es
  // null: el video solo se obtiene con token de lead vía library-content.
  const bootData = {
    slug: c.slug, title: c.title, category: c.category, description: c.description,
    duration: c.duration, youtube_url: locked ? null : c.youtube_url, thumb: thumb,
    access: c.access, takeaways: Array.isArray(c.takeaways) ? c.takeaways : []
  };

  return `<!DOCTYPE html><html lang="es"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<meta name="description" content="${esc(metaDesc)}">
<meta name="theme-color" content="#020203">
<link rel="canonical" href="${esc(canonical)}">
${FAVICON}
<meta property="og:type" content="video.other">
<meta property="og:locale" content="es_MX">
<meta property="og:site_name" content="Crea Tu Película">
<meta property="og:title" content="${esc(c.title)}">
<meta property="og:description" content="${esc(metaDesc)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${esc(thumb)}">
${vid ? `<meta property="og:video" content="https://www.youtube-nocookie.com/embed/${esc(vid)}">` : ''}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(c.title)}">
<meta name="twitter:description" content="${esc(metaDesc)}">
<meta name="twitter:image" content="${esc(thumb)}">
<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
${FONTS}
<link rel="stylesheet" href="/css/biblioteca.css">
</head><body>
<canvas id="bibFx" aria-hidden="true"></canvas><div class="bib-vignette" aria-hidden="true"></div>
${TOPBAR}
<main class="clase-wrap">
  <a class="clase-back" href="/biblioteca">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
    Volver a la biblioteca
  </a>
  ${c.category ? `<span class="kicker"><span class="dot"></span><span class="clase-cat">${esc(c.category)}</span></span>` : ''}
  <h1 class="clase-title">${esc(c.title)}</h1>

  <div class="clase-player${locked ? ' locked' : ''}" id="clasePlayer" data-vid="${esc(vid || '')}" data-access="${esc(c.access || 'public')}" data-slug="${esc(c.slug)}">
    <div class="clase-facade" id="claseFacade" role="button" tabindex="0" aria-label="${locked ? 'Regístrate para ver esta clase' : 'Reproducir la clase'}">
      <img src="${esc(thumb)}" alt="${esc(c.title)}" decoding="async">
      ${locked
        ? `<span class="clase-lock"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10.5" width="16" height="10.5" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/></svg><b>Recurso bloqueado</b><small>Regístrate gratis para verlo</small></span>`
        : `<span class="orb"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></span>`}
    </div>
  </div>

  <div class="clase-meta">
    ${c.duration ? `<span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v4l3 2"/></svg>${esc(c.duration)}</span>` : ''}
    <span><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>Clase en video</span>
  </div>

  ${c.description ? `<section class="clase-section"><h2>Qué vas a aprender</h2><p class="clase-desc">${esc(c.description)}</p></section>` : ''}
  <div id="claseTakeaways"></div>
  <nav class="clase-nav" id="claseNav"></nav>
  <div class="clase-soft-cta">
    <p>Ya entendiste el problema. Ahora empieza a construir la solución.</p>
    <a href="/membresia.html">Conoce CreaTuPelicula
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
    </a>
  </div>
</main>
${FOOTER}
<script>window.__CLASE__ = ${JSON.stringify(bootData)};</script>
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
<script src="/js/supabase.js"></script>
<script src="/js/library-data.js"></script>
<script src="/js/clase.js"></script>
</body></html>`;
}

module.exports = async (req, res) => {
  try {
    const slug = (req.query && req.query.slug) ? String(req.query.slug) : '';
    if (!slug) { res.statusCode = 404; res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end(notFoundPage()); }
    const c = await fetchClass(slug);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (!c) { res.statusCode = 404; return res.end(notFoundPage()); }
    // Cache CDN corta con revalidación en segundo plano (contenido gestionado por admin).
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=86400');
    res.statusCode = 200;
    return res.end(classPage(c));
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.end(notFoundPage());
  }
};

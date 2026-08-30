/* ════════════════════════════════════════════════════════════════
   BIBLIOTECA — Render de la biblioteca completa + reproductor inline.
   Compartido por biblioteca.js (se muestra en la MISMA página tras el
   registro / al volver un lead) y biblioteca-recursos.js. Reproduce inline
   (lightbox) tanto videos de Bunny (intro, token vía library-bunny-token)
   como de YouTube (resto de recursos). Sin navegar a una página por video.
   ════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var Lib = window.CTPLib;
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var ICON_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
  var ICON_CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v4l3 2"/></svg>';
  var ICON_OUT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/></svg>';
  var ICON_WA = '<svg viewBox="0 0 32 32" fill="currentColor"><path d="M16.02 2.67C8.65 2.67 2.67 8.65 2.67 16c0 2.5.68 4.83 1.87 6.83L2.67 29.33l6.67-1.75a13.3 13.3 0 0 0 6.68 1.8c7.36 0 13.34-5.97 13.34-13.33S23.38 2.67 16.02 2.67zm0 24.13c-2.13 0-4.1-.58-5.8-1.6l-.42-.24-3.96 1.04 1.06-3.86-.27-.4a11.03 11.03 0 0 1-1.7-5.87c0-6.13 4.99-11.13 11.11-11.13 6.13 0 11.11 5 11.11 11.13 0 6.13-4.98 11.93-11.13 11.93zm6.1-8.33c-.33-.17-1.97-.97-2.27-1.08-.31-.11-.53-.17-.75.17-.22.33-.86 1.08-1.05 1.3-.19.22-.39.25-.72.08-.33-.17-1.4-.52-2.66-1.65-.98-.88-1.65-1.96-1.84-2.29-.19-.33-.02-.5.15-.67.15-.15.33-.39.5-.58.17-.2.22-.33.33-.55.11-.22.06-.42-.03-.58-.08-.17-.75-1.82-1.03-2.49-.27-.65-.55-.56-.75-.57-.19-.01-.42-.01-.64-.01-.22 0-.58.08-.89.42-.3.33-1.17 1.14-1.17 2.79 0 1.64 1.2 3.23 1.37 3.46.17.22 2.36 3.6 5.72 5.05.8.35 1.42.55 1.9.71.8.25 1.53.22 2.1.13.64-.1 1.97-.8 2.25-1.58.28-.77.28-1.44.19-1.58-.08-.14-.3-.22-.63-.39z"/></svg>';
  var ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  /* Reproducción en un PREVIEW CENTRADO (overlay tipo lightbox): la tarjeta
     nunca cambia — el reproductor flota sobre la página con el fondo oscurecido.
     Cierra con click fuera, botón X o ESC; bloquea el scroll del fondo y lo
     restaura al cerrar; quitar el iframe detiene la reproducción. Resuelve la
     fuente al vuelo: Bunny → token firmado (10 min) vía library-bunny-token;
     YouTube → embed nocookie. */
  function openPlayer(cls, accessToken) {
    if (document.querySelector('.lib-player-modal')) return; // uno a la vez
    var scrollY = window.scrollY || window.pageYOffset || 0;

    var overlay = document.createElement('div');
    overlay.className = 'lib-player-modal';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', cls.title ? ('Reproductor: ' + cls.title) : 'Reproductor de video');
    overlay.innerHTML =
      '<div class="lib-player-box">' +
        '<button type="button" class="lib-player-close" aria-label="Cerrar video">' + ICON_X + '</button>' +
        '<div class="lib-player-frame"><div class="__lpmsg">Cargando video…</div></div>' +
      '</div>';
    document.body.appendChild(overlay);

    // Bloqueo de scroll del fondo (compatible con iOS Safari).
    document.body.style.top = (-scrollY) + 'px';
    document.body.classList.add('lib-scroll-lock');

    var box = overlay.querySelector('.lib-player-box');
    var frame = overlay.querySelector('.lib-player-frame');
    var closed = false;
    function close() {
      if (closed) return; closed = true;
      document.removeEventListener('keydown', onKey);
      overlay.remove(); // al quitar el iframe se detiene el video
      document.body.classList.remove('lib-scroll-lock');
      document.body.style.top = '';
      window.scrollTo(0, scrollY);
    }
    function onKey(e) { if (e.key === 'Escape' || e.key === 'Esc') close(); }
    document.addEventListener('keydown', onKey);
    // Click en la zona oscura (fuera de la caja) cierra; dentro no.
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
    box.addEventListener('click', function (e) { e.stopPropagation(); });
    overlay.querySelector('.lib-player-close').addEventListener('click', close);

    function fail(msg) { frame.innerHTML = '<div class="__lpmsg">' + esc(msg || 'No se pudo cargar el video.') + '</div>'; }
    function embed(src, title) {
      frame.innerHTML = '<iframe src="' + esc(src) + '" title="' + esc(title || 'Video') + '" allow="accelerometer;autoplay;clipboard-write;encrypted-media;gyroscope;picture-in-picture;fullscreen" allowfullscreen></iframe>';
    }
    (async function () {
      try {
        if (cls.bunny_video_id) {
          var r = await Lib.bunnyToken(cls.bunny_video_id, accessToken);
          if (r && r.url) embed(r.url, cls.title);
          else fail(r && r.error);
        } else if (cls.youtube_url) {
          var id = Lib.youtubeId(cls.youtube_url);
          if (id) embed('https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0&modestbranding=1', cls.title);
          else { window.open(cls.youtube_url, '_blank', 'noopener'); close(); }
        } else fail('Este video no está disponible.');
      } catch (e) { fail(e && e.message); }
    })();

    requestAnimationFrame(function () { var b = overlay.querySelector('.lib-player-close'); if (b) b.focus(); });
  }

  function cardHTML(c, number) {
    var thumb = Lib.thumbFor(c);
    return '<button type="button" class="class-card" data-bunny="' + esc(c.bunny_video_id || '') + '" data-yt="' + esc(c.youtube_url || '') + '" data-title="' + esc(c.title) + '" data-cat="' + esc(c.category) + '">' +
      '<div class="thumb">' +
        '<span class="num">' + String(number).padStart(2, '0') + '</span>' +
        (thumb ? '<img data-src="' + esc(thumb) + '" alt="' + esc(c.title) + '" loading="lazy" decoding="async">' : '') +
        '<span class="play-mini"><span>' + ICON_PLAY + '</span></span>' +
        '<span class="vbadge">' + ICON_PLAY + ' Ver</span>' +
      '</div>' +
      '<div class="body">' +
        (c.category ? '<span class="cat">' + esc(c.category) + '</span>' : '') +
        '<h3>' + esc(c.title) + '</h3>' +
        (c.description ? '<p>' + esc(c.description) + '</p>' : '') +
        (c.duration ? '<span class="dur">' + ICON_CLOCK + esc(c.duration) + '</span>' : '') +
      '</div></button>';
  }

  function hydrateThumbs(root) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        var img = e.target; img.src = img.dataset.src;
        img.addEventListener('load', function () { img.classList.add('loaded'); });
        img.addEventListener('error', function () { img.classList.add('loaded'); });
        io.unobserve(img);
      });
    }, { rootMargin: '200px' });
    root.querySelectorAll('img[data-src]').forEach(function (img) { io.observe(img); });
  }
  function revealCards(root) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e, i) { if (e.isIntersecting) { e.target.style.transitionDelay = (Math.min(i, 4) * 0.06) + 's'; e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { threshold: 0.08 });
    root.querySelectorAll('.class-card').forEach(function (el) { io.observe(el); });
  }

  /* Renderiza la biblioteca completa dentro de `root`. Todo en una sola
     página: intro + categorías. accessToken se pasa a la reproducción (los
     recursos 'lead' de Bunny lo necesitarían; los de YouTube no). */
  function renderFull(root, name, classes, accessToken) {
    var main = classes.find(function (c) { return c.is_main; }) || null;
    var sc = Lib.groupShowcase(classes);

    // El video principal (is_main, el intro que ya vive en el hero) NO se
    // muestra como tarjeta dentro de la biblioteca — solo se oculta de la vista,
    // el registro permanece intacto en la base de datos.
    var shown = {}; if (main) shown[main.id] = true;
    var mainHtml = '';
    var groupsHtml = sc.groups.map(function (g) {
      var items = g.classes.filter(function (c) { return !c.is_main; });
      if (!items.length) return '';
      items.forEach(function (c) { shown[c.id] = true; });
      var cards = items.map(function (c, i) { return cardHTML(c, i + 1); }).join('');
      return '<div class="showcase-cat"><h3 class="showcase-cat-title">' + esc(g.category) + '</h3><div class="class-grid">' + cards + '</div></div>';
    }).join('');
    var rest = classes.filter(function (c) { return !shown[c.id]; });
    var restHtml = rest.length
      ? '<div class="showcase-cat"><h3 class="showcase-cat-title">Más recursos</h3><div class="class-grid">' +
          rest.map(function (c, i) { return cardHTML(c, i + 1); }).join('') + '</div></div>'
      : '';

    root.innerHTML =
      '<section class="section" style="padding-top:calc(var(--nav-h) + 40px)"><div class="container">' +
        '<div class="lib-full-head"><div><span class="kicker"><span class="dot"></span>Tu biblioteca</span>' +
          '<h2 class="section-title" style="margin-top:14px">' + (name ? 'Hola, ' + esc(name.split(' ')[0]) + '.' : 'Bienvenido.') + '</h2>' +
          '<p class="section-lead" style="margin-top:12px">Todos los recursos gratuitos, en una sola página. Elige por dónde empezar.</p></div></div>' +
        mainHtml + groupsHtml + restHtml +
        '<div class="lib-brand-cta">' +
          '<a class="btn btn-primary btn-lg" href="/">Conoce CreaTuPelicula<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a></div>' +
      '</div></section>' +
      '<a class="wa-float" href="https://wa.me/526146077572?text=' + encodeURIComponent('Quiero información de la formación CreaTuPelicula') + '" target="_blank" rel="noopener" aria-label="Escríbenos por WhatsApp">' + ICON_WA + '</a>';

    hydrateThumbs(root); revealCards(root);
    root.querySelectorAll('.class-card').forEach(function (el) {
      el.addEventListener('click', function () {
        openPlayer({ bunny_video_id: el.dataset.bunny, youtube_url: el.dataset.yt, title: el.dataset.title }, accessToken);
      });
    });
  }

  window.CTPLibRender = { openPlayer: openPlayer, renderFull: renderFull, cardHTML: cardHTML };
})();

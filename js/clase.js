/* ════════════════════════════════════════════════════════════════
   BIBLIOTECA CREA TU PELÍCULA — Página de clase (hidratación cliente)
   El shell + SEO lo entrega api/clase.js server-side. Aquí:
   · Facade de YouTube: el iframe se inyecta SOLO al hacer click (rendimiento).
   · Aprendizajes principales.
   · Navegación anterior/siguiente entre clases publicadas.
   ════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var Lib = window.CTPLib;
  var data = window.__CLASE__ || {};
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  /* Fondo de partículas (idéntico al de la biblioteca, versión mínima). */
  function initParticles() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var canvas = document.getElementById('bibFx');
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    var dots = [], w, h, dpr = Math.min(window.devicePixelRatio || 1, 2);
    function resize() {
      w = canvas.width = innerWidth * dpr; h = canvas.height = innerHeight * dpr;
      canvas.style.width = innerWidth + 'px'; canvas.style.height = innerHeight + 'px';
      var count = Math.min(70, Math.round(innerWidth * innerHeight / 26000));
      dots = [];
      for (var i = 0; i < count; i++) dots.push({ x: Math.random() * w, y: Math.random() * h, r: (Math.random() * 1.2 + 0.3) * dpr, vy: (Math.random() * 0.18 + 0.04) * dpr, a: Math.random() * 0.45 + 0.1, red: Math.random() < 0.16 });
    }
    function frame() {
      ctx.clearRect(0, 0, w, h);
      for (var i = 0; i < dots.length; i++) {
        var d = dots[i]; d.y -= d.vy; if (d.y < -4) { d.y = h + 4; d.x = Math.random() * w; }
        ctx.beginPath(); ctx.fillStyle = d.red ? 'rgba(229,9,20,' + d.a + ')' : 'rgba(245,245,247,' + (d.a * 0.7) + ')';
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2); ctx.fill();
      }
      requestAnimationFrame(frame);
    }
    resize(); frame();
    var t; window.addEventListener('resize', function () { clearTimeout(t); t = setTimeout(resize, 200); });
  }

  /* Facade de YouTube: el iframe se inyecta SOLO al click (rendimiento).
     Clase pública → reproducible sin más. Clase bloqueada ('lead') → el video
     no viene en el SSR; solo se obtiene con un token de lead verificado vía
     library-content. Sin token válido, el click lleva al registro (nunca se
     abre ni se filtra el video). */
  async function initPlayer() {
    var wrap = document.getElementById('clasePlayer');
    var facade = document.getElementById('claseFacade');
    if (!wrap || !facade) return;
    var access = wrap.dataset.access || 'public';
    var slug = wrap.dataset.slug || data.slug;
    var vid = wrap.dataset.vid || (access === 'public' ? Lib.youtubeId(data.youtube_url) : '');

    function gotoRegister() { location.href = '/biblioteca.html'; }
    function unlockFacade() {
      wrap.classList.remove('locked');
      var lock = facade.querySelector('.clase-lock');
      if (lock) lock.outerHTML = '<span class="orb"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></span>';
    }
    function play() {
      if (!vid) { gotoRegister(); return; }
      var iframe = document.createElement('iframe');
      iframe.src = 'https://www.youtube-nocookie.com/embed/' + vid + '?autoplay=1&rel=0&modestbranding=1';
      iframe.title = data.title || 'Clase';
      iframe.allow = 'accelerometer;autoplay;clipboard-write;encrypted-media;gyroscope;picture-in-picture';
      iframe.allowFullscreen = true;
      wrap.innerHTML = '';
      wrap.appendChild(iframe);
    }

    // Clase bloqueada sin video en el SSR: intenta desbloquearla con el token.
    if (access === 'lead' && !vid && Lib.hasAccess()) {
      try {
        var content = await Lib.unlockedContent();
        var mine = content && content.classes ? content.classes.find(function (c) { return c.slug === slug; }) : null;
        if (mine && mine.youtube_url) { vid = Lib.youtubeId(mine.youtube_url); unlockFacade(); }
      } catch (e) { /* token inválido: queda bloqueada */ }
    }

    var handler = (access === 'lead' && !vid) ? gotoRegister : play;
    facade.addEventListener('click', handler);
    facade.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handler(); } });
  }

  /* Aprendizajes principales. */
  function renderTakeaways() {
    var el = document.getElementById('claseTakeaways');
    var list = data.takeaways || [];
    if (!el || !list.length) return;
    var check = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
    el.innerHTML = '<section class="clase-section"><h2>En esta clase</h2><div class="takeaways">' +
      list.map(function (t) { return '<div class="takeaway"><span class="tk-ico">' + check + '</span><p>' + esc(t) + '</p></div>'; }).join('') +
      '</div></section>';
  }

  /* Navegación anterior / siguiente entre clases publicadas. */
  async function renderNav() {
    var el = document.getElementById('claseNav');
    if (!el) return;
    var nb;
    try { nb = await Lib.neighbors(data.slug); } catch (e) { return; }
    function card(cls, dir, label) {
      if (!cls) return '<span class="disabled" style="flex:1;max-width:340px' + (dir === 'next' ? ';margin-left:auto' : '') + '"></span>';
      return '<a class="' + (dir === 'next' ? 'next' : '') + '" href="/biblioteca/' + esc(cls.slug) + '">' +
        '<div class="dir">' + label + '</div><div class="ttl">' + esc(cls.title) + '</div></a>';
    }
    el.innerHTML = card(nb.prev, 'prev', 'Clase anterior') + card(nb.next, 'next', 'Siguiente clase');
  }

  function boot() { initParticles(); initPlayer(); renderTakeaways(); renderNav(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

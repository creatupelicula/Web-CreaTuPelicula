/* ════════════════════════════════════════════════════════════════
   BIBLIOTECA COMPLETA (URL canónica /biblioteca-recursos.html).
   Solo para leads registrados: pide el contenido a library-content con el
   token de acceso guardado en este dispositivo. Sin token válido → invita a
   registrarse en la página pública. El render (categorías + reproducción
   inline Bunny/YouTube + logout) lo hace el módulo compartido CTPLibRender.
   El flujo principal ocurre en /biblioteca.html (misma página); esta URL
   existe para accesos directos / marcadores de un lead que ya tiene sesión.
   ════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var Lib = window.CTPLib;

  function initParticles() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var canvas = document.getElementById('bibFx');
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    var dots = [], w, h, dpr = Math.min(window.devicePixelRatio || 1, 2);
    function resize() {
      w = canvas.width = innerWidth * dpr; h = canvas.height = innerHeight * dpr;
      canvas.style.width = innerWidth + 'px'; canvas.style.height = innerHeight + 'px';
      var count = Math.min(90, Math.round(innerWidth * innerHeight / 22000));
      dots = [];
      for (var i = 0; i < count; i++) dots.push({ x: Math.random() * w, y: Math.random() * h, r: (Math.random() * 1.3 + 0.3) * dpr, vy: (Math.random() * 0.2 + 0.05) * dpr, a: Math.random() * 0.5 + 0.1, red: Math.random() < 0.18 });
    }
    function frame() {
      ctx.clearRect(0, 0, w, h);
      for (var i = 0; i < dots.length; i++) { var d = dots[i]; d.y -= d.vy; if (d.y < -4) { d.y = h + 4; d.x = Math.random() * w; } ctx.beginPath(); ctx.fillStyle = d.red ? 'rgba(229,9,20,' + d.a + ')' : 'rgba(245,245,247,' + (d.a * 0.7) + ')'; ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2); ctx.fill(); }
      requestAnimationFrame(frame);
    }
    resize(); frame();
    var t; window.addEventListener('resize', function () { clearTimeout(t); t = setTimeout(resize, 200); });
  }

  function renderLocked() {
    var root = document.getElementById('bibFullRoot');
    root.innerHTML =
      '<div class="lib-centered"><div class="lib-note-card">' +
        '<div class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10.5" width="16" height="10.5" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/></svg></div>' +
        '<h1>Regístrate para acceder</h1>' +
        '<p>Esta biblioteca es gratuita, pero necesitas registrar tus datos para desbloquearla.</p>' +
        '<a class="btn btn-primary btn-lg" href="/biblioteca.html">Ir al registro</a>' +
      '</div></div>';
  }

  async function boot() {
    initParticles();
    if (!Lib.hasAccess()) { renderLocked(); return; }
    try {
      var data = await Lib.unlockedContent();
      if (!data || !data.classes) { renderLocked(); return; }
      window.CTPLibRender.renderFull(document.getElementById('bibFullRoot'), data.name, data.classes, Lib.getAccessToken());
    } catch (e) {
      console.error(e);
      renderLocked(); // 401 ya limpió el token en la capa de datos
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

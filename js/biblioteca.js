/* ════════════════════════════════════════════════════════════════
   BIBLIOTECA CREA TU PELÍCULA — Página pública (captación de leads)
   El VIDEO es el protagonista: hero de una sola columna con el video
   principal, título grande, descripción y un único botón "Ingresa a
   las lecciones". Sin previews ni tarjetas bloqueadas. Al registrar
   (nombre, país+código+celular en un solo campo, correo): ACCESO
   INMEDIATO a la biblioteca completa, en la misma página. Un lead con
   sesión válida en este dispositivo entra directo, sin repetir el
   formulario.
   ════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var Lib = window.CTPLib;
  var COUNTRIES = window.CTP_COUNTRIES || [];
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  /* Bandera emoji a partir del ISO-2 (indicadores regionales Unicode). */
  function isoToFlag(iso) {
    if (!iso || iso.length !== 2) return '🏳️';
    return String.fromCodePoint.apply(null, iso.toUpperCase().split('').map(function (c) { return 127397 + c.charCodeAt(0); }));
  }

  var ICON_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
  var ICON_UNLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10.5" width="16" height="10.5" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 7.5-1.9"/></svg>';
  var ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  var ICON_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
  var CTA_LABEL = 'Ingresa a las lecciones';

  var FULL_PAGE = '/biblioteca-recursos.html';

  /* ── Fondo cinematográfico ── */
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
  function initTopbar() {
    var bar = document.getElementById('bibTopbar');
    if (!bar) return;
    var onScroll = function () { bar.classList.toggle('solid', scrollY > 40); };
    onScroll(); window.addEventListener('scroll', onScroll, { passive: true });
  }
  function initReveal() {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });
    document.querySelectorAll('.reveal').forEach(function (el) { io.observe(el); });
  }

  /* ── Video principal: reproducción normal, con los controles nativos del
     proveedor (YouTube/Bunny) tal cual — sin overlays, sin ocultar chrome,
     sin barra de progreso propia. No se reproduce al cargar la página: solo
     al hacer click o cuando el recuadro entra en pantalla con scroll. */
  var mainClass = null;
  function initHeroVideo(all) {
    mainClass = all.find(function (c) { return c.is_main; }) || null;
    var box = document.getElementById('heroScene');
    if (!mainClass || !box) return;
    var thumb = Lib.thumbFor(mainClass);
    box.innerHTML =
      '<button type="button" class="screen" id="heroScreen" aria-label="Reproducir: ' + esc(mainClass.title || 'video') + '">' +
        (thumb ? '<img src="' + esc(thumb) + '" alt="' + esc(mainClass.title || '') + '" fetchpriority="high" decoding="async">' : '') +
        '<span class="play-orb">' + ICON_PLAY + '</span>' +
      '</button>';

    var started = false;
    async function start(muted) {
      if (started) return;
      started = true;
      var src = null;
      try {
        if (mainClass.bunny_video_id) {
          var r = await Lib.bunnyToken(mainClass.bunny_video_id, null);
          if (r && r.url) src = r.url + (r.url.indexOf('?') > -1 ? '&' : '?') + 'muted=' + (muted ? 'true' : 'false') + '&loop=false';
        } else if (mainClass.youtube_url) {
          var id = Lib.youtubeId(mainClass.youtube_url);
          if (id) src = 'https://www.youtube-nocookie.com/embed/' + id + '?rel=0&modestbranding=1&playsinline=1&autoplay=1&mute=' + (muted ? 1 : 0);
        }
      } catch (e) { /* silencioso: se puede reintentar con click manual */ }
      if (!src) { started = false; return; }
      box.innerHTML = '<iframe id="heroIframe" src="' + esc(src) + '" title="' + esc(mainClass.title || 'Video') + '" allow="accelerometer;autoplay;clipboard-write;encrypted-media;gyroscope;picture-in-picture" allowfullscreen></iframe>';
    }

    var screenBtn = document.getElementById('heroScreen');
    if (screenBtn) screenBtn.addEventListener('click', function () { start(false); });

    /* Reproducción por scroll: nunca en la carga inicial (se exige al menos
       un scroll del usuario), pero arranca apenas el video asoma un poco en
       pantalla. El IO solo avisa al CRUZAR el umbral, así que el primer
       scroll dispara el arranque directamente con el último estado conocido. */
    var userScrolled = false, lastIntersecting = false;
    function maybeStart() {
      if (lastIntersecting && userScrolled && !started) { start(true); io.disconnect(); }
    }
    window.addEventListener('scroll', function () { userScrolled = true; maybeStart(); }, { once: true, passive: true });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { lastIntersecting = en.isIntersecting; });
      maybeStart();
    }, { threshold: 0.1 });
    io.observe(box);
  }

  /* Muestra la biblioteca completa EN ESTA MISMA PÁGINA (sin navegar): oculta
     el hero y renderiza todos los recursos con el renderer compartido.
     Se usa tras un registro exitoso y al volver un lead con sesión válida. */
  async function showFullLibraryInline() {
    var data;
    try { data = await Lib.unlockedContent(); }
    catch (e) { return false; }
    if (!data || !data.classes) return false;
    var hero = document.getElementById('bibVideoHero'); if (hero) hero.style.display = 'none';
    var rec = document.getElementById('recursos'); if (rec) rec.style.display = 'none';
    var root = document.getElementById('bibInlineFull');
    if (!root) {
      root = document.createElement('main');
      root.id = 'bibInlineFull';
      var footer = document.querySelector('.bib-footer');
      document.body.insertBefore(root, footer);
    }
    window.CTPLibRender.renderFull(root, data.name, data.classes, Lib.getAccessToken());
    window.scrollTo({ top: 0 });
    return true;
  }

  /* ── Modal de registro ── */
  var modalEl = null;
  var selectedCountry = COUNTRIES[0] || { iso: 'MX', name: 'México', dial: '+52' };
  function closeRegister() { if (modalEl) { modalEl.remove(); modalEl = null; document.removeEventListener('keydown', onEsc); document.removeEventListener('click', outsideClose, true); } }
  function onEsc(e) { if (e.key === 'Escape') { if ($('.lib-cselect-panel.open', modalEl)) closeCountryPanel(); else closeRegister(); } }
  function openRegister() {
    if (modalEl) return;
    modalEl = document.createElement('div');
    modalEl.className = 'lib-modal';
    modalEl.innerHTML =
      '<div class="lib-modal-card" role="dialog" aria-modal="true" aria-label="' + esc(CTA_LABEL) + '">' +
        '<button class="lib-modal-close" aria-label="Cerrar">' + ICON_X + '</button>' +
        '<div id="libModalBody"></div>' +
      '</div>';
    document.body.appendChild(modalEl);
    modalEl.addEventListener('click', function (e) { if (e.target === modalEl) closeRegister(); });
    modalEl.querySelector('.lib-modal-close').addEventListener('click', closeRegister);
    document.addEventListener('keydown', onEsc);
    renderForm();
  }

  function renderForm() {
    var body = $('#libModalBody', modalEl);
    body.innerHTML =
      '<span class="kicker"><span class="dot"></span>Biblioteca gratuita</span>' +
      '<h2>' + esc(CTA_LABEL) + '</h2>' +
      '<p class="m-sub">Completa tus datos para entrar ahora mismo.</p>' +
      '<div class="lib-msg" id="libErr"></div>' +
      '<div class="lib-field"><label for="libName">Nombre completo</label><input class="lib-input" id="libName" type="text" autocomplete="name" placeholder="Tu nombre y apellido"></div>' +
      '<div class="lib-field lib-phone-field" id="libPhoneField">' +
        '<label for="libPhone">Celular</label>' +
        '<div class="lib-phone-combo">' +
          '<button type="button" class="lib-phone-country" id="libCbtn" aria-label="Seleccionar país">' +
            '<span class="flag" id="libCflag">' + isoToFlag(selectedCountry.iso) + '</span>' +
            '<span class="cdial" id="libCdial">' + esc(selectedCountry.dial) + '</span>' +
            '<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>' +
          '</button>' +
          '<input class="lib-input lib-phone-input" id="libPhone" type="tel" inputmode="numeric" autocomplete="tel-national" placeholder="614 123 4567">' +
        '</div>' +
        '<div class="lib-cselect-panel" id="libCpanel">' +
          '<div class="lib-cselect-search"><span>' + ICON_SEARCH + '</span><input type="text" id="libCsearch" placeholder="Buscar país…" autocomplete="off"></div>' +
          '<div class="lib-cselect-list" id="libClist"></div>' +
        '</div>' +
      '</div>' +
      '<div class="lib-field"><label for="libEmail">Correo</label><input class="lib-input" id="libEmail" type="email" autocomplete="email" placeholder="tu@correo.com"></div>' +
      '<label class="lib-consent"><input type="checkbox" id="libConsent"><span>Quiero recibir las reflexiones y recursos gratuitos de CreaTuPelicula por correo.</span></label>' +
      '<button class="btn btn-primary btn-lg" id="libSubmit">' + ICON_UNLOCK + ' ' + esc(CTA_LABEL) + '</button>' +
      '<p class="lib-modal-legal">Podrás cancelar la suscripción cuando quieras. No compartimos tu información.</p>';
    wireCountrySelect();
    $('#libSubmit', body).addEventListener('click', doRegister);
    $('#libEmail', body).addEventListener('keydown', function (e) { if (e.key === 'Enter') doRegister(); });
    $('#libPhone', body).addEventListener('input', function (e) { e.target.value = e.target.value.replace(/[^0-9\s]/g, ''); });
  }

  /* ── Selector de país integrado al campo de celular (buscable, bandera + código) ── */
  function renderCountryList(filter) {
    var list = $('#libClist', modalEl);
    var q = (filter || '').trim().toLowerCase();
    var items = COUNTRIES.filter(function (c) {
      return !q || c.name.toLowerCase().indexOf(q) !== -1 || c.dial.indexOf(q) !== -1 || c.iso.toLowerCase() === q;
    });
    list.innerHTML = items.length ? items.map(function (c) {
      return '<button type="button" class="lib-copt' + (c.iso === selectedCountry.iso && c.dial === selectedCountry.dial ? ' sel' : '') + '" data-iso="' + c.iso + '" data-dial="' + c.dial + '">' +
        '<span class="flag">' + isoToFlag(c.iso) + '</span><span class="cname">' + esc(c.name) + '</span><span class="cdial">' + esc(c.dial) + '</span></button>';
    }).join('') : '<div class="lib-cempty">Sin resultados</div>';
    list.querySelectorAll('.lib-copt').forEach(function (b) {
      b.addEventListener('click', function () {
        selectedCountry = COUNTRIES.find(function (c) { return c.iso === b.dataset.iso && c.dial === b.dataset.dial; }) || selectedCountry;
        $('#libCflag', modalEl).textContent = isoToFlag(selectedCountry.iso);
        $('#libCdial', modalEl).textContent = selectedCountry.dial;
        closeCountryPanel();
      });
    });
  }
  function openCountryPanel() {
    var panel = $('#libCpanel', modalEl);
    panel.classList.add('open');
    renderCountryList('');
    var s = $('#libCsearch', modalEl); s.value = ''; setTimeout(function () { s.focus(); }, 30);
  }
  function closeCountryPanel() { var p = $('#libCpanel', modalEl); if (p) p.classList.remove('open'); }
  function wireCountrySelect() {
    $('#libCbtn', modalEl).addEventListener('click', function () {
      var p = $('#libCpanel', modalEl);
      if (p.classList.contains('open')) closeCountryPanel(); else openCountryPanel();
    });
    $('#libCsearch', modalEl).addEventListener('input', function (e) { renderCountryList(e.target.value); });
    document.addEventListener('click', outsideClose, true);
  }
  function outsideClose(e) {
    if (!modalEl) { document.removeEventListener('click', outsideClose, true); return; }
    var field = $('#libPhoneField', modalEl);
    if (field && !field.contains(e.target)) closeCountryPanel();
  }

  function showErr(msg) {
    var el = $('#libErr', modalEl);
    if (!el) return;
    el.textContent = msg; el.className = 'lib-msg err show';
    el.scrollIntoView({ block: 'nearest' });
  }

  async function doRegister() {
    var name = $('#libName', modalEl).value.trim();
    var email = $('#libEmail', modalEl).value.trim();
    var phone = $('#libPhone', modalEl).value.replace(/[^0-9]/g, '');
    var consent = $('#libConsent', modalEl).checked;
    if (name.length < 2) return showErr('Escribe tu nombre completo.');
    if (!selectedCountry || !selectedCountry.dial) return showErr('Selecciona tu país.');
    if (phone.length < 6) return showErr('Escribe tu número de celular.');
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) return showErr('El correo no parece válido.');
    if (!consent) return showErr('Marca la casilla para recibir los recursos.');

    var btn = $('#libSubmit', modalEl);
    btn.disabled = true; btn.textContent = 'Entrando…';
    try {
      // ACCESO INMEDIATO: la función crea/actualiza el lead y devuelve el token
      // (guardado en la capa de datos). No hay pasos intermedios: la biblioteca
      // aparece al instante en esta misma página. El correo de bienvenida se
      // envía en segundo plano por el backend.
      await Lib.register({
        name: name, email: email, consent: consent,
        country: selectedCountry.name, countryIso: selectedCountry.iso,
        countryCode: selectedCountry.dial, phone: phone
      });
      closeRegister();
      var ok = await showFullLibraryInline();
      if (!ok) location.href = FULL_PAGE; // respaldo si falla la carga inline
    } catch (e) {
      btn.disabled = false; btn.innerHTML = ICON_UNLOCK + ' ' + esc(CTA_LABEL);
      showErr((e && e.message) || 'No pudimos completar el registro. Intenta de nuevo.');
    }
  }

  /* Único botón de acceso: si el dispositivo ya tiene una sesión de lead
     válida (verificada por el servidor, no un simple booleano local), entra
     directo; si no, abre el formulario. */
  async function onCtaClick() {
    if (Lib.hasAccess()) {
      var shown = await showFullLibraryInline();
      if (shown) return;
      Lib.clearAccessToken();
    }
    openRegister();
  }

  async function boot() {
    initParticles(); initTopbar(); initReveal();
    var cta = document.getElementById('bvhCta');
    if (cta) cta.addEventListener('click', onCtaClick);

    // Lead con sesión válida (token en este dispositivo): mostrar la biblioteca
    // completa directamente, sin volver a pedir el formulario.
    if (Lib.hasAccess()) {
      var shown = await showFullLibraryInline();
      if (shown) return;
      Lib.clearAccessToken(); // token inválido/revocado: volver a estado visitante
    }
    var all = [];
    try { all = await Lib.listPublished(); }
    catch (err) { console.error(err); }
    initHeroVideo(all);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

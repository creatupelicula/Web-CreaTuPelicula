/* ════════════════════════════════════════════════════════════════
   CREA TU PELÍCULA — Componentes compartidos de las páginas de auth

   Fuente única de: tarjeta de estado, encabezado, acciones, mensajes y
   campo de contraseña con fortaleza. Todas las páginas de auth renderizan
   a través de aquí; ninguna arma su propio HTML de estado.
   ════════════════════════════════════════════════════════════════ */
window.AuthUI = (function () {
  'use strict';

  // Íconos de línea (heredan color del estado del círculo contenedor)
  const GLYPHS = {
    check:  '<path d="M20 6 9 17l-5-5"/>',
    mail:   '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7.5 9 6 9-6"/>',
    lock:   '<rect x="4" y="10.5" width="16" height="10" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/>',
    info:   '<circle cx="12" cy="12" r="9"/><path d="M12 16.5v-5M12 7.8h.01"/>',
    alert:  '<path d="M12 8.5v4.5M12 17h.01"/><path d="M10.3 3.9 1.9 18a2 2 0 0 0 1.7 3h16.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/>',
    broken: '<path d="M9.5 7H7a5 5 0 0 0 0 10h2.5M14.5 7H17a5 5 0 0 1 0 10h-2.5M9 12h2M13 12h2"/>',
    close:  '<circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6M9 9l6 6"/>'
  };

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* Tarjeta de estado. cfg:
     { status:'success'|'info'|'error', glyph:'check', title, text,
       actions:[{label, href, variant:'primary'|'ghost', id}], html } */
  function render(target, cfg) {
    const el = typeof target === 'string' ? document.querySelector(target) : target;
    if (!el) return null;
    const actions = (cfg.actions || []).map(a => {
      const cls = 'btn btn-' + (a.variant || 'ghost') + ' btn-lg btn-block';
      const id = a.id ? ` id="${esc(a.id)}"` : '';
      return a.href
        ? `<a class="${cls}"${id} href="${esc(a.href)}">${esc(a.label)}</a>`
        : `<button type="button" class="${cls}"${id}>${esc(a.label)}</button>`;
    }).join('');

    el.innerHTML = `
      <div class="ap-icon ${esc(cfg.status || 'info')}">
        <svg viewBox="0 0 24 24">${GLYPHS[cfg.glyph] || GLYPHS.info}</svg>
      </div>
      <h1 class="ap-title">${esc(cfg.title || '')}</h1>
      ${cfg.text ? `<p class="ap-text">${esc(cfg.text)}</p>` : ''}
      ${cfg.html || ''}
      ${actions ? `<div class="ap-actions">${actions}</div>` : ''}`;
    return el;
  }

  function loading(target, text) {
    const el = typeof target === 'string' ? document.querySelector(target) : target;
    if (el) el.innerHTML = `<div class="spinner"></div>
      <p class="ap-text">${esc(text || 'Validando tu enlace…')}</p>`;
    return el;
  }

  /* Mensaje inline reutilizable dentro de una tarjeta */
  function message(el, text, ok) {
    if (!el) return;
    el.textContent = text;
    el.className = 'ap-msg show ' + (ok ? 'ok' : 'err');
  }
  function clearMessage(el) { if (el) el.className = 'ap-msg'; }

  /* ── Contraseña ───────────────────────────────────────────────
     Fortaleza real: penaliza lo corto y premia variedad de clases de
     caracteres. No es un medidor decorativo — bloquea el envío si es
     demasiado débil o si la confirmación no coincide. */
  const LEVELS = [
    { label: 'Muy débil', color: '#ff4d4f' },
    { label: 'Débil',     color: '#ff7a45' },
    { label: 'Aceptable', color: '#ffd60a' },
    { label: 'Fuerte',    color: '#52c41a' },
    { label: 'Excelente', color: '#30d158' }
  ];

  function score(pass) {
    if (!pass) return 0;
    let s = 0;
    if (pass.length >= 8) s++;
    if (pass.length >= 12) s++;
    if (/[a-z]/.test(pass) && /[A-Z]/.test(pass)) s++;
    if (/\d/.test(pass)) s++;
    if (/[^A-Za-z0-9]/.test(pass)) s++;
    if (pass.length < 8) return 0;
    return Math.min(s, 4);
  }

  const EYE_OPEN = '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.6"/>';
  const EYE_OFF  = '<path d="M3 3l18 18"/><path d="M10.6 6.1A9.9 9.9 0 0 1 12 6c6.4 0 10 6 10 6a17.6 17.6 0 0 1-3.4 4M6.4 8.2A17.4 17.4 0 0 0 2 12s3.6 6 10 6a9.6 9.6 0 0 0 3.3-.6"/><path d="M9.9 10.2a2.6 2.6 0 0 0 3.7 3.6"/>';

  /* Devuelve el HTML de un campo de contraseña con ojo mostrar/ocultar y,
     opcionalmente, medidor de fortaleza. */
  function passwordFieldHTML(id, label, placeholder, withMeter) {
    return `
      <div class="field ap-pass">
        <label for="${id}">${esc(label)}</label>
        <input class="input" id="${id}" type="password" autocomplete="new-password"
               required placeholder="${esc(placeholder)}">
        <button type="button" class="ap-eye" data-eye="${id}" aria-label="Mostrar contraseña">
          <svg viewBox="0 0 24 24">${EYE_OPEN}</svg>
        </button>
        ${withMeter ? `
        <div class="ap-meter"><i></i></div>
        <div class="ap-meter-row"><span>Seguridad</span><span data-strength>—</span></div>` : ''}
        <div class="ap-hint" data-hint hidden></div>
      </div>`;
  }

  /* Cablea ojos, medidor y validación en vivo. onValid(bool) se llama en
     cada cambio para que la página habilite o bloquee su botón. */
  function wirePasswordForm(root, passId, confirmId, onValid) {
    const pass = root.querySelector('#' + passId);
    const conf = confirmId ? root.querySelector('#' + confirmId) : null;
    const meterBar = root.querySelector('.ap-meter i');
    const strengthLabel = root.querySelector('[data-strength]');
    const hints = root.querySelectorAll('[data-hint]');

    root.querySelectorAll('[data-eye]').forEach(btn => {
      btn.addEventListener('click', () => {
        const input = root.querySelector('#' + btn.dataset.eye);
        const shown = input.type === 'text';
        input.type = shown ? 'password' : 'text';
        btn.querySelector('svg').innerHTML = shown ? EYE_OPEN : EYE_OFF;
        btn.setAttribute('aria-label', shown ? 'Mostrar contraseña' : 'Ocultar contraseña');
      });
    });

    function setHint(el, text, good) {
      if (!el) return;
      if (!text) { el.hidden = true; return; }
      el.hidden = false;
      el.className = 'ap-hint ' + (good ? 'good' : 'bad');
      el.innerHTML = `<svg viewBox="0 0 24 24">${good ? GLYPHS.check : '<path d="M12 8v5M12 16.5h.01"/>'}</svg><span>${esc(text)}</span>`;
    }

    function evaluate() {
      const p = pass.value, c = conf ? conf.value : null;
      const s = score(p);

      if (meterBar) {
        meterBar.style.width = p ? ((s + 1) / 5 * 100) + '%' : '0';
        meterBar.style.background = LEVELS[s].color;
      }
      if (strengthLabel) strengthLabel.textContent = p ? LEVELS[s].label : '—';

      let ok = true;
      if (!p) { setHint(hints[0], '', false); ok = false; }
      else if (p.length < 8) { setHint(hints[0], 'Debe tener al menos 8 caracteres.', false); ok = false; }
      else if (s < 2) { setHint(hints[0], 'Añade mayúsculas, números o símbolos.', false); ok = false; }
      else setHint(hints[0], 'Contraseña válida.', true);

      if (conf) {
        if (!c) { setHint(hints[1], '', false); ok = false; }
        else if (c !== p) { setHint(hints[1], 'Las contraseñas no coinciden.', false); ok = false; }
        else setHint(hints[1], 'Coinciden.', true);
      }
      if (onValid) onValid(ok);
      return ok;
    }

    pass.addEventListener('input', evaluate);
    if (conf) conf.addEventListener('input', evaluate);
    evaluate();
    return evaluate;
  }

  /* ── Lectura del enlace de Supabase ──────────────────────────────
     Los enlaces de correo devuelven tokens o errores en el hash (flujo
     implícito) y a veces en la query. Se lee una sola vez, antes de que
     supabase-js limpie la URL. */
  function readAuthParams() {
    const h = new URLSearchParams((location.hash || '').replace(/^#/, ''));
    const q = new URLSearchParams(location.search || '');
    const get = k => h.get(k) || q.get(k);
    return {
      type: get('type'),
      errorCode: get('error_code'),
      error: get('error'),
      errorDescription: get('error_description'),
      hasTokens: !!get('access_token'),
      hasCode: !!get('code')
    };
  }

  /* Traduce el error crudo de Supabase a un mensaje humano en español. */
  function friendlyError(p) {
    const code = (p.errorCode || '').toLowerCase();
    const desc = (p.errorDescription || '').toLowerCase();
    if (code.includes('otp_expired') || desc.includes('expired'))
      return 'El enlace ya expiró. Los enlaces son de un solo uso y duran poco tiempo por seguridad.';
    if (code.includes('access_denied') || desc.includes('invalid'))
      return 'El enlace no es válido o ya fue utilizado.';
    return 'No pudimos validar el enlace. Puede que ya se haya usado o que haya expirado.';
  }

  return {
    render, loading, message, clearMessage,
    passwordFieldHTML, wirePasswordForm, score,
    readAuthParams, friendlyError,
    GLYPHS
  };
})();

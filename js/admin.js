/* ════════════════════════════════════════════════════════════════
   CREA TU PELÍCULA — Panel de administración (Supabase)
   Acceso real por rol: requiere sesión + profiles.role = 'admin'.
   Todo el CRUD escribe en Supabase mediante la API del Store.
   ════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  const { Store, I, $, $$, esc, modal, closeModal, confirmModal, toast, emptyState, fmt, COM_NAV, renderChat, renderTestimonials, renderFaq, openDMThread, initDatePickers } = window.CTP;
  const view = () => $('#view');

  /* Si el navegador restaura esta página desde bfcache (p. ej. al presionar
     "Atrás" después de cerrar sesión), forzar una recarga real para que
     boot() vuelva a validar la sesión — nunca mostrar el snapshot cacheado. */
  window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });

  /* ── Kanban de módulos: cerrar el menú "⋯" de una columna al hacer clic
     fuera de él. Registrado una sola vez (no por render) — es un no-op
     inofensivo cuando no hay ningún menú de Kanban abierto. ── */
  document.addEventListener('click', e => {
    if (e.target.closest('.kanban-col-menu-btn') || e.target.closest('.kb-col-menu')) return;
    $$('.kb-col-menu.open').forEach(m => m.classList.remove('open'));
    $$('.kanban-col-menu-btn.open').forEach(b => b.classList.remove('open'));
  });

  /* Re-renderiza el Kanban si la ventana cruza el punto de quiebre móvil
     (960px, el mismo que usa el resto del panel) mientras está abierto —
     por ejemplo al rotar una tablet. */
  const isMobileKanban = () => window.matchMedia('(max-width:960px)').matches;
  let kbResizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(kbResizeTimer);
    kbResizeTimer = setTimeout(() => {
      if (location.hash.replace(/^#\//, '').split('/')[0] === 'modulos' && location.hash.replace(/^#\//, '').split('/')[1] === 'kanban') {
        vModulosKanban(location.hash.replace(/^#\//, '').split('/')[2]);
      }
    }, 200);
  });

  /* ── Rutas del panel ── */
  const ROUTES = [
    { id: 'resumen',     label: 'Resumen',        icon: I.chart },
    { id: 'modulos',     label: 'Módulos',        icon: I.modules },
    { id: 'masterclass', label: 'Masterclass',    icon: I.master },
    { id: 'mentorias',   label: 'Mentorías',      icon: I.calendar },
    { id: 'recursos',    label: 'Recursos',       icon: I.resources },
    { id: 'biblioteca',  label: 'Biblioteca',     icon: I.play },
    { id: 'leads',       label: 'Leads',          icon: I.mail || I.user },
    { id: 'comunidad',   label: 'Comunidad',      icon: I.community },
    { id: 'usuarios',    label: 'Usuarios',       icon: I.user,     group: 'Gestión' },
    { id: 'config',      label: 'Configuración',  icon: I.settings, group: 'Gestión' }
  ];

  function buildSidebar() {
    let html = `<a class="sb-logo" href="#/resumen"><img src="Logo-CreaTupelicula.png" alt="Crea Tu Película"></a>
      <nav class="sb-nav"><span class="sb-label">Administración</span>`;
    let lastGroup = null;
    for (const r of ROUTES) {
      if (r.group && r.group !== lastGroup) { html += `<span class="sb-label">${r.group}</span>`; lastGroup = r.group; }
      html += `<a class="sb-link" data-route="${r.id}" href="#/${r.id}">${r.icon}<span>${r.label}</span></a>`;
    }
    html += `<span class="sb-label"></span>
      <a class="sb-link" href="app.html">${I.back}<span>Volver a mi espacio</span></a>
      <a class="sb-link" href="#" id="adminExit">${I.logout}<span>Cerrar sesión</span></a></nav>
      <div class="sb-user"><span class="avatar avatar--red">${fmt.initials(Store.db.profile.name) || 'A'}</span><div><b>${esc(Store.db.profile.name || 'Administrador')}</b><span>Admin · CreaTuPelicula</span></div></div>`;
    $('#sidebar').innerHTML = html;
    $('#adminExit').addEventListener('click', async e => { e.preventDefault(); await Store.signOut(); location.replace('index.html'); });
  }

  function setActive(route) {
    $$('[data-route]').forEach(a => a.classList.toggle('active', a.dataset.route === route));
    $('#sidebar').classList.remove('open'); $('#sbScrim').classList.remove('open');
  }

  const head = (kicker, title, sub, cta) => `
    <header class="page-head" style="display:flex;justify-content:space-between;gap:18px;flex-wrap:wrap;align-items:flex-end">
      <div><span class="kicker"><span class="dot"></span>${kicker}</span><h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}</div>
      ${cta || ''}
    </header>`;

  /* ── Formulario en modal ── */
  function formModal(title, fields, initial, onSave) {
    const ov = modal(title, fields.map(f => {
      const v = esc(initial?.[f.key] ?? f.default ?? '');
      if (f.type === 'textarea') return `<div class="field"><label>${f.label}</label><textarea class="textarea" data-f="${f.key}" placeholder="${esc(f.ph || '')}">${v}</textarea></div>`;
      if (f.type === 'select') return `<div class="field"><label>${f.label}</label><select class="select" data-f="${f.key}">${f.options.map(o => `<option ${o === initial?.[f.key] ? 'selected' : ''}>${o}</option>`).join('')}</select></div>`;
      return `<div class="field"><label>${f.label}</label><input class="input" data-f="${f.key}" type="${f.type || 'text'}" value="${v}" placeholder="${esc(f.ph || '')}"></div>`;
    }).join('') + `<button class="btn btn-primary btn-block" id="fmSave" style="margin-top:6px">Guardar</button>`, { large: fields.some(f => f.type === 'textarea') });
    initDatePickers(ov);
    $('#fmSave', ov).addEventListener('click', async () => {
      const data = { ...(initial || {}) };
      let missing = false;
      $$('[data-f]', ov).forEach(el => {
        data[el.dataset.f] = el.value.trim();
        const f = fields.find(x => x.key === el.dataset.f);
        if (f?.required && !data[el.dataset.f]) missing = true;
      });
      if (missing) return toast('Completa los campos obligatorios', true);
      const btn = $('#fmSave', ov); btn.disabled = true; btn.textContent = 'Guardando…';
      try { await onSave(data); closeModal(); }
      catch (e) { console.error(e); toast('No se pudo guardar: ' + (e.message || 'error'), true); btn.disabled = false; btn.textContent = 'Guardar'; }
    });
  }

  function crudTable({ cols, items, empty }) {
    if (!items.length) return emptyState(empty.title, empty.text);
    return `<div class="table-wrap"><table class="table">
      <thead><tr>${cols.map(c => `<th>${c.label}</th>`).join('')}<th></th></tr></thead>
      <tbody>${items.map(it => `<tr>
        ${cols.map(c => `<td>${c.render(it)}</td>`).join('')}
        <td><div class="t-actions">
          <button class="icon-btn" style="width:32px;height:32px" data-edit="${it.id}" data-tip="Editar">${I.edit}</button>
          <button class="icon-btn" style="width:32px;height:32px" data-del="${it.id}" data-tip="Eliminar">${I.trash}</button>
        </div></td></tr>`).join('')}</tbody></table></div>`;
  }
  /* Grid de tarjetas reutilizable — hermano de crudTable(), mismo bindCrud().
     `render(item)` define el contenido de la tarjeta; `actions(item)` es
     opcional (por defecto editar/eliminar, igual que crudTable). */
  function crudGrid({ items, render, actions, empty, gridClass }) {
    if (!items.length) return emptyState(empty.title, empty.text);
    const defaultActions = it => `
      <button class="icon-btn" style="width:32px;height:32px" data-edit="${it.id}" data-tip="Editar">${I.edit}</button>
      <button class="icon-btn" style="width:32px;height:32px" data-del="${it.id}" data-tip="Eliminar">${I.trash}</button>`;
    return `<div class="grid ${gridClass || 'grid-3'} stagger">
      ${items.map(it => `<div class="card" style="padding:16px;display:flex;flex-direction:column;gap:10px">
        <div style="flex:1;min-width:0">${render(it)}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">${(actions || defaultActions)(it)}</div>
      </div>`).join('')}
    </div>`;
  }
  function bindCrud(items, onEdit, onDelete) {
    $$('[data-edit]').forEach(b => b.addEventListener('click', () => onEdit(items.find(x => x.id === b.dataset.edit))));
    $$('[data-del]').forEach(b => b.addEventListener('click', () =>
      confirmModal('Eliminar elemento', 'Esta acción no se puede deshacer.', async () => {
        try { await onDelete(b.dataset.del); } catch (e) { toast('No se pudo eliminar', true); }
      })));
  }

  const refresh = async fn => { await Store.reload(); fn(); };

  /* ── Reordenar por arrastre (drag & drop nativo, sin librerías) ──
     Aplica sobre cualquier contenedor cuyos hijos directos sean
     `[data-drag-id]` con `draggable="true"`. */
  function enableDragReorder(container, onDrop) {
    let dragEl = null;
    $$('[data-drag-id]', container).forEach(row => {
      row.addEventListener('dragstart', () => { dragEl = row; row.classList.add('dragging'); });
      row.addEventListener('dragend', () => { row.classList.remove('dragging'); });
      row.addEventListener('dragover', e => {
        e.preventDefault();
        if (!dragEl || dragEl === row) return;
        const rect = row.getBoundingClientRect();
        const after = (e.clientY - rect.top) > rect.height / 2;
        row.parentNode.insertBefore(dragEl, after ? row.nextSibling : row);
      });
      row.addEventListener('drop', e => {
        e.preventDefault();
        const ids = $$('[data-drag-id]', container).map(r => r.dataset.dragId);
        onDrop(ids);
      });
    });
  }

  /* ── Kanban multi-columna (lecciones × módulos): arrastre dentro de una
     columna reordena; arrastre entre columnas reasigna el módulo. A
     diferencia de enableDragReorder() (un solo contenedor), aquí cada
     columna es un contenedor independiente y hay que saber de cuál viene
     la tarjeta y a cuál llegó. `onDrop` nunca recibe información de día de
     desbloqueo — por diseño, mover una tarjeta jamás toca esa columna. */
  function enableKanbanDrag(columns, onDrop) {
    let dragEl = null, originCol = null;
    const cols = [...columns];
    function setAllActive(active) {
      cols.forEach(c => { const outer = c.closest('.kanban-col'); if (outer) outer.classList.toggle('kb-drag-active', active); });
    }
    function dragAfterElement(col, y) {
      const els = $$('[data-drag-id]:not(.dragging)', col);
      return els.reduce((closest, child) => {
        const box = child.getBoundingClientRect();
        const offset = y - box.top - box.height / 2;
        if (offset < 0 && offset > closest.offset) return { offset, element: child };
        return closest;
      }, { offset: -Infinity, element: null }).element;
    }
    cols.forEach(col => {
      $$('[data-drag-id]', col).forEach(card => {
        card.addEventListener('dragstart', () => {
          dragEl = card; originCol = col; card.classList.add('dragging'); setAllActive(true);
        });
        card.addEventListener('dragend', () => { card.classList.remove('dragging'); setAllActive(false); cols.forEach(c => c.classList.remove('drag-over')); });
      });
      col.addEventListener('dragover', e => {
        e.preventDefault();
        if (!dragEl) return;
        col.classList.add('drag-over');
        const after = dragAfterElement(col, e.clientY);
        if (after == null) col.appendChild(dragEl); else col.insertBefore(dragEl, after);
      });
      col.addEventListener('dragleave', e => {
        if (!col.contains(e.relatedTarget)) col.classList.remove('drag-over');
      });
      col.addEventListener('drop', async e => {
        e.preventDefault();
        col.classList.remove('drag-over'); setAllActive(false);
        if (!dragEl) return;
        const targetCol = col;
        const moved = originCol !== targetCol;
        const sceneId = dragEl.dataset.dragId;
        const targetChapterId = targetCol.dataset.chapterCol;
        const targetIds = $$('[data-drag-id]', targetCol).map(c => c.dataset.dragId);
        const sourceIds = moved ? $$('[data-drag-id]', originCol).map(c => c.dataset.dragId) : null;
        dragEl.classList.remove('dragging'); dragEl = null; originCol = null;
        await onDrop({ sceneId, moved, targetChapterId, targetIds, sourceIds });
      });
    });
  }

  /* ── Subir un archivo con barra de progreso dentro de un modal abierto ── */
  /* Convierte una imagen a WebP (redimensionada) antes de subirla — reduce peso
     sin depender de librerías; si el navegador no soporta codificar WebP, el propio
     canvas.toBlob cae a PNG automáticamente (comportamiento estándar, no un hack). */
  function imageFileToWebp(file, maxDim = 1600, quality = 0.85) {
    return new Promise((resolve, reject) => {
      const objUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const scale = maxDim / Math.max(width, height);
          width = Math.round(width * scale); height = Math.round(height * scale);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width; canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);
        canvas.toBlob(blob => {
          URL.revokeObjectURL(objUrl);
          if (!blob) { reject(new Error('No se pudo procesar la imagen')); return; }
          const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/png' ? 'png' : 'jpg';
          resolve(new File([blob], `img.${ext}`, { type: blob.type }));
        }, 'image/webp', quality);
      };
      img.onerror = () => { URL.revokeObjectURL(objUrl); reject(new Error('No se pudo leer la imagen')); };
      img.src = objUrl;
    });
  }

  /* Estos límites reflejan el techo REAL del backend, no un deseo: el plan
     Free de Supabase impone un máximo global de 50 MB por archivo, y el
     bucket "videos" está fijado explícitamente a ese valor. Anunciar más
     (antes decía 3 GB) solo conseguía que el servidor rechazara la subida
     con 413 después de que el usuario esperara todo el upload. */
  const VIDEO_MAX_BYTES = 50 * 1024 * 1024;
  const UPLOAD_MAX_BYTES = { 'image/*': 15 * 1024 * 1024, 'video/*': VIDEO_MAX_BYTES };
  const mb = b => Math.round(b / (1024 * 1024));

  function fileUploadField(ov, { label, accept, folder, onDone, hint, onBusyChange, bucket }) {
    const wrap = document.createElement('div');
    wrap.className = 'field';
    wrap.innerHTML = `<label>${esc(label)}</label>
      <input type="file" class="input" accept="${accept}" style="padding:9px">
      ${hint ? `<p style="font-size:.74rem;color:var(--t3);margin-top:6px">${esc(hint)}</p>` : ''}
      <div class="up-progress" style="display:none;margin-top:8px">
        <div class="bar"><i style="--p:0"></i></div>
        <p style="font-size:.72rem;color:var(--t3);margin-top:5px" data-up-status>Subiendo… 0%</p>
      </div>`;
    const input = wrap.querySelector('input[type=file]');
    const prog = wrap.querySelector('.up-progress');
    const bar = wrap.querySelector('.bar i');
    const status = wrap.querySelector('[data-up-status]');
    input.addEventListener('change', async () => {
      let file = input.files[0];
      if (!file) return;
      const kind = accept.split('/')[0]; // 'image' | 'video'
      if (kind && file.type && !file.type.startsWith(kind + '/')) {
        prog.style.display = 'block';
        status.textContent = `El archivo debe ser de tipo ${kind}.`; status.style.color = '#ff6b6b';
        input.value = ''; return;
      }
      const maxBytes = UPLOAD_MAX_BYTES[accept] || UPLOAD_MAX_BYTES[kind + '/*'];
      if (maxBytes && file.size > maxBytes) {
        prog.style.display = 'block';
        status.innerHTML = kind === 'video'
          ? `Este video pesa ${mb(file.size)} MB y el máximo es ${mb(maxBytes)} MB (límite del plan Free de Supabase).<br>Para videos más grandes: súbelo a YouTube o Vimeo y pega la URL abajo, o sube el proyecto al plan Pro.`
          : `El archivo pesa ${mb(file.size)} MB y el máximo es ${mb(maxBytes)} MB.`;
        status.style.color = '#ff6b6b';
        input.value = ''; return;
      }
      prog.style.display = 'block'; bar.style.setProperty('--p', 0); status.textContent = 'Subiendo… 0%'; status.style.color = '';
      input.disabled = true;
      if (onBusyChange) onBusyChange(true);
      try {
        if (accept === 'image/*') {
          try { file = await imageFileToWebp(file); } catch (e) { /* si falla la conversión, se sube el archivo original */ }
        }
        const url = await Store.adminUploadContent(file, folder, pct => {
          bar.style.setProperty('--p', pct / 100);
          /* Al llegar al 100% los bytes ya salieron, pero Storage todavía
             confirma el objeto: mostrar "Procesando…" en vez de un 100%
             congelado que parece colgado. */
          status.textContent = pct >= 100 ? 'Procesando…' : `Subiendo… ${pct}%`;
        }, bucket || 'content');
        status.textContent = 'Subida confirmada ✓'; status.style.color = 'var(--ok)';
        onDone(url);
      } catch (e) {
        const msg = e && e.message || '';
        status.textContent = /413|exceeded the maximum|too large/i.test(msg)
          ? `El servidor rechazó el archivo por tamaño (máx. ${mb(maxBytes || VIDEO_MAX_BYTES)} MB en el plan Free).`
          : 'Error al subir: ' + msg;
        status.style.color = '#ff6b6b';
      } finally { input.disabled = false; if (onBusyChange) onBusyChange(false); }
    });
    return wrap;
  }

  /* Sube el video de una lección directo a Bunny Stream (TUS resumable, sin
     límite práctico de tamaño): 1) bunny-create-video crea el registro y
     firma la subida en el servidor (la API Key nunca llega al navegador),
     2) tus-js-client sube el archivo en trozos con reintento/reanudación,
     igual patrón que la subida resumable a Supabase Storage. */
  function bunnyVideoUploadField(ov, { label, hint, onBusyChange, onDone, getTitle }) {
    const wrap = document.createElement('div');
    wrap.className = 'field';
    wrap.innerHTML = `<label>${esc(label)}</label>
      <input type="file" class="input" accept="video/*" style="padding:9px">
      ${hint ? `<p style="font-size:.74rem;color:var(--t3);margin-top:6px">${esc(hint)}</p>` : ''}
      <div class="up-progress" style="display:none;margin-top:8px">
        <div class="bar"><i style="--p:0"></i></div>
        <p style="font-size:.72rem;color:var(--t3);margin-top:5px" data-up-status>Subiendo… 0%</p>
      </div>`;
    const input = wrap.querySelector('input[type=file]');
    const prog = wrap.querySelector('.up-progress');
    const bar = wrap.querySelector('.bar i');
    const status = wrap.querySelector('[data-up-status]');
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      if (file.type && !file.type.startsWith('video/')) {
        prog.style.display = 'block';
        status.textContent = 'El archivo debe ser un video.'; status.style.color = '#ff6b6b';
        input.value = ''; return;
      }
      prog.style.display = 'block'; bar.style.setProperty('--p', 0); status.textContent = 'Preparando…'; status.style.color = '';
      input.disabled = true;
      if (onBusyChange) onBusyChange(true);
      try {
        const title = (getTitle && getTitle()) || file.name;
        const { videoId, libraryId, expire, signature } = await Store.createBunnyVideo(title);
        await new Promise((resolve, reject) => {
          const upload = new tus.Upload(file, {
            endpoint: 'https://video.bunnycdn.com/tusupload',
            retryDelays: [0, 1000, 3000, 5000, 10000],
            headers: {
              AuthorizationSignature: signature,
              AuthorizationExpire: String(expire),
              VideoId: videoId,
              LibraryId: String(libraryId)
            },
            metadata: { filetype: file.type || 'video/mp4', title },
            onError: reject,
            onProgress: (sent, total) => {
              const pct = Math.round(sent / total * 100);
              bar.style.setProperty('--p', pct / 100);
              status.textContent = pct >= 100 ? 'Procesando…' : `Subiendo… ${pct}%`;
            },
            onSuccess: resolve
          });
          upload.findPreviousUploads().then(prev => {
            if (prev.length) upload.resumeFromPreviousUpload(prev[0]);
            upload.start();
          }).catch(() => upload.start());
        });
        status.textContent = 'Subida confirmada ✓'; status.style.color = 'var(--ok)';
        onDone(`bunny:${videoId}`);
      } catch (e) {
        status.textContent = 'Error al subir: ' + (e && e.message || '');
        status.style.color = '#ff6b6b';
      } finally { input.disabled = false; if (onBusyChange) onBusyChange(false); }
    });
    return wrap;
  }

  /* ══════════════ RESUMEN ══════════════ */
  function vResumen() {
    const db = Store.db;
    const scenes = Store.allScenes();
    const stats = [
      ['Capítulos', db.chapters.length, I.modules], ['Escenas publicadas', scenes.length, I.play],
      ['Masterclass', db.masterclasses.length, I.master], ['Mentorías', db.mentorships.length, I.calendar],
      ['Mensajes comunidad', db.community.messages.length, I.community],
      ['Testimonios', db.community.testimonials.length, I.heart]
    ];
    view().innerHTML = head('Panel', 'Resumen', 'Estado real del contenido de la plataforma.') + `
    <div class="grid stagger" id="resumenGrid">
      ${stats.map(([l, v, ic]) => `<div class="card" style="display:flex;align-items:center;gap:14px;padding:18px">
        <div class="a-ico">${ic}</div>
        <div style="flex:1;min-width:0">
          <div style="font-family:var(--font-display);font-size:1.6rem;font-weight:700;line-height:1.1">${v}</div>
          <div style="font-size:.78rem;color:var(--t3);margin-top:2px">${esc(l)}</div>
        </div>
      </div>`).join('')}
    </div>`;
  }

  /* ══════════════ MÓDULOS / ESCENAS (CMS completo) ══════════════ */
  const statusBadge = s => s === 'published' ? '<span class="badge badge--ok">Publicado</span>'
    : s === 'draft' ? '<span class="badge badge--gold">Borrador</span>'
    : '<span class="badge">Oculto</span>';
  const statusOptions = (cur, opts) => opts.map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`).join('');

  function openChapterModal(ch) {
    let cover = ch?.cover || '';
    const ov = modal(ch ? 'Editar módulo' : 'Nuevo módulo', `
      <div class="field"><label>Nombre</label><input class="input" id="chTitle" value="${esc(ch?.title || '')}" placeholder="Mentalidad"></div>
      <div class="field"><label>Descripción</label><textarea class="textarea" id="chDesc" placeholder="De qué trata este módulo…">${esc(ch?.desc || '')}</textarea></div>
      <div class="grid grid-2" style="gap:14px">
        <div class="field"><label>Color identificador (opcional)</label><input type="color" class="input" id="chColor" value="${esc(ch?.color || '#E50914')}" style="height:44px;padding:5px;cursor:pointer"></div>
        <div class="field"><label>Estado</label><select class="select" id="chStatus">${statusOptions(ch?.status || 'published', [['published', 'Publicado'], ['draft', 'Borrador'], ['hidden', 'Oculto']])}</select></div>
      </div>
      <div class="field"><label>Día de desbloqueo</label><input type="number" min="0" class="input" id="chUnlock" value="${ch?.unlockDay ?? 0}"><p style="font-size:.76rem;color:var(--t3);margin-top:4px">Días desde el inicio de la membresía del alumno en que se desbloquea. 0 = disponible desde el día de compra.</p></div>
      <div id="coverPreviewWrap">${cover ? `<img src="${esc(cover)}" alt="" loading="lazy" decoding="async" style="width:100%;max-height:150px;object-fit:cover;border-radius:12px;margin-bottom:12px">` : ''}</div>
      <div id="coverFieldWrap"></div>
      <button class="btn btn-primary btn-block" id="chSave" style="margin-top:14px">Guardar módulo</button>`, { large: true });

    $('#coverFieldWrap', ov).appendChild(fileUploadField(ov, {
      label: 'Portada del módulo', accept: 'image/*', folder: 'chapters', hint: 'Imagen 16:8, JPG o PNG.',
      onDone: url => { cover = url; $('#coverPreviewWrap', ov).innerHTML = `<img src="${esc(url)}" alt="" loading="lazy" decoding="async" style="width:100%;max-height:150px;object-fit:cover;border-radius:12px;margin-bottom:12px">`; }
    }));

    $('#chSave', ov).addEventListener('click', async () => {
      const title = $('#chTitle', ov).value.trim();
      if (!title) return toast('El nombre es obligatorio', true);
      const btn = $('#chSave', ov); btn.disabled = true; btn.textContent = 'Guardando…';
      try {
        const payload = {
          ...(ch || {}), title, cover,
          desc: $('#chDesc', ov).value.trim(),
          color: $('#chColor', ov).value,
          status: $('#chStatus', ov).value,
          unlockDay: parseInt($('#chUnlock', ov).value, 10) || 0
        };
        if (!ch) payload.num = Store.db.chapters.length + 1;
        await Store.adminUpsert('chapters', payload);
        closeModal(); await refresh(() => vModulos()); toast('Módulo guardado');
      } catch (e) { console.error(e); toast('No se pudo guardar: ' + (e.message || ''), true); btn.disabled = false; btn.textContent = 'Guardar módulo'; }
    });
  }

  function openSceneModal(chId, s) {
    const originalVideoUrl = s?.videoUrl || '';
    let videoUrl = originalVideoUrl;
    let uploadsInFlight = 0;
    /* Sugerencia de día para lecciones nuevas: el siguiente día libre tras el
       último ya asignado en todo el programa (no en 30=30 rígido — solo un
       punto de partida cómodo). Siempre editable antes de guardar. */
    const suggestedDay = s ? (s.unlockDay ?? 0)
      : Math.max(-1, ...Store.db.chapters.flatMap(c => c.scenes.map(x => x.unlockDay || 0))) + 1;
    const ov = modal(s ? 'Editar lección' : 'Nueva lección', `
      <div class="field"><label>Título</label><input class="input" id="scTitle" value="${esc(s?.title || '')}" placeholder="Tu identidad lo es todo"></div>
      <div class="field"><label>Subtítulo</label><input class="input" id="scSub" value="${esc(s?.subtitle || '')}" placeholder="Opcional"></div>
      <div class="field"><label>Descripción</label><textarea class="textarea" id="scDesc" placeholder="De qué trata esta lección…">${esc(s?.description || '')}</textarea></div>
      <div class="grid grid-2" style="gap:14px">
        <div class="field"><label>Duración</label><input class="input" id="scDur" value="${esc(s?.duration || '')}" placeholder="12 min"></div>
        <div class="field"><label>Estado</label><select class="select" id="scStatus">${statusOptions(s?.status || 'published', [['published', 'Publicado'], ['hidden', 'Oculto']])}</select></div>
      </div>
      <div class="field"><label>Día de desbloqueo</label><input type="number" min="0" class="input" id="scUnlock" value="${suggestedDay}"><p style="font-size:.76rem;color:var(--t3);margin-top:4px">Días desde el inicio de la membresía del alumno en que se desbloquea esta lección.${!s ? ' Sugerido: el siguiente día libre — cámbialo si no aplica.' : ''}</p></div>
      <div id="videoStatusWrap">${videoUrl ? `<p style="font-size:.78rem;color:var(--ok);margin-bottom:10px">✓ Video cargado</p>` : ''}</div>
      <div id="videoFieldWrap"></div>
      <div class="field" style="margin-top:6px"><label>O pega la URL del video (YouTube / Vimeo)</label><input class="input" id="scVideoUrl" value="${videoUrl && !videoUrl.includes('/storage/v1/') ? esc(videoUrl) : ''}" placeholder="https://youtu.be/…"></div>
      <button class="btn btn-primary btn-block" id="scSave" style="margin-top:14px">Guardar lección</button>`, { large: true });

    /* El botón Guardar se bloquea mientras haya una subida en curso, para
       no persistir la lección con el video/miniatura viejo o vacío. */
    const setUploading = delta => {
      uploadsInFlight += delta;
      const btn = $('#scSave', ov);
      if (!btn) return;
      btn.disabled = uploadsInFlight > 0;
      btn.textContent = uploadsInFlight > 0 ? 'Esperando subida…' : 'Guardar lección';
    };

    $('#videoFieldWrap', ov).appendChild(bunnyVideoUploadField(ov, {
      label: 'Subir video de la lección', hint: 'Sin límite práctico de tamaño — se sube directo a Bunny Stream con reanudación automática si se corta la conexión.',
      getTitle: () => $('#scTitle', ov).value.trim(),
      onBusyChange: busy => setUploading(busy ? 1 : -1),
      onDone: url => { videoUrl = url; $('#scVideoUrl', ov).value = ''; $('#videoStatusWrap', ov).innerHTML = `<p style="font-size:.78rem;color:var(--ok);margin-bottom:10px">✓ Video subido correctamente</p>`; }
    }));
    $('#scSave', ov).addEventListener('click', async () => {
      if (uploadsInFlight > 0) return;
      const title = $('#scTitle', ov).value.trim();
      if (!title) return toast('El título es obligatorio', true);
      const pastedUrl = $('#scVideoUrl', ov).value.trim();
      if (pastedUrl) videoUrl = pastedUrl;
      const btn = $('#scSave', ov); btn.disabled = true; btn.textContent = 'Guardando…';
      try {
        await Store.adminAddScene(chId, {
          id: s?.id, title, subtitle: $('#scSub', ov).value.trim(), description: $('#scDesc', ov).value.trim(),
          duration: $('#scDur', ov).value.trim(), status: $('#scStatus', ov).value,
          unlockDay: parseInt($('#scUnlock', ov).value, 10) || 0,
          videoUrl, thumb: s?.thumb || '', files: s?.files || [], sort: s ? s.sort : Store.db.chapters.find(c => c.id === chId).scenes.length
        });
        /* Limpieza de Storage solo tras guardar con éxito, y solo si el
           archivo realmente cambió — evita huérfanos sin arriesgar el dato
           nuevo si el guardado hubiera fallado. */
        if (originalVideoUrl && originalVideoUrl !== videoUrl) await Store.adminDeleteFile(originalVideoUrl);
        closeModal(); await refresh(() => vModulos(chId)); toast('Lección guardada');
      } catch (e) { console.error(e); toast('No se pudo guardar: ' + (e.message || ''), true); btn.disabled = false; btn.textContent = 'Guardar lección'; }
    });
  }

  function vModulos(chId, sub) {
    if (chId === 'kanban') return vModulosKanban(sub);
    if (chId === 'calendario') return vCalendario30();
    const chapters = Store.db.chapters;

    if (chId) {
      const ch = chapters.find(c => c.id === chId);
      if (!ch) { location.hash = '#/modulos'; return; }

      view().innerHTML = head(`Módulo`, esc(ch.title), 'Arrastra las lecciones para reordenarlas. Cambios en vivo para todos los alumnos.',
        `<div style="display:flex;gap:10px"><a class="btn btn-ghost btn-sm" href="#/modulos">${I.back} Módulos</a>
         <button class="btn btn-primary btn-sm" id="addScene">${I.plus} Nueva lección</button></div>`) +
        (ch.scenes.length ? `<div id="scList" style="display:flex;flex-direction:column;gap:10px">
          ${ch.scenes.map((s, i) => `
          <div class="module-card" draggable="true" data-drag-id="${s.id}">
            <span style="color:var(--t3);cursor:grab;font-size:1.1rem" title="Arrastrar para reordenar">⠿</span>
            <span class="s-num" style="flex:none">${i + 1}</span>
            <div style="width:52px;height:38px;border-radius:8px;overflow:hidden;background:var(--surface-2);flex:none;display:grid;place-items:center;color:var(--t3)">
              ${I.play}
            </div>
            <div class="grow"><h5>${esc(s.title)}</h5><div class="meta">${esc(s.duration || 'Sin duración')} ${s.videoUrl ? '· video ✓' : '· sin video'}</div></div>
            <div class="row-actions">
              <span class="unlock-badge">${I.lock} ${s.unlockDay ? `Día ${s.unlockDay}` : 'Día 0'}</span>
              ${statusBadge(s.status)}
              ${s.videoUrl && s.videoUrl.includes('/storage/v1/object/public/content/') ? `<button class="icon-btn" style="width:32px;height:32px;color:var(--gold)" data-migrate-video="${s.id}" data-tip="Video sin proteger — migrar a privado">${I.shield}</button>` : ''}
              <button class="icon-btn" style="width:32px;height:32px" data-edit-sc="${s.id}" data-tip="Editar">${I.edit}</button>
              <button class="icon-btn" style="width:32px;height:32px" data-del-sc="${s.id}" data-tip="Eliminar">${I.trash}</button>
            </div>
          </div>`).join('')}
        </div>` : emptyState('Sin lecciones', 'Agrega la primera lección con "Nueva lección".'));

      $('#addScene').addEventListener('click', () => openSceneModal(ch.id, null));
      $$('[data-edit-sc]').forEach(b => b.addEventListener('click', () => openSceneModal(ch.id, ch.scenes.find(x => x.id === b.dataset.editSc))));
      $$('[data-del-sc]').forEach(b => b.addEventListener('click', () => confirmModal('Eliminar lección', 'Esta acción no se puede deshacer. Se borrarán también el video, la miniatura y los archivos adjuntos.', async () => {
        await Store.adminDeleteScene(ch.scenes.find(x => x.id === b.dataset.delSc)); await refresh(() => vModulos(chId));
      })));
      $$('[data-migrate-video]').forEach(b => b.addEventListener('click', async () => {
        b.disabled = true;
        try { await Store.adminMigrateSceneVideo(b.dataset.migrateVideo); toast('Video protegido correctamente'); await refresh(() => vModulos(chId)); }
        catch (e) { toast('No se pudo migrar: ' + (e.message || ''), true); b.disabled = false; }
      }));
      const scList = $('#scList');
      if (scList) enableDragReorder(scList, async ids => { await Store.adminReorder('scenes', ids); await refresh(() => vModulos(chId)); });
      return;
    }

    view().innerHTML = head('Contenido', 'Módulos', 'Arrastra para reordenar. Solo el contenido "Publicado" lo ven los alumnos.',
      `<div style="display:flex;gap:10px;flex-wrap:wrap">
         <a class="btn btn-ghost btn-sm" href="#/modulos/kanban">${I.modules} Vista Kanban</a>
         <a class="btn btn-ghost btn-sm" href="#/modulos/calendario">${I.calendar} Calendario 30 días</a>
         <button class="btn btn-primary btn-sm" id="addCh">${I.plus} Nuevo módulo</button>
       </div>`) +
      (chapters.length ? `<div id="chList" style="display:flex;flex-direction:column;gap:10px">
        ${chapters.map(c => `
        <div class="module-card" draggable="true" data-drag-id="${c.id}">
          <span style="color:var(--t3);cursor:grab;font-size:1.1rem" title="Arrastrar para reordenar">⠿</span>
          <div style="width:52px;height:38px;border-radius:8px;overflow:hidden;background:${c.color || 'var(--surface-2)'};flex:none;display:grid;place-items:center;color:var(--t3)">
            ${c.cover ? `<img src="${esc(c.cover)}" alt="" loading="lazy" decoding="async" style="width:100%;height:100%;object-fit:cover">` : I.modules}
          </div>
          <div class="grow"><h5>${c.num}. ${esc(c.title)}</h5><div class="meta">${c.scenes.length} lección${c.scenes.length === 1 ? '' : 'es'}</div></div>
          <div class="row-actions">
            <span class="unlock-badge">${I.lock} ${c.unlockDay ? `Día ${c.unlockDay}` : 'Día 0'}</span>
            ${statusBadge(c.status)}
            <a class="btn btn-ghost btn-sm" href="#/modulos/${c.id}">Lecciones ${I.arrow}</a>
            <button class="icon-btn" style="width:32px;height:32px" data-edit-ch="${c.id}" data-tip="Editar">${I.edit}</button>
            <button class="icon-btn" style="width:32px;height:32px" data-del-ch="${c.id}" data-tip="Eliminar">${I.trash}</button>
          </div>
        </div>`).join('')}
      </div>` : emptyState('Sin módulos', 'Crea el primer módulo del programa.'));

    $('#addCh').addEventListener('click', () => openChapterModal(null));
    $$('[data-edit-ch]').forEach(b => b.addEventListener('click', () => openChapterModal(chapters.find(x => x.id === b.dataset.editCh))));
    $$('[data-del-ch]').forEach(b => b.addEventListener('click', () => confirmModal('Eliminar módulo', 'Se eliminará junto con todas sus lecciones (video, miniaturas y archivos incluidos). Esta acción no se puede deshacer.', async () => {
      const ch = chapters.find(x => x.id === b.dataset.delCh);
      const sceneUrls = (ch?.scenes || []).flatMap(s => [s.thumb, s.videoUrl, ...(s.files || []).map(f => f.url)]);
      await Store.adminDeleteChapter(b.dataset.delCh, [ch?.cover, ...sceneUrls]); await refresh(() => vModulos());
    })));
    const chList = $('#chList');
    if (chList) enableDragReorder(chList, async ids => { await Store.adminReorderChapters(ids); await refresh(() => vModulos()); });
  }

  /* ── Kanban de módulos y lecciones: helpers compartidos ── */
  const findSceneAnywhere = id => { for (const c of Store.db.chapters) { const s = c.scenes.find(x => x.id === id); if (s) return { s, chapter: c }; } return null; };

  /* Indicador discreto "Guardando… / Guardado ✓" — sustituye a un botón
     "Guardar cambios": toda acción del Kanban se persiste sola. */
  function kbShowSaving() {
    const el = $('#kbSaveInd'); if (!el) return;
    el.classList.remove('saved'); el.classList.add('show');
    el.querySelector('.txt').textContent = 'Guardando…';
  }
  function kbShowSaved() {
    const el = $('#kbSaveInd'); if (!el) return;
    el.classList.add('show', 'saved');
    el.querySelector('.txt').textContent = 'Guardado ✓';
    setTimeout(() => el.classList.remove('show'), 1800);
  }
  /* Barra flotante "Lección movida a X · Deshacer" — vive fuera de #view
     (como el toast) para sobrevivir al re-render de la propia acción. */
  let kbUndoTimer = null;
  function kbShowUndo(message, onUndo) {
    let wrap = $('.kb-undo-wrap');
    if (!wrap) { wrap = document.createElement('div'); wrap.className = 'kb-undo-wrap'; document.body.appendChild(wrap); }
    clearTimeout(kbUndoTimer);
    wrap.innerHTML = `<div class="kb-undo-bar"><span>${esc(message)}</span><button id="kbUndoBtn">Deshacer</button></div>`;
    $('#kbUndoBtn', wrap).addEventListener('click', async () => {
      clearTimeout(kbUndoTimer); wrap.innerHTML = '';
      await onUndo();
    });
    kbUndoTimer = setTimeout(() => {
      const bar = wrap.querySelector('.kb-undo-bar');
      if (bar) { bar.classList.add('out'); setTimeout(() => { wrap.innerHTML = ''; }, 300); }
    }, 6000);
  }

  /* Tarjeta de lección: número, título, día y estado (publicado/oculto) —
     "no mostrar demasiada información". Las 3 acciones solo aparecen al
     pasar el cursor (o con foco de teclado); el grip ⠿ señala el arrastre. */
  function kanbanCardHTML(s, i) {
    return `<div class="kanban-card" draggable="true" data-drag-id="${s.id}" tabindex="0">
      <span class="kanban-card-handle" title="Arrastrar para mover">⠿</span>
      <span class="kanban-card-num">${String(i + 1).padStart(2, '0')}</span>
      <div class="kanban-card-body">
        <div class="kanban-card-title">${esc(s.title)}</div>
        <div class="kanban-card-sub">
          <span>Día ${s.unlockDay || 0}</span>
          <span class="kb-dot ${s.status === 'published' ? 'ok' : 'off'}"></span>
          <span>${s.status === 'published' ? 'Publicado' : 'Oculto'}</span>
        </div>
      </div>
      <div class="kanban-card-actions">
        <button class="icon-btn" data-kb-edit="${s.id}" data-tip="Editar">${I.edit}</button>
        <button class="icon-btn" data-kb-toggle="${s.id}" data-tip="${s.status === 'published' ? 'Ocultar' : 'Mostrar'}">${s.status === 'published' ? I.eyeOff : I.eye}</button>
        <button class="icon-btn" data-kb-del="${s.id}" data-tip="Eliminar">${I.trash}</button>
      </div>
    </div>`;
  }

  /* Menú "⋯" de una columna/módulo. */
  function colMenuHTML(c) {
    const chapters = Store.db.chapters;
    const idx = chapters.findIndex(x => x.id === c.id);
    const isFirst = idx <= 0, isLast = idx === -1 || idx >= chapters.length - 1;
    return `<div class="kb-col-menu" data-col-menu-panel="${c.id}">
      <button data-col-edit="${c.id}">${I.edit} Editar módulo</button>
      <button data-col-add="${c.id}">${I.plus} Agregar lección</button>
      <button data-col-toggle="${c.id}">${c.status === 'published' ? I.eyeOff : I.eye} ${c.status === 'published' ? 'Ocultar módulo' : 'Mostrar módulo'}</button>
      <hr>
      <button data-col-up="${c.id}" ${isFirst ? 'disabled' : ''}>${I.chevronUp} Mover arriba</button>
      <button data-col-down="${c.id}" ${isLast ? 'disabled' : ''}>${I.chevronDown} Mover abajo</button>
      <hr>
      <button class="danger" data-col-del="${c.id}">${I.trash} Eliminar módulo</button>
    </div>`;
  }

  /* Columna del Kanban (desktop): número de módulo muy visible + menú. */
  function kanbanColHTML(c) {
    const pub = c.scenes.filter(s => s.status === 'published').length;
    return `<div class="kanban-col" data-col="${c.id}">
      <div class="kanban-col-accent" style="background:${esc(c.color || '#E50914')}"></div>
      <div class="kanban-col-head">
        <span class="kanban-col-num">${String(c.num).padStart(2, '0')}</span>
        <div class="kanban-col-titles">
          <h4>${esc(c.title)}</h4>
          <span class="kanban-col-count">${c.scenes.length} lección${c.scenes.length === 1 ? '' : 'es'} · ${pub} publicada${pub === 1 ? '' : 's'}</span>
        </div>
        <button class="kanban-col-menu-btn" data-col-menu-btn="${c.id}" data-tip="Más opciones">${I.dots}</button>
        ${colMenuHTML(c)}
      </div>
      <div class="kanban-col-body" data-chapter-col="${c.id}">
        ${c.scenes.map((s, i) => kanbanCardHTML(s, i)).join('')}
      </div>
      <button class="kanban-add-btn" data-add-scene="${c.id}">${I.plus} Nueva lección</button>
    </div>`;
  }

  /* Fila de módulo (móvil): número + título + conteo + "Abrir". */
  function mobileModRowHTML(c) {
    return `<a class="kb-mod-row" href="#/modulos/kanban/${c.id}">
      <span class="kb-mod-row-accent" style="background:${esc(c.color || '#E50914')}"></span>
      <span class="kb-mod-row-num">${String(c.num).padStart(2, '0')}</span>
      <div class="kb-mod-row-info"><h4>${esc(c.title)}</h4><span>${c.scenes.length} lección${c.scenes.length === 1 ? '' : 'es'}</span></div>
      ${statusBadge(c.status)}
    </a>`;
  }

  /* Fila de lección (móvil, dentro de un módulo abierto): sin drag nativo
     (poco fiable en táctil entre navegadores) — botones ↑↓ 100% confiables,
     sin scroll horizontal y sin necesitar zoom. */
  function mobileRowHTML(s, i, total) {
    return `<div class="kb-mrow">
      <span class="kb-mrow-num">${String(i + 1).padStart(2, '0')}</span>
      <div class="kb-mrow-body">
        <div class="kb-mrow-title">${esc(s.title)}</div>
        <div class="kb-mrow-sub"><span>Día ${s.unlockDay || 0}</span><span class="kb-dot ${s.status === 'published' ? 'ok' : 'off'}"></span><span>${s.status === 'published' ? 'Publicado' : 'Oculto'}</span></div>
      </div>
      <div class="kb-mrow-moves">
        <button data-mrow-up="${s.id}" ${i === 0 ? 'disabled' : ''} data-tip="Subir">${I.chevronUp}</button>
        <button data-mrow-down="${s.id}" ${i === total - 1 ? 'disabled' : ''} data-tip="Bajar">${I.chevronDown}</button>
      </div>
      <button class="icon-btn" style="width:32px;height:32px" data-mrow-edit="${s.id}" data-tip="Editar">${I.edit}</button>
    </div>`;
  }

  async function mobileMoveScene(chapter, sceneId, dir) {
    const ids = chapter.scenes.map(s => s.id);
    const idx = ids.indexOf(sceneId), j = idx + dir;
    if (idx === -1 || j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    await Store.adminReorder('scenes', ids);
    await refresh(() => vModulosKanban(chapter.id));
  }

  /* Abre un selector rápido de módulo (si hay más de uno) y luego el modal
     de nueva lección — usado por el botón global "Crear lección". */
  function pickChapterThenAddScene() {
    const chapters = Store.db.chapters;
    if (!chapters.length) return toast('Crea primero un módulo', true);
    if (chapters.length === 1) return openSceneModal(chapters[0].id, null);
    const ov = modal('¿En qué módulo?', chapters.map(c =>
      `<button class="btn btn-ghost btn-block" style="justify-content:flex-start;margin-bottom:8px" data-pick-ch="${c.id}">${c.num}. ${esc(c.title)}</button>`
    ).join(''));
    $$('[data-pick-ch]', ov).forEach(b => b.addEventListener('click', () => { closeModal(); openSceneModal(b.dataset.pickCh, null); }));
  }

  async function moveChapterOrder(id, dir) {
    const chapters = Store.db.chapters;
    const idx = chapters.findIndex(c => c.id === id), j = idx + dir;
    if (idx === -1 || j < 0 || j >= chapters.length) return;
    const ids = chapters.map(c => c.id);
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    await Store.adminReorderChapters(ids);
    await refresh(() => vModulosKanban());
  }

  /* Eliminar módulo: si no tiene lecciones, confirmación simple (igual que
     antes). Si tiene, exige una decisión explícita — mover todas a otro
     módulo, o eliminarlas también — nunca las borra en silencio. */
  function confirmDeleteChapter(id) {
    const c = Store.db.chapters.find(x => x.id === id);
    if (!c) return;
    if (!c.scenes.length) {
      confirmModal('Eliminar módulo', 'Esta acción no se puede deshacer.', async () => {
        await Store.adminDeleteChapter(id, [c.cover]); await refresh(() => vModulosKanban());
      });
      return;
    }
    const others = Store.db.chapters.filter(x => x.id !== id);
    const ov = modal('¿Qué hacer con sus lecciones?', `
      <p style="color:var(--t3);font-size:.9rem;margin-bottom:16px">"${esc(c.title)}" tiene ${c.scenes.length} lección${c.scenes.length === 1 ? '' : 'es'}. Elige qué pasa con ellas antes de eliminar el módulo.</p>
      ${others.length ? `<div class="field"><label>Mover todas a</label><select class="select" id="delMoveTo"><option value="">— Elegir módulo —</option>${others.map(o => `<option value="${o.id}">${o.num}. ${esc(o.title)}</option>`).join('')}</select></div>
      <button class="btn btn-primary btn-block" id="delMoveBtn" style="margin-top:10px">Mover lecciones y eliminar módulo</button>` : ''}
      <button class="btn btn-danger btn-block" id="delAllBtn" style="margin-top:10px">Eliminar módulo y sus ${c.scenes.length} lecciones</button>
    `);
    const moveBtn = $('#delMoveBtn', ov);
    if (moveBtn) moveBtn.addEventListener('click', async () => {
      const target = $('#delMoveTo', ov).value;
      if (!target) return toast('Elige un módulo destino', true);
      moveBtn.disabled = true; moveBtn.textContent = 'Moviendo…';
      try {
        await Store.adminMoveAllScenes(id, target);
        await Store.adminDeleteChapter(id, [c.cover]);
        closeModal(); toast('Lecciones movidas y módulo eliminado'); await refresh(() => vModulosKanban());
      } catch (e) { toast('No se pudo completar: ' + (e.message || ''), true); moveBtn.disabled = false; moveBtn.textContent = 'Mover lecciones y eliminar módulo'; }
    });
    $('#delAllBtn', ov).addEventListener('click', () => {
      confirmModal('¿Eliminar todo?', `Se eliminarán también las ${c.scenes.length} lecciones (video, miniaturas y archivos incluidos). Esta acción no se puede deshacer.`, async () => {
        for (const s of c.scenes) await Store.adminDeleteScene(s);
        await Store.adminDeleteChapter(id, [c.cover]);
        toast('Módulo y lecciones eliminados'); await refresh(() => vModulosKanban());
      });
    });
  }

  /* Conecta todos los controles del Kanban (compartido por desktop/móvil). */
  function bindKanbanHandlers() {
    $('#kbAddCh')?.addEventListener('click', e => { e.preventDefault(); openChapterModal(null); });
    $('#kbAddSc')?.addEventListener('click', () => pickChapterThenAddScene());
    $('#kbCompactChk')?.addEventListener('change', e => {
      localStorage.setItem('kbCompact', e.target.checked ? '1' : '0');
      $('#kbBoard')?.classList.toggle('compact', e.target.checked);
    });

    $$('[data-add-scene]').forEach(b => b.addEventListener('click', () => openSceneModal(b.dataset.addScene, null)));
    $$('[data-kb-edit]').forEach(b => b.addEventListener('click', () => {
      const found = findSceneAnywhere(b.dataset.kbEdit); if (found) openSceneModal(found.chapter.id, found.s);
    }));
    $$('[data-kb-del]').forEach(b => b.addEventListener('click', () => confirmModal('Eliminar lección', 'Esta acción no se puede deshacer. Se borrarán también el video, la miniatura y los archivos adjuntos.', async () => {
      const found = findSceneAnywhere(b.dataset.kbDel); if (found) await Store.adminDeleteScene(found.s);
      await refresh(() => vModulosKanban());
    })));
    $$('[data-kb-toggle]').forEach(b => b.addEventListener('click', async () => {
      const found = findSceneAnywhere(b.dataset.kbToggle); if (!found) return;
      b.disabled = true;
      try {
        await Store.adminAddScene(found.chapter.id, { ...found.s, status: found.s.status === 'published' ? 'hidden' : 'published' });
        await refresh(() => vModulosKanban());
      } catch (e) { toast('No se pudo actualizar: ' + (e.message || ''), true); b.disabled = false; }
    }));

    $$('[data-col-menu-btn]').forEach(b => b.addEventListener('click', e => {
      e.stopPropagation();
      const panel = $(`[data-col-menu-panel="${b.dataset.colMenuBtn}"]`);
      const wasOpen = panel.classList.contains('open');
      $$('.kb-col-menu.open').forEach(m => m.classList.remove('open'));
      $$('.kanban-col-menu-btn.open').forEach(x => x.classList.remove('open'));
      if (!wasOpen) { panel.classList.add('open'); b.classList.add('open'); }
    }));
    $$('[data-col-edit]').forEach(b => b.addEventListener('click', () => openChapterModal(Store.db.chapters.find(c => c.id === b.dataset.colEdit))));
    $$('[data-col-add]').forEach(b => b.addEventListener('click', () => openSceneModal(b.dataset.colAdd, null)));
    $$('[data-col-toggle]').forEach(b => b.addEventListener('click', async () => {
      const c = Store.db.chapters.find(x => x.id === b.dataset.colToggle); if (!c) return;
      try {
        await Store.adminUpsert('chapters', { ...c, status: c.status === 'published' ? 'hidden' : 'published' });
        toast(c.status === 'published' ? 'Módulo ocultado' : 'Módulo publicado');
        await refresh(() => vModulosKanban());
      } catch (e) { toast('No se pudo actualizar: ' + (e.message || ''), true); }
    }));
    $$('[data-col-up]').forEach(b => b.addEventListener('click', () => moveChapterOrder(b.dataset.colUp, -1)));
    $$('[data-col-down]').forEach(b => b.addEventListener('click', () => moveChapterOrder(b.dataset.colDown, 1)));
    $$('[data-col-del]').forEach(b => b.addEventListener('click', () => confirmDeleteChapter(b.dataset.colDel)));

    $$('[data-mrow-edit]').forEach(b => b.addEventListener('click', () => {
      const found = findSceneAnywhere(b.dataset.mrowEdit); if (found) openSceneModal(found.chapter.id, found.s);
    }));
    $$('[data-mrow-up]').forEach(b => b.addEventListener('click', () => { const f = findSceneAnywhere(b.dataset.mrowUp); if (f) mobileMoveScene(f.chapter, b.dataset.mrowUp, -1); }));
    $$('[data-mrow-down]').forEach(b => b.addEventListener('click', () => { const f = findSceneAnywhere(b.dataset.mrowDown); if (f) mobileMoveScene(f.chapter, b.dataset.mrowDown, 1); }));

    const boardCols = $$('.kanban-col-body');
    if (boardCols.length) enableKanbanDrag(boardCols, async move => {
      const { sceneId, moved, targetChapterId } = move;
      const found = findSceneAnywhere(sceneId);
      if (!found) return;
      /* Estado previo al movimiento (para poder deshacerlo con exactitud). */
      const beforeChapterId = found.chapter.id;
      const beforeSourceIds = found.chapter.scenes.map(s => s.id);
      const beforeOtherIds = moved ? (Store.db.chapters.find(c => c.id === targetChapterId)?.scenes.map(s => s.id) || []) : null;
      const targetTitle = moved ? (Store.db.chapters.find(c => c.id === targetChapterId)?.title || 'otro módulo') : '';

      kbShowSaving();
      try { await Store.adminMoveScene(move); }
      catch (e) { toast('No se pudo mover: ' + (e.message || ''), true); return; }
      await refresh(() => vModulosKanban());
      kbShowSaved();

      if (moved) {
        kbShowUndo(`Lección movida a ${targetTitle}`, async () => {
          kbShowSaving();
          try { await Store.adminMoveScene({ sceneId, moved: true, targetChapterId: beforeChapterId, targetIds: beforeSourceIds, sourceIds: beforeOtherIds }); }
          catch (e) { toast('No se pudo deshacer: ' + (e.message || ''), true); return; }
          await refresh(() => vModulosKanban());
          kbShowSaved();
        });
      }
    });
  }

  /* Vista Kanban (desktop, ≥960px): grid que se auto-acomoda — nunca scroll
     horizontal ni scroll interno por columna. El tablero simplemente crece
     en filas nuevas si hay muchos módulos (ver .kanban-board en el CSS). */
  function vModulosKanban(mobileArg) {
    const chapters = Store.db.chapters;

    if (isMobileKanban()) {
      const open = mobileArg ? chapters.find(c => c.id === mobileArg) : null;
      if (open) {
        view().innerHTML = head('Contenido', 'Módulos y lecciones', '', '') +
          `<a class="kb-mobile-back" href="#/modulos/kanban">${I.back} Todos los módulos</a>` +
          `<div class="kanban-col-head" style="padding:0 0 18px">
             <span class="kanban-col-num">${String(open.num).padStart(2, '0')}</span>
             <div class="kanban-col-titles"><h4>${esc(open.title)}</h4><span class="kanban-col-count">${open.scenes.length} lección${open.scenes.length === 1 ? '' : 'es'}</span></div>
           </div>` +
          (open.scenes.length ? open.scenes.map((s, i) => mobileRowHTML(s, i, open.scenes.length)).join('') : emptyState('Sin lecciones', 'Agrega la primera lección.')) +
          `<button class="kanban-add-btn" id="kbMobAdd" style="margin-top:6px">${I.plus} Nueva lección</button>`;
        $('#kbMobAdd').addEventListener('click', () => openSceneModal(open.id, null));
        bindKanbanHandlers();
        return;
      }
    }

    const totalLessons = chapters.reduce((n, c) => n + c.scenes.length, 0);
    const published = chapters.reduce((n, c) => n + c.scenes.filter(s => s.status === 'published').length, 0);
    const hidden = totalLessons - published;
    const daysCount = new Set(chapters.flatMap(c => c.scenes.map(s => s.unlockDay || 0))).size;
    const compact = localStorage.getItem('kbCompact') === '1';

    const stats = `<div class="kb-stats">
        <div class="kb-stat"><b>${totalLessons}</b><span>Lecciones</span></div>
        <div class="kb-stat"><b>${chapters.length}</b><span>Módulos</span></div>
        <div class="kb-stat ok"><b>${published}</b><span>Publicadas</span></div>
        <div class="kb-stat muted"><b>${hidden}</b><span>Ocultas</span></div>
        <div class="kb-stat"><b>${daysCount}</b><span>Día${daysCount === 1 ? '' : 's'} programado${daysCount === 1 ? '' : 's'}</span></div>
      </div>`;

    if (isMobileKanban()) {
      view().innerHTML = head('Contenido', 'Módulos y lecciones', 'Organiza visualmente el contenido de tu formación.',
        `<div class="kb-toolbar" style="justify-content:flex-start">
           <a class="btn btn-ghost btn-sm" href="#/modulos/calendario">${I.calendar} Calendario</a>
           <button class="btn btn-primary btn-sm" id="kbAddCh">${I.plus} Crear módulo</button>
         </div>`) +
        stats +
        (chapters.length ? `<div class="kb-mobile-list">${chapters.map(mobileModRowHTML).join('')}</div>` : emptyState('Sin módulos', 'Crea tu primer módulo.'));
      bindKanbanHandlers();
      return;
    }

    view().innerHTML = head('Contenido', 'Módulos y lecciones', 'Organiza visualmente el contenido de tu formación.',
      `<div class="kb-toolbar">
         <span class="kb-save-indicator" id="kbSaveInd"><span class="dot"></span><span class="txt"></span></span>
         <label class="kb-compact-toggle"><input type="checkbox" id="kbCompactChk" ${compact ? 'checked' : ''}> Compacto</label>
         <div class="kb-view-toggle">
           <a class="active" href="#/modulos/kanban">${I.modules} Kanban</a>
           <a href="#/modulos/calendario">${I.calendar} Calendario</a>
         </div>
         <button class="btn btn-ghost btn-sm" id="kbAddCh">${I.plus} Crear módulo</button>
         <button class="btn btn-primary btn-sm" id="kbAddSc">${I.plus} Crear lección</button>
       </div>`) +
      stats +
      (chapters.length ? `<div class="kanban-board${compact ? ' compact' : ''}" id="kbBoard">
        ${chapters.map(kanbanColHTML).join('')}
      </div>` : emptyState('Sin módulos', 'Crea tu primer módulo con "Crear módulo".'));

    bindKanbanHandlers();
  }

  /* Vista de calendario: un botón por día de desbloqueo (0..máx, mínimo 0-29)
     con marca si tiene contenido asignado; clic muestra qué lección(es) caen
     ese día, con acceso directo a editarlas. Solo lectura sobre los mismos
     datos del Kanban — no crea ningún concepto nuevo en la base de datos. */
  function vCalendario30() {
    const chapters = Store.db.chapters;
    const byDay = {};
    chapters.forEach(c => c.scenes.forEach(s => {
      const d = s.unlockDay || 0;
      (byDay[d] = byDay[d] || []).push({ ...s, chapterTitle: c.title, chapterId: c.id });
    }));
    const maxDay = Math.max(29, ...Object.keys(byDay).map(Number).filter(n => !isNaN(n)));
    const days = Array.from({ length: maxDay + 1 }, (_, d) => d);

    view().innerHTML = head('Contenido', 'Calendario de desbloqueo',
      'Un vistazo rápido a qué lección se desbloquea cada día del recorrido. Haz clic en un día para ver el detalle.',
      `<a class="btn btn-ghost btn-sm" href="#/modulos/kanban">${I.back} Kanban</a>`) +
      `<div class="cal30-grid">
        ${days.map(d => `<button class="cal30-day${(byDay[d] || []).length ? ' has-content' : ''}" data-day="${d}">
          <span class="cal30-day-num">Día ${String(d).padStart(2, '0')}</span>
          ${(byDay[d] || []).length ? `<span class="cal30-day-check">${I.check}</span>` : ''}
        </button>`).join('')}
      </div>
      <div id="cal30Detail" style="margin-top:26px"></div>`;

    function showDay(d, btn) {
      $$('[data-day]').forEach(x => x.classList.toggle('active', x === btn));
      const list = byDay[d] || [];
      $('#cal30Detail').innerHTML = list.length
        ? `<h3 style="margin-bottom:14px">Día ${d}</h3><div style="display:flex;flex-direction:column;gap:10px">${list.map(s => `
            <div class="module-card">
              <div class="grow"><h5>${esc(s.title)}</h5><div class="meta">${esc(s.chapterTitle)}${s.duration ? ' · ' + esc(s.duration) : ''}</div></div>
              ${statusBadge(s.status)}
              <button class="btn btn-ghost btn-sm" data-cal-edit="${s.id}">Editar</button>
            </div>`).join('')}</div>`
        : emptyState('Sin contenido este día', 'Ninguna lección tiene asignado el día ' + d + ' todavía.');
      $$('[data-cal-edit]').forEach(b => b.addEventListener('click', () => {
        const s = list.find(x => x.id === b.dataset.calEdit); if (s) openSceneModal(s.chapterId, s);
      }));
    }
    $$('[data-day]').forEach(b => b.addEventListener('click', () => showDay(parseInt(b.dataset.day, 10), b)));
  }

  /* ══════════════ MASTERCLASS ══════════════ */
  function vMasterclass() {
    const list = Store.db.masterclasses;
    const fields = [
      { key: 'title', label: 'Título', required: true },
      { key: 'category', label: 'Categoría', ph: 'Mentalidad, Dinero…' },
      { key: 'videoUrl', label: 'URL del video', ph: 'https://youtu.be/…', required: true },
      { key: 'duration', label: 'Duración', ph: '45 min' },
      { key: 'date', label: 'Fecha', type: 'date' },
      { key: 'desc', label: 'Descripción', type: 'textarea' }
    ];
    const save = async d => { await Store.adminUpsert('masterclasses', d); await refresh(vMasterclass); toast('Masterclass guardada'); };
    view().innerHTML = head('Contenido', 'Masterclass', 'La biblioteca de sesiones especiales.',
      `<button class="btn btn-primary btn-sm" id="add">${I.plus} Nueva masterclass</button>`) +
      crudGrid({
        items: list,
        render: m => `
          <h5 style="font-size:.98rem;margin-bottom:4px">${esc(m.title)}</h5>
          <div class="meta">${esc(m.category || 'Sin categoría')}${m.date ? ' · ' + fmt.date(m.date) : ''}${m.duration ? ' · ' + esc(m.duration) : ''}</div>`,
        empty: { title: 'Biblioteca vacía', text: 'Publica la primera masterclass.' }
      });
    $('#add').addEventListener('click', () => formModal('Nueva masterclass', fields, null, save));
    bindCrud(list, m => formModal('Editar masterclass', fields, m, d => save({ ...m, ...d })), async id => { await Store.adminDelete('masterclasses', id, [list.find(x => x.id === id)?.thumb]); await refresh(vMasterclass); });
  }

  /* ══════════════ MENTORÍAS ══════════════ */
  /* Badge + texto de "tiempo restante" a partir del estado real calculado en
     Postgres (Store.mentorshipState, sobre ends_at/available_until) — nunca
     comparando solo contra la hora de inicio. Durante la hora de gracia se
     muestra "Finalizada hace Xm" en vez de "Vencida" para que el admin no lo
     confunda con una mentoría realmente terminada/oculta. */
  function mentoriaBadgeAndTime(m) {
    const state = Store.mentorshipState(m);
    if (state === 'upcoming') {
      const mins = Math.round((new Date(m.date) - Date.now()) / 60000);
      const time = mins < 60 ? `en ${mins} min` : mins < 1440 ? `en ${Math.round(mins / 60)} h` : fmt.date(m.date);
      return { badge: '<span class="badge badge--red">Próxima</span>', time: `Empieza ${time}` };
    }
    if (state === 'live') return { badge: '<span class="badge badge--ok">En vivo</span>', time: `Termina ${fmt.time(new Date(m.endsAt).getTime()).replace('hace', 'en')}` };
    if (state === 'grace') return { badge: '<span class="badge badge--gold">Gracia</span>', time: `Finalizada ${fmt.time(new Date(m.endsAt).getTime())}` };
    return { badge: '<span class="badge">Vencida</span>', time: `Terminó ${fmt.date(m.endsAt || m.date)}` };
  }
  function vMentorias() {
    const list = [...Store.db.mentorships].sort((a, b) => new Date(b.date) - new Date(a.date));
    const fields = [
      { key: 'title', label: 'Título', required: true, ph: 'Mentoría semanal — Viernes' },
      { key: 'date', label: 'Fecha y hora de inicio', type: 'datetime-local', required: true },
      { key: 'durationMinutes', label: 'Duración (minutos)', type: 'number', default: 60, ph: '60' },
      { key: 'zoom', label: 'Enlace de Zoom', ph: 'https://zoom.us/j/…' },
      { key: 'notes', label: 'Descripción (opcional)', type: 'textarea', ph: 'De qué trata esta sesión…' },
      { key: 'recordingUrl', label: 'Grabación (cuando exista)', ph: 'https://…' }
    ];
    const save = async d => { await Store.adminUpsert('mentorships', d); await refresh(vMentorias); toast('Mentoría guardada'); };
    view().innerHTML = head('En vivo', 'Mentorías', 'Programa las sesiones y agrega las grabaciones después.',
      `<button class="btn btn-primary btn-sm" id="add">${I.plus} Programar mentoría</button>`) +
      crudGrid({
        items: list,
        render: m => {
          const { badge, time } = mentoriaBadgeAndTime(m);
          return `
          <h5 style="font-size:.98rem;margin-bottom:6px">${esc(m.title)}</h5>
          <div class="meta">${fmt.dateTime(m.date)} — ${m.durationMinutes || 60} min</div>
          <div class="meta" style="margin-bottom:8px">${time}</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${badge}
            ${m.zoom ? '<span class="badge badge--ok">Zoom</span>' : ''}
            ${m.recordingUrl ? '<span class="badge badge--ok">Grabación</span>' : ''}
          </div>`;
        },
        empty: { title: 'Sin mentorías', text: 'Programa la primera sesión en vivo.' }
      });
    $('#add').addEventListener('click', () => formModal('Programar mentoría', fields, { durationMinutes: 60 }, save));
    bindCrud(list, m => formModal('Editar mentoría', fields, { ...m, date: fmt.isoToMxInput(m.date), durationMinutes: m.durationMinutes || 60 }, d => save({ ...m, ...d })), async id => { await Store.adminDelete('mentorships', id); await refresh(vMentorias); });
  }

  /* ══════════════ RECURSOS ══════════════ */
  const RES_TYPES = ['Libro', 'App', 'PDF', 'IA', 'Herramienta', 'Link', 'Video'];
  function openResourceModal(r) {
    let url = r?.url || '';
    const ov = modal(r ? 'Editar recurso' : 'Nuevo recurso', `
      <div class="field"><label>Título</label><input class="input" id="rTitle" value="${esc(r?.title || '')}" placeholder="Guía de hábitos"></div>
      <div class="field"><label>Tipo</label><select class="select" id="rType">${RES_TYPES.map(t => `<option ${r?.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="field"><label>Descripción breve</label><textarea class="textarea" id="rDesc" placeholder="De qué trata este recurso…">${esc(r?.desc || '')}</textarea></div>
      <div id="resUrlStatusWrap">${url && url.includes('/storage/v1/') ? `<p style="font-size:.78rem;color:var(--ok);margin-bottom:10px">✓ Archivo cargado</p>` : ''}</div>
      <div id="resFileFieldWrap"></div>
      <div class="field" style="margin-top:6px"><label>O pega una URL externa</label><input class="input" id="rUrl" value="${url && !url.includes('/storage/v1/') ? esc(url) : ''}" placeholder="https://…"></div>
      <button class="btn btn-primary btn-block" id="rSave" style="margin-top:14px">Guardar recurso</button>`);

    $('#resFileFieldWrap', ov).appendChild(fileUploadField(ov, {
      label: 'Subir archivo (PDF, ZIP, etc.)', accept: '*/*', folder: 'resources', hint: 'También puedes pegar una URL externa abajo.',
      onDone: uploadedUrl => { url = uploadedUrl; $('#rUrl', ov).value = ''; $('#resUrlStatusWrap', ov).innerHTML = `<p style="font-size:.78rem;color:var(--ok);margin-bottom:10px">✓ Archivo subido correctamente</p>`; }
    }));

    $('#rSave', ov).addEventListener('click', async () => {
      const title = $('#rTitle', ov).value.trim();
      if (!title) return toast('El título es obligatorio', true);
      const pastedUrl = $('#rUrl', ov).value.trim();
      if (pastedUrl) url = pastedUrl;
      const btn = $('#rSave', ov); btn.disabled = true; btn.textContent = 'Guardando…';
      try {
        await Store.adminUpsert('resources', { id: r?.id, title, type: $('#rType', ov).value, desc: $('#rDesc', ov).value.trim(), url });
        closeModal(); await refresh(vRecursos); toast('Recurso guardado');
      } catch (e) { console.error(e); toast('No se pudo guardar: ' + (e.message || ''), true); btn.disabled = false; btn.textContent = 'Guardar recurso'; }
    });
  }
  function vRecursos() {
    const list = Store.db.resources;
    view().innerHTML = head('Contenido', 'Recursos', 'La biblioteca de herramientas recomendadas.',
      `<button class="btn btn-primary btn-sm" id="add">${I.plus} Nuevo recurso</button>`) +
      crudGrid({
        items: list,
        render: r => `
          <h5 style="font-size:.98rem;margin-bottom:6px">${esc(r.title)}</h5>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <span class="badge">${esc(r.type)}</span>
            ${r.url ? '<span class="badge badge--ok">URL ✓</span>' : ''}
          </div>`,
        empty: { title: 'Biblioteca vacía', text: 'Agrega el primer recurso recomendado.' }
      });
    $('#add').addEventListener('click', () => openResourceModal(null));
    bindCrud(list, r => openResourceModal(r), async id => { await Store.adminDelete('resources', id, [list.find(x => x.id === id)?.url]); await refresh(vRecursos); });
  }

  /* ══════════════ COMUNIDAD ══════════════
     Chat y Testimonios se renderizan con las mismas funciones que usa
     app.html (compartidas en platform.js) — misma experiencia visual que
     el alumno, con las herramientas de moderación integradas en la
     tarjeta de usuario y en cada mensaje vía Store.effectiveAdmin(). */

  function vComunidad(tab) {
    tab = tab || 'general';
    const nav = COM_NAV.find(n => n.id === tab) || COM_NAV[0];
    view().innerHTML = head('Comunidad', 'Gestión de comunidad', 'Idéntica a la vista del alumno — con herramientas de moderación integradas.') + `
      <nav class="community-nav" aria-label="Categorías de la comunidad">
        ${COM_NAV.map(n => `<a class="cnav-item ${nav.id === n.id ? 'active' : ''}" href="#/comunidad/${n.id}">${n.icon}<span>${n.label}</span></a>`).join('')}
      </nav>
      <div id="cBody"></div>`;
    const body = $('#cBody');

    if (nav.kind === 'chat') renderChat(body, nav.id);
    else if (nav.kind === 'testimonios') renderTestimonials(body);
    else renderFaq(body);
  }

  /* ══════════════ USUARIOS ══════════════ */
  const USER_FILTERS = [
    { id: '',              label: 'Todos' },
    { id: 'activos',       label: 'Membresía activa' },
    { id: 'vencidos',      label: 'Membresía vencida' },
    { id: 'sin_memb',      label: 'Sin membresía' },
    { id: 'star',          label: 'Star' },
    { id: 'star_plus',     label: 'Star Plus' },
    { id: 'kings',         label: 'Kings' },
    { id: 'mentoria_1on1', label: 'Mentoría 1:1' },
    { id: 'correo_ok',     label: 'Correo confirmado' },
    { id: 'correo_pend',   label: 'Correo pendiente' }
  ];
  /* Panel único de gestión de un usuario. Cada acción va contra una RPC
     SECURITY DEFINER que revalida is_admin() en el servidor — el botón solo
     decide qué se ve, nunca qué se permite. */
  const MEMB_STATES = [['none', 'Sin membresía'], ['active', 'Activa'], ['past_due', 'Pago vencido'], ['canceled', 'Cancelada']];
  async function openUserManageModal(u, onChanged) {
    if (!u) return;
    const plans = await Store.membershipPlans();
    const isAdminAccount = u.role === 'admin';
    const ov = modal('Gestionar a ' + (u.name || 'usuario'), `
      <p style="font-size:.84rem;color:var(--t2);margin-bottom:4px"><b>Correo:</b> ${esc(u.email || '—')}</p>
      <p style="font-size:.84rem;color:var(--t2);margin-bottom:16px"><b>Miembro desde:</b> ${fmt.date(u.joined_at)}</p>

      <div class="field"><label>Nombre</label>
        <div style="display:flex;gap:8px">
          <input class="input" id="umName" value="${esc(u.name || '')}" style="flex:1">
          <button class="btn btn-ghost btn-sm" id="umNameSave">Guardar</button>
        </div>
      </div>

      <div class="grid grid-2" style="gap:12px">
        <div class="field"><label>Plan</label>
          <select class="select" id="umPlan">
            <option value="">— Sin plan —</option>
            ${plans.map(p => `<option value="${esc(p.slug)}" ${u.membership_plan === p.slug ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>Estado de membresía</label>
          <select class="select" id="umStatus">
            ${MEMB_STATES.map(([v, l]) => `<option value="${v}" ${(u.membership_status || 'none') === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </div>
      </div>
      <button class="btn btn-ghost btn-sm btn-block" id="umMembSave" style="margin-bottom:16px">Guardar membresía</button>

      <div class="field"><label>Rol</label>
        <div style="display:flex;gap:8px">
          <select class="select" id="umRole" style="flex:1" ${isAdminAccount ? '' : ''}>
            <option value="member" ${u.role !== 'admin' ? 'selected' : ''}>Miembro</option>
            <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Administrador</option>
          </select>
          <button class="btn btn-ghost btn-sm" id="umRoleSave">Aplicar</button>
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:8px;margin-top:6px">
        <button class="btn btn-ghost btn-sm" id="umDM">${I.send} Enviar mensaje privado</button>
        <button class="btn btn-ghost btn-sm" id="umHistory">${I.clock || I.calendar} Ver historial de actividad</button>
        ${!isAdminAccount ? `
        <button class="btn btn-ghost btn-sm" id="umReset">${I.back} Reiniciar progreso</button>
        <button class="btn btn-ghost btn-sm" id="umPurge">${I.trash} Eliminar de la comunidad</button>
        <button class="btn btn-ghost btn-sm" id="umDelete" style="color:#ff6b6b;border-color:var(--red-border)">${I.ban} Eliminar cuenta completa</button>` : ''}
      </div>`, { large: true });

    const done = (msg) => { toast(msg); closeModal(); if (onChanged) onChanged(); };

    $('#umNameSave', ov).addEventListener('click', async () => {
      const name = $('#umName', ov).value.trim();
      if (!name) return toast('El nombre no puede estar vacío', true);
      try { await Store.adminUpdateUserName(u.id, name); done('Nombre actualizado'); }
      catch (e) { toast('No se pudo actualizar: ' + (e.message || ''), true); }
    });

    $('#umMembSave', ov).addEventListener('click', async () => {
      try {
        await Store.adminSetMembership(u.id, $('#umPlan', ov).value || null, $('#umStatus', ov).value);
        done('Membresía actualizada');
      } catch (e) { toast('No se pudo actualizar: ' + (e.message || ''), true); }
    });

    $('#umRoleSave', ov).addEventListener('click', () => {
      const role = $('#umRole', ov).value;
      if (role === u.role) return toast('El rol no ha cambiado');
      confirmModal('Cambiar rol', role === 'admin'
        ? `${esc(u.name || 'Este usuario')} tendrá acceso completo al panel de administración.`
        : `${esc(u.name || 'Este usuario')} perderá el acceso de administrador.`, async () => {
        try { await Store.adminSetRole(u.id, role); done('Rol actualizado'); }
        catch (e) { toast('No se pudo cambiar el rol: ' + (e.message || ''), true); }
      });
    });

    $('#umDM', ov).addEventListener('click', () => { closeModal(); openDMThread(u.id); });

    $('#umHistory', ov).addEventListener('click', async () => {
      let items = [];
      try { items = await Store.adminUserHistory(u.id); }
      catch (e) { return toast('No se pudo cargar el historial', true); }
      closeModal();
      modal('Historial de ' + (u.name || 'usuario'), items.length
        ? `<div style="display:flex;flex-direction:column;gap:6px;max-height:60vh;overflow:auto">
            ${items.map(a => `<div class="row-item" style="border:1px solid var(--border)">
              <div class="grow"><h5 style="font-size:.84rem">${esc(a.text)}</h5>
              <div class="meta">${fmt.dateTime(new Date(a.ts).toISOString())}</div></div></div>`).join('')}
           </div>`
        : `<p style="font-size:.86rem;color:var(--t3);padding:10px 0">Este usuario aún no tiene actividad registrada.</p>`, { large: true });
    });

    const resetBtn = $('#umReset', ov);
    if (resetBtn) resetBtn.addEventListener('click', () => confirmModal('Reiniciar progreso',
      `Se borrará el avance, las notas y la actividad de ${esc(u.name || 'este usuario')}. Su cuenta, perfil y membresía NO se tocan. No se puede deshacer.`, async () => {
      try { await Store.adminResetProgress(u.id); done('Progreso reiniciado'); }
      catch (e) { toast('No se pudo reiniciar: ' + (e.message || ''), true); }
    }));

    const purgeBtn = $('#umPurge', ov);
    if (purgeBtn) purgeBtn.addEventListener('click', () => confirmModal('Eliminar de la comunidad',
      `Se borrarán los mensajes, testimonios y favoritos de comunidad de ${esc(u.name || 'este usuario')}. Su cuenta y progreso NO se ven afectados.`, async () => {
      try { await Store.adminPurgeUserCommunity(u.id); done('Contenido de comunidad eliminado'); }
      catch (e) { toast('No se pudo eliminar: ' + (e.message || ''), true); }
    }));

    const delBtn = $('#umDelete', ov);
    if (delBtn) delBtn.addEventListener('click', () => confirmModal('Eliminar cuenta completa',
      `Se borrará por completo la cuenta de ${esc(u.name || 'este usuario')} — perfil, progreso, comentarios, mensajes, favoritos, archivos y su acceso. El correo quedará libre para registrarse de nuevo. NO se puede deshacer.`, async () => {
      try { await Store.adminDeleteUser(u.id); done('Cuenta eliminada por completo'); }
      catch (e) { toast('No se pudo eliminar: ' + (e.message || ''), true); }
    }));
  }

  let usersChannel = null;
  async function vUsuarios() {
    view().innerHTML = head('Gestión', 'Usuarios', 'Miembros registrados en la plataforma.') + '<div class="spinner"></div>';
    // admin_users_full() une profiles + auth.users para incluir el estado real
    // de confirmación del correo, que el cliente no puede leer directamente.
    const { data, error } = await Store.sb.rpc('admin_users_full');
    if (error) { view().querySelector('.spinner')?.remove(); view().insertAdjacentHTML('beforeend', emptyState('Sin acceso', 'No se pudo cargar la lista de usuarios.')); return; }
    const rows = data || [];
    renderUsuarios(rows);

    /* Realtime: la lista se actualiza sola si otro admin cambia un usuario */
    if (usersChannel) { Store.sb.removeChannel(usersChannel); usersChannel = null; }
    usersChannel = Store.sb.channel('admin-users-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, async () => {
        if ((location.hash.replace(/^#\//, '') || '').split('/')[0] === 'usuarios') await vUsuarios();
      })
      .subscribe();
  }
  const MEMB_LABEL = { none: 'Sin membresía', active: 'Activa', past_due: 'Pago vencido', canceled: 'Cancelada' };
  const PLAN_LABEL = { star: 'Sala Star', star_plus: 'Sala Star Plus', kings: 'Sala Kings', mentoria_1on1: 'Mentoría 1:1' };

  function renderUsuarios(rows, q, activeFilter) {
    q = q || ''; activeFilter = activeFilter || '';
    const matchesFilter = u => {
      switch (activeFilter) {
        case 'activos': return u.membership_status === 'active';
        case 'vencidos': return u.membership_status === 'past_due' || u.membership_status === 'canceled';
        case 'sin_memb': return !u.membership_status || u.membership_status === 'none';
        case 'star': return u.membership_plan === 'star';
        case 'star_plus': return u.membership_plan === 'star_plus';
        case 'kings': return u.membership_plan === 'kings';
        case 'mentoria_1on1': return u.membership_plan === 'mentoria_1on1';
        case 'correo_ok': return !!u.email_confirmed;
        case 'correo_pend': return !u.email_confirmed;
        default: return true;
      }
    };
    const filtered = rows.filter(u => matchesFilter(u) &&
      (!q || [u.name, u.email, u.phone, u.expertise, u.membership_plan, u.membership_status,
              u.stripe_customer_id, u.stripe_subscription_id,
              u.joined_at ? fmt.date(u.joined_at) : ''].join(' ').toLowerCase().includes(q)));
    view().innerHTML = head('Gestión', 'Usuarios', `${rows.length} miembro${rows.length === 1 ? '' : 's'} registrado${rows.length === 1 ? '' : 's'}.`) + `
      <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center;margin-bottom:20px">
        <div class="search-box" style="flex:1;min-width:220px;max-width:340px">${I.search}<input class="input" id="userSearch" placeholder="Nombre, correo, plan, estado, fecha…" value="${esc(q)}"></div>
        <div class="chips" id="userChips">
          ${USER_FILTERS.map(f => `<button class="chip ${activeFilter === f.id ? 'active' : ''}" data-f="${f.id}">${f.label}</button>`).join('')}
        </div>
        <button class="btn btn-primary btn-sm" id="userManualAdd" style="margin-left:auto">+ Alta manual</button>
      </div>` +
      crudGrid({
        items: filtered,
        gridClass: 'grid-3',
        render: u => {
          const premium = u.membership_status === 'active';
          const membBadge = premium
            ? `<span class="badge badge--ok">Premium</span>`
            : (u.membership_status === 'past_due' ? '<span class="badge badge--gold">Pago vencido</span>'
              : u.membership_status === 'canceled' ? '<span class="badge">Cancelada</span>'
              : '<span class="badge">Sin membresía</span>');
          // Fila de dato compacta: etiqueta a la izquierda, valor a la derecha,
          // sin scroll horizontal (el valor hace ellipsis si no cabe).
          const kv = (k, v) => v ? `<div class="u-kv"><span>${k}</span><b title="${esc(v)}">${esc(v)}</b></div>` : '';
          return `
          <div style="display:flex;align-items:center;gap:12px;margin-bottom:12px">
            <span class="avatar avatar--red" style="width:40px;height:40px;font-size:.85rem;flex:none">${u.avatar_url ? `<img src="${esc(u.avatar_url)}" alt="" loading="lazy" decoding="async">` : fmt.initials(u.name)}</span>
            <div style="flex:1;min-width:0"><h5 style="font-size:.94rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(u.name || '—')}</h5><div class="meta" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(u.email || '—')}</div></div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">
            ${u.role === 'admin' ? '<span class="badge badge--gold">Admin</span>' : '<span class="badge">Miembro</span>'}
            ${membBadge}
            ${u.email_confirmed ? '<span class="badge badge--ok">Correo ✓</span>' : '<span class="badge badge--gold">Correo pendiente</span>'}
            ${premium && u.membership_source === 'manual' ? '<span class="badge">Alta manual</span>' : ''}
            ${u.cancel_at_period_end ? '<span class="badge badge--gold">Cancela pronto</span>' : ''}
            ${u.muted ? '<span class="badge">Silenciado</span>' : ''}
            ${u.community_suspended ? '<span class="badge">Suspendido</span>' : ''}
          </div>
          <div class="u-info">
            ${kv('Teléfono', u.phone)}
            ${kv('Expertise', u.expertise)}
            ${kv('Plan', premium || u.membership_plan ? (PLAN_LABEL[u.membership_plan] || u.membership_plan || '—') : '')}
            ${kv('Compra', u.membership_started_at ? fmt.date(u.membership_started_at) : '')}
            ${kv('Renovación', u.renewal_date ? fmt.date(u.renewal_date) : '')}
            ${u.cancel_at_period_end ? kv('Vence', u.membership_ends_at ? fmt.date(u.membership_ends_at) : '') : ''}
            <button class="btn btn-ghost btn-sm" data-detail-user="${u.id}" style="margin-top:8px;width:100%">Ver ficha de Stripe</button>
          </div>`;
        },
        actions: u => u.role === 'admin' ? `
          <span class="meta" style="margin-right:auto">Cuenta admin</span>
          <button class="icon-btn" style="width:32px;height:32px" data-manage-user="${u.id}" data-tip="Gestionar">${I.settings || I.user}</button>` : `
          <button class="icon-btn" style="width:32px;height:32px" data-manage-user="${u.id}" data-tip="Gestionar usuario">${I.user}</button>
          <button class="icon-btn ${u.muted ? 'on' : ''}" style="width:32px;height:32px" data-mute-user="${u.id}" data-tip="${u.muted ? 'Reactivar publicaciones' : 'Silenciar'}">${I.mute}</button>
          <button class="icon-btn ${u.community_suspended ? 'on' : ''}" style="width:32px;height:32px" data-suspend-user="${u.id}" data-tip="${u.community_suspended ? 'Reactivar en Comunidad' : 'Suspender de Comunidad'}">${I.ban}</button>
          <button class="icon-btn" style="width:32px;height:32px;color:#ff6b6b" data-delete-account="${u.id}" data-tip="Eliminar cuenta completa">${I.trash}</button>`,
        empty: { title: 'Sin resultados', text: 'Ningún usuario coincide con la búsqueda o el filtro.' }
      });
    $('#userSearch').addEventListener('input', e => renderUsuarios(rows, e.target.value.toLowerCase(), activeFilter));
    $$('#userChips .chip').forEach(c => c.addEventListener('click', () => renderUsuarios(rows, q, c.dataset.f)));
    const manualBtn = $('#userManualAdd');
    if (manualBtn) manualBtn.addEventListener('click', () => {
      formModal('Alta manual de miembro', [
        { key: 'name', label: 'Nombre completo', required: true, ph: 'Ej. Humberto Bale' },
        { key: 'email', label: 'Correo', type: 'email', required: true, ph: 'correo@ejemplo.com' },
        { key: 'password', label: 'Contraseña temporal', required: true, ph: 'Mínimo 6 caracteres' },
        { key: 'plan', label: 'Plan', type: 'select', options: ['star'], default: 'star' }
      ], {}, async d => {
        const res = await Store.adminCreateManualMember({ email: d.email, password: d.password, name: d.name, plan: d.plan || 'star' });
        toast('Miembro creado: ' + (res?.email || d.email) + ' (STAR activa, sin cobro)');
        await vUsuarios();
      });
    });
    $$('[data-manage-user]').forEach(b => b.addEventListener('click', () =>
      openUserManageModal(rows.find(x => x.id === b.dataset.manageUser), () => vUsuarios())));
    $$('[data-detail-user]').forEach(b => b.addEventListener('click', () => {
      const u = rows.find(x => x.id === b.dataset.detailUser);
      const line = (k, v) => `<p style="font-size:.85rem;color:var(--t2);margin-bottom:8px;word-break:break-all"><b style="color:var(--t1)">${k}:</b> ${esc(v || '—')}</p>`;
      modal('Ficha de ' + (u.name || 'usuario'), `
        ${line('Nombre completo', u.name)}
        ${line('Correo', u.email)}
        ${line('Estado del correo', u.email_confirmed ? 'Confirmado ✓' : 'Pendiente de confirmar')}
        ${line('Teléfono', u.phone)}
        ${line('Expertise', u.expertise)}
        ${line('Tipo de usuario', u.membership_status === 'active' ? 'Premium' : 'Cuenta gratuita')}
        ${line('Plan', PLAN_LABEL[u.membership_plan] || u.membership_plan)}
        ${line('Estado de la membresía', MEMB_LABEL[u.membership_status] || u.membership_status)}
        ${line('Estado del pago', u.membership_status === 'active' ? 'Al día' : (u.membership_status === 'past_due' ? 'Vencido' : (u.membership_status === 'canceled' ? 'Cancelado' : '—')))}
        ${line('Fecha de compra', u.membership_started_at ? fmt.date(u.membership_started_at) : null)}
        ${line('Próxima renovación', u.renewal_date ? fmt.date(u.renewal_date) : null)}
        ${u.cancel_at_period_end ? line('Cancela y vence el', u.membership_ends_at ? fmt.date(u.membership_ends_at) : null) : ''}
        ${line('Fecha de creación', u.created_at ? fmt.date(u.created_at) : (u.joined_at ? fmt.date(u.joined_at) : null))}
        ${line('Stripe Customer ID', u.stripe_customer_id)}
        ${line('Stripe Subscription ID', u.stripe_subscription_id)}`);
    }));
    $$('[data-mute-user]').forEach(b => b.addEventListener('click', () => {
      const u = rows.find(x => x.id === b.dataset.muteUser);
      const next = !u.muted;
      confirmModal(next ? 'Silenciar usuario' : 'Reactivar publicaciones', next ? 'No podrá publicar en Comunidad hasta que lo reactives.' : 'Podrá volver a publicar en Comunidad.', async () => {
        await Store.adminSetUserModeration(u.id, { muted: next, communitySuspended: u.community_suspended });
        u.muted = next; renderUsuarios(rows, q, activeFilter);
      });
    }));
    $$('[data-suspend-user]').forEach(b => b.addEventListener('click', () => {
      const u = rows.find(x => x.id === b.dataset.suspendUser);
      const next = !u.community_suspended;
      confirmModal(next ? 'Suspender de Comunidad' : 'Reactivar en Comunidad', next ? 'Perderá acceso a Comunidad (lectura y escritura). El resto de la plataforma sigue funcionando normal.' : 'Recupera el acceso completo a Comunidad.', async () => {
        await Store.adminSetUserModeration(u.id, { muted: u.muted, communitySuspended: next });
        u.community_suspended = next; renderUsuarios(rows, q, activeFilter);
      });
    }));
    $$('[data-delete-account]').forEach(b => b.addEventListener('click', () => {
      const u = rows.find(x => x.id === b.dataset.deleteAccount);
      confirmModal('Eliminar cuenta completa', `Esto es distinto de "Eliminar de la comunidad": se borrará por completo la cuenta de ${esc(u.name || 'este usuario')} — perfil, progreso, comentarios, mensajes, favoritos, archivos y su acceso de inicio de sesión. El correo quedará libre para registrarse de nuevo. NO se puede deshacer.`, async () => {
        try {
          await Store.adminDeleteUser(u.id);
          toast('Cuenta eliminada por completo');
          await vUsuarios();
        } catch (e) { toast('No se pudo eliminar: ' + (e.message || ''), true); }
      });
    }));
  }


  /* ══════════════ CONFIGURACIÓN ══════════════ */
  function vConfig() {
    view().innerHTML = head('Gestión', 'Configuración', 'Respaldo y seguridad.') + `
      <div class="grid grid-2">
        <div class="card">
          <div class="card-title"><h3>Respaldo de contenido</h3></div>
          <p style="font-size:.84rem;color:var(--t2);margin-bottom:16px">Exporta el contenido de la plataforma (capítulos, masterclass, recursos…) como JSON.</p>
          <button class="btn btn-ghost btn-sm" id="expBtn">${I.download} Exportar contenido</button>
        </div>
        <div class="card">
          <div class="card-title"><h3>Seguridad</h3></div>
          <p style="font-size:.84rem;color:var(--t2)">El acceso a este panel está protegido por autenticación real de Supabase: solo cuentas con rol <b>admin</b> pueden entrar. Las políticas RLS garantizan que ningún miembro pueda leer o modificar datos ajenos.</p>
        </div>
      </div>`;
    $('#expBtn').addEventListener('click', () => {
      const db = Store.db;
      const dump = { chapters: db.chapters, masterclasses: db.masterclasses, resources: db.resources, mentorships: db.mentorships, faqs: db.community.faqs };
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' }));
      a.download = `creatupelicula-contenido-${new Date().toISOString().slice(0, 10)}.json`;
      a.click(); URL.revokeObjectURL(a.href); toast('Respaldo descargado');
    });
  }

  /* ══════════════ BIBLIOTECA (sección pública independiente) ══════════════
     Clases gratuitas de YouTube gestionadas por el admin. Guardan en la tabla
     propia `library_classes` (no reutiliza módulos/recursos). La biblioteca la
     ven visitantes anónimos en /biblioteca; aquí se administra por completo. */
  const LIB_CATEGORIES = ['Mentalidad', 'Hábitos', 'Físico', 'Relaciones', 'Propósito', 'Disciplina', 'Mejor versión', 'Espiritualidad', 'Dinero'];
  const LIB_STAGES = [['', 'Fuera del camino'], ['1', '01 · Entender'], ['2', '02 · Reprogramar'], ['3', '03 · Romper el ciclo'], ['4', '04 · Construir'], ['5', '05 · Convertirte']];
  const LIB_SHOWCASE_CATS = [['', 'Fuera de Recursos'], ['Mentalidad', 'Mentalidad'], ['Físico', 'Físico'], ['Relaciones', 'Relaciones'], ['Espiritualidad', 'Espiritualidad'], ['Dinero', 'Dinero']];
  const libYtThumb = url => {
    const m = (url || '').match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/);
    return m ? `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg` : '';
  };
  const libStatusBadge = c => c.published ? '<span class="badge badge--ok">Publicada</span>' : '<span class="badge">Oculta</span>';

  function openLibraryModal(clase, onSaved) {
    let thumb = clase?.thumb_url || '';
    const ov = modal(clase ? 'Editar clase' : 'Nueva clase', `
      <div class="field"><label>Título</label><input class="input" id="lbTitle" value="${esc(clase?.title || '')}" placeholder="Reprograma tu mente"></div>
      <div class="field"><label>Enlace amigable (slug)</label><input class="input" id="lbSlug" value="${esc(clase?.slug || '')}" placeholder="reprograma-tu-mente"><p style="font-size:.74rem;color:var(--t3);margin-top:4px">Se autogenera del título. Aparece en la URL: /biblioteca/<b>tu-slug</b></p></div>
      <div class="grid grid-2" style="gap:14px">
        <div class="field"><label>Categoría</label><select class="select" id="lbCat">${LIB_CATEGORIES.map(c => `<option ${clase?.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
        <div class="field"><label>Duración</label><input class="input" id="lbDur" value="${esc(clase?.duration || '')}" placeholder="14 min"></div>
      </div>
      <div class="field"><label>URL de YouTube</label><input class="input" id="lbYt" value="${esc(clase?.youtube_url || '')}" placeholder="https://youtu.be/…"></div>
      <div class="field"><label>Video de Bunny (ID) — opcional</label><input class="input" id="lbBunny" value="${esc(clase?.bunny_video_id || '')}" placeholder="b9509533-6608-45d8-b16a-236ce976d737"><p style="font-size:.74rem;color:var(--t3);margin-top:4px">Para videos alojados en Bunny.net (p. ej. el <b>video de introducción</b>). Si pones un ID de Bunny se usa ese video en vez de YouTube. Cópialo del panel de Bunny (el GUID del video).</p></div>
      <div class="field"><label>Descripción corta</label><textarea class="textarea" id="lbDesc" placeholder="De qué trata esta clase…">${esc(clase?.description || '')}</textarea></div>
      <div class="field"><label>Aprendizajes principales (uno por línea)</label><textarea class="textarea" id="lbTake" placeholder="La mente crea la realidad que vives&#10;Los hábitos son consecuencia, no causa">${esc((clase?.takeaways || []).join('\n'))}</textarea></div>
      <div id="lbThumbPrev">${thumb ? `<img src="${esc(thumb)}" alt="" loading="lazy" decoding="async" style="width:100%;max-height:150px;object-fit:cover;border-radius:12px;margin-bottom:12px">` : ''}</div>
      <div id="lbThumbField"></div>
      <p style="font-size:.74rem;color:var(--t3);margin:-4px 0 12px">Miniatura personalizada opcional. Si la dejas vacía, se usa la de YouTube.</p>
      <div class="grid grid-2" style="gap:14px">
        <div class="field"><label>Etapa de "Tu camino"</label><select class="select" id="lbStage">${LIB_STAGES.map(([v, l]) => `<option value="${v}" ${String(clase?.stage ?? '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="field"><label>Esencial ("Empieza aquí")</label><select class="select" id="lbEss">${statusOptions(clase?.essential ? 'yes' : 'no', [['no', 'No'], ['yes', 'Sí']])}</select></div>
      </div>
      <div class="grid grid-2" style="gap:14px">
        <div class="field"><label>Estado</label><select class="select" id="lbStatus">${statusOptions(clase?.published ? 'published' : 'hidden', [['published', 'Publicada'], ['hidden', 'Oculta']])}</select></div>
        <div class="field"><label>Destacada</label><select class="select" id="lbFeat">${statusOptions(clase?.featured ? 'yes' : 'no', [['no', 'No'], ['yes', 'Sí']])}</select></div>
      </div>
      <div class="field"><label>Acceso</label><select class="select" id="lbAccess">${statusOptions((clase?.access === 'public') ? 'public' : 'lead', [['lead', 'Solo usuarios verificados (pide registro)'], ['public', 'Público (sin registro)']])}</select>
        <p style="font-size:.74rem;color:var(--t3);margin-top:4px">Los recursos <b>Solo verificados</b> muestran preview y piden el correo; el video no se entrega hasta verificar. El <b>video principal</b> debe ser Público. Nota: los preview de recursos bloqueados no usan la miniatura de YouTube (revelaría el video) — sube una miniatura propia arriba para una vista más atractiva.</p></div>
      <p style="font-size:.74rem;color:var(--t3);margin:16px 0 4px">Bloque curado "Recursos" (video principal + categorías, en /biblioteca)</p>
      <div class="grid grid-2" style="gap:14px">
        <div class="field"><label>Categoría de Recursos</label><select class="select" id="lbShCat">${LIB_SHOWCASE_CATS.map(([v, l]) => `<option value="${v}" ${(clase?.showcase_category || '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="field"><label>Orden en la categoría</label><input class="input" id="lbShOrder" type="number" min="1" value="${clase?.showcase_order ?? ''}" placeholder="1"></div>
      </div>
      <div class="field"><label>Video principal de Recursos</label><select class="select" id="lbMain">${statusOptions(clase?.is_main ? 'yes' : 'no', [['no', 'No'], ['yes', 'Sí (solo debe haber uno)']])}</select></div>
      <button class="btn btn-primary btn-block" id="lbSave" style="margin-top:8px">Guardar clase</button>`, { large: true });

    /* Autogenera el slug del título mientras el campo de slug esté vacío. */
    const slugEl = $('#lbSlug', ov), titleEl = $('#lbTitle', ov);
    let slugTouched = !!clase?.slug;
    slugEl.addEventListener('input', () => { slugTouched = true; });
    titleEl.addEventListener('input', () => { if (!slugTouched) slugEl.value = Store.slugify(titleEl.value); });

    $('#lbThumbField', ov).appendChild(fileUploadField(ov, {
      label: 'Miniatura (opcional)', accept: 'image/*', folder: 'library', hint: 'Imagen 16:9, JPG o PNG.',
      onDone: url => { thumb = url; $('#lbThumbPrev', ov).innerHTML = `<img src="${esc(url)}" alt="" loading="lazy" decoding="async" style="width:100%;max-height:150px;object-fit:cover;border-radius:12px;margin-bottom:12px">`; }
    }));

    $('#lbSave', ov).addEventListener('click', async () => {
      const title = titleEl.value.trim();
      if (!title) return toast('El título es obligatorio', true);
      const yt = $('#lbYt', ov).value.trim();
      const bunny = $('#lbBunny', ov).value.trim();
      if (!yt && !bunny) return toast('Pon una URL de YouTube o un ID de Bunny', true);
      const slug = (slugEl.value.trim() || Store.slugify(title));
      const btn = $('#lbSave', ov); btn.disabled = true; btn.textContent = 'Guardando…';
      try {
        await Store.adminUpsert('library', {
          id: clase?.id, title, slug,
          description: $('#lbDesc', ov).value.trim(),
          category: $('#lbCat', ov).value,
          youtubeUrl: yt,
          bunnyVideoId: bunny,
          duration: $('#lbDur', ov).value.trim(),
          takeaways: $('#lbTake', ov).value.split('\n').map(s => s.trim()).filter(Boolean),
          thumb,
          stage: $('#lbStage', ov).value ? parseInt($('#lbStage', ov).value, 10) : null,
          essential: $('#lbEss', ov).value === 'yes',
          featured: $('#lbFeat', ov).value === 'yes',
          published: $('#lbStatus', ov).value === 'published',
          access: $('#lbAccess', ov).value === 'public' ? 'public' : 'lead',
          isMain: $('#lbMain', ov).value === 'yes',
          showcaseCategory: $('#lbShCat', ov).value || null,
          showcaseOrder: $('#lbShOrder', ov).value ? parseInt($('#lbShOrder', ov).value, 10) : null,
          sort: clase ? clase.sort_order : Date.now() % 100000000
        });
        closeModal(); toast('Clase guardada'); if (onSaved) await onSaved();
      } catch (e) {
        console.error(e);
        const dup = /duplicate key|unique/i.test(e.message || '');
        toast(dup ? 'Ese enlace (slug) ya existe. Cámbialo.' : 'No se pudo guardar: ' + (e.message || ''), true);
        btn.disabled = false; btn.textContent = 'Guardar clase';
      }
    });
  }

  async function vBiblioteca() {
    view().innerHTML = head('Contenido', 'Biblioteca', 'Clases gratuitas de YouTube en <b>/biblioteca</b> (sección pública, fuera del área de alumnos). Arrastra para reordenar.',
      `<button class="btn btn-primary btn-sm" id="lbAdd">${I.plus} Nueva clase</button>`) +
      '<div id="lbList"><div class="spinner"></div></div>';
    $('#lbAdd').addEventListener('click', () => openLibraryModal(null, () => vBiblioteca()));

    let list = [];
    try { list = await Store.libraryAll(); }
    catch (e) { $('#lbList').innerHTML = emptyState('No se pudo cargar', 'Vuelve a intentarlo.'); return; }

    if (currentRoute() !== 'biblioteca') return; // el usuario ya navegó a otra ruta
    const cont = $('#lbList');
    cont.innerHTML = list.length ? `<div id="lbRows" style="display:flex;flex-direction:column;gap:10px">
      ${list.map((c, i) => {
        const th = c.thumb_url || libYtThumb(c.youtube_url);
        return `<div class="module-card" draggable="true" data-drag-id="${c.id}">
          <span style="color:var(--t3);cursor:grab;font-size:1.1rem" title="Arrastrar para reordenar">⠿</span>
          <span class="s-num" style="flex:none">${i + 1}</span>
          <div style="width:64px;height:40px;border-radius:8px;overflow:hidden;background:var(--surface-2);flex:none;display:grid;place-items:center;color:var(--t3)">
            ${th ? `<img src="${esc(th)}" alt="" loading="lazy" decoding="async" style="width:100%;height:100%;object-fit:cover">` : I.play}
          </div>
          <div class="grow"><h5>${esc(c.title)}</h5><div class="meta">${esc(c.category || 'Sin categoría')}${c.duration ? ' · ' + esc(c.duration) : ''}</div></div>
          <div class="row-actions">
            ${c.is_main ? '<span class="badge badge--red">Principal</span>' : ''}
            ${c.access === 'public' ? '<span class="badge badge--ok">Público</span>' : '<span class="badge badge--gold">Solo verificados</span>'}
            ${c.showcase_category ? `<span class="badge">Recursos · ${esc(c.showcase_category)}${c.showcase_order ? ' #' + c.showcase_order : ''}</span>` : ''}
            ${c.essential ? '<span class="badge badge--gold">Esencial</span>' : ''}
            ${c.stage ? `<span class="badge">Etapa ${c.stage}</span>` : ''}
            ${c.featured ? '<span class="badge badge--red">Destacada</span>' : ''}
            ${libStatusBadge(c)}
            <a class="btn btn-ghost btn-sm" href="/biblioteca/${esc(c.slug)}" target="_blank" rel="noopener" data-tip="Ver en la biblioteca">Ver ${I.arrow || ''}</a>
            <button class="icon-btn" style="width:32px;height:32px" data-edit-lb="${c.id}" data-tip="Editar">${I.edit}</button>
            <button class="icon-btn" style="width:32px;height:32px" data-del-lb="${c.id}" data-tip="Eliminar">${I.trash}</button>
          </div>
        </div>`;
      }).join('')}
    </div>` : emptyState('Biblioteca vacía', 'Publica la primera clase gratuita con "Nueva clase".');

    $$('[data-edit-lb]').forEach(b => b.addEventListener('click', () => openLibraryModal(list.find(x => x.id === b.dataset.editLb), () => vBiblioteca())));
    $$('[data-del-lb]').forEach(b => b.addEventListener('click', () => confirmModal('Eliminar clase', 'Se eliminará de la biblioteca pública. Esta acción no se puede deshacer.', async () => {
      const c = list.find(x => x.id === b.dataset.delLb);
      await Store.adminDelete('library_classes', b.dataset.delLb, [c?.thumb_url]); await vBiblioteca();
    })));
    const rows = $('#lbRows');
    if (rows) enableDragReorder(rows, async ids => { await Store.adminReorder('library_classes', ids); await vBiblioteca(); });
  }

  /* ══════════════ LEADS DE LA BIBLIOTECA GRATUITA ══════════════
     Contactos captados en /biblioteca (nombre + correo verificado). Sistema
     APARTE de las membresías STAR: aquí NO hay Stripe ni acceso premium — un
     lead verificado puede o no ser miembro. Se listan por la RPC
     admin_library_leads (la tabla es deny-all para clientes). */
  const leadBadge = l => {
    if (l.status === 'unsubscribed') return '<span class="badge">Baja</span>';
    if (l.email_verified) return '<span class="badge badge--ok">Correo verificado</span>';
    if (l.status === 'verified') return '<span class="badge badge--ok">Verificado</span>';
    // 'registered' (o pendiente heredado): correo capturado, con acceso, sin verificación real.
    return '<span class="badge badge--gold">Registrado</span>';
  };
  const leadDate = d => d ? new Date(d).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  const isoFlag = iso => (iso && iso.length === 2) ? String.fromCodePoint(...iso.toUpperCase().split('').map(c => 127397 + c.charCodeAt(0))) : '';

  async function vLeads() {
    view().innerHTML = head('Gestión', 'Leads', 'Contactos de la <b>biblioteca gratuita</b> (captación de correos). Independiente de las membresías STAR — para enviar reflexiones y recursos.',
      '') + '<div id="ldList"><div class="spinner"></div></div>';

    let list = [];
    try { list = await Store.libraryLeads(); }
    catch (e) { $('#ldList').innerHTML = emptyState('No se pudo cargar', 'Vuelve a intentarlo.'); return; }
    if (currentRoute() !== 'leads') return;

    const verified = list.filter(l => l.status === 'verified').length;
    const pending = list.filter(l => l.status === 'pending_verification').length;
    const unsub = list.filter(l => l.status === 'unsubscribed').length;

    const cont = $('#ldList');
    if (!list.length) { cont.innerHTML = emptyState('Aún no hay leads', 'Cuando alguien se registre en la biblioteca gratuita, aparecerá aquí.'); return; }

    cont.innerHTML = `
      <div class="grid grid-3" style="gap:12px;margin-bottom:18px">
        <div class="card" style="padding:16px"><div class="meta">Verificados</div><h3 style="font-size:1.6rem">${verified}</h3></div>
        <div class="card" style="padding:16px"><div class="meta">Pendientes</div><h3 style="font-size:1.6rem">${pending}</h3></div>
        <div class="card" style="padding:16px"><div class="meta">Bajas</div><h3 style="font-size:1.6rem">${unsub}</h3></div>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">
        ${list.map(l => `
          <div class="row-item" style="border:1px solid var(--border);background:var(--surface);flex-wrap:wrap;gap:10px">
            <div class="grow" style="min-width:220px">
              <h5>${esc(l.name || '—')}</h5>
              <div class="meta">${esc(l.email)}</div>
              <div class="meta">${l.country ? (isoFlag(l.country_iso) + ' ' + esc(l.country)) : ''}${l.full_phone ? ' · ' + esc(l.full_phone) : ''}</div>
            </div>
            <div class="row-actions" style="gap:8px">
              ${l.consent_marketing ? '<span class="badge">Consintió correos</span>' : '<span class="badge" style="opacity:.6">Sin consentimiento</span>'}
              ${leadBadge(l)}
              <span class="meta" style="min-width:150px;text-align:right">Alta: ${leadDate(l.created_at)}${l.verified_at ? ' · Verif: ' + leadDate(l.verified_at) : ''}</span>
            </div>
          </div>`).join('')}
      </div>`;
  }

  /* ── Router ── */
  const VIEWS = {
    resumen: vResumen, modulos: vModulos, masterclass: vMasterclass, mentorias: vMentorias,
    recursos: vRecursos, biblioteca: vBiblioteca, leads: vLeads,
    comunidad: vComunidad, usuarios: vUsuarios, config: vConfig
  };
    // La ruta se normaliza igual en cada lectura: hash vacío = 'resumen'. Sin
    // esto, en el primer arranque el hash vacío no coincidía con 'resumen' y la
    // guardia anti-carrera cancelaba el render, dejando el spinner colgado.
  const currentRoute = () => location.hash.replace(/^#\//, '').split('/')[0] || 'resumen';
  async function router() {
    const hash = location.hash.replace(/^#\//, '') || 'resumen';
    const [route, ...args] = hash.split('/');
    /* Revalidar rol de admin contra el servidor en cada navegación — nunca
       confiar solo en el estado en memoria cargado al iniciar sesión. */
    view().innerHTML = '<div class="spinner"></div>';
    const stillValid = await Store.refreshAccessState();
    if (!stillValid) { location.replace('index.html'); return; }
    if (currentRoute() !== route) return; // el usuario ya navegó a otra ruta mientras esperábamos
    if (!Store.isAdmin()) { location.replace('app.html'); return; }
    (VIEWS[route] || vResumen)(...args);
    setActive(route);
    view().classList.add('view-enter');
    window.scrollTo({ top: 0 });
  }

  $('#mobileMenuBtn').addEventListener('click', () => { $('#sidebar').classList.add('open'); $('#sbScrim').classList.add('open'); });
  $('#sbScrim').addEventListener('click', () => { $('#sidebar').classList.remove('open'); $('#sbScrim').classList.remove('open'); });

  /* ── Arranque con control de acceso por rol ── */
  (async function boot() {
    view().innerHTML = '<div class="spinner"></div>';
    let ok = false;
    try { ok = await Store.init(); } catch (e) { console.error(e); }
    if (!ok) { location.replace('auth.html'); return; }
    if (!Store.isAdmin()) {
      $('#sidebar').innerHTML = '';
      view().innerHTML = `<div style="max-width:420px;margin:14vh auto 0;text-align:center">
        <div class="e-ico" style="margin:0 auto 16px;width:56px;height:56px;border-radius:18px;display:grid;place-items:center;background:var(--surface-2);border:1px solid var(--border);color:var(--t3)">${I.shield}</div>
        <h2 style="font-family:var(--font-display);font-size:1.4rem;margin-bottom:8px">Acceso restringido</h2>
        <p style="color:var(--t2);font-size:.9rem;margin-bottom:20px">Esta sección es solo para administradores. Tu cuenta no tiene ese permiso.</p>
        <a class="btn btn-primary" href="app.html">Volver a mi espacio</a></div>`;
      return;
    }
    if (Store.getViewMode() === 'alumno') {
      $('#sidebar').innerHTML = '';
      view().innerHTML = `<div style="max-width:420px;margin:14vh auto 0;text-align:center">
        <div class="e-ico" style="margin:0 auto 16px;width:56px;height:56px;border-radius:18px;display:grid;place-items:center;background:var(--surface-2);border:1px solid var(--border);color:var(--t3)">${I.eye || I.shield}</div>
        <h2 style="font-family:var(--font-display);font-size:1.4rem;margin-bottom:8px">Estás en Modo Alumno</h2>
        <p style="color:var(--t2);font-size:.9rem;margin-bottom:20px">Activaste el Modo Alumno para revisar la plataforma como la ven tus alumnos. El panel administrador está oculto mientras tanto.</p>
        <button class="btn btn-primary" id="backToAdminMode">Volver a Modo Administrador</button></div>`;
      $('#backToAdminMode').addEventListener('click', () => { Store.setViewMode('admin'); location.reload(); });
      return;
    }
    buildSidebar();
    window.addEventListener('hashchange', router);
    router();

    /* Si Supabase cierra la sesión del lado del servidor durante la sesión,
       salir de inmediato — nunca dejar el panel visible con sesión inválida. */
    Store.sb.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') location.replace('index.html');
    });
  })();
})();

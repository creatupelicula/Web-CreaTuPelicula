/* ════════════════════════════════════════════════════════════════
   CREA TU PELÍCULA — Espacio personal (app del miembro)
   Router por hash + vistas. Sin frameworks, 100% vanilla.
   ════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  const { Store, I, $, $$, esc, modal, closeModal, confirmModal, toast, emptyState, fmt, videoEmbed, hydratePrivateVideos, ytThumb, greeting, COM_NAV, openUserCard, renderChat, renderTestimonials, renderFaq } = window.CTP;
  const view = $('#view');

  /* Si el navegador restaura esta página desde bfcache (p. ej. al presionar
     "Atrás" después de cerrar sesión), forzar una recarga real para que
     boot() vuelva a validar la sesión — nunca mostrar el snapshot cacheado. */
  window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
  const firstName = () => (Store.db.profile.name || 'Director').split(' ')[0];

  /* ── Rutas ── */
  const ROUTES = [
    { id: 'inicio',        label: 'Inicio',        icon: I.home,      mobile: true },
    { id: 'modulos',       label: 'Módulos',       icon: I.modules,   mobile: true },
    { id: 'masterclass',   label: 'Masterclass',   icon: I.master },
    { id: 'comunidad',     label: 'Comunidad',     icon: I.community, mobile: true },
    { id: 'recursos',      label: 'Recursos',      icon: I.resources },
    { id: 'mentorias',     label: 'Mentorías',     icon: I.calendar },
    { id: 'perfil',        label: 'Mi Perfil',     icon: I.user,      group: 'Cuenta', mobile: true },
    { id: 'configuracion', label: 'Configuración', icon: I.settings,  group: 'Cuenta' }
  ];

  /* ── Sidebar ── */
  function buildSidebar() {
    const p = Store.db.profile;
    let html = `<a class="sb-logo" href="#/inicio"><img src="Logo-CreaTupelicula.png" alt="Crea Tu Película"></a><nav class="sb-nav" aria-label="Menú principal">`;
    let lastGroup = null;
    html += `<span class="sb-label">Tu universo</span>`;
    for (const r of ROUTES) {
      if (r.group && r.group !== lastGroup) { html += `<span class="sb-label">${r.group}</span>`; lastGroup = r.group; }
      html += `<a class="sb-link" data-route="${r.id}" href="#/${r.id}">${r.icon}<span>${r.label}</span></a>`;
    }
    html += `<span class="sb-label"></span>
      <a class="sb-link" href="#" id="logoutBtn">${I.logout}<span>Salir</span></a>
    </nav>
    <div class="sb-user" onclick="location.hash='#/perfil'">
      <span class="avatar avatar--red">${p.avatar ? `<img src="${esc(p.avatar)}" alt="" loading="lazy" decoding="async">` : fmt.initials(p.name)}</span>
      <div style="flex:1;min-width:0"><b>${esc(p.name || 'Tu perfil')}</b><span>${esc(p.plan)}</span></div>
    </div>`;
    $('#sidebar').innerHTML = html;
    $('#logoutBtn').addEventListener('click', e => {
      e.preventDefault();
      confirmModal('Cerrar sesión', '¿Seguro que quieres salir de tu espacio?', async () => { await Store.signOut(); location.replace('index.html'); });
    });

    // tabs móviles
    const mt = ROUTES.filter(r => r.mobile).slice(0, 5);
    $('#mobileTabs').innerHTML = mt.map(r =>
      `<a class="mtab" data-route="${r.id}" href="#/${r.id}">${r.icon}<span>${r.label}</span></a>`).join('');
  }

  function setActive(route) {
    $$('[data-route]').forEach(a => a.classList.toggle('active', a.dataset.route === route));
    $('#sidebar').classList.remove('open');
    $('#sbScrim').classList.remove('open');
  }

  /* ── Router ── */
  const FREE_ROUTES = ['perfil', 'configuracion', 'historial'];
  function vSinMembresia() {
    view.innerHTML = `
    <div style="max-width:480px;margin:12vh auto 0;text-align:center">
      <div class="e-ico" style="margin:0 auto 18px;width:60px;height:60px;border-radius:20px;display:grid;place-items:center;background:var(--surface-2);border:1px solid var(--border);color:var(--red)">${I.shield}</div>
      <h1 class="serif" style="font-size:1.6rem;margin-bottom:10px">Aún no tienes una membresía activa</h1>
      <p style="color:var(--t2);font-size:.92rem;margin-bottom:28px">Suscríbete a una Sala para desbloquear módulos, masterclass, comunidad, mentorías y todo el ecosistema de CreaTuPelicula.</p>
      <div style="display:flex;flex-direction:column;gap:10px;max-width:280px;margin:0 auto">
        <a class="btn btn-primary btn-lg" href="index.html#sala-star">Ver Planes</a>
        <a class="btn btn-ghost btn-lg" href="checkout.html?plan=star">Suscribirme</a>
        <a class="btn btn-ghost" href="#/inicio" id="backHomeLink" style="font-size:.84rem">Volver al Inicio</a>
      </div>
    </div>`;
  }
  async function router() {
    const hash = location.hash.replace(/^#\//, '') || 'inicio';
    const [route, ...args] = hash.split('/');
    view.className = 'view-enter';
    const protectedRoute = route !== 'inicio' && !FREE_ROUTES.includes(route);
    if (protectedRoute) {
      /* Revalidar sesión/membresía contra el servidor antes de renderizar
         cualquier ruta protegida — nunca confiar solo en el estado en
         memoria. Spinner en vez de contenido, nunca un parpadeo del
         contenido protegido. */
      view.innerHTML = '<div class="spinner"></div>';
      const stillValid = await Store.refreshAccessState();
      if (!stillValid || location.hash.replace(/^#\//, '') !== hash) { if (!stillValid) location.replace('index.html'); return; }
    } else {
      view.innerHTML = '';
    }
    if (protectedRoute && !Store.isAdmin() && !Store.hasActiveMembership()) {
      vSinMembresia(); setActive(route); window.scrollTo({ top: 0 }); return;
    }
    const fn = VIEWS[route] || VIEWS.inicio;
    fn(...args);
    setActive(route);
    window.scrollTo({ top: 0 });
  }

  /* ══════════════════════════════════════════════════════════════
     VISTA · INICIO
     ══════════════════════════════════════════════════════════════ */
  function vInicio() {
    const streak = Store.streak();
    const streakLabel = streak === 1 ? 'día' : 'días';
    const longest = Store.longestStreak();
    const next = Store.nextMentorship();
    const lastScene = Store.allScenes().filter(s => s.status === 'published').find(s => s.id === Store.db.progress.lastSceneId);

    view.innerHTML = `
    <div class="page-head-row">
      <header class="page-head">
        <span class="kicker"><span class="dot"></span>Escena de hoy</span>
        <h1>${greeting()}, ${esc(firstName())}.</h1>
        <p class="sub">Hoy continúas escribiendo tu película.</p>
      </header>
      <span class="streak-chip" data-tip="Has mantenido tu constancia durante ${streak} ${streakLabel}.${longest > streak ? ` Tu mejor racha: ${longest} días.` : ''}">
        <span class="flame">🔥</span>${streak} ${streakLabel}
      </span>
    </div>

    ${next ? `
    <div class="next-mentoria" style="margin-bottom:36px">
      <span class="nm-label">Próxima mentoría</span>
      <h2 class="nm-title">${esc(next.title)}</h2>
      ${next.notes ? `<p class="nm-desc">${esc(next.notes)}</p>` : ''}
      <div class="nm-countdown" data-cd-target="${esc(next.date)}">
        <div class="cd-cell"><b data-cd="d">0</b><span>días</span></div>
        <div class="cd-cell"><b data-cd="h">0</b><span>horas</span></div>
        <div class="cd-cell"><b data-cd="m">0</b><span>min</span></div>
        <div class="cd-cell"><b data-cd="s">0</b><span>seg</span></div>
      </div>
      ${next.zoom
        ? `<a class="btn btn-primary btn-lg nm-cta" href="${esc(next.zoom)}" target="_blank" rel="noopener">${I.video} Unirme a la mentoría</a>`
        : `<button class="btn btn-primary btn-lg nm-cta" disabled>${I.video} Enlace disponible próximamente</button>`}
    </div>` : `
    <div class="next-mentoria" style="margin-bottom:36px">
      <span class="nm-label">Próxima mentoría</span>
      <p style="color:var(--t3);font-size:.9rem;margin-top:10px">Aún no hay una mentoría programada. Aparecerá aquí en cuanto se agende.</p>
    </div>`}

    <div class="stagger">
      <div class="card">
        <div class="card-title"><h3>Continúa donde quedaste</h3><a class="link" href="#/modulos">Módulos</a></div>
        ${lastScene
          ? `<div class="row-item hoverable" style="cursor:pointer;border:1px solid var(--border);background:var(--surface)" onclick="location.hash='#/capitulo/${lastScene.chapterId}/${lastScene.id}'">
               <span class="avatar avatar--red" style="border-radius:12px">${I.play}</span>
               <div class="grow"><h5>${esc(lastScene.title)}</h5><div class="meta">${esc(lastScene.chapterTitle)}</div></div>
               <span style="color:var(--t3)">${I.arrow}</span>
             </div>`
          : emptyState('Tu primera escena te espera', 'Entra a los módulos y comienza el Capítulo 1: Mentalidad.', `<a class="btn btn-primary btn-sm" href="#/modulos">Empezar ahora</a>`)}
        <div style="margin-top:18px">${globalProgressHTML()}</div>
      </div>
    </div>`;
    startCountdowns();
  }

  function globalProgressHTML() {
    const all = Store.allScenes().filter(s => s.status === 'published');
    const done = all.filter(s => Store.sceneDone(s.id)).length;
    const pct = all.length ? Math.round(done / all.length * 100) : 0;
    return `<div class="bar"><i style="--p:${pct / 100}"></i></div>
      <div class="bar-label"><span>Progreso del programa</span><span>${done}/${all.length} escenas · ${pct}%</span></div>`;
  }

  /* ══════════════════════════════════════════════════════════════
     VISTA · MÓDULOS (capítulos)
     ══════════════════════════════════════════════════════════════ */
  function vModulos() {
    const chapters = Store.visibleChapters();
    const ocultoBadge = it => Store.isHidden(it) ? `<span class="hidden-badge">${I.eyeOff} Oculto</span>` : '';
    view.innerHTML = `
    <header class="page-head">
      <span class="kicker"><span class="dot"></span>El programa</span>
      <h1>Los capítulos de tu película</h1>
      <p class="sub">Cada capítulo es una etapa de tu transformación. Avanza escena por escena.</p>
    </header>
    <div class="grid grid-2 stagger">
      ${chapters.map(ch => {
        const unlocked = Store.isUnlocked(ch.unlockDay);
        if (!unlocked) {
          const days = Store.daysUntilUnlock(ch.unlockDay);
          return `
          <article class="chapter-card is-locked">
            <div class="chapter-cover" style="${!ch.cover && ch.color ? `background:linear-gradient(160deg,${esc(ch.color)}33,#0a0a0b)` : ''}">
              ${ch.cover ? `<img src="${esc(ch.cover)}" alt="" loading="lazy" decoding="async">` : ''}
              <span class="ch-num">${String(ch.num).padStart(2, '0')}</span>
            </div>
            <div class="chapter-body">
              <span class="kick">Capítulo ${ch.num}</span>
              <h3>${esc(ch.title)}</h3>
              <p style="display:flex;align-items:center;gap:6px;color:var(--t3)">${I.lock} Disponible en ${days} ${days === 1 ? 'día' : 'días'}</p>
            </div>
          </article>`;
        }
        const pr = Store.chapterProgress(ch);
        return `
        <article class="chapter-card" onclick="location.hash='#/capitulo/${ch.id}'">
          <div class="chapter-cover" style="${!ch.cover && ch.color ? `background:linear-gradient(160deg,${esc(ch.color)}33,#0a0a0b)` : ''}">
            ${ch.cover ? `<img src="${esc(ch.cover)}" alt="" loading="lazy" decoding="async">` : ''}
            <span class="ch-num">${String(ch.num).padStart(2, '0')}</span>
          </div>
          <div class="chapter-body">
            <span class="kick">Capítulo ${ch.num} ${ocultoBadge(ch)}</span>
            <h3>${esc(ch.title)}</h3>
            <p>${esc(ch.desc || (ch.scenes.length ? `${ch.scenes.length} escenas` : 'Escenas próximamente'))}</p>
            <div class="bar"><i style="--p:${pr.pct / 100}"></i></div>
            <div class="bar-label"><span>${pr.total ? `${pr.done}/${pr.total} escenas` : 'Sin escenas aún'}</span><span>${pr.pct}%</span></div>
            <div style="margin-top:16px"><span class="btn btn-ghost btn-sm">${pr.done > 0 && pr.done < pr.total ? 'Continuar' : pr.total && pr.done === pr.total ? 'Repasar' : 'Ver capítulo'} ${I.arrow}</span></div>
          </div>
        </article>`;
      }).join('')}
    </div>`;
  }

  /* ══════════════════════════════════════════════════════════════
     VISTA · CAPÍTULO / REPRODUCTOR
     ══════════════════════════════════════════════════════════════ */
  function vCapitulo(chId, sceneId) {
    const ch = Store.db.chapters.find(c => c.id === chId);
    if (!ch) { location.hash = '#/modulos'; return; }
    /* Contenido oculto: RLS ya impide que un alumno reciba el módulo, pero
       reforzamos en el frontend el acceso por URL directa (y para que el
       admin en Modo Alumno vea exactamente lo que ve un alumno). */
    if (!Store.isVisible(ch)) { location.hash = '#/modulos'; return; }
    if (!Store.isUnlocked(ch.unlockDay)) { location.hash = '#/modulos'; return; }
    const ocultoBadge = it => Store.isHidden(it) ? `<span class="hidden-badge">${I.eyeOff} Oculto</span>` : '';
    const scenes = ch.scenes.filter(s => Store.isVisible(s));
    const unlockedScenes = scenes.filter(s => Store.isUnlocked(s.unlockDay));
    const requestedLocked = sceneId && !unlockedScenes.some(s => s.id === sceneId);
    const requestedScene = requestedLocked ? scenes.find(s => s.id === sceneId) : null;
    let scene = unlockedScenes.find(s => s.id === sceneId) || unlockedScenes.find(s => !Store.sceneDone(s.id)) || unlockedScenes[0] || null;
    if (scene) Store.setLastScene(scene.id, ch.id);
    const pr = Store.chapterProgress(ch);
    const idx = scene ? scenes.indexOf(scene) : -1;
    const nextScene = idx >= 0 ? scenes[idx + 1] : null;

    view.innerHTML = `
    <header class="page-head" style="margin-bottom:22px">
      <a href="#/modulos" style="display:inline-flex;align-items:center;gap:7px;font-size:.82rem;color:var(--t3);margin-bottom:12px">${I.back} Todos los capítulos</a>
      <span class="kicker"><span class="dot"></span>Capítulo ${ch.num}</span>
      <h1>${esc(ch.title)}</h1>
      ${ch.desc ? `<p class="sub">${esc(ch.desc)}</p>` : ''}
    </header>

    ${!scenes.length ? emptyState('Este capítulo está en producción', 'Las escenas de este capítulo se publicarán muy pronto. Mientras tanto, avanza en otro capítulo.', `<a class="btn btn-ghost btn-sm" href="#/modulos">Volver a módulos</a>`) :
      requestedLocked ? `
      <div class="card" style="max-width:460px;margin:0 auto;text-align:center;padding:36px 28px">
        <div class="lockmodal-glyph">${I.lock}</div>
        <h2 class="serif" style="font-size:1.2rem;font-weight:700;margin-bottom:8px">Lección bloqueada</h2>
        ${requestedScene ? `<p style="color:var(--t2);font-size:.9rem;margin-bottom:4px">${esc(requestedScene.title)}</p>` : ''}
        <p style="color:var(--t3);font-size:.86rem;line-height:1.6;margin-bottom:22px">
          ${requestedScene ? `Esta lección se desbloqueará en el Día ${requestedScene.unlockDay}.` : 'Esta lección aún no está disponible.'}
          Continúa avanzando. Tu siguiente lección estará disponible pronto.
        </p>
        <a class="btn btn-ghost btn-sm" href="#/capitulo/${ch.id}">Volver al capítulo</a>
      </div>` :
      !scene ? emptyState('Aún no hay escenas disponibles', 'Las escenas de este capítulo se irán desbloqueando próximamente.', `<a class="btn btn-ghost btn-sm" href="#/modulos">Volver a módulos</a>`) : `
    <div class="player-grid">
      <div>
        <div class="video-frame">
          ${videoEmbed(scene.videoUrl) || `<div class="vf-empty">El video de esta escena se publicará pronto.</div>`}
        </div>
        <div style="margin-top:18px">
          <h2 class="serif" style="font-size:1.35rem;font-weight:700">${esc(scene.title)}</h2>
          ${scene.subtitle ? `<p style="color:var(--t2);font-size:.92rem;margin-top:4px">${esc(scene.subtitle)}</p>` : ''}
        </div>
        ${scene.description ? `<p style="color:var(--t3);font-size:.86rem;margin-top:8px;max-width:640px">${esc(scene.description)}</p>` : ''}
        <div style="display:flex;align-items:center;gap:12px;margin-top:16px;flex-wrap:wrap">
          <button class="btn ${Store.sceneDone(scene.id) ? 'btn-ghost' : 'btn-primary'}" id="toggleDone">
            ${I.check} ${Store.sceneDone(scene.id) ? 'Completada' : 'Marcar como completada'}
          </button>
          ${nextScene ? `<a class="btn btn-ghost" href="#/capitulo/${ch.id}/${nextScene.id}">Siguiente escena ${I.arrow}</a>` : ''}
        </div>

        <h3 style="margin-top:22px;margin-bottom:12px;font-size:1rem">Comentarios</h3>
        <div id="ptabBody"></div>
      </div>

      <aside class="card" style="padding:16px">
        <div class="card-title" style="margin-bottom:10px"><h3>Escenas</h3><span style="font-size:.76rem;color:var(--t3)">${pr.done}/${pr.total}</span></div>
        <div class="bar" style="margin-bottom:14px"><i style="--p:${pr.pct / 100}"></i></div>
        <div class="scene-list">
          ${scenes.map((s, i) => {
            const locked = !Store.isUnlocked(s.unlockDay);
            if (locked) {
              /* Preview: la lección sigue visible (número, título, día de
                 desbloqueo) pero no reproducible — el candado y la píldora
                 dejan claro que existe y viene pronto, no que está oculta.
                 El video nunca se referencia aquí (ni URL ni token): el
                 backend (bunny-playback-token) es quien de verdad decide si
                 se puede reproducir, esto es solo la vitrina. */
              return `
              <div class="scene-item is-locked" data-lock-scene="${s.id}">
                <span class="s-num">${I.lock}</span>
                <div style="flex:1;min-width:0">
                  <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Lección ${i + 1} — ${esc(s.title)}</div>
                  <div class="scene-locked-day">Se desbloquea: Día ${s.unlockDay}</div>
                </div>
                <span class="scene-locked-pill">Bloqueada</span>
              </div>`;
            }
            return `
            <div class="scene-item ${scene && s.id === scene.id ? 'active' : ''} ${Store.sceneDone(s.id) ? 'done' : ''}" onclick="location.hash='#/capitulo/${ch.id}/${s.id}'">
              <span class="s-num">${Store.sceneDone(s.id) ? '✓' : i + 1}</span>
              <div style="flex:1;min-width:0"><div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(s.title)} ${ocultoBadge(s)}</div>
              ${s.subtitle ? `<div style="font-size:.72rem;color:var(--t3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(s.subtitle)}</div>` : s.duration ? `<div style="font-size:.72rem;color:var(--t3)">${esc(s.duration)}</div>` : ''}</div>
            </div>`;
          }).join('')}
        </div>
      </aside>
    </div>`}`;

    $$('[data-lock-scene]', view).forEach(el => el.addEventListener('click', () => {
      const s = scenes.find(x => x.id === el.dataset.lockScene);
      if (s) openLockedSceneModal(s);
    }));

    if (!scenes.length || requestedLocked || !scene) return;
    hydratePrivateVideos(view);

    $('#toggleDone').addEventListener('click', async () => {
      await Store.toggleScene(scene.id, ch.id);
      router();
    });

    const ptabBody = $('#ptabBody');
    function renderComments() {
      const comments = Store.db.sceneComments[scene.id] || [];
      /* La moderación de comentarios usa el rol real (isAdmin), no
         effectiveAdmin: el admin conserva su capacidad de moderar aunque
         esté navegando en Modo Alumno — solo cambia cómo se le presenta
         el resto de la interfaz, no sus permisos reales. El backend
         (RLS scomments_delete: user_id = auth.uid() OR is_admin()) aplica
         la misma regla, así que esto es únicamente presentación. */
      const canModerate = c => c.userId === Store.currentUserId() || Store.isAdmin();
      ptabBody.innerHTML = `
        <div id="cmts">${comments.length
          ? comments.map(c => `<div class="row-item" data-cid="${c.id}"><span class="avatar" style="width:32px;height:32px;font-size:.68rem">${fmt.initials(c.author)}</span><div class="grow"><h5 style="font-size:.84rem">${esc(c.author)} <span style="font-weight:400;color:var(--t3);font-size:.72rem">· ${fmt.time(c.ts)}</span></h5><div style="font-size:.86rem;color:var(--t2)">${esc(c.text)}</div></div>${canModerate(c) ? `<button class="icon-btn" style="width:28px;height:28px;color:#ff6b6b" data-cdel="${c.id}" data-tip="Eliminar">${I.trash}</button>` : ''}</div>`).join('')
          : `<p style="font-size:.86rem;color:var(--t3);padding:14px 4px">Sé el primero en comentar esta escena.</p>`}</div>
        <div style="display:flex;gap:10px;margin-top:12px">
          <input class="input" id="cmtInput" placeholder="Escribe un comentario…">
          <button class="btn btn-primary" id="cmtSend">${I.send}</button>
        </div>`;
      const send = async () => {
        const txt = $('#cmtInput').value.trim();
        if (!txt) return;
        await Store.addSceneComment(scene.id, txt);
        renderComments();
      };
      $('#cmtSend').addEventListener('click', send);
      $('#cmtInput').addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
      $$('[data-cdel]', ptabBody).forEach(b => b.addEventListener('click', () => {
        confirmModal('Eliminar comentario', 'Este comentario se eliminará de forma permanente.', async () => {
          try { await Store.deleteSceneComment(scene.id, b.dataset.cdel); renderComments(); }
          catch (e2) { toast('No se pudo eliminar el comentario', true); }
        });
      }));
    }
    renderComments();
  }

  /* Interacción al tocar una lección bloqueada en el preview: nunca abre el
     video (ni siquiera intenta cargarlo) ni navega a una página vacía —
     solo informa cuándo se desbloquea. Puramente informativo: el candado
     real (que impide reproducir) es el backend (bunny-playback-token +
     RLS), esto es solo la respuesta visual al toque. */
  function openLockedSceneModal(s) {
    modal('Lección bloqueada', `
      <div style="text-align:center;padding:6px 4px 4px">
        <div class="lockmodal-glyph">${I.lock}</div>
        <p style="color:var(--t2);font-size:.92rem;font-weight:600;margin-bottom:6px">${esc(s.title)}</p>
        <p style="color:var(--t3);font-size:.86rem;line-height:1.6">
          Esta lección se desbloqueará en el Día ${s.unlockDay}.<br>
          Continúa avanzando. Tu siguiente lección estará disponible pronto.
        </p>
      </div>`);
  }

  /* ══════════════════════════════════════════════════════════════
     VISTA · MASTERCLASS
     ══════════════════════════════════════════════════════════════ */
  function vMasterclass(mcId) {
    const list = Store.db.masterclasses;
    if (mcId) {
      const mc = list.find(m => m.id === mcId);
      if (mc) {
        view.innerHTML = `
        <header class="page-head" style="margin-bottom:22px">
          <a href="#/masterclass" style="display:inline-flex;align-items:center;gap:7px;font-size:.82rem;color:var(--t3);margin-bottom:12px">${I.back} Biblioteca</a>
          <span class="kicker"><span class="dot"></span>${esc(mc.category || 'Masterclass')}</span>
          <h1>${esc(mc.title)}</h1>
        </header>
        <div class="video-frame" style="max-width:900px">${videoEmbed(mc.videoUrl, mc.thumb) || `<div class="vf-empty">Video no disponible.</div>`}</div>
        ${mc.desc ? `<p style="color:var(--t2);max-width:720px;margin-top:20px">${esc(mc.desc)}</p>` : ''}`;
        hydratePrivateVideos(view);
        return;
      }
    }
    const cats = [...new Set(list.map(m => m.category).filter(Boolean))];
    view.innerHTML = `
    <header class="page-head">
      <span class="kicker"><span class="dot"></span>Biblioteca</span>
      <h1>Masterclass</h1>
      <p class="sub">Sesiones especiales para profundizar en cada pilar.</p>
    </header>
    <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center;margin-bottom:24px">
      <div class="search-box" style="flex:1;min-width:220px;max-width:340px">${I.search}<input class="input" id="mcSearch" placeholder="Buscar masterclass…"></div>
      <div class="chips" id="mcChips">
        <button class="chip active" data-cat="">Todas</button>
        ${cats.map(c => `<button class="chip" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}
      </div>
    </div>
    <div class="grid grid-3 stagger" id="mcGrid"></div>`;

    let q = '', cat = '';
    function renderGrid() {
      const items = list.filter(m =>
        (!cat || m.category === cat) &&
        (!q || (m.title + ' ' + (m.category || '')).toLowerCase().includes(q)));
      $('#mcGrid').innerHTML = items.length
        ? items.map(m => {
          const thumb = m.thumb || ytThumb(m.videoUrl);
          return `
          <a class="mc-card hoverable" href="#/masterclass/${m.id}">
            <div class="mc-thumb">
              ${thumb ? `<img src="${esc(thumb)}" alt="" loading="lazy" decoding="async">` : `<div class="mc-thumb-empty">${I.video}</div>`}
              <span class="badge badge--red mc-cat">${esc(m.category || 'Masterclass')}</span>
            </div>
            <div class="mc-body">
              <h4 class="mc-title">${esc(m.title)}</h4>
              ${m.duration ? `<span class="mc-dur">${I.clock} ${esc(m.duration)}</span>` : ''}
            </div>
            <span class="mc-cta">Ver ${I.arrow}</span>
          </a>`;
        }).join('')
        : `<div style="grid-column:1/-1">${emptyState('Biblioteca en preparación', list.length ? 'Ninguna masterclass coincide con tu búsqueda.' : 'Las masterclass se publicarán aquí. Muy pronto la primera sesión.')}</div>`;
    }
    $('#mcSearch').addEventListener('input', e => { q = e.target.value.toLowerCase(); renderGrid(); });
    $$('#mcChips .chip').forEach(c => c.addEventListener('click', () => {
      $$('#mcChips .chip').forEach(x => x.classList.remove('active')); c.classList.add('active');
      cat = c.dataset.cat; renderGrid();
    }));
    renderGrid();
  }

  /* ══════════════════════════════════════════════════════════════
     VISTA · COMUNIDAD
     El renderizado (chat, testimonios, FAQ, tarjeta de usuario, DM) vive
     en platform.js — se comparte tal cual con admin.html para que ambas
     experiencias sean visualmente idénticas (paridad admin/alumno).
     ══════════════════════════════════════════════════════════════ */
  function vComunidad(tab) {
    tab = tab || 'general';
    const nav = COM_NAV.find(n => n.id === tab) || COM_NAV[0];
    view.innerHTML = `
    <header class="page-head">
      <span class="kicker"><span class="dot"></span>El reparto</span>
      <h1>Comunidad</h1>
      <p class="sub">Aquí nadie es un extra. Comparte, pregunta y construye con el resto del reparto.</p>
    </header>
    <nav class="community-nav" aria-label="Categorías de la comunidad">
      ${COM_NAV.map(n => `<a class="cnav-item ${nav.id === n.id ? 'active' : ''}" href="#/comunidad/${n.id}">${n.icon}<span>${n.label}</span></a>`).join('')}
    </nav>
    <div id="comBody"></div>`;
    const body = $('#comBody');

    if (nav.kind === 'chat') renderChat(body, nav.id);
    else if (nav.kind === 'testimonios') renderTestimonials(body);
    else renderFaq(body);
  }

  /* ══════════════════════════════════════════════════════════════
     VISTA · RECURSOS
     ══════════════════════════════════════════════════════════════ */
  const RES_TYPES = ['Libro', 'App', 'PDF', 'IA', 'Herramienta', 'Link', 'Video'];
  function vRecursos() {
    const list = Store.db.resources;
    view.innerHTML = `
    <header class="page-head">
      <span class="kicker"><span class="dot"></span>Biblioteca</span>
      <h1>Recursos</h1>
      <p class="sub">Libros, apps, herramientas e IA que aceleran tu transformación.</p>
    </header>
    <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center;margin-bottom:24px">
      <div class="search-box" style="flex:1;min-width:220px;max-width:340px">${I.search}<input class="input" id="resSearch" placeholder="Buscar recursos…"></div>
      <div class="chips" id="resChips">
        <button class="chip active" data-t="">Todos</button>
        <button class="chip" data-t="__fav">★ Favoritos</button>
        ${RES_TYPES.map(t => `<button class="chip" data-t="${t}">${t}</button>`).join('')}
      </div>
    </div>
    <div class="grid grid-3 stagger" id="resGrid"></div>`;

    let q = '', ft = '';
    function render() {
      let items = list;
      if (ft === '__fav') items = items.filter(r => Store.db.resourceFavs.includes(r.id));
      else if (ft) items = items.filter(r => r.type === ft);
      if (q) items = items.filter(r => (r.title + ' ' + (r.desc || '') + ' ' + r.type).toLowerCase().includes(q));
      $('#resGrid').innerHTML = items.length
        ? items.map(r => {
          const fav = Store.db.resourceFavs.includes(r.id);
          return `
          <div class="card hoverable" style="display:flex;flex-direction:column;gap:10px">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">
              <span class="badge">${esc(r.type)}</span>
              <button class="icon-btn ${fav ? 'on' : ''}" data-fav="${r.id}" style="width:32px;height:32px" data-tip="${fav ? 'Quitar de favoritos' : 'Guardar en favoritos'}">${fav ? I.starFill : I.star}</button>
            </div>
            <h4 style="font-size:.98rem;font-weight:600">${esc(r.title)}</h4>
            ${r.desc ? `<p style="font-size:.83rem;color:var(--t2);flex:1">${esc(r.desc)}</p>` : '<span style="flex:1"></span>'}
            ${r.url ? `<a class="btn btn-ghost btn-sm" href="${esc(r.url)}" target="_blank" rel="noopener" style="align-self:flex-start">${I.link} Abrir</a>` : ''}
          </div>`;
        }).join('')
        : `<div style="grid-column:1/-1">${emptyState('Biblioteca en preparación', list.length ? 'Ningún recurso coincide con tu búsqueda.' : 'Los recursos recomendados se publicarán aquí muy pronto.')}</div>`;
      $$('[data-fav]').forEach(b => b.addEventListener('click', async e => {
        e.stopPropagation();
        await Store.toggleResourceFav(b.dataset.fav);
        render();
      }));
    }
    $('#resSearch').addEventListener('input', e => { q = e.target.value.toLowerCase(); render(); });
    $$('#resChips .chip').forEach(c => c.addEventListener('click', () => {
      $$('#resChips .chip').forEach(x => x.classList.remove('active')); c.classList.add('active');
      ft = c.dataset.t; render();
    }));
    render();
  }

  /* ══════════════════════════════════════════════════════════════
     VISTA · MENTORÍAS
     ══════════════════════════════════════════════════════════════ */
  function vMentorias() {
    const next = Store.nextMentorship();
    // "Vigentes" = no han pasado su hora de gracia (1h tras el fin real),
    // no simplemente antes de starts_at — ver Store.mentorshipState().
    const upcoming = Store.upcomingMentorships();
    const past = Store.pastMentorships();

    view.innerHTML = `
    <header class="page-head">
      <span class="kicker"><span class="dot"></span>En vivo</span>
      <h1>Mentorías</h1>
      <p class="sub">Cada viernes, en directo. Sin grabaciones que sustituyan estar presente.</p>
    </header>

    ${next ? (() => {
      const state = Store.mentorshipState(next);
      const label = state === 'live' ? 'En vivo ahora' : state === 'grace' ? 'Finalizando…' : 'Próxima mentoría';
      return `
    <div class="card" style="margin-bottom:24px;background:linear-gradient(160deg,rgba(229,9,20,.1),rgba(255,255,255,.02));border-color:var(--red-border)">
      <div style="display:flex;gap:24px;flex-wrap:wrap;align-items:center;justify-content:space-between">
        <div>
          <span class="badge badge--red">${label}</span>
          <h2 class="serif" style="font-size:1.5rem;font-weight:700;margin:12px 0 4px">${esc(next.title)}</h2>
          <p style="color:var(--t2);font-size:.9rem">${fmt.dateTime(next.date)}</p>
          <div style="display:flex;gap:10px;margin-top:18px;flex-wrap:wrap">
            ${next.zoom ? `<a class="btn btn-primary btn-sm" href="${esc(next.zoom)}" target="_blank" rel="noopener">${I.video} Entrar a Zoom</a>` : ''}
            <button class="btn btn-ghost btn-sm" id="addCal">${I.calendar} Agregar al calendario</button>
          </div>
        </div>
        ${state === 'upcoming' ? `
        <div class="countdown" data-cd-target="${esc(next.date)}">
          <div class="cd-cell"><b data-cd="d">0</b><span>días</span></div>
          <div class="cd-cell"><b data-cd="h">0</b><span>horas</span></div>
          <div class="cd-cell"><b data-cd="m">0</b><span>min</span></div>
          <div class="cd-cell"><b data-cd="s">0</b><span>seg</span></div>
        </div>` : `<div class="countdown"><div class="cd-cell"><b>${state === 'live' ? '🔴' : '✓'}</b><span>${state === 'live' ? 'En curso' : 'Recién terminada'}</span></div></div>`}
      </div>
    </div>`;
    })() : emptyState('Sin mentorías programadas', 'La próxima mentoría en vivo aparecerá aquí con su contador y enlace de acceso.') }

    <div class="grid grid-2" style="margin-top:24px">
      <div class="card">
        <div class="card-title"><h3>Calendario próximo</h3></div>
        ${upcoming.length
          ? upcoming.map(m => `
            <div class="row-item">
              <div style="text-align:center;min-width:46px;padding:6px;border-radius:10px;background:var(--surface-2);border:1px solid var(--border)">
                <b style="display:block;font-size:1.1rem">${new Date(m.date).getDate()}</b>
                <span style="font-size:.62rem;text-transform:uppercase;color:var(--t3)">${new Date(m.date).toLocaleDateString('es-MX', { month: 'short' })}</span>
              </div>
              <div class="grow"><h5>${esc(m.title)}</h5><div class="meta">${new Date(m.date).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}</div></div>
              ${m.zoom ? `<a class="icon-btn" href="${esc(m.zoom)}" target="_blank" rel="noopener" data-tip="Zoom">${I.video}</a>` : ''}
            </div>`).join('')
          : `<p style="font-size:.86rem;color:var(--t3);padding:8px 4px">No hay sesiones futuras en el calendario.</p>`}
      </div>
      <div class="card">
        <div class="card-title"><h3>Historial y grabaciones</h3></div>
        ${past.length
          ? past.map(m => `
            <div class="row-item">
              <span style="color:var(--t3)">${I.clock}</span>
              <div class="grow"><h5>${esc(m.title)}</h5><div class="meta">${fmt.date(m.date)}</div></div>
              ${m.recordingUrl ? `<a class="btn btn-ghost btn-sm" href="${esc(m.recordingUrl)}" target="_blank" rel="noopener">${I.play} Ver</a>` : `<span class="badge">Sin grabación</span>`}
            </div>`).join('')
          : `<p style="font-size:.86rem;color:var(--t3);padding:8px 4px">Aquí quedará el historial de mentorías pasadas.</p>`}
      </div>
    </div>`;

    if (next) {
      $('#addCal').addEventListener('click', () => downloadICS(next));
      startCountdowns();
    }
  }

  function downloadICS(m) {
    const dt = d => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const end = m.endsAt ? new Date(m.endsAt) : new Date(new Date(m.date).getTime() + (m.durationMinutes || 60) * 60000);
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CreaTuPelicula//ES', 'BEGIN:VEVENT',
      `UID:${m.id}@creatupelicula`, `DTSTART:${dt(m.date)}`, `DTEND:${dt(end)}`,
      `SUMMARY:${m.title} — Crea Tu Película`, m.zoom ? `URL:${m.zoom}` : '', 'END:VEVENT', 'END:VCALENDAR']
      .filter(Boolean).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
    a.download = 'mentoria-creatupelicula.ics';
    a.click();
    URL.revokeObjectURL(a.href);
    toast('Evento descargado, ábrelo para agregarlo');
  }

  let cdTimer = null;
  function startCountdowns() {
    clearInterval(cdTimer);
    const tick = () => {
      $$('[data-cd-target]').forEach(el => {
        const diff = Math.max(0, new Date(el.dataset.cdTarget) - Date.now());
        const d = Math.floor(diff / 86400000), h = Math.floor(diff / 3600000) % 24,
              m = Math.floor(diff / 60000) % 60, s = Math.floor(diff / 1000) % 60;
        const set = (k, v) => { const n = $(`[data-cd="${k}"]`, el); if (n) n.textContent = v; };
        set('d', d); set('h', h); set('m', m); set('s', s);
      });
      $$('[data-countdown]').forEach(el => {
        const diff = new Date(el.dataset.countdown) - Date.now();
        if (diff <= 0) { el.textContent = 'En vivo ahora'; return; }
        const d = Math.floor(diff / 86400000), h = Math.floor(diff / 3600000) % 24, m = Math.floor(diff / 60000) % 60;
        el.textContent = d > 0 ? `Faltan ${d}d ${h}h` : `Faltan ${h}h ${m}m`;
      });
    };
    tick();
    cdTimer = setInterval(tick, 1000);
  }

  /* ══════════════════════════════════════════════════════════════
     VISTA · PERFIL
     ══════════════════════════════════════════════════════════════ */

  function vPerfil() {
    const p = Store.db.profile;
    view.innerHTML = `
    <header class="page-head">
      <span class="kicker"><span class="dot"></span>Protagonista</span>
      <h1>Mi Perfil</h1>
    </header>

    <div class="grid grid-2">
      <div class="card">
        <div style="display:flex;align-items:center;gap:18px;margin-bottom:26px">
          <span class="avatar avatar--red" style="width:72px;height:72px;font-size:1.3rem" id="pfAvatarPreview">${p.avatar ? `<img src="${esc(p.avatar)}" alt="" loading="lazy" decoding="async">` : fmt.initials(p.name)}</span>
          <div>
            <h3 style="font-family:var(--font-display);font-size:1.3rem">${esc(p.name || 'Sin nombre')}</h3>
            <span class="badge badge--red" style="margin-top:6px">${esc(p.plan)}</span>
            <div style="margin-top:10px">
              <button class="btn btn-ghost btn-sm" id="pfChangePhoto">${I.camera} Cambiar foto</button>
              <input type="file" accept="image/*" id="pfAvatarFile" style="display:none">
            </div>
          </div>
        </div>
        <div class="field"><label>Nombre completo</label><input class="input" id="pfName" value="${esc(p.name)}"></div>
        <div class="field"><label>Correo</label><input class="input" id="pfEmail" type="email" value="${esc(p.email)}"></div>
        <div class="field"><label>Teléfono</label><input class="input" id="pfPhone" value="${esc(p.phone)}"></div>
        <div class="field"><label>Tu expertis / a qué te dedicas</label><input class="input" id="pfExp" value="${esc(p.expertise)}"></div>
        <div class="field"><label>Descripción</label><textarea class="textarea" id="pfBio" placeholder="Cuéntale al reparto un poco sobre ti…">${esc(p.bio || '')}</textarea></div>
        <button class="btn btn-primary" id="pfSave">Guardar cambios</button>
      </div>

      <div style="display:flex;flex-direction:column;gap:18px">
        <div class="card">
          <div class="card-title"><h3>Membresía</h3></div>
          <div id="pfMembership"><div class="spinner" style="margin:20px auto"></div></div>
          <div style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap">
            <button class="btn btn-ghost btn-sm" id="pfPass">${I.shield} Cambiar contraseña</button>
          </div>
        </div>

        <div class="card">
          <div class="card-title"><h3>Sesión</h3></div>
          <button class="btn btn-ghost" id="pfLogout">${I.logout} Cerrar sesión</button>
        </div>
      </div>
    </div>`;

    $('#pfSave').addEventListener('click', async () => {
      const btn = $('#pfSave'); btn.disabled = true; btn.textContent = 'Guardando…';
      try {
        await Store.updateProfile({
          name: $('#pfName').value.trim(), email: $('#pfEmail').value.trim(),
          phone: $('#pfPhone').value.trim(), expertise: $('#pfExp').value.trim(),
          bio: $('#pfBio').value.trim()
        });
        buildSidebar(); setActive('perfil');
        toast('Cambios guardados correctamente ✓');
      } catch (e) {
        console.error(e);
        toast('Error al guardar', true);
      } finally { btn.disabled = false; btn.textContent = 'Guardar cambios'; }
    });
    $('#pfPass').addEventListener('click', () => {
      confirmModal('Cambiar contraseña', 'Te enviaremos un enlace a tu correo para crear una contraseña nueva de forma segura.', async () => {
        const { error } = await Store.sb.functions.invoke('send-password-reset', { body: { email: Store.db.profile.email } });
        toast(error ? 'No se pudo enviar el enlace' : 'Revisa tu correo para cambiar la contraseña', !!error);
      });
    });
    /* ── Membresía: estado real leído de Stripe ──
       Las fechas se piden a Stripe en cada carga en vez de confiar en lo que
       hay guardado: si algo se desincroniza, aquí siempre manda el proveedor
       de pago. */
    const membershipBox = $('#pfMembership');

    const longDate = iso => {
      if (!iso) return null;
      try {
        return new Date(iso).toLocaleDateString('es-MX',
          { day: 'numeric', month: 'long', year: 'numeric' });
      } catch (e) { return null; }
    };

    function row(label, value, accent) {
      return `<div class="row-item" style="padding:10px 4px">
        <div class="grow"><h5>${label}</h5></div>
        <span style="color:${accent || 'var(--t2)'};font-size:.88rem;text-align:right">${value}</span>
      </div>`;
    }

    async function loadMembership() {
      membershipBox.innerHTML = '<div class="spinner" style="margin:20px auto"></div>';

      let info = null;
      try {
        const { data, error } = await Store.sb.functions.invoke('manage-subscription', { body: { action: 'status' } });
        if (!error && data && !data.error) info = data;
      } catch (e) { /* sin suscripción o Stripe no disponible */ }

      // Sin suscripción en Stripe: se muestra lo que sabe la plataforma.
      if (!info) {
        membershipBox.innerHTML =
          row('Plan actual', `<b>${esc(p.plan)}</b>`) +
          row('Miembro desde', fmt.date(p.joinedAt)) +
          (Store.hasActiveMembership()
            ? row('Próxima renovación', p.renewalDate ? fmt.date(p.renewalDate) : 'Por definir')
            : `<p style="font-size:.84rem;color:var(--t3);padding:10px 4px;line-height:1.5">
                 No tienes una suscripción activa.
                 <a href="checkout.html?plan=star" style="color:var(--red)">Ver los planes</a>
               </p>`);
        return;
      }

      const ends = longDate(info.currentPeriodEnd);
      const started = longDate(info.startedAt) || fmt.date(p.joinedAt);

      if (info.cancelAtPeriodEnd) {
        // Cancelación programada: conserva el acceso hasta la fecha.
        membershipBox.innerHTML =
          row('Plan actual', `<b>${esc(p.plan)}</b>`) +
          row('Estado', 'Cancelada', '#ffd60a') +
          row('Miembro desde', started) +
          row('Pierdes el acceso el', `<b>${ends || 'la fecha de corte'}</b>`, '#ffd60a') +
          `<p style="font-size:.82rem;color:var(--t2);padding:12px 4px 0;line-height:1.55">
             No se te cobrará de nuevo. Mantienes el acceso completo hasta esa fecha,
             y puedes reactivar tu suscripción cuando quieras antes de que llegue.
           </p>
           <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px">
             <button class="btn btn-primary btn-sm" id="pfReactivate">Reactivar suscripción</button>
             <a class="btn btn-ghost btn-sm" href="#/historial">Ver historial completo</a>
           </div>`;

        $('#pfReactivate').addEventListener('click', async () => {
          const b = $('#pfReactivate'); b.disabled = true; b.textContent = 'Reactivando…';
          try {
            const { data, error } = await Store.sb.functions.invoke('manage-subscription', { body: { action: 'reactivate' } });
            if (error || data?.error) throw new Error(data?.error || 'No se pudo reactivar');
            toast('Tu suscripción sigue activa ✓');
            await Store.reload();
            loadMembership();
          } catch (e) {
            toast(e.message || 'No se pudo reactivar', true);
            b.disabled = false; b.textContent = 'Reactivar suscripción';
          }
        });
        return;
      }

      membershipBox.innerHTML =
        row('Plan actual', `<b>${esc(p.plan)}</b>`) +
        row('Estado', 'Activa', '#4ade80') +
        row('Miembro desde', started) +
        row('Próxima renovación', ends || 'Por definir') +
        `<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px">
           <button class="btn btn-danger btn-sm" id="pfCancel">Cancelar membresía</button>
           <a class="btn btn-ghost btn-sm" href="#/historial">Ver historial completo</a>
         </div>`;

      $('#pfCancel').addEventListener('click', () => {
        confirmModal(
          'Cancelar tu membresía',
          `No se te cobrará de nuevo y conservarás el acceso completo hasta el ${ends || 'final del periodo ya pagado'}. ` +
          `Después de esa fecha perderás el acceso a módulos, mentorías y comunidad. ` +
          `Tu cuenta y tu progreso se conservan, y puedes reactivar antes de esa fecha.`,
          async () => {
            try {
              const { data, error } = await Store.sb.functions.invoke('manage-subscription', { body: { action: 'cancel' } });
              if (error || data?.error) throw new Error(data?.error || 'No se pudo cancelar');
              toast('Cancelación programada. Mantienes el acceso hasta la fecha indicada.');
              await Store.reload();
              loadMembership();
            } catch (e) {
              toast(e.message || 'No se pudo cancelar', true);
            }
          }
        );
      });
    }

    loadMembership();
    $('#pfLogout').addEventListener('click', () =>
      confirmModal('Cerrar sesión', '¿Seguro que quieres salir?', async () => { await Store.signOut(); location.replace('index.html'); }));

    $('#pfChangePhoto').addEventListener('click', () => $('#pfAvatarFile').click());
    $('#pfAvatarFile').addEventListener('change', e => {
      const file = e.target.files[0];
      if (file) openAvatarCropper(file);
      e.target.value = '';
    });
  }

  /* ══════════════════════════════════════════════════════════════
     VISTA · HISTORIAL DE MEMBRESÍA Y PAGOS
     Se lee en vivo desde Stripe en cada carga (misma Edge Function
     manage-subscription, acción 'history') — nunca una copia local que
     pueda desincronizarse. Diseño propio de CreaTuPelicula, no el
     Customer Portal de Stripe.
     ══════════════════════════════════════════════════════════════ */
  function vHistorialPagos() {
    view.innerHTML = `
    <header class="page-head">
      <a href="#/perfil" style="display:inline-flex;align-items:center;gap:7px;font-size:.82rem;color:var(--t3);margin-bottom:12px">${I.back} Mi Perfil</a>
      <span class="kicker"><span class="dot"></span>Membresía</span>
      <h1>Historial de pagos</h1>
      <p class="sub">Sincronizado en vivo con Stripe — aquí siempre manda el proveedor de pago, nunca una copia guardada.</p>
    </header>
    <div id="histBody"><div class="spinner" style="margin:40px auto"></div></div>`;

    const body = $('#histBody');
    const longDate = iso => {
      if (!iso) return '—';
      try { return new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' }); }
      catch (e) { return '—'; }
    };
    const money = (cents, currency) => `$${((cents || 0) / 100).toLocaleString('es-MX', { minimumFractionDigits: 2 })} ${currency || 'MXN'}`;

    (async () => {
      let data;
      try {
        const { data: res, error } = await Store.sb.functions.invoke('manage-subscription', { body: { action: 'history' } });
        if (error || res?.error) throw new Error(res?.error || 'No se pudo cargar el historial.');
        data = res;
      } catch (e) {
        body.innerHTML = `<div class="card" style="text-align:center;padding:40px">
          <p style="color:var(--t2)">${esc(e.message || 'No se pudo cargar el historial. Intenta de nuevo en unos minutos.')}</p>
        </div>`;
        return;
      }

      body.innerHTML = `
        <div class="card" style="margin-bottom:24px">
          <div class="card-title"><h3>Suscripción actual</h3></div>
          <div class="row-item" style="padding:10px 4px"><div class="grow"><h5>Plan</h5></div><span style="font-size:.88rem">${esc(data.plan || Store.db.profile.plan)}</span></div>
          <div class="row-item" style="padding:10px 4px"><div class="grow"><h5>Estado</h5></div><span style="font-size:.88rem;color:${data.cancelAtPeriodEnd ? '#ffd60a' : (data.status === 'active' ? '#4ade80' : 'var(--t2)')}">${data.cancelAtPeriodEnd ? 'Cancelación programada' : (data.status === 'active' ? 'Activa' : esc(data.status || '—'))}</span></div>
          <div class="row-item" style="padding:10px 4px"><div class="grow"><h5>${data.cancelAtPeriodEnd ? 'Pierdes el acceso el' : 'Próximo cobro'}</h5></div><span style="font-size:.88rem">${longDate(data.currentPeriodEnd)}</span></div>
          <div class="row-item" style="padding:10px 4px"><div class="grow"><h5>Miembro desde</h5></div><span style="font-size:.88rem">${longDate(data.startedAt)}</span></div>
          ${data.status === 'active' && !data.cancelAtPeriodEnd ? `<button class="btn btn-danger btn-sm" id="histCancel" style="margin-top:12px">Cancelar membresía</button>` : ''}
        </div>

        <div class="card-title" style="margin-bottom:12px"><h3>Facturas</h3></div>
        ${data.history && data.history.length ? `
          <div style="display:flex;flex-direction:column;gap:10px">
            ${data.history.map(h => `
              <div class="card" style="padding:16px">
                <div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px">
                  <b style="font-size:.95rem">${esc(h.plan || data.plan || 'Membresía')}</b>
                  <span class="badge ${h.status === 'Pagado' ? 'badge--ok' : 'badge--red'}">${esc(h.status)}</span>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px 16px;margin-top:12px;font-size:.82rem;color:var(--t2)">
                  <div>Fecha de compra: ${longDate(h.created)}</div>
                  <div>Monto: ${money(h.amount, h.currency)}</div>
                  <div>Renovación: ${longDate(h.periodEnd)}</div>
                  <div>Método: ${esc(h.paymentMethod || '—')}</div>
                </div>
                ${h.hostedInvoiceUrl ? `<a href="${esc(h.hostedInvoiceUrl)}" target="_blank" rel="noopener" style="font-size:.78rem;color:var(--red);margin-top:10px;display:inline-block">Ver factura ↗</a>` : ''}
              </div>`).join('')}
          </div>` : emptyState('Sin pagos registrados', 'Cuando se procese tu primer cobro, aparecerá aquí.')}
      `;

      const cancelBtn = $('#histCancel');
      if (cancelBtn) cancelBtn.addEventListener('click', () => {
        confirmModal(
          'Cancelar tu membresía',
          `No se te cobrará de nuevo y conservarás el acceso completo hasta el ${longDate(data.currentPeriodEnd)}. ` +
          `Después de esa fecha perderás el acceso a módulos, mentorías y comunidad. ` +
          `Tu cuenta y tu progreso se conservan, y puedes reactivar antes de esa fecha.`,
          async () => {
            try {
              const { data: res2, error } = await Store.sb.functions.invoke('manage-subscription', { body: { action: 'cancel' } });
              if (error || res2?.error) throw new Error(res2?.error || 'No se pudo cancelar');
              toast('Cancelación programada. Mantienes el acceso hasta la fecha indicada.');
              await Store.reload();
              vHistorialPagos();
            } catch (e) { toast(e.message || 'No se pudo cancelar', true); }
          }
        );
      });
    })();
  }

  /* ── Editor de foto de perfil: mover, arrastrar, zoom, recortar (canvas, sin librerías) ── */
  function openAvatarCropper(file) {
    const objUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      // Tamaño real del canvas (no vía CSS): así el arrastre del mouse
      // se mapea 1:1 a píxeles del canvas en cualquier pantalla.
      const SIZE = Math.min(280, Math.floor(innerWidth * 0.72), Math.floor(innerHeight * 0.4));
      const ov = modal('Ajusta tu foto', `
        <div class="cropper-wrap" style="width:${SIZE}px;height:${SIZE}px">
          <canvas id="cropCanvas" width="${SIZE}" height="${SIZE}"></canvas>
          <div class="cropper-mask"></div>
          <div class="cropper-ring"></div>
        </div>
        <p style="font-size:.78rem;color:var(--t3);text-align:center;margin:12px 0 6px">Arrastra para mover · usa el control para hacer zoom</p>
        <div class="field"><input type="range" id="cropZoom" min="1" max="3" step="0.01" value="1"></div>
        <button class="btn btn-primary btn-block" id="cropSave">${I.crop} Guardar foto</button>
        <div id="cropProgress" style="display:none;margin-top:10px">
          <div class="bar"><i style="--p:0"></i></div>
          <p style="font-size:.72rem;color:var(--t3);margin-top:6px" data-status>Subiendo… 0%</p>
        </div>`);

      const canvas = $('#cropCanvas', ov);
      const ctx = canvas.getContext('2d');
      const baseScale = Math.max(SIZE / img.width, SIZE / img.height);
      let zoom = 1, offX = 0, offY = 0;

      function clamp() {
        const s = baseScale * zoom;
        const w = img.width * s, h = img.height * s;
        const maxX = Math.max(0, (w - SIZE) / 2), maxY = Math.max(0, (h - SIZE) / 2);
        offX = Math.min(maxX, Math.max(-maxX, offX));
        offY = Math.min(maxY, Math.max(-maxY, offY));
      }
      function draw() {
        const s = baseScale * zoom;
        const w = img.width * s, h = img.height * s;
        ctx.clearRect(0, 0, SIZE, SIZE);
        ctx.drawImage(img, SIZE / 2 - w / 2 + offX, SIZE / 2 - h / 2 + offY, w, h);
      }
      draw();

      let dragging = false, lastX = 0, lastY = 0;
      canvas.addEventListener('pointerdown', e => { dragging = true; lastX = e.clientX; lastY = e.clientY; canvas.setPointerCapture(e.pointerId); });
      canvas.addEventListener('pointermove', e => {
        if (!dragging) return;
        offX += e.clientX - lastX; offY += e.clientY - lastY;
        lastX = e.clientX; lastY = e.clientY;
        clamp(); draw();
      });
      canvas.addEventListener('pointerup', () => dragging = false);
      canvas.addEventListener('pointercancel', () => dragging = false);
      $('#cropZoom', ov).addEventListener('input', e => { zoom = parseFloat(e.target.value); clamp(); draw(); });

      $('#cropSave', ov).addEventListener('click', () => {
        canvas.toBlob(async blob => {
          const prog = $('#cropProgress', ov); prog.style.display = 'block';
          const bar = prog.querySelector('.bar i'), status = prog.querySelector('[data-status]');
          const btn = $('#cropSave', ov); btn.disabled = true;
          try {
            await Store.uploadAvatar(blob, pct => { bar.style.setProperty('--p', pct / 100); status.textContent = `Subiendo… ${pct}%`; });
            status.textContent = 'Listo ✓'; status.style.color = 'var(--ok)';
            closeModal(); buildSidebar(); vPerfil();
            toast('Foto de perfil actualizada');
          } catch (e) {
            console.error(e);
            status.textContent = 'Error al subir la foto'; status.style.color = '#ff6b6b';
            btn.disabled = false;
          }
        }, 'image/webp', 0.92);
      });
      ov.addEventListener('transitionend', () => URL.revokeObjectURL(objUrl), { once: true });
    };
    img.src = objUrl;
  }

  /* ══════════════════════════════════════════════════════════════
     VISTA · CONFIGURACIÓN
     ══════════════════════════════════════════════════════════════ */
  function vConfiguracion() {
    const st = Store.db.settings;
    const sw = (id, checked, disabled) => `<label class="switch"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}><i></i></label>`;
    const admin = Store.isAdmin();
    const mode = Store.getViewMode();
    view.innerHTML = `
    <header class="page-head">
      <span class="kicker"><span class="dot"></span>Ajustes</span>
      <h1>Configuración</h1>
    </header>
    <div class="grid grid-2">
      ${admin ? `
      <div class="card">
        <div class="card-title"><h3>Modo de visualización</h3></div>
        <p style="font-size:.84rem;color:var(--t2);margin-bottom:12px">Cambia entre ver la plataforma como Administrador o revisar la experiencia real de un Alumno. Solo afecta la interfaz — tus permisos no cambian.</p>
        <div class="chips" id="viewModeChips">
          <button class="chip ${mode === 'alumno' ? 'active' : ''}" data-mode="alumno">Modo Alumno</button>
          <button class="chip ${mode !== 'alumno' ? 'active' : ''}" data-mode="admin">Modo Administrador</button>
        </div>
        ${mode !== 'alumno' ? `<a href="admin.html" class="btn btn-ghost" style="margin-top:14px;display:inline-flex">Abrir Panel Administrador →</a>` : ''}
      </div>` : ''}
      <div class="card">
        <div class="card-title"><h3>Notificaciones <span class="badge" style="margin-left:8px">${I.lock} En proceso</span></h3></div>
        <div class="row-item" style="padding:12px 4px"><div class="grow"><h5>Mentorías</h5><div class="meta">Recordatorios de sesiones en vivo</div></div>${sw('ntMent', st.notifications.mentorias, true)}</div>
        <div class="row-item" style="padding:12px 4px"><div class="grow"><h5>Comunidad</h5><div class="meta">Respuestas y menciones</div></div>${sw('ntCom', st.notifications.comunidad, true)}</div>
      </div>
      <div class="card">
        <div class="card-title"><h3>Seguridad</h3></div>
        <div class="row-item" style="padding:12px 4px">
          <span style="color:var(--t3)">${I.shield}</span>
          <div class="grow"><h5>Este dispositivo</h5><div class="meta">${esc(navigator.platform || 'Dispositivo actual')} · sesión activa</div></div>
          <span class="badge badge--ok">Actual</span>
        </div>
        <p style="font-size:.78rem;color:var(--t3);margin-top:10px">La gestión multi-dispositivo se activará con el sistema de cuentas.</p>
      </div>
      ${!admin ? `
      <div class="card" style="border-color:var(--red-border)">
        <div class="card-title"><h3>Zona de riesgo</h3></div>
        <p style="font-size:.84rem;color:var(--t2);margin-bottom:12px">Eliminar tu cuenta borra por completo tu perfil, progreso, comentarios, mensajes, favoritos, configuración y membresía. No se puede deshacer.</p>
        <button class="btn btn-ghost btn-sm" id="selfDeleteBtn" style="color:#ff6b6b;border-color:var(--red-border)">${I.trash} Eliminar mi cuenta</button>
      </div>` : ''}
    </div>`;
    if (admin) {
      $('#viewModeChips').addEventListener('click', e => {
        const btn = e.target.closest('[data-mode]');
        if (!btn) return;
        Store.setViewMode(btn.dataset.mode);
        toast(btn.dataset.mode === 'alumno' ? 'Viendo como Alumno' : 'Viendo como Administrador');
        vConfiguracion();
      });
    }
    const selfDeleteBtn = $('#selfDeleteBtn');
    if (selfDeleteBtn) selfDeleteBtn.addEventListener('click', () => {
      const ov = modal('¿Eliminar cuenta definitivamente?', `
        <p style="font-size:.88rem;color:var(--t2);margin-bottom:14px">Esta acción eliminará permanentemente tu cuenta y toda su información asociada. No podrá recuperarse.</p>
        <div class="field"><label>Escribe <b>ELIMINAR</b> para confirmar</label><input class="input" id="selfDelConfirm" placeholder="ELIMINAR"></div>
        <div style="display:flex;gap:10px;margin-top:16px">
          <button class="btn btn-ghost btn-block" id="selfDelCancel">Cancelar</button>
          <button class="btn btn-block" id="selfDelGo" disabled style="background:#ff6b6b;color:#fff">Eliminar definitivamente</button>
        </div>`);
      $('#selfDelCancel', ov).addEventListener('click', closeModal);
      const go = $('#selfDelGo', ov);
      $('#selfDelConfirm', ov).addEventListener('input', e => { go.disabled = e.target.value.trim().toUpperCase() !== 'ELIMINAR'; });
      go.addEventListener('click', async () => {
        go.disabled = true; go.textContent = 'Eliminando…';
        try {
          await Store.selfDeleteUser();
          await Store.signOut();
          location.replace('index.html');
        } catch (e) { toast('No se pudo eliminar la cuenta: ' + (e.message || ''), true); go.disabled = false; go.textContent = 'Eliminar definitivamente'; }
      });
    });
  }

  /* ── Registro de vistas ── */
  const VIEWS = {
    inicio: vInicio, modulos: vModulos, capitulo: vCapitulo, masterclass: vMasterclass,
    comunidad: vComunidad, recursos: vRecursos,
    mentorias: vMentorias, perfil: vPerfil, configuracion: vConfiguracion,
    historial: vHistorialPagos
  };

  /* ── Menú móvil ── */
  $('#mobileMenuBtn').addEventListener('click', () => {
    $('#sidebar').classList.add('open'); $('#sbScrim').classList.add('open');
  });
  $('#sbScrim').addEventListener('click', () => {
    $('#sidebar').classList.remove('open'); $('#sbScrim').classList.remove('open');
  });

  /* ── Arranque: cargar sesión + datos desde Supabase, luego renderizar ──
     Store.init() nunca debe dejar el spinner girando para siempre: si la red
     se cuelga a medias (una petición que ni resuelve ni rechaza, típico en
     conexiones inestables), fetch() no tiene timeout propio en el navegador.
     Por eso se corre contra un límite de tiempo explícito — si se agota,
     se ofrece reintentar en vez de dejar al alumno viendo "Cargando…"
     indefinidamente sin saber si algo se rompió. */
  function withTimeout(promise, ms) {
    return Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))
    ]);
  }
  function bootError(timedOut) {
    view.innerHTML = `<div class="empty" style="margin-top:12vh">
      <h4>${timedOut ? 'Esto está tardando más de lo normal' : 'No se pudo conectar'}</h4>
      <p>Revisa tu conexión e inténtalo de nuevo.</p>
      <button class="btn btn-primary btn-sm" id="bootRetry" style="margin-top:14px">Reintentar</button>
    </div>`;
    $('#bootRetry').addEventListener('click', () => location.reload());
  }
  (async function boot() {
    view.innerHTML = '<div class="spinner"></div>';
    let ok = false;
    try { ok = await withTimeout(Store.init(), 20000); }
    catch (e) {
      console.error(e);
      bootError(e && e.message === 'timeout');
      return;
    }
    if (!ok) { location.replace('auth.html'); return; }
    buildSidebar();
    window.addEventListener('hashchange', router);
    router();

    /* Si Supabase cierra la sesión del lado del servidor (token expirado,
       revocado, etc.) durante la sesión, salir de inmediato — nunca dejar
       contenido protegido visible con una sesión ya inválida. */
    Store.sb.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') location.replace('index.html');
    });

    /* Cambios de mentoría del admin (fecha, hora, zoom, nombre, descripción)
       llegan en vivo a todos los alumnos, sin recargar. */
    Store.sb.channel('mentorships-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mentorships' }, async () => {
        await Store.reload();
        const current = (location.hash.replace(/^#\//, '') || 'inicio').split('/')[0];
        if (current === 'inicio' || current === 'mentorias') router();
      })
      .subscribe();

    /* Contenido del admin (nuevo módulo, lección editada, video agregado)
       llega en vivo a Inicio/Módulos/Lecciones (el progreso vive dentro
       de esas mismas vistas), sin recargar. */
    Store.sb.channel('content-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chapters' }, async () => {
        await Store.reload();
        const current = (location.hash.replace(/^#\//, '') || 'inicio').split('/')[0];
        if (['inicio', 'modulos', 'capitulo'].includes(current)) router();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'scenes' }, async () => {
        await Store.reload();
        const current = (location.hash.replace(/^#\//, '') || 'inicio').split('/')[0];
        if (['inicio', 'modulos', 'capitulo'].includes(current)) router();
      })
      .subscribe();
  })();
})();

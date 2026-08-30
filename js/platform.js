/* ════════════════════════════════════════════════════════════════
   CREA TU PELÍCULA — Núcleo de la plataforma (Supabase)
   Store = capa de datos respaldada por Supabase con caché en memoria.
   · Lecturas: síncronas desde la caché (rápidas para renderizar).
   · Escrituras: asíncronas y optimistas contra Supabase (persisten en la nube).
   · La sesión y el progreso se sincronizan entre dispositivos por el user_id.
   ════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  const sb = window.CTPSB;
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  /* Fecha de calendario en la zona de referencia fija (nunca UTC ni la del
     dispositivo) — misma UNLOCK_TZ que el desbloqueo por días, para que
     "día de actividad" y "día de lección" nunca se desincronicen. Antes esto
     usaba toISOString() (UTC): un alumno en México que entraba entre las
     18:00 y 23:59 hora local ya caía en el día siguiente en UTC, rompiendo
     o duplicando su racha según la hora exacta de entrada. */
  const todayStr = () => {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: UNLOCK_TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date()).reduce((a, p) => (a[p.type] = p.value, a), {});
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  /* Resta/suma días de calendario a un "YYYY-MM-DD" tratándolo como fecha
     pura (mediodía UTC, para no cruzar de día por DST) — nunca la hora del
     dispositivo. Usado solo para el respaldo instantáneo de streak() antes
     de que responda el servidor. */
  const shiftDayStr = (str, deltaDays) => {
    const d = new Date(str + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + deltaDays);
    return d.toISOString().slice(0, 10);
  };

  /* Zona horaria de referencia ÚNICA para el desbloqueo progresivo de lecciones.
     Es fija y de negocio (CreaTuPelicula opera en México), nunca la del
     navegador: garantiza que el "día N" se libere a la misma hora real
     (medianoche de Ciudad de México) para todos los alumnos del mundo y sea
     inmune a que alguien cambie la zona horaria de su dispositivo. Debe coincidir
     con la constante equivalente de la Edge Function bunny-playback-token. */
  const UNLOCK_TZ = 'America/Mexico_City';

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* Un solo intento de PUT/POST a Storage vía XHR directo (no el SDK): el
     SDK de supabase-js no emite eventos de progreso de bytes; XHR sí. */
  function uploadAttempt(bucket, path, file, token, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      /* Codificar cada segmento de la ruta por separado (no la ruta entera):
         encodeURIComponent(path) convierte la barra de carpeta en %2F, y el
         router de Storage espera esa barra literal para reconocer la
         carpeta — con %2F la API respondía 400 (ruta inválida). */
      const encodedPath = path.split('/').map(encodeURIComponent).join('/');
      xhr.open('POST', `${window.CTPSB_URL}/storage/v1/object/${bucket}/${encodedPath}`);
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.setRequestHeader('apikey', window.CTPSB_KEY);
      xhr.setRequestHeader('x-upsert', 'true');
      xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
      xhr.upload.onprogress = e => { if (onProgress && e.lengthComputable) onProgress(Math.round(e.loaded / e.total * 100)); };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) return resolve();
        /* Incluir la respuesta del servidor (p.ej. "row-level security policy")
           en vez de solo el código: un 400 puede ser ruta inválida, RLS, tamaño
           o MIME — sin el mensaje real cada caso se ve idéntico. */
        let detail = '';
        try { detail = JSON.parse(xhr.responseText).message || ''; } catch (e) { detail = xhr.responseText || ''; }
        const err = new Error('Error al subir el archivo (' + xhr.status + ')' + (detail ? ': ' + detail : ''));
        err.status = xhr.status;
        reject(err);
      };
      xhr.onerror = () => reject(new Error('Error de red al subir el archivo'));
      xhr.ontimeout = () => reject(new Error('Tiempo de espera agotado al subir el archivo'));
      xhr.send(file);
    });
  }

  /* Subida resumable (TUS) — método recomendado por Supabase para archivos
     >6MB. Ventajas reales sobre el POST estándar: sube en trozos de 6MB (no
     reintenta el archivo entero si se corta la red), reanuda desde donde se
     quedó si el usuario pierde conexión, y tus-js-client hace su propio
     backoff. Supabase EXIGE chunkSize de exactamente 6MB. */
  const TUS_CHUNK = 6 * 1024 * 1024;
  function uploadResumable(bucket, path, file, token, onProgress) {
    return new Promise((resolve, reject) => {
      const upload = new tus.Upload(file, {
        endpoint: `${window.CTPSB_URL}/storage/v1/upload/resumable`,
        retryDelays: [0, 1000, 3000, 5000, 10000],
        headers: { authorization: `Bearer ${token}`, 'x-upsert': 'true' },
        uploadDataDuringCreation: true,
        removeFingerprintOnSuccess: true,
        chunkSize: TUS_CHUNK,
        metadata: {
          bucketName: bucket,
          objectName: path,
          contentType: file.type || 'application/octet-stream',
          cacheControl: '3600'
        },
        onError: err => reject(err),
        onProgress: (sent, total) => { if (onProgress && total) onProgress(Math.round(sent / total * 100)); },
        onSuccess: () => resolve()
      });
      /* Si quedó una subida a medias del mismo archivo, retomarla en vez de
         empezar de cero. */
      upload.findPreviousUploads().then(prev => {
        if (prev.length) upload.resumeFromPreviousUpload(prev[0]);
        upload.start();
      }).catch(() => upload.start());
    });
  }

  /* Subida con reintentos. Elige el método según el tamaño, siguiendo la
     recomendación oficial de Supabase: >6MB → resumable (TUS); por debajo,
     el POST estándar (más simple y con menos handshakes).
     Nota: el File nunca se carga entero en memoria JS — tanto XHR como TUS
     lo leen en streaming desde disco. */
  const RESUMABLE_THRESHOLD = 6 * 1024 * 1024;
  async function uploadToStorage(bucket, path, file, onProgress) {
    const { data } = await sb.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error('Sesión no válida');
    const publicUrl = `${window.CTPSB_URL}/storage/v1/object/public/${bucket}/${path}`;

    if (file.size > RESUMABLE_THRESHOLD && window.tus) {
      // TUS ya reintenta y reanuda internamente; no envolver en otro bucle.
      await uploadResumable(bucket, path, file, token, onProgress);
      return publicUrl;
    }

    const maxAttempts = 3;
    let lastErr;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await uploadAttempt(bucket, path, file, token, onProgress);
        return publicUrl;
      } catch (e) {
        lastErr = e;
        if (typeof e.status === 'number') throw e; // error del servidor (4xx/5xx no transitorio): no reintentar
        if (attempt < maxAttempts) await sleep(800 * attempt); // backoff: red/timeout, sí vale la pena reintentar
      }
    }
    throw lastErr;
  }

  /* Borra el archivo físico en Storage a partir de la URL pública guardada.
     Ignora URLs externas (YouTube/Vimeo/links) — solo actúa sobre objetos
     realmente alojados en este proyecto de Supabase. No lanza si falla
     (limpieza best-effort: nunca debe bloquear el borrado del registro). */
  async function deleteStorageObject(url) {
    if (!url) return;
    const marker = '/storage/v1/object/public/';
    const idx = url.indexOf(marker);
    if (idx === -1) return;
    const rest = url.slice(idx + marker.length).split('?')[0];
    const slash = rest.indexOf('/');
    if (slash === -1) return;
    const bucket = rest.slice(0, slash);
    const path = decodeURIComponent(rest.slice(slash + 1));
    const { error } = await sb.storage.from(bucket).remove([path]);
    if (error) console.error('No se pudo borrar el archivo de Storage:', bucket, path, error);
  }

  /* Borra un video marcado como "bunny:{id}" en Bunny Stream, o delega a
     deleteStorageObject si es una URL de Storage. No lanza si falla
     (limpieza best-effort, igual que deleteStorageObject). */
  async function deleteBunnyOrStorageVideo(url) {
    if (!url) return;
    const bunny = url.match(/^bunny:([\w-]{10,60})$/);
    if (!bunny) return deleteStorageObject(url);
    try {
      const { data, error } = await sb.functions.invoke('bunny-delete-video', { body: { videoId: bunny[1] } });
      if (error || data?.error) console.error('No se pudo borrar el video de Bunny:', bunny[1], error || data.error);
    } catch (e) { console.error('No se pudo borrar el video de Bunny:', bunny[1], e); }
  }

  /* Caché en memoria con la misma forma que consumen las vistas */
  let db = blankDB();
  let me = null;            // user id de la sesión
  let cachedStreak = null;  // racha autoritativa, calculada en el servidor (Postgres)

  function blankDB() {
    return {
      session: { loggedIn: false, userId: null },
      profile: { name: '', email: '', phone: '', expertise: '', bio: '', avatar: '', plan: 'Sala Star', role: 'member', renewalDate: '', joinedAt: null },
      settings: { notifications: { mentorias: true, comunidad: true } },
      chapters: [], masterclasses: [], resources: [], mentorships: [],
      progress: { scenes: {}, lastSceneId: null, lastChapterId: null },
      sceneComments: {},
      resourceFavs: [],
      activity: [], visits: [],
      community: { channels: [], messages: [], testimonials: [], faqs: [], profiles: {}, favorites: [] }
    };
  }

  /* ── Mapeos DB → forma de caché ── */
  const mapScene = s => ({
    id: s.id, title: s.title, subtitle: s.subtitle || '', description: s.description || '',
    videoUrl: s.video_url, thumb: s.thumb_url || '', duration: s.duration, files: s.files || [],
    status: s.status || 'published', sort: s.sort_order, unlockDay: s.unlock_day || 0
  });
  const mapChapter = (c, scenes) => ({
    id: c.id, num: c.num, title: c.title, desc: c.description, cover: c.cover_url,
    color: c.color || '', status: c.status || 'published', unlockDay: c.unlock_day || 0,
    scenes: scenes.filter(s => s.chapter_id === c.id).sort((a, b) => a.sort_order - b.sort_order).map(mapScene)
  });
  const mapMc = m => ({ id: m.id, title: m.title, category: m.category, thumb: m.thumb_url, videoUrl: m.video_url, duration: m.duration, desc: m.description, date: m.published_at });
  const mapRes = r => ({ id: r.id, type: r.type, title: r.title, desc: r.description, url: r.url });
  const mapMent = m => ({
    id: m.id, title: m.title, date: m.starts_at, zoom: m.zoom_url, recordingUrl: m.recording_url, notes: m.notes,
    durationMinutes: m.duration_minutes ?? 60, endsAt: m.ends_at, availableUntil: m.available_until
  });
  const mapMsg = (m, reactions) => ({
    id: m.id, channelId: m.channel_id, userId: m.user_id, author: m.author_name, text: m.body,
    ts: new Date(m.created_at).getTime(), replyTo: m.reply_to, pinned: m.pinned,
    hidden: m.hidden, featured: m.featured, title: m.title || '', eventAt: m.event_at || null,
    reactions: reactions.filter(r => r.message_id === m.id).reduce((acc, r) => { (acc[r.emoji] = acc[r.emoji] || []).push(r.user_id); return acc; }, {})
  });

  /* ════════════════════════════════════════════════════════════
     Carga completa de la caché para el usuario en sesión
     ════════════════════════════════════════════════════════════ */
  async function loadAll() {
    /* Fase 1: perfil + datos propios del usuario (nunca dependen de membresía,
       RLS los filtra por user_id=auth.uid()) y contenido semi-público
       (testimonios aprobados, nombres/avatares de comunidad). */
    const [profileR, progR, resFavR, actR, visR, testiR, cprofR, cfavR] = await Promise.all([
      sb.from('profiles').select('*').eq('id', me).maybeSingle(),
      sb.from('scene_progress').select('*').eq('user_id', me),
      sb.from('resource_favorites').select('*').eq('user_id', me),
      sb.from('activity').select('*').eq('user_id', me).order('created_at', { ascending: false }).limit(40),
      sb.from('visits').select('*').eq('user_id', me),
      sb.from('testimonials').select('*').order('created_at', { ascending: false }),
      sb.rpc('community_profiles'),
      sb.from('community_favorites').select('favorite_user_id').eq('user_id', me)
    ]);

    const p0 = profileR.data;
    const nowMs = Date.now();
    /* Mínimo privilegio: las tablas premium (módulos/lecciones/masterclass/
       recursos/mentorías/comunidad) están gateadas por RLS a is_admin() OR
       has_active_membership() — replicamos la misma fórmula aquí para no
       pedirlas cuando sabemos que van a volver vacías. */
    const canSeePremium = !!p0 && (
      p0.role === 'admin' ||
      p0.membership_status === 'active' ||
      (!!p0.cancel_at_period_end && !!p0.membership_ends_at && new Date(p0.membership_ends_at).getTime() > nowMs)
    );

    const emptyR = { data: [] };
    const [chaptersR, scenesR, mcR, resR, mentR, chanR, msgR, reactR, faqQR, faqAR, scomR] = canSeePremium
      ? await Promise.all([
          sb.from('chapters').select('*').order('sort_order'),
          sb.from('scenes').select('*').order('sort_order'),
          sb.from('masterclasses').select('*').order('published_at', { ascending: false }),
          sb.from('resources').select('*').order('created_at', { ascending: false }),
          sb.from('mentorships').select('*').order('starts_at'),
          sb.from('community_channels').select('*').order('sort_order'),
          sb.from('community_messages').select('*').order('created_at'),
          sb.from('message_reactions').select('*'),
          sb.from('faq_questions').select('*').order('created_at', { ascending: false }),
          sb.from('faq_answers').select('*').order('created_at'),
          sb.from('scene_comments').select('*').order('created_at'),
        ])
      : [emptyR, emptyR, emptyR, emptyR, emptyR, emptyR, emptyR, emptyR, emptyR, emptyR, emptyR];

    const scenes = scenesR.data || [];

    db = blankDB();
    db.session = { loggedIn: true, userId: me };

    const p = profileR.data;
    if (p) db.profile = {
      name: p.name, email: p.email, phone: p.phone || '', expertise: p.expertise || '', bio: p.bio || '',
      avatar: p.avatar_url || '', plan: 'Sala Star', role: p.role,
      renewalDate: p.renewal_date || '', joinedAt: p.joined_at,
      muted: !!p.muted, communitySuspended: !!p.community_suspended,
      membershipStatus: p.membership_status || 'none', membershipPlan: p.membership_plan || '',
      cancelAtPeriodEnd: !!p.cancel_at_period_end, membershipEndsAt: p.membership_ends_at || null,
      membershipStartedAt: p.membership_started_at || null, timezone: p.timezone || 'America/Mexico_City',
      longestStreak: p.longest_streak || 0
    };
    db.progress.lastSceneId = p?.last_scene_id || null;
    db.progress.lastChapterId = p?.last_chapter_id || null;
    const st = p?.settings || {};
    db.settings = {
      notifications: Object.assign({ mentorias: true, comunidad: true }, st.notifications)
    };

    db.chapters = (chaptersR.data || []).map(c => mapChapter(c, scenes));
    db.masterclasses = (mcR.data || []).map(mapMc);
    db.resources = (resR.data || []).map(mapRes);
    db.mentorships = (mentR.data || []).map(mapMent);

    (progR.data || []).forEach(r => db.progress.scenes[r.scene_id] = r.completed_at);
    db.resourceFavs = (resFavR.data || []).map(r => r.resource_id);
    db.activity = (actR.data || []).map(a => ({ id: a.id, ts: new Date(a.created_at).getTime(), text: a.text }));
    db.visits = (visR.data || []).map(v => v.day).sort();

    db.community.channels = (chanR.data || []).map(c => ({ id: c.id, key: c.key, name: c.name, plan: c.plan, readonly: c.readonly }));
    const reactions = reactR.data || [];
    db.community.messages = (msgR.data || []).map(m => mapMsg(m, reactions));
    db.community.testimonials = (testiR.data || []).map(t => ({ id: t.id, userId: t.user_id, author: t.author_name, text: t.body, date: t.created_at, approved: t.approved !== false, featured: !!t.featured, photoType: t.photo_type || 'none', photoUrl: t.photo_url || '', photoBeforeUrl: t.photo_before_url || '', photoAfterUrl: t.photo_after_url || '' }));
    const faqAnswers = faqAR.data || [];
    db.community.faqs = (faqQR.data || []).map(q => ({
      id: q.id, userId: q.user_id, author: q.author_name, question: q.question,
      date: q.created_at,
      answers: faqAnswers.filter(a => a.question_id === q.id)
        .map(a => ({ id: a.id, userId: a.user_id, author: a.author_name, text: a.answer, date: a.created_at }))
    }));
    (scomR.data || []).forEach(c => { (db.sceneComments[c.scene_id] = db.sceneComments[c.scene_id] || []).push({ id: c.id, userId: c.user_id, author: c.author_name, text: c.body, ts: new Date(c.created_at).getTime() }); });
    (cprofR.data || []).forEach(p2 => { db.community.profiles[p2.id] = { name: p2.name, avatar: p2.avatar_url || '' }; });
    db.community.favorites = (cfavR.data || []).map(f => f.favorite_user_id);
  }

  /* ════════════════════════════════════════════════════════════
     Store API
     ════════════════════════════════════════════════════════════ */
  const Store = {
    get db() { return db; },
    get sb() { return sb; },
    uid,
    currentUserId() { return me; },
    isAdmin() { return db.profile.role === 'admin'; },
    /* Misma fórmula que has_active_membership() en Postgres: activa, o en
       periodo de gracia tras cancelar (cancel_at_period_end con fecha de
       fin futura) — antes solo miraba membershipStatus==='active' y perdía
       el periodo de gracia. */
    hasActiveMembership() {
      const p = db.profile;
      return p.membershipStatus === 'active' ||
        (p.cancelAtPeriodEnd && !!p.membershipEndsAt && new Date(p.membershipEndsAt).getTime() > Date.now());
    },

    /* ── Desbloqueo progresivo: réplica en JS (para UX, candado + cuenta
       regresiva) de la misma fórmula de "día de calendario" que aplica de
       verdad el backend (Edge Function bunny-playback-token). La protección
       real vive en el servidor — esto solo evita que el alumno tenga que
       esperar el rechazo para saber que algo está bloqueado y cuándo se libera.

       Zona de referencia ÚNICA y FIJA para todos (UNLOCK_TZ), nunca la del
       navegador: el desbloqueo debe ser determinista e idéntico para cualquier
       usuario en cualquier país, e inmune a que cambie la zona de su dispositivo.
       Día 0 = día de calendario (en Ciudad de México) en que inició la membresía;
       Día N = se libera a las 00:00 hora de Ciudad de México, N días después. ── */
    _localDay(iso) {
      const d = new Date(new Date(iso).toLocaleString('en-US', { timeZone: UNLOCK_TZ }));
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    },
    _daysSinceMembershipStart() {
      if (!db.profile.membershipStartedAt) return null;
      const startDay = this._localDay(db.profile.membershipStartedAt);
      const todayDay = this._localDay(new Date().toISOString());
      return Math.round((todayDay - startDay) / 86400000);
    },
    /* Expuesto para diagnóstico/soporte: cuántos días de calendario (México)
       han pasado desde el inicio de la membresía. null si no hay membresía. */
    daysSinceStart() { return this._daysSinceMembershipStart(); },
    isUnlocked(unlockDay) {
      if (this.isAdmin()) return true;
      const diff = this._daysSinceMembershipStart();
      return diff !== null && diff >= (unlockDay || 0);
    },
    daysUntilUnlock(unlockDay) {
      const diff = this._daysSinceMembershipStart();
      if (diff === null) return unlockDay || 0;
      return Math.max(0, (unlockDay || 0) - diff);
    },

    /* ── Visibilidad (contenido oculto) ──
       Un módulo/lección con status !== 'published' está oculto. A un alumno
       real, RLS nunca le manda esas filas (protección real en el backend),
       así que `db.chapters` ya viene sin ellas. El admin SÍ las recibe (para
       gestionarlas): `isVisible` decide si mostrarlas en el espacio del
       alumno — solo cuando el admin NO está en Modo Alumno (effectiveAdmin),
       para que el Modo Alumno sea una vista fiel de lo que ve un alumno. ── */
    isVisible(item) { return (item && item.status === 'published') || this.effectiveAdmin(); },
    isHidden(item) { return !!item && item.status !== 'published'; },
    /* Capítulos visibles para el espacio del alumno, con sus escenas también
       filtradas por visibilidad. Devuelve copias superficiales para no mutar
       la caché (el admin sigue teniendo `db.chapters` completo para el panel). */
    visibleChapters() {
      return db.chapters
        .filter(c => this.isVisible(c))
        .map(c => ({ ...c, scenes: c.scenes.filter(s => this.isVisible(s)) }));
    },

    /* Revalidación ligera de sesión/membresía contra el servidor — se usa en
       cada navegación a una ruta protegida (no dispara loadAll() completo). */
    async refreshAccessState() {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) return false;
      const { data, error } = await sb.from('profiles')
        .select('role,membership_status,cancel_at_period_end,membership_ends_at').eq('id', me).maybeSingle();
      if (error || !data) return false;
      db.profile.role = data.role;
      db.profile.membershipStatus = data.membership_status || 'none';
      db.profile.cancelAtPeriodEnd = !!data.cancel_at_period_end;
      db.profile.membershipEndsAt = data.membership_ends_at || null;
      return true;
    },

    /* ── Modo de visualización: solo UI (localStorage), nunca toca el rol real
       ni RLS — el backend sigue validando permisos por isAdmin(). ── */
    getViewMode() { return localStorage.getItem('ctp_view_mode') === 'alumno' ? 'alumno' : 'admin'; },
    setViewMode(mode) { localStorage.setItem('ctp_view_mode', mode === 'alumno' ? 'alumno' : 'admin'); },
    effectiveAdmin() { return this.isAdmin() && this.getViewMode() !== 'alumno'; },

    /* ── Sesión ── */
    async init() {
      const { data } = await sb.auth.getSession();
      if (!data.session) { db.session.loggedIn = false; return false; }
      me = data.session.user.id;
      await loadAll();
      /* Nota: el desbloqueo progresivo NO usa la zona horaria del navegador,
         sino una referencia fija (UNLOCK_TZ = Ciudad de México) idéntica en
         frontend y backend, para que sea determinista e inmune al dispositivo.
         Por eso ya no se captura ni se escribe profiles.timezone aquí. */
      await this.trackVisit();
      return true;
    },
    isLogged() { return db.session.loggedIn; },
    async signOut() {
      await sb.auth.signOut();
      db = blankDB(); me = null; cachedStreak = null;
      /* Cierre de sesión totalmente limpio: nada de la app queda en
         localStorage/sessionStorage (modo admin/alumno, elección pendiente
         de signup, etc.) — solo se tocan las claves propias ("ctp_"), nunca
         las de terceros. */
      Object.keys(localStorage).filter(k => k.startsWith('ctp_')).forEach(k => localStorage.removeItem(k));
      sessionStorage.clear();
    },

    /* ── Racha: se registra y se calcula ÍNTEGRAMENTE en Postgres (RPC
       record_daily_activity, SECURITY DEFINER) — el cliente ya no escribe
       directamente en "visits". auth.uid() decide de quién es la actividad
       (nunca un user_id que mande el navegador), así que un alumno no puede
       tocar la racha de otro. La llamada es idempotente por día (clave
       primaria user_id+day): abrir varias pestañas o volver varias veces el
       mismo día nunca incrementa la racha más de una vez. Solo cuenta como
       "entrar" para alumnos con membresía activa (o admin) — sin membresía
       no hay sistema de rachas/lecciones que registrar. ── */
    async trackVisit() {
      if (!this.isAdmin() && !this.hasActiveMembership()) return;
      const t = todayStr();
      if (!db.visits.includes(t)) { db.visits.push(t); db.visits.sort(); }
      await this.refreshStreak();
    },
    async refreshStreak() {
      const { data, error } = await sb.rpc('record_daily_activity');
      if (!error && data) {
        if (typeof data.current_streak === 'number') cachedStreak = data.current_streak;
        if (typeof data.longest_streak === 'number') db.profile.longestStreak = data.longest_streak;
      }
      return this.streak();
    },
    streak() {
      if (cachedStreak !== null) return cachedStreak;
      // Respaldo instantáneo mientras responde el servidor (misma fuente de datos ya sincronizada,
      // misma zona de referencia fija que el servidor — nunca la hora del dispositivo).
      const set = new Set(db.visits); let count = 0;
      let d = todayStr();
      if (!set.has(d)) d = shiftDayStr(d, -1);
      while (set.has(d)) { count++; d = shiftDayStr(d, -1); }
      return count;
    },
    longestStreak() { return db.profile.longestStreak || 0; },

    /* ── Actividad real ── */
    async logActivity(text) {
      const row = { id: uid(), user_id: me, text, created_at: new Date().toISOString() };
      db.activity.unshift({ id: row.id, ts: Date.now(), text });
      db.activity = db.activity.slice(0, 40);
      await sb.from('activity').insert(row);
    },

    /* ── Progreso de escenas ── */
    allScenes() { return db.chapters.flatMap(c => c.scenes.map(s => ({ ...s, chapterId: c.id, chapterTitle: c.title }))); },
    sceneDone(id) { return !!db.progress.scenes[id]; },
    async toggleScene(id, chapterId) {
      if (db.progress.scenes[id]) {
        delete db.progress.scenes[id];
        await sb.from('scene_progress').delete().eq('user_id', me).eq('scene_id', id);
      } else {
        db.progress.scenes[id] = new Date().toISOString();
        await sb.from('scene_progress').upsert({ user_id: me, scene_id: id });
        const sc = this.allScenes().find(s => s.id === id);
        if (sc) this.logActivity(`Completaste la escena “${sc.title}”`);
      }
      this.setLastScene(id, chapterId);
      await this.trackVisit();       // completar contenido cuenta como actividad del día
    },
    async setLastScene(id, chapterId) {
      db.progress.lastSceneId = id; db.progress.lastChapterId = chapterId;
      await sb.from('profiles').update({ last_scene_id: id, last_chapter_id: chapterId }).eq('id', me);
    },
    chapterProgress(ch) {
      /* El progreso solo cuenta lecciones publicadas: una lección oculta no
         es "disponible" y nunca debe contar en el total ni en el porcentaje,
         ni siquiera para el admin que la ve con la etiqueta "Oculto". */
      const counted = ch.scenes.filter(s => s.status === 'published');
      const total = counted.length;
      const done = counted.filter(s => this.sceneDone(s.id)).length;
      return { done, total, pct: total ? Math.round(done / total * 100) : 0 };
    },

    async addSceneComment(sceneId, text) {
      const row = { id: uid(), scene_id: sceneId, user_id: me, author_name: db.profile.name, body: text };
      (db.sceneComments[sceneId] = db.sceneComments[sceneId] || []).push({ id: row.id, userId: me, author: db.profile.name, text, ts: Date.now() });
      await sb.from('scene_comments').insert(row);
    },
    async deleteSceneComment(sceneId, commentId) {
      const list = db.sceneComments[sceneId];
      if (list) db.sceneComments[sceneId] = list.filter(c => c.id !== commentId);
      const { error } = await sb.from('scene_comments').delete().eq('id', commentId);
      if (error) throw error;
    },

    /* ── Favoritos ── */
    async toggleResourceFav(id) {
      const i = db.resourceFavs.indexOf(id);
      if (i >= 0) { db.resourceFavs.splice(i, 1); await sb.from('resource_favorites').delete().eq('user_id', me).eq('resource_id', id); }
      else { db.resourceFavs.push(id); await sb.from('resource_favorites').upsert({ user_id: me, resource_id: id }); }
    },
    /* ── Perfil / configuración ── */
    async updateProfile(fields) {
      Object.assign(db.profile, fields);
      const patch = {};
      if ('name' in fields) patch.name = fields.name;
      if ('email' in fields) patch.email = fields.email;
      if ('phone' in fields) patch.phone = fields.phone;
      if ('expertise' in fields) patch.expertise = fields.expertise;
      if ('bio' in fields) patch.bio = fields.bio;
      if ('avatar' in fields) patch.avatar_url = fields.avatar;
      const { error } = await sb.from('profiles').update(patch).eq('id', me);
      if (error) throw error;
    },
    /* Sube la foto de perfil (ya recortada/cuadrada, como Blob JPEG) y
       actualiza el perfil con la nueva URL (con cache-bust) al instante,
       en toda la plataforma: sidebar, comunidad, comentarios, mensajes. */
    async uploadAvatar(blob, onProgress) {
      const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/png' ? 'png' : 'jpg';
      const path = `${me}.${ext}`;
      const oldPath = db.profile.avatar ? db.profile.avatar.split('?')[0] : '';
      await uploadToStorage('avatars', path, blob, onProgress);
      if (oldPath && !oldPath.endsWith(`/${path}`)) await deleteStorageObject(oldPath);
      const url = `${window.CTPSB_URL}/storage/v1/object/public/avatars/${path}?t=${Date.now()}`;
      db.profile.avatar = url;
      if (db.community.profiles[me]) db.community.profiles[me].avatar = url;
      const { error } = await sb.from('profiles').update({ avatar_url: url }).eq('id', me);
      if (error) throw error;
      return url;
    },
    /* ── Comunidad ── */
    async sendMessage(channelId, text, replyTo) {
      const row = { id: uid(), channel_id: channelId, user_id: me, author_name: db.profile.name, body: text, reply_to: replyTo || null };
      db.community.messages.push({ id: row.id, channelId, userId: me, author: db.profile.name, text, ts: Date.now(), replyTo: replyTo || null, pinned: false, reactions: {} });
      const { error } = await sb.from('community_messages').insert(row);
      if (error) return { error };
      return {};
    },
    /* Una sola reacción por usuario por mensaje (como Discord/Slack/FB):
       pulsar el mismo emoji la quita (toggle); pulsar uno distinto
       reemplaza la anterior. Garantizado por la PK (message_id,user_id)
       en la base de datos, no solo por este código. */
    async toggleReaction(msgId, emoji) {
      const m = db.community.messages.find(x => x.id === msgId); if (!m) return;
      const prevEmoji = Object.keys(m.reactions).find(e => (m.reactions[e] || []).includes(me));
      if (prevEmoji) { const arr = m.reactions[prevEmoji]; arr.splice(arr.indexOf(me), 1); }
      if (prevEmoji === emoji) {
        await sb.from('message_reactions').delete().eq('message_id', msgId).eq('user_id', me);
        return;
      }
      m.reactions[emoji] = m.reactions[emoji] || [];
      m.reactions[emoji].push(me);
      const { error } = await sb.from('message_reactions').upsert({ message_id: msgId, user_id: me, emoji }, { onConflict: 'message_id,user_id' });
      if (error) throw error;
    },
    async pinMessage(msgId, pinned) {
      const m = db.community.messages.find(x => x.id === msgId); if (m) m.pinned = pinned;
      await sb.from('community_messages').update({ pinned }).eq('id', msgId);
    },
    async editMessage(msgId, text) {
      const m = db.community.messages.find(x => x.id === msgId); if (m) m.text = text;
      await sb.from('community_messages').update({ body: text, edited_at: new Date().toISOString() }).eq('id', msgId);
    },
    async deleteMessage(msgId) {
      db.community.messages = db.community.messages.filter(x => x.id !== msgId);
      await sb.from('community_messages').delete().eq('id', msgId);
    },

    /* ── FAQ tipo foro: cualquier miembro pregunta y responde; solo el
       autor (o admin) edita/elimina su propia pregunta; eliminar respuesta
       propia o de admin. RLS aplica exactamente las mismas reglas. ── */
    async addFaqQuestion(text) {
      const row = { id: uid(), user_id: me, author_name: db.profile.name, question: text };
      db.community.faqs.unshift({ id: row.id, userId: me, author: db.profile.name, question: text, date: new Date().toISOString(), answers: [] });
      const { error } = await sb.from('faq_questions').insert(row);
      if (error) throw error;
    },
    async editFaqQuestion(id, text) {
      const q = db.community.faqs.find(x => x.id === id); if (q) q.question = text;
      const { error } = await sb.from('faq_questions').update({ question: text, updated_at: new Date().toISOString() }).eq('id', id);
      if (error) throw error;
    },
    async deleteFaqQuestion(id) {
      db.community.faqs = db.community.faqs.filter(x => x.id !== id);
      const { error } = await sb.from('faq_questions').delete().eq('id', id);
      if (error) throw error;
    },
    async addFaqAnswer(questionId, text) {
      const row = { id: uid(), question_id: questionId, user_id: me, author_name: db.profile.name, answer: text };
      const q = db.community.faqs.find(x => x.id === questionId);
      if (q) q.answers.push({ id: row.id, userId: me, author: db.profile.name, text, date: new Date().toISOString() });
      const { error } = await sb.from('faq_answers').insert(row);
      if (error) throw error;
    },
    async deleteFaqAnswer(questionId, answerId) {
      const q = db.community.faqs.find(x => x.id === questionId);
      if (q) q.answers = q.answers.filter(a => a.id !== answerId);
      const { error } = await sb.from('faq_answers').delete().eq('id', answerId);
      if (error) throw error;
    },
    /* photo: { type: 'none'|'single'|'before'|'after'|'before_after', url, beforeUrl, afterUrl } */
    /* Todo testimonio nuevo entra pendiente de revisión — nunca se publica
       automáticamente. Solo el admin puede aprobarlo (adminToggleTestimonialApproved). */
    async addTestimonial(text, photo) {
      photo = photo || { type: 'none' };
      const row = {
        id: uid(), user_id: me, author_name: db.profile.name, body: text, approved: false,
        photo_type: photo.type || 'none',
        photo_url: photo.url || '',
        photo_before_url: photo.beforeUrl || '',
        photo_after_url: photo.afterUrl || ''
      };
      const { error } = await sb.from('testimonials').insert(row);
      if (error) throw error;
      db.community.testimonials.unshift({
        id: row.id, userId: me, author: db.profile.name, text, date: new Date().toISOString(), approved: false,
        photoType: row.photo_type, photoUrl: row.photo_url, photoBeforeUrl: row.photo_before_url, photoAfterUrl: row.photo_after_url
      });
      this.logActivity('Compartiste tu testimonio ⭐');
    },
    async uploadTestimonialPhoto(file) {
      const path = `testimonials/${me}/${uid()}-${file.name}`;
      return uploadToStorage('content', path, file);
    },
    async deleteTestimonial(id) {
      const t = db.community.testimonials.find(x => x.id === id);
      db.community.testimonials = db.community.testimonials.filter(x => x.id !== id);
      await sb.from('testimonials').delete().eq('id', id);
      if (t) await Promise.all([deleteStorageObject(t.photoUrl), deleteStorageObject(t.photoBeforeUrl), deleteStorageObject(t.photoAfterUrl)]);
    },

    /* ── Mensajería directa (1:1) ── */
    async sendDirectMessage(toUserId, body) {
      const row = { sender_id: me, recipient_id: toUserId, body };
      const { error } = await sb.from('direct_messages').insert(row);
      if (error) throw error;
    },
    async getConversation(otherUserId) {
      const { data, error } = await sb.from('direct_messages').select('*')
        .or(`and(sender_id.eq.${me},recipient_id.eq.${otherUserId}),and(sender_id.eq.${otherUserId},recipient_id.eq.${me})`)
        .order('created_at', { ascending: true });
      if (error) throw error;
      return (data || []).map(r => ({ id: r.id, senderId: r.sender_id, recipientId: r.recipient_id, body: r.body, ts: new Date(r.created_at).getTime(), readAt: r.read_at }));
    },
    async markConversationRead(otherUserId) {
      await sb.from('direct_messages').update({ read_at: new Date().toISOString() }).eq('sender_id', otherUserId).eq('recipient_id', me).is('read_at', null);
    },
    async unreadDMCount() {
      const { count, error } = await sb.from('direct_messages').select('id', { count: 'exact', head: true }).eq('recipient_id', me).is('read_at', null);
      if (error) return 0;
      return count || 0;
    },

    /* ── Moderación de Comunidad (admin) ── */
    async adminToggleMessageHidden(msgId, hidden) {
      const m = db.community.messages.find(x => x.id === msgId); if (m) m.hidden = hidden;
      const { error } = await sb.from('community_messages').update({ hidden }).eq('id', msgId);
      if (error) throw error;
    },
    async adminToggleMessageFeatured(msgId, featured) {
      const m = db.community.messages.find(x => x.id === msgId); if (m) m.featured = featured;
      const { error } = await sb.from('community_messages').update({ featured }).eq('id', msgId);
      if (error) throw error;
    },
    async adminToggleTestimonialApproved(id, approved) {
      const t = db.community.testimonials.find(x => x.id === id); if (t) t.approved = approved;
      const { error } = await sb.from('testimonials').update({ approved }).eq('id', id);
      if (error) throw error;
    },
    async adminToggleTestimonialFeatured(id, featured) {
      const t = db.community.testimonials.find(x => x.id === id); if (t) t.featured = featured;
      const { error } = await sb.from('testimonials').update({ featured }).eq('id', id);
      if (error) throw error;
    },
    async adminSetUserModeration(userId, { muted, communitySuspended }) {
      const { error } = await sb.rpc('admin_set_moderation', { target_id: userId, p_muted: muted, p_community_suspended: communitySuspended });
      if (error) throw error;
    },
    async adminUpdateUserName(userId, name) {
      const { error } = await sb.rpc('admin_update_user_name', { target_id: userId, new_name: name });
      if (error) throw error;
      if (userId === me) db.profile.name = name.trim();
      const prof = db.community.profiles[userId];
      if (prof) prof.name = name.trim();
    },
    /* Alta manual de un miembro (sin Stripe, sin cobro): crea la cuenta en
       Supabase Auth y activa la membresía. Todo ocurre en el servidor vía la
       RPC SECURITY DEFINER admin_create_manual_member, que exige is_admin() —
       nunca se usa service_role en el navegador. Queda marcado como
       membership_source='manual' para distinguirlo de las compras por Stripe. */
    async adminCreateManualMember({ email, password, name, plan = 'star' }) {
      const { data, error } = await sb.rpc('admin_create_manual_member', {
        p_email: email, p_password: password, p_name: name || null, p_plan: plan
      });
      if (error) throw error;
      return data;
    },
    /* Gestión de usuarios desde el panel. Cada una va contra una RPC
       SECURITY DEFINER acotada a sus columnas — nunca se abrió una política
       UPDATE general sobre profiles. El backend revalida is_admin() siempre. */
    async adminSetMembership(userId, plan, status) {
      const { error } = await sb.rpc('admin_set_membership', { target_id: userId, p_plan: plan, p_status: status });
      if (error) throw error;
    },
    async adminSetRole(userId, role) {
      const { error } = await sb.rpc('admin_set_role', { target_id: userId, p_role: role });
      if (error) throw error;
    },
    async adminResetProgress(userId) {
      const { error } = await sb.rpc('admin_reset_progress', { target_id: userId });
      if (error) throw error;
    },
    async adminUserHistory(userId, limit = 50) {
      const { data, error } = await sb.rpc('admin_user_history', { target_id: userId, lim: limit });
      if (error) throw error;
      return (data || []).map(r => ({ text: r.text, ts: new Date(r.created_at).getTime() }));
    },
    async membershipPlans() {
      const { data, error } = await sb.from('membership_plans').select('slug,name,price_mxn,active').order('sort_order');
      if (error) return [];
      return data || [];
    },
    async adminPurgeUserCommunity(userId) {
      const orphanPhotos = db.community.testimonials.filter(t => t.userId === userId)
        .flatMap(t => [t.photoUrl, t.photoBeforeUrl, t.photoAfterUrl]);
      db.community.messages = db.community.messages.filter(m => m.userId !== userId);
      db.community.testimonials = db.community.testimonials.filter(t => t.userId !== userId);
      const [r1, r2, r3] = await Promise.all([
        sb.from('community_messages').delete().eq('user_id', userId),
        sb.from('testimonials').delete().eq('user_id', userId),
        sb.from('community_favorites').delete().eq('user_id', userId)
      ]);
      const err = r1.error || r2.error || r3.error;
      if (err) throw err;
      await Promise.all(orphanPhotos.filter(Boolean).map(deleteStorageObject));
    },
    /* Elimina la cuenta por completo (Auth + todas sus tablas relacionadas)
       vía Edge Function — requiere service role, imposible desde el cliente. */
    async adminDeleteUser(userId) {
      const { data, error } = await sb.functions.invoke('delete-user', { body: { targetUserId: userId } });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      return data;
    },
    /* Migra el video de una escena del bucket público "content" al bucket
       privado "videos" (protección real) vía Edge Function — requiere
       service role, imposible desde el cliente. */
    async adminMigrateSceneVideo(sceneId) {
      const { data, error } = await sb.functions.invoke('migrate-scene-video', { body: { sceneId } });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      return data;
    },
    /* Crea el registro de video en Bunny Stream y devuelve los parámetros de
       firma TUS para subir el archivo directo desde el navegador — la API
       Key de Bunny nunca sale del servidor. Solo admins. */
    async createBunnyVideo(title) {
      const { data, error } = await sb.functions.invoke('bunny-create-video', { body: { title } });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      return data; // { videoId, libraryId, expire, signature }
    },
    /* Autoservicio: el propio usuario borra su cuenta por completo. Misma
       Edge Function que usa el admin, con la sesión del propio usuario. */
    async selfDeleteUser() {
      const { data, error } = await sb.functions.invoke('delete-user', { body: { targetUserId: me } });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      return data;
    },

    /* ── Perfiles públicos (nombre + foto) y favoritos de comunidad ── */
    profileOf(userId) {
      if (userId === me) return { name: db.profile.name, avatar: db.profile.avatar };
      return db.community.profiles[userId] || { name: 'Miembro', avatar: '' };
    },
    isUserFavorite(userId) { return db.community.favorites.includes(userId); },
    async toggleUserFavorite(userId) {
      if (userId === me) return;
      const wasFav = db.community.favorites.includes(userId);
      // Optimista, pero se revierte si Supabase rechaza el cambio (p. ej. el usuario ya no existe).
      if (wasFav) db.community.favorites = db.community.favorites.filter(x => x !== userId);
      else db.community.favorites.push(userId);
      const { error } = wasFav
        ? await sb.from('community_favorites').delete().eq('user_id', me).eq('favorite_user_id', userId)
        : await sb.from('community_favorites').upsert({ user_id: me, favorite_user_id: userId });
      if (error) {
        if (wasFav) db.community.favorites.push(userId);
        else db.community.favorites = db.community.favorites.filter(x => x !== userId);
        throw error;
      }
    },

    /* ── Mentorías ──
       El corte "próxima/pasada" NUNCA se decide comparando contra `date`
       (=starts_at): eso marcaba una mentoría como pasada en el instante en
       que EMPEZABA. Se usa `availableUntil` (calculado en Postgres por el
       trigger mentorships_compute_times — fin real + 1h de gracia exacta),
       así el mismo criterio aplica igual en el panel admin y en el alumno. */
    mentorshipState(m) {
      const now = Date.now();
      const starts = new Date(m.date).getTime();
      const ends = m.endsAt ? new Date(m.endsAt).getTime() : starts + (m.durationMinutes || 60) * 60000;
      const until = m.availableUntil ? new Date(m.availableUntil).getTime() : ends + 3600000;
      if (now < starts) return 'upcoming';
      if (now < ends) return 'live';
      if (now < until) return 'grace';
      return 'past';
    },
    nextMentorship() {
      const upcoming = this.upcomingMentorships();
      return upcoming[0] || null;
    },
    /* "Vigentes": aún no llegó su hora, están en curso, o están en su hora de
       gracia (finalizó hace menos de 1h) — siguen visibles como próximas. */
    upcomingMentorships() {
      return db.mentorships.filter(m => this.mentorshipState(m) !== 'past').sort((a, b) => new Date(a.date) - new Date(b.date));
    },
    pastMentorships() {
      return db.mentorships.filter(m => this.mentorshipState(m) === 'past').sort((a, b) => new Date(b.date) - new Date(a.date));
    },

    /* ════════════════════════════════════════════════════════════
       CRUD de contenido (panel admin) — genérico por colección
       ════════════════════════════════════════════════════════════ */
    async adminUpsert(kind, item) {
      const map = {
        chapters:      { table: 'chapters',      to: x => ({ id: x.id, num: x.num, title: x.title, description: x.desc || '', cover_url: x.cover || '', color: x.color || '', status: x.status || 'published', sort_order: x.num || 0, unlock_day: x.unlockDay ?? 0 }) },
        masterclasses: { table: 'masterclasses', to: x => ({ id: x.id, title: x.title, category: x.category || '', video_url: x.videoUrl || '', thumb_url: x.thumb || '', duration: x.duration || '', description: x.desc || '', published_at: x.date || new Date().toISOString() }) },
        resources:     { table: 'resources',     to: x => ({ id: x.id, type: x.type || 'Link', title: x.title, description: x.desc || '', url: x.url || '' }) },
        mentorships:   { table: 'mentorships',   to: x => ({ id: x.id, title: x.title, starts_at: fmt.mxInputToISO(x.date), duration_minutes: Number(x.durationMinutes) || 60, zoom_url: x.zoom || '', recording_url: x.recordingUrl || '', notes: x.notes || '' }) },
        library:       { table: 'library_classes', to: x => ({ id: x.id, title: x.title, slug: x.slug, description: x.description || '', category: x.category || '', thumb_url: x.thumb || '', youtube_url: x.youtubeUrl || '', bunny_video_id: x.bunnyVideoId || '', takeaways: x.takeaways || [], duration: x.duration || '', sort_order: x.sort ?? 0, stage: x.stage ?? null, essential: !!x.essential, featured: !!x.featured, published: !!x.published, is_main: !!x.isMain, access: x.access === 'public' ? 'public' : 'lead', showcase_category: x.showcaseCategory || null, showcase_order: x.showcaseOrder ?? null }) }
      }[kind];
      if (!map) throw new Error('kind desconocido: ' + kind);
      const payload = map.to(item);
      if (!payload.id) delete payload.id;
      const { data, error } = await sb.from(map.table).upsert(payload).select().maybeSingle();
      if (error) throw error;
      return data;
    },
    async adminDelete(table, id, fileUrls = []) {
      await Promise.all(fileUrls.filter(Boolean).map(deleteStorageObject));
      const { error } = await sb.from(table).delete().eq('id', id);
      if (error) throw error;
    },
    /* Persiste un nuevo orden (drag & drop) para capítulos o escenas.
       Reescribe sort_order 0..n-1 según el arreglo de ids recibido. */
    async adminReorder(table, orderedIds) {
      await Promise.all(orderedIds.map((id, i) => sb.from(table).update({ sort_order: i }).eq('id', id)));
    },
    async adminReorderChapters(orderedIds) {
      await Promise.all(orderedIds.map((id, i) => sb.from('chapters').update({ sort_order: i, num: i + 1 }).eq('id', id)));
    },
    /* Elimina un módulo y renumera los que quedan (1, 2, 3…) para que nunca
       haya huecos en la numeración. El orden entre los restantes se
       conserva — solo se recalcula `num`/`sort_order` 0..n-1. */
    async adminDeleteChapter(id, fileUrls = []) {
      const remaining = db.chapters.filter(c => c.id !== id).map(c => c.id);
      await this.adminDelete('chapters', id, fileUrls);
      if (remaining.length) await this.adminReorderChapters(remaining);
    },
    /* Mueve/reordena una lección desde el Kanban (arrastre entre columnas o
       dentro de la misma). Reescribe sort_order 0..n-1 de la(s) columna(s)
       afectadas y, solo si cambió de módulo, actualiza chapter_id. NUNCA
       toca unlock_day — el día de desbloqueo es independiente del orden y
       solo cambia si el admin lo edita explícitamente desde el modal. */
    async adminMoveScene({ sceneId, moved, targetChapterId, targetIds, sourceIds }) {
      const ops = [];
      if (moved) ops.push(sb.from('scenes').update({ chapter_id: targetChapterId }).eq('id', sceneId));
      ops.push(...targetIds.map((id, i) => sb.from('scenes').update({ sort_order: i }).eq('id', id)));
      if (moved && sourceIds) ops.push(...sourceIds.map((id, i) => sb.from('scenes').update({ sort_order: i }).eq('id', id)));
      await Promise.all(ops);
    },
    /* Reasigna TODAS las lecciones de un módulo a otro (usado al eliminar un
       módulo que tiene lecciones, cuando el admin elige "mover" en vez de
       "eliminar también"). Se agregan al final del módulo destino, en su
       orden actual — el día de desbloqueo de cada una no se toca. */
    async adminMoveAllScenes(fromChapterId, targetChapterId) {
      const src = db.chapters.find(c => c.id === fromChapterId);
      const dst = db.chapters.find(c => c.id === targetChapterId);
      if (!src || !dst) return;
      const base = dst.scenes.length;
      await Promise.all(src.scenes.map((s, i) =>
        sb.from('scenes').update({ chapter_id: targetChapterId, sort_order: base + i }).eq('id', s.id)
      ));
    },
    async adminAddScene(chapterId, scene) {
      const payload = {
        id: scene.id || undefined, chapter_id: chapterId, title: scene.title,
        subtitle: scene.subtitle || '', description: scene.description || '',
        video_url: scene.videoUrl || '', thumb_url: scene.thumb || '',
        duration: scene.duration || '', files: scene.files || [],
        status: scene.status || 'published', sort_order: scene.sort || 0,
        unlock_day: scene.unlockDay ?? 0
      };
      if (!payload.id) delete payload.id;
      const { data, error } = await sb.from('scenes').upsert(payload).select().maybeSingle();
      if (error) throw error;
      return data;
    },
    async adminDeleteScene(scene) {
      const urls = [scene.thumb, ...(scene.files || []).map(f => f.url)].filter(Boolean);
      await Promise.all([...urls.map(deleteStorageObject), deleteBunnyOrStorageVideo(scene.videoUrl)]);
      const { error } = await sb.from('scenes').delete().eq('id', scene.id);
      if (error) throw error;
    },
    /* Limpieza puntual de un archivo (video/miniatura reemplazado tras un
       guardado exitoso) — detecta si es un video de Bunny o un objeto de
       Storage y borra en el lugar correcto. Ignora URLs externas. */
    async adminDeleteFile(url) { await deleteBunnyOrStorageVideo(url); },
    /* Subidas del admin (portadas, miniaturas, archivos) al bucket público
       "content"; los videos de lección van al bucket privado "videos"
       (protección real, sin URL pública fija). */
    async adminUploadContent(file, folder, onProgress, bucket = 'content') {
      const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
      const path = `${folder}/${uid()}.${ext}`;
      return uploadToStorage(bucket, path, file, onProgress);
    },
    async adminPostAnnouncement(title, text, eventAt) {
      const chan = db.community.channels.find(c => c.key === 'anuncios');
      if (!chan) throw new Error('Sin canal de anuncios');
      const { error } = await sb.from('community_messages').insert({
        channel_id: chan.id, user_id: me, author_name: 'CreaTuPelicula',
        title: title || '', body: text, event_at: eventAt || null, pinned: true
      });
      if (error) throw error;
    },
    /* ── Biblioteca pública (sección independiente) — solo la usa el admin.
       No se carga en loadAll() para no lastrar a los alumnos (que nunca la
       usan). El admin ve TODAS las clases (publicadas y ocultas) por RLS. */
    async libraryAll() {
      const { data, error } = await sb.from('library_classes').select('*').order('sort_order', { ascending: true });
      if (error) throw error;
      return data || [];
    },
    /* Leads de la biblioteca gratuita (captación de correos). Sistema APARTE
       de las membresías STAR: la tabla es deny-all para clientes; el admin los
       lee vía RPC SECURITY DEFINER gateada por is_admin(). */
    async libraryLeads() {
      const { data, error } = await sb.rpc('admin_library_leads');
      if (error) throw error;
      return data || [];
    },
    /* Convierte un título en un slug URL-amigable (sin acentos ni símbolos). */
    slugify(text) {
      return String(text || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase().trim()
        .replace(/[^a-z0-9\s-]/g, '')
        .replace(/[\s_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80) || ('clase-' + uid().slice(0, 8));
    },
    /* recarga puntual de una colección tras cambios de admin */
    async reload() { await loadAll(); }
  };

  /* ════════════════════════════════════════════════════════════
     UI compartida (idéntica a la versión previa)
     ════════════════════════════════════════════════════════════ */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const I = {
    home: '<svg viewBox="0 0 24 24" fill="none"><path d="M3 11l9-8 9 8M5.5 9.5V20h13V9.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    modules: '<svg viewBox="0 0 24 24" fill="none"><path d="M4 5.5A2.5 2.5 0 016.5 3H20v15H6.5A2.5 2.5 0 004 20.5v-15z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M4 20.5A2.5 2.5 0 016.5 18H20" stroke="currentColor" stroke-width="1.8"/></svg>',
    master: '<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="5" width="18" height="13" rx="3" stroke="currentColor" stroke-width="1.8"/><path d="M10 9l4.5 2.5L10 14V9z" fill="currentColor"/><path d="M8 21h8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    community: '<svg viewBox="0 0 24 24" fill="none"><circle cx="9" cy="8.5" r="3.2" stroke="currentColor" stroke-width="1.8"/><circle cx="16.8" cy="10.5" r="2.4" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 19.5c0-2.8 2.4-4.5 5.5-4.5s5.5 1.7 5.5 4.5M15.5 18.8c0-1.9 1.3-3 3-3 1.4 0 2.5.8 2.5 2.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    resources: '<svg viewBox="0 0 24 24" fill="none"><path d="M4 19V5a2 2 0 012-2h13v18H6a2 2 0 01-2-2zM8 3v18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
    news: '<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="4" width="15" height="16" rx="2.5" stroke="currentColor" stroke-width="1.8"/><path d="M18 8h1.5a1.5 1.5 0 011.5 1.5V18a2 2 0 01-2 2H5M7 8.5h7M7 12h7M7 15.5h4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    calendar: '<svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="5" width="17" height="16" rx="3" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="8" r="3.8" stroke="currentColor" stroke-width="1.8"/><path d="M4.5 20c.8-3.2 3.8-5 7.5-5s6.7 1.8 7.5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    settings: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.8"/><path d="M19.3 12a7.3 7.3 0 00-.1-1.2l2-1.5-2-3.4-2.3.9a7.3 7.3 0 00-2-1.2L14.5 3h-4l-.4 2.6a7.3 7.3 0 00-2 1.2l-2.3-.9-2 3.4 2 1.5a7.3 7.3 0 000 2.4l-2 1.5 2 3.4 2.3-.9a7.3 7.3 0 002 1.2l.4 2.6h4l.4-2.6a7.3 7.3 0 002-1.2l2.3.9 2-3.4-2-1.5c.07-.4.1-.8.1-1.2z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
    logout: '<svg viewBox="0 0 24 24" fill="none"><path d="M14 4H7a2 2 0 00-2 2v12a2 2 0 002 2h7M17 8l4 4-4 4M9 12h12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="none"><path d="M8 5.5v13l11-6.5-11-6.5z" fill="currentColor"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none"><path d="M5 13l4 4L19 7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="2"/><path d="M21 21l-4-4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none"><path d="M4 20h4l11-11-4-4L4 16v4zM13 7l4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none"><path d="M5 7h14M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2m2 0l-.8 12a2 2 0 01-2 1.9H9.8a2 2 0 01-2-1.9L7 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    star: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8L12 3.5z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
    starFill: '<svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8L12 3.5z" fill="currentColor"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" fill="none"><path d="M5 12h14m-6-6l6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none"><path d="M19 12H5m6 6l-6-6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    menu: '<svg viewBox="0 0 24 24" fill="none"><path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    fire: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 21c3.9 0 6.5-2.4 6.5-6 0-2.5-1.4-4.3-2.7-5.8-.4 1-1.1 1.8-2 2.2.3-2.9-1-6-3.8-7.9.2 2.2-.5 3.7-1.8 5.2C7 10.2 5.5 12 5.5 15c0 3.6 2.6 6 6.5 6z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.8"/><path d="M12 7.5V12l3 2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none"><path d="M9 4h6l1 7 2.5 2.5v1.5h-13v-1.5L8 11l1-7zM12 15v6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    reply: '<svg viewBox="0 0 24 24" fill="none"><path d="M9 10L4 15l5 5M4 15h11a5 5 0 005-5V7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="none"><path d="M10 14a4.5 4.5 0 006.4.4l3-3a4.5 4.5 0 00-6.4-6.4l-1.5 1.5M14 10a4.5 4.5 0 00-6.4-.4l-3 3a4.5 4.5 0 006.4 6.4l1.5-1.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M4 19h16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    video: '<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="6" width="13" height="12" rx="3" stroke="currentColor" stroke-width="1.8"/><path d="M16 10l5-3v10l-5-3" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 3l7.5 3v5.5c0 4.6-3.2 7.8-7.5 9.5-4.3-1.7-7.5-4.9-7.5-9.5V6L12 3z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none"><rect x="4.5" y="10.5" width="15" height="10" rx="2" stroke="currentColor" stroke-width="1.8"/><path d="M8 10.5V7a4 4 0 018 0v3.5" stroke="currentColor" stroke-width="1.8"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none"><path d="M4 20V4m0 16h16M8 16v-5m4 5V8m4 8v-3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none"><path d="M21 3L10 14M21 3l-7 18-4-8-8-4 19-6z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    heart: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 20s-7.5-4.7-9.3-9.3C1.4 7.4 3.6 4.5 6.8 4.5c2 0 3.7 1.1 4.7 2.8h1c1-1.7 2.7-2.8 4.7-2.8 3.2 0 5.4 2.9 4.1 6.2C19.5 15.3 12 20 12 20z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
    file: '<svg viewBox="0 0 24 24" fill="none"><path d="M6 3h8l4 4v14H6V3z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M14 3v4h4" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
    empty: '<svg viewBox="0 0 24 24" fill="none"><rect x="4" y="4" width="16" height="16" rx="4" stroke="currentColor" stroke-width="1.6" stroke-dasharray="3 3"/><path d="M12 9v3.5M12 15.5h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    question: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M9.5 9a2.5 2.5 0 014.9.8c0 1.7-2.4 2-2.4 3.7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M12 17h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M12 11v5.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M12 7.5h.01" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    crop: '<svg viewBox="0 0 24 24" fill="none"><path d="M6 2v14a2 2 0 002 2h14M18 22V8a2 2 0 00-2-2H2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    camera: '<svg viewBox="0 0 24 24" fill="none"><path d="M4 8h3l1.5-2.5h7L17 8h3a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="13.5" r="3.5" stroke="currentColor" stroke-width="1.8"/></svg>',
    mute: '<svg viewBox="0 0 24 24" fill="none"><path d="M4 9v6h4l5 4V5L8 9H4z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M17 8l4 8M21 8l-4 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    ban: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M5.5 5.5l13 13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    eye: '<svg viewBox="0 0 24 24" fill="none"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.8"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" fill="none"><path d="M3 3l18 18M10.6 5.7A10.6 10.6 0 0112 5.5c6 0 9.5 6.5 9.5 6.5a15.6 15.6 0 01-3.2 4M6.5 6.8C4 8.4 2.5 12 2.5 12s3.5 6.5 9.5 6.5c1.3 0 2.5-.3 3.5-.8M9.5 9.8a3 3 0 004.2 4.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    dots: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
    chevronUp: '<svg viewBox="0 0 24 24" fill="none"><path d="M6 15l6-6 6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    chevronDown: '<svg viewBox="0 0 24 24" fill="none"><path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  function modal(title, bodyHTML, opts = {}) {
    closeModal();
    const ov = document.createElement('div');
    ov.className = 'modal-overlay';
    ov.innerHTML = `<div class="modal ${opts.large ? 'modal--lg' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close aria-label="Cerrar">${I.close}</button></div>
      <div class="modal-body">${bodyHTML}</div></div>`;
    document.body.appendChild(ov);
    requestAnimationFrame(() => ov.classList.add('open'));
    ov.addEventListener('click', e => { if (e.target === ov || e.target.closest('[data-close]')) closeModal(); });
    document.addEventListener('keydown', escClose);
    return ov;
  }
  function escClose(e) { if (e.key === 'Escape') closeModal(); }
  function closeModal() {
    const ov = $('.modal-overlay'); if (!ov) return;
    ov.classList.remove('open'); document.removeEventListener('keydown', escClose);
    setTimeout(() => ov.remove(), 300);
  }
  function confirmModal(title, text, onYes) {
    const ov = modal(title, `<p style="color:var(--t2);margin-bottom:22px">${esc(text)}</p>
      <div style="display:flex;gap:10px;justify-content:flex-end">
        <button class="btn btn-ghost" data-close>Cancelar</button>
        <button class="btn btn-danger" data-yes>Sí, continuar</button></div>`);
    $('[data-yes]', ov).addEventListener('click', () => { closeModal(); onYes(); });
  }
  function toast(msg, isError) {
    let wrap = $('.toast-wrap');
    if (!wrap) { wrap = document.createElement('div'); wrap.className = 'toast-wrap'; document.body.appendChild(wrap); }
    const t = document.createElement('div');
    t.className = 'toast' + (isError ? ' err' : '');
    t.innerHTML = `<span class="t-dot"></span>${esc(msg)}`;
    wrap.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, 3200);
  }
  function emptyState(title, text, ctaHTML) {
    return `<div class="empty"><div class="e-ico">${I.empty}</div><h4>${esc(title)}</h4><p>${esc(text)}</p>${ctaHTML || ''}</div>`;
  }
  const fmt = {
    date: iso => iso ? new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' }) : '—',
    dateTime: iso => iso ? new Date(iso).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—',
    time: ts => {
      const diff = (Date.now() - ts) / 1000;
      if (diff < 60) return 'ahora';
      if (diff < 3600) return `hace ${Math.floor(diff / 60)}m`;
      if (diff < 86400) return `hace ${Math.floor(diff / 3600)}h`;
      return new Date(ts).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
    },
    initials: name => (name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase(),
    /* México usa UTC-6 fijo todo el año (sin horario de verano desde 2022). */
    mxInputToISO: local => local ? new Date(local + ':00-06:00').toISOString() : null,
    isoToMxInput: iso => {
      if (!iso) return '';
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false
      }).formatToParts(new Date(iso)).reduce((a, p) => (a[p.type] = p.value, a), {});
      return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
    }
  };
  function videoEmbed(url, poster) {
    if (!url) return null;
    const yt = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/);
    if (yt) return `<iframe src="https://www.youtube-nocookie.com/embed/${yt[1]}" title="Video" allow="accelerometer;autoplay;clipboard-write;encrypted-media;gyroscope;picture-in-picture" allowfullscreen loading="lazy"></iframe>`;
    const vm = url.match(/vimeo\.com\/(\d+)/);
    if (vm) return `<iframe src="https://player.vimeo.com/video/${vm[1]}" title="Video" allow="autoplay;fullscreen;picture-in-picture" allowfullscreen loading="lazy"></iframe>`;
    /* Videos alojados en Bunny Stream: nunca se renderiza con el token en el
       HTML — el iframe queda sin src y hydratePrivateVideos() lo resuelve
       pidiendo una URL firmada de 10 minutos a bunny-playback-token, solo
       si el usuario tiene membresía activa (o es admin). */
    const bunny = url.match(/^bunny:([\w-]{10,60})$/);
    /* El estado de carga es visible (nunca una caja negra muda): mientras
       hydratePrivateVideos() pide el token, se ve "Cargando video…"; si la
       petición falla (membresía vencida a mitad de sesión, error de red,
       5xx), se reemplaza por un mensaje claro con reintento — nunca se
       queda así para siempre sin explicación (eso es justo lo que hace
       imposible distinguir "todavía está cargando" de "algo falló"). */
    if (bunny) return `<div class="vf-status" data-priv-status><span class="spinner spinner-sm"></span><span>Cargando video…</span></div><iframe data-priv-bunny="${esc(bunny[1])}" title="Video" allow="accelerometer;autoplay;clipboard-write;encrypted-media;gyroscope;picture-in-picture" allowfullscreen loading="lazy" style="border:0;opacity:0"></iframe>`;
    /* Videos del bucket privado "videos": nunca se sirven con la URL fija
       guardada — se renderiza sin src y hydratePrivateVideos() la cambia
       por una signed URL de corta duración justo antes de reproducir. */
    if (/\/storage\/v1\/object\/public\/videos\//.test(url)) {
      return `<div class="vf-status" data-priv-status><span class="spinner spinner-sm"></span><span>Cargando video…</span></div><video data-priv-src="${esc(url)}" controls playsinline preload="none" controlsList="nodownload noremoteplayback" disablePictureInPicture oncontextmenu="return false" style="opacity:0"${poster ? ` poster="${esc(poster)}"` : ''}></video>`;
    }
    if (/\.(mp4|webm|mov)(\?|$)/i.test(url)) return `<video src="${esc(url)}" controls playsinline preload="none" controlsList="nodownload noremoteplayback" disablePictureInPicture oncontextmenu="return false"${poster ? ` poster="${esc(poster)}"` : ''}></video>`;
    return null;
  }
  /* Marca el estado visible junto al reproductor: nunca deja el recuadro en
     blanco sin explicación. Éxito → revela el elemento y quita el aviso.
     Error → mensaje claro + botón para reintentar la misma operación (sin
     recargar la página ni perder el lugar del alumno). Esto es lo que
     distingue "todavía está cargando" (spinner visible) de "ya se resolvió,
     pero falló" (mensaje + reintento) — antes ambos casos eran indistinguibles
     de un error silencioso: el recuadro se quedaba negro para siempre. */
  function markPrivateMediaError(el, statusEl, message, retry) {
    if (!statusEl) return;
    statusEl.className = 'vf-status err';
    statusEl.innerHTML = `<span>${esc(message)}</span><button class="btn btn-ghost btn-sm" type="button">Reintentar</button>`;
    statusEl.querySelector('button').addEventListener('click', async () => {
      statusEl.className = 'vf-status';
      statusEl.innerHTML = `<span class="spinner spinner-sm"></span><span>Cargando video…</span>`;
      await retry();
    });
  }
  /* Reemplaza los <video data-priv-src> renderizados por videoEmbed() con una
     signed URL de corta duración, obtenida en el momento y solo si el usuario
     tiene permiso (RLS de storage.objects para el bucket "videos"). */
  async function hydratePrivateVideos(root) {
    const els = (root || document).querySelectorAll('[data-priv-src]');
    for (const el of els) {
      const raw = el.getAttribute('data-priv-src');
      const statusEl = el.previousElementSibling?.hasAttribute?.('data-priv-status') ? el.previousElementSibling : null;
      const load = async () => {
        const marker = '/storage/v1/object/public/';
        const idx = raw.indexOf(marker);
        if (idx === -1) return markPrivateMediaError(el, statusEl, 'Este video no está disponible.', load);
        const rest = raw.slice(idx + marker.length).split('?')[0];
        const slash = rest.indexOf('/');
        if (slash === -1) return markPrivateMediaError(el, statusEl, 'Este video no está disponible.', load);
        const bucket = rest.slice(0, slash);
        const path = decodeURIComponent(rest.slice(slash + 1));
        try {
          const { data, error } = await sb.storage.from(bucket).createSignedUrl(path, 600);
          if (!error && data?.signedUrl) { el.src = data.signedUrl; el.style.opacity = '1'; statusEl?.remove(); }
          else markPrivateMediaError(el, statusEl, 'No se pudo cargar el video.', load);
        } catch (e) { console.error('No se pudo firmar el video:', e); markPrivateMediaError(el, statusEl, 'No se pudo cargar el video. Revisa tu conexión.', load); }
      };
      await load();
    }
    const bunnyEls = (root || document).querySelectorAll('[data-priv-bunny]');
    for (const el of bunnyEls) {
      const videoId = el.getAttribute('data-priv-bunny');
      const statusEl = el.previousElementSibling?.hasAttribute?.('data-priv-status') ? el.previousElementSibling : null;
      const load = async () => {
        try {
          const { data, error } = await sb.functions.invoke('bunny-playback-token', { body: { videoId } });
          if (!error && data?.url) { el.src = data.url; el.style.opacity = '1'; statusEl?.remove(); }
          else {
            let msg = data?.error || 'No se pudo cargar el video.';
            if (error?.context?.json) { try { msg = (await error.context.json()).error || msg; } catch (_) {} }
            markPrivateMediaError(el, statusEl, msg, load);
          }
        } catch (e) { console.error('No se pudo obtener el token de Bunny:', e); markPrivateMediaError(el, statusEl, 'No se pudo cargar el video. Revisa tu conexión.', load); }
      };
      await load();
    }
  }
  function ytThumb(url) {
    const yt = (url || '').match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/);
    return yt ? `https://img.youtube.com/vi/${yt[1]}/hqdefault.jpg` : null;
  }

  /* ══════════════════════════════════════════════════════════════
     COMUNIDAD — compartido entre app.html (alumno) y admin.html
     (misma experiencia visual; el admin solo agrega herramientas).
     ══════════════════════════════════════════════════════════════ */
  const REACTIONS = ['❤️', '👍', '😂', '🔥', '👏', '😮', '🙏'];
  const COM_NAV = [
    { id: 'general',     label: 'General',     icon: I.community, kind: 'chat' },
    { id: 'anuncios',    label: 'Anuncios',    icon: I.pin,       kind: 'chat' },
    { id: 'testimonios', label: 'Testimonios', icon: I.heart,     kind: 'testimonios' },
    { id: 'faq',         label: 'FAQ',         icon: I.info,      kind: 'faq' }
  ];

  /* ── Mensajería directa: hilo en un modal, sin pantalla nueva ── */
  let dmChannel = null;
  async function openDMThread(userId) {
    const prof = Store.profileOf(userId);
    const ov = modal('Mensaje a ' + prof.name, `
      <div class="chat-msgs" id="dmMsgs" style="height:min(50vh,420px);margin:0 -20px;padding:0 20px"></div>
      <div class="chat-input" style="margin:14px -20px -20px;padding:14px 20px">
        <input class="input" id="dmInput" placeholder="Escribe un mensaje…" maxlength="1000">
        <button class="btn btn-primary" id="dmSend" aria-label="Enviar">${I.send}</button>
      </div>`, { large: true });
    const box = $('#dmMsgs', ov);
    async function renderThread() {
      const msgs = await Store.getConversation(userId);
      box.innerHTML = msgs.length ? msgs.map(m => `
        <div class="msg" style="${m.senderId === Store.currentUserId() ? 'flex-direction:row-reverse' : ''}">
          <div style="flex:1;min-width:0"><div class="m-text" style="${m.senderId === Store.currentUserId() ? 'text-align:right' : ''}">${esc(m.body)}</div>
          <div class="time" style="${m.senderId === Store.currentUserId() ? 'text-align:right' : ''}">${fmt.time(m.ts)}</div></div>
        </div>`).join('') : `<div style="margin:auto;text-align:center;color:var(--t3);font-size:.86rem;padding:30px">Aún no hay mensajes. Escribe el primero.</div>`;
      box.scrollTop = box.scrollHeight;
      await Store.markConversationRead(userId);
    }
    const send = async () => {
      const inp = $('#dmInput', ov);
      const txt = inp.value.trim();
      if (!txt) return;
      inp.value = '';
      try { await Store.sendDirectMessage(userId, txt); await renderThread(); }
      catch (e) { toast('No se pudo enviar el mensaje', true); }
    };
    $('#dmSend', ov).addEventListener('click', send);
    $('#dmInput', ov).addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
    await renderThread();
    if (dmChannel) { sb.removeChannel(dmChannel); dmChannel = null; }
    dmChannel = sb.channel('dm-' + userId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'direct_messages' }, () => { if (document.body.contains(ov)) renderThread(); })
      .subscribe();
  }

  /* ── Tarjeta flotante al hacer clic en un miembro (glass, sin alert/prompt).
     Un solo componente para alumno y admin: los ítems de moderación solo se
     agregan si Store.effectiveAdmin() — nunca se muestran a un alumno. ── */
  /* Cierra la barra de acciones de un mensaje (abierta con toque en táctil)
     al tocar fuera de cualquier mensaje. Un solo listener global. */
  document.addEventListener('click', e => {
    if (!e.target.closest('.msg')) $$('.msg.tools-open').forEach(o => o.classList.remove('tools-open'));
  }, true);

  let userCardEl = null;
  function closeUserCard() {
    if (!userCardEl) return;
    userCardEl.remove(); userCardEl = null;
    document.removeEventListener('click', onOutsideUserCard, true);
  }
  function onOutsideUserCard(e) { if (userCardEl && !userCardEl.contains(e.target)) closeUserCard(); }
  function openUserCard(e, userId, opts) {
    opts = opts || {};
    const { onReply, messageId, testimonialId, onChange } = opts;
    e.stopPropagation();
    closeUserCard();
    const isMe = userId === me;
    const prof = Store.profileOf(userId);
    const fav = Store.isUserFavorite(userId);
    const admin = !isMe && Store.effectiveAdmin();
    const card = document.createElement('div');
    card.className = 'user-card';
    card.innerHTML = `
      <div class="uc-head">
        <span class="avatar avatar--red" style="width:44px;height:44px;font-size:.9rem">${prof.avatar ? `<img src="${esc(prof.avatar)}" alt="" loading="lazy" decoding="async">` : fmt.initials(prof.name)}</span>
        <b>${esc(prof.name)}</b>
      </div>
      <button class="uc-item" data-uc="profile">${I.user} Ver perfil</button>
      ${!isMe ? `<button class="uc-item" data-uc="dm">${I.send} Enviar mensaje personal</button>` : ''}
      ${onReply ? `<button class="uc-item" data-uc="reply">${I.reply} Responder</button>` : ''}
      ${admin ? `
        <div class="uc-sep"></div>
        <button class="uc-item" data-uc="editProfile">${I.edit} Editar perfil</button>
        ${messageId ? `<button class="uc-item" data-uc="delMsg">${I.trash} Eliminar mensaje</button>` : ''}
        ${testimonialId ? `<button class="uc-item" data-uc="delPost">${I.trash} Eliminar publicación</button>` : ''}
        <button class="uc-item" data-uc="purge">${I.ban} Eliminar usuario de comunidad</button>
        <button class="uc-item" data-uc="suspend">${I.ban} Suspender usuario</button>
        <button class="uc-item" data-uc="mute">${I.mute} Silenciar usuario</button>
      ` : ''}
      ${!isMe ? `<button class="uc-item" data-uc="fav">${fav ? I.starFill : I.star} ${fav ? 'En favoritos' : 'Agregar a favoritos'}</button>` : ''}
      <button class="uc-item" data-uc="close">${I.close} Cerrar</button>`;
    document.body.appendChild(card);
    const pad = 10;
    requestAnimationFrame(() => {
      const r = card.getBoundingClientRect();
      const x = Math.min(Math.max(pad, e.clientX), innerWidth - r.width - pad);
      const y = Math.min(Math.max(pad, e.clientY), innerHeight - r.height - pad);
      card.style.left = x + 'px'; card.style.top = y + 'px';
      card.classList.add('open');
    });
    $('[data-uc="profile"]', card).addEventListener('click', () => {
      closeUserCard();
      modal(prof.name, `<div style="text-align:center;padding:6px 0 10px">
        <span class="avatar avatar--red" style="width:84px;height:84px;font-size:1.5rem;margin:0 auto 16px">${prof.avatar ? `<img src="${esc(prof.avatar)}" alt="" loading="lazy" decoding="async">` : fmt.initials(prof.name)}</span>
        <h3 style="font-family:var(--font-display);font-size:1.2rem">${esc(prof.name)}</h3>
        <span class="badge badge--red" style="margin-top:10px">Miembro Sala Star</span>
      </div>`);
    });
    const dmBtn = $('[data-uc="dm"]', card);
    if (dmBtn) dmBtn.addEventListener('click', () => { closeUserCard(); openDMThread(userId); });
    const favBtn = $('[data-uc="fav"]', card);
    if (favBtn) favBtn.addEventListener('click', async () => {
      closeUserCard();
      try {
        await Store.toggleUserFavorite(userId);
        toast(Store.isUserFavorite(userId) ? 'Agregado a favoritos ★' : 'Quitado de favoritos');
      } catch (e) { toast('No se pudo actualizar favoritos', true); }
    });
    const replyBtn = $('[data-uc="reply"]', card);
    if (replyBtn) replyBtn.addEventListener('click', () => { closeUserCard(); onReply(); });
    const closeBtn = $('[data-uc="close"]', card);
    if (closeBtn) closeBtn.addEventListener('click', closeUserCard);
    if (admin) {
      $('[data-uc="editProfile"]', card).addEventListener('click', () => {
        closeUserCard();
        const ov = modal('Editar perfil de ' + prof.name, `
          <div class="field"><label>Nombre</label><input class="input" id="ucName" value="${esc(prof.name)}"></div>
          <button class="btn btn-primary btn-block" id="ucNameSave">Guardar</button>`);
        $('#ucNameSave', ov).addEventListener('click', async () => {
          const name = $('#ucName', ov).value.trim();
          if (!name) return toast('El nombre no puede estar vacío', true);
          try { await Store.adminUpdateUserName(userId, name); closeModal(); toast('Perfil actualizado'); if (onChange) onChange(); }
          catch (e2) { toast('No se pudo actualizar: ' + (e2.message || ''), true); }
        });
      });
      const delMsgBtn = $('[data-uc="delMsg"]', card);
      if (delMsgBtn) delMsgBtn.addEventListener('click', () => { closeUserCard(); confirmModal('Eliminar mensaje', 'Este mensaje se eliminará para todos.', async () => {
        await Store.deleteMessage(messageId); if (onChange) onChange();
      }); });
      const delPostBtn = $('[data-uc="delPost"]', card);
      if (delPostBtn) delPostBtn.addEventListener('click', () => { closeUserCard(); confirmModal('Eliminar publicación', 'Este testimonio se eliminará para todos.', async () => {
        await Store.deleteTestimonial(testimonialId); if (onChange) onChange();
      }); });
      $('[data-uc="purge"]', card).addEventListener('click', () => { closeUserCard(); confirmModal('Eliminar usuario de comunidad', `Se borrarán los mensajes, testimonios y favoritos de comunidad de ${esc(prof.name)}. Su cuenta y progreso NO se ven afectados.`, async () => {
        await Store.adminPurgeUserCommunity(userId); toast('Contenido de comunidad eliminado'); if (onChange) onChange();
      }); });
      $('[data-uc="suspend"]', card).addEventListener('click', () => { closeUserCard(); confirmModal('Suspender de Comunidad', 'Perderá acceso a Comunidad (lectura y escritura). El resto de la plataforma sigue funcionando normal.', async () => {
        await Store.adminSetUserModeration(userId, { muted: false, communitySuspended: true }); toast('Usuario suspendido de Comunidad'); if (onChange) onChange();
      }); });
      $('[data-uc="mute"]', card).addEventListener('click', () => { closeUserCard(); confirmModal('Silenciar usuario', 'No podrá publicar en Comunidad hasta que lo reactives.', async () => {
        await Store.adminSetUserModeration(userId, { muted: true, communitySuspended: false }); toast('Usuario silenciado'); if (onChange) onChange();
      }); });
    }
    userCardEl = card;
    setTimeout(() => document.addEventListener('click', onOutsideUserCard, true), 0);
  }

  let replyTarget = null;
  let chatChannel = null;
  let faqChannel = null;
  function renderChat(body, channelKey) {
    const admin = Store.effectiveAdmin();
    const channel = db.community.channels.find(c => c.key === channelKey);
    const channelId = channel ? channel.id : null;
    const readonly = channelKey === 'anuncios' && !admin;
    let search = '';
    if (!channelId) { body.innerHTML = emptyState('Canal no disponible', 'Este canal aún no está configurado.'); return; }

    body.innerHTML = `
      <div style="display:flex;gap:12px;margin-bottom:14px;align-items:center;flex-wrap:wrap">
        <div class="search-box" style="flex:1;min-width:200px;max-width:320px">${I.search}<input class="input" id="chatSearch" placeholder="Buscar mensajes…"></div>
      </div>
      <div class="chat-layout">
        <div class="chat-msgs" id="chatMsgs"></div>
        <div id="replyBar"></div>
        ${channelKey === 'anuncios' && admin ? `<div class="chat-input" style="justify-content:center"><button class="btn btn-primary btn-sm" id="newAnnouncement">${I.plus} Nuevo anuncio</button></div>` :
        readonly
          ? `<div class="chat-input" style="justify-content:center;color:var(--t3);font-size:.82rem">Solo el equipo de CreaTuPelicula publica anuncios aquí.</div>`
          : `<div class="chat-input">
              <input class="input" id="chatInput" placeholder="Escribe un mensaje al reparto…" maxlength="600">
              <button class="btn btn-primary" id="chatSend" aria-label="Enviar">${I.send}</button>
            </div>`}
      </div>`;

    function msgs() {
      let list = db.community.messages.filter(m => m.channelId === channelId && (!m.hidden || admin));
      if (search) list = list.filter(m => (m.text + ' ' + m.author).toLowerCase().includes(search));
      const pinned = list.filter(m => m.pinned);
      const rest = list.filter(m => !m.pinned);
      return [...pinned, ...rest.sort((a, b) => a.ts - b.ts)];
    }

    function renderMsgs() {
      const list = msgs();
      const el = $('#chatMsgs');
      el.innerHTML = list.length
        ? list.map(m => {
          const replied = m.replyTo ? db.community.messages.find(x => x.id === m.replyTo) : null;
          const av = Store.profileOf(m.userId).avatar;
          return `
          <div class="msg ${m.pinned ? 'pinned' : ''}" data-mid="${m.id}" style="${m.hidden ? 'opacity:.5' : ''}">
            <span class="avatar" style="font-size:.68rem;cursor:pointer" data-user="${m.userId}">${av ? `<img src="${esc(av)}" alt="" loading="lazy" decoding="async">` : fmt.initials(m.author)}</span>
            <div style="flex:1;min-width:0">
              ${replied ? `<div class="m-reply">↩ ${esc(replied.author)}: ${esc(replied.text.slice(0, 60))}${replied.text.length > 60 ? '…' : ''}</div>` : ''}
              <div class="m-head"><b data-user="${m.userId}" style="cursor:pointer">${esc(m.author)}</b><span class="time">${fmt.time(m.ts)}${m.pinned ? ' · 📌 fijado' : ''}${admin && m.hidden ? ' · <span class="badge">Oculto</span>' : ''}${admin && m.featured ? ' · <span class="badge badge--red">Destacado</span>' : ''}</span></div>
              ${m.title ? `<div style="font-weight:700;font-size:.98rem;margin:2px 0 4px">${esc(m.title)}${m.eventAt ? ` <span class="badge badge--red" style="margin-left:6px;font-weight:600">${fmt.dateTime(m.eventAt)}</span>` : ''}</div>` : ''}
              <div class="m-text">${esc(m.text)}</div>
              <div class="m-reactions">
                ${Object.entries(m.reactions || {}).filter(([, u]) => u.length).map(([e2, users]) =>
                  `<button class="rx ${users.includes(me) ? 'mine' : ''}" data-react="${e2}">${e2} ${users.length}</button>`).join('')}
              </div>
            </div>
            <div class="m-tools">
              ${REACTIONS.map(r => `<button data-react="${r}" title="Reaccionar">${r}</button>`).join('')}
              ${!readonly ? `<button data-reply title="Responder">${I.reply}</button>` : ''}
              ${(m.userId === me || admin) ? `<button data-pin title="${m.pinned ? 'Desfijar' : 'Fijar'}">${I.pin}</button>` : ''}
              ${admin && !m.replyTo ? `<button data-feat title="${m.featured ? 'Quitar destaque' : 'Destacar'}">${m.featured ? I.starFill : I.star}</button>` : ''}
              ${admin ? `<button data-hide title="${m.hidden ? 'Mostrar' : 'Ocultar'}">${m.hidden ? I.eyeOff : I.eye}</button>` : ''}
              ${(m.userId === me || admin) ? `<button data-edit title="Editar">${I.edit}</button>` : ''}
              ${(m.userId === me || admin) ? `<button data-del title="Eliminar">${I.trash}</button>` : ''}
            </div>
          </div>`;
        }).join('')
        : `<div style="margin:auto;text-align:center;color:var(--t3);font-size:.88rem;padding:40px">
             ${readonly ? 'Aún no hay anuncios. Aquí llegarán las novedades importantes.' : 'El chat está listo. Escribe el primer mensaje y rompe el hielo. 🎬'}
           </div>`;
      el.scrollTop = el.scrollHeight;

      const startReply = m => {
        replyTarget = m;
        $('#replyBar').innerHTML = `<div class="reply-bar">${I.reply} Respondiendo a <b>&nbsp;${esc(m.author)}</b><button class="icon-btn" style="width:26px;height:26px;margin-left:auto" id="cancelReply">${I.close}</button></div>`;
        $('#cancelReply').addEventListener('click', () => { replyTarget = null; $('#replyBar').innerHTML = ''; });
        const inp = $('#chatInput'); if (inp) inp.focus();
      };

      $$('.msg', el).forEach(msgEl => {
        const mid = msgEl.dataset.mid;
        const m = db.community.messages.find(x => x.id === mid);
        $$('[data-react]', msgEl).forEach(b => b.addEventListener('click', async () => {
          await Store.toggleReaction(mid, b.dataset.react);
          renderMsgs();
        }));
        $$('[data-user]', msgEl).forEach(el2 => el2.addEventListener('click', e => openUserCard(e, m.userId, { onReply: readonly ? null : () => startReply(m), messageId: mid, onChange: renderMsgs })));
        const rp = $('[data-reply]', msgEl);
        if (rp) rp.addEventListener('click', () => startReply(m));
        const pin = $('[data-pin]', msgEl);
        if (pin) pin.addEventListener('click', async () => { await Store.pinMessage(mid, !m.pinned); renderMsgs(); });
        const feat = $('[data-feat]', msgEl);
        if (feat) feat.addEventListener('click', async () => { await Store.adminToggleMessageFeatured(mid, !m.featured); renderMsgs(); });
        const hide = $('[data-hide]', msgEl);
        if (hide) hide.addEventListener('click', async () => { await Store.adminToggleMessageHidden(mid, !m.hidden); renderMsgs(); });
        const edit = $('[data-edit]', msgEl);
        if (edit) edit.addEventListener('click', () => {
          const ov = modal('Editar mensaje', `
            <div class="field"><textarea class="textarea" id="editMsgText">${esc(m.text)}</textarea></div>
            <button class="btn btn-primary btn-block" id="editMsgSave">Guardar</button>`);
          $('#editMsgSave', ov).addEventListener('click', async () => {
            const text = $('#editMsgText', ov).value.trim();
            if (!text) return toast('Escribe un mensaje', true);
            try { await Store.editMessage(mid, text); closeModal(); renderMsgs(); toast('Mensaje editado'); }
            catch (e2) { toast('No se pudo editar', true); }
          });
        });
        const del = $('[data-del]', msgEl);
        if (del) del.addEventListener('click', () => confirmModal('Eliminar mensaje', 'Este mensaje se eliminará para todos.', async () => {
          await Store.deleteMessage(mid); renderMsgs();
        }));

        /* Doble toque/doble clic sobre el mensaje: reacción rápida ❤️,
           como en Instagram. Toggle: si ya estaba, la quita. */
        const textEl = $('.m-text', msgEl) || msgEl;
        const heartBurst = (x, y) => {
          const heart = document.createElement('span');
          heart.className = 'heart-burst';
          heart.textContent = '❤️';
          heart.style.left = x + 'px'; heart.style.top = y + 'px';
          document.body.appendChild(heart);
          heart.addEventListener('animationend', () => heart.remove());
        };
        const quickReact = async (x, y) => {
          heartBurst(x, y);
          await Store.toggleReaction(mid, '❤️');
          renderMsgs();
        };
        textEl.addEventListener('dblclick', e => quickReact(e.clientX, e.clientY));
        let lastTap = 0;
        textEl.addEventListener('touchend', e => {
          const now = Date.now();
          if (now - lastTap < 300) {
            e.preventDefault();
            const t = e.changedTouches[0];
            quickReact(t ? t.clientX : innerWidth / 2, t ? t.clientY : innerHeight / 2);
          }
          lastTap = now;
        });

        /* En pantallas táctiles no hay :hover real (un scroll con el dedo
           lo dispara igual que un toque), así que la barra de acciones se
           abre/cierra con un toque directo sobre el mensaje. */
        textEl.addEventListener('click', () => {
          const wasOpen = msgEl.classList.contains('tools-open');
          $$('.msg.tools-open').forEach(o => o.classList.remove('tools-open'));
          msgEl.classList.toggle('tools-open', !wasOpen);
        });
      });
    }

    $('#chatSearch').addEventListener('input', e => { search = e.target.value.toLowerCase(); renderMsgs(); });
    if (channelKey === 'anuncios' && admin) {
      $('#newAnnouncement').addEventListener('click', () => {
        const ov = modal('Nuevo anuncio', `
          <div class="field"><label>Título</label><input class="input" id="annTitle" placeholder="Título del anuncio"></div>
          <div class="field"><label>Contenido</label><textarea class="textarea" id="annBody" placeholder="Escribe el anuncio para todos los miembros…"></textarea></div>
          <div class="grid grid-2" style="gap:14px">
            <div class="field"><label>Fecha (opcional)</label><input class="input" id="annDate" type="date"></div>
            <div class="field"><label>Hora (opcional)</label><input class="input" id="annTime" type="time"></div>
          </div>
          <button class="btn btn-primary btn-block" id="annSave">Publicar anuncio</button>`);
        initDatePickers(ov);
        $('#annSave', ov).addEventListener('click', async () => {
          const title = $('#annTitle', ov).value.trim();
          const txt = $('#annBody', ov).value.trim();
          const date = $('#annDate', ov).value;
          const time = $('#annTime', ov).value;
          if (!title || !txt) return toast('Escribe título y contenido', true);
          const eventAt = date ? fmt.mxInputToISO(`${date}T${time || '00:00'}`) : null;
          try {
            await Store.adminPostAnnouncement(title, txt, eventAt);
            closeModal(); await Store.reload(); renderMsgs(); toast('Anuncio publicado');
          } catch (e2) { toast('No se pudo publicar el anuncio', true); }
        });
      });
    } else if (!readonly) {
      const send = async () => {
        const inp = $('#chatInput');
        const txt = inp.value.trim();
        if (!txt) return;
        inp.value = '';
        const rt = replyTarget ? replyTarget.id : null;
        replyTarget = null; $('#replyBar').innerHTML = '';
        const { error } = await Store.sendMessage(channelId, txt, rt);
        if (error) { toast('No se pudo enviar el mensaje', true); return; }
        renderMsgs();
      };
      $('#chatSend').addEventListener('click', send);
      $('#chatInput').addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
    }
    renderMsgs();

    /* Realtime: nuevos mensajes/reacciones de otros miembros en vivo */
    if (chatChannel) { sb.removeChannel(chatChannel); chatChannel = null; }
    chatChannel = sb.channel('room-' + channelId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'community_messages', filter: `channel_id=eq.${channelId}` }, async () => {
        await Store.reload(); if (location.hash.includes('comunidad')) renderMsgs();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_reactions' }, async () => {
        await Store.reload(); if (location.hash.includes('comunidad')) renderMsgs();
      })
      .subscribe();
  }

  function testiPhotoHTML(t) {
    if (t.photoType === 'single') return `<div class="testi-photo"><img src="${esc(t.photoUrl)}" alt="" loading="lazy" decoding="async"></div>`;
    if (t.photoType === 'before' || t.photoType === 'after') {
      const label = t.photoType === 'before' ? 'Antes' : 'Después';
      return `<div class="testi-photo"><span class="testi-badge">${label}</span><img src="${esc(t.photoUrl)}" alt="${label}" loading="lazy" decoding="async"></div>`;
    }
    if (t.photoType === 'before_after') {
      return `<div class="testi-compare">
        <div class="testi-photo"><span class="testi-badge">Antes</span><img src="${esc(t.photoBeforeUrl)}" alt="Antes" loading="lazy" decoding="async"></div>
        <div class="testi-photo"><span class="testi-badge">Después</span><img src="${esc(t.photoAfterUrl)}" alt="Después" loading="lazy" decoding="async"></div>
      </div>`;
    }
    return '';
  }
  function renderTestimonials(body) {
    const admin = Store.effectiveAdmin();
    /* Todo testimonio no aprobado es privado: solo lo ve su autor (marcado
       como pendiente) y el admin (con controles de moderación).
       Se recalcula en cada render (no se cachea) para que un borrado se
       refleje de inmediato sin depender de recargar la página. */
    const getTs = () => db.community.testimonials.filter(t => admin || t.approved !== false || t.userId === me);
    const renderList = () => { const ts = getTs(); return `
      <div class="grid grid-2 stagger">
        ${ts.length ? ts.map(t => `
          <div class="card" data-tid="${t.id}" style="${t.approved === false ? 'opacity:.5' : ''}">
            ${testiPhotoHTML(t)}
            <p class="serif" style="font-style:italic;color:var(--t2);line-height:1.6">“${esc(t.text)}”</p>
            <div style="display:flex;align-items:center;gap:10px;margin-top:16px">
              <span class="avatar avatar--red" style="width:34px;height:34px;font-size:.7rem;cursor:pointer" data-user="${t.userId}">${Store.profileOf(t.userId).avatar ? `<img src="${esc(Store.profileOf(t.userId).avatar)}" alt="" loading="lazy" decoding="async">` : fmt.initials(t.author)}</span>
              <div style="flex:1"><b style="font-size:.86rem;cursor:pointer" data-user="${t.userId}">${esc(t.author)}</b><div style="font-size:.72rem;color:var(--t3)">${fmt.date(t.date)}${t.approved === false ? (admin ? ' · <span class="badge">Sin aprobar</span>' : t.userId === me ? ' · <span class="badge">Pendiente de revisión</span>' : '') : ''}${admin && t.featured ? ' · <span class="badge badge--red">Destacado</span>' : ''}</div></div>
              ${admin ? `<div style="display:flex;gap:4px">
                <button class="icon-btn ${t.approved !== false ? 'on' : ''}" style="width:28px;height:28px" data-tapprove="${t.id}" data-tip="${t.approved === false ? 'Aprobar' : 'Quitar aprobación'}">${I.check}</button>
                <button class="icon-btn ${t.featured ? 'on' : ''}" style="width:28px;height:28px" data-tfeat="${t.id}" data-tip="${t.featured ? 'Quitar destaque' : 'Destacar'}">${t.featured ? I.starFill : I.star}</button>
                <button class="icon-btn" style="width:28px;height:28px;color:#ff6b6b" data-tdel="${t.id}" data-tip="Eliminar">${I.trash}</button>
              </div>` : ''}
            </div>
          </div>`).join('')
        : `<div style="grid-column:1/-1">${emptyState('Sin testimonios aún', 'Las primeras historias de transformación se compartirán aquí. La tuya puede ser la primera.')}</div>`}
      </div>`; };
    body.innerHTML = `
      <div style="display:flex;justify-content:flex-end;margin-bottom:16px">
        <button class="btn btn-primary btn-sm" id="addTesti">${I.plus} Compartir mi testimonio</button>
      </div>
      <div id="testiGrid">${renderList()}</div>`;
    function wire() {
      $$('[data-user]', body).forEach(el2 => el2.addEventListener('click', e => openUserCard(e, el2.dataset.user, { testimonialId: el2.closest('[data-tid]')?.dataset.tid, onChange: refresh })));
      $$('[data-tapprove]', body).forEach(b => b.addEventListener('click', async () => {
        const t = getTs().find(x => x.id === b.dataset.tapprove);
        await Store.adminToggleTestimonialApproved(t.id, t.approved === false); refresh();
      }));
      $$('[data-tfeat]', body).forEach(b => b.addEventListener('click', async () => {
        const t = getTs().find(x => x.id === b.dataset.tfeat);
        await Store.adminToggleTestimonialFeatured(t.id, !t.featured); refresh();
      }));
      $$('[data-tdel]', body).forEach(b => b.addEventListener('click', () => {
        confirmModal('Eliminar testimonio', 'Se eliminará el testimonio y sus fotos de forma permanente. Esta acción no se puede deshacer.', async () => {
          await Store.deleteTestimonial(b.dataset.tdel); refresh();
        });
      }));
    }
    function refresh() { $('#testiGrid', body).innerHTML = renderList(); wire(); }
    $('#addTesti', body).addEventListener('click', () => {
      const ov = modal('Compartir mi testimonio', `
        <p style="font-size:.8rem;color:var(--t3);margin-bottom:14px">Tu testimonio quedará pendiente de revisión y no será visible para los demás hasta que el equipo lo apruebe.</p>
        <div class="field"><label>Tu historia</label><textarea class="textarea" id="tText" placeholder="¿Qué ha cambiado en tu vida desde que entraste?"></textarea></div>
        <div class="field">
          <label>Tipo de publicación</label>
          <select class="select" id="tPhotoType">
            <option value="none">Sin foto</option>
            <option value="single">Foto única</option>
            <option value="before">Foto "Antes"</option>
            <option value="after">Foto "Después"</option>
            <option value="before_after">Comparativa "Antes y Después"</option>
          </select>
        </div>
        <div class="field" id="tPhotoSingleWrap" hidden><label>Foto</label><input type="file" accept="image/*" class="input" id="tPhotoSingle"></div>
        <div class="field" id="tPhotoCompareWrap" hidden>
          <label>Foto "Antes"</label><input type="file" accept="image/*" class="input" id="tPhotoBefore" style="margin-bottom:8px">
          <label>Foto "Después"</label><input type="file" accept="image/*" class="input" id="tPhotoAfter">
        </div>
        <button class="btn btn-primary btn-block" id="tSave">Publicar testimonio</button>`);
      const typeSel = $('#tPhotoType', ov);
      const singleWrap = $('#tPhotoSingleWrap', ov);
      const compareWrap = $('#tPhotoCompareWrap', ov);
      typeSel.addEventListener('change', () => {
        const v = typeSel.value;
        singleWrap.hidden = !(v === 'single' || v === 'before' || v === 'after');
        compareWrap.hidden = v !== 'before_after';
      });
      const saveBtn = $('#tSave', ov);
      saveBtn.addEventListener('click', async () => {
        const text = $('#tText', ov).value.trim();
        if (!text) return toast('Escribe tu testimonio primero', true);
        const type = typeSel.value;
        const singleFile = $('#tPhotoSingle', ov).files[0];
        const beforeFile = $('#tPhotoBefore', ov).files[0];
        const afterFile = $('#tPhotoAfter', ov).files[0];
        if ((type === 'single' || type === 'before' || type === 'after') && !singleFile) return toast('Sube una foto', true);
        if (type === 'before_after' && (!beforeFile || !afterFile)) return toast('Sube ambas fotos', true);
        saveBtn.disabled = true; saveBtn.textContent = 'Publicando…';
        try {
          const photo = { type };
          if (type === 'single' || type === 'before' || type === 'after') {
            photo.url = await Store.uploadTestimonialPhoto(singleFile);
          } else if (type === 'before_after') {
            const [bUrl, aUrl] = await Promise.all([Store.uploadTestimonialPhoto(beforeFile), Store.uploadTestimonialPhoto(afterFile)]);
            photo.beforeUrl = bUrl; photo.afterUrl = aUrl;
          }
          await Store.addTestimonial(text, photo);
          closeModal(); renderTestimonials(body);
        } catch (e2) {
          toast('No se pudo publicar el testimonio', true);
          saveBtn.disabled = false; saveBtn.textContent = 'Publicar testimonio';
        }
      });
    });
    wire();
  }

  /* FAQ tipo foro: tarjetas de pregunta cerradas por defecto; al abrir
     muestran todas las respuestas + campo para responder. Editar/eliminar
     pregunta solo el autor o admin; eliminar respuesta solo su autor o admin
     — mismo patrón de permisos que renderChat, reforzado por RLS. */
  function renderFaq(body) {
    const admin = Store.effectiveAdmin();
    let openId = null;

    const renderList = () => {
      const list = db.community.faqs;
      return list.length ? list.map(q => {
        const isOpen = q.id === openId;
        const canEditQ = q.userId === me || admin;
        return `
        <div class="card faq-card" data-qid="${q.id}">
          <div class="faq-q-head" data-faq-toggle style="display:flex;align-items:center;gap:12px;cursor:pointer">
            <div style="flex:1;min-width:0">
              <div style="font-weight:600;font-size:.95rem">${esc(q.question)}</div>
              <div style="font-size:.72rem;color:var(--t3);margin-top:4px">${esc(q.author)} · ${fmt.date(q.date)} · ${q.answers.length} respuesta${q.answers.length === 1 ? '' : 's'}</div>
            </div>
            <span style="color:var(--t3);font-size:1.1rem;flex:none">${isOpen ? '−' : '+'}</span>
          </div>
          ${isOpen ? `
            <div class="faq-body" style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line)">
              ${canEditQ ? `<div style="display:flex;gap:8px;margin-bottom:12px">
                <button class="btn btn-ghost btn-sm" data-qedit>${I.edit} Editar</button>
                <button class="btn btn-ghost btn-sm" data-qdel>${I.trash} Eliminar</button>
              </div>` : ''}
              <div class="faq-answers">
                ${q.answers.length ? q.answers.map(a => `
                  <div class="faq-answer" style="padding:10px 0;border-top:1px solid var(--line)">
                    <div style="font-size:.85rem;color:var(--t2)">${esc(a.text)}</div>
                    <div style="font-size:.7rem;color:var(--t3);margin-top:4px;display:flex;justify-content:space-between;align-items:center">
                      <span>${esc(a.author)} · ${fmt.date(a.date)}</span>
                      ${(a.userId === me || admin) ? `<button data-adel="${a.id}" style="color:var(--t3);cursor:pointer;background:none;border:none;padding:2px">${I.trash}</button>` : ''}
                    </div>
                  </div>`).join('') : `<p style="font-size:.82rem;color:var(--t3);padding:6px 0">Sin respuestas todavía.</p>`}
              </div>
              <div class="field" style="margin-top:12px;margin-bottom:0">
                <textarea class="textarea" data-answer-input placeholder="Escribe una respuesta…" rows="2"></textarea>
                <button class="btn btn-primary btn-sm" data-answer-send style="margin-top:8px">Responder</button>
              </div>
            </div>` : ''}
        </div>`;
      }).join('')
        : emptyState('Sin preguntas aún', 'Sé el primero en preguntarle algo a la comunidad.');
    };

    body.innerHTML = `
      <div style="display:flex;justify-content:flex-end;margin-bottom:16px">
        <button class="btn btn-primary btn-sm" id="addFaqQ">${I.plus} Nueva pregunta</button>
      </div>
      <div id="faqList">${renderList()}</div>`;

    function wire() {
      $$('[data-faq-toggle]', body).forEach(el => el.addEventListener('click', () => {
        const qid = el.closest('[data-qid]').dataset.qid;
        openId = openId === qid ? null : qid;
        refresh();
      }));
      $$('[data-qedit]', body).forEach(b => b.addEventListener('click', e => {
        e.stopPropagation();
        const q = db.community.faqs.find(x => x.id === b.closest('[data-qid]').dataset.qid);
        const ov = modal('Editar pregunta', `
          <div class="field"><textarea class="textarea" id="qEditText">${esc(q.question)}</textarea></div>
          <button class="btn btn-primary btn-block" id="qEditSave">Guardar</button>`);
        $('#qEditSave', ov).addEventListener('click', async () => {
          const text = $('#qEditText', ov).value.trim();
          if (!text) return toast('Escribe una pregunta', true);
          try { await Store.editFaqQuestion(q.id, text); closeModal(); refresh(); toast('Pregunta editada'); }
          catch (e2) { toast('No se pudo editar', true); }
        });
      }));
      $$('[data-qdel]', body).forEach(b => b.addEventListener('click', e => {
        e.stopPropagation();
        const qid = b.closest('[data-qid]').dataset.qid;
        confirmModal('Eliminar pregunta', 'Se eliminará la pregunta y todas sus respuestas.', async () => {
          await Store.deleteFaqQuestion(qid); openId = null; refresh();
        });
      }));
      $$('[data-adel]', body).forEach(b => b.addEventListener('click', e => {
        e.stopPropagation();
        const qid = b.closest('[data-qid]').dataset.qid;
        confirmModal('Eliminar respuesta', 'Esta respuesta se eliminará.', async () => {
          await Store.deleteFaqAnswer(qid, b.dataset.adel); refresh();
        });
      }));
      $$('[data-answer-send]', body).forEach(b => b.addEventListener('click', async e => {
        e.stopPropagation();
        const card = b.closest('[data-qid]');
        const ta = $('[data-answer-input]', card);
        const text = ta.value.trim();
        if (!text) return;
        b.disabled = true;
        try { await Store.addFaqAnswer(card.dataset.qid, text); refresh(); }
        catch (e2) { toast('No se pudo responder', true); b.disabled = false; }
      }));
    }
    function refresh() { $('#faqList', body).innerHTML = renderList(); wire(); }

    $('#addFaqQ', body).addEventListener('click', () => {
      const ov = modal('Nueva pregunta', `
        <div class="field"><textarea class="textarea" id="qNewText" placeholder="¿Qué quieres preguntarle a la comunidad?"></textarea></div>
        <button class="btn btn-primary btn-block" id="qNewSave">Publicar pregunta</button>`);
      $('#qNewSave', ov).addEventListener('click', async () => {
        const text = $('#qNewText', ov).value.trim();
        if (!text) return toast('Escribe tu pregunta', true);
        try { await Store.addFaqQuestion(text); closeModal(); refresh(); toast('Pregunta publicada'); }
        catch (e2) { toast('No se pudo publicar', true); }
      });
    });
    wire();

    if (faqChannel) { sb.removeChannel(faqChannel); faqChannel = null; }
    faqChannel = sb.channel('faq-forum')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'faq_questions' }, async () => {
        await Store.reload(); if ($('#faqList')) refresh();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'faq_answers' }, async () => {
        await Store.reload(); if ($('#faqList')) refresh();
      })
      .subscribe();
  }
  function greeting() {
    const h = new Date().getHours();
    if (h < 6) return 'Buenas noches';
    if (h < 12) return 'Buenos días';
    if (h < 19) return 'Buenas tardes';
    return 'Buenas noches';
  }
  /* Selector de fecha/hora consistente (flatpickr) para cualquier input
     type=date/time/datetime-local dentro de root. Escribe de vuelta en el
     input el mismo formato de string que el código ya espera (YYYY-MM-DD /
     HH:mm / YYYY-MM-DDTHH:mm), así ningún guardado tiene que cambiar — solo
     la UX de selección. No-op si flatpickr no está cargado (p. ej. en app.html,
     que no lo necesita porque el alumno no llena fechas en ningún formulario). */
  function initDatePickers(root) {
    if (!window.flatpickr) return;
    const locale = window.flatpickr.l10ns && window.flatpickr.l10ns.es ? 'es' : undefined;
    (root || document).querySelectorAll('input[type="date"], input[type="time"], input[type="datetime-local"]').forEach(el => {
      if (el._flatpickr) return;
      const type = el.getAttribute('type');
      const opts = { locale, allowInput: true };
      if (type === 'date') Object.assign(opts, { dateFormat: 'Y-m-d' });
      else if (type === 'time') Object.assign(opts, { enableTime: true, noCalendar: true, dateFormat: 'H:i', time_24hr: true });
      else Object.assign(opts, { enableTime: true, dateFormat: 'Y-m-d\\TH:i', time_24hr: true });
      // flatpickr sustituye el picker nativo del navegador; si el input se
      // queda como type=date/time el navegador dibuja SU propio picker
      // encima del nuestro. Se cambia a text antes de inicializar.
      el.type = 'text';
      window.flatpickr(el, opts);
    });
  }

  window.CTP = {
    sb, Store, I, $, $$, esc, modal, closeModal, confirmModal, toast, emptyState, fmt, videoEmbed, hydratePrivateVideos, ytThumb, greeting, uid,
    COM_NAV, openUserCard, closeUserCard, renderChat, renderTestimonials, renderFaq, openDMThread, initDatePickers
  };
})();

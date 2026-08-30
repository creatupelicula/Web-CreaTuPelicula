/* ════════════════════════════════════════════════════════════════
   CREA TU PELÍCULA — Cliente Supabase
   Claves públicas (anon/publishable): están diseñadas para el navegador.
   La seguridad real vive en las políticas RLS del servidor.
   ════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  const SUPABASE_URL = 'https://qqguiepfffeavyplrwuy.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_wbnNdrn6z0zjbVXsAfgYcw_OE3wETXN';

  if (!window.supabase || !window.supabase.createClient) {
    console.error('supabase-js no cargó. Revisa el <script> del CDN.');
    return;
  }

  window.CTPSB = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: {
      persistSession: true,       // recuerda la sesión (refresh token en localStorage)
      autoRefreshToken: true,     // renovación automática del JWT
      detectSessionInUrl: true    // captura tokens de verificación / recuperación
    }
  });
  // Expuestos para subidas a Storage con progreso real (XHR directo a la API REST;
  // el SDK de supabase-js no emite eventos de progreso de bytes).
  window.CTPSB_URL = SUPABASE_URL;
  window.CTPSB_KEY = SUPABASE_KEY;
})();

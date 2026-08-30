/* ════════════════════════════════════════════════════════════════
   ASCEND — Interacciones globales (Fase 1: visual)
   Navbar scroll · Tilt 3D · Reveal · Menú móvil · Toggles · Tabs
   ════════════════════════════════════════════════════════════════ */

document.addEventListener("DOMContentLoaded", () => {
  /* ── Navbar: fondo glass al hacer scroll ── */
  const nav = document.querySelector(".nav");
  if (nav) {
    const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  /* ── Menú móvil (hamburguesa) ── */
  const burger = document.querySelector(".hamburger");
  const drawer = document.querySelector(".mobile-menu");
  if (burger && drawer) {
    burger.addEventListener("click", () => {
      const open = burger.classList.toggle("open");
      drawer.classList.toggle("open", open);
      document.body.style.overflow = open ? "hidden" : "";
    });
    drawer.querySelectorAll("a").forEach(a =>
      a.addEventListener("click", () => {
        burger.classList.remove("open");
        drawer.classList.remove("open");
        document.body.style.overflow = "";
      })
    );
  }

  /* ── Reveal on scroll (IntersectionObserver) ── */
  const reveals = document.querySelectorAll(".reveal");
  if (reveals.length) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach(e => {
        if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -60px 0px" });
    reveals.forEach(el => io.observe(el));
  }

  /* ── Tilt 3D en cards (sigue el cursor) ── */
  const tilts = document.querySelectorAll("[data-tilt]");
  tilts.forEach(card => {
    const strength = 10;
    card.addEventListener("mousemove", (ev) => {
      const r = card.getBoundingClientRect();
      const px = (ev.clientX - r.left) / r.width - 0.5;
      const py = (ev.clientY - r.top) / r.height - 0.5;
      card.style.transform =
        `perspective(900px) rotateY(${px * strength}deg) rotateX(${-py * strength}deg) translateY(-6px)`;
    });
    card.addEventListener("mouseleave", () => {
      card.style.transform = "perspective(900px) rotateY(0) rotateX(0) translateY(0)";
    });
  });

  /* ── Toggle de pricing mensual/anual ── */
  const toggle = document.querySelector("[data-toggle]");
  if (toggle) {
    toggle.addEventListener("click", () => {
      const on = toggle.classList.toggle("on");
      document.querySelectorAll("[data-price]").forEach(el => {
        el.textContent = on ? el.dataset.priceYear : el.dataset.price;
      });
      document.querySelectorAll("[data-period]").forEach(el => {
        el.textContent = on ? "/año" : "/mes";
      });
    });
  }

  /* ── Tabs (player) ── */
  document.querySelectorAll("[data-tabs]").forEach(group => {
    const tabs = group.querySelectorAll(".tab");
    const target = document.querySelector(group.dataset.tabs);
    tabs.forEach(tab => {
      tab.addEventListener("click", () => {
        tabs.forEach(t => t.classList.remove("active"));
        tab.classList.add("active");
        target.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
        target.querySelector("#" + tab.dataset.panel)?.classList.add("active");
      });
    });
  });

  /* ── Like en posts de comunidad ── */
  document.querySelectorAll("[data-like]").forEach(btn => {
    btn.addEventListener("click", () => {
      const liked = btn.classList.toggle("liked");
      const num = btn.querySelector(".like-num");
      if (num) {
        let n = parseInt(num.textContent, 10) || 0;
        num.textContent = liked ? n + 1 : n - 1;
      }
      const heart = btn.querySelector("svg");
      if (heart) heart.setAttribute("fill", liked ? "currentColor" : "none");
    });
  });

  /* ── Lecciones del player: marcar activa ── */
  document.querySelectorAll(".lesson-item").forEach(item => {
    item.addEventListener("click", () => {
      document.querySelectorAll(".lesson-item").forEach(l => l.classList.remove("active"));
      item.classList.add("active");
    });
  });

  /* ── Animación contador de números (data-count) ── */
  const counters = document.querySelectorAll("[data-count]");
  if (counters.length) {
    const cio = new IntersectionObserver((entries) => {
      entries.forEach(e => {
        if (!e.isIntersecting) return;
        const el = e.target;
        const target = parseFloat(el.dataset.count);
        const suffix = el.dataset.suffix || "";
        const dur = 1400; const start = performance.now();
        const tick = (now) => {
          const p = Math.min((now - start) / dur, 1);
          const eased = 1 - Math.pow(1 - p, 3);
          const val = target * eased;
          el.textContent = (target % 1 === 0 ? Math.round(val) : val.toFixed(1)) + suffix;
          if (p < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        cio.unobserve(el);
      });
    }, { threshold: 0.5 });
    counters.forEach(c => cio.observe(c));
  }

  /* ── Auth: tabs login/registro ── */
  document.querySelectorAll(".auth-tabs button").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".auth-tabs button").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      const mode = btn.dataset.mode;
      document.querySelectorAll("[data-authview]").forEach(v => {
        v.style.display = v.dataset.authview === mode ? "block" : "none";
      });
    });
  });
});

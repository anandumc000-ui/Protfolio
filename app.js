(() => {
  'use strict';

  const FRAME_COUNT = 192;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  // The portfolio's scroll and card effects are explicitly enabled.
  document.documentElement.classList.add('portfolio-motion');
  const canvas = document.getElementById('canvas');
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
  const hero = document.getElementById('home');
  const stage = document.getElementById('heroStage');
  const fill = document.getElementById('scrubFill');
  const percent = document.getElementById('scrubPercent');
  const progressBar = document.getElementById('scrollProgress');
  const header = document.getElementById('header');
  const sections = [...document.querySelectorAll('.page > .section:not(.hero)')];
  const tiers = {
    standard: '/frames-webp',
    hd: '/frames-1080p',
    uhd: '/frames-4k'
  };
  function pixelRatio() {
    return Math.min(window.devicePixelRatio || 1, 2, 3840 / window.innerWidth, 2160 / window.innerHeight);
  }
  function chooseTier() {
    if (navigator.connection?.saveData) return 'standard';
    const ratio = pixelRatio();
    const physicalWidth = window.innerWidth * ratio;
    const physicalHeight = window.innerHeight * ratio;
    if (window.innerWidth < 800) {
      return physicalWidth > 1280 || physicalHeight > 1080 ? 'hd' : 'standard';
    }
    if (physicalWidth >= 2560 || physicalHeight >= 1440) return 'uhd';
    if (physicalWidth > 1280 || physicalHeight > 720) return 'hd';
    return 'standard';
  }
  let tier = chooseTier(), assetVersion = 0;
  const blobs = new Array(FRAME_COUNT);
  const decoded = new Map();
  const decoding = new Set();
  const blobRequests = new Map();
  let width = 0, height = 0, scrollRange = 1;
  let sectionCenters = [], smoothScroll = window.scrollY, lastScrollPaint = -1;
  let target = 0, frame = 0, raf = 0, lastTime = 0, dirty = true;
  let lastKey = '', lastPercent = -1;
  let scrubEnabled = true, heldScrub = 0;
  const scrubToggle = document.getElementById('scrubToggle');
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const frameUrl = (index) => `${tiers[tier]}/frame-${String(index + 1).padStart(3, '0')}.webp`;

  async function getBlob(index) {
    if (blobs[index]) return blobs[index];
    if (blobRequests.has(index)) return blobRequests.get(index);
    const version = assetVersion;
    const request = fetch(frameUrl(index)).then(async (response) => {
      if (!response.ok) throw new Error('Frame unavailable');
      const blob = new Blob([await response.arrayBuffer()], { type: 'image/webp' });
      if (version !== assetVersion) throw new Error('Frame tier changed');
      blobs[index] = blob;
      return blob;
    }).finally(() => { if (blobRequests.get(index) === request) blobRequests.delete(index); });
    blobRequests.set(index, request);
    return request;
  }

  function trimDecoded() {
    const limit = tier === 'uhd' ? 5 : tier === 'hd' ? (window.innerWidth < 800 ? 8 : 16) : 40;
    if (decoded.size <= limit) return;
    const candidates = [...decoded.keys()].sort((a, b) =>
      Math.abs(b - frame) - Math.abs(a - frame));
    for (const index of candidates.slice(0, decoded.size - limit)) {
      decoded.get(index)?.close?.();
      decoded.delete(index);
    }
  }

  async function decodeFrame(index) {
    if (index < 0 || index >= FRAME_COUNT || decoded.has(index) || decoding.has(index)) return;
    if (decoding.size >= (tier === 'uhd' ? 3 : 8)) return;
    const version = assetVersion;
    decoding.add(index);
    try {
      const blob = await getBlob(index);
      let image;
      if (typeof createImageBitmap === 'function') {
        image = await createImageBitmap(blob, window.innerWidth < 800 && tier === 'standard' ? { resizeWidth: 800 } : {});
      } else {
        const url = URL.createObjectURL(blob);
        try {
          image = new Image();
          image.src = url;
          await image.decode();
        } finally { URL.revokeObjectURL(url); }
      }
      if (version !== assetVersion) { image.close?.(); return; }
      decoded.set(index, image);
      trimDecoded();
      dirty = true;
      start();
    } catch {
      // The next scroll can retry a failed frame.
    } finally { if (version === assetVersion) decoding.delete(index); }
  }

  function paintImage(image, alpha = 1) {
    const w = image.width || image.naturalWidth;
    const h = image.height || image.naturalHeight;
    if (!w || !h) return;
    const scale = Math.max(width / w, height / h);
    const dw = w * scale, dh = h * scale;
    ctx.globalAlpha = alpha;
    ctx.drawImage(image, (width - dw) / 2, (height - dh) / 2, dw, dh);
    ctx.globalAlpha = 1;
  }

  function paint() {
    if (!decoded.size) return;
    const indices = [...decoded.keys()].sort((a, b) => a - b);
    const left = indices.filter((index) => index <= frame).at(-1) ?? indices[0];
    const right = indices.find((index) => index >= frame) ?? indices.at(-1);
    const fraction = left === right ? 0 : clamp((frame - left) / (right - left), 0, 1);
    const blend = right - left <= 16;
    const nearest = fraction < 0.5 ? left : right;
    const key = blend ? `${left}:${right}:${Math.round(fraction * 100)}` : String(nearest);
    if (!dirty && key === lastKey) return;
    lastKey = key;
    dirty = false;
    if (blend) {
      paintImage(decoded.get(left));
      if (right !== left) paintImage(decoded.get(right), fraction);
    } else paintImage(decoded.get(nearest));
  }

  function requestNearby() {
    const center = Math.round(frame);
    const direction = target >= frame ? 1 : -1;
    const wanted = tier === 'uhd'
      ? [0, direction, -direction]
      : [0, direction, -direction, 2 * direction, -2 * direction, 3 * direction];
    for (const offset of wanted) decodeFrame(center + offset);
  }

  function resizeCanvas() {
    const nextTier = chooseTier();
    if (nextTier !== tier) {
      assetVersion++;
      tier = nextTier;
      for (const image of decoded.values()) image.close?.();
      decoded.clear();
      decoding.clear();
      blobRequests.clear();
      blobs.fill(undefined);
      lastKey = '';
    }
    const dpr = pixelRatio();
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    measurePage();
    dirty = true;
    start();
  }

  function measurePage() {
    const y = window.scrollY;
    scrollRange = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    // Read layout once when the page changes, outside the animation loop.
    sectionCenters = sections.map((section) => {
      const rect = section.getBoundingClientRect();
      return rect.top + y + rect.height / 2;
    });
    lastScrollPaint = -1;
  }

  function updatePosition() {
    const y = window.scrollY;
    const scrub = scrubEnabled ? clamp(y / scrollRange, 0, 1) : heldScrub;
    target = scrub * (FRAME_COUNT - 1);
    if (y !== lastScrollPaint) {
      fill.style.transform = `scaleX(${scrub})`;
      const p = Math.round(scrub * 100);
      if (p !== lastPercent) { percent.textContent = `${p}%`; lastPercent = p; }
      progressBar.style.transform = `scaleX(${clamp(y / scrollRange, 0, 1)})`;
      header.classList.toggle('scrolled', y > 40);
      lastScrollPaint = y;
    }
    return y;
  }

  function updateDrift(y, dt) {
    const diff = y - smoothScroll;
    smoothScroll = Math.abs(diff) < .1
      ? y : smoothScroll + diff * (1 - Math.exp(-10 * dt));
    if (Math.abs(diff) >= .1) {
      sections.forEach((section, i) => {
        const drift = clamp((smoothScroll + height / 2 - sectionCenters[i]) / height, -1, 1) * 55;
        section.style.setProperty('--section-drift', `${drift.toFixed(2)}px`);
      });
    }
    return Math.abs(y - smoothScroll) >= .1;
  }

  function tick(now) {
    raf = 0;
    const dt = lastTime ? Math.min((now - lastTime) / 1000, 0.05) : 1 / 60;
    lastTime = now;
    const y = updatePosition();
    const drifting = updateDrift(y, dt);
    const diff = target - frame;
    frame = Math.abs(diff) < 0.015
      ? target : frame + diff * (1 - Math.exp(-8 * dt));
    requestNearby();
    paint();
    if (Math.abs(target - frame) >= 0.015 || drifting) start();
    else lastTime = 0;
  }

  function start() {
    if (!raf) raf = requestAnimationFrame(tick);
  }

  async function preload() {
    await decodeFrame(Math.round(frame));
    // Stream 4K frames near the current position instead of downloading the entire sequence.
    if (navigator.connection?.saveData || tier === 'uhd') return;
    const version = assetVersion;
    const order = [FRAME_COUNT - 1];
    const seen = new Set([0, FRAME_COUNT - 1]);
    for (const step of [16, 8, 4, 2, 1]) {
      for (let i = step; i < FRAME_COUNT; i += step) {
        if (!seen.has(i)) { seen.add(i); order.push(i); }
      }
    }
    let cursor = 0;
    await Promise.all(Array.from({ length: 3 }, async () => {
      while (cursor < order.length && version === assetVersion) {
        const index = order[cursor++];
        try { await getBlob(index); } catch { /* Continue with other frames. */ }
      }
    }));
  }

  const companion = document.getElementById('avatarCompanion');
  const pet = document.getElementById('avatarPet');
  const avatarPause = document.getElementById('avatarPause');
  const avatarBubble = document.getElementById('avatarBubble');
  const avatarStatus = document.getElementById('avatarStatus');
  // Walking was explicitly requested. The pause control remains available.
  let avatarPaused = false, avatarOptIn = true;
  let pose = 'walk', hovering = false, keyboardFocus = false;
  let avatarRaf = 0, avatarTime = 0, distance = 0, facing = 1, clickTimer = 0;
  let route = [], routeLength = 1;
  let greetingTimer = 0, greetingPause = false, returning = false, returnTimer = 0, jumpTimer = 0;

  function buildAvatarRoute() {
    const fraction = distance / routeLength;
    const w = companion.offsetWidth, h = companion.offsetHeight;
    const left = 16, right = Math.max(left, window.innerWidth - w - 16);
    const top = Math.min(100, Math.max(12, window.innerHeight - h - 20));
    const bottom = Math.max(top, window.innerHeight - h - (window.innerWidth <= 600 ? 60 : 14));
    // A continuous figure-eight crosses the viewport at several heights.
    // Distance sampling keeps the walking speed steady through turns.
    route = [];
    let length = 0, previous = null;
    for (let i = 0; i <= 720; i++) {
      const t = .65 + (i / 720) * Math.PI * 2;
      const point = {
        x: left + (right - left) * (.5 + .5 * Math.sin(t)),
        y: top + (bottom - top) * (.5 + .43 * Math.sin(2 * t))
      };
      if (previous) length += Math.hypot(point.x - previous.x, point.y - previous.y);
      route.push({ ...point, d: length });
      previous = point;
    }
    routeLength = Math.max(1, length);
    distance = (fraction % 1) * routeLength;
    placeAvatar();
  }

  function placeAvatar() {
    let lo = 0, hi = route.length - 1;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (route[mid].d < distance) lo = mid + 1; else hi = mid;
    }
    const b = route[lo], a = route[Math.max(0, lo - 1)];
    const f = b.d === a.d ? 0 : (distance - a.d) / (b.d - a.d);
    const x = a.x + (b.x-a.x)*f, y = a.y + (b.y-a.y)*f;
    if (Math.abs(b.x-a.x) > .15) facing = b.x > a.x ? 1 : -1;
    companion.style.setProperty('--avatar-x', `${x.toFixed(2)}px`);
    companion.style.setProperty('--avatar-y', `${y.toFixed(2)}px`);
    companion.style.setProperty('--facing', String(facing));
    companion.classList.toggle('near-left', x < 45);
    companion.classList.toggle('near-right', x > window.innerWidth - 125);
  }

  function canRoam() {
    return !document.hidden && !avatarPaused && pose === 'walk' && !greetingPause && !returning && !keyboardFocus &&
      (!reducedMotion.matches || avatarOptIn);
  }

  function avatarTick(now) {
    avatarRaf = 0;
    if (!canRoam()) { avatarTime = 0; return; }
    const dt = avatarTime ? Math.min((now - avatarTime) / 1000, .05) : 0;
    avatarTime = now;
    distance = (distance + dt * (window.innerWidth <= 600 ? 45 : 85)) % routeLength;
    placeAvatar();
    avatarRaf = requestAnimationFrame(avatarTick);
  }

  function syncAvatar() {
    companion.classList.toggle('is-paused', avatarPaused);
    companion.classList.toggle('motion-opt-in', avatarOptIn);
    companion.classList.toggle('is-walking', canRoam());
    companion.classList.toggle('is-hovering', hovering);
    companion.classList.toggle('is-jumping', pose === 'jump');
    companion.classList.toggle('is-sleeping', pose === 'sleep');
    const bubble = pose === 'sleep' ? 'Zzz…' : hovering ? 'Hello! ✦' : pose === 'jump' ? 'Hop!' : '';
    avatarBubble.textContent = bubble;
    companion.classList.toggle('has-bubble', !!bubble);
    avatarPause.textContent = avatarPaused ? 'Walk' : 'Ⅱ';
    const label = avatarPaused ? 'Start avatar walking' : 'Pause avatar walking';
    avatarPause.setAttribute('aria-label', label);
    avatarPause.title = label;
    if (canRoam()) {
      if (!avatarRaf) { avatarTime = 0; avatarRaf = requestAnimationFrame(avatarTick); }
    } else {
      if (avatarRaf) cancelAnimationFrame(avatarRaf);
      avatarRaf = 0;
      avatarTime = 0;
    }
  }

  function groundPose() {
    const x = parseFloat(companion.style.getPropertyValue('--avatar-x')) || 0;
    const width = pose === 'sleep' ? (window.innerWidth <= 600 ? 102 : 120) :
      (window.innerWidth <= 600 ? 74 : 88);
    const height = companion.offsetHeight;
    companion.style.setProperty('--avatar-x', `${clamp(x, 4, Math.max(4, window.innerWidth - width - 4))}px`);
    companion.style.setProperty('--avatar-y', `${Math.max(0, window.innerHeight - height - (window.innerWidth <= 600 ? 60 : 14))}px`);
  }

  function setPose(next) {
    window.clearTimeout(jumpTimer);
    jumpTimer = 0;
    window.clearTimeout(returnTimer);
    returning = false;
    companion.classList.remove('is-returning');
    pose = next;
    if (next === 'walk') {
      const x = parseFloat(companion.style.getPropertyValue('--avatar-x')) || 0;
      const y = parseFloat(companion.style.getPropertyValue('--avatar-y')) || 0;
      let nearest = route[0], best = Infinity;
      for (const point of route) {
        const d = Math.hypot(point.x - x, point.y - y);
        if (d < best) { best = d; nearest = point; }
      }
      distance = nearest.d % routeLength;
      returning = true;
      companion.classList.add('is-returning');
      placeAvatar();
      returnTimer = window.setTimeout(() => {
        returning = false;
        companion.classList.remove('is-returning');
        syncAvatar();
      }, 380);
    } else if (next !== 'jump') {
      companion.classList.add('is-returning');
      groundPose();
      returnTimer = window.setTimeout(() => companion.classList.remove('is-returning'), 380);
    }
    if (reducedMotion.matches) avatarOptIn = true;
    avatarStatus.textContent = next === 'sleep' ? 'Avatar is sleeping' :
      next === 'jump' ? 'Avatar is jumping' : 'Avatar is walking';
    syncAvatar();
  }

  function jumpAvatar() {
    setPose('jump');
    jumpTimer = window.setTimeout(() => {
      jumpTimer = 0;
      setPose('walk');
    }, 800);
  }

  pet.addEventListener('pointerenter', (event) => {
    if (event.pointerType !== 'mouse') return;
    hovering = true;
    avatarStatus.textContent = 'Hello!';
    greetingPause = true;
    window.clearTimeout(greetingTimer);
    greetingTimer = window.setTimeout(() => {
      greetingPause = false;
      hovering = false;
      syncAvatar();
    }, 1400);
    syncAvatar();
  });
  pet.addEventListener('pointerleave', () => {
    hovering = false;
    greetingPause = false;
    window.clearTimeout(greetingTimer);
    syncAvatar();
  });
  pet.addEventListener('click', (event) => {
    if (event.detail === 0) {
      jumpAvatar();
      return;
    }
    if (clickTimer) {
      window.clearTimeout(clickTimer);
      clickTimer = 0;
      setPose('sleep');
    } else {
      clickTimer = window.setTimeout(() => {
        clickTimer = 0;
        jumpAvatar();
      }, 290);
    }
  });
  pet.addEventListener('dblclick', (event) => event.preventDefault());
  companion.addEventListener('focusin', (event) => {
    keyboardFocus = event.target.matches(':focus-visible');
    syncAvatar();
  });
  companion.addEventListener('focusout', (event) => {
    if (!companion.contains(event.relatedTarget)) { keyboardFocus = false; syncAvatar(); }
  });
  avatarPause.addEventListener('click', () => {
    avatarPaused = !avatarPaused;
    if (!avatarPaused) { avatarOptIn = true; setPose('walk'); }
    syncAvatar();
  });
  window.addEventListener('resize', () => {
    buildAvatarRoute();
    if (pose === 'sleep') groundPose();
  }, { passive: true });
  document.addEventListener('visibilitychange', syncAvatar);
  reducedMotion.addEventListener('change', () => {
    avatarOptIn = !avatarPaused;
    syncAvatar();
  });
  buildAvatarRoute();
  syncAvatar();

  const profile = window.portfolioProfile;
  if (profile) {
    document.getElementById('brandName').textContent = profile.name;
    document.title = `${profile.name} — Developer Portfolio`;
    document.getElementById('copyright').textContent = `© ${new Date().getFullYear()} ${profile.name}`;
    const lead = document.getElementById('aboutLead');
    const intro = document.createElement('p');
    intro.append(document.createTextNode(`I'm ${profile.name}, a `));
    const role = document.createElement('em');
    role.textContent = profile.role;
    intro.append(role, document.createTextNode(' with a Bachelor of Computer Applications. I build responsive web applications using Python, Django, Django REST Framework, and React, with experience working with PostgreSQL and MySQL.'));
    const experience = document.createElement('p');
    experience.textContent = "My projects include a deployed Task Manager and a local e-commerce and delivery platform, where I contributed to backend development. I'm currently pursuing Python Full Stack Development training at Zoople and seeking an entry-level role where I can contribute to practical projects and continue developing my skills.";
    lead.replaceChildren(intro, experience);
    const emailLink = document.querySelector('.email-link');
    emailLink.textContent = profile.email;
    emailLink.href = `mailto:${profile.email}`;
    const whatsappLink = document.getElementById('whatsappLink');
    if (whatsappLink && /^\d{8,15}$/.test(profile.whatsapp || '')) {
      whatsappLink.href = `https://wa.me/${profile.whatsapp}`;
    }
    const actions = document.getElementById('projectActions');
    const addLink = (url, label) => {
      if (!url) return;
      let parsed;
      try { parsed = new URL(url); } catch { return; }
      if (!['https:', 'http:'].includes(parsed.protocol)) return;
      const link = document.createElement('a');
      link.className = 'pill-btn pill-btn-white';
      link.href = parsed.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = label;
      actions.append(link);
      if (label === 'Live demo') document.getElementById('demoNote')?.remove();
    };
    addLink(profile.taskManagerDemo, 'Live demo');
    addLink(profile.taskManagerRepository, 'Source code');
  }

  // Only card titles need individual letters. Longer text moves as a block.
  document.querySelectorAll('.project-title, .skills-grid > div h3').forEach((element) => {
    if (element.children.length || !element.textContent.trim()) return;
    const text = element.textContent;
    const accessible = document.createElement('span');
    accessible.className = 'sr-only';
    accessible.textContent = text;
    const visual = document.createElement('span');
    visual.setAttribute('aria-hidden', 'true');
    const segmenter = typeof Intl.Segmenter === 'function'
      ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
    const parts = text.split(/(\s+)/);
    let index = 0;
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) { visual.append(document.createTextNode(part)); continue; }
      const word = document.createElement('span');
      word.className = 'letter-word';
      const letters = segmenter ? Array.from(segmenter.segment(part), item => item.segment) : Array.from(part);
      for (const letter of letters) {
        const span = document.createElement('span');
        span.className = 'card-letter';
        span.textContent = letter;
        span.style.setProperty('--fall-delay', `${Math.min(index++ * 12, 180)}ms`);
        word.append(span);
      }
      visual.append(word);
    }
    element.replaceChildren(accessible, visual);
  });

  const motionGroups = document.querySelectorAll('.skills-grid, .projects-grid, .contact-details');
  motionGroups.forEach((group) => {
    [...group.children].forEach((child, index) => {
      child.classList.add('motion-item');
      child.style.setProperty('--item-index', Math.min(index, 5));
    });
    group.classList.add('motion-group');
  });

  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12 });
  document.querySelectorAll('.reveal, .motion-group').forEach((el) => observer.observe(el));
  const navLinks = [...document.querySelectorAll('.nav-link')];
  const sectionObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      navLinks.forEach((link) => {
        const active = link.hash === `#${entry.target.id}`;
        link.classList.toggle('active', active);
        if (active) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      });
    }
  }, { rootMargin: '-20% 0px -55% 0px' });
  document.querySelectorAll('main > section[id]').forEach((section) => sectionObserver.observe(section));

  const copyButton = document.getElementById('copyEmailBtn');
  copyButton.addEventListener('click', async () => {
    const email = document.querySelector('.contact-item .email-link').textContent;
    const status = document.getElementById('copyStatus');
    try {
      await navigator.clipboard.writeText(email);
      status.textContent = 'Email copied';
    } catch {
      status.textContent = 'Select the email address to copy it';
    }
    window.setTimeout(() => { status.textContent = ''; }, 3000);
  });

  const mobileNav = document.getElementById('mobileNav');
  const closeMenu = () => {
    mobileNav.classList.remove('open');
    mobileNav.inert = true;
    mobileNav.setAttribute('aria-hidden', 'true');
    document.getElementById('menuOpenBtn').setAttribute('aria-expanded', 'false');
  };
  document.getElementById('menuOpenBtn').addEventListener('click', () => {
    mobileNav.classList.add('open');
    mobileNav.inert = false;
    mobileNav.setAttribute('aria-hidden', 'false');
    document.getElementById('menuOpenBtn').setAttribute('aria-expanded', 'true');
  });
  document.getElementById('menuCloseBtn').addEventListener('click', closeMenu);
  mobileNav.querySelectorAll('a').forEach((a) => a.addEventListener('click', closeMenu));
  window.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeMenu(); });
  document.getElementById('backToTopBtn').addEventListener('click', () => window.scrollTo({ top: 0, behavior: reducedMotion.matches ? 'auto' : 'smooth' }));
  scrubToggle.addEventListener('click', () => {
    if (scrubEnabled) heldScrub = target / (FRAME_COUNT - 1);
    scrubEnabled = !scrubEnabled;
    scrubToggle.setAttribute('aria-pressed', String(scrubEnabled));
    scrubToggle.textContent = scrubEnabled ? 'Pause scroll animation' : 'Resume scroll animation';
    start();
  });
  window.addEventListener('scroll', start, { passive: true });
  window.addEventListener('resize', () => {
    const previousTier = tier;
    resizeCanvas();
    if (tier !== previousTier) preload();
  }, { passive: true });
  window.addEventListener('load', resizeCanvas);
  if (typeof ResizeObserver === 'function') {
    const pageResize = new ResizeObserver(() => {
      measurePage();
      start();
    });
    pageResize.observe(document.querySelector('.page'));
  }
  reducedMotion.addEventListener('change', () => { resizeCanvas(); start(); });
  resizeCanvas();
  preload();
})();

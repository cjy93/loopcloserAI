(() => {
  const FAST_SCROLL_THRESHOLD_PX_PER_SEC = 1500;
  const COOLDOWN_MS = 2500;

  const scrollStateByTarget = new WeakMap();
  let lastFastScrollSentAt = 0;

  function getScrollTop(target) {
    if (target === document || target === document.documentElement || target === document.body) {
      return window.scrollY || document.documentElement.scrollTop || 0;
    }
    return target.scrollTop ?? 0;
  }

  function handleScroll(event) {
    const target = event.target === document ? document.documentElement : event.target;
    if (!target) return;

    const now = performance.now();
    const currentTop = getScrollTop(target);
    const prev = scrollStateByTarget.get(target);

    scrollStateByTarget.set(target, { top: currentTop, time: now });

    if (!prev) return;

    const deltaMs = now - prev.time;
    if (deltaMs <= 0 || deltaMs > 500) return;

    const deltaPx = Math.abs(currentTop - prev.top);
    const velocity = (deltaPx / deltaMs) * 1000;

    if (velocity > FAST_SCROLL_THRESHOLD_PX_PER_SEC) {
      const wallNow = Date.now();
      if (wallNow - lastFastScrollSentAt < COOLDOWN_MS) return;
      lastFastScrollSentAt = wallNow;

      chrome.runtime
        .sendMessage({
          type: "SCROLL_FAST",
          scroll_speed: "fast",
          velocity: Math.round(velocity),
          url: window.location.href,
        })
        .catch(() => {
          // Service worker may be waking up or extension reloaded
        });
    }
  }

  document.addEventListener("scroll", handleScroll, { capture: true, passive: true });
})();

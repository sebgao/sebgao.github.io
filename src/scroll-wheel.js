(() => {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const cssSupports = window.CSS && typeof window.CSS.supports === "function"
    ? window.CSS.supports.bind(window.CSS)
    : () => false;

  const supportsViewTimeline =
    cssSupports("animation-timeline", "view(block)") &&
    cssSupports("animation-range", "entry 50% exit 50%");
  const supportsScrollTimeline = typeof window.ScrollTimeline === "function";

  // Pre-bake a 257-entry LUT once for browsers without CSS view() timelines
  // (e.g. older iOS Safari < 26) so scroll frames do zero Math.pow or string formatting.
  const LUT_STEPS = 256;
  const HALF_LUT = LUT_STEPS / 2;
  let lutOpacity = null;
  let lutTransform = null;

  function ensureLut() {
    if (lutOpacity) return;
    lutOpacity = new Array(LUT_STEPS + 1);
    lutTransform = new Array(LUT_STEPS + 1);
    for (let i = 0; i <= LUT_STEPS; i++) {
      const position = i / HALF_LUT - 1;
      const distance = Math.max(0, (Math.abs(position) - 0.16) / 0.84);
      const fade = distance ** 1.4;
      const deg = Math.abs(position) < 1e-9 ? 0 : -position * 12;
      lutOpacity[i] = (1 - fade * 0.72).toFixed(4);
      lutTransform[i] = `perspective(900px) rotateX(${deg.toFixed(3)}deg) scale(${(1 - fade * 0.1).toFixed(5)})`;
    }
  }

  document.querySelectorAll(".scroll-wheel").forEach(initializeWheel);

  function initializeWheel(wheel) {
    const items = [...wheel.querySelectorAll(".scroll-item")];
    if (!items.length) return;

    const shell = document.createElement("div");
    shell.className = "scroll-wheel-shell";
    const viewport = document.createElement("div");
    viewport.className = "scroll-wheel-viewport";
    const stage = document.createElement("div");
    stage.className = "scroll-wheel-stage";

    wheel.before(shell);
    stage.append(wheel);

    const fadeTop = document.createElement("div");
    fadeTop.className = "scroll-wheel-fade scroll-wheel-fade-top";
    fadeTop.setAttribute("aria-hidden", "true");
    const fadeBottom = document.createElement("div");
    fadeBottom.className = "scroll-wheel-fade scroll-wheel-fade-bottom";
    fadeBottom.setAttribute("aria-hidden", "true");
    stage.append(fadeTop, fadeBottom);

    viewport.append(stage);
    shell.append(viewport);

    const bar = document.createElement("div");
    bar.className = "scroll-wheel-bar";
    bar.tabIndex = 0;
    bar.setAttribute("role", "scrollbar");
    bar.setAttribute("aria-label", wheel.getAttribute("aria-label") || "");
    bar.setAttribute("aria-orientation", "vertical");
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    wheel.id ||= `${shell.parentElement.id}-list`;
    bar.setAttribute("aria-controls", wheel.id);
    const thumb = document.createElement("div");
    thumb.className = "scroll-wheel-thumb";
    bar.append(thumb);
    shell.append(bar);

    const content = document.createElement("div");
    content.className = "scroll-wheel-content";
    content.append(...items);
    wheel.append(content);

    let frame = 0;
    let layoutFrame = 0;
    let isStatic = false;
    let barVisible = false;
    let scrollRange = 0;
    let viewportHeight = 0;
    let leadingSpace = 0;
    let trailingSpace = 0;
    let thumbTravel = 0;
    let centers = [];
    let detentTargets = [];
    let detentMaxPulls = [];
    let lastTrim = -1;
    let lastAriaValue = "";
    const lastBuckets = new Int16Array(items.length).fill(-1);

    let settleTimer;
    let settleFrame = 0;
    let settling = false;
    let pointerDown = false;
    let touchActive = false;
    let dragOffset = null;
    let hideTimer;

    let needsJsStage = !supportsScrollTimeline;
    const needsJsItems = !supportsViewTimeline;
    if (needsJsItems) ensureLut();

    let scrollTimeline = null;
    let stageAnimation = null;

    function cancelStageAnimation() {
      if (stageAnimation) {
        stageAnimation.cancel();
        stageAnimation = null;
      }
    }

    function bindStageAnimation() {
      cancelStageAnimation();
      if (!supportsScrollTimeline || scrollRange <= 0) return;
      if (leadingSpace <= 0) {
        stage.style.transform = "";
        needsJsStage = false;
        return;
      }
      try {
        scrollTimeline ||= new window.ScrollTimeline({
          source: wheel,
          axis: "block",
        });
        const shiftEnd = Math.min(1, leadingSpace / scrollRange);
        const keyframes = shiftEnd < 1
          ? [
              { offset: 0, transform: `translate3d(0, ${-leadingSpace}px, 0)` },
              { offset: shiftEnd, transform: "translate3d(0, 0px, 0)" },
              { offset: 1, transform: "translate3d(0, 0px, 0)" },
            ]
          : [
              { offset: 0, transform: `translate3d(0, ${-leadingSpace}px, 0)` },
              { offset: 1, transform: `translate3d(0, ${-(leadingSpace - scrollRange)}px, 0)` },
            ];
        stageAnimation = stage.animate(keyframes, {
          fill: "both",
          easing: "linear",
          timeline: scrollTimeline,
        });
        stage.style.transform = "";
        needsJsStage = false;
      } catch {
        cancelStageAnimation();
        needsJsStage = true;
      }
    }

    function updateAriaValue(scrollTop) {
      if (!barVisible) return;
      const progress = scrollRange ? Math.min(1, Math.max(0, scrollTop / scrollRange)) : 0;
      const next = String(Math.round(progress * 100));
      if (next !== lastAriaValue) {
        bar.setAttribute("aria-valuenow", next);
        lastAriaValue = next;
      }
    }

    function render() {
      frame = 0;
      if (isStatic) return;
      if (!needsJsStage && !needsJsItems && !barVisible) return;

      const scrollTop = wheel.scrollTop;

      if (needsJsStage) {
        const trim = Math.max(0, leadingSpace - scrollTop);
        if (Math.abs(trim - lastTrim) >= 0.25 || (trim === 0 && lastTrim !== 0)) {
          stage.style.transform = trim > 0
            ? `translate3d(0, ${-trim}px, 0)`
            : "translate3d(0, 0, 0)";
          lastTrim = trim;
        }
      }

      if (barVisible) {
        const progress = scrollRange ? Math.min(1, Math.max(0, scrollTop / scrollRange)) : 0;
        thumb.style.transform = `translate3d(0, ${progress * thumbTravel}px, 0)`;
      }

      if (needsJsItems) {
        if (reducedMotion.matches) {
          for (let i = 0; i < items.length; i++) {
            if (lastBuckets[i] !== -2) {
              items[i].style.opacity = "";
              items[i].style.transform = "";
              lastBuckets[i] = -2;
            }
          }
          return;
        }

        const invRadius = viewportHeight > 0 ? 2 / viewportHeight : 0;
        for (let i = 0; i < items.length; i++) {
          const pos = (centers[i] - scrollTop) * invRadius;
          const bucket = pos <= -1
            ? 0
            : pos >= 1
              ? LUT_STEPS
              : Math.round((pos + 1) * HALF_LUT);
          if (bucket === lastBuckets[i]) continue;
          lastBuckets[i] = bucket;
          items[i].style.opacity = lutOpacity[bucket];
          items[i].style.transform = lutTransform[bucket];
        }
      }
    }

    function scheduleRender() {
      if (isStatic) return;
      if (!needsJsStage && !needsJsItems && !barVisible) return;
      if (!frame) frame = requestAnimationFrame(render);
    }

    function cancelSettle() {
      clearTimeout(settleTimer);
      cancelAnimationFrame(settleFrame);
      settleFrame = 0;
      settling = false;
    }

    function settle() {
      if (isStatic || pointerDown || touchActive || dragOffset !== null || reducedMotion.matches) {
        return;
      }
      const start = wheel.scrollTop;
      updateAriaValue(start);
      let nearest = 0;
      let bestDist = Infinity;
      for (let i = 0; i < detentTargets.length; i++) {
        const d = Math.abs(detentTargets[i] - start);
        if (d < bestDist) {
          bestDist = d;
          nearest = i;
        }
      }
      const distance = detentTargets[nearest] - start;
      // A short pull near a detent, never a full-item jump.
      if (Math.abs(distance) < 1 || Math.abs(distance) > detentMaxPulls[nearest]) return;
      const started = performance.now();
      settling = true;
      function step(now) {
        const progress = Math.min(1, (now - started) / 150);
        const eased = progress * progress * (3 - 2 * progress);
        wheel.scrollTop = start + distance * eased;
        scheduleRender();
        if (progress < 1) {
          settleFrame = requestAnimationFrame(step);
        } else {
          settleFrame = 0;
          settling = false;
          updateAriaValue(wheel.scrollTop);
        }
      }
      settleFrame = requestAnimationFrame(step);
    }

    function queueSettle() {
      clearTimeout(settleTimer);
      if (isStatic) return;
      if (!settling && !pointerDown && !touchActive && dragOffset === null && !reducedMotion.matches) {
        settleTimer = setTimeout(settle, 120);
      }
    }

    function centerItem(item) {
      if (isStatic) return;
      cancelSettle();
      const idx = items.indexOf(item);
      if (idx >= 0) {
        wheel.scrollTop = detentTargets[idx];
        scheduleRender();
        updateAriaValue(wheel.scrollTop);
      }
    }

    function updateLayout() {
      layoutFrame = 0;
      cancelSettle();
      const progress = !isStatic && scrollRange
        ? Math.min(1, Math.max(0, wheel.scrollTop / scrollRange))
        : 0;

      // Temporarily restore enhanced viewport height so measurement is exact.
      const wasStatic = isStatic;
      if (wasStatic) shell.classList.remove("is-static");

      viewportHeight = viewport.clientHeight;
      const firstOffset = items[0].offsetTop;
      const geometry = items.map((item) => ({
        top: item.offsetTop - firstOffset,
        height: item.offsetHeight,
      }));
      const last = geometry.at(-1);
      const contentHeight = last.top + last.height;
      leadingSpace = Math.max(0, (viewportHeight - geometry[0].height) / 2);
      trailingSpace = Math.max(0, (viewportHeight - last.height) / 2);

      const totalHeight = leadingSpace + contentHeight + trailingSpace;
      const nextScrollRange = Math.max(0, totalHeight - viewportHeight);

      if (nextScrollRange <= 1 || items.length <= 1) {
        isStatic = true;
        scrollRange = 0;
        barVisible = false;
        cancelStageAnimation();
        shell.classList.add("is-static");
        wheel.scrollTop = 0;
        stage.style.transform = "";
        lastTrim = -1;
        if (needsJsItems) {
          for (let i = 0; i < items.length; i++) {
            items[i].style.opacity = "";
            items[i].style.transform = "";
            lastBuckets[i] = -1;
          }
        }
        return;
      }

      isStatic = false;
      centers = geometry.map((item) =>
        leadingSpace + item.top + item.height / 2 - viewportHeight / 2);
      wheel.style.setProperty("--wheel-start", `${leadingSpace}px`);
      wheel.style.setProperty("--wheel-end", `${trailingSpace}px`);

      // Read exact native scrollRange after padding is applied.
      scrollRange = Math.max(1, wheel.scrollHeight - viewportHeight);

      // Bind concrete GPU stage-shift keyframes to native ScrollTimeline (compositor thread).
      bindStageAnimation();

      // Precompute detent targets and pull thresholds once per layout.
      detentTargets = centers.map((center) => Math.max(0, Math.min(scrollRange, center)));
      detentMaxPulls = detentTargets.map((target, index) => {
        const spacing = Math.min(
          index > 0 ? target - detentTargets[index - 1] : Infinity,
          index < detentTargets.length - 1 ? detentTargets[index + 1] - target : Infinity
        );
        return Math.min(32, spacing * 0.35);
      });

      barVisible = getComputedStyle(bar).visibility !== "hidden";
      if (barVisible) {
        const trackHeight = Math.max(0, viewportHeight - 16);
        const thumbHeight = Math.min(
          trackHeight,
          Math.max(24, (trackHeight * viewportHeight) / (scrollRange + viewportHeight))
        );
        thumbTravel = Math.max(0, trackHeight - thumbHeight);
        thumb.style.height = `${thumbHeight}px`;
      }

      wheel.scrollTop = progress * scrollRange;
      lastTrim = -1;
      lastBuckets.fill(-1);
      render();
      updateAriaValue(wheel.scrollTop);
    }

    function scheduleLayout() {
      if (!layoutFrame) layoutFrame = requestAnimationFrame(updateLayout);
    }

    function followHash() {
      const item = items.find((entry) => `#${entry.id}` === window.location.hash);
      if (item) centerItem(item);
    }

    function showScrollbar() {
      if (!barVisible || isStatic) return;
      clearTimeout(hideTimer);
      shell.classList.add("is-scrollbar-active");
      hideTimer = setTimeout(() => {
        if (dragOffset === null) shell.classList.remove("is-scrollbar-active");
      }, 900);
    }

    shell.addEventListener("pointerenter", showScrollbar, {passive: true});
    shell.addEventListener("pointermove", showScrollbar, {passive: true});
    shell.addEventListener("wheel", cancelSettle, {passive: true, capture: true});
    shell.addEventListener("keydown", cancelSettle, {capture: true});
    shell.addEventListener("pointerdown", () => {
      cancelSettle();
      pointerDown = true;
    }, {passive: true, capture: true});
    shell.addEventListener("touchstart", () => {
      cancelSettle();
      touchActive = true;
    }, {passive: true, capture: true});

    function releasePointer() {
      if (!pointerDown) return;
      pointerDown = false;
      queueSettle();
    }
    function releaseTouch() {
      if (!touchActive) return;
      touchActive = false;
      queueSettle();
    }
    window.addEventListener("pointerup", releasePointer);
    window.addEventListener("pointercancel", releasePointer);
    window.addEventListener("touchend", releaseTouch, {passive: true});
    window.addEventListener("touchcancel", releaseTouch, {passive: true});

    function scrub(event) {
      const bounds = bar.getBoundingClientRect();
      const thumbHeight = thumb.getBoundingClientRect().height;
      const travel = bounds.height - thumbHeight;
      if (travel > 0) {
        const progress = (event.clientY - bounds.top - dragOffset) / travel;
        wheel.scrollTop = Math.max(0, Math.min(1, progress)) * scrollRange;
        updateAriaValue(wheel.scrollTop);
      }
    }

    bar.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || isStatic) return;
      showScrollbar();
      event.preventDefault();
      bar.focus({preventScroll: true});
      const bounds = thumb.getBoundingClientRect();
      const onThumb = event.clientY >= bounds.top && event.clientY <= bounds.bottom;
      dragOffset = onThumb ? event.clientY - bounds.top : bounds.height / 2;
      bar.setPointerCapture(event.pointerId);
      if (!onThumb) scrub(event);
    });
    bar.addEventListener("pointermove", (event) => {
      if (dragOffset !== null) scrub(event);
    });
    bar.addEventListener("lostpointercapture", () => {
      dragOffset = null;
      showScrollbar();
      queueSettle();
    });
    bar.addEventListener("keydown", (event) => {
      if (isStatic) return;
      const positions = {
        ArrowDown: wheel.scrollTop + 32,
        ArrowUp: wheel.scrollTop - 32,
        PageDown: wheel.scrollTop + viewportHeight * 0.8,
        PageUp: wheel.scrollTop - viewportHeight * 0.8,
        Home: 0,
        End: scrollRange,
      };
      if (event.key in positions) {
        event.preventDefault();
        showScrollbar();
        wheel.scrollTop = positions[event.key];
        updateAriaValue(wheel.scrollTop);
      }
    });
    bar.addEventListener("wheel", (event) => {
      if (isStatic) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? viewportHeight : 1;
      wheel.scrollTop += event.deltaY * unit;
    }, {passive: false});

    wheel.classList.add("is-enhanced");
    updateLayout();
    followHash();

    wheel.addEventListener("scroll", () => {
      if (isStatic) return;
      if (needsJsStage || needsJsItems || barVisible) scheduleRender();
      if (barVisible) showScrollbar();
      queueSettle();
    }, {passive: true});

    reducedMotion.addEventListener("change", () => {
      cancelSettle();
      lastBuckets.fill(-1);
      scheduleRender();
    });
    window.addEventListener("hashchange", followHash);
    window.addEventListener("resize", scheduleLayout, {passive: true});

    // Observe shell width and item heights only (never wheel height) to prevent resize loops.
    let lastShellWidth = shell.clientWidth;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === shell) {
          const w = shell.clientWidth;
          if (w !== lastShellWidth) {
            lastShellWidth = w;
            scheduleLayout();
            return;
          }
        } else {
          scheduleLayout();
          return;
        }
      }
    });
    observer.observe(shell);
    items.forEach((item) => observer.observe(item));
  }
})();

(() => {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  document.querySelectorAll(".scroll-wheel").forEach(initializeWheel);

  function initializeWheel(wheel) {
    const items = [...wheel.querySelectorAll(".scroll-item")];
    const shell = document.createElement("div");
    shell.className = "scroll-wheel-shell";
    wheel.before(shell);
    shell.append(wheel);
    const bar = document.createElement("div");
    bar.className = "scroll-wheel-bar";
    bar.tabIndex = 0;
    bar.setAttribute("role", "scrollbar");
    bar.setAttribute("aria-label", wheel.getAttribute("aria-label"));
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
    const spacer = document.createElement("div");
    spacer.className = "scroll-wheel-spacer";
    spacer.setAttribute("aria-hidden", "true");
    wheel.append(content, spacer);
    let frame = 0;
    let scrollRange = 0;
    let settleTimer;
    let settleFrame = 0;
    let settling = false;
    let pointerDown = false;

    function render() {
      frame = 0;
      // Collapse unused space at both ends without changing scroll geometry.
      const leadingSpace = parseFloat(wheel.style.getPropertyValue("--wheel-start")) || 0;
      const trailingSpace = parseFloat(wheel.style.getPropertyValue("--wheel-end")) || 0;
      const radius = wheel.clientHeight / 2;
      const centers = items.map((item) =>
        leadingSpace + item.offsetTop + item.offsetHeight / 2 - radius);
      let visualScroll = wheel.scrollTop;
      if (!reducedMotion.matches) {
        const next = centers.findIndex((center) => center > visualScroll);
        if (next > 0) {
          const start = centers[next - 1];
          const spacing = centers[next] - start;
          const phase = (visualScroll - start) / spacing;
          // Slow near each mark, then release. This mapping stays monotonic
          // and never feeds animation offsets back into native scrollTop.
          const pull = Math.min(14, spacing * 0.8 / (2 * Math.PI));
          visualScroll -= pull * Math.sin(phase * 2 * Math.PI);
        }
      }
      const trim = Math.max(0, leadingSpace - visualScroll);
      const remaining = Math.max(0, scrollRange - visualScroll);
      const trimEnd = Math.max(0, trailingSpace - remaining);
      // Measure layout positions, not the transformed visual bounds.
      const positions = centers.map((center) => (center - visualScroll) / radius);
      // The sticky text layer is not moved by asynchronous native scrolling.
      // Apply its position and the edge trims together in this animation frame.
      content.style.translate = `0 ${leadingSpace - visualScroll}px`;
      shell.style.setProperty("--wheel-trim", `${trim}px`);
      shell.style.setProperty("--wheel-trim-end", `${trimEnd}px`);
      const trackHeight = Math.max(0, wheel.clientHeight - trim - trimEnd - 16);
      const thumbHeight = Math.min(trackHeight,
        Math.max(24, trackHeight * wheel.clientHeight / (scrollRange + wheel.clientHeight)));
      const progress = scrollRange ? Math.min(1, Math.max(0, wheel.scrollTop / scrollRange)) : 0;
      thumb.style.height = `${thumbHeight}px`;
      thumb.style.translate = `0 ${progress * (trackHeight - thumbHeight)}px`;
      bar.setAttribute("aria-valuenow", String(Math.round(progress * 100)));
      items.forEach((item, index) => {
        const position = Math.max(-1, Math.min(1, positions[index]));
        const distance = Math.max(0, (Math.abs(position) - 0.16) / 0.84);
        const fade = distance ** 1.4;
        item.style.opacity = reducedMotion.matches ? "1" : String(1 - fade * 0.72);
        item.style.transform = reducedMotion.matches
          ? "none"
          : `perspective(900px) rotateX(${-position * 12}deg) scale(${1 - fade * 0.1})`;
      });
    }

    function scheduleRender() {
      if (!frame) frame = requestAnimationFrame(render);
    }

    function cancelSettle() {
      clearTimeout(settleTimer);
      cancelAnimationFrame(settleFrame);
      settleFrame = 0;
      settling = false;
    }

    function settle() {
      if (pointerDown || dragOffset !== null || reducedMotion.matches) return;
      const leadingSpace = parseFloat(wheel.style.getPropertyValue("--wheel-start")) || 0;
      const targets = items.map((item) => Math.max(0, Math.min(scrollRange,
        leadingSpace + item.offsetTop + item.offsetHeight / 2 - wheel.clientHeight / 2)));
      const start = wheel.scrollTop;
      const nearest = targets.reduce((best, target, index) =>
        Math.abs(target - start) < Math.abs(targets[best] - start) ? index : best, 0);
      const target = targets[nearest];
      const spacing = Math.min(
        nearest > 0 ? target - targets[nearest - 1] : Infinity,
        nearest < targets.length - 1 ? targets[nearest + 1] - target : Infinity);
      const distance = target - start;
      // A short pull near a detent, never a full-item jump.
      if (Math.abs(distance) < 1 || Math.abs(distance) > Math.min(32, spacing * 0.35)) return;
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
        }
      }
      settleFrame = requestAnimationFrame(step);
    }

    function queueSettle() {
      clearTimeout(settleTimer);
      if (!settling && !pointerDown && dragOffset === null && !reducedMotion.matches) {
        settleTimer = setTimeout(settle, 120);
      }
    }

    function centerItem(item) {
      cancelSettle();
      const leadingSpace = parseFloat(wheel.style.getPropertyValue("--wheel-start")) || 0;
      wheel.scrollTop = leadingSpace + item.offsetTop + item.offsetHeight / 2 - wheel.clientHeight / 2;
      scheduleRender();
    }

    function updateLayout() {
      cancelSettle();
      // Preserve continuous scroll progress when the layout changes.
      const progress = scrollRange ? Math.min(1, Math.max(0, wheel.scrollTop / scrollRange)) : 0;
      const viewportHeight = wheel.clientHeight;
      const leadingSpace = Math.max(0, (viewportHeight - items[0].offsetHeight) / 2);
      const trailingSpace = Math.max(0, (viewportHeight - items.at(-1).offsetHeight) / 2);
      const contentHeight = items.at(-1).offsetTop + items.at(-1).offsetHeight;
      wheel.style.setProperty("--wheel-start", `${leadingSpace}px`);
      wheel.style.setProperty("--wheel-end", `${trailingSpace}px`);
      // Derive the range from untransformed layout, never animated overflow.
      spacer.style.height = `${leadingSpace + contentHeight + trailingSpace}px`;
      scrollRange = Math.max(0, spacer.offsetHeight - viewportHeight);
      wheel.scrollTop = progress * scrollRange;
      scheduleRender();
    }

    function followHash() {
      const item = items.find((entry) => `#${entry.id}` === window.location.hash);
      if (item) centerItem(item);
    }

    let dragOffset = null;
    let hideTimer;

    function showScrollbar() {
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
    function releasePointer() {
      if (!pointerDown) return;
      pointerDown = false;
      queueSettle();
    }
    window.addEventListener("pointerup", releasePointer);
    window.addEventListener("pointercancel", releasePointer);

    function scrub(event) {
      const bounds = bar.getBoundingClientRect();
      const thumbHeight = thumb.getBoundingClientRect().height;
      const travel = bounds.height - thumbHeight;
      if (travel > 0) {
        const progress = (event.clientY - bounds.top - dragOffset) / travel;
        wheel.scrollTop = Math.max(0, Math.min(1, progress)) * scrollRange;
      }
    }

    bar.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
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
      const positions = {
        ArrowDown: wheel.scrollTop + 32,
        ArrowUp: wheel.scrollTop - 32,
        PageDown: wheel.scrollTop + wheel.clientHeight * 0.8,
        PageUp: wheel.scrollTop - wheel.clientHeight * 0.8,
        Home: 0,
        End: scrollRange,
      };
      if (event.key in positions) {
        event.preventDefault();
        showScrollbar();
        wheel.scrollTop = positions[event.key];
      }
    });
    bar.addEventListener("wheel", (event) => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? wheel.clientHeight : 1;
      wheel.scrollTop += event.deltaY * unit;
    }, {passive: false});

    wheel.classList.add("is-enhanced");
    updateLayout();
    followHash();
    wheel.addEventListener("scroll", () => {
      scheduleRender();
      showScrollbar();
      queueSettle();
    }, {passive: true});
    reducedMotion.addEventListener("change", () => {
      cancelSettle();
      scheduleRender();
    });
    window.addEventListener("hashchange", followHash);
    const observer = new ResizeObserver(updateLayout);
    observer.observe(wheel);
    items.forEach((item) => observer.observe(item));
  }
})();

(() => {
  const root = document.documentElement;
  root.classList.add('js');
  const $ = (sel, scope = document) => scope.querySelector(sel);
  const $$ = (sel, scope = document) => [...scope.querySelectorAll(sel)];

  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  const mobileMap = matchMedia('(max-width: 540px)');
  const motionButton = $('.motion');
  const onMotion = [];          // modules that must settle when motion stops
  let paused = false;
  const canMove = () => !reduce.matches && !paused;
  const setPressed = (buttons, active) => {
    for (const button of buttons) button.setAttribute('aria-pressed', String(button === active));
  };
  function setMotion() {
    if (motionButton) {
      motionButton.hidden = reduce.matches;
      motionButton.setAttribute('aria-pressed', String(paused));
      motionButton.textContent = paused ? document.body.dataset.resume : document.body.dataset.pause;
    }
    root.classList.toggle('motion-paused', !canMove());
    if (!canMove()) onMotion.forEach((fn) => fn());
  }
  motionButton?.addEventListener('click', () => { paused = !paused; setMotion(); });
  reduce.addEventListener('change', setMotion);

  // ---------- header: mobile menu, language, progress ----------
  const mobileMenu = $('.mobile-menu');
  const nav = $('.primary');
  const locale = $('.locale');
  const showMenu = (open) => {
    nav.classList.toggle('is-open', open);
    mobileMenu.setAttribute('aria-expanded', String(open));
  };
  mobileMenu.addEventListener('click', () => {
    locale.open = false;
    showMenu(mobileMenu.getAttribute('aria-expanded') !== 'true');
  });
  locale.addEventListener('toggle', () => { if (locale.open) showMenu(false); });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (mobileMenu.getAttribute('aria-expanded') === 'true') { showMenu(false); mobileMenu.focus(); }
    else if (locale.open) { locale.open = false; $('summary', locale).focus(); }
  });
  document.addEventListener('click', (event) => { if (!locale.contains(event.target)) locale.open = false; });

  let scrollFrame = 0;
  const onScroll = [];
  function frame() {
    scrollFrame = 0;
    const range = root.scrollHeight - innerHeight;
    root.style.setProperty('--progress', range > 0 ? Math.max(0, Math.min(1, scrollY / range)) : 0);
    onScroll.forEach((fn) => fn());
  }
  const queue = () => { if (!scrollFrame) scrollFrame = requestAnimationFrame(frame); };
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue);

  // ---------- reveal on scroll: one observer for every page ----------
  const revealTargets = $$('.layers li, .explore-list li, .steps li, .finding-list li, .not-list li, .dl-steps li, .matrix tbody tr, .bench tbody tr, [data-bars], .question blockquote');
  const reveal = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('is-in');
      reveal.unobserve(entry.target);
    }
  }, { rootMargin: '0px 0px -12% 0px' });
  for (const target of revealTargets) {
    const siblings = [...target.parentElement.children];
    target.style.setProperty('--i', siblings.indexOf(target));
    target.classList.add('reveal');
    reveal.observe(target);
  }

  // ---------- how it works: the stage follows the step in view ----------
  const stage = $('[data-stage]');
  if (stage) {
    const steps = $$('.steps li');
    stage.dataset.step = '1';
    const pick = () => {
      const line = innerHeight * 0.55;
      let current = steps[0];
      for (const step of steps) if (step.getBoundingClientRect().top < line) current = step;
      if (stage.dataset.step !== current.dataset.step) stage.dataset.step = current.dataset.step;
      for (const step of steps) step.classList.toggle('is-current', step === current);
    };
    onScroll.push(pick);
    pick();
  }

  // ---------- product: activity map ----------
  const map = $('[data-map]');
  if (map) {
    const wires = $('.map-wires', map);
    const mapNodes = Object.fromEntries($$('[data-node]', map).map((node) => [node.dataset.node, node]));
    const presenceChoices = $$('[data-presence-choice]');
    const streamChoices = $$('[data-group]');
    const actors = $$('[data-member]', map);
    const traces = $$('[data-trace]');
    const detail = $('[data-trace-description]');
    const empty = $('.trace-empty');
    const svgNS = 'http://www.w3.org/2000/svg';
    let presence = 'all', stream = 'request', actor = null, selected = traces[0], signalFrame = 0;

    function updateMap(animate) {
      for (const member of actors) {
        member.hidden = presence !== 'all' && member.dataset.presence !== presence;
        member.setAttribute('aria-pressed', String(member.dataset.member === actor));
      }
      const visible = traces.filter((row) => {
        row.hidden = row.dataset.trace !== stream || mapNodes[row.dataset.origin].hidden || (actor && actor !== row.dataset.origin);
        return !row.hidden;
      });
      if (!visible.includes(selected)) selected = visible[0];
      setPressed(traces, selected);
      detail.hidden = !selected;
      detail.textContent = selected?.dataset.detail ?? '';
      empty.hidden = Boolean(selected);
      drawMap(animate);
    }
    for (const button of presenceChoices) button.addEventListener('click', () => {
      presence = button.dataset.presenceChoice; actor = null; selected = null;
      setPressed(presenceChoices, button); updateMap(true);
    });
    for (const button of streamChoices) button.addEventListener('click', () => {
      stream = button.dataset.group; selected = null;
      setPressed(streamChoices, button); updateMap(true);
    });
    for (const member of actors) member.addEventListener('click', () => {
      if (actor === member.dataset.member) actor = null;
      else {
        actor = member.dataset.member;
        if (!traces.some((t) => t.dataset.origin === actor && t.dataset.trace === stream)) {
          const possible = traces.find((t) => t.dataset.origin === actor);
          if (possible) stream = possible.dataset.trace;
          setPressed(streamChoices, streamChoices.find((b) => b.dataset.group === stream));
        }
      }
      selected = null; updateMap(true);
    });
    for (const row of traces) row.addEventListener('click', () => { selected = row; updateMap(true); });

    function drawMap(animate = false) {
      cancelAnimationFrame(signalFrame);
      const area = map.getBoundingClientRect();
      if (!area.width) return;
      wires.replaceChildren();
      wires.setAttribute('viewBox', `0 0 ${area.width} ${area.height}`);
      const boxes = Object.fromEntries(Object.entries(mapNodes).flatMap(([key, node]) => {
        if (node.hidden) return [];
        const b = node.getBoundingClientRect();
        return [[key, {
          left: b.left - area.left, right: b.right - area.left, top: b.top - area.top, bottom: b.bottom - area.top,
          x: b.left + b.width / 2 - area.left, y: b.top + b.height / 2 - area.top,
        }]];
      }));
      function connect(from, to, kind, end) {
        const source = boxes[from], target = boxes[to];
        if (!source || !target) return null;
        let d;
        if (mobileMap.matches && (to === 'host' || to === 'store' || to === 'database')) {
          const elbow = (source.bottom + target.top) / 2;
          d = `M${source.x},${source.bottom} C${source.x},${elbow} ${target.x},${elbow} ${target.x},${target.top}`;
        } else if (from === 'host' && (to === 'database' || to === 'store')) {
          const beforeGate = (source.right + boxes.gate.left) / 2;
          d = `M${source.right},${source.y} C${beforeGate},${source.y} ${beforeGate},${target.y} ${boxes.gate.left},${target.y} H${target.left}`;
        } else {
          const elbow = (source.right + target.left) / 2;
          d = `M${source.right},${source.y} C${elbow},${source.y} ${elbow},${target.y} ${target.left},${target.y}`;
        }
        const path = document.createElementNS(svgNS, 'path');
        path.setAttribute('class', `wire ${kind}`);
        path.setAttribute('d', d);
        if (end) path.setAttribute('data-end', end);
        wires.append(path);
        return path;
      }
      for (const person of actors) if (!person.hidden) connect(person.dataset.member, 'host', person.dataset.presence === 'offline' ? 'unconfirmed' : '');
      for (const target of ['gate', 'database', 'store']) connect('host', target, 'unconfirmed');
      connect('gate', 'store', 'unconfirmed');
      for (const node of Object.values(mapNodes)) node.classList.remove('is-route');
      if (!selected) return;

      const end = selected.dataset.route;
      const route = [selected.dataset.origin, 'host'];
      route.push(end === 'database' || end === 'store' ? end : 'gate');
      if (end === 'published') route.push('store');
      for (const id of route) mapNodes[id].classList.add('is-route');
      const paths = route.slice(1).map((to, i) => connect(route[i], to, 'route', end)).filter(Boolean);
      if (!animate || !canMove() || !paths.length) return;

      const arc = paths.map((path) => ({ path, length: path.getTotalLength() }));
      const total = arc.reduce((sum, s) => sum + s.length, 0);
      const signal = document.createElementNS(svgNS, 'circle');
      signal.setAttribute('r', '4.4');
      signal.setAttribute('class', 'signal');
      signal.setAttribute('data-end', end);
      wires.append(signal);
      const start = performance.now();
      function pulse(now) {
        const t = Math.min(1, (now - start) / 690);
        const distance = total * (1 - (1 - t) ** 2);
        let offset = 0;
        for (const s of arc) {
          if (distance <= offset + s.length) {
            const point = s.path.getPointAtLength(distance - offset);
            signal.setAttribute('cx', point.x);
            signal.setAttribute('cy', point.y);
            break;
          }
          offset += s.length;
        }
        if (t < 1) signalFrame = requestAnimationFrame(pulse);
        else signal.remove();
      }
      signalFrame = requestAnimationFrame(pulse);
    }
    onMotion.push(() => drawMap());
    new ResizeObserver(() => drawMap()).observe(map);
    document.fonts?.ready.then(() => drawMap());
    updateMap(false);
  }

  // ---------- how it works: owner controls tilt ----------
  const tilt = $('[data-perspective]');
  if (tilt) {
    const resetTilt = () => { tilt.style.removeProperty('--tilt-x'); tilt.style.removeProperty('--tilt-y'); };
    tilt.addEventListener('pointermove', (event) => {
      if (!canMove() || !fine.matches) return;
      const box = tilt.getBoundingClientRect();
      const x = (event.clientX - box.left) / box.width - 0.5;
      const y = (event.clientY - box.top) / box.height - 0.5;
      tilt.style.setProperty('--tilt-x', `${Math.max(-5, Math.min(5, -y * 10))}deg`);
      tilt.style.setProperty('--tilt-y', `${Math.max(-6, Math.min(6, x * 12))}deg`);
    });
    tilt.addEventListener('pointerleave', resetTilt);
    onMotion.push(resetTilt);
  }

  // ---------- product: workspace preview ----------
  const workspace = $('[data-workspace]');
  if (workspace) {
    const choices = $$('[data-workspace-mode]', workspace);
    const result = $('.preview-result', workspace);
    const help = $('[data-join-help]', workspace);
    let mode = 'join';
    for (const choice of choices) choice.addEventListener('click', () => {
      mode = choice.dataset.workspaceMode;
      setPressed(choices, choice);
      for (const node of $$('[data-preview-label], [data-preview-value], [data-preview-submit]', workspace)) node.textContent = node.dataset[mode];
      help.hidden = mode !== 'join';
      result.hidden = true;
    });
    $('[data-preview-submit]', workspace).addEventListener('click', () => {
      result.hidden = false;
      result.textContent = workspace.dataset[mode];
    });
  }

  // ---------- product: film ----------
  const player = $('.film-player video');
  if (player) {
    const choices = $$('[data-film]');
    const link = $('[data-film-download]');
    const error = $('[data-film-error]');
    const source = $('source', player);
    const report = () => { error.hidden = false; };
    player.addEventListener('error', report);
    source.addEventListener('error', report);
    for (const choice of choices) choice.addEventListener('click', () => {
      if (choice.getAttribute('aria-pressed') === 'true') return;
      const path = link.dataset.filmBase + choice.dataset.film;
      player.pause();
      player.poster = path + '.webp';
      source.src = path + '.mp4';
      link.href = source.src;
      error.hidden = true;
      player.load();
      setPressed(choices, choice);
    });
  }

  setMotion();
  frame();
})();

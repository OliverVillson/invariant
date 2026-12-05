(() => {
  const root = document.documentElement;
  root.classList.add('js');

  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  const mobileMap = matchMedia('(max-width: 540px)');
  const motionButton = document.querySelector('.motion');
  let paused = false;
  let signalFrame = 0;

  const canMove = () => !reduce.matches && !paused;
  function setMotion() {
    motionButton.hidden = reduce.matches;
    motionButton.setAttribute('aria-pressed', String(paused));
    motionButton.textContent = paused ? document.body.dataset.resume : document.body.dataset.pause;
    root.classList.toggle('motion-paused', !canMove());
    if (!canMove()) { resetTilt(); drawMap(); }
  }
  motionButton.addEventListener('click', () => { paused = !paused; setMotion(); });
  reduce.addEventListener('change', setMotion);

  const mobileMenu = document.querySelector('.mobile-menu');
  const nav = document.querySelector('.primary');
  const locale = document.querySelector('.locale');
  const showMenu = (open) => {
    nav.classList.toggle('is-open', open);
    mobileMenu.setAttribute('aria-expanded', String(open));
  };
  mobileMenu.addEventListener('click', () => {
    locale.open = false;
    showMenu(mobileMenu.getAttribute('aria-expanded') !== 'true');
  });
  locale.addEventListener('toggle', () => { if (locale.open) showMenu(false); });
  nav.addEventListener('click', (event) => {
    if (event.target.closest('a')) showMenu(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (mobileMenu.getAttribute('aria-expanded') === 'true') {
      showMenu(false);
      mobileMenu.focus();
    } else if (locale.open) {
      locale.open = false;
      locale.querySelector('summary').focus();
    }
  });
  document.addEventListener('click', (event) => {
    if (!locale.contains(event.target)) locale.open = false;
  });

  const sections = [...nav.querySelectorAll('a[href^="#"]')].map((link) => ({
    link, section: document.getElementById(link.hash.slice(1)),
  }));
  let scrollFrame = 0;
  function setProgress() {
    scrollFrame = 0;
    const range = document.documentElement.scrollHeight - window.innerHeight;
    root.style.setProperty('--progress', range > 0 ? Math.max(0, Math.min(1, scrollY / range)) : 0);
    const current = sections.find(({ section }) => {
      const area = section.getBoundingClientRect();
      return area.top <= innerHeight * 0.38 && area.bottom > innerHeight * 0.38;
    });
    for (const { link } of sections) {
      if (current?.link === link) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  }
  function queueProgress() {
    if (!scrollFrame) scrollFrame = requestAnimationFrame(setProgress);
  }
  addEventListener('scroll', queueProgress, { passive: true });
  addEventListener('resize', queueProgress);

  const map = document.querySelector('[data-map]');
  const wires = map.querySelector('.map-wires');
  const mapNodes = Object.fromEntries([...map.querySelectorAll('[data-node]')].map((node) => [node.dataset.node, node]));
  const presenceChoices = [...document.querySelectorAll('[data-presence-choice]')];
  const streamChoices = [...document.querySelectorAll('[data-group]')];
  const actors = [...map.querySelectorAll('[data-member]')];
  const traces = [...document.querySelectorAll('[data-trace]')];
  const detail = document.querySelector('[data-trace-description]');
  const empty = document.querySelector('.trace-empty');
  const svgNS = 'http://www.w3.org/2000/svg';
  let presence = 'all';
  let stream = 'request';
  let actor = null;
  let selected = traces[0];
  const setPressed = (buttons, active) => {
    for (const button of buttons) button.setAttribute('aria-pressed', String(button === active));
  };
  function updateMap(animate) {
    for (const member of actors) {
      member.hidden = presence !== 'all' && member.dataset.presence !== presence;
      member.setAttribute('aria-pressed', String(member.dataset.member === actor));
    }
    const visible = traces.filter((row) => {
      const member = mapNodes[row.dataset.origin];
      row.hidden = row.dataset.trace !== stream || member.hidden || (actor && actor !== row.dataset.origin);
      return !row.hidden;
    });
    if (!visible.includes(selected)) selected = visible[0];
    setPressed(traces, selected);
    detail.hidden = !selected;
    detail.textContent = selected?.dataset.detail ?? '';
    empty.hidden = Boolean(selected);
    drawMap(animate);
  }
  for (const button of presenceChoices) {
    button.addEventListener('click', () => {
      presence = button.dataset.presenceChoice;
      actor = null;
      selected = null;
      setPressed(presenceChoices, button);
      updateMap(true);
    });
  }
  for (const button of streamChoices) {
    button.addEventListener('click', () => {
      stream = button.dataset.group;
      selected = null;
      setPressed(streamChoices, button);
      updateMap(true);
    });
  }
  for (const member of actors) {
    member.addEventListener('click', () => {
      if (actor === member.dataset.member) {
        actor = null;
      } else {
        actor = member.dataset.member;
        const own = traces.find((trace) => trace.dataset.origin === actor && trace.dataset.trace === stream);
        if (!own) {
          const possible = traces.find((trace) => trace.dataset.origin === actor);
          if (possible) stream = possible.dataset.trace;
          setPressed(streamChoices, streamChoices.find((button) => button.dataset.group === stream));
        }
      }
      selected = null;
      updateMap(true);
    });
  }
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
        left: b.left - area.left, right: b.right - area.left,
        top: b.top - area.top, bottom: b.bottom - area.top,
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
    for (const person of actors) {
      if (!person.hidden) connect(person.dataset.member, 'host', person.dataset.presence === 'offline' ? 'unconfirmed' : '');
    }
    for (const target of ['gate', 'database', 'store']) connect('host', target, 'unconfirmed');
    connect('gate', 'store', 'unconfirmed');
    for (const node of Object.values(mapNodes)) node.classList.remove('is-route');
    if (!selected) return;

    const end = selected.dataset.route;
    const route = [selected.dataset.origin, 'host'];
    if (end === 'database' || end === 'store') route.push(end);
    else route.push('gate');
    if (end === 'published') route.push('store');
    for (const id of route) mapNodes[id].classList.add('is-route');
    const paths = route.slice(1).map((to, i) => connect(route[i], to, 'route', end)).filter(Boolean);
    if (!animate || !canMove() || !paths.length) return;

    const arc = paths.map((path) => ({ path, length: path.getTotalLength() }));
    const total = arc.reduce((sum, segment) => sum + segment.length, 0);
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
      for (const segment of arc) {
        if (distance <= offset + segment.length) {
          const point = segment.path.getPointAtLength(distance - offset);
          signal.setAttribute('cx', point.x);
          signal.setAttribute('cy', point.y);
          break;
        }
        offset += segment.length;
      }
      if (t < 1) signalFrame = requestAnimationFrame(pulse);
      else signal.remove();
    }
    signalFrame = requestAnimationFrame(pulse);
  }
  new ResizeObserver(() => drawMap()).observe(map);
  document.fonts?.ready.then(() => drawMap());
  updateMap(false);

  const tilt = document.querySelector('[data-perspective]');
  function resetTilt() {
    tilt.style.removeProperty('--tilt-x');
    tilt.style.removeProperty('--tilt-y');
  }
  tilt.addEventListener('pointermove', (event) => {
    if (!canMove() || !fine.matches) return;
    const box = tilt.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - 0.5;
    const y = (event.clientY - box.top) / box.height - 0.5;
    tilt.style.setProperty('--tilt-x', `${Math.max(-5, Math.min(5, -y * 10))}deg`);
    tilt.style.setProperty('--tilt-y', `${Math.max(-6, Math.min(6, x * 12))}deg`);
  });
  tilt.addEventListener('pointerleave', resetTilt);
  setMotion();
  setProgress();

  const workspace = document.querySelector('[data-workspace]');
  const accessChoices = [...workspace.querySelectorAll('[data-workspace-mode]')];
  const accessResult = workspace.querySelector('.preview-result');
  const accessHelp = workspace.querySelector('[data-join-help]');
  const accessSubmit = workspace.querySelector('[data-preview-submit]');
  let accessMode = 'join';
  for (const choice of accessChoices) {
    choice.addEventListener('click', () => {
      accessMode = choice.dataset.workspaceMode;
      setPressed(accessChoices, choice);
      for (const node of workspace.querySelectorAll('[data-preview-label], [data-preview-value], [data-preview-submit]')) {
        node.textContent = node.dataset[accessMode];
      }
      accessHelp.hidden = accessMode !== 'join';
      accessResult.hidden = true;
    });
  }
  accessSubmit.addEventListener('click', () => {
    accessResult.hidden = false;
    accessResult.textContent = workspace.dataset[accessMode];
  });

  const player = document.querySelector('video');
  const filmChoices = [...document.querySelectorAll('[data-film]')];
  const filmLink = document.querySelector('[data-film-download]');
  const filmError = document.querySelector('[data-film-error]');
  const filmSource = player.querySelector('source');
  function reportPlaybackError() { filmError.hidden = false; }
  player.addEventListener('error', reportPlaybackError);
  filmSource.addEventListener('error', reportPlaybackError);
  for (const choice of filmChoices) {
    choice.addEventListener('click', () => {
      if (choice.getAttribute('aria-pressed') === 'true') return;
      const path = `assets/film/invariant-${choice.dataset.film}`;
      player.pause();
      player.poster = path + '.webp';
      filmSource.src = path + '.mp4';
      filmLink.href = filmSource.src;
      filmError.hidden = true;
      player.load();
      setPressed(filmChoices, choice);
    });
  }
})();

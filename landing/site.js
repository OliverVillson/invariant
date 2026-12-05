(() => {
  const root = document.documentElement;
  root.classList.add("js");
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const finePointer = matchMedia("(hover: hover) and (pointer: fine)");
  const menu = document.querySelector(".menu-toggle");
  const nav = document.querySelector("#primary-nav");

  function showMenu(open) {
    nav?.classList.toggle("open", open);
    menu?.setAttribute("aria-expanded", String(open));
  }
  menu?.addEventListener("click", () => showMenu(menu.getAttribute("aria-expanded") !== "true"));
  nav?.addEventListener("click", (event) => {
    if (event.target.closest("a")) showMenu(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu?.getAttribute("aria-expanded") === "true") {
      showMenu(false);
      menu.focus();
    }
  });

  const hero = document.querySelector(".hero");
  const motionButton = document.querySelector(".motion-button");
  const scenes = [...document.querySelectorAll("[data-scene-choice]")];
  const images = [...document.querySelectorAll("[data-image]")];
  const depth = document.querySelector(".depth-object");
  let paused = false;
  let heroVisible = true;

  function applyMotion() {
    const stopped = paused || motion.matches;
    root.classList.toggle("motion-paused", stopped);
    hero?.classList.toggle("is-moving", !stopped && heroVisible);
    if (motionButton) {
      motionButton.textContent = stopped ? "Reprendre le mouvement" : "Mettre le mouvement en pause";
      motionButton.hidden = motion.matches;
      motionButton.style.display = motion.matches ? "none" : "";
    }
    if (stopped && depth) depth.style.transform = "";
  }

  scenes.forEach((button) => button.addEventListener("click", () => {
    const scene = button.dataset.sceneChoice;
    if (!hero || hero.dataset.scene === scene) return;
    hero.dataset.scene = scene;
    scenes.forEach((choice) => choice.setAttribute("aria-pressed", String(choice === button)));
    images.forEach((image) => image.classList.toggle("is-current", image.dataset.image === scene));
  }));
  motionButton?.addEventListener("click", () => {
    paused = !paused;
    applyMotion();
    renderGraph();
  });

  if ("IntersectionObserver" in window) {
    const reveals = new IntersectionObserver((entries, observer) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        if (!motion.matches && !paused) {
          entry.target.animate(
            [{ opacity: .68, transform: "translateY(17px)" }, { opacity: 1, transform: "translateY(0)" }],
            { duration: 540, easing: "cubic-bezier(.23,1,.32,1)" }
          );
        }
        observer.unobserve(entry.target);
      });
    }, { threshold: .12 });
    document.querySelectorAll("[data-reveal]").forEach((item) => reveals.observe(item));
    if (hero) new IntersectionObserver(([entry]) => {
      heroVisible = entry.isIntersecting;
      applyMotion();
    }).observe(hero);
  }

  const steps = [...document.querySelectorAll("[data-step]")];
  const tabs = [...document.querySelectorAll("[data-tab]")];
  const panels = [...document.querySelectorAll("[data-panel]")];
  const sectionLinks = [...(nav?.querySelectorAll('a[href^="#"]') ?? [])]
    .map((link) => ({ link, section: document.getElementById(link.hash.slice(1)) }))
    .filter(({ section }) => section);
  const stage = document.querySelector(".demo-stage");
  const graph = document.querySelector("[data-graph]");
  const canvas = graph?.querySelector("canvas");
  const context = canvas?.getContext("2d");
  const outcomes = [...document.querySelectorAll("[data-outcome-choice]")];
  const decisions = {
    allow: { gate: "Autorisé", store: "Publié", note: "La modification autorisée atteint le dossier partagé.", color: "#2047bf" },
    review: { gate: "En revue", store: "En attente", note: "La modification reste retenue. Un responsable peut l’examiner.", color: "#93600f" },
    block: { gate: "Refusé", store: "Non publié", note: "Le changement s’arrête au contrôle et reste local.", color: "#a53451" },
  };
  let active;
  let scrollLock = 0;
  let frame = 0;
  let pulse = 0;

  function activate(key) {
    if (key === active) return;
    active = key;
    panels.forEach((panel) => { panel.hidden = panel.dataset.panel !== key; });
    tabs.forEach((tab) => tab.setAttribute("aria-pressed", String(tab.dataset.tab === key)));
    steps.forEach((step) => step.classList.toggle("is-active", step.dataset.step === key));
    const selected = panels.find((panel) => !panel.hidden);
    if (selected && !paused && !motion.matches) {
      selected.animate([{ opacity: .68 }, { opacity: 1 }], { duration: 230, easing: "ease-out" });
    }
    if (key === "manager") renderGraph();
  }

  tabs.forEach((tab) => tab.addEventListener("click", () => {
    scrollLock = performance.now() + 850;
    activate(tab.dataset.tab);
    steps.find((step) => step.dataset.step === tab.dataset.tab)?.scrollIntoView({
      block: "start", behavior: motion.matches || paused ? "instant" : "smooth",
    });
  }));
  const inputs = [...document.querySelectorAll("[data-setup]")];
  inputs.forEach((button) => button.addEventListener("click", () => {
    const join = button.dataset.setup === "join";
    inputs.forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
    document.querySelector("[data-setup-label]").textContent = join ? "Invitation d’équipe" : "Nom de l’espace";
    document.querySelector("[data-setup-example]").textContent = join ? "Exemple d’invitation HTTPS" : "Design Ops";
  }));

  function geometry() {
    if (!canvas || !context || !graph || !graph.clientWidth) return null;
    const box = graph.getBoundingClientRect();
    const ratio = Math.min(2, devicePixelRatio || 1);
    const points = {};
    for (const node of graph.querySelectorAll("[data-node]")) {
      const bounds = node.getBoundingClientRect();
      points[node.dataset.node] = {
        left: bounds.left - box.left, right: bounds.right - box.left,
        y: bounds.top - box.top + bounds.height / 2,
      };
    }
    const width = Math.round(box.width * ratio);
    const height = Math.round(box.height * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    return { points, box };
  }

  function renderGraph(progress = null, scene = geometry()) {
    if (!scene || !context || !graph) return;
    const { points, box } = scene;
    const outcome = graph.dataset.outcome;
    const color = decisions[outcome].color;
    context.clearRect(0, 0, box.width, box.height);
    function link(from, to, ink, dashed) {
      const start = points[from], end = points[to];
      const middle = (start.right + end.left) / 2;
      context.beginPath();
      context.moveTo(start.right, start.y);
      context.bezierCurveTo(middle, start.y, middle, end.y, end.left, end.y);
      context.lineWidth = dashed ? 1 : 1.65;
      context.setLineDash(dashed ? [3, 5] : []);
      context.strokeStyle = ink;
      context.stroke();
    }
    link("offline", "gate", "#8097bc", true);
    link("source", "gate", color, false);
    link("gate", "store", outcome === "allow" ? color : "#8097bc", outcome !== "allow");
    if (progress === null) return;
    const begin = progress < .56 || outcome !== "allow";
    const t = begin ? Math.min(1, progress / (outcome === "allow" ? .56 : 1)) : (progress - .56) / .44;
    const from = points[begin ? "source" : "gate"], to = points[begin ? "gate" : "store"];
    const y = from.y + (to.y - from.y) * (t * t * (3 - 2 * t));
    context.beginPath();
    context.arc(from.right + (to.left - from.right) * t, y, 3, 0, Math.PI * 2);
    context.fillStyle = color;
    context.fill();
  }

  outcomes.forEach((button) => button.addEventListener("click", () => {
    const key = button.dataset.outcomeChoice;
    const decision = decisions[key];
    graph.dataset.outcome = key;
    outcomes.forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
    graph.querySelector("[data-gate]").textContent = decision.gate;
    graph.querySelector("[data-store]").textContent = decision.store;
    document.querySelector("[data-graph-note]").textContent = decision.note;
    cancelAnimationFrame(pulse);
    if (motion.matches || paused) {
      renderGraph();
      return;
    }
    const scene = geometry();
    const start = performance.now();
    function travel(time) {
      if (motion.matches || paused || active !== "manager") return renderGraph();
      const progress = Math.min(1, (time - start) / 590);
      renderGraph(progress < 1 ? progress : null, scene);
      if (progress < 1) pulse = requestAnimationFrame(travel);
    }
    pulse = requestAnimationFrame(travel);
  }));

  function viewportUpdate() {
    frame = 0;
    const section = sectionLinks.filter(({ section: item }) => item.getBoundingClientRect().top <= innerHeight * .42).at(-1)?.section;
    sectionLinks.forEach(({ link, section: item }) => {
      if (item === section) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
    if (steps.length && performance.now() >= scrollLock) {
      const first = steps[0].getBoundingClientRect();
      const last = steps.at(-1).getBoundingClientRect();
      const compact = innerWidth <= 820 && innerHeight > 550;
      const stageBottom = stage?.getBoundingClientRect().bottom ?? 0;
      const trigger = compact ? Math.max(innerHeight * .62, stageBottom + 55) : innerHeight * .56;
      if (first.top <= trigger && last.bottom > 54) {
        const visible = steps.filter((step) => step.getBoundingClientRect().top <= trigger);
        activate((visible.at(-1) ?? steps[0]).dataset.step);
      }
    }
    if (depth && !motion.matches && !paused) {
      const b = depth.parentElement.getBoundingClientRect();
      if (b.bottom >= 0 && b.top <= innerHeight) {
        const progress = Math.max(-1, Math.min(1, (innerHeight / 2 - b.top) / innerHeight));
        depth.style.transform = `rotateX(${47 + progress * 12}deg) rotateY(${-16 + progress * 27}deg) rotateZ(${-28 + progress * 10}deg)`;
      }
    }
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(viewportUpdate);
  }

  if (depth && finePointer.matches) {
    depth.parentElement.parentElement.addEventListener("pointermove", (event) => {
      if (paused || motion.matches) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width - .5;
      const y = (event.clientY - rect.top) / rect.height - .5;
      depth.style.transform = `rotateX(${47 - y * 30}deg) rotateY(${-16 + x * 40}deg) rotateZ(-28deg)`;
    });
    depth.parentElement.parentElement.addEventListener("pointerleave", schedule);
  }

  if ("ResizeObserver" in window && graph) new ResizeObserver(() => renderGraph()).observe(graph);
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", () => { schedule(); renderGraph(); });
  motion.addEventListener("change", () => {
    if (motion.matches) {
      document.querySelectorAll("[data-reveal], [data-panel]")
        .forEach((item) => item.getAnimations().forEach((animation) => animation.cancel()));
    }
    applyMotion();
    renderGraph();
    schedule();
  });
  applyMotion();
  activate("setup");
  schedule();
})();

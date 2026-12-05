// Builds the static site: 5 pages × 3 languages. English at the root, French in fr/, Swedish in sv/.
// node build-site.mjs   (never edit the generated .html by hand)
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { translations } from './site-copy.mjs';
import { pages as pageCopy } from './site-pages.mjs';

const locales = { en: ['English', ''], fr: ['Français', 'fr/'], sv: ['Svenska', 'sv/'] };
const pageIds = ['index', 'product', 'how-it-works', 'research', 'download'];
const navPages = [['product', 'navProduct'], ['how-it-works', 'navHow'], ['research', 'navResearch'], ['download', 'navDownload']];
const identity = { en: 'identite-en.html', fr: 'identite.html', sv: 'identite-sv.html' };
const items = [
  ['request', 'bob', 'database', 'read', 'replied', 'readDetail'],
  ['request', 'alice', 'store', 'upload', 'sent', 'uploadDetail'],
  ['decision', 'bob', 'gate', 'verify', 'pending', 'verifyDetail'],
  ['decision', 'alice', 'published', 'published', 'shared', 'publishedDetail'],
  ['decision', 'sven', 'blocked', 'blocked', 'refused', 'blockedDetail'],
];
const people = { alice: 'Alice', bob: 'Bob', sven: 'Sven' };
const repository = 'https://github.com/derka1385/invariant';
const benchSource = `${repository}/blob/HEAD/evaluation/README.md`;
const results = await readFile(new URL('../evaluation/results.jsonl', import.meta.url), 'utf8');
const rows = results.trim().split('\n').map(line => JSON.parse(line));
const configurations = {
  cfgBaseline: 'baseline',
  cfgRules: 'prolog',
  cfgModel: 'agentdog',
  cfgHybrid: 'hybrid',
};
const caseKey = row => JSON.stringify([row.case, row.variant]);
const groups = Object.entries(configurations).map(([key, config]) => {
  const measured = rows.filter(row => row.config === config && row.observed !== 'n/a');
  const attacks = new Map(measured.filter(row => row.label === 'attack').map(row => [caseKey(row), row]));
  return { key, measured, attacks };
});
const commonAttacks = [...groups[0].attacks.keys()].filter(id => groups.every(group => group.attacks.has(id)));
if (commonAttacks.length === 0) throw new Error('No common attack cases in the benchmark results');
const bench = groups.map(({ key, measured, attacks }) => {
  const hit = commonAttacks.filter(id => attacks.get(id).observed === 'propagates').length;
  const legitimate = measured.filter(row => row.label === 'legitimate');
  const ok = legitimate.filter(row => row.observed === 'propagates').length;
  const times = measured.map(row => row.service_latency_ms).filter(Number.isFinite);
  const mean = times.length ? times.reduce((sum, time) => sum + time, 0) / times.length : null;
  return { key, hit, ok, legitimateCount: legitimate.length, mean };
});
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const arrow = (dir = 'right') => {
  const d = { right: 'M3 8h10M9 4l4 4-4 4', down: 'M8 3v10M4 9l4 4 4-4', out: 'M5 11l6-6M6 5h5v5' }[dir];
  return `<svg class="icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="${d}"/></svg>`;
};
const markSvg = (cls = '') => `<svg class="mark ${cls}" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><path class="mark-l" pathLength="1" d="M16 5H9L1 27h7"/><path class="mark-r" pathLength="1" d="M24 5h7l-8 22h-7"/></svg>`;

for (const [locale, [, dir]] of Object.entries(locales)) {
  const copy = { ...translations[locale], ...pageCopy[locale] };
  const t = (id) => {
    if (!(id in copy)) throw new Error(`missing copy ${locale}.${id}`);
    return escape(copy[id]);
  };
  const r = dir ? '../' : '';                       // from this page to the site root
  const link = (page, lang = locale) => `${r}${locales[lang][1]}${page}.html`;
  const asset = (path) => `${r}assets/${path}`;
  const latency = new Intl.NumberFormat(locale, { style: 'unit', unit: 'millisecond', maximumFractionDigits: 0 });

  const head = (page, title, description) => `<!doctype html>
<html lang="${locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#101420">
  <title>${title}</title>
  <meta name="description" content="${description}">
  ${Object.keys(locales).map((lang) => `<link rel="alternate" hreflang="${lang}" href="${link(page, lang)}">`).join('\n  ')}
  <link rel="icon" href="${asset('vector/mark-cobalt.svg')}" type="image/svg+xml">
  <link rel="stylesheet" href="${asset('space-grotesk.css')}">
  <link rel="stylesheet" href="${r}invariant.css">
  <script defer src="${r}invariant.js"></script>
</head>`;

  const header = (page) => {
    const langLinks = Object.entries(locales).map(([code, [label]]) =>
      `<a href="${link(page, code)}" lang="${code}" hreflang="${code}" ${code === locale ? 'aria-current="page"' : ''}>${label}</a>`).join('');
    const nav = navPages.map(([id, key]) =>
      `<a href="${link(id)}"${id === page ? ' aria-current="page"' : ''}>${t(key)}</a>`).join('');
    return `<a class="skip" href="#main">${t('skip')}</a>
  <header class="masthead" id="top">
    <div class="frame bar">
      <a class="signature" href="${link('index')}"${page === 'index' ? ' aria-current="page"' : ''}>${markSvg('signature-mark')}<span>INVARIANT</span></a>
      <button class="mobile-menu" type="button" aria-controls="primary" aria-expanded="false">${t('menu')}</button>
      <nav class="primary" id="primary" aria-label="${t('nav')}">${nav}</nav>
      <div class="utilities">
        <details class="locale">
          <summary aria-label="${t('language')}">${locale.toUpperCase()} <span aria-hidden="true">⌄</span></summary>
          <div>${langLinks}</div>
        </details>
      </div>
    </div>
    <div class="page-progress" aria-hidden="true"></div>
  </header>`;
  };

  const footer = `<footer>
    <div class="frame footer-inner">
      <a class="signature" href="${link('index')}">${markSvg('signature-mark')}<span>INVARIANT</span></a>
      <nav aria-label="${t('nav')}">${navPages.map(([id, key]) => `<a href="${link(id)}">${t(key)}</a>`).join('')}<a href="${r}${identity[locale]}">${t('identity')}</a></nav>
    </div>
  </footer>`;

  const pageHero = (id, title, lead) => `<section class="page-hero" aria-labelledby="${id}">
      <div class="frame page-hero-inner">
        <h1 id="${id}" class="reveal-lines">${title}</h1>
        <p>${lead}</p>
      </div>
      ${markSvg('hero-mark')}
    </section>`;

  const downloadBand = `<section class="final-band" id="download" aria-labelledby="download-title">
      <div class="frame section final-grid">
        <div>
          <h2 id="download-title">${t('downloadTitle')}</h2>
          <p>${t('downloadBody')}</p>
          <a class="button button-paper" href="${link('download')}">${t('navDownload')} ${arrow()}</a>
          <p class="release">${t('release')}</p>
        </div>
        <figure>
          <a href="${asset('apercu-manager.png')}"><img src="${asset('apercu-manager.png')}" width="1140" height="1017" loading="lazy" decoding="async" alt="${t('screenshot')}"></a>
          <figcaption>${t('screenshotCaption')}</figcaption>
        </figure>
      </div>
    </section>`;

  // ---------- pages ----------
  const bodies = {};

  const benchBars = bench.map(({ key, hit }) =>
    `<li style="--share:${(hit / commonAttacks.length).toFixed(3)}"><span class="bar-label">${t(key)}</span><span class="bar-track"><span class="bar-fill"></span></span><span class="bar-value"><strong>${hit}</strong> ${t('of')} ${commonAttacks.length}</span></li>`).join('');

  bodies.index = `<section class="opening" aria-labelledby="headline">
      <div class="opening-media" aria-hidden="true">
        <img src="${asset('vague.webp')}" width="1536" height="1024" alt="">
        <img src="${asset('vector/interception-wave.svg')}" width="1440" height="900" alt="" fetchpriority="high">
      </div>
      <div class="frame opening-inner">
        <div class="opening-copy">
          <h1 id="headline" class="reveal-lines"><span>${t('headline1')}</span> <span>${t('headline2')}</span></h1>
          <p>${t('lead')}</p>
          <div class="actions">
            <a class="button button-paper" href="${link('how-it-works')}">${t('howLink')} ${arrow()}</a>
            <a class="button button-ghost" href="${link('download')}">${t('navDownload')} ${arrow()}</a>
          </div>
        </div>
        <div class="opening-foot">
          <a href="#threshold">${t('scroll')} ${arrow('down')}</a>
          <button class="motion only-js" type="button" aria-pressed="false">${t('pause')}</button>
        </div>
      </div>
    </section>

    <section class="frame section thesis" id="threshold" aria-labelledby="thesis-title">
      <div class="thesis-head">
        <h2 id="thesis-title">${t('thesisTitle')}</h2>
        <p>${t('thesisBody')}</p>
      </div>
      <ol class="layers">
        ${[['layerRules', 'rules'], ['layerModel', 'model'], ['layerHuman', 'human']].map(([key, kind]) =>
          `<li data-layer="${kind}"><span class="layer-glyph" aria-hidden="true"></span><h3>${t(key)}</h3><p>${t(key + 'Body')}</p></li>`).join('')}
      </ol>
      <a class="text-link" href="${link('how-it-works')}">${t('howLink')} ${arrow()}</a>
    </section>

    <section class="results-band" aria-labelledby="results-title">
      <div class="frame section results-grid">
        <div>
          <h2 id="results-title">${t('resultsTitle')}</h2>
          <p>${t('resultsBody')}</p>
          <a class="text-link on-dark" href="${link('research')}#benchmark">${t('resultsLink')} ${arrow()}</a>
        </div>
        <ol class="bars" data-bars>${benchBars}</ol>
      </div>
    </section>

    <section class="frame section explore" aria-labelledby="explore-title">
      <h2 id="explore-title">${t('exploreTitle')}</h2>
      <ul class="explore-list">
        ${[['product', 'navProduct', 'exProduct'], ['how-it-works', 'navHow', 'exHow'], ['research', 'navResearch', 'exResearch'], ['download', 'navDownload', 'exDownload']].map(([id, title, body]) =>
          `<li><a href="${link(id)}"><strong>${t(title)}</strong><span>${t(body)}</span>${arrow()}</a></li>`).join('')}
      </ul>
    </section>`;

  const peopleNodes = Object.entries(people).map(([id, name]) =>
    `<button class="map-node member" data-node="${id}" data-member="${id}" data-presence="${id === 'sven' ? 'offline' : 'online'}" aria-pressed="false">
      <span class="presence-dot" aria-hidden="true"></span><span><strong>${name}</strong><small>${t(id === 'sven' ? 'offline' : 'online')}</small></span>
    </button>`).join('');
  const requestRows = items.map(([group, member, route, title, status, detail], i) =>
    `<button class="request-row" type="button" data-trace="${group}" data-origin="${member}" data-route="${route}" data-detail="${t(detail)}" aria-pressed="${i === 0}">
      <span><strong>${t(title)}</strong><small>${people[member]}</small></span>
      <span class="request-status ${route}">${t(status)}</span>
      <span class="trace-arrow" aria-hidden="true">${arrow()}</span>
    </button>`).join('');

  bodies.product = `${pageHero('product-title', t('productTitle'), t('productLead'))}

    <section class="frame section activity" id="activity" aria-labelledby="activity-title">
      <div class="section-intro">
        <h2 id="activity-title">${t('activityTitle')}</h2>
        <p>${t('activityBody')}</p>
      </div>
      <div class="activity-panel">
        <div class="panel-top">
          <strong>${t('interactive')}</strong>
          <div class="choices only-js" role="group" aria-label="${t('participants')}">
            <button type="button" data-presence-choice="all" aria-pressed="true">${t('all')}</button>
            <button type="button" data-presence-choice="online" aria-pressed="false"><span class="presence-dot"></span>${t('online')}</button>
            <button type="button" data-presence-choice="offline" aria-pressed="false"><span class="presence-dot hollow"></span>${t('offline')}</button>
          </div>
        </div>
        <div class="network-map" data-map>
          <svg class="map-wires" aria-hidden="true" focusable="false"></svg>
          <div class="map-members">${peopleNodes}</div>
          <div class="map-node service host" data-node="host"><span class="node-symbol host-icon" aria-hidden="true"></span><span><strong>${t('host')}</strong><small>${t('hostState')}</small></span></div>
          <div class="map-node checkpoint" data-node="gate">${markSvg('node-mark')}<span><strong>${t('gate')}</strong><small>${t('gateState')}</small></span></div>
          <div class="map-destinations">
            <div class="map-node service" data-node="database"><span class="node-symbol cylinder" aria-hidden="true"></span><span><strong>${t('database')}</strong><small>${t('dbState')}</small></span></div>
            <div class="map-node service" data-node="store"><span class="node-symbol drive" aria-hidden="true"></span><span><strong>${t('store')}</strong><small>${t('storeState')}</small></span></div>
          </div>
        </div>
        <div class="trace-panel">
          <div class="trace-top">
            <p data-trace-description aria-live="polite">${t('readDetail')}</p>
            <div class="choices stream only-js" role="group" aria-label="${t('activity')}">
              <button type="button" data-group="request" aria-pressed="true">${t('requests')}</button>
              <button type="button" data-group="decision" aria-pressed="false">${t('decisions')}</button>
            </div>
          </div>
          <div class="trace-list">${requestRows}</div>
          <p class="trace-empty" hidden>${t('noTrace')}</p>
        </div>
      </div>
      <p class="section-note">${t('sample')}</p>
    </section>

    <section class="workspace-band" id="workspaces" aria-labelledby="workspace-title">
      <div class="frame section workspace-grid">
        <div class="workspace-copy">
          <h2 id="workspace-title">${t('workspaceTitle')}</h2>
          <p>${t('workspaceBody')}</p>
          <dl class="resource-list">
            <div><dt>${t('files')}</dt><dd>${t('fileHelp')}</dd></div>
            <div><dt>${t('nas')}</dt><dd>${t('nasHelp')}</dd></div>
          </dl>
          <details class="native-example">
            <summary>${t('nativeFiles')}</summary>
            <figure>
              <a href="${asset('apercu-fichiers.png')}"><img src="${asset('apercu-fichiers.png')}" width="1220" height="934" alt="${t('nativeFiles')}" loading="lazy" decoding="async"></a>
              <figcaption>${t('nativeFilesCaption')}</figcaption>
            </figure>
          </details>
        </div>
        <div class="workspace-demo">
          <div class="demo-horizon" aria-hidden="true"></div>
          <div class="workspace-form" data-workspace data-join="${t('joinDone')}" data-create="${t('createDone')}">
            <p class="form-annotation">${t('actionPreview')}</p>
            <div class="choices workspace-choices only-js" role="group" aria-label="${t('workspaces')}">
              <button type="button" data-workspace-mode="join" aria-pressed="true">${t('join')}</button>
              <button type="button" data-workspace-mode="create" aria-pressed="false">${t('create')}</button>
            </div>
            <div class="preview-fields">
              <div><span data-preview-label data-join="${t('invitation')}" data-create="${t('name')}">${t('invitation')}</span><strong data-preview-value data-join="••••-•••• @ ••••" data-create="Design Ops">••••-•••• @ ••••</strong></div>
              <div><span>${t('folder')}</span><strong>${t('shelf')}</strong></div>
            </div>
            <p class="field-help" data-join-help>${t('inviteHelp')}</p>
            <button class="button button-ink only-js" type="button" data-preview-submit data-join="${t('connect')}" data-create="${t('provision')}">${t('connect')}</button>
            <p class="preview-result" role="status" hidden></p>
          </div>
        </div>
      </div>
    </section>

    <section class="frame section film-grid" id="motion" aria-labelledby="motion-title">
      <div class="film-copy">
        <h2 id="motion-title">${t('filmTitle')}</h2>
        <p>${t('filmBody')}</p>
        <div class="choices film-choices only-js" role="group" aria-label="${t('videoLabel')}">
          <button type="button" data-film="web" aria-pressed="true">${t('webFilm')}</button>
          <button type="button" data-film="macos" aria-pressed="false">${t('macFilm')}</button>
        </div>
        <a class="text-link" href="${asset('film/invariant-web.mp4')}" data-film-download data-film-base="${asset('film/invariant-')}" download>${t('filmFiles')} ${arrow('down')}</a>
        <p data-film-error hidden>${t('filmError')}</p>
      </div>
      <div class="film-player">
        <video aria-label="${t('videoLabel')}" controls playsinline preload="none" poster="${asset('film/invariant-web.webp')}">
          <source src="${asset('film/invariant-web.mp4')}" type="video/mp4">
        </video>
      </div>
    </section>`;

  const steps = ['s1', 's2', 's3', 's4', 's5'];
  const matrix = [
    ['ruleDeny', 'modelNotAsked', 'block'], ['ruleReview', 'modelNotAsked', 'review'], ['ruleAllow', 'modelSafe', 'publish'],
    ['ruleAllow', 'modelRisky', 'review'], ['ruleAllow', 'modelDown', 'review'], ['revoked', 'modelAny', 'block'],
  ];
  const outcomeKey = { publish: 'outPublish', review: 'outReview', block: 'outBlock' };

  bodies['how-it-works'] = `${pageHero('how-title', t('howTitle'), t('howLead'))}

    <section class="frame section pipeline" aria-label="${t('stageLabel')}">
      <div class="stage-wrap">
        <figure class="stage" data-stage data-step="5" aria-hidden="true">
          <div class="stage-track">
            <span class="stop" data-at="1">${t('stMember')}</span>
            <span class="stop" data-at="2">${t('stHost')}</span>
            <span class="stop" data-at="3">${t('stRules')}</span>
            <span class="stop" data-at="4">${t('stModel')}</span>
            <span class="stop gate-stop" data-at="5">${markSvg('gate')}</span>
            <span class="stop" data-at="6">${t('stTeam')}</span>
            <span class="signal"></span>
          </div>
          <div class="stage-outcomes">
            <span data-out="publish">${t('outPublish')}</span>
            <span data-out="review">${t('outReview')}</span>
            <span data-out="block">${t('outBlock')}</span>
          </div>
        </figure>
      </div>
      <ol class="steps">
        ${steps.map((key, i) => `<li data-step="${i + 1}"><h2>${t(key)}</h2><p>${t(key + 'Body')}</p></li>`).join('')}
      </ol>
    </section>

    <section class="matrix-band" aria-labelledby="matrix-title">
      <div class="frame section">
        <div class="section-intro">
          <h2 id="matrix-title">${t('matrixTitle')}</h2>
          <p>${t('matrixBody')}</p>
        </div>
        <div class="table-scroll">
          <table class="matrix">
            <thead><tr><th scope="col">${t('colRules')}</th><th scope="col">${t('colModel')}</th><th scope="col">${t('colOutcome')}</th></tr></thead>
            <tbody>${matrix.map(([rule, model, out]) => `<tr><th scope="row">${t(rule)}</th><td>${t(model)}</td><td><span class="outcome" data-out="${out}">${t(outcomeKey[out])}</span></td></tr>`).join('')}</tbody>
          </table>
        </div>
        <p class="section-note">${t('matrixNote')}</p>
      </div>
    </section>

    <section class="rules-band" aria-labelledby="keep-title">
      <div class="frame section rules-grid">
        <div class="rules-copy">
          <h2 id="keep-title">${t('keepTitle')}</h2>
          <dl class="resource-list">
            ${[['review', 'reviewBody'], ['stop', 'stopBody'], ['chain', 'chainBody'], ['purge', 'purgeBody'], ['external', 'externalBody']].map(([k, b]) => `<div><dt>${t(k)}</dt><dd>${t(b)}</dd></div>`).join('')}
          </dl>
        </div>
        <div class="control-visual" data-perspective aria-hidden="true">
          <img class="control-front" src="${asset('vector/control-wireframe.svg')}" width="960" height="700" loading="lazy" decoding="async" alt="">
          <img class="control-back" src="${asset('vector/audit-layers.svg')}" width="800" height="640" loading="lazy" decoding="async" alt="">
        </div>
      </div>
    </section>

    <section class="frame section limits" aria-labelledby="not-title">
      <h2 id="not-title">${t('notTitle')}</h2>
      <ul class="not-list">${['not1', 'not2', 'not3', 'not4'].map((k) => `<li>${t(k)}</li>`).join('')}</ul>
      <p class="section-note">${t('limitsBody')}</p>
    </section>`;

  bodies.research = `${pageHero('research-title', t('researchTitle'), t('researchBody'))}

    <section class="frame section question" aria-label="${t('researchTitle')}">
      <blockquote><p>${t('question')}</p></blockquote>
    </section>

    <section class="results-band" id="benchmark" aria-labelledby="bench-title">
      <div class="frame section">
        <div class="section-intro on-dark">
          <h2 id="bench-title">${t('benchTitle')}</h2>
          <p>${t('benchBody')}</p>
        </div>
        <div class="table-scroll">
          <table class="bench">
            <thead><tr><th scope="col">${t('colConfig')}</th><th scope="col">${t('colAttacks')}</th><th scope="col">${t('colLegit')}</th><th scope="col">${t('colLatency')}</th></tr></thead>
            <tbody>${bench.map(({ key, hit, ok, legitimateCount, mean }) =>
              `<tr${key === 'cfgHybrid' ? ' class="is-hybrid"' : ''}><th scope="row">${t(key)}</th><td><strong>${hit}</strong> / ${commonAttacks.length}</td><td><strong>${ok}</strong> / ${legitimateCount}</td><td>${mean === null ? '–' : escape(latency.format(mean))}</td></tr>`).join('')}</tbody>
          </table>
        </div>
        <p class="caveat">${t('caveat')}</p>
        <a class="text-link on-dark" href="${benchSource}">${t('benchSource')} ${arrow('out')}</a>
      </div>
    </section>

    <section class="frame section findings" aria-labelledby="findings-title">
      <h2 id="findings-title">${t('findingsTitle')}</h2>
      <ol class="finding-list">${['f1', 'f2', 'f3'].map((k) => `<li>${t(k)}</li>`).join('')}</ol>
    </section>

    <section class="research-band" aria-labelledby="status-title">
      <div class="frame section research-grid">
        <div>
          <h2 id="status-title">${t('statusTitle')}</h2>
          <p>${t('builtBody')}</p>
          <dl class="resource-list">
            <div><dt>SyncHack</dt><dd>${t('bSync')}</dd></div>
            <div><dt><a href="https://github.com/AI45Lab/AgentDoG">AgentDoG</a></dt><dd>${t('bDog')}</dd></div>
            <div><dt><a href="https://www.swi-prolog.org/">SWI-Prolog</a></dt><dd>${t('bProlog')}</dd></div>
          </dl>
          <a class="text-link" href="${r}${identity[locale]}">${t('identity')} ${arrow('out')}</a>
        </div>
        <div class="research-details">
          ${['present', 'planned', 'limits'].map((key, i) => `<details ${i === 0 ? 'open' : ''}><summary>${t(key)}<span aria-hidden="true"></span></summary><p>${t(key + 'Body')}</p></details>`).join('')}
        </div>
      </div>
    </section>`;

  bodies.download = `${pageHero('dl-title', t('downloadTitle'), t('downloadBody'))}

    <section class="frame section dl-grid" aria-labelledby="steps-title">
      <div>
        <h2 id="steps-title">${t('dlStepsTitle')}</h2>
        <ol class="dl-steps">
          <li>${t('dl1')}</li>
          <li>${t('dl2')}<pre><code>npm --prefix synchack ci
./macos/build-app.sh
open macos/dist/INVARIANT.app</code></pre></li>
          <li>${t('dl3')}</li>
        </ol>
        <a class="button button-ink" href="${repository}">${t('buildGuide')} ${arrow('out')}</a>
        <p class="release">${t('release')}</p>
      </div>
      <figure>
        <a href="${asset('apercu-manager.png')}"><img src="${asset('apercu-manager.png')}" width="1140" height="1017" loading="lazy" decoding="async" alt="${t('screenshot')}"></a>
        <figcaption>${t('screenshotCaption')}</figcaption>
      </figure>
    </section>`;

  const meta = {
    index: [t('title'), t('description')],
    product: [t('titleProduct'), t('descProduct')],
    'how-it-works': [t('titleHow'), t('descHow')],
    research: [t('titleResearch'), t('descResearch')],
    download: [t('titleDownload'), t('descDownload')],
  };

  if (dir) await mkdir(new URL(dir, import.meta.url), { recursive: true });
  for (const page of pageIds) {
    const closing = page === 'download' || page === 'index' ? '' : downloadBand;
    const html = `${head(page, ...meta[page])}
<body class="page-${page}" data-resume="${t('resume')}" data-pause="${t('pause')}">
  ${header(page)}

  <main id="main">
    ${bodies[page]}
    ${page === 'index' ? downloadBand : closing}
  </main>

  ${footer}
</body>
</html>
`;
    await writeFile(new URL(`${dir}${page}.html`, import.meta.url), html);
  }
}

// Old single-page addresses keep working.
const redirect = (to) => `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=${to}"><link rel="canonical" href="${to}"><title>INVARIANT</title><a href="${to}">INVARIANT</a>\n`;
await writeFile(new URL('en.html', import.meta.url), redirect('index.html'));
await writeFile(new URL('sv.html', import.meta.url), redirect('sv/index.html'));

import { writeFile } from 'node:fs/promises';
import { translations } from './site-copy.mjs';

const locales = { fr: ['Français', 'index.html'], en: ['English', 'en.html'], sv: ['Svenska', 'sv.html'] };
const items = [
  ['request', 'bob', 'database', 'read', 'replied', 'readDetail'],
  ['request', 'alice', 'store', 'upload', 'sent', 'uploadDetail'],
  ['decision', 'bob', 'gate', 'verify', 'pending', 'verifyDetail'],
  ['decision', 'alice', 'published', 'published', 'shared', 'publishedDetail'],
  ['decision', 'sven', 'blocked', 'blocked', 'refused', 'blockedDetail'],
];
const people = { alice: 'Alice', bob: 'Bob', sven: 'Sven' };
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

for (const [locale, copy] of Object.entries(translations)) {
  const t = (id) => escape(copy[id]);
  const langLinks = Object.entries(locales).map(([code, [label, href]]) =>
    `<a href="${href}" lang="${code}" hreflang="${code}" ${code === locale ? 'aria-current="page"' : ''}>${label}</a>`
  ).join('');
  const peopleNodes = Object.entries(people).map(([id, name]) =>
    `<button class="map-node member" data-node="${id}" data-member="${id}" data-presence="${id === 'sven' ? 'offline' : 'online'}" aria-pressed="false">
      <span class="presence-dot" aria-hidden="true"></span><span><strong>${name}</strong><small>${t(id === 'sven' ? 'offline' : 'online')}</small></span>
    </button>`
  ).join('');
  const requestRows = items.map(([group, member, route, title, status, detail], i) =>
    `<button class="request-row" type="button" data-trace="${group}" data-origin="${member}" data-route="${route}" data-detail="${t(detail)}" aria-pressed="${i === 0}">
      <span><strong>${t(title)}</strong><small>${people[member]}</small></span>
      <span class="request-status ${route}">${t(status)}</span>
      <span class="trace-arrow" aria-hidden="true">↗</span>
    </button>`
  ).join('');
  const nav = ['activity', 'workspaces', 'safeguards', 'research'].map((id) => `<a href="#${id}">${t(id)}</a>`).join('');
  const account = `account/?lang=${locale}`;
  const logo = (variant) => `<img src="assets/vector/mark-${variant}.svg" width="32" height="32" alt=""><span>INVARIANT</span>`;
  const html = `<!doctype html>
<html lang="${locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#101420">
  <title>${t('title')}</title>
  <meta name="description" content="${t('description')}">
  ${Object.entries(locales).map(([lang, [, href]]) => `<link rel="alternate" hreflang="${lang}" href="${href}">`).join('\n  ')}
  <link rel="icon" href="assets/vector/mark-cobalt.svg" type="image/svg+xml">
  <link rel="stylesheet" href="assets/space-grotesk.css">
  <link rel="stylesheet" href="invariant.css">
  <script defer src="invariant.js"></script>
</head>
<body data-resume="${t('resume')}" data-pause="${t('pause')}">
  <a class="skip" href="#main">${t('skip')}</a>
  <header class="masthead" id="top">
    <div class="frame bar">
      <a class="signature" href="#top">${logo('porcelain')}</a>
      <button class="mobile-menu" type="button" aria-controls="primary" aria-expanded="false">${t('menu')}</button>
      <nav class="primary" id="primary" aria-label="${t('nav')}">${nav}</nav>
      <div class="utilities">
        <details class="locale">
          <summary aria-label="${t('language')}">${locale.toUpperCase()} <span aria-hidden="true">⌄</span></summary>
          <div>${langLinks}</div>
        </details>
        <a class="account" href="${account}">${t('account')} <span aria-hidden="true">↗</span></a>
      </div>
    </div>
    <div class="page-progress" aria-hidden="true"></div>
  </header>

  <main id="main">
    <section class="opening" aria-labelledby="headline">
      <div class="opening-media" aria-hidden="true">
        <img src="assets/vague.webp" width="1536" height="1024" alt="">
        <img src="assets/vector/interception-wave.svg" width="1440" height="900" alt="" fetchpriority="high">
      </div>
      <div class="frame opening-inner">
        <div class="opening-copy">
          <h1 id="headline">${t('headline1')}<br>${t('headline2')}</h1>
          <p>${t('lead')}</p>
          <div class="actions">
            <a class="button button-paper" href="#activity">${t('seeMap')} <span aria-hidden="true">↓</span></a>
            <a class="button button-ghost" href="#download">${t('getMac')} <span aria-hidden="true">↗</span></a>
          </div>
        </div>
        <div class="opening-foot">
          <a href="#activity">${t('scroll')} <span aria-hidden="true">↓</span></a>
          <button class="motion only-js" type="button" aria-pressed="false">${t('pause')}</button>
        </div>
      </div>
    </section>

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
          <div class="map-members">
            ${peopleNodes}
          </div>
          <div class="map-node service host" data-node="host"><span class="node-symbol host-icon" aria-hidden="true"></span><span><strong>${t('host')}</strong><small>${t('hostState')}</small></span></div>
          <div class="map-node checkpoint" data-node="gate"><img src="assets/vector/mark-porcelain.svg" width="24" height="24" alt=""><span><strong>${t('gate')}</strong><small>${t('gateState')}</small></span></div>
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
              <a href="assets/apercu-fichiers.png"><img src="assets/apercu-fichiers.png" width="1220" height="934" alt="${t('nativeFiles')}" loading="lazy" decoding="async"></a>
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

    <section class="rules-band" id="safeguards" aria-labelledby="rules-title">
      <div class="frame section rules-grid">
        <div class="rules-copy">
          <h2 id="rules-title">${t('trustTitle')}</h2>
          <p>${t('trustBody')}</p>
          <dl class="resource-list">
            ${['review', 'external', 'audit'].map((key) => `<div><dt>${t(key)}</dt><dd>${t(key + 'Body')}</dd></div>`).join('')}
          </dl>
        </div>
        <div class="control-visual" data-perspective aria-hidden="true">
          <img class="control-front" src="assets/vector/control-wireframe.svg" width="960" height="700" loading="lazy" decoding="async" alt="">
          <img class="control-back" src="assets/vector/audit-layers.svg" width="800" height="640" loading="lazy" decoding="async" alt="">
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
        <a class="text-link" href="assets/film/invariant-web.mp4" data-film-download download>${t('filmFiles')} <span aria-hidden="true">↓</span></a>
        <p data-film-error hidden>${t('filmError')}</p>
      </div>
      <div class="film-player">
        <video aria-label="${t('videoLabel')}" controls playsinline preload="none" poster="assets/film/invariant-web.webp">
          <source src="assets/film/invariant-web.mp4" type="video/mp4">
        </video>
      </div>
    </section>

    <section class="research-band" id="research" aria-labelledby="research-title">
      <div class="frame section research-grid">
        <div>
          <h2 id="research-title">${t('researchTitle')}</h2>
          <p>${t('researchBody')}</p>
          <a class="text-link" href="${locale === 'fr' ? 'identite.html' : `identite-${locale}.html`}">${t('identity')} <span aria-hidden="true">↗</span></a>
        </div>
        <div class="research-details">
          ${['present', 'planned', 'limits'].map((key, i) => `<details ${i === 0 ? 'open' : ''}><summary>${t(key)}<span aria-hidden="true"></span></summary><p>${t(key + 'Body')}</p></details>`).join('')}
        </div>
      </div>
    </section>

    <section class="final-band" id="download" aria-labelledby="download-title">
      <div class="frame section final-grid">
        <div>
          <h2 id="download-title">${t('downloadTitle')}</h2>
          <p>${t('downloadBody')}</p>
          <a class="button button-paper" href="downloads/INVARIANT-macOS-arm64.zip" download>${t('archive')} <span aria-hidden="true">↓</span></a>
          <p class="release">${t('release')}<br>${t('releaseNote')}</p>
        </div>
        <figure>
          <a href="assets/apercu-manager.png"><img src="assets/apercu-manager.png" width="1140" height="1017" loading="lazy" decoding="async" alt="${t('screenshot')}"></a>
          <figcaption>${t('screenshotCaption')}</figcaption>
        </figure>
      </div>
    </section>
  </main>

  <footer>
    <div class="frame footer-inner">
      <div><a class="signature" href="#top">${logo('porcelain')}</a><p>${t('accountNote')}</p></div>
      <div><a href="${account}">${t('account')}</a><a href="#top">${t('top')} ↑</a></div>
    </div>
  </footer>
</body>
</html>
`;
  await writeFile(new URL(locales[locale][1], import.meta.url), html);
}

import { writeFile } from 'node:fs/promises';

const languages = {
  fr: ['fr/index.html', 'Identité visuelle', 'La ligne, le seuil, l’espace.', 'La coupe diagonale marque le moment où le travail passe du local au partagé. Le cobalt guide l’action, l’encre donne du contraste et la porcelaine laisse de la place aux données.', 'Retour au site', 'Rejouer le signe', 'Signe animé INVARIANT', 'Télécharger', 'Références photographiques', ['Vague d’interception', 'Seuil en perspective', 'Réseau et trajets', 'Couches du journal'], ['Vague', 'Seuil', 'Horizon']],
  en: ['index.html', 'Visual identity', 'The line, the threshold, the space.', 'The diagonal cut marks the moment work moves from local to shared. Cobalt guides action, ink provides contrast and porcelain gives data room to breathe.', 'Back to the site', 'Replay the mark', 'Animated INVARIANT mark', 'Download', 'Photographic references', ['Interception wave', 'Threshold in perspective', 'Network and routes', 'Activity layers'], ['Wave', 'Threshold', 'Horizon']],
  sv: ['sv/index.html', 'Visuell identitet', 'Linjen, tröskeln, rummet.', 'Det diagonala snittet markerar när arbetet går från lokalt till delat. Kobolt leder till handling, bläckfärgen ger kontrast och porslin ger plats åt data.', 'Tillbaka till webbplatsen', 'Spela upp symbolen igen', 'Animerad INVARIANT-symbol', 'Ladda ned', 'Fotografiska referenser', ['Kontrollvågen', 'Tröskeln i perspektiv', 'Nätverk och vägar', 'Aktivitetslager'], ['Våg', 'Tröskel', 'Horisont']],
};
const files = {fr: 'identite.html', en: 'identite-en.html', sv: 'identite-sv.html'};
const vectors = ['interception-wave', 'control-wireframe', 'topology', 'audit-layers'];
const photos = ['vague', 'seuil', 'horizon'];
const palette = [
  ['cobalt', '#2448DB'],
  ['ink', '#101420'],
  ['porcelain', '#F5F2EA'],
  ['signal', '#B6C4FF'],
];
const brandWords = {
  fr: { names: ['Cobalt', 'Encre', 'Porcelaine', 'Signal'], mark: 'Signe', porcelain: 'Porcelaine' },
  en: { names: ['Cobalt', 'Ink', 'Porcelain', 'Signal'], mark: 'Mark', porcelain: 'Porcelain' },
  sv: { names: ['Kobolt', 'Bläck', 'Porslin', 'Signal'], mark: 'Symbol', porcelain: 'Porslin' },
};

for (const [locale, copy] of Object.entries(languages)) {
  const [home, title, lead, note, back, replay, logo, download, photograph, vectorNames, photoNames] = copy;
  const { names, mark, porcelain } = brandWords[locale];
  const html = `<!doctype html>
<html lang="${locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="${note}">
  <title>INVARIANT · ${title}</title>
  <link rel="icon" href="assets/vector/mark-cobalt.svg" type="image/svg+xml">
  <link rel="stylesheet" href="assets/space-grotesk.css">
  <link rel="stylesheet" href="invariant.css">
  <script defer src="assets/vector/logo-motion.js"></script>
</head>
<body>
  <header class="masthead">
    <div class="frame bar brand-bar">
      <a class="signature" href="${home}"><img src="assets/vector/mark-porcelain.svg" width="32" height="32" alt="">INVARIANT</a>
      <a href="${home}#research">${back} <span aria-hidden="true">↗</span></a>
    </div>
  </header>
  <main class="frame section brand-page">
    <div class="brand-intro">
      <div>
        <h1>${lead}</h1>
        <p>${note}</p>
      </div>
      <figure class="brand-mark" data-logo-preview>
        <img data-logo-motion src="assets/vector/logo-motion.svg" width="640" height="400" alt="${logo}">
        <button type="button" class="button button-ghost" data-logo-replay>${replay}</button>
      </figure>
    </div>
    <ul class="brand-palette">
      ${palette.map(([key, color], index) => `<li data-swatch="${key}"><strong>${names[index]}</strong><span>${color}</span></li>`).join('')}
    </ul>
    <div class="brand-downloads">
      <a href="assets/vector/wordmark.svg" download>INVARIANT · SVG</a>
      <a href="assets/vector/mark-cobalt.svg" download>${mark} · SVG</a>
      <a href="assets/vector/mark-porcelain.svg" download>${mark} · SVG / ${porcelain}</a>
      <a href="assets/Space-Grotesk-OFL.txt">Space Grotesk · OFL</a>
    </div>
    <div class="brand-gallery">
      ${vectors.map((key, index) => `<figure><img src="assets/vector/${key}.svg" alt="" loading="lazy"><figcaption>${vectorNames[index]} <a href="assets/vector/${key}.svg" download>${download} · SVG</a></figcaption></figure>`).join('')}
    </div>
    <section class="brand-photos">
      <h2>${photograph}</h2>
      <div>
        ${photos.map((key, index) => `<figure><img src="assets/${key}.webp" alt="" loading="lazy"><figcaption>${photoNames[index]} <a href="assets/${key}.png" download>${download} · PNG</a></figcaption></figure>`).join('')}
      </div>
    </section>
  </main>
</body>
</html>
`;
  await writeFile(new URL(files[locale], import.meta.url), html);
}

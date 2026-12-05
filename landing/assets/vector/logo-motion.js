const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

for (const preview of document.querySelectorAll('[data-logo-preview]')) {
  const image = preview.querySelector('img[data-logo-motion]');
  const replay = preview.querySelector('button[data-logo-replay]');
  if (!image || !replay) continue;

  const asset = new URL(image.src);
  let runs = 0;
  const updateAvailability = () => { replay.hidden = reducedMotion.matches; };
  updateAvailability();
  reducedMotion.addEventListener('change', updateAvailability);

  replay.addEventListener('click', () => {
    if (reducedMotion.matches) return;
    asset.searchParams.set('play', String(++runs));
    image.src = asset.href;
  });
}

const header = document.querySelector('header');
const toggle = header.querySelector('.menu-toggle');
const menu = header.querySelector('nav');

function setMenu(open) {
  toggle.setAttribute('aria-expanded', String(open));
  menu.classList.toggle('expanded', open);
}

toggle.hidden = false;
header.classList.add('has-menu');
toggle.addEventListener('click', () => setMenu(!menu.classList.contains('expanded')));
document.addEventListener('click', event => {
  if (!toggle.contains(event.target)) setMenu(false);
});
header.addEventListener('focusout', event => {
  if (!header.contains(event.relatedTarget)) setMenu(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu.classList.contains('expanded')) {
    setMenu(false);
    toggle.focus();
  }
});

// Open the linked treatment even on a repeat visit to the same fragment.
const point = document.querySelector('.point');
if (point) {
  const treatment = document.querySelector(point.hash);
  point.addEventListener('click', () => { treatment.open = true; });
  function revealTreatment() {
    if (location.hash === point.hash) treatment.open = true;
  }
  revealTreatment();
  window.addEventListener('hashchange', revealTreatment);
}

const viewer = document.querySelector('dialog');
if (viewer && viewer.showModal) {
  const certificates = [...document.querySelectorAll('.gallery a')];
  const image = viewer.querySelector('img');
  const caption = viewer.querySelector('#caption');
  const [previous, next] = viewer.querySelectorAll('.controls button');
  let current = 0;

  function show(index) {
    current = (index + certificates.length) % certificates.length;
    const certificate = certificates[current];
    image.src = certificate.href;
    caption.href = certificate.href;
    caption.textContent = certificate.textContent.trim() + ' ↗';
  }

  certificates.forEach((link, index) => {
    link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      show(index);
      viewer.showModal();
    });
  });
  previous.addEventListener('click', () => show(current - 1));
  next.addEventListener('click', () => show(current + 1));
  viewer.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft') show(current - 1);
    if (event.key === 'ArrowRight') show(current + 1);
  });
  viewer.addEventListener('click', event => {
    if (event.target === viewer) viewer.close();
  });
}

// A locally opened HTML file cannot share a calendar without the server.
if (location.protocol === 'file:') {
  for (const link of document.querySelectorAll('a[href="booking.html"],a[href="doctor.html"]')) {
    link.href = 'http://127.0.0.1:3030/' + link.getAttribute('href');
  }
}

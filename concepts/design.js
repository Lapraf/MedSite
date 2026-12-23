(() => {
  const root = document.getElementById('ortho-concepts');
  const shapes = {
    cross:'<path fill="currentColor" stroke="none" d="M8 3q0-2 2-2h4q2 0 2 2v5h5q2 0 2 2v4q0 2-2 2h-5v5q0 2-2 2h-4q-2 0-2-2v-5H3q-2 0-2-2v-4q0-2 2-2h5Z"/><path stroke="white" d="M3 12h5l2-4 3 8 2-4h6"/>',
    sun:'<g stroke-width="1.15"><circle cx="12" cy="12" r="4"/>'+Array.from({length:16},(_,n)=>'<path transform="rotate('+n*22.5+' 12 12)" d="M12 1v5"/>').join('')+'</g>',
    motion:'<path fill="currentColor" stroke="none" d="M-3 20 6 4h5L2 20zm8 0 9-16h5l-9 16zm8 0 9-16h5l-9 16z"/>',
    arrow:'<path d="M3 12h18m-7-7 7 7-7 7"/>',
    up:'<path d="M5 19 19 5M6 5h13v13"/>',
    plus:'<path d="M12 4v16M4 12h16"/>',
    close:'<path d="M5 5l14 14M19 5 5 19"/>',
    pin:'<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.85"/>',
    calendar:'<rect x="3" y="4.5" width="18" height="17" rx="3"/><path d="M8 2v5m8-5v5M3 10h18m-13 5 3 3 5-5"/>',
    award:'<circle cx="12" cy="9" r="7"/><path d="m9 9 2 2 4-4M7.5 14.5 6 22l6-3 6 3-1.5-7.5"/>'
  };
  function icon(name) {
    return '<svg aria-hidden="true" viewBox="'+(name==='motion'?'-4 0 32 24':'0 0 24 24')+'" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'+shapes[name]+'</svg>';
  }
  root.querySelectorAll('[data-symbol]').forEach(el => el.innerHTML = icon(el.dataset.symbol));
  const views = {
    bio:['Олег Вікторович Голомовзий','Лікар ортопед-травматолог вищої категорії. Працюю за фахом з 2002 року. З 2007 року спеціалізуюся на артроскопії в Київській обласній клінічній лікарні.','study','practice','visit'],
    study:['Освіта та досвід','У 2001 році закінчив із відзнакою Львівський державний медичний університет ім. Данила Галицького. У 2002 році здобув спеціалізацію з ортопедії та травматології в Києві. У 2007 році стажувався з артроскопії в Будапешті. З 2011 року маю вищу кваліфікаційну категорію.','practice','visit'],
    practice:['Напрями лікування','Діагностика, консервативне лікування та операції на суглобах і сухожиллях.','trauma','scope','tendons','visit'],
    trauma:['Травми суглобів','Лікування пошкоджень суглобів та їхніх наслідків, зокрема обмеження рухливості після травм.','scope','visit'],
    scope:['Артроскопія','Артроскопічні операції на колінному, плечовому, кульшовому, ліктьовому та гомілковостопному суглобах.','bio','visit'],
    tendons:['Ушкодження сухожиль','Консервативне та оперативне лікування ушкоджень сухожиль, зокрема малоінвазивні втручання.','bio','visit'],
    visit:['Адреса прийому','Київ, вул. Загорівська, 1','bio','practice']
  };
  const colors = ['#115ed5','#30634e','#cefd53'];
  const radii = [12,50,3];
  root.querySelectorAll('.med').forEach((site,index) => {
    const dialog = document.createElement('dialog');
    const label = 'med-title-'+index;
    dialog.setAttribute('aria-labelledby',label);
    site.append(dialog);
    site.addEventListener('click', event => {
      if (event.target.closest('.close') || event.target === dialog) return dialog.close();
      const button = event.target.closest('[data-view]');
      if (!button) return;
      const [title,description,...links] = views[button.dataset.view];
      dialog.innerHTML = '<button class="close" aria-label="Закрити">'+icon('close')+'</button>'+
        '<h2 id="'+label+'">'+title+'</h2><p>'+description+'</p>'+
        links.map(id => '<button class="item" data-view="'+id+'">'+views[id][0]+icon('up')+'</button>').join('');
      if (!dialog.open) dialog.showModal();
      dialog.querySelector('.close').focus();
    });
    const state = {accent:colors[index],size:100,radius:radii[index]};
    function render() {
      site.style.setProperty('--accent',state.accent);
      site.style.setProperty('--scale',state.size/100);
      site.style.setProperty('--round',state.radius+'px');
    }
    render();
    if (globalThis.Tweak) {
      const tweak = new Tweak({container:site, onChange:render});
      tweak.addColorPicker(state,'accent',{label:'Акцентний колір',reference:'--accent'});
      tweak.addSlider(state,'size',{label:'Розмір заголовка',min:90,max:105,unit:'%'});
      tweak.addSlider(state,'radius',{label:'Заокруглення кнопок',min:0,max:50,unit:'px'});
    }
  });
})();

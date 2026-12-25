/* İlk boyama: kayıtlı/otomatik temayı JS yüklenmeden uygula (geceleri beyaz parlamayı önler) */
(function(){try{var p=JSON.parse(localStorage.getItem('varak.prefs')||'{}')||{},t=p.theme||'auto';
if(t==='auto')t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'cream';
document.body.dataset.theme=t;if(p.bw===true||p.bwAutoOnOpen===true)document.documentElement.classList.add('bw');}catch(e){}})();

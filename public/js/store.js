(function(){
  var B=document.body.dataset.base||'', CSRF=document.body.dataset.csrf||'';var T=window.KP_T||{added:'Added',copied:'Copied!',free:'Free'};var BN='০১২৩৪৫৬৭৮৯';function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}function fmt(n){var s=Number(n).toLocaleString('en-IN');return T.bn?s.replace(/\d/g,function(d){return BN[d]}):s}
  function $(s,r){return (r||document).querySelector(s)} function $$(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))}
  // live search
  var live=$('[data-live]');
  if(live){var box=live.parentNode.querySelector('.results'),t;live.addEventListener('input',function(){clearTimeout(t);var q=live.value.trim();if(q.length<2){box.style.display='none';return}
    t=setTimeout(function(){fetch(B+'/api/search?q='+encodeURIComponent(q)).then(function(r){return r.json()}).then(function(list){box.innerHTML=list.map(function(p){return '<a href="'+esc(p.url)+'"><img src="'+esc(p.img)+'" alt="" loading="lazy"><span><b>'+esc(p.name)+'</b><br><small>'+esc(p.price)+'</small></span></a>'}).join('')||'<div style="padding:12px">No results</div>';box.style.display='block'})},250)});
    document.addEventListener('click',function(e){if(!live.parentNode.contains(e.target))box.style.display='none'})}
  var st=$('[data-search-toggle]');if(st)st.addEventListener('click',function(e){e.preventDefault();$('.search').classList.toggle('open')});
  // add to cart via AJAX on cards
  $$('form[data-add]').forEach(function(f){f.addEventListener('submit',function(e){e.preventDefault();var fd=new URLSearchParams(new FormData(f));
    fetch(f.action,{method:'POST',body:fd,headers:{'Accept':'application/json','Content-Type':'application/x-www-form-urlencoded'}}).then(function(r){if(r.redirected){location.href=r.url;return null}return r.json()}).then(function(d){if(!d)return;$$('[data-cart-count]').forEach(function(c){c.textContent=fmt(d.count)});var b=f.querySelector('button');var o=b.textContent;b.textContent=T.added;setTimeout(function(){b.textContent=o},1400);if(window.fbq)fbq('track','AddToCart',{content_ids:[fd.get('pid')],content_type:'product',currency:'BDT'})})})});
  $$('[data-atc]').forEach(function(b){b.addEventListener('click',function(){if(window.gtag)gtag('event','add_to_cart',{currency:'BDT',value:(window.KP_PRODUCT||{}).value,items:[{item_id:b.dataset.atc}]});if(window.fbq)fbq('track','AddToCart',{content_ids:[b.dataset.atc],content_type:'product',value:(window.KP_PRODUCT||{}).value,currency:'BDT'});if(window.ttq)ttq.track('AddToCart',{content_id:b.dataset.atc})})});
  // qty buttons
  $$('[data-q]').forEach(function(b){b.addEventListener('click',function(){var i=b.parentNode.querySelector('input');i.value=Math.max(1,(parseInt(i.value)||1)+parseInt(b.dataset.q))})});
  // gallery
  $$('[data-thumb]').forEach(function(t){t.addEventListener('click',function(){var m=$('#mainImg');m.removeAttribute('srcset');m.src=t.dataset.full||t.src;$$('[data-thumb]').forEach(function(x){x.classList.remove('on')});t.classList.add('on')})});
  // variant price
  $$('input[data-vprice]').forEach(function(r){r.addEventListener('change',function(){if(r.dataset.vprice&&$('[data-price]'))$('[data-price]').textContent=r.dataset.vprice})});
  // countdown
  $$('[data-countdown]').forEach(function(el){var end=new Date(el.dataset.countdown).getTime();var s=el.querySelectorAll('span');function tick(){var d=Math.max(0,end-Date.now());var v=[Math.floor(d/864e5),Math.floor(d/36e5)%24,Math.floor(d/6e4)%60,Math.floor(d/1e3)%60];var l=['d','h','m','s'];for(var i=0;i<4;i++)s[i].textContent=String(v[i]).padStart(2,'0')+l[i]}tick();setInterval(tick,1000)});
  // slider
  $$('[data-slider]').forEach(function(sl){var slides=$$('.slide',sl),dots=$$('.dots button',sl),cur=0,timer=null,sp=+sl.dataset.speed||5000;if(slides.length<2)return;
    function go(n){slides[cur].classList.remove('on');slides[cur].setAttribute('aria-hidden','true');slides[cur].tabIndex=-1;dots[cur]&&dots[cur].classList.remove('on');cur=(n+slides.length)%slides.length;slides[cur].classList.add('on');slides[cur].removeAttribute('aria-hidden');slides[cur].removeAttribute('tabindex');dots[cur]&&dots[cur].classList.add('on');var im=slides[(cur+1)%slides.length].querySelector('img');if(im)im.loading='eager'}
    function play(){stop();if(!matchMedia('(prefers-reduced-motion: reduce)').matches)timer=setInterval(function(){go(cur+1)},sp)}function stop(){if(timer)clearInterval(timer);timer=null}
    dots.forEach(function(d,i){d.addEventListener('click',function(){go(i);play()})});
    var pv=sl.querySelector('.prev'),nx=sl.querySelector('.next');pv&&pv.addEventListener('click',function(e){e.preventDefault();go(cur-1);play()});nx&&nx.addEventListener('click',function(e){e.preventDefault();go(cur+1);play()});
    var x0=null,moved=false;sl.addEventListener('touchstart',function(e){x0=e.touches[0].clientX;moved=false;stop()},{passive:true});sl.addEventListener('touchmove',function(e){if(x0!==null&&Math.abs(e.touches[0].clientX-x0)>10)moved=true},{passive:true});
    sl.addEventListener('touchend',function(e){if(x0===null)return;var dx=e.changedTouches[0].clientX-x0;if(Math.abs(dx)>40)go(cur+(dx<0?1:-1));x0=null;play()});
    sl.addEventListener('click',function(e){if(moved){e.preventDefault();moved=false}},true);
    sl.addEventListener('mouseenter',stop);sl.addEventListener('mouseleave',play);document.addEventListener('visibilitychange',function(){document.hidden?stop():play()});play()});
  // category product carousels
  $$('[data-scroll]').forEach(function(b){b.addEventListener('click',function(){var row=b.closest('.wrap').querySelector('[data-carousel]');if(row)row.scrollBy({left:(+b.dataset.scroll)*row.clientWidth*0.85,behavior:'smooth'})})});
  // auto-submit selects (sort, qty)
  $$('[data-autosubmit]').forEach(function(el){el.addEventListener('change',function(){el.form.submit()})});
  // lite YouTube: load the player only when tapped
  $$('a.yt[data-yt]').forEach(function(a){a.addEventListener('click',function(e){e.preventDefault();var f=document.createElement('iframe');f.src='https://www.youtube-nocookie.com/embed/'+encodeURIComponent(a.dataset.yt)+'?autoplay=1&rel=0';f.allow='accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture';f.allowFullscreen=true;f.title='Video';a.replaceWith(f)})});
  // copy link
  $$('[data-copy]').forEach(function(a){a.addEventListener('click',function(e){e.preventDefault();navigator.clipboard&&navigator.clipboard.writeText(a.dataset.copy);a.textContent=T.copied})});
  // recently viewed
  try{var key='kp_recent_'+location.host+B;var list=JSON.parse(localStorage.getItem(key)||'[]');var P=window.KP_PRODUCT;
    if(P){var g=$('[data-recent-grid]');var others=list.filter(function(x){return x.id!==P.id}).slice(0,4);if(g&&others.length){g.innerHTML=others.map(function(x){return '<a class="card" href="'+esc(x.url)+'"><div class="img"><img src="'+esc(x.img)+'" alt="" loading="lazy"></div><div class="body"><h3>'+esc(x.name)+'</h3><div class="price"><b>'+x.price+'</b></div></div></a>'}).join('');$('[data-recent]').style.display='block'}
      list=[{id:P.id,name:P.name,url:P.url,img:P.img,price:P.price}].concat(others).slice(0,8);localStorage.setItem(key,JSON.stringify(list))}}catch(e){}
  // checkout: totals, trx field, abandoned capture, otp
  var cf=$('#checkoutForm');
  if(cf&&window.KP_CHECKOUT){var K=window.KP_CHECKOUT;function upd(){var z=cf.querySelector('input[name=zone]:checked');var fee=z?parseFloat(z.dataset.fee):0;if(K.free>0&&K.subtotal-K.discount>=K.free)fee=0;$('[data-fee-show]').textContent=fee?'৳'+fmt(fee):T.free;$('[data-total]').textContent='৳'+fmt(K.subtotal-K.discount+fee);
      var pm=cf.querySelector('input[name=payment]:checked');var trx=$('[data-trx]');if(trx&&pm&&pm.value!=='cod')trx.style.display='';}
    $$('input[name=zone],input[name=payment]',cf).forEach(function(i){i.addEventListener('change',upd)});upd();
    var ph=$('[data-capture]');if(ph)ph.addEventListener('blur',function(){if(ph.value.replace(/\D/g,'').length>=11){fetch(B+'/cart/capture',{method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':CSRF},body:JSON.stringify({phone:ph.value,name:cf.name.value,address:cf.address?cf.address.value:''})})}});
    var os=$('[data-otp-send]'),ov=$('[data-otp-verify]'),om=$('[data-otp-msg]');
    if(os){os.addEventListener('click',function(){fetch(B+'/checkout/otp',{method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':CSRF},body:JSON.stringify({phone:ph.value})}).then(function(r){return r.json()}).then(function(d){om.textContent=d.ok?('Code sent.'+(d.dev?' (test code '+d.dev+')':'')):(d.msg||'Could not send')})});
      ov.addEventListener('click',function(){fetch(B+'/checkout/otp',{method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':CSRF},body:JSON.stringify({phone:ph.value,code:$('[data-otp-code]').value})}).then(function(r){return r.json()}).then(function(d){om.textContent=d.verified?'Number verified':(d.msg||'Wrong code');om.style.color=d.verified?'#15803d':'#b91c1c'})})}
  }
  if('serviceWorker' in navigator&&B.indexOf('/preview')!==0){navigator.serviceWorker.register(B+'/sw.js',{scope:B+'/'}).catch(function(){})}
})();
/* district chosen at checkout -> pick inside/outside delivery automatically */
document.addEventListener('bdloc', function (e) {
  var z = document.querySelector('[data-auto-zone]'); if (!z || !e.detail || !e.detail.district) return;
  var city = String(z.dataset.autoZone || 'Dhaka').toLowerCase(), d = e.detail.district.toLowerCase();
  var inside = d === city || city.indexOf(d) >= 0;
  var r = z.querySelector('input[value=' + (inside ? 'inside' : 'outside') + ']');
  if (r && !r.checked) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
});
// ---------------- page builder sections ----------------
(function(){
  function $$(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))}
  var B=document.body.dataset.base||'', CSRF=document.body.dataset.csrf||'', EDIT=!!document.querySelector('.kbw');
  document.documentElement.classList.add('js');
  // package filters: category tabs + series sidebar (works on the home page and the services list)
  $$('[data-pk]').forEach(function(box){
    var st={cat:'',series:''};
    function apply(){var n=0;$$('[data-cat][data-series],.pk-row,.pk-col',box).forEach(function(el){if(el.tagName==='BUTTON')return;var ok=(!st.cat||el.dataset.cat===st.cat)&&(!st.series||el.dataset.series===st.series);el.classList.toggle('pk-hide',!ok);if(ok)n++});var e=box.querySelector('.pk-empty');if(e)e.hidden=n>0}
    box.addEventListener('click',function(ev){var b=ev.target.closest('button[data-cat],button[data-series]');if(!b||!box.contains(b))return;var k=b.hasAttribute('data-cat')?'cat':'series';st[k]=b.dataset[k];$$('button[data-'+k+']',box).forEach(function(x){x.classList.toggle('on',x===b)});apply()});
  });
  // gallery filter tabs
  $$('[data-gl-tabs]').forEach(function(tabs){var g=tabs.parentNode.querySelector('[data-gallery]');if(!g)return;var lim=+g.dataset.limit||999;
    tabs.addEventListener('click',function(ev){var b=ev.target.closest('button');if(!b)return;$$('button',tabs).forEach(function(x){x.classList.toggle('on',x===b)});var k=b.dataset.kind,n=0;$$('[data-kind]',g).forEach(function(f){var ok=!k||f.dataset.kind===k;if(ok&&f.tagName==='FIGURE'){n++;ok=n<=lim}f.hidden=!ok;if(f.tagName!=='FIGURE')f.style.display=ok?'':'none'})})});
  // lightbox
  var lbItems=[],lbI=0,lb=null;
  function lbShow(){var a=lbItems[lbI];lb.querySelector('img').src=a.href;var c=lb.querySelector('.lb-cap');c.innerHTML='';if(a.dataset.caption){c.textContent=a.dataset.caption+' · '+(lbI+1)+'/'+lbItems.length;if(a.dataset.album&&location.pathname!==a.dataset.album){var l=document.createElement('a');l.href=a.dataset.album;l.textContent=document.documentElement.lang==='bn'?'অ্যালবাম দেখুন':'Open album';c.appendChild(l)}}}
  function lbClose(){if(lb){lb.remove();lb=null;document.body.style.overflow=''}}
  document.addEventListener('click',function(ev){var a=ev.target.closest('a[data-lightbox]');if(!a||EDIT)return;ev.preventDefault();var g=a.dataset.lightbox;lbItems=$$('a[data-lightbox="'+g+'"]').filter(function(x){return !x.closest('[hidden]')});lbI=Math.max(0,lbItems.indexOf(a));
    lb=document.createElement('div');lb.className='lb';lb.setAttribute('role','dialog');lb.innerHTML='<img alt=""><button class="lb-x" aria-label="Close"><i class="ico i-x"></i></button><button class="lb-p" aria-label="Previous"><i class="ico i-chevron-left"></i></button><button class="lb-n" aria-label="Next"><i class="ico i-chevron-right"></i></button><div class="lb-cap"></div>';document.body.appendChild(lb);document.body.style.overflow='hidden';lbShow();
    lb.addEventListener('click',function(e){if(e.target.closest('.lb-x')||e.target===lb)return lbClose();if(e.target.closest('.lb-p')){lbI=(lbI-1+lbItems.length)%lbItems.length;lbShow()}if(e.target.closest('.lb-n')){lbI=(lbI+1)%lbItems.length;lbShow()}})});
  document.addEventListener('keydown',function(e){if(!lb)return;if(e.key==='Escape')lbClose();if(e.key==='ArrowRight'){lbI=(lbI+1)%lbItems.length;lbShow()}if(e.key==='ArrowLeft'){lbI=(lbI-1+lbItems.length)%lbItems.length;lbShow()}});
  // YouTube: load the player only when clicked
  document.addEventListener('click',function(ev){var b=ev.target.closest('.vd-play');if(!b||EDIT)return;var f=document.createElement('iframe');f.src='https://www.youtube-nocookie.com/embed/'+b.dataset.yt+'?autoplay=1&rel=0';f.allow='autoplay; encrypted-media; picture-in-picture';f.allowFullscreen=true;f.title='Video';b.replaceWith(f)});
  // before / after slider
  $$('[data-ba] input').forEach(function(r){r.addEventListener('input',function(){r.parentNode.style.setProperty('--p',r.value+'%')})});
  // count up numbers
  if('IntersectionObserver' in window){var io=new IntersectionObserver(function(es){es.forEach(function(e){if(!e.isIntersecting)return;io.unobserve(e.target);var el=e.target,txt=el.textContent,m=txt.match(/^(\D*)([\d,]+(?:\.\d+)?)(.*)$/);if(!m)return;var end=parseFloat(m[2].replace(/,/g,'')),dec=(m[2].split('.')[1]||'').length,t0=null;function f(ts){if(!t0)t0=ts;var p=Math.min(1,(ts-t0)/1200);var v=(end*(1-Math.pow(1-p,3))).toFixed(dec);el.textContent=m[1]+(m[2].indexOf(',')>=0?Number(v).toLocaleString('en-IN'):v)+m[3];if(p<1)requestAnimationFrame(f)}requestAnimationFrame(f)})},{threshold:.4});if(!EDIT)$$('[data-count]').forEach(function(el){io.observe(el)})}
  // reveal sections on scroll
  if(!EDIT&&'IntersectionObserver' in window&&!matchMedia('(prefers-reduced-motion: reduce)').matches){var ro=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){e.target.classList.add('in');ro.unobserve(e.target)}})},{rootMargin:'0px 0px -8% 0px'});$$('.kb:not(.kb-hero):not(.kb-trust) .wrap').forEach(function(w){var r=w.getBoundingClientRect();if(r.top>innerHeight){w.classList.add('kb-reveal');ro.observe(w)}})}
  // contact form without leaving the page
  $$('form[data-contact]').forEach(function(f){f.addEventListener('submit',function(ev){if(EDIT){ev.preventDefault();return}ev.preventDefault();var btn=f.querySelector('button');btn.disabled=true;fetch(f.action,{method:'POST',headers:{'Accept':'application/json','Content-Type':'application/x-www-form-urlencoded','X-CSRF-Token':CSRF},body:new URLSearchParams(new FormData(f)).toString(),credentials:'same-origin'}).then(function(r){return r.json().catch(function(){return{ok:false}})}).then(function(j){btn.disabled=false;if(j.ok){f.reset();f.querySelector('.cn-ok').hidden=false;try{if(window.fbq)fbq('track','Lead',{},{eventID:j.eventId});if(window.gtag)gtag('event','generate_lead');if(window.ttq)ttq.track('SubmitForm')}catch(e){}}else alert(j.error||'Could not send. Please try again.')}).catch(function(){btn.disabled=false;f.submit()})})});
  // WhatsApp / call clicks → store analytics + pixels
  function ev(e){try{navigator.sendBeacon?navigator.sendBeacon(B+'/api/ev',new Blob([new URLSearchParams({e:e,_csrf:CSRF}).toString()],{type:'application/x-www-form-urlencoded'})):fetch(B+'/api/ev',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'e='+e+'&_csrf='+encodeURIComponent(CSRF),keepalive:true})}catch(x){}}
  window.KP_EV=ev;
  document.addEventListener('click',function(e){if(EDIT)return;var a=e.target.closest('a[href^="https://wa.me"],a[href^="tel:"],a[data-track]');if(!a)return;var k=a.dataset.track||(a.href.indexOf('tel:')===0?'call':'whatsapp');ev(k);try{if(window.fbq)fbq('track','Contact');if(window.gtag)gtag('event','contact',{method:k});if(window.ttq)ttq.track('Contact')}catch(x){}},true);
  $$('[data-copy]').forEach(function(b){b.addEventListener('click',function(){try{navigator.clipboard.writeText(b.dataset.copy)}catch(e){}})});
})();

(function(){
  var B=document.body.dataset.base||'', CSRF=document.body.dataset.csrf||'';var T=window.KP_T||{added:'✓ Added',copied:'Copied!',free:'Free'};var BN='০১২৩৪৫৬৭৮৯';function fmt(n){var s=Number(n).toLocaleString('en-IN');return T.bn?s.replace(/\d/g,function(d){return BN[d]}):s}
  function $(s,r){return (r||document).querySelector(s)} function $$(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))}
  // live search
  var live=$('[data-live]');
  if(live){var box=live.parentNode.querySelector('.results'),t;live.addEventListener('input',function(){clearTimeout(t);var q=live.value.trim();if(q.length<2){box.style.display='none';return}
    t=setTimeout(function(){fetch(B+'/api/search?q='+encodeURIComponent(q)).then(function(r){return r.json()}).then(function(list){box.innerHTML=list.map(function(p){return '<a href="'+p.url+'"><img src="'+p.img+'" alt=""><span><b>'+p.name.replace(/</g,'&lt;')+'</b><br><small>'+p.price+'</small></span></a>'}).join('')||'<div style="padding:12px">No results</div>';box.style.display='block'})},250)});
    document.addEventListener('click',function(e){if(!live.parentNode.contains(e.target))box.style.display='none'})}
  var st=$('[data-search-toggle]');if(st)st.addEventListener('click',function(e){e.preventDefault();$('.search').classList.toggle('open')});
  // add to cart via AJAX on cards
  $$('form[data-add]').forEach(function(f){f.addEventListener('submit',function(e){e.preventDefault();var fd=new URLSearchParams(new FormData(f));
    fetch(f.action,{method:'POST',body:fd,headers:{'Accept':'application/json','Content-Type':'application/x-www-form-urlencoded'}}).then(function(r){if(r.redirected){location.href=r.url;return null}return r.json()}).then(function(d){if(!d)return;$$('[data-cart-count]').forEach(function(c){c.textContent=fmt(d.count)});var b=f.querySelector('button');var o=b.textContent;b.textContent=T.added;setTimeout(function(){b.textContent=o},1400);if(window.fbq)fbq('track','AddToCart',{content_ids:[fd.get('pid')],content_type:'product',currency:'BDT'})})})});
  $$('[data-atc]').forEach(function(b){b.addEventListener('click',function(){if(window.fbq)fbq('track','AddToCart',{content_ids:[b.dataset.atc],content_type:'product',value:(window.KP_PRODUCT||{}).value,currency:'BDT'});if(window.ttq)ttq.track('AddToCart',{content_id:b.dataset.atc})})});
  // qty buttons
  $$('[data-q]').forEach(function(b){b.addEventListener('click',function(){var i=b.parentNode.querySelector('input');i.value=Math.max(1,(parseInt(i.value)||1)+parseInt(b.dataset.q))})});
  // gallery
  $$('[data-thumb]').forEach(function(t){t.addEventListener('click',function(){$('#mainImg').src=t.src;$$('[data-thumb]').forEach(function(x){x.classList.remove('on')});t.classList.add('on')})});
  // variant price
  $$('input[data-vprice]').forEach(function(r){r.addEventListener('change',function(){if(r.dataset.vprice&&$('[data-price]'))$('[data-price]').textContent=r.dataset.vprice})});
  // countdown
  $$('[data-countdown]').forEach(function(el){var end=new Date(el.dataset.countdown).getTime();var s=el.querySelectorAll('span');function tick(){var d=Math.max(0,end-Date.now());var v=[Math.floor(d/864e5),Math.floor(d/36e5)%24,Math.floor(d/6e4)%60,Math.floor(d/1e3)%60];var l=['d','h','m','s'];for(var i=0;i<4;i++)s[i].textContent=String(v[i]).padStart(2,'0')+l[i]}tick();setInterval(tick,1000)});
  // slider
  var sl=$('[data-slider]');if(sl){var slides=$$('.slide',sl),dots=$$('.dots button',sl),cur=0;function go(n){slides[cur].classList.remove('on');dots[cur]&&dots[cur].classList.remove('on');cur=(n+slides.length)%slides.length;slides[cur].classList.add('on');dots[cur]&&dots[cur].classList.add('on')}dots.forEach(function(d,i){d.addEventListener('click',function(){go(i)})});if(slides.length>1)setInterval(function(){go(cur+1)},5000)}
  // copy link
  $$('[data-copy]').forEach(function(a){a.addEventListener('click',function(e){e.preventDefault();navigator.clipboard&&navigator.clipboard.writeText(a.dataset.copy);a.textContent=T.copied})});
  // recently viewed
  try{var key='kp_recent_'+location.host+B;var list=JSON.parse(localStorage.getItem(key)||'[]');var P=window.KP_PRODUCT;
    if(P){var g=$('[data-recent-grid]');var others=list.filter(function(x){return x.id!==P.id}).slice(0,4);if(g&&others.length){g.innerHTML=others.map(function(x){return '<a class="card" href="'+x.url+'"><div class="img"><img src="'+x.img+'" alt=""></div><div class="body"><h3>'+x.name.replace(/</g,'&lt;')+'</h3><div class="price"><b>'+x.price+'</b></div></div></a>'}).join('');$('[data-recent]').style.display='block'}
      list=[{id:P.id,name:P.name,url:P.url,img:P.img,price:P.price}].concat(others).slice(0,8);localStorage.setItem(key,JSON.stringify(list))}}catch(e){}
  // checkout: totals, trx field, abandoned capture, otp
  var cf=$('#checkoutForm');
  if(cf&&window.KP_CHECKOUT){var K=window.KP_CHECKOUT;function upd(){var z=cf.querySelector('input[name=zone]:checked');var fee=z?parseFloat(z.dataset.fee):0;if(K.free>0&&K.subtotal-K.discount>=K.free)fee=0;$('[data-fee-show]').textContent=fee?'৳'+fmt(fee):T.free;$('[data-total]').textContent='৳'+fmt(K.subtotal-K.discount+fee);
      var pm=cf.querySelector('input[name=payment]:checked');var trx=$('[data-trx]');if(trx&&pm&&pm.value!=='cod')trx.style.display='';}
    $$('input[name=zone],input[name=payment]',cf).forEach(function(i){i.addEventListener('change',upd)});upd();
    var ph=$('[data-capture]');if(ph)ph.addEventListener('blur',function(){if(ph.value.replace(/\D/g,'').length>=11){fetch(B+'/cart/capture',{method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':CSRF},body:JSON.stringify({phone:ph.value,name:cf.name.value})})}});
    var os=$('[data-otp-send]'),ov=$('[data-otp-verify]'),om=$('[data-otp-msg]');
    if(os){os.addEventListener('click',function(){fetch(B+'/checkout/otp',{method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':CSRF},body:JSON.stringify({phone:ph.value})}).then(function(r){return r.json()}).then(function(d){om.textContent=d.ok?('Code sent.'+(d.dev?' (test code '+d.dev+')':'')):(d.msg||'Could not send')})});
      ov.addEventListener('click',function(){fetch(B+'/checkout/otp',{method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':CSRF},body:JSON.stringify({phone:ph.value,code:$('[data-otp-code]').value})}).then(function(r){return r.json()}).then(function(d){om.textContent=d.verified?'✓ Number verified':(d.msg||'Wrong code');om.style.color=d.verified?'#15803d':'#b91c1c'})})}
  }
  if('serviceWorker' in navigator){navigator.serviceWorker.register(B+'/sw.js',{scope:B+'/'}).catch(function(){})}
})();

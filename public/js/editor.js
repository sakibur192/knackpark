(function(){
  var E=window.ED,base=document.getElementById('base'),crop=document.getElementById('crop'),stage=document.getElementById('stage'),result=document.getElementById('result'),busy=document.getElementById('busy');
  var op={rotate:0,flipH:false,brightness:1,contrast:1,saturation:1,sharpen:false,removeBg:false,tolerance:28,square:false,padding:6,bg:null,width:1600,crop:null};
  var ratio=null,box=null,timer=null,ctrl=null;
  function post(o,stage1){if(ctrl)ctrl.abort();ctrl=new AbortController();busy.style.display='block';
    return fetch(E.preview,{method:'POST',signal:ctrl.signal,headers:{'Content-Type':'application/json','x-csrf-token':E.csrf},body:JSON.stringify({src:E.src,op:o,stage:stage1?1:0})}).then(function(r){if(!r.ok)throw new Error('preview failed');return r.blob()}).then(function(b){busy.style.display='none';return URL.createObjectURL(b)})}
  function refreshBase(){post({rotate:op.rotate,flipH:op.flipH,brightness:op.brightness,contrast:op.contrast,saturation:op.saturation,sharpen:op.sharpen},true).then(function(u){base.onload=function(){if(!box)resetBox();draw();refreshResult()};base.src=u}).catch(function(){})}
  function refreshResult(){clearTimeout(timer);timer=setTimeout(function(){op.crop=box?{x:box.x,y:box.y,w:box.w,h:box.h}:null;post(op,false).then(function(u){result.src=u}).catch(function(){})},250)}
  function resetBox(){box={x:0,y:0,w:1,h:1};if(ratio)applyRatio()}
  function applyRatio(){var W=base.clientWidth,H=base.clientHeight;if(!ratio||!W)return;var bw=W,bh=W/ratio;if(bh>H){bh=H;bw=H*ratio}box={w:bw/W,h:bh/H,x:(1-bw/W)/2,y:(1-bh/H)/2}}
  function draw(){var W=base.clientWidth,H=base.clientHeight,ox=base.offsetLeft,oy=base.offsetTop;if(!box||!W){crop.style.display='none';return}
    crop.style.display='block';crop.style.left=(ox+box.x*W)+'px';crop.style.top=(oy+box.y*H)+'px';crop.style.width=(box.w*W)+'px';crop.style.height=(box.h*H)+'px'}
  // drag / resize crop box
  var drag=null;
  crop.addEventListener('pointerdown',function(e){e.preventDefault();crop.setPointerCapture(e.pointerId);drag={mode:e.target.classList.contains('h')?[...e.target.classList].find(function(c){return c.length===2}):'move',sx:e.clientX,sy:e.clientY,b:Object.assign({},box)}});
  crop.addEventListener('pointermove',function(e){if(!drag)return;var W=base.clientWidth,H=base.clientHeight,dx=(e.clientX-drag.sx)/W,dy=(e.clientY-drag.sy)/H,b=Object.assign({},drag.b);
    if(drag.mode==='move'){b.x=Math.min(1-b.w,Math.max(0,b.x+dx));b.y=Math.min(1-b.h,Math.max(0,b.y+dy))}
    else{if(drag.mode.indexOf('e')>-1)b.w=Math.max(.05,Math.min(1-b.x,b.w+dx));if(drag.mode.indexOf('s')>-1)b.h=Math.max(.05,Math.min(1-b.y,b.h+dy));
      if(drag.mode.indexOf('w')>-1){var nx=Math.max(0,Math.min(b.x+b.w-.05,b.x+dx));b.w+=b.x-nx;b.x=nx}if(drag.mode.indexOf('n')>-1){var ny=Math.max(0,Math.min(b.y+b.h-.05,b.y+dy));b.h+=b.y-ny;b.y=ny}
      if(ratio){var W2=base.clientWidth,H2=base.clientHeight;b.h=Math.min(1-b.y,(b.w*W2/ratio)/H2)}}
    box=b;draw()});
  crop.addEventListener('pointerup',function(){if(drag){drag=null;refreshResult()}});
  window.addEventListener('resize',draw);
  document.querySelectorAll('[data-ratio]').forEach(function(btn){btn.addEventListener('click',function(){ratio=btn.dataset.ratio==='free'?null:parseFloat(btn.dataset.ratio);resetBox();draw();refreshResult()})});
  document.querySelectorAll('[data-act]').forEach(function(btn){btn.addEventListener('click',function(){var a=btn.dataset.act;
    if(a==='rotl')op.rotate=(op.rotate+270)%360;if(a==='rotr')op.rotate=(op.rotate+90)%360;if(a==='flip')op.flipH=!op.flipH;
    if(a==='reset'){op.rotate=0;op.flipH=false;ratio=null}box=null;refreshBase()})});
  document.querySelectorAll('[data-k]').forEach(function(inp){inp.addEventListener(inp.type==='range'||inp.tagName==='SELECT'?'input':'change',function(){var k=inp.dataset.k,v;
    if(inp.type==='checkbox')v=inp.checked;else if(k==='brightness'||k==='contrast'||k==='saturation')v=inp.value/100;else v=Number(inp.value);op[k]=v;
    var lab=document.querySelector('[data-v="'+k+'"]');if(lab)lab.textContent=(k==='tolerance')?inp.value:(k==='padding'?inp.value+'%':inp.value+'%');
    if(['brightness','contrast','saturation','sharpen'].indexOf(k)>-1)refreshBase();else refreshResult()})});
  function bgmode(){var m=document.querySelector('input[name=bgmode]:checked').value;op.bg=m==='none'?null:(m==='color'?document.getElementById('bgcolor').value:m);refreshResult()}
  document.querySelectorAll('input[name=bgmode]').forEach(function(r){r.addEventListener('change',bgmode)});document.getElementById('bgcolor').addEventListener('input',bgmode);
  document.getElementById('edform').addEventListener('submit',function(){op.crop=box?{x:box.x,y:box.y,w:box.w,h:box.h}:null;document.getElementById('opfield').value=JSON.stringify(op)});
  refreshBase();
})();

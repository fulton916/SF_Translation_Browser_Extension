const $=s=>document.querySelector(s), tick=()=>new Promise(r=>setTimeout(r,30));
const S={}, WORD='Priorité client', K=2;
const show=p=>listener({type:'sftl:showPanel',payload:p},null,()=>{});
const live=()=>document.getElementById('sftl-panel-host').shadowRoot;
const find=(root,t)=>[...root.querySelectorAll('button')].find(b=>b.textContent===t);
function snap(name){
  const r=live(), h=document.createElement('div'); h.className='snap'; const s=h.attachShadow({mode:'open'});
  for(const n of r.childNodes) s.append(n.cloneNode(true));
  const a=r.querySelectorAll('textarea,select'), b=s.querySelectorAll('textarea,select'); a.forEach((x,i)=>b[i].value=x.value);
  const p=s.querySelector('.panel'); p.style.maxHeight='none'; p.style.overflow='visible';
  $('#panIn').append(h); S[name]={h,s};
}
// position (panel px) of an element inside a snapshot
function at(name,sel){const {h,s}=S[name];h.style.display='block';const e=typeof sel==='function'?sel(s):s.querySelector(sel);const a=e.getBoundingClientRect(),b=s.querySelector('.panel').getBoundingClientRect();h.style.display='';return{x:a.left-b.left+a.width/2,y:a.top-b.top+a.height/2,top:a.top-b.top,bot:a.bottom-b.top}}
const P={};
async function setup(){
  await document.fonts.load('400 20px P');await document.fonts.load('600 20px P');await document.fonts.load('400 20px M');
  for(const w of [400,600]){const f=new FontFace('SFTL Plex Sans',`url(/src/fonts/ibm-plex-sans-latin-${w}-normal.woff2)`,{weight:String(w)});await f.load();document.fonts.add(f)}
  const language={user:'fr',orgDefault:'en_US'}, res={...DATA.main,edit:{kind:'field'}};
  show({state:'loading',text:'Customer Priority'}); snap('load');
  show({state:'results',text:'Customer Priority',language,contextObjects:['Account'],results:[res]}); snap('res');
  find(live(),'Edit translations').click(); await tick(); snap('t0');
  const ta=live().querySelector('textarea');
  for(let i=1;i<=WORD.length;i++){ta.value=WORD.slice(0,i);ta.dispatchEvent(new Event('input'));snap('t'+i)}
  find(live(),'Save').click(); await tick(); snap('saving'); holdSave(); await tick(); snap('saved');
  for(let i=0;i<=7;i++){show({state:'pageCheck',phase:'running',done:i,total:7});snap('c'+i)}
  const count=s=>DATA.rows.filter(r=>r.status===s).length;
  show({state:'pageCheck',phase:'done',rows:DATA.rows,counts:{missing:count('missing')},total:7,found:7,seconds:0,language});
  // The run time is a made-up number here: leave that line out.
  [...live().querySelectorAll('.muted')].find(e=>/checked in/.test(e.textContent)).remove(); snap('chk');
  document.getElementById('sftl-panel-host').remove();
  P.edit=at('res',s=>find(s,'Edit translations')); P.save=at('t0',s=>find(s,'Save')); P.ta=at('t0','textarea'); P.st=at('saved','.edit-status'); P.list=at('chk','.list');
  for(const [n,c] of [['Custom Labels','#3b5b8c'],['Rename Tabs and Labels','#3f6b3a'],['Translation Workbench','#6a4a80'],['Workbench Override','#8c3f6a'],['Data Translation','#2c686b']]){const d=document.createElement('div');d.className='place';d.style.background=c;d.style.position='absolute';d.textContent=n;$('#places').append(d)}
  const lr=id=>{let e=$(id),x=0,y=0;const w=e.offsetWidth,h=e.offsetHeight;while(e&&e.id!=='page'){x+=e.offsetLeft;y+=e.offsetTop;e=e.offsetParent}return{x:x+w/2,y:y+h/2,w}};
  P.lab=lr('#lab');P.l2=lr('#l2');P.l3=lr('#l3'); seek(0); return P;
}
const cl=(x,a=0,b=1)=>Math.min(b,Math.max(a,x)), out=x=>1-Math.pow(1-cl(x),4), io=x=>{x=cl(x);return x<.5?4*x*x*x:1-Math.pow(-2*x+2,3)/2};
const p=(t,a,d,e=out)=>e((t-a)/d), mix=(a,b,k)=>a+(b-a)*k;
// value over keyframes [time,value,duration]
const kf=(t,v0,...ks)=>ks.reduce((v,[a,to,d])=>mix(v,to,p(t,a,d,io)),v0);
const set=(e,o,tf='')=>{e.style.display=o<=.001?'none':'';e.style.opacity=o;e.style.transform=tf};
const head=(id,t,a,b)=>{const i=p(t,a,.4),o=p(t,b-.15,.15,x=>cl(x));set($(id),t<a?0:i*(1-o),`translateY(${(1-i)*36}px)`)};
function seek(t){
  // headlines
  head('#hA1',t,-1,3);head('#hA2',t,1,3);head('#hB',t,3,6.5);head('#hB2',t,5.5,6.5);
  head('#hC1',t,6.5,9);head('#hC2',t,9,11);head('#hD',t,11,15.5);head('#hE',t,15.5,19);
  set($('#keys'),t<6.75||t>=9?0:p(t,6.75,.3)*(1-p(t,8.85,.15,x=>cl(x))));$('#keys').style.display=t<6.75||t>=9?'none':'flex';
  [...document.querySelectorAll('.key')].forEach((k,i)=>{const a=7+i*.5,d=t>=a&&t<8.35?p(t,a,.08):t>=8.35?1-p(t,8.35,.15):0;k.style.transform=`translateY(${d*7}px)`;k.style.boxShadow=`0 ${9-d*7}px 0 #a89f8f`;k.style.background=d>.5?'#ff9a3c':'#efe9de'});
  // window + camera
  const inA=t<3, inC=t>=6.5&&t<19, W=$('#win');
  if(inA||inC){
    const a=inA?1-p(t,2.8,.2,x=>cl(x)):p(t,6.5,.35)*(1-p(t,18.85,.15,x=>cl(x)));
    const R=inA?[96,350,1728,820]:[96,400,804,584];
    set(W,a,inC?`translateY(${(1-p(t,6.5,.45))*50}px)`:'');W.style.left=R[0]+'px';W.style.top=R[1]+'px';W.style.width=R[2]+'px';W.style.height=R[3]+'px';
    let s,fx,fy;
    if(inA){const k=p(t,.6,1.3,io);s=mix(1.7,2.5,k);fx=mix(508,P.lab.x+170,k);fy=mix(222,P.lab.y+20,k)}
    else{s=kf(t,2.1,[15.6,1.02,.9]);fx=kf(t,P.lab.x+70,[15.6,430,.9]);fy=kf(t,P.lab.y+18,[15.6,500,.9]);
      if(t>15.6){const k=p(t,15.6,.9,io);s=mix(2.1,.86,k);fx=mix(P.lab.x+70,460,k);fy=mix(P.lab.y+18,520,k)}
      // the two gaps are in both columns: move across to them
      if(t>17){const k=p(t,17,.7,io);s=mix(.86,.5,k);fx=mix(460,800,k);fy=mix(520,584,k)}}
    $('#page').style.transform=`translate(${R[2]/2-fx*s}px,${R[3]/2-fy*s}px) scale(${s})`;
    window.cam={R,s,fx,fy};
  } else set(W,0);
  const fixed=t>=14.5;$('#lab em').textContent=fixed?'Priorité client':'Customer Priority';
  const ring=(id,o)=>{const r=$(id+' .ring');r.style.opacity=cl(o);r.style.transform=`scale(${mix(1.25,1,cl(o))})`};
  ring('#lab',t<3?p(t,1,.3):t<6.5?0:t<15.5?p(t,8,.25):1-p(t,15.5,.2));$('#lab .ring').style.borderColor=fixed?'#3f6b3a':'#ff9a3c';
  ring('#l2',t<16.5||t>=19?0:p(t,16.5,.3));ring('#l3',t<16.5||t>=19?0:p(t,16.5,.3));
  // the page reload after the save: one short blink
  $('#page').style.opacity=t>14.25&&t<14.5?.25:t>=14.5&&t<14.8?mix(.25,1,p(t,14.5,.3)):1;
  // places
  const inB=t>=3&&t<6.5;$('#places').style.display=inB?'':'none';
  if(inB)[...$('#places').children].forEach((d,i)=>{const a=3.5+i*.25,k=p(t,a,.35),o=p(t,6.3,.2,x=>cl(x)),w=t>5.5?Math.sin((t-5.5)*11+i*1.3)*5*Math.exp(-(t-5.5)*2.2):0;set(d,t<a?0:k*(1-o),`translate(${984+(1-k)*140+w}px,${167+i*150}px)`)});
  // panel
  const name=t<8?null:t<8.5?'load':t<11.5?'res':t<12?'t0':t<13.5?'t'+Math.min(WORD.length,Math.floor((t-12)/.08)+1):t<14?'saving':t<15.5?'saved':t<16.5?'c'+Math.min(7,Math.floor((t-15.5)*8)):t<19?'chk':null;
  for(const n in S)S[n].h.style.display=n===name?'block':'none';
  const oy=kf(t,40,[11.6,Math.min(40,1000-P.st.bot*K),.4]); const y=t<15.5?oy:70;
  const pi=p(t,8,.45), po=p(t,18.85,.15,x=>cl(x)); set($('#pan'),name?pi*(1-po):0);
  $('#panIn').style.transform=`translate(${(1-pi)*200}px,${y}px) scale(${K})`;
  // cursor
  const sc=q=>({x:cam.R[0]+cam.R[2]/2+(q.x-cam.fx)*cam.s,y:cam.R[1]+cam.R[3]/2+(q.y-cam.fy)*cam.s}), pn=(q,yy)=>({x:989+q.x*K,y:yy+q.y*K});
  let c=null;
  if(t>=6.5&&t<15.3){const L=sc({x:P.lab.x+20,y:P.lab.y+4}),y1=40,y2=Math.min(40,1000-P.st.bot*K);
    const e=pn(P.edit,y1),v=pn(P.save,y2),pt=[[6.5,{x:L.x+260,y:L.y+210}],[6.6,L,.5],[10.9,e,.55],[11.65,{x:pn(P.ta,y2).x+230,y:pn(P.ta,y2).y+6},.4],[12.95,v,.45],[14.05,{x:v.x+400,y:v.y-26},.4]];
    c=pt[0][1];for(const [a,q,d] of pt.slice(1)){const k=p(t,a,d,io);c={x:mix(c.x,q.x,k),y:mix(c.y,q.y,k)}}
    P.clicks=[[11.5,e],[13.5,v]]}
  set($('#cur'),c?p(t,6.5,.2)*(1-p(t,15.1,.2)):0,c?`translate(${c.x-4}px,${c.y-2}px)`:'');
  const k=c&&P.clicks.find(([a])=>t>=a&&t<a+.35);set($('#rip'),k?1-(t-k[0])/.35:0,k?`translate(${k[1].x-45}px,${k[1].y-45}px) scale(${mix(.4,1.3,(t-k[0])/.35)})`:'');
  // outro
  $('#fin').style.display=t<19?'none':'';[['#f1',19],['#f2',19.5],['#f3',20]].forEach(([i,a])=>{const k=p(t,a,.5);set($(i),t<a?0:k,`translateY(${(1-k)*40}px)`);if(t<a){$(i).style.display='';$(i).style.opacity=0}});
}

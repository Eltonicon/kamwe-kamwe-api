const data={
"Food menu":[["Breakfast"],["Rolex and tea","UGX 15,000","Order","A rolled chapati with eggs and vegetables, served with hot tea."],["Fruit platter","UGX 12,000","Order","A fresh mix of seasonal fruit."],["Main meals"],["Grilled tilapia","UGX 38,000","Order","Whole grilled tilapia served with your choice of side."],["Chicken luwombo","UGX 35,000","Order","Chicken slow cooked in banana leaves with rich groundnut sauce."],["Beans and matooke","UGX 18,000","Order","Steamed matooke with a warm bean stew."],["Drinks"],["Fresh passion juice","UGX 8,000","Order","Freshly squeezed passion fruit juice."],["African tea","UGX 6,000","Order","Spiced milk tea, served hot."]],
"Book a room":[["Budget rooms"],["Budget single room","1 single bed. Ask for price","Book"],["Budget double room","1 single bed. Ask for price","Book"],["Budget twin room","2 single beds. Ask for price","Book"],["Deluxe rooms"],["Deluxe double room","1 double bed. Ask for price","Book"]],
"Services":[["Spa treatment","Ask for price","Request"],["Tours and transport","Ask the front desk","Request"],["Towels or sheets","Extra fee","Request"],["Room cleaning","Ask the front desk","Request"]],
"Showroom":[["Rooms","Comfortable and well furnished"],["Garden and terrace","A peaceful place to relax"],["Restaurant and bar","Local and international meals"]],
"Hotel info":[["Welcome","Your comfortable home in Kasese, the gateway to adventure. Ideal for tourists, hikers, safari guests, business travellers and families"],["Our spa","Relax with professional spa treatments"],["Restaurant and bar","Local and international meals served with warm Ugandan hospitality"],["Friendly staff","Ask us about tours and transport"],["Language","English"],["About us","Apartment-style stays in Kasese with a garden, terrace, bar and free WiFi"],["In your room","Balcony, private bathroom with shower and bidet, slippers, TV, wardrobe, air conditioning and soundproofing"],["Security and parking","24-hour security and free private parking on site"],["Families","Family rooms available"],["Location","Kasese, Western Uganda, about 2 km from Kasese Airport"],["Nearby","Rwenzori Mountains and Queen Elizabeth National Park"],["Check-in","15:00 to 18:00. Tell us your arrival time"],["Check-out","08:00 to 11:00"],["Front desk","Open 24 hours"],["Facilities","Spa, restaurant, bar, garden, free WiFi and parking"],["House rules","No smoking, pets or parties"],["Children","All ages welcome. No cots or extra beds"]]};
const nav=document.querySelector('nav'),list=document.getElementById('list'),log=document.getElementById('log'),sent=[];
function el(tag,text){const e=document.createElement(tag);if(text)e.textContent=text;return e}
let photos={};try{photos=JSON.parse(localStorage.getItem('photos'))||{}}catch(e){}
const standalone=!window.claude&&!window.hotelApi;
if(standalone&&location.hash==='#edit')window.isAdmin=true;
addEventListener('hashchange',()=>location.reload());
const slug=n=>n.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const probed={};
function pic(name,tab){
  const l=el('label'),i=el('input');l.className='pic';
  if(standalone&&!photos[name]&&!probed[name]){probed[name]=1;const t=new Image();
    t.onload=()=>{photos[name]=t.src;if(current&&list.dataset.v===current)show(current)};t.src='images/'+slug(name)+'.jpg'}
  if(photos[name]){const m=el('img');m.src=photos[name];m.alt=name;l.append(m)}else l.append('Add photo');
  i.type='file';i.accept='image/*';i.setAttribute('aria-label','Add or change photo of '+name);
  i.onchange=async()=>{try{
    const b=await createImageBitmap(i.files[0]),c=el('canvas'),s=Math.min(1,640/b.width);
    c.width=b.width*s;c.height=b.height*s;c.getContext('2d').drawImage(b,0,0,c.width,c.height);
    photos[name]=c.toDataURL('image/jpeg',.7);window.sharePhoto?.(name,photos[name]);show(tab);
    if(standalone){const a=document.createElement('a');a.href=photos[name];a.download=slug(name)+'.jpg';document.body.append(a);a.click();a.remove();
      document.getElementById('status').textContent='Photo saved on this device. To show it to guests, upload the downloaded file '+slug(name)+'.jpg into the images folder on GitHub.'}
    localStorage.setItem('photos',JSON.stringify(photos));
  }catch(e){log.prepend(el('p','That photo could not be saved. Try another or a smaller one.'))}};
  if(photos[name]){l.tabIndex=0;l.setAttribute('role','button');l.setAttribute('aria-label','View photo of '+name);l.onclick=()=>viewPhoto(name,i);l.onkeydown=e=>{if(e.key==='Enter')viewPhoto(name,i)};return l}
  if(!window.isAdmin){l.textContent='No photo';l.style.cursor='default';return l}
  l.append(i);return l;
}
let disc={},due=0,current,soldOut=[];
function price(tab,n){const p=disc[tab]||0,m=/UGX ([\d,]+)/.exec(n||'');return p&&m?n.replace(m[1],Math.round(+m[1].replace(/,/g,'')*(1-p/100)).toLocaleString('en-US'))+' ('+p+'% off)':n}
let favs={};try{favs=JSON.parse(localStorage.getItem('favs'))||{}}catch(e){}
function keepFavs(){try{localStorage.setItem('favs',JSON.stringify(favs))}catch(e){}}
function heart(name,tab){const b=el('button',favs[name]?'♥':'♡');b.setAttribute('aria-label','Favourite '+name);b.setAttribute('aria-pressed',!!favs[name]);
  b.onclick=()=>{if(favs[name])delete favs[name];else favs[name]=tab;keepFavs();b.textContent=favs[name]?'♥':'♡';b.setAttribute('aria-pressed',!!favs[name])};return b}
let cart=[];
function drawCart(){
  const box=document.getElementById('cart');document.getElementById('where').hidden=!cart.some(c=>c.food);if(!cart.length){box.replaceChildren();return}
  const total=cart.reduce((t,c)=>t+c.cost,0),ul=el('ul'),go=el('button','Place order');go.className='go';
  [...new Set(cart.map(c=>c.item))].forEach(name=>{const same=cart.filter(c=>c.item===name),sum=same.reduce((t,c)=>t+c.cost,0),li=el('li',same.length+' × '+name+': UGX '+sum.toLocaleString('en-US')),less=el('button','−'),more=el('button','+');
    less.setAttribute('aria-label','One fewer '+name);more.setAttribute('aria-label','One more '+name);
    less.onclick=()=>{cart.splice(cart.lastIndexOf(same[same.length-1]),1);drawCart()};more.onclick=()=>{cart.push({...same[0]});drawCart()};li.append(less,more);ul.append(li)});
  go.onclick=()=>{if(needAccount())return;const to=document.getElementById('spot').value.trim(),msg=document.getElementById('wmsg');
    const type=document.getElementById('dtype'),needs=type.selectedIndex<2;
    if(cart.some(c=>c.food)&&needs&&!to){msg.textContent='Enter your room number or address, or use your location.';document.getElementById('spot').focus();return}
    msg.textContent='';sent.push(...cart.map(c=>c.food?c.item+' ('+type.value+')'+(needs?' | Deliver to: '+to:''):c.item));cart=[];drawCart();draw();due+=total;const p=document.getElementById('pay');document.getElementById('amt').value=due;p.hidden=false;p.open=true;p.scrollIntoView({block:'nearest'})};
  box.replaceChildren(el('h2','Your order, UGX '+total.toLocaleString('en-US')),ul,go);
}
function show(tab){current=tab;list.dataset.v=tab;list.hidden=false;
  list.className=tab==='Showroom'?'big':tab==='Food menu'?'menu':'';
  [...nav.children].forEach(b=>b.setAttribute('aria-pressed',b.dataset.tab===tab));
  document.getElementById('dates').hidden=tab!=='Book a room';
  list.replaceChildren(...data[tab].map(([name,note,action,desc])=>{
    const li=el('li'),d=el('div',name);if(note===undefined){li.className='cat';li.append(el('h2',name));return li}d.append(el('small',price(tab,note)));if(tab!=='Hotel info')li.append(pic(name,tab));li.append(d);if(action)li.append(heart(name,tab));
    if(action){const b=el('button',action);b.className='go';const add=()=>{let item=name;if(action==='Book'){const a=document.getElementById('in').value,z=document.getElementById('out').value,m=document.getElementById('msg');if(!a||!z||z<=a){m.textContent='Choose a check-in date and a later check-out date.';return}m.textContent='';item=name+', '+a+' to '+z}if(disc[tab])item+=', '+disc[tab]+'% off';const m=/UGX ([\d,]+)/.exec(price(tab,note));if(!m){if(needAccount())return;sent.push(item);draw();return}const nights=action==='Book'?(new Date(document.getElementById('out').value)-new Date(document.getElementById('in').value))/864e5:1;cart.push({item,cost:+m[1].replace(/,/g,'')*nights,food:action==='Order'});drawCart()};b.onclick=()=>action==='Order'?detail(name,price(tab,note),desc,add):add();if(action==='Order'&&soldOut.includes(name)){b.disabled=true;b.textContent='Not available';b.onclick=null;li.style.opacity='.6'}li.append(b)}
    return li}));
}
function draw(){log.replaceChildren(el('strong','Your requests'),...sent.map(n=>el('p',n)))}
Object.keys(data).forEach(t=>{const b=el('button',t);b.dataset.tab=t;b.onclick=()=>show(t);nav.append(b)});
document.getElementById('gps').onclick=()=>{const msg=document.getElementById('wmsg'),no=()=>{msg.textContent='Your location is not available here. Please type your address.'};
  if(!navigator.geolocation)return no();
  msg.textContent='Finding your location…';
  navigator.geolocation.getCurrentPosition(p=>{document.getElementById('spot').value=p.coords.latitude.toFixed(6)+','+p.coords.longitude.toFixed(6);msg.textContent='Location added.'},no,{timeout:10000})};
show('Food menu');
;
(async()=>{
  const status=document.getElementById('status'),say=t=>status.textContent=t;
  const off='Ordering is not available in this view, so requests are not sent.';
  try{
    const db=await (window.claude||window.hotelApi)?.use('db'),user=await (window.claude||window.hotelApi)?.use('user');
    const uid=db&&user?await user.id():null;
    if(!uid){say(off);return}
    const ref=db.doc('requests/'+uid),base=draw;
    let saved=0,chain=Promise.resolve();
    const save=()=>{chain=chain.then(async()=>{
      const add=sent.slice(saved);if(!add.length)return;
      const s=await ref.get(),old=s.exists?s.data().items:[];
      await ref.set({items:[...old,...add.map(t=>({t,at:new Date().toISOString(),done:false,who:window.who||''}))]});
      saved+=add.length;say('Sent to the hotel.');
    }).catch(()=>say('Your request was not sent. Please call the front desk.'))};
    draw=()=>{base();save()};
    say('Choose what you need.');save();window.getOrders=()=>ref.get().then(s=>s.exists?s.data().items:[]);
    db.doc('settings/discounts').onSnapshot(s=>{disc=s.exists?s.data():{};if(window.adminOpen)window.adminRender();else show(current)},()=>say('Discounts could not be loaded.'));
    let pay={};
    const paid=document.getElementById('paid'),amt=document.getElementById('amt'),tx=document.getElementById('tx'),net=document.getElementById('net');
    const showPay=()=>{const to=pay[net.value];paid.disabled=!to;
      const g=document.getElementById('logo'),src=String(pay[net.value+'Logo']||'');g.hidden=!src.startsWith('data:image/');if(!g.hidden){g.src=src;g.alt=net.value+' logo'}
      document.getElementById('payto').textContent=to?'Send money by '+net.value+' to '+to+', then enter the details below. The hotel will confirm your payment.':'The hotel has not added an '+net.value+' number yet. Please pay at the front desk.'};
    net.onchange=showPay;
    paid.onclick=()=>{if(!amt.value.trim()||!tx.value.trim()){say('Enter the amount and transaction ID.');return}
      sent.push(net.value+' payment to check: UGX '+amt.value.trim()+', transaction '+tx.value.trim());amt.value=tx.value='';due=0;document.getElementById('pay').hidden=true;draw()};
    db.doc('settings/payment').onSnapshot(s=>{pay=s.exists?s.data():{};showPay();
      if(window.adminOpen)window.adminRender()},()=>say('Payment details could not be loaded.'));
    const payRow=()=>{const li=el('li','Mobile money numbers and names'),b=el('button','Save numbers');
      const boxes=['MTN','Airtel'].map(n=>{const i=el('input');i.value=pay[n]||'';i.placeholder=n+' number and name';i.setAttribute('aria-label',i.placeholder);li.append(i);return i});
      b.onclick=()=>db.doc('settings/payment').set({...pay,MTN:boxes[0].value.trim(),Airtel:boxes[1].value.trim()}).then(()=>say('Payment numbers saved.')).catch(()=>say('Could not save the numbers.'));li.append(b);
      ['MTN','Airtel'].forEach(n=>{const l=el('label',n+' logo: '),f=el('input');f.type='file';f.accept='image/*';
        f.onchange=async()=>{try{const m=await createImageBitmap(f.files[0]),c=el('canvas'),s=Math.min(1,160/m.width,160/m.height);c.width=m.width*s;c.height=m.height*s;c.getContext('2d').drawImage(m,0,0,c.width,c.height);
          await db.doc('settings/payment').set({...pay,[n+'Logo']:c.toDataURL('image/png')});say(n+' logo saved.')}catch(e){say('Could not save that logo.')}};
        l.append(f);li.append(l)});
      return li};
    const live=document.getElementById('live'),lm=document.getElementById('livemsg'),mine=db.doc('locations/'+uid);let watch=null,last=0;
    const stop=text=>{navigator.geolocation.clearWatch(watch);watch=null;live.textContent='Share my live location';lm.textContent=text;mine.set({pos:'',at:''}).catch(()=>{lm.textContent='Could not clear your location. Close the app to stop updates.'})};
    live.hidden=!navigator.geolocation;
    live.onclick=()=>{if(watch!==null)return stop('Sharing stopped.');
      live.textContent='Stop sharing';lm.textContent='Finding your location…';last=0;
      watch=navigator.geolocation.watchPosition(p=>{if(watch===null||Date.now()-last<15000)return;last=Date.now();
        mine.set({pos:p.coords.latitude.toFixed(6)+','+p.coords.longitude.toFixed(6),at:new Date().toISOString()}).then(()=>{if(watch!==null)lm.textContent='The hotel can see your location while this app is open.'}).catch(()=>{lm.textContent='Your location was not sent.'})},
        ()=>stop('Location is not available here. Please type your address when ordering.'))};
    const pref=db.doc('data/users/'+uid+'/profile');
    window.saveProfile=p=>pref.set(p).catch(()=>say('Your details were not saved for next time.'));
    pref.get().then(s=>{if(s.exists&&!window.who)window.setGuest(s.data())}).catch(()=>{});
    window.wipe=()=>Promise.all([pref.delete(),mine.delete()]);
    let splashFoods=[];
    db.doc('settings/splash').onSnapshot(s=>{splashFoods=s.exists&&Array.isArray(s.data().foods)?s.data().foods:[];try{if(splashFoods.length)localStorage.setItem('splashFoods',JSON.stringify(splashFoods));else localStorage.removeItem('splashFoods')}catch(e){}if(window.adminOpen&&!splashBox.matches(':focus'))splashBox.value=splashFoods.join(' ')},()=>{});
    const splashBox=el('input'),splashSave=el('button','Save pictures'),splashLi=el('li','Opening screen pictures');
    splashBox.placeholder='Emoji or words, separated by spaces';splashBox.setAttribute('aria-label','Opening screen pictures');splashBox.value='';splashLi.append(splashBox,splashSave);
    splashSave.onclick=()=>{const foods=splashBox.value.split(/\s+/).filter(Boolean).slice(0,12);
      db.doc('settings/splash').set({foods}).then(()=>say(foods.length?'Opening screen saved. Guests see it the next time they open the app after their first visit.':'Opening screen reset to the default pictures.')).catch(()=>say('Could not save the pictures.'))};
    const splashRow=()=>{if(!splashBox.value&&splashFoods.length)splashBox.value=splashFoods.join(' ');return splashLi};
    const baseMenu=data['Food menu'],dishCol='settings/menu/dishes';let dishes=[];
    db.collection(dishCol).onSnapshot(s=>{dishes=s.docs.map(x=>({id:x.id,...x.data()}));
      dishes.forEach(x=>{if(String(x.photo||'').startsWith('data:image/'))photos[x.name]=x.photo});
      rebuild();
      if(window.adminOpen)window.adminRender();else if(current==='Food menu'&&!list.hidden&&list.className==='menu')show(current)},()=>say('New dishes could not be loaded.'));
    const form=el('li','Add a new dish'),dn=el('input'),dp=el('input'),df=el('input'),add=el('button','Add dish');
    dn.placeholder='Dish name';dp.placeholder='Price in UGX';dp.inputMode='numeric';df.type='file';df.accept='image/*';[dn,dp,df].forEach((i,k)=>i.setAttribute('aria-label',['Dish name','Price in UGX','Dish photo'][k]));const dd=el('input');dd.placeholder='Short description';dd.setAttribute('aria-label','Dish description');form.append(dn,dp,dd,df,add);
    add.onclick=async()=>{const name=dn.value.trim(),price=+dp.value.replace(/[,\s]/g,'');
      if(!name||!(price>0)){say('Enter a dish name and a price.');return}
      add.disabled=true;try{let photo='';if(df.files[0]){const m=await createImageBitmap(df.files[0]),c=el('canvas'),s=Math.min(1,400/m.width,400/m.height);c.width=m.width*s;c.height=m.height*s;c.getContext('2d').drawImage(m,0,0,c.width,c.height);photo=c.toDataURL('image/jpeg',.65)}
        await db.doc(dishCol+'/d'+Date.now()).set({name,price,photo,desc:dd.value.trim().slice(0,300)});dn.value=dp.value=dd.value=df.value='';say('Dish added.')}catch(e){say('The dish was not added. Try a smaller photo.')}add.disabled=false};
    const dishRows=()=>[form,...dishes.map(x=>{const li=el('li',x.name+', UGX '+Number(x.price).toLocaleString('en-US')),b=el('button','Remove dish');b.onclick=()=>db.doc(dishCol+'/'+x.id).delete().catch(()=>say('Could not remove the dish.'));li.append(b);return li})];
    const tabs=['Food menu','Book a room','Services','Showroom','Hotel info'],defaults=JSON.parse(JSON.stringify(data)),contentCol='settings/content/items';let content={},sec='Requests';
    function parse(text){return text.split('\n').map(l=>l.trim()).filter(Boolean).slice(0,80).map(l=>{if(l.startsWith('#'))return[l.replace(/^#+\s*/,'')];const p=l.split('|').map(s=>s.trim()),a=['Order','Book','Request'].includes(p[2])?p[2]:undefined;return a?[p[0],p[1]||'',a,p.slice(3).join(' | ')]:[p[0],p[1]||'']})}
    const serialize=rows=>rows.map(r=>r.length===1?'# '+r[0]:r[0]+' | '+r[1]+(r[2]?' | '+r[2]:'')+(r[3]?' | '+r[3]:'')).join('\n');
    function rebuild(){tabs.forEach(t=>{data[t]=content[t]!==undefined?parse(content[t]):defaults[t]});
      if(dishes.length)data['Food menu']=[['Latest dishes'],...dishes.map(x=>[String(x.name),'UGX '+Number(x.price).toLocaleString('en-US'),'Order',String(x.desc||'')]),...data['Food menu']]}
    const refresh=()=>{if(window.adminOpen)window.adminRender();else if(current&&list.dataset.v===current&&!list.hidden)show(current)};
    const ed=el('li'),sel=el('select'),ta=el('textarea'),saveBtn=el('button','Save changes'),reset=el('button','Restore original'),hint=el('small','One item per line: Name | Details or price | Order (or Book or Request). Start a line with # for a heading. Example: Chicken | UGX 25,000 | Order');
    tabs.forEach(t=>sel.append(el('option',t)));sel.setAttribute('aria-label','Section to edit');ta.rows=14;ta.style.cssText='width:100%;font:inherit';ta.setAttribute('aria-label','Edit this section');ed.style.display='block';ed.append(sel,hint,ta,saveBtn,reset);
    const load=()=>{ta.value=content[sel.value]!==undefined?content[sel.value]:serialize(defaults[sel.value])};load();sel.onchange=load;
    saveBtn.onclick=()=>db.doc(contentCol+'/'+sel.value.replace(/\W/g,'_')).set({tab:sel.value,text:ta.value}).then(()=>say('Saved. Guests see the change straight away.')).catch(()=>say('Could not save the changes.'));
    reset.onclick=()=>db.doc(contentCol+'/'+sel.value.replace(/\W/g,'_')).delete().then(()=>say('Original content restored.')).catch(()=>say('Could not restore the content.'));
    db.collection(contentCol).onSnapshot(s=>{content={};s.docs.forEach(x=>{const d=x.data();if(typeof d.text==='string'&&tabs.includes(d.tab))content[d.tab]=d.text});rebuild();if(!ta.matches(':focus'))load();refresh()},()=>say('Edited content could not be loaded.'));
    window.sharePhoto=(name,url)=>db.doc('settings/photos/items/'+name.replace(/\W/g,'_').slice(0,80)).set({name,photo:url}).catch(()=>say('The photo was saved on this device only.'));
    db.collection('settings/photos/items').onSnapshot(s=>{s.docs.forEach(x=>{const d=x.data();if(typeof d.name==='string'&&String(d.photo||'').startsWith('data:image/'))photos[d.name]=d.photo});refresh()},()=>{});
    db.doc('settings/soldout').onSnapshot(s=>{soldOut=s.exists&&Array.isArray(s.data().names)?s.data().names:[];refresh()},()=>{});
    const stockRows=()=>data['Food menu'].filter(r=>r[2]==='Order').map(r=>{const out=soldOut.includes(r[0]),li=el('li',r[0]+(out?': not available':': available')),b=el('button',out?'Mark available':'Mark not available');
      b.onclick=()=>{b.disabled=true;db.doc('settings/soldout').set({names:out?soldOut.filter(n=>n!==r[0]):[...soldOut,r[0]]}).catch(()=>{b.disabled=false;say('Could not update availability.')})};li.append(b);return li});
    const top=(head,deals)=>{const bar2=el('li');['Requests','Availability','Content','Settings'].forEach(s=>{const b=el('button',s);b.setAttribute('aria-pressed',sec===s);b.onclick=()=>{sec=s;window.adminRender()};bar2.append(b)});
      return sec==='Requests'?[bar2,head]:sec==='Availability'?[bar2,...stockRows()]:sec==='Content'?[bar2,ed,...dishRows()]:[bar2,...deals,payRow(),splashRow()]};
    if(!await user.isOwner())return;window.isAdmin=true;refresh();
    let docs=[],open=false;
    const tab=el('button','Admin');nav.append(tab);
    const render=()=>{
      if(!open)return;
      const rows=docs.flatMap(d=>(d.data().items||[]).map((r,i)=>({d,r,i}))).sort((a,b)=>String(b.r.at).localeCompare(String(a.r.at)));
      const deals=['Food menu','Book a room'].map(t=>{const li=el('li',t+' discount'),s=el('select');s.setAttribute('aria-label',t+' discount');
        [0,5,10,15,20,25,30,50].forEach(v=>{const o=el('option',v+'%');o.value=v;s.append(o)});s.value=disc[t]||0;
        s.onchange=()=>db.doc('settings/discounts').set({...disc,[t]:+s.value}).catch(()=>say('Could not save the discount.'));li.append(s);return li});
      const st=r=>r.status||(r.done?'Done':'New');
      const head=el('li',['New','In progress','Done','Cancelled'].map(s=>s+': '+rows.filter(x=>st(x.r)===s).length).join(', '));
      list.replaceChildren(...top(head,deals),...(sec==='Requests'?rows:[]).map(({d,r,i})=>{
        const li=el('li'),box=el('div',String(r.t));
        box.append(el('small',(r.who||'Guest '+d.id.slice(-4))+', '+new Date(r.at).toLocaleString()));const at=String(r.t).split(' | Deliver to: ')[1];
        if(at&&!/^(room\s*)?\d{1,4}$/i.test(at)){const a=el('a','Open in Google Maps');a.href='https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(at);a.target='_blank';a.rel='noopener';box.append(a)}
        const g=window.locs?.[d.id];
        if(g?.pos){const a=el('a','Track guest (updated '+new Date(g.at).toLocaleTimeString()+')');a.href='https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(g.pos);a.target='_blank';a.rel='noopener';a.style.display='block';box.append(a)}
        li.append(box);
        const write=items=>db.doc('requests/'+d.id).set({items}).catch(()=>{say('Could not update. Try again.');render()});
        const pick=el('select');pick.setAttribute('aria-label','Status of '+r.t);
        ['New','In progress','Done','Cancelled'].forEach(s=>pick.append(el('option',s)));pick.value=st(r);
        pick.onchange=()=>write(d.data().items.map((x,j)=>j===i?{...x,status:pick.value}:x));
        const del=el('button','Delete');
        del.onclick=()=>{if(del.textContent==='Delete'){del.textContent='Confirm delete';return}write(d.data().items.filter((x,j)=>j!==i))};
        li.append(pick,del);
        return li}));
    };
    nav.addEventListener('click',e=>{
      open=e.target===tab;window.adminOpen=open;window.adminRender=render;
      if(open){[...nav.children].forEach(b=>b.setAttribute('aria-pressed',b===tab));list.className='';document.getElementById('dates').hidden=true;render()}
      else tab.setAttribute('aria-pressed','false');
    });
    db.collection('locations').onSnapshot(s=>{window.locs=Object.fromEntries(s.docs.map(x=>[x.id,x.data()]));render()},()=>say('Guest locations could not load.'));
    db.collection('requests').onSnapshot(s=>{docs=s.docs;render()},()=>say('The dashboard could not load requests.'));
  }catch(e){say(off)}
})();
;
(()=>{
  const words={'Home':['Mwanzo','Awaka','Accueil'],'Favourites':['Vipendwa','Bye njagala','Favoris'],'Orders':['Maagizo','Bye nalagidde','Commandes'],'Menu':['Menyu','Olukalala','Menu'],'Latest dishes':['Vyakula vipya','Emmere empya','Nouveaux plats'],'Food menu':['Menyu ya chakula','Olukalala lw’emmere','Menu'],'Book a room':['Weka chumba','Kwata ekisenge','Réserver une chambre'],'Services':['Huduma','Empeereza','Services'],'Showroom':['Maonyesho','Ebifaananyi','Galerie'],'Hotel info':['Taarifa za hoteli','Ebikwata ku wooteeri','Infos hôtel'],
  'Order':['Agiza','Lagira','Commander'],'Book':['Weka','Kwata','Réserver'],'Request':['Omba','Saba','Demander'],'Add photo':['Ongeza picha','Yongerako ekifaananyi','Ajouter une photo'],'Place order':['Tuma agizo','Weereza by’olagidde','Passer la commande'],'Remove':['Ondoa','Ggyawo','Retirer'],
  'Breakfast':['Kifungua kinywa','Ekyenkya','Petit-déjeuner'],'Main meals':['Vyakula vikuu','Emmere enkulu','Plats principaux'],'Drinks':['Vinywaji','Ebyokunywa','Boissons'],'Budget rooms':['Vyumba vya bei nafuu','Ebisenge ebya layisi','Chambres économiques'],'Deluxe rooms':['Vyumba vya kifahari','Ebisenge eby’omutindo','Chambres de luxe'],
  'Check in':['Kuingia','Okuyingira','Arrivée'],'Check out':['Kuondoka','Okufuluma','Départ'],'Your requests':['Maombi yako','By’osabye','Vos demandes'],'Pay by mobile money':['Lipa kwa simu','Sasula ne mobile money','Payer par mobile money'],'Send payment details':['Tuma taarifa za malipo','Weereza ebikwata ku nsasula','Envoyer le paiement'],'Use my location':['Tumia mahali nilipo','Kozesa we ndi','Utiliser ma position'],'Share my live location':['Shiriki mahali nilipo','Laga we ndi','Partager ma position']};
  const orig=new WeakMap(),box=document.getElementById('langs');let lang=0;
  const apply=()=>{const w=document.createTreeWalker(document.querySelector('main'),NodeFilter.SHOW_TEXT);let n;
    while(n=w.nextNode()){const o=orig.get(n)??n.nodeValue;orig.set(n,o);const t=words[o.trim()];const v=lang&&t?o.replace(o.trim(),t[lang-1]):o;if(n.nodeValue!==v)n.nodeValue=v}};
  new MutationObserver(apply).observe(document.querySelector('main'),{childList:true,subtree:true});
  const change=el('button','🌐 Language');change.onclick=()=>box.showModal();document.querySelector('h1').after(change);
  box.onclose=()=>{if(box.returnValue)lang=+box.returnValue;apply()};
  if(!window.ADMIN_MODE)setTimeout(()=>{if(!box.open)box.showModal()},3300);
})();
;
(()=>{
  const box=document.getElementById('account'),name=document.getElementById('gname'),phone=document.getElementById('gphone'),btn=el('button','Sign up or sign in');
  let sentCode=null;const otp=document.getElementById('otp'),demo=document.getElementById('demo');
  document.getElementById('send').onclick=()=>{if(!phone.value.trim()){demo.textContent='Enter your phone number first.';return}
    const code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,'0');sentCode={code,phone:phone.value.trim(),until:Date.now()+300000};
    demo.textContent='Demo only, no SMS is sent. Your code is '+code+'. It lasts 5 minutes.'};
  document.getElementById('verify').onclick=e=>{if(!sentCode||otp.value.trim()!==sentCode.code||phone.value.trim()!==sentCode.phone||Date.now()>sentCode.until){e.preventDefault();demo.textContent='That code is wrong or has expired. Tap Get code for a new one.'}else{sentCode=null}};
  window.setGuest=p=>{window.who=p.name+', '+p.phone;name.value=p.name;phone.value=p.phone;btn.hidden=true};
  window.needAccount=()=>{if(window.who)return false;box.returnValue='';box.showModal();return true};
  window.signOut=()=>{window.who='';name.value=phone.value='';btn.textContent='Sign up or sign in';btn.hidden=false};
  btn.onclick=()=>{box.returnValue='';box.showModal()};document.querySelector('h1').after(btn);
  box.onclose=()=>{otp.value='';demo.textContent='';if(box.returnValue!=='save'||!name.value.trim()||!phone.value.trim())return;const p={name:name.value.trim(),phone:phone.value.trim()};window.setGuest(p);window.saveProfile?.(p);
    const ask=document.getElementById('locask'),live=document.getElementById('live');if(!live.hidden&&live.textContent==='Share my live location'){ask.returnValue='';ask.showModal()}};
  document.getElementById('locask').onclose=e=>{if(e.target.returnValue==='yes')document.getElementById('live').click()};
})();
;
(()=>{
  const bar=el('div');bar.id='bar';
  const open=t=>nav.querySelector('[data-tab="'+t+'"]').click();
  const favourites=()=>{open('Food menu');document.getElementById('dates').hidden=true;list.className='';
    const names=Object.keys(favs);
    list.dataset.v='';list.replaceChildren(...(names.length?names.map(n=>{const li=el('li'),d=el('div',n),v=el('button','View'),x=el('button','Remove');v.className='go';
      v.onclick=()=>{open(favs[n]);mark('')};x.onclick=()=>{delete favs[n];keepFavs();favourites()};li.append(d,v,x);return li}):[el('li','Tap ♡ beside a dish, room or service to save it here.')]))};
  const orders=()=>{open('Food menu');list.hidden=true;if(!cart.length&&!sent.length){list.hidden=false;list.className='';list.replaceChildren(el('li','You have no orders yet. Add something from the menu.'))}};
  const panel=rows=>{open('Food menu');document.getElementById('dates').hidden=true;list.className='';list.dataset.v='';list.replaceChildren(...rows);mark('Menu')};
  const row=(text,label,fn)=>{const li=el('li',text);if(label){const b=el('button',label);b.className='go';b.onclick=fn;li.append(b)}return li};
  const back=()=>row('','Back to menu',more),info=t=>panel([row(t),back()]);
  const dialog=id=>{const d=document.getElementById(id);d.returnValue='';d.showModal()};
  const status=async only=>{if(!window.getOrders)return info('Order tracking is not available in this view.');
    try{const items=(await window.getOrders()).map(x=>({...x,s:x.status||(x.done?'Done':'New')})).filter(x=>!only||x.s!=='New').reverse();
      panel([...(items.length?items.map(x=>row(x.t.split(' | ')[0]+': '+x.s)):[row(only?'No updates yet.':'You have no orders yet.')]),back()])}catch(e){info('Could not load your orders. Try again.')}};
  const address=()=>{const i=el('input'),spot=document.getElementById('spot');i.value=spot.value;i.placeholder='Room number or address';i.setAttribute('aria-label',i.placeholder);
    const li=row('','Save address',()=>{spot.value=i.value.trim();try{localStorage.setItem('address',spot.value)}catch(e){}info('Address saved.')});li.prepend(i);panel([li,back()])};
  const message=()=>{const i=el('input');i.placeholder='Write to the hotel';i.setAttribute('aria-label',i.placeholder);
    const li=row('','Send',()=>{const t=i.value.trim();if(!t||needAccount())return;sent.push('Message: '+t);draw();info('Message added to the hotel’s requests. Check the line at the top to confirm it was sent.')});li.prepend(i);panel([li,back()])};
  const offers=()=>info('Current offers: food '+(disc['Food menu']||0)+'% off, rooms '+(disc['Book a room']||0)+'% off. Coupon codes are not available yet.');
  const logout=()=>{const live=document.getElementById('live');if(live.textContent==='Stop sharing')live.click();cart=[];drawCart();window.signOut();info('You are logged out of this app. You are still signed in to Claude.')};
  const remove=()=>panel([row('Delete your account? This removes your saved name, phone number, shared location, favourites and address from this app. Orders you already placed stay with the hotel, including the name and phone number you gave.'),
    row('','Yes, delete my account',async()=>{try{if(window.wipe)await window.wipe();localStorage.removeItem('favs');localStorage.removeItem('address')}catch(e){return info('Your account could not be deleted. Please try again.')}
      favs={};document.getElementById('spot').value='';logout();info('Your account details were deleted.')}),back()]);
  const more=()=>{panel([['Personal info',()=>dialog('account')],['Profile',()=>info(window.who?'Signed in as '+window.who:'You have not signed up yet.')],['My orders',()=>{go.Orders();mark('Orders')}],['Track order',()=>status(false)],['Notifications',()=>status(true)],
    ['QR scan',()=>info('QR scanning is coming soon.')],['Address',address],['Message',message],['Coupons and offers',offers],['Refer and earn',()=>info('Tell a friend about Kamwe Kamwe Hotel and Spa. Referral rewards are not available yet.')],['Language',()=>dialog('langs')],['More',()=>open('Hotel info')],['Log out',logout],['Delete account',remove]].map(([n,f])=>row('',n,f)));list.className='hub'};
  try{document.getElementById('spot').value=localStorage.getItem('address')||''}catch(e){}
  const go={Home:()=>open('Showroom'),Favourites:favourites,Orders:orders,Menu:()=>more()};
  const mark=k=>[...bar.children].forEach(b=>b.setAttribute('aria-current',b.dataset.k===k));
  Object.keys(go).forEach(k=>{const b=el('button',k);b.dataset.k=k;if(k==='Menu'){const i=el('span','☰');i.setAttribute('aria-hidden','true');i.style.cssText='display:block;font-size:1.4rem;line-height:1.1';b.prepend(i)}b.onclick=()=>{go[k]();mark(k);scrollTo(0,0)};bar.append(b)});
  nav.addEventListener('click',e=>{if(e.isTrusted)mark('')});
  document.querySelector('main').append(bar);mark('');
})();
;
(()=>{
  const box=document.getElementById('search');
  box.oninput=()=>{if(window.adminOpen)return;const q=box.value.trim().toLowerCase();
    if(!q){show(current);return}
    const hits=[];Object.keys(data).forEach(t=>data[t].forEach(r=>{if(r.length>1&&(r[0]+' '+r[1]).toLowerCase().includes(q))hits.push([r[0],r[1],t])}));
    document.getElementById('dates').hidden=true;list.className='';list.hidden=false;list.dataset.v='';
    list.replaceChildren(...(hits.length?hits.slice(0,30).map(([n,note,t])=>{const li=el('li'),d=el('div',n);d.append(el('small',note+' ('+t+')'));const b=el('button','Go');b.className='go';b.onclick=()=>{box.value='';nav.querySelector('[data-tab="'+t+'"]').click()};li.append(d,b);return li}):[el('li','Nothing found. Try another word.')]))};
})();
;
(()=>{
  const s=document.getElementById('splash'),d=document.getElementById('dish'),foods=(()=>{try{const f=JSON.parse(localStorage.getItem('splashFoods'));if(Array.isArray(f)&&f.length&&f.length<=12)return f.map(x=>String(x).slice(0,12))}catch(e){}return ['🍛','🍲','🍗','🐟','🍌','🍍','🥭','🍵','🍞','🍓']})();
  let i=0;const tick=setInterval(()=>{i=(i+1)%foods.length;d.textContent=foods[i];d.style.animation='none';void d.offsetWidth;d.style.animation=''},500);
  const end=()=>{clearInterval(tick);s.classList.add('gone');setTimeout(()=>s.remove(),600)};
  s.onclick=end;if(window.ADMIN_MODE)end();else setTimeout(end,3200);
})();
;
function detail(name,priceText,desc,addFn){
  const dlg=document.getElementById('detail'),b=document.getElementById('dbody');
  const kids=[];if(photos[name]){const i=el('img');i.src=photos[name];i.alt=name;i.style.cssText='width:100%;max-height:11rem;object-fit:cover;border-radius:.5rem';kids.push(i)}
  const h=el('h2',name);h.style.cssText='margin:.5rem 0 0;font:600 1.3rem Georgia,serif';kids.push(h,el('p',priceText),el('p',desc||'No description yet.'));
  b.replaceChildren(...kids);dlg.returnValue='';dlg.onclose=()=>{if(dlg.returnValue==='add')addFn()};dlg.showModal();
}
;
function viewPhoto(name,input){
  const d=document.getElementById('photo'),i=document.getElementById('pimg'),c=document.getElementById('pchange');
  i.src=photos[name];i.alt=name;i.onclick=()=>d.close();
  c.hidden=!window.isAdmin;c.onclick=()=>{d.close();input.click()};d.showModal();
}

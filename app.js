/* Locomotion F2.1 - PWA. Protocolo v2, no compatible con PWA/control v1. */
'use strict';
(() => {
const {OP,MODE,RESULTS,REASONS,command,speedPayload,namePayloads,decodeStatus,RosterAssembler,Writer,posToVel,velToPos,crossing,validTune,u16,u32}=LM;
const BUILD='F2.1', SRV='c10c0de0-0001-4000-8000-000100000001', CMD='c10c0de0-0002-4000-8000-000100000001', ROSTER='c10c0de0-0003-4000-8000-000100000001', STATUS='c10c0de0-0004-4000-8000-000100000001';
const $=id=>document.getElementById(id), now=()=>performance.now();
const PREF_KEY='locomotion.prefs.mac.v2';let prefs={inv:{},lockMs:1000};
try{const p=JSON.parse(localStorage.getItem(PREF_KEY)||'null');if(p&&typeof p.inv==='object'&&p.inv!==null){prefs.inv=p.inv;if(Number.isFinite(p.lockMs))prefs.lockMs=Math.max(0,Math.min(3000,p.lockMs));}}catch(_){}
function savePrefs(){try{localStorage.setItem(PREF_KEY,JSON.stringify(prefs));}catch(_){}}
const st={gen:0,device:null,server:null,cmd:null,writer:null,connecting:false,subscribed:false,global:null,lastStatus:0,lastConnect:0,roster:[],rosterRev:null,views:new Map(),local:new Map(),transfer:null,retryAt:0,req:0,pending:new Map(),paused:document.hidden,stopPending:null,configBusy:false,lastHeartbeat:0};
function log(msg){const el=$('log');el.textContent=(el.textContent+`\n${new Date().toLocaleTimeString()} ${msg}`).slice(-5000);el.scrollTop=el.scrollHeight;}
function show(msg,bad=false){$('message').textContent=msg;$('message').classList.toggle('badtext',bad);}
function requestId(){for(let k=0;k<65535;k++){st.req=st.req%65535+1;if(!st.pending.has(st.req)&&st.transfer?.id!==st.req)return st.req;}throw Error('Sin identificadores disponibles');}
function clearPending(reason){for(const p of st.pending.values()){clearTimeout(p.timer);p.reject(Error(reason));}st.pending.clear();}
function clearTransfer(){st.transfer=null;st.retryAt=0;}
function clearMotion(resetSides=false){
 for(const s of st.local.values()){clearTimeout(s.timer);s.timer=null;s.request=0;s.pos=0;if(resetSides){s.lastSide=0;s.zeroSince=null;}else if(s.zeroSince===null)s.zeroSince=now();}
 if(st.writer)st.writer.drives.clear();
}
function local(l){let s=st.local.get(l.mac);if(!s){s={pos:0,request:0,lastSide:0,zeroSince:null,timer:null,lastSend:0,inv:!!prefs.inv[l.mac]};st.local.set(l.mac,s);}return s;}
function clearCards(){st.roster=[];st.rosterRev=null;st.views.clear();st.local.clear();$('locos').replaceChildren();}
function drop(reason,disconnect=true){
 const d=st.device;++st.gen;st.connecting=false;st.subscribed=false;if(st.writer)st.writer.close();st.writer=null;clearPending(reason);clearTransfer();clearMotion(true);clearCards();st.global=null;st.lastStatus=0;st.stopPending=null;st.cmd=null;st.server=null;st.device=null;st.configBusy=false;
 if(disconnect&&d?.gatt?.connected){try{d.gatt.disconnect();}catch(_){}}
 show(reason,true);log(reason);render();
}
function current(){return !!(st.writer&&!st.writer.closed&&st.global&&st.device?.gatt?.connected&&st.subscribed);}
function synced(){return current()&&st.rosterRev===st.global.revision&&st.roster.length===st.global.count&&!st.transfer;}
function canDrive(l){const v=st.views.get(l.slot);return synced()&&!st.paused&&!st.stopPending&&st.global.mode===MODE.ARMED&&st.global.rf&&st.global.heartbeat&&l.active&&v&&v.epoch===st.global.epoch&&v.bound&&v.armed&&v.hal&&now()-v.received<2500;}
function canConfig(){return synced()&&!st.paused&&!st.configBusy&&!st.stopPending&&st.global.mode!==MODE.ARMING&&st.global.mode!==MODE.STOPPING;}
function safeMode(){return st.global&&(st.global.mode===MODE.DISARMED||st.global.mode===MODE.EMERGENCY);}
function wirePacket(op,req=0,slot=255,payload=[]){if(!current())throw Error('Sin sesión BLE v2');return command(op,st.global.session,req,slot,payload);}
function heartbeat(){if(current()&&!st.paused){st.lastHeartbeat=now();st.writer.heartbeat(wirePacket(OP.HEARTBEAT));}}
function queueDrive(l,vel,immediate=false){
 const s=local(l);s.request=vel;clearTimeout(s.timer);s.timer=null;
 const epoch=st.global?.epoch,gen=st.gen,session=st.global?.session;
 const send=()=>{s.timer=null;if(gen!==st.gen||session!==st.global?.session||epoch!==st.global?.epoch)return;
   const allowZero=vel===0&&current()&&!st.paused&&!st.stopPending&&st.global.mode===MODE.ARMED&&l.active;
   if(!canDrive(l)&&!allowZero)return;
   const entry=st.roster.find(x=>x.mac===l.mac&&x.slot===l.slot);if(!entry)return;
   const v=st.views.get(l.slot);const ramp=v?.epoch===epoch?v.ramp:entry.ramp;
   s.lastSend=now();st.writer.drive(l.slot,wirePacket(OP.SET_LOCO,requestId(),l.slot,speedPayload(epoch,s.request,ramp)));
 };
 if(immediate||now()-s.lastSend>=80)send();else s.timer=setTimeout(send,Math.max(1,80-(now()-s.lastSend)));
}
function stopAll(emergency,why=''){
 if(!emergency&&st.stopPending?.emergency)return;
 if(!current()){show('Sin enlace: no se puede confirmar la parada. Corta la alimentación si es necesario.',true);return;}
 const old=st.global.epoch;clearMotion();clearPending('Cancelado por parada');clearTransfer();st.configBusy=false;
 st.stopPending={epoch:old,emergency,at:now()};st.writer.stop(wirePacket(emergency?OP.ESTOP:OP.ALL_STOP,requestId()));
 show(emergency?'Emergencia solicitada; esperando confirmación del control.':'Parada general solicitada; desaceleración por rampa.');if(why)log(why);render();
}
function sendAcked(op,slot=255,payloads=[[]],timeout=5500){
 if(!current())return Promise.reject(Error('Sin sesión BLE v2'));
 const req=requestId(),session=st.global.session,writer=st.writer;
 return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{if(st.pending.delete(req))reject(Error('Sin confirmación del control'));},timeout);
   st.pending.set(req,{resolve,reject,timer,op,slot,session});
   writer.config(payloads.map(p=>wirePacket(op,req,slot,p))).catch(e=>{const x=st.pending.get(req);if(x&&x.session===session){st.pending.delete(req);clearTimeout(x.timer);reject(e);}});
 });
}
async function configAction(op,slot=255,payloads=[[]]){
 if(!canConfig())return;
 const gen=st.gen,epoch=st.global.epoch;st.configBusy=true;render();
 try{await sendAcked(op,slot,payloads);if(gen!==st.gen)return;show(op===OP.SET_TUNING?'Tuning confirmado en RAM por la locomotora. NVS se guarda al desarmar.':'Orden aceptada por el control.');log(`ACK ${op} slot ${slot}`);}
 catch(e){if(gen===st.gen){show(e.message,true);log(`Comando ${op}: ${e.message}`);}}
 finally{if(gen===st.gen){st.configBusy=false;render();if(st.global&&st.global.epoch===epoch&&st.rosterRev!==st.global.revision)st.retryAt=now();}}
}
async function arm(){
 if(!synced()||!safeMode()||!st.global.canArm||st.stopPending||st.paused||st.configBusy)return;
 const g=st.gen;clearMotion(true);st.configBusy=true;render();
 try{await sendAcked(OP.ARM,255,[[...u32(st.global.epoch),...u32(st.global.revision)]]);if(g===st.gen)show('Rearme solicitado. Esperando confirmaciones RF de todas las activas.');}
 catch(e){if(g===st.gen)show(e.message,true);}
 finally{if(g===st.gen){st.configBusy=false;render();}}
}
function requestRoster(force=false){
 if(!current()||st.paused||st.stopPending)return;
 if(st.transfer&&!force)return;
 const id=requestId(),session=st.global.session,writer=st.writer;
 st.transfer={id,session,assembler:new RosterAssembler(session,id),started:now(),last:now()};st.retryAt=0;render();
 writer.config([wirePacket(OP.GET_ROSTER,id)]).catch(e=>{if(st.transfer?.id===id&&st.transfer.session===session){st.transfer=null;st.retryAt=now()+800;show(`Roster: ${e.message}`,true);render();}});
}
function rosterNotify(value){
 const t=st.transfer;if(!t||!current()||t.session!==st.global.session)return;
 try{const b=new Uint8Array(value.buffer||value,value.byteOffset||0,value.byteLength);if(b.length!==20||b[0]!==82||LM.get16(b,2)!==t.id)return;t.last=now();const r=t.assembler.accept(value);if(!r)return;
  st.transfer=null;if(r.revision!==st.global.revision){st.retryAt=now()+200;render();return;}
  // Slot se mantiene estable; las preferencias y estados locales pertenecen a la MAC.
  const prev=new Map(st.roster.map(l=>[l.slot,l.mac]));for(const l of r.loco)if(prev.has(l.slot)&&prev.get(l.slot)!==l.mac){stopAll(true,'Cambio inesperado de identidad del slot');drop('Identidad del roster modificada; reconecta');return;}
  st.roster=r.loco;st.rosterRev=r.revision;for(const l of st.roster)local(l);buildCards();show(`Roster confirmado: ${st.roster.length} locomotoras.`);log(`Roster revisión ${r.revision}: ${r.loco.length}`);render();
 }catch(e){st.transfer=null;st.retryAt=now()+800;show(`Roster no válido: ${e.message}`,true);log(e.message);render();}
}
function acceptGlobal(g){
 if(!st.subscribed||!st.cmd||!st.device?.gatt?.connected)return;
 const prev=st.global,gen=st.gen;
 if(!prev||prev.session!==g.session){
  if(st.writer)st.writer.close();clearPending('Nueva sesión');clearTransfer();clearMotion(true);clearCards();st.req=0;st.stopPending=null;st.configBusy=false;
  const characteristic=st.cmd;const token=g.session;
  st.global=g;st.writer=new Writer(p=>{if(st.gen!==gen||st.global?.session!==token||st.cmd!==characteristic)throw Error('Sesión invalidada');return characteristic.writeValueWithResponse?characteristic.writeValueWithResponse(p):characteristic.writeValue(p);},e=>{if(st.gen===gen&&st.global?.session===token)drop(`Fallo GATT: ${e.message}`);});
  log(`Sesión v2 ${token.toString(16)}`);st.retryAt=now();
 }
 st.global=g;st.lastStatus=now();
 if(prev&&prev.epoch!==g.epoch){clearMotion(true);st.views.clear();if(st.stopPending&&safeMode())st.stopPending=null;}
 if(prev&&prev.mode!==g.mode){if(g.mode!==MODE.ARMED)clearMotion();show(`Control: ${modeLabel(g.mode)} · ${REASONS[g.reason]||'estado nuevo'}.`,g.mode===MODE.EMERGENCY);}
 if(st.stopPending&&safeMode()&&g.epoch!==st.stopPending.epoch)st.stopPending=null;
 if(st.rosterRev!==g.revision&&!st.transfer&&!st.retryAt)st.retryAt=now()+100;
 if(st.lastHeartbeat===0||now()-st.lastHeartbeat>=400)heartbeat();render();
}
function statusNotify(value){
 const msg=decodeStatus(value);if(!msg)return;
 if(msg.type==='S'){acceptGlobal(msg);return;}
 if(!current())return;
 if(msg.type==='A'){
   if(msg.session!==st.global.session)return;const p=st.pending.get(msg.req);
   if(p&&p.session===msg.session&&p.op===msg.op&&p.slot===msg.slot){st.pending.delete(msg.req);clearTimeout(p.timer);msg.result===0?p.resolve(msg):p.reject(Error(RESULTS[msg.result]||'Orden rechazada'));}
   else if(msg.result!==0){show(`Orden ${msg.op}, slot ${msg.slot}: ${RESULTS[msg.result]}`,true);log(`Rechazo ${msg.op} ${msg.result}`);}return;
 }
 if(msg.epoch!==st.global.epoch)return;
 st.views.set(msg.slot,{...msg,received:now()});updateCard(msg.slot);renderControls();
}
async function connect(){
 if(st.connecting)return;
 if(st.device?.gatt?.connected){if(current())stopAll(true,'Desconexión solicitada');drop('Desconectado');return;}
 if(!window.isSecureContext||!navigator.bluetooth){show('Se necesita HTTPS (o localhost) y un navegador compatible con Web Bluetooth, por ejemplo Chrome en Android.',true);return;}
 const gen=++st.gen;st.connecting=true;st.lastConnect=now();render();let dev=null;
 try{
  dev=await navigator.bluetooth.requestDevice({filters:[{services:[SRV]},{name:'LOCO-CTRL'}],optionalServices:[SRV]});if(gen!==st.gen)return;st.device=dev;
  dev.addEventListener('gattserverdisconnected',()=>{if(gen===st.gen&&st.device===dev)drop('BLE desconectado; el control debe entrar en parada de seguridad.',false);},{once:true});
  const server=await dev.gatt.connect();if(gen!==st.gen){server.disconnect();return;}st.server=server;
  const svc=await server.getPrimaryService(SRV);const cmd=await svc.getCharacteristic(CMD);const roster=await svc.getCharacteristic(ROSTER);const status=await svc.getCharacteristic(STATUS);
  if(gen!==st.gen){server.disconnect();return;}st.cmd=cmd;
  let firstGlobal=null;
  roster.addEventListener('characteristicvaluechanged',e=>{if(gen===st.gen&&st.subscribed)rosterNotify(e.target.value);});
  status.addEventListener('characteristicvaluechanged',e=>{if(gen!==st.gen)return;if(!st.subscribed){const g=decodeStatus(e.target.value);if(g?.type==='S')firstGlobal=g;}else statusNotify(e.target.value);});
  await roster.startNotifications();await status.startNotifications();if(gen!==st.gen){server.disconnect();return;}
  st.subscribed=true;st.connecting=false;st.lastConnect=now();st.lastHeartbeat=0;show('BLE conectado. Verificando protocolo F2.1…');if(firstGlobal)acceptGlobal(firstGlobal);render();
 }catch(e){if(gen===st.gen)drop(`Conexión: ${e.message}`);else if(dev?.gatt?.connected)dev.gatt.disconnect();}
}
function modeLabel(mode){return ['DESARMADO','REARMANDO','ARMADO','EMERGENCIA','FRENANDO'][mode]||'—';}
function element(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;}
function btn(text,cls,fn,id){const b=element('button',cls,text);if(id)b.id=id;b.addEventListener('click',fn);return b;}
function numInput(label,id,value,min,max){const lab=element('label','',label),n=element('input');n.type='number';n.id=id;n.min=min;n.max=max;n.step='1';n.value=value;lab.htmlFor=id;return [lab,n];}
function displaySpeed(v){return (v>0?'+':v<0?'−':'')+String(Math.abs(v));}
function buildCards(){
 const wrap=$('locos');wrap.replaceChildren();if(!st.roster.length){wrap.append(element('div','empty','Roster vacío. Enciende una locomotora F2.1.'));return;}
 for(const l of st.roster){const i=l.slot,s=local(l);const card=element('section','card'+(l.active?'':' off'));card.id=`card_${i}`;
  const head=element('div','chead'),name=element('span','cname',l.name);name.id=`name_${i}`;head.append(name,btn('Renombrar','iconbtn',()=>rename(l),`ren_${i}`),element('span','cslot',`#${i} · ${l.mac.slice(-6)}`));card.append(head);card.append(element('div','locotype',l.type==='bemf'?'BEMF · aprendizaje automático':l.type==='min'?'MIN · kick ajustable':'Tipo pendiente de HELLO'));
  const info=element('div','locoinfo','Sin telemetría');info.id=`info_${i}`;card.append(info);
  const val=element('div','cval zero',displaySpeed(s.request));val.id=`val_${i}`;card.append(val);
  const label=element('div','telelabel','Solicitada · Control — · Loco —');label.id=`tele_${i}`;card.append(label);
  const slider=element('input');slider.type='range';slider.id=`sl_${i}`;slider.min=-100;slider.max=100;slider.step='0.1';slider.value=s.pos;slider.setAttribute('aria-label',`Velocidad ${l.name}`);
  const selectSpeed=(want,raw,immediate=false)=>{
    const allowStop=want===0&&current()&&st.global.mode===MODE.ARMED&&l.active&&!st.stopPending&&!st.paused;
    if(!canDrive(l)&&!allowStop){slider.value=s.pos;return;}
    const allowed=crossing(s,want,now(),prefs.lockMs);
    if(allowed===0&&want!==0){raw=0;$(`lock_${i}`).textContent='Cruce bloqueado: mantén el mando en cero un segundo y vuelve a pulsar.';}else $(`lock_${i}`).textContent='';
    s.pos=allowed===0?0:raw;slider.value=s.pos;
    const physical=allowed*(s.inv?-1:1);queueDrive(l,physical,immediate||physical===0);updateCard(i);
  };
  slider.addEventListener('input',()=>{if(!canDrive(l)){slider.value=s.pos;return;}let raw=Number(slider.value);if(Math.abs(raw)<=2)raw=0;selectSpeed(posToVel(raw),raw);});card.append(slider);
  const marks=element('div','marks');for(const t of ['−100','fino ±10','+100'])marks.append(element('span','',t));card.append(marks);const lock=element('div','lockmsg','');lock.id=`lock_${i}`;card.append(lock);
  const quick=element('div','quickdrive');quick.setAttribute('aria-label','Velocidades fijas');
  for(const sign of [-1,1]){const row=element('div','quickrow');for(const n of [1,2,5,10,25]){const v=sign*n;const b=btn(`${sign<0?'−':'+'}x${n}`,sign<0?'quickneg':'quickpos',()=>selectSpeed(v,velToPos(v),true),`quick_${i}_${sign<0?'m':'p'}${n}`);b.setAttribute('aria-label',`Velocidad ${v}`);b.setAttribute('aria-pressed','false');row.append(b);}quick.append(row);}
  quick.append(btn('STOP','quickstop',()=>selectSpeed(0,0,true),`quick_${i}_stop`));card.append(quick);
  const rr=element('div','ramprow');const rl=element('label','','Rampa');rl.htmlFor=`ramp_${i}`;const sel=element('select');sel.id=`ramp_${i}`;for(let p=0;p<=15;p++){const o=element('option','',p===0?'0 · directa':`${p} · ${p*5} pts/s`);o.value=p;sel.append(o);}sel.value=l.ramp;sel.addEventListener('change',()=>configAction(OP.SET_RAMP,i,[[Number(sel.value)]]));rr.append(rl,sel);card.append(rr);
  const buttons=element('div','cbtns');buttons.append(btn('Parada','',()=>selectSpeed(0,0,true),`stop_${i}`),btn(s.inv?'Inv. ON':'Inv. OFF',s.inv?'on':'',()=>{const v=st.views.get(i);if(s.request||!v||!v.bound||v.target||v.locoTarget||v.applied||v.output!==0){show('Invierte el cableado lógico solo con mando y puente en reposo.',true);return;}s.inv=!s.inv;prefs.inv[l.mac]=s.inv;savePrefs();updateCard(i);},`inv_${i}`),btn('HELLO','ghost',()=>configAction(OP.FORCE,i),`hello_${i}`));card.append(buttons);
  const extra=element('div','cbtns');extra.append(btn(l.active?'Aparcar':'Activar','ghost',()=>configAction(OP.SET_ACTIVE,i,[[l.active?0:1]]),`active_${i}`));if(l.type==='min')extra.append(btn('Ajustes motor','ghost',()=>panel.classList.toggle('show'),`tune_${i}`));card.append(extra);
  const panel=element('div','tune');panel.id=`panel_${i}`;
  panel.append(...numInput('Duty mínimo (%)',`min_${i}`,l.minDuty,1,50),...numInput('Kick duty (%)',`kick_${i}`,l.kickDuty,1,100),...numInput('Kick (ms; 0 = desactivado)',`kms_${i}`,l.kickMs,0,2000));
  panel.append(btn('Enviar los 3 ajustes','',()=>{const m=Number($(`min_${i}`).value),k=Number($(`kick_${i}`).value),t=Number($(`kms_${i}`).value);if(!validTune(m,k,t)){show('Rangos válidos: 1–50%, 1–100%, 0–2000 ms.',true);return;}configAction(OP.SET_TUNING,i,[[m,k,...u16(t)]]);},`sendTune_${i}`));if(l.type==='min')card.append(panel);else if(l.type==='bemf')card.append(element('div','telelabel','Duty mínimo autoaprendido · BEMF y Vsense locales · sin kick fijo.'));wrap.append(card);updateCard(i);
 }
}
function rename(l){
 if(!canConfig())return;const old=$(`name_${l.slot}`);if(!old||old.tagName==='INPUT')return;
 const input=element('input','renameinput');input.id=old.id;input.value=l.name;input.maxLength=15;input.setAttribute('aria-label','Nombre de locomotora (ASCII)');old.replaceWith(input);input.focus();input.select();let finished=false;
 const finish=save=>{if(finished)return;finished=true;const value=input.value.trim();if(input.isConnected)input.replaceWith(old);if(save&&value!==l.name){try{configAction(OP.SET_NAME,l.slot,namePayloads(value));}catch(e){show(e.message,true);}}};
 input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();finish(true);}else if(e.key==='Escape')finish(false);});input.addEventListener('blur',()=>finish(true));
}
function updateCard(i){const l=st.roster.find(x=>x.slot===i);if(!l||!$(`card_${i}`))return;const s=local(l),v=st.views.get(i),recent=v&&now()-v.received<(l.active?3000:18000),known=recent&&v.bound&&v.epoch===st.global?.epoch;
 const logical=s.inv?-s.request:s.request;const val=$(`val_${i}`);val.textContent=displaySpeed(logical);val.className='cval '+(logical>0?'pos':logical<0?'neg':'zero');for(const sign of [-1,1])for(const n of [1,2,5,10,25])$(`quick_${i}_${sign<0?'m':'p'}${n}`).setAttribute('aria-pressed',String(logical===sign*n));$(`sl_${i}`).value=s.pos;
 $(`tele_${i}`).textContent=`Solicitada ${displaySpeed(logical)} · Control ${recent?displaySpeed(s.inv?-v.target:v.target):'—'} · Loco ${known?displaySpeed(s.inv?-v.locoTarget:v.locoTarget):'—'} / aplicada ${known?displaySpeed(s.inv?-v.applied:v.applied):'—'}`;
 const text=!recent?'Sin telemetría reciente':!v.online?'No detectada':!v.hal?'Fallo HAL / sensores':!l.active?`Aparcada · última telemetría hace ${Math.round((now()-v.received+v.age)/1000)} s`:!v.bound?'Sin sesión RF':v.armed?'Armada':v.neutral?'Neutral confirmado':'Esperando neutral';
 $(`info_${i}`).textContent=`${text}${known?' · '+['rueda libre','freno',s.inv?'tracción −':'tracción +',s.inv?'tracción +':'tracción −'][v.output]:''}${recent&&v.nvs?' · NVS pendiente':''}${recent&&v.tuning?' · ajuste pendiente':''}`;
 $(`info_${i}`).classList.toggle('badtext',!!(recent&&l.active&&(!v.online||!v.hal)));
 const inv=$(`inv_${i}`);inv.textContent=s.inv?'Inv. ON':'Inv. OFF';inv.classList.toggle('on',s.inv);
}
function renderControls(){
 const g=st.global,ok=current(),cfg=canConfig(),syn=!!synced();$('btnConnect').textContent=st.connecting?'CONECTANDO…':st.device?.gatt?.connected?'DESCONECTAR':'CONECTAR';$('btnConnect').disabled=st.connecting;
 $('btnEmergency').disabled=!ok;$('btnAllStop').disabled=!ok||!!st.stopPending?.emergency;$('btnArm').disabled=!syn||!safeMode()||!g?.canArm||st.paused||!!st.stopPending||st.configBusy;
 $('btnRoster').disabled=!ok||st.paused||!!st.stopPending;$('btnMaint').disabled=!cfg;$('btnMaint').textContent=g?.maint?'APAGAR MANT.':'MANTENIMIENTO';
 for(const l of st.roster){const i=l.slot,v=st.views.get(i);if(!$(`sl_${i}`))continue;$(`sl_${i}`).disabled=!canDrive(l);$(`stop_${i}`).disabled=!ok||g?.mode!==MODE.ARMED||!l.active||!!st.stopPending||st.paused;
  for(const key of ['ren','ramp','hello'])$(`${key}_${i}`).disabled=!cfg;
  $(`active_${i}`).disabled=!cfg||!safeMode();if($(`sendTune_${i}`))$(`sendTune_${i}`).disabled=!cfg||!l.active||!v?.bound||!!v?.tuning;for(const sign of [-1,1])for(const n of [1,2,5,10,25])$(`quick_${i}_${sign<0?'m':'p'}${n}`).disabled=!canDrive(l);$(`quick_${i}_stop`).disabled=$(`stop_${i}`).disabled;
  $(`inv_${i}`).disabled=!cfg||!v?.bound||!!v.target||!!v.locoTarget||!!v.applied||v.output!==0||!!local(l).request;
 }
}
function render(){const g=st.global,ok=current();$('chipConn').textContent=st.connecting?'conectando':ok?'BLE v2':st.device?.gatt?.connected?'BLE sin protocolo':'desconectado';$('chipConn').className='chip '+(ok?'good':'bad');$('chipMode').textContent=g?modeLabel(g.mode):'DESARMADO';$('chipMode').className='chip '+(g?.mode===MODE.ARMED?'good':g?.mode===MODE.EMERGENCY?'bad':'');$('chipSeq').textContent=g?`seq ${g.seq}`:'seq —';$('chipCount').textContent=g?`${g.active}/${g.count} activas/roster`:'—';
 $('system').textContent=g?`RF ${g.rf?'OK':'ERROR'} · HB ${g.heartbeat?'OK':'espera'} · época ${g.epoch} · ${g.nvs?'NVS pendiente':'NVS al día'}${g.maint?' · mantenimiento solicitado/activo':''}${st.transfer?' · descargando roster…':''}${!synced()?' · roster no sincronizado':''}`:'Sin sesión de control.';
 $('maintHelp').hidden=!g?.maint;$('paused').hidden=!st.paused;
 if(!st.roster.length&&!$('locos').children.length)$('locos').append(element('div','empty','Conecta con el control F2.1 para obtener el roster.'));
 for(const l of st.roster)updateCard(l.slot);renderControls();
}
$('btnConnect').onclick=connect;$('btnArm').onclick=arm;$('btnAllStop').onclick=()=>stopAll(false);$('btnEmergency').onclick=()=>stopAll(true);$('btnRoster').onclick=()=>requestRoster(true);$('btnMaint').onclick=()=>configAction(st.global?.maint?OP.MAINT_OFF:OP.MAINT_ON);
// Vigilancia de la UI; heartbeat deja de emitirse con la pagina oculta.
setInterval(()=>{
 if(st.device?.gatt?.connected&&st.subscribed&&!st.global&&now()-st.lastConnect>5000){drop('No se recibió STATUS v2. Comprueba que control y PWA son F2.1.');return;}
 if(current()){
  if(!st.paused&&now()-st.lastStatus>2000){stopAll(true,'STATUS caducado');drop('Sin STATUS del control: sesión cerrada por seguridad.');return;}
  if(!st.paused&&now()-st.lastHeartbeat>=450)heartbeat();
  if(st.transfer&&(now()-st.transfer.started>12000||now()-st.transfer.last>3000)){st.transfer=null;st.retryAt=now()+500;show('Volcado incompleto; se solicitará de nuevo.',true);}
  if(!st.paused&&!st.stopPending&&st.retryAt&&now()>=st.retryAt&&!st.transfer)requestRoster();
  if(!st.paused&&st.stopPending&&now()-st.stopPending.at>(st.stopPending.emergency?2500:27000)){if(!st.stopPending.emergency){stopAll(true,'Parada general sin confirmar');}else drop('Emergencia no confirmada por BLE. Comprueba la parada y corta alimentación si es necesario.');return;}
 }
 render();
},150);
document.addEventListener('visibilitychange',()=>{st.paused=document.hidden;if(st.paused){if(current())stopAll(true,'PWA oculta: parada de seguridad');}else if(current()){heartbeat();st.retryAt=now();}render();});
window.addEventListener('pagehide',()=>{st.paused=true;if(current())stopAll(true,'Página cerrada');const d=st.device;if(d?.gatt?.connected)try{d.gatt.disconnect();}catch(_){};});
if('serviceWorker'in navigator&&window.isSecureContext)navigator.serviceWorker.register('./sw.js').catch(e=>log('Caché offline: '+e.message));
log(`LOCOMOTION ${BUILD} / protocolo v2`);render();
})();

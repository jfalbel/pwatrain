/* Locomotion F2.1 - espejo del contrato BLE en protocolo.h.
 * UMD para pruebas Node y uso directo en navegador (sin dependencias). */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.LM=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const VERSION=2,OP=Object.freeze({SET_LOCO:1,ALL_STOP:2,SET_RAMP:3,MAINT_ON:4,MAINT_OFF:5,FORCE:6,GET_ROSTER:7,SET_TUNING:8,SET_NAME:9,HEARTBEAT:10,ESTOP:11,ARM:12,SET_ACTIVE:13});
const MODE=Object.freeze({DISARMED:0,ARMING:1,ARMED:2,EMERGENCY:3,STOPPING:4});
const RESULTS=['OK','Datos inválidos','No preparado','Ocupado','Sin confirmación a tiempo','Rechazado','Límite de activas','Orden caducada'];
const REASONS=['arranque','parada solicitada','BLE perdido','heartbeat perdido','radio/locomotora perdida','cola saturada','mantenimiento','rearme no confirmado','fallo de radio','sesión nueva','rearme solicitado'];
const bytes=v=>v instanceof Uint8Array?v:new Uint8Array(v.buffer||v,v.byteOffset||0,v.byteLength);
const get16=(b,i)=>b[i]|b[i+1]<<8;
const get32=(b,i)=>(b[i]|b[i+1]<<8|b[i+2]<<16|b[i+3]<<24)>>>0;
const u16=x=>[x&255,(x>>>8)&255];const u32=x=>[x&255,(x>>>8)&255,(x>>>16)&255,(x>>>24)&255];
const signed=x=>x>127?x-256:x;
const validTune=(m,k,t)=>Number.isInteger(m)&&m>=1&&m<=50&&Number.isInteger(k)&&k>=1&&k<=100&&Number.isInteger(t)&&t>=0&&t<=2000;
function command(op,session,req=0,slot=255,payload=[]){if(!Number.isInteger(op)||op<1||op>13||!session||payload.length>11||!Number.isInteger(slot)||slot<0||slot>255)throw Error('CMD inválido');return Uint8Array.from([VERSION,op,...u32(session),...u16(req),slot,...payload]);}
function speedPayload(epoch,speed,ramp){if(!Number.isInteger(speed)||speed<-100||speed>100||!Number.isInteger(ramp)||ramp<0||ramp>15)throw Error('Consigna inválida');return [...u32(epoch),speed&255,ramp];}
function namePayloads(name){if(!/^[\x20-\x7E]{1,15}$/.test(name))throw Error('Nombre: 1–15 caracteres ASCII imprimibles');const b=Array.from(name,c=>c.charCodeAt(0)),out=[];for(let off=0;off<b.length;off+=9)out.push([off,b.length,...b.slice(off,off+9)]);return out;}
function decodeStatus(value){const b=bytes(value);if(b.length!==20||b[1]!==VERSION)return null;
 if(b[0]===83){if(b[2]>4||b[16]>64||b[17]>10||b[17]>b[16]||!get32(b,4)||!get32(b,8))return null;return {type:'S',mode:b[2],reason:b[3],session:get32(b,4),epoch:get32(b,8),revision:get32(b,12),count:b[16],active:b[17],flags:b[18],seq:b[19],maint:!!(b[18]&1),nvs:!!(b[18]&2),rf:!!(b[18]&4),heartbeat:!!(b[18]&8),canArm:!!(b[18]&16)};}
 if(b[0]===86){if(b[2]>=64||b[7]>3||b[8]>8||b[9]>15||[b[4],b[5],b[6]].some(x=>Math.abs(signed(x))>100)||!validTune(b[10],b[11],get16(b,12)))return null;return {type:'V',slot:b[2],flags:b[3],online:!!(b[3]&1),bound:!!(b[3]&2),neutral:!!(b[3]&4),armed:!!(b[3]&8),hal:!!(b[3]&16),nvs:!!(b[3]&32),tuning:!!(b[3]&64),target:signed(b[4]),locoTarget:signed(b[5]),applied:signed(b[6]),output:b[7],state:b[8],ramp:b[9],minDuty:b[10],kickDuty:b[11],kickMs:get16(b,12),epoch:get32(b,14),age:get16(b,18)};}
 if(b[0]===65){if(b[8]<1||b[8]>13||b[10]>7)return null;return {type:'A',session:get32(b,2),req:get16(b,6),op:b[8],slot:b[9],result:b[10],epoch:get32(b,11)};}
 return null;
}
class RosterAssembler{
 constructor(session,id){this.session=session;this.id=id;this.reset();}
 reset(){this.started=false;this.count=0;this.revision=0;this.meta=new Map();this.names=new Map();this.complete=false;}
 accept(value){const b=bytes(value);if(b.length!==20||b[0]!==82||b[1]!==VERSION||get16(b,2)!==this.id||this.complete)return null;const tag=b[4];
  if(tag===255){if(get32(b,10)!==this.session||b[5]>64)throw Error('Cabecera roster inválida');this.reset();this.started=true;this.count=b[5];this.revision=get32(b,6);return null;}
  if(!this.started)return null;
  if(tag===254){if(get32(b,10)!==this.session||get32(b,6)!==this.revision||b[5]!==this.count||this.meta.size!==this.count||this.names.size!==this.count)throw Error('Roster incompleto o incoherente');const loco=[],macs=new Set();let active=0;for(let i=0;i<this.count;i++){if(!this.meta.has(i)||!this.names.has(i))throw Error('Falta slot');const l={...this.meta.get(i),name:this.names.get(i)};if(macs.has(l.mac))throw Error('MAC duplicada');macs.add(l.mac);active+=Number(l.active);loco.push(l);}if(active>10)throw Error('Demasiadas activas');this.complete=true;return {revision:this.revision,loco};}
  const slot=tag&127;if(slot>=this.count)throw Error('Slot fuera del roster');
  if(tag&128){if(this.names.has(slot))throw Error('Nombre duplicado');const data=b.slice(5,20);const z=data.indexOf(0);const n=z<0?data:data.slice(0,z);if(!n.length||Array.from(n).some(c=>c<32||c>126)||(z>=0&&data.slice(z).some(c=>c!==0)))throw Error('Nombre inválido');this.names.set(slot,String.fromCharCode(...n));}
  else{if(this.meta.has(slot))throw Error('Slot duplicado');const m=b.slice(5,11);if((m[0]&1)||!m.some(x=>x)||b[11]>1||b[12]>15||b[17]>2||!validTune(b[13],b[14],get16(b,15)))throw Error('Datos de locomotora inválidos');this.meta.set(slot,{slot,mac:Array.from(m,x=>x.toString(16).padStart(2,'0')).join('').toUpperCase(),active:!!b[11],ramp:b[12],minDuty:b[13],kickDuty:b[14],kickMs:get16(b,15),type:['unknown','min','bemf'][b[17]]});}
  return null;
 }
}
// Planificador GATT de una sola sesion. No reutiliza caracteristica ni promesas.
// STOP purga mandos/config pendientes ANTES de encolarse; una escritura en vuelo
// no se puede cancelar: la epoca del control invalida mandos antiguos posteriores.
class Writer{
 constructor(write,onFault,timeout=900){this.write=write;this.onFault=onFault;this.timeout=timeout;this.closed=false;this.busy=false;this.normal=[];this.drives=new Map();this.hb=null;this.urgent=null;}
 clearNormal(reason='Cancelado por parada'){for(const j of this.normal.splice(0))j.reject(Error(reason));this.drives.clear();}
 close(){this.closed=true;this.clearNormal('Sesión cerrada');this.hb=null;this.urgent=null;}
 config(packets){if(this.closed)return Promise.reject(Error('Sesión cerrada'));if(this.normal.length+packets.length>24)return Promise.reject(Error('Cola local ocupada'));const done=Promise.all(packets.map(p=>new Promise((resolve,reject)=>{this.normal.push({p,resolve,reject});})));this.kick();return done.then(()=>undefined);}
 // config() agrega el lote completo antes de iniciar el envio.
 drive(slot,p){if(!this.closed){this.drives.set(slot,p);this.kick();}}
 heartbeat(p){if(!this.closed){this.hb=p;this.kick();}}
 stop(p){if(this.closed)return;this.clearNormal();this.hb=null;if(!this.urgent||this.urgent[1]!==OP.ESTOP||p[1]===OP.ESTOP)this.urgent=p;this.kick();}
 kick(){if(!this.busy&&!this.closed)void this.pump();}
 async pump(){if(this.busy||this.closed)return;this.busy=true;try{while(!this.closed){let p,j;if(this.urgent){p=this.urgent;this.urgent=null;}else if(this.hb){p=this.hb;this.hb=null;}else if(this.normal.length){j=this.normal.shift();p=j.p;}else if(this.drives.size){const first=this.drives.entries().next().value;this.drives.delete(first[0]);p=first[1];}else break;
   let timer;try{await Promise.race([Promise.resolve().then(()=>{if(this.closed)throw Error('Sesión cerrada');return this.write(p);}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Timeout de escritura GATT')),this.timeout);})]);if(this.closed)throw Error('Sesión cerrada');if(j)j.resolve();}catch(e){if(j)j.reject(e);if(!this.closed){this.close();this.onFault(e);}break;}finally{clearTimeout(timer);}
  }}finally{this.busy=false;if(!this.closed&&(this.urgent||this.hb||this.normal.length||this.drives.size))this.kick();}}
}
function posToVel(pos){const a=Math.min(100,Math.abs(Number(pos)));return Math.sign(pos)*(a<=50?Math.round(a/5):10+Math.round((a-50)*90/50));}
function velToPos(v){const a=Math.min(100,Math.abs(v|0));return Math.sign(v)*(a<=10?a*5:50+Math.round((a-10)*500/90)/10);}
// Bloqueo del PRIMER cruce. Requiere permanecer en cero, no refresca el plazo
// por intentos repetidos y permite retomar el mismo sentido.
function crossing(s,want,now,ms){const sign=Math.sign(want);if(!sign){if(s.zeroSince===null)s.zeroSince=now;return 0;}
 if(s.lastSide&&sign!==s.lastSide){if(s.zeroSince===null)s.zeroSince=now;if(now-s.zeroSince<ms)return 0;}
 s.lastSide=sign;s.zeroSince=null;return want;}
return {VERSION,OP,MODE,RESULTS,REASONS,command,speedPayload,namePayloads,decodeStatus,RosterAssembler,Writer,posToVel,velToPos,crossing,validTune,u16,u32,get16,get32};
});

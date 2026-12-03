'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 8098);
const DATA = process.env.SISU_DATA_DIR || '/data';
const DBFILE = path.join(DATA, 'sisu-accounts.json');
const PUBLIC = path.join(__dirname, 'public');
const HA_URL = 'http://supervisor/core/api';
const HA_TOKEN = process.env.SUPERVISOR_TOKEN;
const SESSION_TTL = 12 * 60 * 60 * 1000;
const ROOMS = [101,102,103,104,105,106,107,108,201,202,203,204,205,206,207,208,301,302,303,304,305,306,307,308,401,402,403,404,405,406];
const STATUSES = ['Nieustalony', 'Oczekuje na przyjazd', 'Zameldowany', 'Do sprzątania', 'Sprzątanie', 'Gotowy'];
const MUSIC_SELECT = 'input_select.sisu_muzyka_holu';
const MUSIC_STATIONS = Object.freeze({
  'Relaxing Piano':{
    url:'https://stream.laut.fm/relaxing-piano',
    description:'Spokojny fortepian i delikatne instrumentalne tło. Najbardziej elegancki, hotelowy klimat.'
  },
  'SomaFM Groove Salad':{
    url:'https://ice2.somafm.com/groovesalad-128-mp3',
    description:'Ambient i downtempo bez agresywnego rytmu. Nowoczesne, bardzo dyskretne tło.'
  },
  'SomaFM Beat Blender':{
    url:'https://ice2.somafm.com/beatblender-128-mp3',
    description:'Łagodny chillout i lekkie beaty. Trochę żywsze, nadal spokojne i premium.'
  },
  "Chante France 60's":{
    url:'https://chantefrance60s.ice.infomaniak.ch/chantefrance60s-128.mp3',
    description:'Francuskie klasyki lat 60.: chanson, retro i największe francuskie przeboje epoki.'
  },
  "Chante France 70's":{
    url:'https://chantefrance70s.ice.infomaniak.ch/chantefrance70s-128.mp3',
    description:'Francuskie klasyki lat 70.: elegancka chanson i popularne francuskie przeboje.'
  },
  'Crooner Radio Frenchy':{
    url:'https://direct.croonerradio.fr/croonerradio-frenchy-midfi.mp3',
    description:'Francuska chanson i stylowe francuskie standardy z różnych dekad. Bardzo hotelowy klimat.'
  },
  'SmoothJazz.com Global':{
    url:'https://smoothjazz.cdnstream1.com/2585_128.mp3',
    description:'Gładki jazz, saksofon, fortepian i spokojny groove. Eleganckie, bardzo dobre tło do holu premium.'
  }
});
const DEVICES = Object.freeze({
  ac:'climate.401_apartament',
  temp:'sensor.401_salon_temperatura_pomiar',
  acTemp:'sensor.401_apartament_room_temperature',
  tv:'media_player.401_salon_telewizor_ue55u8072huxxh',
  tvPower:'media_player.401_salon_401_salon_telewizor',
  hallAudio:'media_player.smart_audio_player_2',
  door:'binary_sensor.401_drzwi_wejsciowe_kontaktron_contact',
  zigbeeBridge:'binary_sensor.zigbee2mqtt_bridge_connection_state',
  windows:{
    'Salon prawe 1':'binary_sensor.401_salon_okno_prawe_kontaktron_1_contact',
    'Salon prawe 2':'binary_sensor.401_salon_okno_prawe_kontaktron_2_contact',
    'Salon lewe 1':'binary_sensor.401_salon_okno_lewe_kontaktron_1_contact',
    'Salon lewe 2':'binary_sensor.401_salon_okno_lewe_kontaktron_2_contact',
    'Sypialnia dachowe':'binary_sensor.401_sypialnia_okno_dachowe_kontaktron_1_contact'
  },
  motion:{
    'Salon':'binary_sensor.401_salon_pir_occupancy',
    'Sypialnia':'binary_sensor.401_sypialnia_pir_occupancy',
    'Łazienka':'binary_sensor.401_lazienka_pir_occupancy',
    'Przedpokój':'binary_sensor.401_przedpokoj_pir_occupancy'
  },
  batteries:{
    'Salon prawe okno 1':'sensor.401_salon_okno_prawe_kontaktron_1_battery',
    'Salon prawe okno 2':'sensor.401_salon_okno_prawe_kontaktron_2_battery',
    'Salon lewe okno 1':'sensor.401_salon_okno_lewe_kontaktron_1_battery',
    'Salon lewe okno 2':'sensor.401_salon_okno_lewe_kontaktron_2_battery',
    'Sypialnia dachowe':'sensor.401_sypialnia_okno_dachowe_kontaktron_1_battery',
    'Drzwi wejściowe':'sensor.401_drzwi_wejsciowe_kontaktron_battery',
    'PIR salon':'sensor.401_salon_pir_battery',
    'PIR sypialnia':'sensor.401_sypialnia_pir_battery',
    'PIR łazienka':'sensor.401_lazienka_pir_battery',
    'PIR przedpokój':'sensor.401_przedpokoj_pir_battery'
  },
  signal:{
    'Salon prawe okno 2':'sensor.0xa4c1387cbec14040_linkquality',
    'Salon lewe okno 2':'sensor.0xa4c138ca93d7662c_linkquality'
  },
  lights:{
    'Salon':'switch.401_salon_swiatlo',
    'Nad stołem':'switch.401_salon_nad_stolem_swiatlo',
    'Przedpokój':'switch.401_przedpokoj_oswietlenie',
    'Sypialnia':'switch.401_sypialnia_swiatlo',
    'Łazienka':'switch.401_lazienka_oswietlenie'
  },
  heating:{
    'Salon':'climate.401_salon_termostat',
    'Sypialnia':'climate.401_sypialnia_termostat',
    'Łazienka':'climate.401_lazienka_termostat'
  }
});
const sessions = new Map();
const attempts = new Map();
let bootstrapCode = null;
let accountDB = { users:[], audit:[] };

function loadAccounts(){
  fs.mkdirSync(DATA,{recursive:true,mode:0o700});
  if(fs.existsSync(DBFILE)){
    const data = JSON.parse(fs.readFileSync(DBFILE,'utf8'));
    if(!Array.isArray(data.users)) throw Error('Uszkodzona baza użytkowników SISU');
    accountDB = {users:data.users,audit:Array.isArray(data.audit)?data.audit:[]};
  } else {
    bootstrapCode = crypto.randomBytes(16).toString('hex');
    console.log('SISU: jednorazowy kod pierwszej konfiguracji: '+bootstrapCode);
    console.log('SISU: otwórz http://IP-SERWERA:8098 w lokalnej sieci. Kod jest widoczny tylko w dzienniku dodatku HA.');
  }
}
function saveAccounts(){
  const name=DBFILE+'.tmp-'+process.pid;
  fs.writeFileSync(name,JSON.stringify(accountDB),{encoding:'utf8',mode:0o600});
  fs.renameSync(name,DBFILE);
}
function audit(actor,action,detail){
  accountDB.audit.unshift({when:new Date().toISOString(),actor,action,detail:detail||null});
  accountDB.audit.length=Math.min(accountDB.audit.length,300);
  saveAccounts();
}
function passwordHash(pass,salt){
  return crypto.scryptSync(pass,Buffer.from(salt,'hex'),64,{N:16384,r:8,p:1}).toString('hex');
}
function makeUser(email,password,role){
  const salt=crypto.randomBytes(16).toString('hex');
  return {id:crypto.randomUUID(),email,role,salt,hash:passwordHash(password,salt),active:true,createdAt:new Date().toISOString()};
}
function verifyPass(pass,user){
  const found=passwordHash(pass,user.salt);
  return crypto.timingSafeEqual(Buffer.from(found,'hex'),Buffer.from(user.hash,'hex'));
}
function validEmail(v){
  return typeof v==='string'&&v.length<=254&&/^[^\s@<>]{1,64}@[^\s@<>]+\.[a-z]{2,}$/i.test(v.trim())
    ? v.trim().toLowerCase() : null;
}
function validPassword(v){return typeof v==='string'&&v.length>=14&&v.length<=128;}
function readCookie(req,name){
  const raw=String(req.headers.cookie||'');
  const part=raw.split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='));
  return part?part.slice(name.length+1):null;
}
function hashToken(v){return crypto.createHash('sha256').update(v).digest('hex');}
function sessionOf(req){
  const raw=readCookie(req,'sisu_sid');
  if(!raw||!/^[a-f0-9]{64}$/.test(raw))return null;
  const record=sessions.get(hashToken(raw));
  if(!record)return null;
  if(record.expires<=Date.now()){sessions.delete(hashToken(raw));return null;}
  const user=accountDB.users.find(x=>x.id===record.userId&&x.active);
  if(!user)return null;
  return {record,user};
}
function issueSession(res,req,user){
  const token=crypto.randomBytes(32).toString('hex');
  const csrf=crypto.randomBytes(24).toString('hex');
  const id=hashToken(token);
  sessions.set(id,{userId:user.id,csrf,expires:Date.now()+SESSION_TTL});
  if(sessions.size>2000) for(const [key,val] of sessions) if(val.expires<=Date.now())sessions.delete(key);
  const secure=isTls(req)?'; Secure':'';
  res.setHeader('Set-Cookie', 'sisu_sid='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200'+secure);
  return csrf;
}
function isTls(req){
  return !!(req.socket.encrypted || String(req.headers['x-forwarded-proto']||'').split(',')[0].trim()==='https');
}
function clearSession(req,res){
  const sid=readCookie(req,'sisu_sid');if(sid)sessions.delete(hashToken(sid));
  res.setHeader('Set-Cookie','sisu_sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'+(isTls(req)?'; Secure':''));
}
function send(res,code,data){
  res.statusCode=code;
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('Cache-Control','no-store');
  res.end(JSON.stringify(data));
}
function securityHeaders(res,req){
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'");
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','SAMEORIGIN');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  if(isTls(req))res.setHeader('Strict-Transport-Security','max-age=31536000');
}
function safeOrigin(req){
  const origin=req.headers.origin;
  if(!origin)return true;
  try{
    const u=new URL(origin);
    return (u.protocol==='https:'||u.protocol==='http:') && u.host===req.headers.host;
  }catch{return false;}
}
function jsonBody(req){
  return new Promise((resolve,reject)=>{
    if(!String(req.headers['content-type']||'').toLowerCase().startsWith('application/json')){
      reject(Object.assign(Error('Wymagany Content-Type application/json'),{status:415}));return;
    }
    let raw='',n=0;
    req.on('data',chunk=>{n+=chunk.length;if(n>32768){reject(Object.assign(Error('Zbyt duży formularz'),{status:413}));req.destroy();return;}raw+=chunk.toString('utf8')});
    req.on('end',()=>{try{const obj=JSON.parse(raw);if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error();resolve(obj)}catch{reject(Object.assign(Error('Nieprawidłowy JSON'),{status:400}))}});
    req.on('error',reject);
  });
}
function requireUser(req,res,roles){
  const ctx=sessionOf(req);
  if(!ctx){send(res,401,{error:'Wymagane logowanie'});return null;}
  if(roles && !roles.includes(ctx.user.role)){send(res,403,{error:'Brak uprawnień'});return null;}
  return ctx;
}
function csrfOk(req,res,ctx){
  if(!safeOrigin(req)){send(res,403,{error:'Nieprawidłowe pochodzenie żądania'});return false;}
  const t=req.headers['x-sisu-csrf'];
  if(typeof t!=='string' || t!==ctx.record.csrf){send(res,403,{error:'Wygasła sesja strony. Odśwież widok.'});return false;}
  return true;
}
function briefUser(user){return {id:user.id,email:user.email,role:user.role,active:user.active};}
function clientKey(req){
  // Only direct peer is trusted; never trust user-controlled X-Forwarded-For.
  return req.socket.remoteAddress||'unknown';
}
function blockedLogin(req){
  const now=Date.now(),key=clientKey(req), entry=attempts.get(key);
  if(entry&&entry.until>now)return true;
  if(entry&&entry.until<=now)attempts.delete(key);
  return false;
}
function recordFailedLogin(req){
  const key=clientKey(req),now=Date.now(),prev=attempts.get(key)||{count:0,until:now+15*60000};
  const entry=prev.until<now?{count:1,until:now+15*60000}:{count:prev.count+1,until:prev.until};
  if(entry.count>=8)entry.until=now+15*60000;
  attempts.set(key,entry);
  if(attempts.size>1000)for(const [id,r] of attempts)if(r.until<now)attempts.delete(id);
}
let overviewCache = null;
let overviewInFlight = null;
const OVERVIEW_TTL_MS = 4000;
function invalidateOverview(){ overviewCache=null; }
async function getOverview(fresh=false){
  const now=Date.now();
  if(!fresh&&overviewCache&&now-overviewCache.at<OVERVIEW_TTL_MS)return overviewCache.data;
  if(overviewInFlight)return overviewInFlight;
  overviewInFlight=(async()=>{
    const data=extractStates(await haApi('/states'));
    overviewCache={at:Date.now(),data};
    return data;
  })();
  try{return await overviewInFlight;}finally{overviewInFlight=null;}
}
async function haApi(endpoint,method='GET',payload){
  if(!HA_TOKEN)throw Object.assign(Error('Brak połączenia serwerowego z Home Assistant'),{status:503});
  const roomSignal=method==='GET'&&/^\/states\/input_text\.sisu_przyjazd_(?:[1-4]\d{2}|zielone_drzwi)$/.test(endpoint)&&
    (endpoint.endsWith('_zielone_drzwi')||ROOMS.includes(Number(endpoint.slice(-3))));
  const configuredTvRead=method==='GET'&&Object.values(privateWelcomeTargets).some(t=>endpoint==='/states/'+t.local);
  const arrivalRead=configuredTvRead||roomSignal||/^\/states\/(?:input_text\.sisu_przyjazd_(?:wejscie|304|401|402|403|404|405|406)|media_player\.(?:401_salon_telewizor_ue55u8072huxxh|apartament_402_402_salon_telewizor_ue55u8072huxxh|403_salon_403_salon_telewizor|404_salon_404_salon_telewizor))$/.test(endpoint)&&method==='GET';
  const autostartRead=/^\/states\/(?:input_button\.sisu_autostart_(?:303_salon|304_salon|305_salon|306_salon|307_salon|307_sypialnia|308_salon|401_salon|402_salon|402_sypialnia|403_salon|404_salon|405_salon|406_salon|406_sypialnia)|media_player\.(?:304_304_salon|307_307_sypialnia|apartament_402_402_sypialnia_telewizja_ue55u8072huxxh|405_salon_405_salon_telewizor|406_salon_406_salon_telewizor|406_salon_406_sypialnia_telewizor))$/.test(endpoint)&&method==='GET';
  const ttRead=/^\/services\/ttlock\/list_(?:passcodes|records)\?return_response$/.test(endpoint)&&method==='POST';
  if(!arrivalRead&&!autostartRead&&!ttRead&&!/^\/(states|services\/[a-z_]+\/[a-z_]+)$/.test(endpoint))throw Object.assign(Error('Niedozwolone żądanie HA'),{status:400});
  let response;
  try{
    response=await fetch(HA_URL+endpoint,{
      method, headers:{Authorization:'Bearer '+HA_TOKEN,Accept:'application/json','Content-Type':'application/json'},
      ...(payload?{body:JSON.stringify(payload)}:{}),
      signal:AbortSignal.timeout(ttRead?40000:9000),
      redirect:'manual'
    });
  }catch{throw Object.assign(Error('Serwer Home Assistant nie odpowiada'),{status:503});}
  if(!response.ok)throw Object.assign(Error('Home Assistant odrzucił polecenie ('+response.status+')'),{status:502});
  return response.json().catch(()=>null);
}
function roomId(n){return 'input_select.sisu_'+n+'_status_obslugi';}
function statusOf(entity){
  return entity&&entity.state!=='unavailable'&&entity.state!=='unknown'?entity.state:null;
}
function extractStates(states){
  if(!Array.isArray(states))throw Object.assign(Error('Nieprawidłowy odczyt HA'),{status:502});
  const map=new Map(states.map(x=>[x.entity_id,x]));
  const state=id=>map.get(id)||null;
  const one=id=>{const s=state(id);return s?{state:s.state,temperature:s.attributes?.current_temperature??null,target:s.attributes?.temperature??null,available:!['unknown','unavailable'].includes(s.state)}:{state:'unavailable',temperature:null,target:null,available:false};};
  const list=items=>Object.entries(items).map(([name,id])=>({name,...one(id)}));
  const rooms=ROOMS.map(n=>({number:n,floor:Math.floor(n/100),status:statusOf(state(roomId(n)))||'Nieustalony',connected:n===401}));
  // Samsung TV exposes reliable LAN power state; SmartThings is a fallback when the LAN entity drops.
  const tvNative=one(DEVICES.tv);
  const tv=tvNative.available?tvNative:one(DEVICES.tvPower);
  const audio=state(DEVICES.hallAudio);
  const audioAttrs=audio?.attributes||{};
  const musicLabel=v=>typeof v==='string'&&v.trim()?v.trim().slice(0,200):null;
  const audioVolume=audioAttrs.volume_level;
  return {
    checkedAt:new Date().toISOString(),
    rooms,
    hallMusic:{
      state:audio?.state||'unavailable',
      title:musicLabel(audioAttrs.media_title),
      artist:musicLabel(audioAttrs.media_artist),
      album:musicLabel(audioAttrs.media_album_name),
      source:musicLabel(audioAttrs.source),
      selected:statusOf(state(MUSIC_SELECT))||'Relaxing Piano',
      stations:Object.entries(MUSIC_STATIONS).map(([name,s])=>({name,description:s.description,preview:s.url})),
      volume:typeof audioVolume==='number'&&Number.isFinite(audioVolume)?Math.max(0,Math.min(1,audioVolume)):null,
      muted:audioAttrs.is_volume_muted===true,
      lastReported:audio?.last_reported||null
    },
    room401:{
      temperature:state(DEVICES.temp)&&Number.isFinite(Number(state(DEVICES.temp).state))?Number(state(DEVICES.temp).state):null,
      ac:one(DEVICES.ac),tv,door:one(DEVICES.door),zigbeeBridge:one(DEVICES.zigbeeBridge),windows:list(DEVICES.windows),motion:list(DEVICES.motion),batteries:list(DEVICES.batteries),signal:list(DEVICES.signal),lights:list(DEVICES.lights),heating:list(DEVICES.heating)
    }
  };
}
function choiceMap(group,name){
  return typeof name==='string' && Object.prototype.hasOwnProperty.call(group,name)?group[name]:null;
}
function halfStep(v,min,max){
  const n=Number(v);
  return Number.isFinite(n)&&n>=min&&n<=max&&Math.abs(n*2-Math.round(n*2))<1e-8?n:null;
}
async function control401(body){
  const kind=body.kind, name=body.name, value=body.value;
  let domain,action,entity,data={};
  if(kind==='light'&&['on','off'].includes(value)&&(entity=choiceMap(DEVICES.lights,name))){
    domain='switch';action=value==='on'?'turn_on':'turn_off';
  }else if(kind==='trv'&&(entity=choiceMap(DEVICES.heating,name))){
    const n=halfStep(value,8,28);if(n===null)throw Object.assign(Error('Temperatura grzejnika: 8–28°C co 0,5°C'),{status:400});
    domain='climate';action='set_temperature';data.temperature=n;
  }else if(kind==='ac'&&['off','heat','cool','dry','fan_only'].includes(value)){
    domain='climate';action='set_hvac_mode';entity=DEVICES.ac;data.hvac_mode=value;
  }else if(kind==='ac_temp'){
    const n=halfStep(value,16,30);if(n===null)throw Object.assign(Error('Temperatura Mitsubishi: 16–30°C co 0,5°C'),{status:400});
    domain='climate';action='set_temperature';entity=DEVICES.ac;data.temperature=n;
  }else if(kind==='tv'&&['on','off'].includes(value)){
    domain='media_player';action=value==='on'?'turn_on':'turn_off';entity=DEVICES.tvPower;
  }else throw Object.assign(Error('Nieobsługiwane polecenie'),{status:400});
  await haApi('/services/'+domain+'/'+action,'POST',{entity_id:entity,...data});
  return {kind,name:name||null,value,entity};
}
function createHotelExpert({dataDir,send,resolveDevice,requireUser,csrfOk,jsonBody,audit}){
  const TV_STAY_ROOMS=new Set(["301","302","303","304","305","306","307","308","401","402","403","404","405","406"]);
  const OPTIONS=path.join(dataDir,'options.json');
  const LANGUAGE_FILE=path.join(dataDir,'sisu-reservation-languages.json');
  const STAY_SECRET_FILE=path.join(dataDir,'sisu-stay-secret');
  const LANGUAGES=new Set(['pl','en','de','cs','uk','it','fr','es','no','nl']);
  const cache=new Map(), TTL=60000;
  let languageDb={reservations:{}};
  try{const x=JSON.parse(fs.readFileSync(LANGUAGE_FILE,'utf8'));if(x&&x.reservations&&typeof x.reservations==='object')languageDb=x;}catch{}
  function saveLanguages(){
    const tmp=LANGUAGE_FILE+'.tmp-'+process.pid;
    fs.writeFileSync(tmp,JSON.stringify(languageDb),{encoding:'utf8',mode:0o600});
    fs.renameSync(tmp,LANGUAGE_FILE);
  }
  function staySecret(){
    try{const v=fs.readFileSync(STAY_SECRET_FILE,'utf8').trim();if(/^[a-f0-9]{64}$/.test(v))return v;}catch{}
    const v=crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(STAY_SECRET_FILE,v,{encoding:'utf8',mode:0o600});
    return v;
  }
  function languageCode(v){
    v=String(v||'').trim().toLowerCase().replace(/_/g,'-');
    if(v==='nb'||v==='nn')v='no';if(v==='cz')v='cs';v=v.split('-')[0];
    return LANGUAGES.has(v)?v:'pl';
  }
  function languageFor(id){const x=languageDb.reservations[String(id)];return x&&LANGUAGES.has(x.language)?x.language:'pl';}
  function opaqueStayId(room,r){return crypto.createHmac('sha256',staySecret()).update([r.id,room,r.arrival||r.przyjazd,r.departure||r.wyjazd].join('|')).digest('hex').slice(0,32);}
  let alarmPmsConfigLogged=false;
  function opts(){
    try{
      const o=JSON.parse(fs.readFileSync(OPTIONS,'utf8'));
      if(!alarmPmsConfigLogged){
        alarmPmsConfigLogged=true;
        console.info('SISU PMS: options readable, enabled='+String(o.hotel_expert_enabled===true)+', endpoint_present='+String(!!o.hotel_expert_base_url));
      }
      return {enabled:o.hotel_expert_enabled===true,base:String(o.hotel_expert_base_url||'').replace(/\/$/,''),
        key:String(o.hotel_expert_api_key||''),writeKey:String(o.hotel_expert_write_api_key||''),
        authMode:String(o.hotel_expert_auth_mode||'axl_key'),wpUser:String(o.hotel_expert_wp_user||''),
        wpAppPassword:String(o.hotel_expert_wp_app_password||''),room401:String(o.hotel_expert_room_401||'')};
    }catch(e){
      if(!alarmPmsConfigLogged){
        alarmPmsConfigLogged=true;
        console.warn('SISU PMS: cannot read options ('+String(e&&e.code||e&&e.name||'unknown')+')');
      }
      return {enabled:false,base:'',key:'',writeKey:'',room401:''};
    }
  }
  function device(req,res){
    const tv=resolveDevice(req);
    if(!tv){send(res,401,{error:'Telewizor nie jest sparowany'});return null;}
    if(tv.mode!=='room'||!TV_STAY_ROOMS.has(String(tv.room))){send(res,403,{error:'Dane pobytu dostępne tylko dla przypisanego apartamentu'});return null;}
    return tv;
  }
  async function api(cfg,route,method='GET',body=null,useWrite=false){
    if(!cfg.enabled||!cfg.base)throw Object.assign(Error('Integracja AlfaPMS nie jest skonfigurowana'),{status:503});
    const sep=cfg.base.includes('?')?'&':'?';
    let response;
    try{
      const headers={Accept:'application/json'};
      if(useWrite){
        if(!cfg.writeKey)throw Object.assign(Error('Brak klucza zapisu AlfaPMS'),{status:503});
        headers['X-AXL-Key']=cfg.writeKey;
      }else if(cfg.authMode==='wp_basic'){
        if(!cfg.wpUser||!cfg.wpAppPassword)throw Object.assign(Error('Brak danych odczytu AlfaPMS'),{status:503});
        headers.Authorization='Basic '+Buffer.from(cfg.wpUser+':'+cfg.wpAppPassword,'utf8').toString('base64');
      }else{
        if(!cfg.key)throw Object.assign(Error('Brak klucza odczytu AlfaPMS'),{status:503});
        headers['X-AXL-Key']=cfg.key;
      }
      if(body!==null)headers['Content-Type']='application/json';
      response=await fetch(cfg.base+sep+'rest_route='+encodeURIComponent('/agency-xl/v1'+route),{
        method,headers,body:body===null?undefined:JSON.stringify(body),signal:AbortSignal.timeout(9000),redirect:'manual'
      });
    }catch(e){
      if(Number.isInteger(e&&e.status))throw e;
      throw Object.assign(Error('AlfaPMS nie odpowiada'),{status:503});
    }
    if(!response.ok)throw Object.assign(Error('HotelowyExpert odrzucił żądanie ('+response.status+')'),{status:502});
    if(response.status===204)return {};
    return response.json().catch(()=>({}));
  }
  async function guest(room){
    const cfg=opts(),key=String(room),hit=cache.get(key),now=Date.now();
    if(hit&&now-hit.at<TTL)return hit.data;
    const properties=await api(cfg,'/properties');
    const list=Array.isArray(properties)?properties:(Array.isArray(properties&&properties.value)?properties.value:[]);
    const code=String(room)==='401'&&cfg.room401?String(cfg.room401):String(room);
    const property=list.find(x=>String(x&&x.code)===code);
    if(!property)throw Object.assign(Error('Brak mapowania apartamentu '+String(room)+' w HotelowyExpert'),{status:404});
    const rdata=await api(cfg,'/reservations');
    const reservations=Array.isArray(rdata)?rdata:(Array.isArray(rdata&&rdata.rezerwacje)?rdata.rezerwacje:[]);
    const today=new Date().toISOString().slice(0,10);
    const active=reservations.filter(x=>String(x&&x.apartament)===String(property.id)&&x.status!=='cancelled'&&x.przyjazd<=today&&x.wyjazd>today)
      .sort((a,b)=>String(b.przyjazd).localeCompare(String(a.przyjazd)))[0]||null;
    const data={ok:true,room:String(room),source:'HotelowyExpert',reservation:active?{
      id:active.id,guestName:typeof active.gosc==='string'?active.gosc:null,arrival:active.przyjazd||null,departure:active.wyjazd||null,
      arrivalTime:active.godzina_przyjazdu||null,departureTime:active.godzina_wyjazdu||null,
      persons:Number(active.osob)||1,children:Number(active.dzieci)||0,status:active.status||null,channel:active.kanal||null,
      email:active.email||active.e_mail||null,phone:active.phone||active.telefon||null,
      contactReady:!!((active.email||active.e_mail)&&(active.phone||active.telefon))
    }:null};
    cache.set(key,{at:now,data});
    return data;
  }
  // PMS-backed reservation identity for the alarm. Includes checkout morning
  // until the actual departure time (unlike the legacy guest card's day filter).
  let alarmRawCache=null;
  async function alarmGuest(room){
    const cfg=opts();
    if(!/^\d{3}$/.test(String(room)))throw Object.assign(Error('Nieprawidłowy apartament'),{status:400});
    const now=Date.now();
    if(!alarmRawCache||now-alarmRawCache.at>30000){
      const [properties,rdata]=await Promise.all([api(cfg,'/properties'),api(cfg,'/reservations')]);
      alarmRawCache={at:Date.now(),
        properties:Array.isArray(properties)?properties:(Array.isArray(properties&&properties.value)?properties.value:[]),
        reservations:Array.isArray(rdata)?rdata:(Array.isArray(rdata&&rdata.rezerwacje)?rdata.rezerwacje:[])};
    }
    const roomCode=String(room)==='401'&&cfg.room401?String(cfg.room401):String(room);
    const property=alarmRawCache.properties.find(x=>String(x&&x.code)===roomCode);
    if(!property)throw Object.assign(Error('Brak mapowania apartamentu '+String(room)+' w PMS'),{status:503});
    const f=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',
      day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    const parts={};
    for(const q of f.formatToParts(new Date(now)))if(q.type!=='literal')parts[q.type]=q.value;
    const local=parts.year+'-'+parts.month+'-'+parts.day+' '+parts.hour+':'+parts.minute;
    const hh=(value,def)=>/^(?:[01]\d|2[0-3]):[0-5]\d/.test(String(value||''))?String(value).slice(0,5):def;
    const valid=/^\d{4}-\d{2}-\d{2}$/;
    const closed=new Set(['cancelled','canceled','anulowana','anulowany','no_show',
      'checked_out','wymeldowany','rejected','odrzucona']);
    const eligible=alarmRawCache.reservations.filter(x=>{
      if(!x||String(x.apartament)!==String(property.id))return false;
      if(closed.has(String(x.status||'').toLowerCase()))return false;
      if(!valid.test(String(x.przyjazd||''))||!valid.test(String(x.wyjazd||'')))return false;
      const arrival=String(x.przyjazd)+' '+hh(x.godzina_przyjazdu,'15:00');
      const departure=String(x.wyjazd)+' '+hh(x.godzina_wyjazdu,'11:00');
      return arrival<=local && local<departure;
    }).sort((a,b)=>String(b.przyjazd+' '+hh(b.godzina_przyjazdu,'15:00')).localeCompare(
                         String(a.przyjazd+' '+hh(a.godzina_przyjazdu,'15:00'))));
    if(eligible.length>1)throw Object.assign(Error('Niejednoznaczne rezerwacje 401'),{status:409});
    const record=eligible[0]||null;
    return {reservation:record?{
      id:record.id,arrival:record.przyjazd,departure:record.wyjazd,
      arrivalTime:hh(record.godzina_przyjazdu,'15:00'),
      departureTime:hh(record.godzina_wyjazdu,'11:00'),
      guestName:typeof record.gosc==='string'?record.gosc:null,
      persons:Number(record.osob)||1,children:Number(record.dzieci)||0,status:record.status||null
    }:null};
  }
  const welcomeName=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  let welcomeInFlight=null;
  async function welcomeStay(room,{code,key}={},keyFor){
    const cfg=opts(),now=Date.now();
    if(!code&&!/^[a-f0-9]{32}$/.test(key||''))return null;
    if(!alarmRawCache||now-alarmRawCache.at>30000){
      if(!welcomeInFlight)welcomeInFlight=Promise.all([api(cfg,'/properties'),api(cfg,'/reservations')])
        .then(([p,r])=>{alarmRawCache={at:Date.now(),properties:Array.isArray(p)?p:Array.isArray(p?.value)?p.value:[],
          reservations:Array.isArray(r)?r:Array.isArray(r?.rezerwacje)?r.rezerwacje:[]};})
        .finally(()=>{welcomeInFlight=null;});
      await welcomeInFlight;
    }
    const properties=alarmRawCache.properties.filter(x=>String(x?.code)===String(String(room)==='401'&&cfg.room401?cfg.room401:room));
    if(properties.length!==1)return null;
    const localDate=v=>{const t=Date.parse(String(v||''));return Number.isFinite(t)?new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit'}).format(t):'';};
    const denied=new Set(['cancelled','canceled','anulowana','anulowany','no_show','checked_out','wymeldowany','rejected','odrzucona']);
    const label=welcomeName(code?.name);
    // In a configured apartment, use the exact PMS booking number for reference-only labels.
    const ref=ROOMS.includes(Number(room))&&/^\d{3}$/.test(String(room))
      ? /^\s*rez(?:erwacja)?[ .:#_-]+(SISU-\d{4}-\d+)\s*$/i.exec(String(code?.name||''))?.[1]?.toUpperCase()
      : null;
    const refMatches=ref?alarmRawCache.reservations.filter(x=>String(x?.numer||'').trim().toUpperCase()===ref):[];
    if(ref&&refMatches.length!==1)return null;
    const identity=x=>keyFor?keyFor(x):opaqueStayId(room,x);
    const found=alarmRawCache.reservations.filter(x=>{
      if(!x?.id||String(x.apartament)!==String(properties[0].id)||denied.has(String(x.status||'').trim().toLowerCase()))return false;
      if(!/^\d{4}-\d{2}-\d{2}$/.test(x.przyjazd)||!/^\d{4}-\d{2}-\d{2}$/.test(x.wyjazd))return false;
      if(key){try{return identity(x)===key;}catch{return false;}}
      if(x.przyjazd!==localDate(code.start_date)||x.wyjazd!==localDate(code.end_date))return false;
      const guest=welcomeName(x.gosc);
      if(ref)return x===refMatches[0]&&['confirmed','potwierdzona'].includes(String(x.status||'').trim().toLowerCase());
      return /^(rez|rezerwacja) /.test(label)&&guest.length>=5&&(' '+label+' ').includes(' '+guest+' ');
    });
    if(found.length!==1)return null;
    const r=found[0],stayId=opaqueStayId(room,r),welcomeKey=identity(r);
    return {reservation:{arrival:r.przyjazd,departure:r.wyjazd},key:welcomeKey,
      context:{room:String(room),language:languageFor(r.id),stayId,stayStatus:'active'}};
  }
  async function patchReservation(id,changes){
    const cfg=opts();
    const result=await api(cfg,'/reservations/'+encodeURIComponent(String(id)),'PATCH',changes,true);
    cache.clear();
    return result;
  }
  function warsawDay(){
    const f=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit'});
    const p={};for(const q of f.formatToParts(new Date()))if(q.type!=='literal')p[q.type]=q.value;
    return p.year+'-'+p.month+'-'+p.day;
  }
  function addDays(day,n){const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
  async function getRoomContext(room,verifiedReservation){
    room=String(room);
    const empty={room,language:'pl',stayId:'',stayStatus:'vacant'};
    try{
      let reservation=verifiedReservation||(await alarmGuest(Number(room))).reservation;
      if(!reservation){
        const byDate=await guest(Number(room));
        reservation=byDate&&byDate.reservation||null;
      }
      if(!reservation)return empty;
      return {room,language:languageFor(reservation.id),stayId:opaqueStayId(room,reservation),stayStatus:'active'};
    }catch{
      return {room,language:'',stayId:'',stayStatus:'unknown',pmsError:true};
    }
  }
  async function publicReservations(){
    const cfg=opts();
    const [properties,rdata]=await Promise.all([api(cfg,'/properties'),api(cfg,'/reservations')]);
    const props=Array.isArray(properties)?properties:(Array.isArray(properties&&properties.value)?properties.value:[]);
    const reservations=Array.isArray(rdata)?rdata:(Array.isArray(rdata&&rdata.rezerwacje)?rdata.rezerwacje:[]);
    const roomById=new Map(props.map(x=>[String(x&&x.id),String(x&&x.code||'')]));
    const today=warsawDay(),limit=addDays(today,60);
    const closed=new Set(['cancelled','canceled','anulowana','anulowany','no_show','checked_out','wymeldowany','rejected','odrzucona']);
    return reservations.filter(r=>{
      const room=roomById.get(String(r&&r.apartament))||'';
      return /^\d{3}$/.test(room)&&!closed.has(String(r&&r.status||'').toLowerCase())&&
        String(r&&r.wyjazd||'')>=today&&String(r&&r.przyjazd||'')<=limit;
    }).map(r=>{
      const room=roomById.get(String(r.apartament)),saved=languageDb.reservations[String(r.id)];
      return {id:String(r.id),room,number:String(r.numer||''),arrival:String(r.przyjazd||''),departure:String(r.wyjazd||''),
        status:String(r.status||''),language:saved&&LANGUAGES.has(saved.language)?saved.language:'pl',assigned:!!(saved&&LANGUAGES.has(saved.language))};
    }).sort((a,b)=>a.arrival.localeCompare(b.arrival)||Number(a.room)-Number(b.room));
  }
  async function setReservationLanguage(id,language){
    id=String(id||'');
    if(!/^\d+$/.test(id))throw Object.assign(Error('Nieprawidłowa rezerwacja'),{status:400});
    if(language==='auto'){
      delete languageDb.reservations[id];saveLanguages();cache.clear();
      return {reservationId:id,language:'pl',assigned:false};
    }
    language=String(language||'').toLowerCase();
    if(!LANGUAGES.has(language))throw Object.assign(Error('Nieobsługiwany język'),{status:400});
    const cfg=opts(),reservation=await api(cfg,'/reservations/'+encodeURIComponent(id));
    if(Number(reservation&&reservation.id)!==Number(id))throw Object.assign(Error('Rezerwacja nie istnieje w ALFA PMS'),{status:404});
    languageDb.reservations[id]={language,updatedAt:new Date().toISOString()};
    saveLanguages();cache.clear();
    return {reservationId:id,language,assigned:true};
  }
  async function handleHotel(req,res,p){
    if(p==='/api/pms/reservations'){
      const ctx=requireUser(req,res,['admin','manager']);if(!ctx)return true;
      if(req.method!=='GET'){send(res,405,{error:'Metoda nieobsługiwana'});return true;}
      try{send(res,200,{ok:true,languages:[...LANGUAGES],reservations:await publicReservations(),checkedAt:new Date().toISOString()});}
      catch(e){send(res,Number.isInteger(e.status)?e.status:503,{error:e.message||'Błąd ALFA PMS'});}
      return true;
    }
    if(p==='/api/pms/language'){
      const ctx=requireUser(req,res,['admin','manager']);if(!ctx)return true;
      if(req.method!=='POST'){send(res,405,{error:'Metoda nieobsługiwana'});return true;}
      if(!csrfOk(req,res,ctx))return true;
      try{
        const body=await jsonBody(req),result=await setReservationLanguage(body.reservationId,String(body.language||''));
        audit(ctx.user.id,'pms_language',{reservationId:result.reservationId,language:body.language==='auto'?'auto':result.language});
        send(res,200,{ok:true,...result});
      }catch(e){send(res,Number.isInteger(e.status)?e.status:400,{error:e.message||'Nie udało się zapisać języka'});}
      return true;
    }
    if(p!=='/api/tv/hotel/guest')return false;
    if(req.method!=='GET'){send(res,405,{error:'Metoda nieobsługiwana'});return true;}
    const tv=device(req,res);if(!tv)return true;
    try{
      if(String(tv.room)!=='401'){
        // Read only the active stay in this TV's assigned room. No guest contact
        // details or raw reservation identifier are needed by the TV display.
        const context=await alarmGuest(Number(tv.room));
        const r=context.reservation;
        const reservation=r?{
          guestName:r.guestName,arrival:r.arrival,departure:r.departure,
          arrivalTime:r.arrivalTime,departureTime:r.departureTime,
          persons:r.persons,children:r.children,status:r.status
        }:null;
        send(res,200,{ok:true,room:String(tv.room),source:'HotelowyExpert',reservation});
      }else send(res,200,await guest(Number(tv.room)));
    }
    catch(e){send(res,Number.isInteger(e.status)?e.status:500,{error:e.message||'Błąd HotelowyExpert'});}
    return true;
  }
  return {handle:handleHotel,guest,alarmGuest,welcomeStay,patchReservation,getRoomContext,publicReservations,setReservationLanguage};
}
function createLateCheckout({dataDir,send,jsonBody,resolveDevice,hotelExpert}){
  const OPTIONS=path.join(dataDir,'options.json');
  const STATE=path.join(dataDir,'late-checkout.json');
  function opts(){
    try{
      const o=JSON.parse(fs.readFileSync(OPTIONS,'utf8'));
      return {
        mode:String(o.payu_mode||'mock'),
        base:String(o.payu_base_url||'https://secure.snd.payu.com').replace(/\/$/,''),
        posId:String(o.payu_pos_id||''),clientId:String(o.payu_client_id||''),clientSecret:String(o.payu_client_secret||''),
        secondKey:String(o.payu_second_key||''),buyerEmailFallback:String(o.payu_buyer_email_fallback||''),
        price:Number(o.late_checkout_price_grosz)||5000,hours:Number(o.late_checkout_hours)||2,
        defaultCheckin:String(o.late_checkout_default_checkin||'15:00'),defaultCheckout:String(o.late_checkout_default_checkout||'11:00')
      };
    }catch{return {mode:'mock',base:'https://secure.snd.payu.com',posId:'',clientId:'',clientSecret:'',secondKey:'',buyerEmailFallback:'',price:5000,hours:2,defaultCheckin:'15:00',defaultCheckout:'11:00'};}
  }
  function load(){
    try{const x=JSON.parse(fs.readFileSync(STATE,'utf8'));return x&&typeof x==='object'?x:{};}catch{return {};}
  }
  function save(x){
    const tmp=STATE+'.tmp-'+process.pid;
    fs.writeFileSync(tmp,JSON.stringify(x),{encoding:'utf8',mode:0o600});
    fs.renameSync(tmp,STATE);
  }
  function device(req,res){
    const tv=resolveDevice(req);
    if(!tv){send(res,401,{error:'Telewizor nie jest sparowany'});return null;}
    if(tv.mode!=='room'||String(tv.room)!=='401'){send(res,403,{error:'Late check-out dostępny tylko dla przypisanego apartamentu'});return null;}
    return tv;
  }
  function addHours(v,h){
    const m=/^(\d{2}):(\d{2})$/.exec(String(v||''));
    if(!m)return null;
    const total=(Number(m[1])*60+Number(m[2])+h*60)%(24*60);
    return String(Math.floor(total/60)).padStart(2,'0')+':'+String(total%60).padStart(2,'0');
  }
  async function snapshot(room){
    const cfg=opts(),g=await hotelExpert.guest(room),r=g&&g.reservation;
    if(!r)return {ok:true,available:false,reason:'Brak aktywnej rezerwacji'};
    const all=load(),record=all[String(r.id)]||null;
    const baseCheckout=r.departureTime||cfg.defaultCheckout;
    const newCheckout=record&&record.status==='COMPLETED'?record.newCheckout:addHours(baseCheckout,cfg.hours);
    return {ok:true,available:!(record&&record.status==='COMPLETED'),room:String(room),reservationId:r.id,
      arrival:r.arrival,departure:r.departure,checkinTime:r.arrivalTime||cfg.defaultCheckin,checkoutTime:record&&record.status==='COMPLETED'?record.newCheckout:baseCheckout,
      newCheckout,priceGrosz:cfg.price,pricePLN:(cfg.price/100).toFixed(2),hours:cfg.hours,paymentMode:cfg.mode,
      paid:!!(record&&record.status==='COMPLETED'),paymentStatus:record?record.status:null};
  }
  async function payuToken(cfg){
    const body=new URLSearchParams({grant_type:'client_credentials',client_id:cfg.clientId,client_secret:cfg.clientSecret});
    const r=await fetch(cfg.base+'/pl/standard/user/oauth/authorize',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body,signal:AbortSignal.timeout(10000)});
    const j=await r.json().catch(()=>({}));
    if(!r.ok||!j.access_token)throw Object.assign(Error('PayU: nie udało się pobrać tokena'),{status:502});
    return j.access_token;
  }
  async function createPayuOrder(cfg,req,reservation,code,newCheckout){
    if(!/^\d{6}$/.test(code))throw Object.assign(Error('Kod BLIK musi mieć 6 cyfr'),{status:400});
    if(!cfg.posId||!cfg.clientId||!cfg.clientSecret)throw Object.assign(Error('PayU nie jest skonfigurowane'),{status:503});
    const email=reservation.email||cfg.buyerEmailFallback;
    if(!email)throw Object.assign(Error('Brak e-maila gościa wymaganego przez płatność BLIK'),{status:409});
    const token=await payuToken(cfg);
    const extOrderId='sisu-late-'+reservation.id+'-'+Date.now();
    const payload={
      customerIp:req.socket.remoteAddress||'127.0.0.1',merchantPosId:cfg.posId,description:'SISU23 Late check-out +2h',
      currencyCode:'PLN',totalAmount:String(cfg.price),extOrderId,
      buyer:{email,firstName:String(reservation.guestName||'Gość').split(' ')[0]||'Gość',lastName:String(reservation.guestName||'SISU23').split(' ').slice(1).join(' ')||'SISU23',language:'pl'},
      products:[{name:'Late check-out do '+newCheckout,unitPrice:String(cfg.price),quantity:'1'}],
      payMethods:{payMethod:{type:'BLIK_AUTHORIZATION_CODE',value:code}}
    };
    const r=await fetch(cfg.base+'/api/v2_1/orders',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(payload),redirect:'manual',signal:AbortSignal.timeout(12000)});
    const j=await r.json().catch(()=>({}));
    if(!(r.status===201||r.status===302)||!j.orderId)throw Object.assign(Error('PayU: '+((j.status&&j.status.statusDesc)||'płatność nie została przyjęta')),{status:400});
    return {orderId:j.orderId,extOrderId};
  }
  async function payuStatus(cfg,orderId){
    const token=await payuToken(cfg);
    const r=await fetch(cfg.base+'/api/v2_1/orders/'+encodeURIComponent(orderId),{headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:AbortSignal.timeout(10000)});
    const j=await r.json().catch(()=>({}));
    if(!r.ok)throw Object.assign(Error('PayU: nie udało się sprawdzić płatności'),{status:502});
    const order=Array.isArray(j.orders)?j.orders[0]:null;
    return order&&order.status?order.status:'UNKNOWN';
  }
  async function fulfill(reservationId,newCheckout,meta){
    await hotelExpert.patchReservation(reservationId,{godzina_wyjazdu:newCheckout});
    const all=load(); all[String(reservationId)]={...(all[String(reservationId)]||{}),...meta,newCheckout,status:'COMPLETED',completedAt:new Date().toISOString()}; save(all);
  }
  async function handle(req,res,p){
    if(!['/api/tv/late-checkout','/api/tv/late-checkout/start','/api/tv/late-checkout/check'].includes(p))return false;
    // 402: a safe, read-only payment preview. Never accept real BLIK codes,
    // create PayU orders or change PMS reservations until production is verified.
    const paired=resolveDevice(req);
    if(paired&&paired.mode==='room'&&String(paired.room)==='402'){
      if(p!=='/api/tv/late-checkout'||req.method!=='GET'){
        send(res,503,{ok:false,error:'Płatności BLIK nie są jeszcze aktywne. Żadna opłata nie została pobrana.'});return true;
      }
      try{
        const cfg=opts(),r=(await hotelExpert.alarmGuest(402)).reservation;
        if(!r){send(res,200,{ok:true,room:'402',available:false,paymentMode:'preview',reason:'Brak aktywnej rezerwacji'});return true;}
        const checkout=r.departureTime||cfg.defaultCheckout;
        const next=addHours(checkout,cfg.hours);
        const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
        const valid=typeof next==='string'&&minutes(next)>minutes(checkout);
        send(res,200,{ok:true,room:'402',available:valid,paid:false,paymentMode:'preview',
          arrival:r.arrival,departure:r.departure,checkinTime:r.arrivalTime||cfg.defaultCheckin,
          checkoutTime:checkout,newCheckout:valid?next:null,priceGrosz:cfg.price,hours:cfg.hours,
          reason:valid?'Podgląd płatności BLIK – bez pobierania pieniędzy.':'Przedłużenie wymaga kontaktu z obsługą.'});
      }catch(e){send(res,503,{ok:false,error:'Nie można pobrać danych pobytu.'});}
      return true;
    }
    const tv=device(req,res);if(!tv)return true;
    try{
      const cfg=opts(),g=await hotelExpert.guest(Number(tv.room)),reservation=g&&g.reservation;
      if(!reservation){send(res,409,{error:'Brak aktywnej rezerwacji'});return true;}
      if(req.method==='GET'&&p==='/api/tv/late-checkout'){send(res,200,await snapshot(Number(tv.room)));return true;}
      if(req.method==='POST'&&p==='/api/tv/late-checkout/start'){
        const current=await snapshot(Number(tv.room));
        if(current.paid){send(res,409,{error:'Late check-out jest już opłacony',...current});return true;}
        if(cfg.mode==='mock'){
          await fulfill(reservation.id,current.newCheckout,{mode:'mock',amount:cfg.price});
          send(res,200,{ok:true,paid:true,status:'COMPLETED',test:true,newCheckout:current.newCheckout});return true;
        }
        const body=await jsonBody(req);
        const created=await createPayuOrder(cfg,req,reservation,String(body.blikCode||''),current.newCheckout);
        const all=load();all[String(reservation.id)]={mode:cfg.mode,status:'PENDING',amount:cfg.price,newCheckout:current.newCheckout,orderId:created.orderId,extOrderId:created.extOrderId,createdAt:new Date().toISOString()};save(all);
        send(res,200,{ok:true,paid:false,status:'PENDING',orderId:created.orderId,newCheckout:current.newCheckout});return true;
      }
      if(req.method==='POST'&&p==='/api/tv/late-checkout/check'){
        const all=load(),record=all[String(reservation.id)];
        if(!record){send(res,404,{error:'Brak rozpoczętej płatności'});return true;}
        if(record.status==='COMPLETED'){send(res,200,{ok:true,paid:true,status:'COMPLETED',newCheckout:record.newCheckout});return true;}
        if(cfg.mode==='mock'){send(res,200,{ok:true,paid:false,status:record.status});return true;}
        const status=await payuStatus(cfg,record.orderId);
        if(status==='COMPLETED')await fulfill(reservation.id,record.newCheckout,{...record,status:'COMPLETED'});
        else{record.status=status;all[String(reservation.id)]=record;save(all);}
        send(res,200,{ok:true,paid:status==='COMPLETED',status,newCheckout:record.newCheckout});return true;
      }
      send(res,405,{error:'Metoda nieobsługiwana'});return true;
    }catch(e){send(res,Number.isInteger(e.status)?e.status:500,{error:e.message||'Błąd late check-out'});return true;}
  }
  return {handle};
}
let hotelExpert=null,arrival=null;
const tvRegistry=require('./tv_registry')({
  dataDir:DATA,rooms:ROOMS,send,requireUser,csrfOk,jsonBody,audit,clientKey,
  getRoomContext:async room=>(await arrival?.welcomeContext(room))||(hotelExpert?await hotelExpert.getRoomContext(room):{room:String(room),language:'',stayId:'',stayStatus:'unknown'})
});
const tvWatchdog=require('./tv_watchdog')({targets:tvRegistry.watchdogTargets});
function tvSalonHost(room,zone='salon'){
  try{return String(JSON.parse(fs.readFileSync(path.join(DATA,'options.json'),'utf8'))['tv_'+room+'_'+zone+'_host']||'').trim();}
  catch{return '';}
}
const {isIPv4}=require('node:net');
const reservedWelcomeHosts=new Set(['192.168.1.238','192.168.1.210','192.168.1.230',
  ...['304','403','404','405','406'].flatMap(room=>[tvSalonHost(room),tvSalonHost(room,'sypialnia')])]);
// Existing SmartThings entity IDs, scoped to one verified salon each.
const exactWelcomeSalonEntities=Object.freeze({
  "303": "media_player.iii_pietro_303_salon",
  "305": "media_player.iii_pietro_305_salon",
  "306": "media_player.iii_pietro_306_salon",
  "308": "media_player.iii_pietro_55_crystal_uhd"
});
function readPrivateWelcomeTargets(){
  let entries;
  try{entries=JSON.parse(JSON.parse(fs.readFileSync(path.join(DATA,'options.json'),'utf8')).welcome_tv_targets||'{}');}
  catch{return {};}
  if(!entries||typeof entries!=='object'||Array.isArray(entries))return {};
  const valid=[];
  for(const [room,x] of Object.entries(entries)){
    if(!ROOMS.includes(Number(room))||!/^\d{3}$/.test(room)||['304','401','402','403','404','405','406'].includes(room))continue;
    const host=x?.host,local=x?.entity;
    if(typeof host!=='string'||!isIPv4(host)||!/^192\.168\.1\./.test(host)||/\.(?:0|255)$/.test(host)||reservedWelcomeHosts.has(host))continue;
    if(typeof local!=='string'||/sypialnia/.test(local))continue;
    if(exactWelcomeSalonEntities[room]!==local&&!new RegExp('^media_player\\.(?:apartament_)?'+room+'_(?:[a-z0-9]+_)*salon(?:_[a-z0-9]+)*$').test(local))continue;
    valid.push([room,{host,local,power:local}]);
  }
  return Object.fromEntries(valid.filter(([,v])=>valid.filter(([,w])=>v.host===w.host||v.local===w.local).length===1));
}
const privateWelcomeTargets=readPrivateWelcomeTargets();
const tvAutostart=require('./tv_autostart')({haApi,welcomeTargets:privateWelcomeTargets,host304:tvSalonHost('304'),host403:tvSalonHost('403'),host404:tvSalonHost('404'),host405:tvSalonHost('405'),host406Salon:tvSalonHost('406'),host406Bedroom:tvSalonHost('406','sypialnia'),host307Bedroom:tvSalonHost('307','sypialnia')});
const tvContent=require('./tv_content')({
  dataDir:DATA,rooms:ROOMS,send,requireUser,csrfOk,jsonBody,audit,resolveDevice:tvRegistry.resolveDevice
});
const tvComfort=require('./tv_comfort')({haApi,send,jsonBody,audit,resolveDevice:tvRegistry.resolveDevice});
hotelExpert=createHotelExpert({dataDir:DATA,send,resolveDevice:tvRegistry.resolveDevice,requireUser,csrfOk,jsonBody,audit});
const lateCheckout=createLateCheckout({dataDir:DATA,send,jsonBody,resolveDevice:tvRegistry.resolveDevice,hotelExpert});
const tvAlarm=require('./tv_alarm')({dataDir:DATA,send,jsonBody,resolveDevice:tvRegistry.resolveDevice,haApi,hotelExpert});
arrival=require('./tv_arrival')({dataDir:DATA,rooms:ROOMS,haApi,hasUniqueSalon:tvRegistry.hasUniqueSalon,
  resolveWakeTarget:room=>privateWelcomeTargets[room]||null,
  launchApp:room=>tvAutostart.launch(String(room)+'_salon'),
  getStay:(room,evidence)=>hotelExpert.welcomeStay(room,evidence,room==='401'?tvAlarm.welcomeKey401:room==='402'?tvAlarm.welcomeKey402:null)});
const tvWelcome=require('./tv_welcome')({dataDir:DATA,haApi,resolveDevice:tvRegistry.resolveDevice,send,jsonBody,arrival,rooms:ROOMS,
  getWelcomeStay402:async()=>({key:await tvAlarm.verifyStay402(),context:await hotelExpert.getRoomContext('402')})});
const hallAnnouncements=require('./hall_announcements')({haApi,send,requireUser,csrfOk,jsonBody,audit,invalidateOverview,hallAudio:DEVICES.hallAudio,haToken:HA_TOKEN});

async function handle(req,res){
  securityHeaders(res,req);
  const url=new URL(req.url||'/', 'http://local.invalid');
  const p=url.pathname;
  if(await tvContent.handle(req,res,p))return;
  if(await tvRegistry.handle(req,res,p))return;
  if(await tvWelcome.handle(req,res,p))return;
  if(await tvComfort.handle(req,res,p))return;
  if(await hotelExpert.handle(req,res,p))return;
  if(await lateCheckout.handle(req,res,p))return;
  if(await tvAlarm.handle(req,res,p))return;
  if(await hallAnnouncements.handle(req,res,p))return;
  if(req.method==='GET'&&['/','/app.js','/app.css','/tv_updates_admin.js','/tv_updates_admin.css'].includes(p)){
    const file=p==='/'?'index.html':p.slice(1);
    const type=p==='/'?'text/html; charset=utf-8':p.endsWith('.js')?'application/javascript; charset=utf-8':'text/css; charset=utf-8';
    return fs.readFile(path.join(PUBLIC,file),(err,bytes)=>{
      if(err){send(res,404,{error:'Nie znaleziono strony'});return;}
      res.setHeader('Content-Type',type);res.setHeader('Cache-Control','no-store');res.end(bytes);
    });
  }
  if(req.method==='GET'&&p==='/api/health')return send(res,200,{ok:true,configured:accountDB.users.length>0});
  if(req.method==='GET'&&p==='/api/session'){
    const ctx=sessionOf(req);
    return send(res,200,ctx?{configured:true,authenticated:true,user:briefUser(ctx.user),csrf:ctx.record.csrf}:{configured:accountDB.users.length>0,authenticated:false});
  }
  if(req.method==='POST'&&p==='/api/setup'){
    if(accountDB.users.length)return send(res,409,{error:'System jest już skonfigurowany'});
    if(!safeOrigin(req))return send(res,403,{error:'Nieprawidłowa domena'});
    if(blockedLogin(req))return send(res,429,{error:'Zbyt wiele prób; spróbuj później'});
    const body=await jsonBody(req);
    const email=validEmail(body.email);
    if(!email||!validPassword(body.password))return send(res,400,{error:'Podaj prawidłowy e-mail i hasło minimum 14 znaków'});
    const provided=typeof body.code==='string'?body.code:'';
    if(!bootstrapCode||provided.length!==bootstrapCode.length||!crypto.timingSafeEqual(Buffer.from(provided),Buffer.from(bootstrapCode))){
      recordFailedLogin(req);return send(res,403,{error:'Niepoprawny kod pierwszej konfiguracji'});
    }
    const admin=makeUser(email,body.password,'admin');
    accountDB.users.push(admin);saveAccounts();
    bootstrapCode=null;
    const csrf=issueSession(res,req,admin);
    audit(admin.id,'setup','Konto administratora');
    return send(res,200,{ok:true,user:briefUser(admin),csrf});
  }
  if(req.method==='POST'&&p==='/api/login'){
    if(!accountDB.users.length)return send(res,409,{error:'Najpierw przeprowadź konfigurację'});
    if(!safeOrigin(req))return send(res,403,{error:'Nieprawidłowa domena'});
    if(blockedLogin(req))return send(res,429,{error:'Zbyt wiele prób logowania; spróbuj później'});
    const body=await jsonBody(req);
    const email=validEmail(body.email);
    const user=email&&accountDB.users.find(x=>x.email===email&&x.active);
    let good=false;
    if(typeof body.password==='string'&&body.password.length<=128 && user){
      good=verifyPass(body.password,user);
    }
    if(!good){recordFailedLogin(req);return send(res,401,{error:'Nieprawidłowy login lub hasło'});}
    attempts.delete(clientKey(req));
    const csrf=issueSession(res,req,user);
    return send(res,200,{ok:true,user:briefUser(user),csrf});
  }
  if(req.method==='POST'&&p==='/api/logout'){
    const ctx=requireUser(req,res);if(!ctx)return;
    if(!csrfOk(req,res,ctx))return;
    clearSession(req,res);return send(res,200,{ok:true});
  }
  if(req.method==='GET'&&p==='/api/overview'){
    const ctx=requireUser(req,res);if(!ctx)return;
    return send(res,200,{ok:true,...await getOverview(url.searchParams.get('fresh')==='1')});
  }
  if(req.method==='POST'&&p==='/api/room-status'){
    const ctx=requireUser(req,res,['admin','manager']);if(!ctx)return;
    if(!csrfOk(req,res,ctx))return;
    const body=await jsonBody(req);
    const n=Number(body.room);
    if(!Number.isInteger(n)||!ROOMS.includes(n)||!STATUSES.includes(body.status))return send(res,400,{error:'Nieprawidłowy lokal lub status'});
    await haApi('/services/input_select/select_option','POST',{entity_id:roomId(n),option:body.status});
    invalidateOverview();
    audit(ctx.user.id,'room_status',{room:n,status:body.status});
    return send(res,200,{ok:true,room:n,status:body.status});
  }
  if(req.method==='POST'&&p==='/api/control'){
    const ctx=requireUser(req,res,['admin','manager']);if(!ctx)return;
    if(!csrfOk(req,res,ctx))return;
    const body=await jsonBody(req);
    if(Number(body.room)!==401)return send(res,400,{error:'Sterowanie dostępne tylko dla podłączonego apartamentu 401'});
    const action=await control401(body);
    invalidateOverview();
    audit(ctx.user.id,'control_401',action);
    return send(res,200,{ok:true,accepted:true,action});
  }
  if(req.method==='POST'&&p==='/api/music'){
    const ctx=requireUser(req,res,['admin','manager']);if(!ctx)return;
    if(!csrfOk(req,res,ctx))return;
    const body=await jsonBody(req);
    const station=typeof body.station==='string'?body.station:'';
    const selected=MUSIC_STATIONS[station];
    if(!selected)return send(res,400,{error:'Nieznana stacja radiowa'});
    await haApi('/services/input_select/select_option','POST',{entity_id:MUSIC_SELECT,option:station});
    await haApi('/services/media_player/play_media','POST',{entity_id:DEVICES.hallAudio,media_content_id:selected.url,media_content_type:'music'});
    invalidateOverview();
    audit(ctx.user.id,'hall_music',{station});
    return send(res,200,{ok:true,station});
  }
  if(req.method==='POST'&&p==='/api/music/volume'){
   const ctx=requireUser(req,res,['admin','manager']);if(!ctx)return;
   if(!csrfOk(req,res,ctx))return;
   const body=await jsonBody(req);
   const volume=body.volume;
   if(typeof volume!=='number'||!Number.isInteger(volume)||volume<0||volume>100)
     return send(res,400,{error:'Głośność musi być liczbą od 0 do 100%'});
   await haApi('/services/media_player/volume_set','POST',{entity_id:DEVICES.hallAudio,volume_level:volume/100});
   await haApi('/services/input_number/set_value','POST',{entity_id:'input_number.sisu_glosnosc_holu',value:volume});
   invalidateOverview();
   audit(ctx.user.id,'hall_volume',{volume});
   return send(res,200,{ok:true,volume});
 }
 if(req.method==='POST'&&p==='/api/music/mute'){
   const ctx=requireUser(req,res,['admin','manager']);if(!ctx)return;
   if(!csrfOk(req,res,ctx))return;
   const body=await jsonBody(req);
   if(typeof body.muted!=='boolean')
     return send(res,400,{error:'Nieprawidłowa komenda wyciszenia'});
   await haApi('/services/media_player/volume_mute','POST',{entity_id:DEVICES.hallAudio,is_volume_muted:body.muted});
   invalidateOverview();
   audit(ctx.user.id,'hall_mute',{muted:body.muted});
   return send(res,200,{ok:true,muted:body.muted});
 }
 if(req.method==='GET'&&p==='/api/users'){
    const ctx=requireUser(req,res,['admin']);if(!ctx)return;
    return send(res,200,{ok:true,users:accountDB.users.map(briefUser),audit:accountDB.audit.slice(0,40)});
  }
  if(req.method==='POST'&&p==='/api/users'){
    const ctx=requireUser(req,res,['admin']);if(!ctx)return;
    if(!csrfOk(req,res,ctx))return;
    const body=await jsonBody(req);
    const email=validEmail(body.email);
    if(!email||!validPassword(body.password)||body.role!=='manager')return send(res,400,{error:'Podaj e-mail, rolę manager i hasło minimum 14 znaków'});
    if(accountDB.users.some(x=>x.email===email))return send(res,409,{error:'Konto z tym adresem już istnieje'});
    const user=makeUser(email,body.password,'manager');
    accountDB.users.push(user);
    audit(ctx.user.id,'create_manager',{user:user.email});
    return send(res,200,{ok:true,user:briefUser(user)});
  }
  if(req.method==='POST'&&p==='/api/users/disable'){
    const ctx=requireUser(req,res,['admin']);if(!ctx)return;
    if(!csrfOk(req,res,ctx))return;
    const body=await jsonBody(req);
    const member=accountDB.users.find(x=>x.id===body.id);
    if(!member||member.role==='admin'||member.id===ctx.user.id)return send(res,403,{error:'Nie można zablokować administratora'});
    member.active=!member.active;
    for(const [key,session] of sessions)if(session.userId===member.id)sessions.delete(key);
    audit(ctx.user.id,'toggle_manager',{user:member.email,active:member.active});
    return send(res,200,{ok:true,active:member.active});
  }
  return send(res,404,{error:'Nie znaleziono zasobu'});
}
loadAccounts();
// Diagnostics only: one outbound HTTPS request at startup. Never modifies router or DNS.
(async () => {
  try {
    const response = await fetch('https://api.ipify.org?format=json', {signal: AbortSignal.timeout(7000)});
    if (!response.ok) throw Error('upstream status');
    const data = await response.json();
    const ip = typeof data.ip === 'string' ? data.ip.trim() : '';
    if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip))
      console.log('SISU: egress public IPv4: ' + ip);
    else console.log('SISU: public IPv4 unavailable');
  } catch (err) {
    console.log('SISU: public IPv4 probe failed');
  }
})();
http.createServer((req,res)=>{
  Promise.resolve(handle(req,res)).catch(err=>{
    console.error('SISU request failed:',err?.message||'unknown');
    if(!res.writableEnded)send(res,Number.isInteger(err?.status)?err.status:500,{error:err?.status?err.message:'Błąd serwera SISU'});
  });
}).listen(PORT,process.env.SISU_BIND_HOST||'0.0.0.0',()=>console.log('SISU panel działa na porcie '+PORT));

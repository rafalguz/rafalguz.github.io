'use strict';
const {isIPv4}=require('node:net');
// Fixed LAN endpoints; bounded launch, verify foreground, no continuous force or power-on.
module.exports=function createTvAutostart({haApi,welcomeTargets={},host304,host403,host404,host405,host406Salon,host406Bedroom,host307Bedroom,logger=console,autoPoll=true,now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms)),requestImpl}){
  const app='RGKSISU232.Sisu23TV';
  const isSisuLan=host=>typeof host==='string'&&isIPv4(host)&&/^192\.168\.1\./.test(host)&&!/[.](?:0|255)$/.test(host);
  const lan403=isSisuLan(host403),lan404=isSisuLan(host404),lan405=isSisuLan(host405);
  const reserved304=new Set(['192.168.1.238','192.168.1.210','192.168.1.230',host403,host404,host405,host406Salon,host406Bedroom]);
  const devices=Object.freeze({
    ...(isSisuLan(host304)&&!reserved304.has(host304)?{'304_salon':{host:host304,local:'media_player.304_304_salon'}}:{}),
    ...(isSisuLan(host406Salon)&&host406Salon!==host406Bedroom?{'406_salon':{host:host406Salon,local:'media_player.406_salon_406_salon_telewizor'}}:{}),
    ...(isSisuLan(host406Bedroom)&&host406Salon!==host406Bedroom?{'406_sypialnia':{host:host406Bedroom,local:'media_player.406_salon_406_sypialnia_telewizor'}}:{}),
    '401_salon':{host:'192.168.1.238',local:'media_player.401_salon_telewizor_ue55u8072huxxh'},
    '402_salon':{host:'192.168.1.210',local:'media_player.apartament_402_402_salon_telewizor_ue55u8072huxxh'},
    '402_sypialnia':{host:'192.168.1.230',local:'media_player.apartament_402_402_sypialnia_telewizja_ue55u8072huxxh'},
    ...(lan403?{'403_salon':{host:host403,local:'media_player.403_salon_403_salon_telewizor'}}:{}),
    ...(lan405?{'405_salon':{host:host405,local:'media_player.405_salon_405_salon_telewizor'}}:{}),
    ...(lan404?{'404_salon':{host:host404,local:'media_player.404_salon_404_salon_telewizor'}}:{})
  });
  // Opt in only the five commissioned salon targets; 301/302 already use native HA.
  const salons=Object.fromEntries(['303','305','306','307','308']
    .filter(room=>Object.hasOwn(welcomeTargets,room)).map(room=>[room+'_salon',welcomeTargets[room]]));
  const usedHosts=new Set([...Object.values(devices),...Object.values(welcomeTargets)].map(t=>t.host));
  const bedroom=isSisuLan(host307Bedroom)&&!usedHosts.has(host307Bedroom)
    ?{'307_sypialnia':{host:host307Bedroom,local:'media_player.307_307_sypialnia'}}:{};
  const signalTargets=Object.freeze({...devices,...salons,...bedroom});
  const launchTargets={...Object.fromEntries(Object.entries(welcomeTargets).map(([r,t])=>[r+'_salon',t])),...signalTargets};
  const boot=now(),seen=new Map(),jobs=new Map(),polling=new Set(),ready=new Set();
  const read=id=>haApi('/states/'+id).then(x=>x?.state);
  const isOn=async tv=>(await read(tv.local))==='on';
  async function request(tv,method){
    if(requestImpl)return requestImpl(tv.host,method);
    const response=await fetch('http://'+tv.host+':8001/api/v2/applications/'+app,{method,signal:AbortSignal.timeout(4500),redirect:'error'});
    if(!response.ok)throw Error('Samsung HTTP '+response.status);
    return method==='GET'?response.json():null;
  }
  const visible=x=>x?.id===app&&x.running===true&&x.visible===true;
  function launch(name){
    if(!Object.hasOwn(launchTargets,name))return Promise.resolve(false);
    if(jobs.has(name))return jobs.get(name);
    const tv=launchTargets[name],deadline=now()+30000;
    const task=(async()=>{
      for(let i=0;i<3&&now()<deadline;i++){
        try{
          if(!await isOn(tv))return false;
          const status=await request(tv,'GET');
          if(visible(status)){logger.info('SISU autostart '+name+': verified visible');return true;}
          if(status?.id!==app)throw Error('Unexpected application status');
          if(now()>=deadline||!await isOn(tv))return false;
          await request(tv,'POST');
          await sleep(1800);
          if(visible(await request(tv,'GET'))&&await isOn(tv)){logger.info('SISU autostart '+name+': launched and verified visible');return true;}
        }catch(e){logger.warn('SISU autostart '+name+': attempt '+(i+1)+' failed: '+String(e?.message||'unavailable'));}
        if(i<2&&now()<deadline)await sleep(2000);
      }
      logger.warn('SISU autostart '+name+': app visibility not confirmed');
      return false;
    })().finally(()=>jobs.delete(name));
    jobs.set(name,task);
    return task;
  }
  async function pollOne(name){
    if(!Object.hasOwn(signalTargets,name)||polling.has(name))return;
    polling.add(name);
    try{
      const signal=await read('input_button.sisu_autostart_'+name);
      if(!ready.has(name)){ready.add(name);logger.info('SISU autostart '+name+': signal ready');}
      const ts=Date.parse(signal);
      if(!Number.isFinite(ts)||ts<boot-2000||now()-ts>45000||ts>now()+5000||seen.get(name)===signal)return;
      seen.set(name,signal);
      await launch(name);
    }catch(e){if(ready.delete(name))logger.warn('SISU autostart '+name+': signal read unavailable');}
    finally{polling.delete(name);}
  }
  if(autoPoll){
    const tick=()=>{for(const name of Object.keys(signalTargets))void pollOne(name);};
    tick();
    const timer=setInterval(tick,2500);timer.unref?.();
  }
  return {launch,pollOne};
};

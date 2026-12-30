const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
// Test-only access is injected into the served copy, never the production HTML.
const instrumented = source.replace('  /* ===================== Arranque ===================== */\n  init();', `
  window.appTest = {
    init, initDB, defaultState, persist, storageGet, storageSet, dbSet, dbGet, dbReadAllWithCursor,
    handleAuthClick,ensureToken,requestDriveAuthorization,restoreDriveAuthorization,expireDriveAuthorization,driveTokenValid,silentTokenRenew,saveDriveSession,loadDriveSession,fetchDrive,disconnectDrive,failDriveAuthAttempt,
    get authAttempt(){return driveAuthAttempt;},get authToken(){return driveAccessToken;},get authExpiry(){return driveTokenExpiry;},get authEmail(){return driveUserEmail;},get identityPending(){return driveIdentityPending;},
    restoreAuthForTest(){driveSessionLoaded=false;restoreDriveAuthorization();},
    pauseTask,
    buildAiControlPrompt,parseAiControlPlan,applyAiControlPlan,checkStrictAlarms,activeOverdueStrictAlarms,armAllStrictAlarmsAndroid,setStrictAlarm,hasStrictAlarm,
    loanQuote,loanState,requestLoan,repayLoan,canRepayLoan,validateLoans,
    setLoanCommit(fn){commitLoanSnapshot=fn;},
    parseDriveArchiveLink,validArchiveDate,archiveEntries,filteredArchiveEntries,saveArchiveEntry,editArchiveEntry,deleteArchiveEntry,openArchivePreview,closeArchivePreview,computeBackupRichness,
    validateBackup, buildMasterBackupJSON, importMasterBackup, commitRestoredBackup,
    saveRecoveryPoint, showRecoveryPoints, uploadDriveBackup, autoRestoreFromDrive,
    periodSummary, openAIPlanPreview, validateAIPlan, generateAIPlan, resetAll,
    rpgState,xpForLevel,nowMs,openShopModal,welcomeAvailability,claimWelcomePack,
      beginNativeRequest,receiveNativeAck,cancelNativeRequest,dispatchNativeRequest,nativeWaiting,handleNativeReturn,refreshGoogleFromGesture,
      studyList,pendingStudy,activeStudy,settleStudies,resolveStudy,closeStudyProof,openStudyProof,
      get nativeRequest(){return nativeRequest;},
    setNativeLaunch(fn){launchNativeTimer=fn;},
    useRpgItem,useBooster,checkDeadlineAlarms,enableAlarm,taskCoinAmount,openEditEvidenceModal,openViewEvidenceModal,saveEvidence,addCoins,useCoin,buyShopItem,updateLiveTimers,tickCoins,markDone,unmarkDone,creditCompletionCoins,
    setNow(fn){nowMs=function(){return Number.isFinite(nativeActivationNow)?nativeActivationNow:fn();};},
    setEmergencyColdShowerSec(s){EMERGENCY_COLD_SHOWER_SEC=s;},
    tickEmergencyFlow,emergencyFlowActive,
    setWelcomeDay(fn){welcomeDay=fn;},
    todayStr, addDays, render, renderEstadisticas,
    get state(){return state;}, get dirty(){return bitacora_needs_sync;},
    get ready(){return dataReady;}, get revision(){return localRevision;},
    get conflict(){return syncConflict;}, get saveFailed(){return localSaveFailed;},
    async seed(patch){
      await initDB(); state = Object.assign(defaultState(), patch);
      state.tracking.autoStartEnabled = false; dataReady = true;
      await persist(); render();
    },
    setStorage(fn){storageSet=fn;},
    setCommit(fn){commitRestoredBackup=fn;},
    setDrive(known){driveAccessToken='test-token';driveTokenExpiry=Date.now()+3600000;setKnownRemoteModTime(known);},
    setClean(){markSyncComplete(localRevision);},
    setKey(key){setGroqKey(key);},
    showStats(){activeTab='estadisticas';render();},
    setStatsOffset(n){statsOffsetDays=n;},
    async points(){return await dbGetAppData(RECOVERY_KEY)||[];}
  };
`);
assert.notEqual(instrumented, source, 'test injection anchor must exist');

let browser, server, origin;
before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/test.html') { res.setHeader('Content-Type', 'text/html'); res.end(instrumented); }
    else if (req.url === '/index.html' || req.url === '/') { res.setHeader('Content-Type','text/html');res.end(source); }
    else if (req.url === '/sw.js') { res.setHeader('Content-Type','application/javascript');res.end(fs.readFileSync(path.join(root,'sw.js'))); }
    else if (req.url === '/manifest.json') { res.setHeader('Content-Type','application/json');res.end('{"name":"Bitácora","start_url":"/index.html","display":"standalone"}'); }
    else if (/icon-\d+\.png/.test(req.url)) {res.setHeader('Content-Type','image/png');res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ioAAAAASUVORK5CYII=','base64'));}
    else if (req.url.startsWith('/finanzas/')) {
      const safePath = path.join(root, req.url.split('?')[0]);
      if (fs.existsSync(safePath) && safePath.startsWith(path.join(root, 'finanzas'))) {
        res.setHeader('Content-Type', safePath.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8');
        res.end(fs.readFileSync(safePath));
      } else { res.statusCode=404;res.end('Not found'); }
    }
    else { res.statusCode=404;res.end('Not found'); }
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({headless:true, executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, args:['--no-sandbox']});
});
after(async()=>{await browser?.close(); await new Promise(resolve=>server?.close(resolve));});

async function withPage(fn, options={}) {
  const context = await browser.newContext({viewport:{width:393,height:851},timezoneId:'America/La_Paz',serviceWorkers:options.serviceWorkers||'block'});
  await context.route('**/*', route=>{
    if(route.request().url().startsWith(origin)) return route.continue();
    return route.abort();
  });
  const page = await context.newPage();
  const errors=[];page.on('pageerror',err=>errors.push(err.message));
  try { await page.goto(origin+'/test.html'); await page.waitForFunction(()=>window.appTest); await fn(page,context); assert.deepEqual(errors,[],'no unhandled browser errors'); }
  finally { await context.close(); }
}

test('startup, mobile navigation, daily task persistence, original controls',async()=>withPage(async page=>{
  await page.evaluate(()=>appTest.init());
  await page.waitForFunction(()=>appTest.ready);
  await page.evaluate(()=>{appTest.state.tracking.autoStartEnabled=false;});
  await page.locator('form[data-action="add-task"] input[name="text"]').fill('Leer con la familia');
  await page.locator('form[data-action="add-task"] button[type="submit"]').click();
  await page.waitForFunction(async()=>JSON.parse(await appTest.storageGet('bitacora-app-data')).oneoff.some(t=>t.text==='Leer con la familia'));
  assert.match(await page.locator('#app').innerText(),/Leer con la familia/);
  assert.equal(await page.locator('[data-action="open-class-recorder"]').count(),0);
  assert.equal(await page.locator('[data-action="toggle-master"]').count(),1);
  const order=await page.evaluate(()=>{
    const task=document.querySelector('form[data-action="add-task"]');const focus=document.querySelector('.master-switch-panel');
    return !!(focus.compareDocumentPosition(task)&Node.DOCUMENT_POSITION_FOLLOWING);
  });assert.equal(order,true);
  for (const tab of ['calendario','habitos','proyectos','estadisticas','tienda','evidencias','hoy']) {
    await page.locator(`.nav-btn[data-tab="${tab}"]`).click();
    assert.ok((await page.locator('#app').innerText()).length>0);
  }
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);assert.equal(overflow,false);
  await page.reload();await page.evaluate(()=>appTest.init());await page.waitForFunction(()=>appTest.ready);
  assert.match(await page.locator('#app').innerText(),/Leer con la familia/);
}));

test('corrupt stored JSON remains intact and startup refuses to overwrite it',async()=>withPage(async page=>{
  const result=await page.evaluate(async()=>{
    await appTest.initDB();await appTest.storageSet('bitacora-app-data','{corrupt');appTest.init();
    await new Promise(r=>setTimeout(r,100));
    return {ready:appTest.ready,raw:await appTest.storageGet('bitacora-app-data'),message:document.getElementById('app').textContent};
  });assert.equal(result.ready,false);assert.equal(result.raw,'{corrupt');assert.match(result.message,/No se pudo abrir/);
}));

test('failed local write is visible and export still uses the latest in-memory state',async()=>withPage(async page=>{
  const result=await page.evaluate(async()=>{
    await appTest.seed({});appTest.setStorage(async()=>false);appTest.state.oneoff.push({id:'unsaved',text:'No perder',date:appTest.todayStr()});
    const saved=await appTest.persist();const backup=await appTest.buildMasterBackupJSON();
    return {saved,dirty:appTest.dirty,failed:appTest.saveFailed,text:backup.state.oneoff[0].text};
  });assert.deepEqual(result,{saved:false,dirty:true,failed:true,text:'No perder'});
}));

test('backups exclude credentials, preserve source state and accept legacy null notes',async()=>withPage(async page=>{
  const result=await page.evaluate(async()=>{
    await appTest.seed({groqApiKey:'secret-not-for-export'});appTest.setKey('session-secret');
    await appTest.dbSet('2026-11-13_t1',JSON.stringify({note:null,image:null,taskName:'Original'}));
    const backup=await appTest.buildMasterBackupJSON();const evidence=appTest.validateBackup(backup);
    return {serialized:JSON.stringify(backup),original:appTest.state.groqApiKey,count:Object.keys(evidence).length};
  });assert.doesNotMatch(result.serialized,/secret/);assert.equal(result.original,'secret-not-for-export');assert.equal(result.count,1);
}));

test('invalid and incomplete backups are rejected before modifying any data',async()=>withPage(async page=>{
  const result=await page.evaluate(async()=>{
    await appTest.seed({oneoff:[{id:'keep',text:'Conservar',date:'2026-11-13'}]});
    const before=JSON.stringify(appTest.state);let refused=0;
    const valid=await appTest.buildMasterBackupJSON();
    const cases=[{}, {state:[]}, {...valid,state:{...valid.state,habits:'bad'}}, {...valid,_meta:{...valid._meta,totalEvidenceKeys:7}}, {...valid,state:{...valid.state,projects:[{id:'p',text:'bad',tasks:'wrong'}]}}, {...valid,_meta:{version:999}}];
    for(const data of cases){if(!await appTest.importMasterBackup(new File([JSON.stringify(data)],'bad.json')))refused++;}
    return {refused,before,after:JSON.stringify(appTest.state),points:(await appTest.points()).length};
  });assert.equal(result.refused,6);assert.equal(result.before,result.after);assert.equal(result.points,0);
}));

test('atomic restore abort rolls back both state and photos, including a clear()',async()=>withPage(async page=>{
  const result=await page.evaluate(async()=>{
    await appTest.seed({oneoff:[{id:'keep',text:'Antes',date:appTest.todayStr()}]});await appTest.dbSet('old',JSON.stringify({note:'foto antigua',image:null}));
    const originalPut=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,key){if(this.name==='appData'&&key==='bitacora-app-data'){this.transaction.abort();throw new Error('simulated write failure');}return originalPut.call(this,value,key);};
    let failed=false;try{await appTest.commitRestoredBackup(appTest.defaultState(),{new:JSON.stringify({note:'new'})});}catch{failed=true;}finally{IDBObjectStore.prototype.put=originalPut;}
    return {failed,raw:JSON.parse(await appTest.storageGet('bitacora-app-data')).oneoff[0].text,old:JSON.parse(await appTest.dbGet('old')).note,newPhoto:await appTest.dbGet('new')};
  });assert.deepEqual(result,{failed:true,raw:'Antes',old:'foto antigua',newPhoto:null});
}));

test('empty evidence restore clears old photos together with state',async()=>withPage(async page=>{
  const result=await page.evaluate(async()=>{
    await appTest.seed({});await appTest.dbSet('old',JSON.stringify({note:null,image:null}));
    await appTest.commitRestoredBackup(appTest.defaultState(),{});
    return await appTest.dbReadAllWithCursor();
  });assert.deepEqual(result,{});
}));

test('recovery points retain the latest three complete copies without credentials',async()=>withPage(async page=>{
  const result=await page.evaluate(async()=>{
    await appTest.seed({groqApiKey:'private-key'});await appTest.dbSet('old',JSON.stringify({note:'Foto',image:null}));
    for(let i=0;i<4;i++)await appTest.saveRecoveryPoint('Punto '+i);
    const points=await appTest.points();return {reasons:points.map(p=>p.reason),count:appTest.validateBackup(points[0].backup),text:JSON.stringify(points)};
  });assert.deepEqual(result.reasons,['Punto 3','Punto 2','Punto 1']);assert.equal(Object.keys(result.count).length,1);assert.doesNotMatch(result.text,/private-key/);
}));

test('restore failure preserves active state, remote version and recovery copy',async()=>withPage(async page=>{
  page.on('dialog',dialog=>dialog.accept());
  const result=await page.evaluate(async()=>{
    await appTest.seed({oneoff:[{id:'keep',text:'Original',date:appTest.todayStr()}]});appTest.setDrive('known');
    const backup=await appTest.buildMasterBackupJSON();backup.state.oneoff=[];
    appTest.setCommit(async()=>{throw new Error('simulated quota failure');});
    const ok=await appTest.importMasterBackup(new File([JSON.stringify(backup)],'restore.json'),{remoteModTime:'new'});
    return {ok,text:appTest.state.oneoff[0].text,known:localStorage.getItem('bitacora_drive_known_modtime'),points:(await appTest.points()).length,locked:!!window.isImportingBackup};
  });assert.deepEqual(result,{ok:false,text:'Original',known:'known',points:1,locked:false});
}));

test('Drive conflict preserves pending local changes and does not upload or import',async()=>withPage(async page=>{
  const result=await page.evaluate(async()=>{
    await appTest.seed({oneoff:[{id:'keep',text:'Solo local',date:appTest.todayStr()}]});appTest.setDrive('old');
    const calls=[];window.fetch=async(url,options={})=>{calls.push(options.method||'GET');return new Response(JSON.stringify({files:[{id:'remote',modifiedTime:'new'}]}),{status:200});};
    const ok=await appTest.uploadDriveBackup(true);return {ok,calls,dirty:appTest.dirty,text:appTest.state.oneoff[0].text,conflict:!!appTest.conflict,points:(await appTest.points()).length};
  });assert.equal(result.ok,false);assert.deepEqual(result.calls,['GET']);assert.equal(result.text,'Solo local');assert.equal(result.dirty,true);assert.equal(result.conflict,true);assert.equal(result.points,1);
}));

test('unknown first Drive version and metadata errors never trigger overwrite',async()=>withPage(async page=>{
  const result=await page.evaluate(async()=>{
    await appTest.seed({});appTest.setDrive(null);localStorage.removeItem('bitacora_drive_known_modtime');
    let writes=0;window.fetch=async(url,opts={})=>{if(opts.method)writes++;return new Response(JSON.stringify({files:[{id:'r',modifiedTime:'v1'}]}),{status:200});};
    await appTest.uploadDriveBackup(true);return {writes,dirty:appTest.dirty};
  });assert.deepEqual(result,{writes:0,dirty:true});
}));

test('changes made during upload remain pending; duplicate upload is blocked',async()=>withPage(async page=>{
  const result=await page.evaluate(async()=>{
    await appTest.seed({});appTest.setDrive('v1');let writes=0;
    window.fetch=async(url,opts={})=>{
      if(opts.method){writes++;const duplicate=await appTest.uploadDriveBackup(false);if(duplicate)throw new Error('duplicate upload');appTest.state.oneoff.push({id:'later',text:'Cambio durante subida',date:appTest.todayStr()});await appTest.persist();return new Response(JSON.stringify({id:'r',modifiedTime:'v2'}),{status:200});}
      return new Response(JSON.stringify({files:[{id:'r',modifiedTime:'v1'}]}),{status:200});
    };
    const ok=await appTest.uploadDriveBackup(true);return {ok,writes,dirty:appTest.dirty,known:localStorage.getItem('bitacora_drive_known_modtime')};
  });assert.deepEqual(result,{ok:true,writes:1,dirty:true,known:'v2'});
}));

test('period summaries use actual parent task seconds and completion dates',async()=>withPage(async page=>{
  const result=await page.evaluate(async()=>{
    const day=appTest.todayStr(),prior=appTest.addDays(day,-1);
    await appTest.seed({firstUseDate:prior,habits:[{id:'h',text:'Hábito',createdAt:prior}],oneoff:[{id:'o',text:'Tarea',date:day}],
      log:{[prior]:{h:true},[day]:{h:true,o:true}},timeLog:{[day]:{thinking:60,tasks:{o:120},subtasks:{s:120},bonus:{o:120}}},
      projects:[{id:'p',text:'Proyecto',status:'completed',completedAt:day,tasks:[{id:'pt',text:'Paso',done:true,doneAt:day}]}]});
    return appTest.periodSummary(prior,day);
  });assert.equal(result.taskSeconds,120);assert.equal(result.thinkingSeconds,60);assert.equal(result.done,2);assert.equal(result.rate,100);assert.equal(result.oneoffDone,1);assert.equal(result.projectTasksDone,1);assert.equal(result.projectsDone,1);
  await page.evaluate(()=>appTest.showStats());
  for(const days of [30,90,7]){await page.locator(`[data-action="stats-period"][data-days="${days}"]`).click();assert.equal(await page.locator(`[data-days="${days}"]`).getAttribute('aria-pressed'),'true');}
}));

test('AI preview safely edits, deselects and deduplicates tasks before saving',async()=>withPage(async page=>{
  await page.evaluate(async()=>{
    await appTest.seed({projects:[{id:'p',text:'Mi proyecto',status:'active',createdAt:appTest.todayStr(),deadline:appTest.addDays(appTest.todayStr(),7),tasks:[{id:'existing',text:'Ya existe',done:false}]}]});
    appTest.openAIPlanPreview('p',[{text:'Ya existe',subtasks:[]},{text:'<img src=x onerror=alert(1)>',subtasks:['Paso uno']},{text:'No incluir',subtasks:[]}]);
  });
  assert.equal(await page.locator('#aiPlanPreview img').count(),0);
  assert.equal(await page.evaluate(()=>appTest.state.projects[0].tasks.length),1);
  await page.locator('#ai-text-1').fill('Tarea revisada');await page.locator('#ai-subs-1').fill('Uno\nDos');await page.locator('#ai-include-2').uncheck();
  await page.getByRole('button',{name:'Agregar tareas seleccionadas',exact:true}).click();
  await page.waitForFunction(()=>!document.getElementById('aiPlanPreview'));
  const tasks=await page.evaluate(()=>appTest.state.projects[0].tasks);assert.equal(tasks.length,2);assert.equal(tasks[1].text,'Tarea revisada');assert.deepEqual(tasks[1].subtasks.map(s=>s.text),['Uno','Dos']);
}));

test('discarded and malformed AI plans leave project unchanged',async()=>withPage(async page=>{
  const result=await page.evaluate(async()=>{
    await appTest.seed({projects:[{id:'p',text:'Proyecto',status:'active',tasks:[]}]});let rejected=0;
    for(const plan of [{tasks:[]},{tasks:[{text:42}]},{tasks:[{text:'Bien',subtasks:[{}]}]}]){try{appTest.validateAIPlan(plan);}catch{rejected++;}}
    appTest.openAIPlanPreview('p',[{text:'No guardar',subtasks:[]}]);return rejected;
  });assert.equal(result,3);
  await page.getByRole('button',{name:'Descartar plan',exact:true}).click();assert.equal(await page.evaluate(()=>appTest.state.projects[0].tasks.length),0);
}));

test('offline service worker serves cached app instead of a server error page',async()=>{
  const context=await browser.newContext({serviceWorkers:'allow'});
  await context.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
  const page=await context.newPage();
  try{
    await page.goto(origin+'/index.html');
    await page.evaluate(()=>navigator.serviceWorker.ready);
    await page.waitForFunction(()=>navigator.serviceWorker.controller);
    await context.setOffline(true);
    await page.reload();assert.match(await page.title(),/Bitácora/);
    assert.equal(await page.locator('.nav-btn').count(),7);
  }finally{await context.close();}
});

test('RPG inventory works on mobile and keeps the original permissions shop reachable',async()=>withPage(async page=>{
  await page.evaluate(async()=>{
    await appTest.seed({coins:{balance:40}});const r=appTest.rpgState();r.xp=appTest.xpForLevel(5);r.xpUnits=r.xp*120;
    appTest.openShopModal();
  });
  await page.locator('[data-rpg-buy="shield"]').click();
  assert.equal(await page.evaluate(()=>appTest.rpgState().inv.shield),1);
  assert.equal(await page.evaluate(()=>appTest.state.coins.balance),35);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.locator('[data-action="commerce-section"][data-section="inventory"]').first().click();
  assert.equal(await page.locator('[data-commerce-view="inventory"]').count(),1);
  assert.equal(await page.locator('[data-rpg-buy]').count(),0);
  assert.match(await page.locator('[data-commerce-view="inventory"]').innerText(),/1 disponible/);
  await page.locator('[data-action="commerce-section"][data-section="shop"]').first().click();
  assert.equal(await page.locator('[data-rpg-buy]').count(),7);
}));

test('roulette reroll spends one ticket and returns to roulette before starting a task',async()=>withPage(async page=>{
  page.on('dialog',dialog=>dialog.accept());
  await page.evaluate(async()=>{
    const ds=appTest.todayStr();await appTest.seed({oneoff:[{id:'a',text:'Primera tarea',date:ds},{id:'b',text:'Segunda tarea',date:ds}],tracking:{status:'thinking',startTime:null,sessionEndsAt:appTest.nowMs()+3600000}});
    appTest.rpgState().inv.reroll=1;
  });
  await page.locator('[data-action="open-roulette"]').click();await page.locator('#rouletteSpinBtn').click();
  await page.waitForFunction(()=>appTest.rpgState().inv.reroll===0,null,{timeout:12000});
  assert.equal(await page.evaluate(()=>appTest.state.tracking.status),'thinking');
  assert.equal(await page.locator('#rouletteSpinBtn').isEnabled(),true);
}));

test('welcome tab displays seven packs, claims one and stays within mobile width',async()=>withPage(async page=>{
  await page.evaluate(async()=>{appTest.setWelcomeDay(()=>'2026-11-13');await appTest.seed({});});
  assert.equal(await page.locator('.bottom-nav [data-tab="tienda"]').count(),1);
  assert.equal(await page.locator('.bottom-nav [data-tab="bonos"]').count(),0);
  await page.locator('#welcomeGiftBtn').click();
  assert.equal(await page.locator('.welcome-pack').count(),7);
  assert.equal(await page.locator('[data-action="claim-welcome"]:enabled').count(),1);
  await page.locator('[data-action="claim-welcome"][data-day="1"]').click();
  await page.waitForFunction(()=>appTest.rpgState().starter.claims.length===1);
  assert.equal(await page.evaluate(()=>appTest.state.coins.balance),5);
  assert.equal(await page.locator('[data-action="claim-welcome"]:enabled').count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.evaluate(()=>appTest.setWelcomeDay(()=>'2026-11-14'));
  await page.locator('.nav-btn[data-tab="hoy"]').click();await page.locator('#welcomeGiftBtn').click();
  await page.locator('[data-action="claim-welcome"][data-day="2"]').click();
  await page.waitForFunction(()=>appTest.rpgState().starter.claims.length===2);
  assert.equal(await page.evaluate(()=>appTest.rpgState().inv.reroll),1);
}));

test('coin and purchased breaks stop wheels and smoke, survive reload and resume after expiry',async()=>withPage(async page=>{
  await page.evaluate(async()=>{const now=appTest.nowMs();await appTest.seed({coins:{balance:20},tracking:{status:'thinking',startTime:now,sessionEndsAt:now+3600000}});});
  await page.locator('#coinBtn').click();
  await page.locator('.train-track-container.status-paused').waitFor();
  assert.match(await page.locator('.ms-label').innerText(),/Sistema apagado/);
  assert.equal(await page.locator('.loco-wheelset').first().evaluate(el=>getComputedStyle(el).animationName),'none');
  assert.equal(await page.locator('.loco-smoke').evaluate(el=>getComputedStyle(el).display),'none');
  await page.waitForFunction(()=>document.querySelector('[data-live-break-countdown]')?.textContent!=='00:03:00');
  assert.equal(await page.evaluate(()=>appTest.state.tracking.startTime),null);
  await page.reload();await page.evaluate(()=>appTest.init());await page.waitForFunction(()=>appTest.ready);
  await page.locator('.train-track-container.status-paused').waitFor();
  await page.evaluate(()=>{appTest.state.tracking.autoStartEnabled=false;const after=appTest.state.coins.breakUntil+1000;appTest.setNow(()=>after);appTest.tickCoins();});
  await page.locator('.train-track-container.status-thinking').waitFor();
  // A game pass goes through the same complete shutdown instead of animating "thinking".
  page.on('dialog',dialog=>dialog.accept('Juego de prueba'));
  await page.evaluate(()=>{appTest.setNow(()=>Date.now());appTest.buyShopItem('game');appTest.useRpgItem('game');});
  await page.locator('.train-track-container.status-paused').waitFor();
  assert.equal(await page.locator('.loco-wheelset').first().evaluate(el=>getComputedStyle(el).animationName),'none');
}));

test('saving task evidence grants a completion coin in addition to accumulated time',async()=>withPage(async page=>{
  await page.evaluate(async()=>{const ds=appTest.todayStr();await appTest.seed({oneoff:[{id:'t',text:'Trabajo terminado',date:ds}],timeLog:{[ds]:{thinking:0,tasks:{t:1200},taskLimits:{t:1800}}},tracking:{status:'thinking',startTime:null,sessionEndsAt:appTest.nowMs()+3600000}});});
  await page.locator('[data-action="play-task"][data-id="t"]').click();await page.locator('[data-action="stop-task"][data-id="t"]').click();await page.locator('[data-action="edit-evidence"][data-id="t"]').click();await page.locator('#evidenceNote').fill('Trabajo completado y revisado');await page.locator('#evidenceSaveBtn').click();
  await page.waitForFunction(()=>appTest.state.coins.balance===1);assert.equal(await page.locator('#coinCount').innerText(),'1');
  await page.evaluate(async()=>{const ds=appTest.todayStr();appTest.unmarkDone(ds,'t');appTest.markDone(ds,'t');await appTest.creditCompletionCoins(ds,'t');});
  assert.equal(await page.evaluate(()=>appTest.state.coins.balance),1);
}));

test('daily subtask checkboxes credit their parent evidence without paying the parent again',async()=>withPage(async page=>{
  await page.evaluate(async()=>{const ds=appTest.todayStr();await appTest.seed({oneoff:[{id:'t',text:'Trabajo dividido',date:ds,subtasks:[{id:'a',text:'Paso uno',done:false},{id:'b',text:'Paso dos',done:false}]}]});await appTest.dbSet(ds+'_t',JSON.stringify({note:'Avance con evidencia',image:null}));});
  await page.locator('[data-action="toggle-subtasks-view"][data-id="t"]').click();
  await page.locator('[data-action="toggle-subtask"][data-subid="a"]').check();await page.waitForFunction(()=>appTest.state.coins.balance===1);
  await page.locator('[data-action="toggle-subtask"][data-subid="b"]').check();await page.waitForFunction(()=>appTest.state.coins.balance===2);
  await page.evaluate(()=>appTest.markDone(appTest.todayStr(),'t'));assert.equal(await page.evaluate(()=>appTest.state.coins.balance),2);
}));

test('unified store stocks passes and inventory activates them without another charge',async()=>withPage(async page=>{
  page.on('dialog',d=>d.accept('Una aplicación'));
  await page.evaluate(async()=>{await appTest.seed({coins:{balance:20}});});
  await page.locator('[data-tab="tienda"]').click();await page.locator('[data-rpg-buy="scroll"]').click();
  assert.equal(await page.evaluate(()=>appTest.state.coins.balance),14);assert.equal(await page.evaluate(()=>!!appTest.state.coins.breakUntil),false);
  await page.evaluate(()=>{appTest.state.tracking.status='thinking';appTest.state.tracking.sessionEndsAt=appTest.nowMs()+3600000;});
  await page.locator('[data-section="inventory"]').first().click();await page.locator('[data-rpg-use="scroll"]').click();
  assert.equal(await page.evaluate(()=>appTest.state.coins.balance),14);assert.equal(await page.evaluate(()=>appTest.rpgState().inv.scroll),0);
  await page.locator('[data-tab="evidencias"]').click();await page.locator('[data-view="monedas"]').click();
  await page.waitForFunction(()=>document.querySelector('#evGalleryContainer').textContent.includes('Control de monedas'));
  assert.match(await page.locator('#evGalleryContainer').innerText(),/Pase de scroll/);
  assert.match(await page.locator('#evGalleryContainer').innerText(),/sin nuevo cobro/);
}));

test('gallery evidence can be viewed and edited while retaining the original photo',async()=>withPage(async page=>{
  await page.evaluate(async()=>{const ds=appTest.todayStr();await appTest.seed({oneoff:[{id:'edit',text:'Informe',date:ds}],log:{[ds]:{edit:true}}});await appTest.dbSet(ds+'_edit',JSON.stringify({taskName:'Informe',note:'Primera nota',image:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'}));});
  await page.locator('[data-tab="evidencias"]').click();await page.locator('[data-action="view-evidence-from-gallery"]').first().click();
  await page.locator('[data-action="edit-viewed-evidence"]').click();await page.waitForFunction(()=>!document.querySelector('#evidenceSaveBtn').disabled);await page.locator('#evidenceNote').fill('Primera nota, con más detalles');await page.locator('#evidenceSaveBtn').click();
  await page.waitForFunction(()=>document.querySelector('#viewEvidenceContent').textContent.includes('con más detalles'));
  assert.equal(await page.locator('#viewEvidenceContent img').count(),1);
}));

test('Archive on mobile saves, searches, filters, previews, edits and reloads Drive links',async()=>withPage(async(page,context)=>{
  await context.route('https://drive.google.com/file/d/**/preview*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><body style="background:#eed8ad"><p>Vista de archivo de prueba</p></body></html>'}));
  await page.evaluate(async()=>{await appTest.seed({});});
  await page.locator('[data-tab="evidencias"]').click();await page.locator('[data-view="archivo"]').click();
  const form=page.locator('[data-action="archive-save"]');
  await form.locator('[name="archiveName"]').fill('Álbum familiar');await form.locator('[name="archiveUrl"]').fill('https://drive.google.com/file/d/family_photo/view?resourcekey=0-safe');await form.locator('[name="archiveDate"]').fill('2026-10-20');await form.locator('button[type="submit"]').click();
  await page.locator('.archive-card').waitFor();
  await form.locator('[name="archiveName"]').fill('Factura de noviembre');await form.locator('[name="archiveUrl"]').fill('https://drive.google.com/file/d/invoice_pdf/view');await form.locator('[name="archiveDate"]').fill('2026-11-02');await form.locator('button[type="submit"]').click();
  await page.waitForFunction(()=>document.querySelectorAll('.archive-card').length===2);
  await page.locator('#archiveSearch').fill('album');assert.equal(await page.locator('.archive-card').count(),1);
  await page.locator('#evFilterMonth').fill('2026-11');assert.equal(await page.locator('.archive-card').count(),0);
  await page.locator('[data-action="archive-clear-filters"]').click();assert.equal(await page.locator('.archive-card').count(),2);
  const album=page.locator('.archive-card').filter({hasText:'Álbum familiar'});
  await album.locator('[data-action="archive-preview"]').first().click();
  assert.equal(await page.locator('#archiveViewerModal.open').count(),1);
  assert.match(await page.locator('#archiveViewerContent iframe').getAttribute('src'),/family_photo\/preview\?resourcekey=0-safe/);
  assert.match(await page.frameLocator('#archiveViewerContent iframe').locator('body').innerText(),/Vista de archivo de prueba/);
  await page.locator('[data-action="archive-close"]').click();assert.equal(await page.locator('#archiveViewerContent iframe').count(),0);
  await album.locator('[data-action="archive-edit"]').click();await form.locator('[name="archiveName"]').fill('Recuerdo familiar');await form.locator('button[type="submit"]').click();
  await page.waitForFunction(()=>document.querySelector('.archive-grid').textContent.includes('Recuerdo familiar'));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.setViewportSize({width:320,height:780});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.reload();await page.evaluate(()=>appTest.init());await page.waitForFunction(()=>appTest.ready);await page.locator('[data-tab="evidencias"]').click();await page.locator('[data-view="archivo"]').click();
  await page.locator('.archive-card').first().waitFor();assert.equal(await page.locator('.archive-card').count(),2);assert.match(await page.locator('.archive-grid').innerText(),/Recuerdo familiar/);
}));

test('Archive rejects unsupported links and removing a record never sends a Drive deletion',async()=>withPage(async page=>{
  const driveDeletes=[];page.on('request',r=>{if(r.method()==='DELETE'&&r.url().includes('google'))driveDeletes.push(r.url());});
  await page.evaluate(async()=>{await appTest.seed({});});await page.locator('[data-tab="evidencias"]').click();await page.locator('[data-view="archivo"]').click();
  const form=page.locator('[data-action="archive-save"]');await form.locator('[name="archiveName"]').fill('Archivo');await form.locator('[name="archiveUrl"]').fill('https://drive.google.com.evil.test/file/d/id/view');await form.locator('button[type="submit"]').click();
  assert.equal(await page.evaluate(()=>appTest.archiveEntries().length),0);assert.equal(await page.locator('.archive-card').count(),0);
  await form.locator('[name="archiveUrl"]').fill('https://drive.google.com/file/d/private_file/view');await form.locator('button[type="submit"]').click();await page.locator('.archive-card').waitFor();
  assert.equal(await page.locator('.archive-card a').getAttribute('href'),'https://drive.google.com/file/d/private_file/view');
  page.once('dialog',d=>d.accept());await page.locator('[data-action="archive-delete"]').click();await page.waitForFunction(()=>appTest.archiveEntries().length===0);
  await page.locator('.archive-card').waitFor({state:'detached'});assert.deepEqual(driveDeletes,[]);
  assert.equal(await page.locator('.archive-card').count(),0);
}));

test('Archive limits embedded previews and loads more without hiding search matches',async()=>withPage(async page=>{
  await page.evaluate(async()=>{const stamp=new Date().toISOString();await appTest.seed({archiveLinks:Array.from({length:25},(_,i)=>({id:'file_'+i,name:'Archivo '+i,url:'https://drive.google.com/file/d/file_'+i+'/view',date:'2026-11-16',createdAt:stamp,updatedAt:stamp}))});});
  await page.locator('[data-tab="evidencias"]').click();await page.locator('[data-view="archivo"]').click();await page.locator('.archive-card').first().waitFor();
  assert.equal(await page.locator('.archive-card').count(),12);await page.locator('[data-action="archive-more"]').click();assert.equal(await page.locator('.archive-card').count(),24);
  await page.locator('#archiveSearch').fill('Archivo 24');assert.equal(await page.locator('.archive-card').count(),1);assert.match(await page.locator('.archive-card h3').innerText(),/Archivo 24/);
}));


test('benefits loan on mobile shows the quote, creates one debt, persists and records its credit',async()=>withPage(async page=>{
  page.on('dialog',dialog=>dialog.accept());await page.evaluate(async()=>{await appTest.seed({coins:{balance:0}});});
  await page.locator('#welcomeGiftBtn').click();await page.locator('[data-action="benefits-section"][data-section="loan"]').click();
  await page.locator('#loanAmount').fill('100');assert.match(await page.locator('#loanQuote').innerText(),/Total a devolver: 110/);
  await page.locator('[data-action="loan-request"] button[type="submit"]').click();
  await page.waitForFunction(()=>appTest.loanState().active?.principal===100);
  await page.locator('[data-action="loan-repay"]').waitFor();assert.equal(await page.locator('[data-action="loan-request"]').count(),0);
  assert.equal(await page.locator('[data-action="loan-repay"]').isDisabled(),true);
  assert.equal(await page.evaluate(()=>appTest.state.coins.balance),100);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.setViewportSize({width:320,height:780});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.reload();await page.evaluate(()=>appTest.init());await page.waitForFunction(()=>appTest.ready);
  await page.locator('#welcomeGiftBtn').click();await page.locator('[data-action="benefits-section"][data-section="loan"]').click();
  await page.locator('[data-action="loan-repay"]').waitFor();assert.equal(await page.evaluate(()=>appTest.loanState().active.total),110);
  await page.locator('[data-tab="evidencias"]').click();await page.locator('[data-view="monedas"]').click();
  await page.waitForFunction(()=>document.querySelector('#evGalleryContainer').textContent.includes('Préstamo recibido'));
}));

test('repaying from benefits leaves a reserve, unlocks the next loan and records the interest',async()=>withPage(async page=>{
  page.on('dialog',dialog=>dialog.accept());await page.evaluate(async()=>{await appTest.seed({coins:{balance:12}});});
  await page.locator('#welcomeGiftBtn').click();await page.locator('[data-action="benefits-section"][data-section="loan"]').click();
  await page.locator('#loanAmount').fill('100');await page.locator('[data-action="loan-request"] button[type="submit"]').click();
  await page.waitForFunction(()=>appTest.loanState().active?.principal===100);await page.locator('[data-action="loan-repay"]:not([disabled])').click();
  await page.waitForFunction(()=>!appTest.loanState().active);await page.locator('[data-action="loan-request"]').waitFor();
  assert.equal(await page.evaluate(()=>appTest.state.coins.balance),2);
  assert.equal(await page.evaluate(()=>appTest.loanState().history[0].interest),10);
  await page.locator('#loanAmount').fill('25');await page.locator('[data-action="loan-request"] button[type="submit"]').click();
  await page.waitForFunction(()=>appTest.loanState().active?.principal===25);assert.equal(await page.evaluate(()=>appTest.state.coins.balance),27);
}));

test('first welcome pack gives a duplicator immediately and shield costs five coins',async()=>withPage(async page=>{
  await page.evaluate(async()=>{await appTest.seed({coins:{balance:0}});});
  await page.locator('#welcomeGiftBtn').click();
  assert.match(await page.locator('.welcome-pack').first().innerText(),/Duplicador/);
  await page.locator('[data-action="claim-welcome"][data-day="1"]').click();
  await page.waitForFunction(()=>appTest.rpgState().inv.booster===1);
  assert.equal(await page.evaluate(()=>appTest.state.coins.balance),5);
  await page.evaluate(()=>{const r=appTest.rpgState();r.xp=appTest.xpForLevel(5);r.xpUnits=r.xp*120;appTest.openShopModal();});
  assert.match(await page.locator('[data-rpg-buy="shield"]').innerText(),/5 🪙/);
  await page.locator('[data-rpg-buy="shield"]').click();assert.equal(await page.evaluate(()=>appTest.state.coins.balance),0);assert.equal(await page.evaluate(()=>appTest.rpgState().inv.shield),1);
}));

async function installBrowserGoogleMock(page,context){
  await context.route('https://www.googleapis.com/oauth2/v3/userinfo',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({email:'player@example.test'})}));
  await page.evaluate(()=>{
    window.googleRequests=[];window.googleConfigs=[];window.googleRevokes=[];
    window.google={accounts:{oauth2:{initTokenClient(config){window.googleConfigs.push(config);return {requestAccessToken(options){window.googleRequests.push({options,userGesture:navigator.userActivation.isActive});}};},hasGrantedAllScopes(){return true;},revoke(token){window.googleRevokes.push(token);}}}};
  });
}

test('Drive reconnect on mobile opens once from the button, survives popup errors and preserves local data',async()=>withPage(async(page,context)=>{
  await page.evaluate(async()=>{await appTest.seed({coins:{balance:73.5},oneoff:[{id:'keep',text:'No perder mi tarea',date:appTest.todayStr()}]});});await installBrowserGoogleMock(page,context);
  await page.locator('[data-tab="estadisticas"]').click();await page.locator('#btnDriveAuth').click();
  assert.equal(await page.evaluate(()=>window.googleRequests.length),1);assert.equal(await page.evaluate(()=>window.googleRequests[0].userGesture),true);assert.equal(await page.locator('#btnDriveAuth').isDisabled(),true);
  await page.evaluate(()=>{appTest.handleAuthClick(null);window.googleConfigs[0].error_callback({type:'popup_closed'});});
  await page.waitForFunction(()=>!appTest.authAttempt);assert.equal(await page.locator('#btnDriveAuth').isDisabled(),false);assert.match(await page.locator('#backupStatus').innerText(),/Chrome/);
  await page.locator('#btnDriveAuth').click();await page.evaluate(()=>window.googleConfigs[1].callback({access_token:'browser-token',expires_in:3600}));
  await page.waitForFunction(()=>!appTest.identityPending);assert.match(await page.locator('#driveAuthLabel').innerText(),/Conectado/);
  await page.evaluate(()=>window.googleConfigs[0].error_callback({type:'popup_closed'}));assert.equal(await page.evaluate(()=>appTest.authToken),'browser-token');assert.equal(await page.evaluate(()=>window.googleRequests.length),2);
  assert.equal(await page.evaluate(()=>appTest.state.coins.balance),73.5);assert.equal(await page.evaluate(()=>appTest.state.oneoff[0].text),'No perder mi tarea');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
}));

test('expired Google access renews once on a trusted navigation tap, never from background events',async()=>withPage(async(page,context)=>{
  await page.evaluate(async()=>{await appTest.seed({coins:{balance:73.5}});});await installBrowserGoogleMock(page,context);
  await page.evaluate(()=>{localStorage.setItem('bitacora_drive_session',JSON.stringify({email:'player@example.test',accessToken:'expired',tokenExpiry:Date.now()-1000}));appTest.restoreAuthForTest();document.dispatchEvent(new Event('visibilitychange'));appTest.silentTokenRenew();});
  assert.equal(await page.evaluate(()=>window.googleRequests.length),0);
  await page.locator('[data-tab="estadisticas"]').click();assert.equal(await page.evaluate(()=>window.googleRequests.length),1);
  await page.locator('[data-tab="hoy"]').click();await page.locator('[data-tab="estadisticas"]').click();assert.equal(await page.evaluate(()=>window.googleRequests.length),1);
  assert.notEqual(await page.evaluate(()=>window.googleRequests[0].options.prompt),'consent');
  await page.evaluate(()=>window.googleConfigs[0].callback({access_token:'both-token',expires_in:3600}));await page.waitForFunction(()=>!appTest.identityPending);
  assert.equal(await page.evaluate(()=>appTest.authToken),'both-token');assert.equal(await page.evaluate(()=>appTest.state.coins.balance),73.5);
}));

test('Drive upload waits for one successful authorization and resumes the pending operation once',async()=>withPage(async(page,context)=>{
  let uploads=0;
  await context.route('https://www.googleapis.com/drive/v3/files?*',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({files:[]})}));
  await context.route('https://www.googleapis.com/upload/drive/v3/files?*',route=>{uploads++;return route.fulfill({contentType:'application/json',body:JSON.stringify({id:'fake-backup',modifiedTime:'2026-11-17T23:00:00Z'})});});
  await page.evaluate(async()=>{await appTest.seed({coins:{balance:73.5}});});await installBrowserGoogleMock(page,context);await page.locator('[data-tab="estadisticas"]').click();
  await page.locator('#btnDriveSync').click();await page.locator('#btnDriveSync').click();assert.equal(await page.evaluate(()=>window.googleRequests.length),1);assert.equal(uploads,0);
  await page.evaluate(()=>window.googleConfigs[0].callback({access_token:'upload-token',expires_in:3600}));
  await page.waitForFunction(()=>!appTest.dirty);assert.equal(uploads,1);assert.match(await page.locator('#backupStatus').innerText(),/confirmado/);assert.equal(await page.evaluate(()=>appTest.state.coins.balance),73.5);
}));

test('Drive authorization persists across reload without opening another consent window',async()=>withPage(async(page,context)=>{
  await page.evaluate(async()=>{await appTest.seed({coins:{balance:73.5}});});await installBrowserGoogleMock(page,context);
  await page.locator('[data-tab="estadisticas"]').click();await page.locator('#btnDriveAuth').click();await page.evaluate(()=>window.googleConfigs[0].callback({access_token:'reload-token',expires_in:3600}));await page.waitForFunction(()=>!appTest.identityPending);
  await page.reload();await installBrowserGoogleMock(page,context);await page.evaluate(()=>appTest.init());await page.waitForFunction(()=>appTest.ready);await page.locator('[data-tab="estadisticas"]').click();
  assert.equal(await page.evaluate(()=>appTest.authToken),'reload-token');assert.equal(await page.evaluate(()=>window.googleRequests.length),0);assert.match(await page.locator('#driveAuthLabel').innerText(),/Conectado/);
}));

test('Calendar keeps distant sessions while short breaks offer a real Clock handoff and manual alternative',async()=>withPage(async(page,context)=>{
  const events=[];
  await context.route('https://www.googleapis.com/calendar/v3/**',async route=>{
    const request=route.request(),body=request.postDataJSON();
    if(request.url().endsWith('/calendars'))return route.fulfill({contentType:'application/json',body:JSON.stringify({id:'bitacora-calendar'})});
    events.push({method:request.method(),body});
    return route.fulfill({status:request.method()==='DELETE'?204:200,contentType:'application/json',body:request.method()==='DELETE'?'':JSON.stringify({id:body.id})});
  });
  await installBrowserGoogleMock(page,context);
  await page.evaluate(async()=>{const now=appTest.nowMs();await appTest.seed({coins:{balance:5},tracking:{status:'thinking',startTime:null,sessionEndsAt:now+3600000}});window.openedCalendarEditors=0;window.open=()=>{window.openedCalendarEditors++;};});
  await page.locator('#calendarAlarmConnect').click();
  assert.equal(await page.evaluate(()=>window.googleRequests.length),1);assert.equal(await page.evaluate(()=>window.googleRequests[0].userGesture),true);
  await page.evaluate(()=>window.googleConfigs[0].callback({access_token:'calendar-browser-token',expires_in:3600}));
  await page.waitForFunction(()=>document.querySelector('#calendarAlarmStatus').textContent.startsWith('✓'));
  await page.locator('#coinBtn').click();
  await page.waitForFunction(()=>document.querySelector('#calendarAlarmStatus').textContent.startsWith('✓'));
  const free=events.find(e=>e.body?.summary?.includes('Terminó tu tiempo libre'));assert.equal(free,undefined);
  await page.locator('#nativeTimerPanel').waitFor();const handoff=await page.locator('[data-native-request]').getAttribute('href');assert.match(handoff,/^intent:\/\/timer\?id=/);assert.match(handoff,/package=com.lienzosbolivia.bitacoraalarms/);assert.equal(await page.locator('a[href*="bitacora-alarmas"]').count(),1);
  assert.equal(await page.locator('.alarm-settings').evaluate(el=>el.open),false);assert.match(await page.locator('#nativeTimerPanel').innerText(),/Pendientes de activar/);
  assert.equal(await page.evaluate(()=>window.openedCalendarEditors),0);
  const n=events.length;await page.locator('#calendarAlarmConnect').click();await page.waitForTimeout(300);assert.equal(events.length,n);
  await page.reload();await page.evaluate(()=>appTest.init());await page.waitForFunction(()=>appTest.ready);await page.waitForFunction(()=>document.querySelector('#calendarAlarmStatus').textContent.startsWith('✓'));
  assert.equal(events.length,n);await page.waitForFunction(()=>document.querySelector('#coinCount').textContent==='4');
}));

test('Android handshake survives reload without charging early and keeps several active timers',async()=>withPage(async(page)=>{
  await page.evaluate(async()=>{const now=appTest.nowMs();await appTest.seed({coins:{balance:5},tracking:{status:'thinking',taskDs:appTest.todayStr(),startTime:now,sessionEndsAt:now+7200000}});Object.defineProperty(navigator,'userAgent',{value:'Android Chrome',configurable:true});appTest.setNativeLaunch(uri=>{window.lastNativeUri=uri;});});
  await page.locator('#coinBtn').click();await page.waitForFunction(()=>appTest.nativeRequest?.ready);
  assert.equal(await page.evaluate(()=>appTest.state.coins.balance),5);assert.match(await page.locator('#nativeTimerPanel').innerText(),/sin iniciar/);
  await page.reload();await page.evaluate(()=>appTest.init());await page.waitForFunction(()=>appTest.ready);
  assert.equal(await page.evaluate(()=>appTest.state.coins.balance),5);assert.equal(await page.evaluate(()=>!!appTest.state.coins.breakUntil),false);
  await page.evaluate(()=>{const p=appTest.nativeRequest,now=Date.now();location.hash=new URLSearchParams({'alarm-ack':p.nonce,started:String(now),ends:String(now+p.seconds*1000)}).toString();});
  await page.waitForFunction(()=>appTest.state.coins.balance===4&&!appTest.nativeRequest);
  const first=await page.evaluate(()=>Object.keys(appTest.state.nativeArmed)[0]);
  await page.evaluate(()=>{Object.defineProperty(navigator,'userAgent',{value:'Android Chrome',configurable:true});appTest.setNativeLaunch(()=>{});appTest.beginNativeRequest({kind:'custom'},600,'Segundo temporizador');});
  await page.waitForFunction(()=>appTest.nativeRequest?.ready);
  await page.evaluate(()=>{const p=appTest.nativeRequest,now=Date.now();location.hash=new URLSearchParams({'alarm-ack':p.nonce,started:String(now),ends:String(now+p.seconds*1000)}).toString();});
  await page.waitForFunction(()=>!appTest.nativeRequest&&Object.keys(appTest.state.nativeArmed).length===2);
  assert.ok(await page.evaluate(id=>!!appTest.state.nativeArmed[id],first));assert.equal(await page.locator('[data-armed-countdown]').count(),2);assert.equal(await page.evaluate(()=>appTest.state.coins.balance),4);
}));

test('an Android confirmation returned to another tab updates the waiting tab without a second debit',async()=>withPage(async(page,context)=>{
  await page.evaluate(async()=>{const now=appTest.nowMs();await appTest.seed({coins:{balance:5},tracking:{status:'thinking',taskDs:appTest.todayStr(),startTime:now,sessionEndsAt:now+7200000}});Object.defineProperty(navigator,'userAgent',{value:'Android Chrome'});appTest.setNativeLaunch(()=>{});});
  await page.locator('#coinBtn').click();await page.waitForFunction(()=>appTest.nativeRequest?.ready);const nonce=await page.evaluate(()=>appTest.nativeRequest.nonce);
  const now=Date.now(),hash=new URLSearchParams({'alarm-ack':nonce,started:String(now),ends:String(now+180000)}).toString(),returned=await context.newPage();
  await returned.goto(origin+'/test.html#'+hash);await returned.evaluate(()=>appTest.init());await returned.waitForFunction(()=>appTest.ready&&appTest.state.coins.balance===4&&!appTest.nativeRequest);
  await page.waitForFunction(()=>appTest.state.coins.balance===4&&!appTest.nativeRequest&&!appTest.state.tracking.nativeWaiting);
  assert.equal(await page.evaluate(()=>appTest.state.coins.ledger.filter(x=>x.kind==='break').length),1);assert.equal(await returned.evaluate(()=>appTest.state.coins.balance),4);await returned.close();
}));

test('confirming a duration after a long input still hands off from that same button gesture',async()=>withPage(async(page)=>{
  await page.evaluate(async()=>{const now=appTest.nowMs(),ds=appTest.todayStr();await appTest.seed({coins:{balance:5},oneoff:[{id:'timed',text:'Trabajo con tiempo',date:ds}],tracking:{status:'thinking',taskDs:ds,startTime:now,sessionEndsAt:now+7200000}});Object.defineProperty(navigator,'userAgent',{value:'Android Chrome'});appTest.setNativeLaunch(()=>{window.activationAtLaunch=navigator.userActivation.isActive;});});
  await page.locator('[data-action="play-task"][data-id="timed"]').click();await page.locator('#nativeDuration').fill('5');await page.waitForTimeout(5500);
  await page.locator('#nativeSetupModal button[type="submit"]').click();await page.waitForFunction(()=>appTest.nativeRequest?.ready&&window.activationAtLaunch===true);
  assert.equal(await page.locator('#nativeSetupModal').count(),0);assert.equal(await page.evaluate(()=>appTest.state.tracking.status),'thinking');assert.equal(await page.evaluate(()=>appTest.nativeRequest.seconds),300);assert.equal(await page.evaluate(()=>appTest.state.coins.balance),5);
}));

test('selecting Android alarms in desktop mode replaces the old Activate row with a frozen automatic handoff',async()=>withPage(async page=>{
  await page.evaluate(async()=>{const now=appTest.nowMs();window.nativeLaunches=[];appTest.setNativeLaunch(uri=>window.nativeLaunches.push({uri,active:navigator.userActivation.isActive}));await appTest.seed({coins:{balance:4,breakUntil:now+180000,cooldownUntil:now+780000},tracking:{status:'thinking',taskDs:appTest.todayStr(),startTime:null,sessionEndsAt:now+7200000}});});
  await page.locator('.alarm-settings summary').click();await page.locator('[data-action="native-device-android"]').click();
  await page.waitForFunction(()=>appTest.nativeRequest?.action.kind==='resume'&&window.nativeLaunches.length===1);
  assert.equal(await page.evaluate(()=>window.nativeLaunches[0].active),true);assert.equal(await page.locator('[data-native-request]').count(),0);assert.equal(await page.locator('[data-action="native-dispatch"]').count(),0);
  assert.match(await page.locator('#coinStatus').innerText(),/Esperando confirmación/);assert.equal(await page.locator('[data-live-break-countdown]').count(),0);assert.equal(await page.evaluate(()=>appTest.state.coins.balance),4);
  await page.evaluate(()=>{const p=appTest.nativeRequest,now=Date.now();location.hash=new URLSearchParams({'alarm-ack':p.nonce,started:String(now),ends:String(now+p.seconds*1000)}).toString();});
  await page.waitForFunction(()=>!appTest.nativeRequest&&Object.values(appTest.state.nativeArmed||{}).some(e=>e.kind==='resume'));
  assert.equal(await page.evaluate(()=>appTest.state.coins.balance),4);assert.equal(await page.locator('[data-armed-countdown]').count(),1);assert.equal(await page.evaluate(()=>localStorage.getItem('bitacora_alarm_device')),'android');
}));

test('pending task evidence saves independently, shows pending in gallery, then rewards only after marking completion',async()=>withPage(async page=>{
  await page.evaluate(async()=>{const ds=appTest.todayStr();await appTest.seed({oneoff:[{id:'pending-evidence',text:'Tarea en progreso',date:ds}],timeLog:{[ds]:{thinking:0,tasks:{'pending-evidence':1800}}}});});
  await page.locator('[data-action="edit-evidence"][data-id="pending-evidence"]').click();await page.waitForFunction(()=>!document.querySelector('#evidenceSaveBtn').disabled);await page.locator('#evidenceNote').fill('Primera parte realizada');await page.locator('#evidenceSaveBtn').click();
  await page.waitForFunction(()=>document.querySelector('#viewEvidenceContent').textContent.includes('Pendiente · evidencia guardada'));assert.equal(await page.evaluate(()=>appTest.state.coins.balance),0);assert.equal(await page.evaluate(()=>!!appTest.state.log[appTest.todayStr()]?.['pending-evidence']),false);
  await page.locator('#viewEvidenceCloseBtn').click();await page.locator('[data-tab="evidencias"]').click();await page.waitForFunction(()=>document.querySelector('#evGalleryContainer').textContent.includes('Pendiente · evidencia guardada'));await page.locator('[data-tab="hoy"]').click();
  await page.locator('[data-action="toggle-task"][data-id="pending-evidence"]').click();await page.waitForFunction(()=>appTest.state.coins.balance===2);
  await page.reload();await page.evaluate(()=>appTest.init());await page.waitForFunction(()=>appTest.ready);assert.equal(await page.evaluate(()=>appTest.state.coins.balance),2);assert.ok(await page.evaluate(()=>appTest.state.log[appTest.todayStr()]['pending-evidence']));
}));

test('study stone is free, keeps system active as unique exception after Android receipt, has no pause/finish button, and requires an image after 30 min',async()=>withPage(async page=>{
  await page.evaluate(async()=>{window.studyClock=Date.now();appTest.setNow(()=>window.studyClock);await appTest.seed({coins:{balance:0},tracking:{status:'thinking',startTime:window.studyClock,sessionEndsAt:window.studyClock+7200000}});Object.defineProperty(navigator,'userAgent',{value:'Android Chrome'});appTest.setNativeLaunch(uri=>window.studyIntent=uri);appTest.openShopModal();});
  await page.locator('[data-rpg-buy="study"]').click();assert.equal(await page.evaluate(()=>appTest.state.coins.balance),0);await page.locator('[data-section="inventory"]').first().click();await page.locator('[data-rpg-use="study"]').click();await page.locator('#nativeLabel').fill('Historia de Bolivia');await page.locator('#nativeSetupModal button[type="submit"]').click();await page.waitForFunction(()=>appTest.nativeRequest?.seconds===1800);
  assert.equal(await page.evaluate(()=>appTest.rpgState().inv.study),1);assert.equal(await page.evaluate(()=>appTest.studyList().length),0);assert.equal(await page.evaluate(()=>appTest.state.oneoff.length),0);
  await page.evaluate(async()=>{const p=appTest.nativeRequest,n=Date.now();await appTest.receiveNativeAck(p.nonce,n,n+1800000);});
  assert.equal(await page.evaluate(()=>!appTest.state.coins.breakUntil),true);
  await page.locator('[data-tab="hoy"]').click();
  await page.locator('.study-panel.study-panel-active').waitFor();
  assert.equal(await page.locator('.study-panel [data-live-study-countdown]').count(),1);
  assert.equal(await page.locator('.study-panel button').count(),0);
  assert.equal(await page.evaluate(()=>document.querySelector('.ms-label').textContent.includes('Sistema apagado')),false);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.evaluate(async()=>{const p=appTest.state.tracking.status;window.prevStatusDuringStudy=p;const h={id:'h_study_chk',text:'Hábito paralelo',days:[0,1,2,3,4,5,6]};appTest.state.habits.push(h);const ds=appTest.todayStr();appTest.state.tracking.status='task';appTest.state.tracking.taskId=h.id;appTest.state.tracking.taskDs=ds;appTest.state.tracking.startTime=window.studyClock;appTest.pauseTask();appTest.state.habits=[];window.studyClock=appTest.studyList()[0].endsAt+1;appTest.updateLiveTimers();});
  await page.locator('#studyProofModal').waitFor();assert.equal(await page.locator('#studyProofSubmit').isDisabled(),true);assert.equal(await page.locator('#studyProofModal textarea').count(),0);assert.equal(await page.evaluate(()=>!appTest.state.coins.breakUntil),true);assert.equal(await page.evaluate(()=>appTest.state.oneoff.length),0);
  const screenshot=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=640;c.height=480;const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,640,480);ctx.fillStyle='black';ctx.fillText('Historia de Bolivia — apuntes de estudio',20,50);return c.toDataURL('image/png').split(',')[1];});await page.locator('#studyScreenshot').setInputFiles({name:'captura-estudio.png',mimeType:'image/png',buffer:Buffer.from(screenshot,'base64')});await page.waitForFunction(()=>!document.querySelector('#studyProofSubmit').disabled);await page.locator('#studyProofSubmit').click();await page.waitForFunction(()=>appTest.studyList()[0]?.status==='submitted'&&appTest.state.coins.balance===2);
  assert.equal(await page.evaluate(()=>appTest.state.oneoff[0].text),'Estudio: Historia de Bolivia');assert.equal(await page.locator('#studyProofModal').count(),0);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.reload();await page.evaluate(()=>appTest.init());await page.waitForFunction(()=>appTest.ready);assert.equal(await page.evaluate(()=>appTest.state.oneoff.length),1);assert.equal(await page.evaluate(()=>appTest.state.coins.balance),2);
}));

test('postponing study evidence is free, while explicitly declining charges five once without creating a task',async()=>withPage(async page=>{
  await page.evaluate(async()=>{const now=Date.now();await appTest.seed({coins:{balance:8},studySessions:[{id:'declinestudy',topic:'Lectura',startedAt:now-1800001,endsAt:now-1,status:'pending',penalty:5}]});appTest.settleStudies();await appTest.persist();});await page.locator('[data-action="study-later"]').click();assert.equal(await page.evaluate(()=>appTest.state.coins.balance),8);assert.equal(await page.evaluate(()=>appTest.state.oneoff.length),0);
  await page.locator('[data-action="study-proof"]').click();page.once('dialog',d=>d.accept());await page.locator('#studyProofDecline').click();await page.waitForFunction(()=>appTest.studyList()[0].status==='declined');assert.equal(await page.evaluate(()=>appTest.state.coins.balance),3);assert.equal(await page.evaluate(()=>appTest.state.oneoff.length),0);assert.equal(await page.locator('#studyProofModal').count(),0);
  await page.reload();await page.evaluate(()=>appTest.init());await page.waitForFunction(()=>appTest.ready);assert.equal(await page.evaluate(()=>appTest.state.coins.balance),3);assert.equal(await page.evaluate(()=>appTest.state.oneoff.length),0);
}));

test('mobile project dropdown keeps multiple selections, collapses and works across reload and Calendar',async()=>withPage(async page=>{
  const ds=await page.evaluate(async()=>{
    const today=appTest.todayStr();
    const projects=['a','b','c'].map((id,i)=>({id,text:'Proyecto '+id,deadline:appTest.addDays(today,i-1),createdAt:today,status:'active',tasks:[{id:'task_'+id,text:'Ejecutar '+id,done:false}]}));
    await appTest.seed({projects,selectedProjectByDate:{[today]:'b'}});
    return today;
  });
  const choice=id=>page.locator('[data-action="select-project"][data-id="'+id+'"]');
  const play=id=>page.locator('[data-action="play-task"][data-id="task_'+id+'"]');
  const picker=page.locator('details.project-selector');
  const summary=picker.locator('summary');
  assert.equal(await picker.getAttribute('open'),null);
  assert.equal(await choice('b').isVisible(),false);
  assert.equal(await page.getByRole('button',{name:'Seleccionar todos'}).count(),0);
  assert.match(await summary.innerText(),/1\/3 seleccionados/);
  await summary.click();
  assert.equal(await choice('b').isVisible(),true);
  assert.equal(await choice('b').isChecked(),true);
  assert.equal(await choice('c').isChecked(),false);
  assert.equal(await play('b').count(),1);
  await choice('c').check();
  assert.notEqual(await picker.getAttribute('open'),null);
  assert.match(await summary.innerText(),/2\/3 seleccionados/);
  assert.equal(await play('b').count(),1);
  assert.equal(await play('c').count(),1);
  await page.getByRole('button',{name:'Seleccionar todos'}).click();
  assert.equal(await play('a').count(),1);
  assert.equal(await page.locator('.project-choice input:checked').count(),3);
  assert.equal(await page.getByRole('button',{name:'Seleccionar todos'}).isDisabled(),true);
  await summary.click();
  assert.equal(await choice('a').isVisible(),false);
  assert.equal(await play('a').isVisible(),true);
  await page.locator('[data-action="toggle-task"][data-id="task_b"]').click();
  assert.equal(await picker.getAttribute('open'),null);
  await summary.click();
  assert.equal(await page.evaluate(()=>appTest.state.projects.find(p=>p.id==='b').tasks[0].done),true);
  await choice('b').uncheck();
  assert.equal(await page.getByText('Ejecutar b',{exact:true}).count(),0);
  assert.equal(await play('a').count(),1);
  assert.equal(await play('c').count(),1);
  await page.evaluate(()=>appTest.persist());
  await page.reload();await page.evaluate(()=>appTest.init());await page.waitForFunction(()=>appTest.ready);
  assert.equal(await picker.getAttribute('open'),null);
  assert.match(await summary.innerText(),/2\/3 seleccionados/);
  assert.equal(await choice('a').isVisible(),false);
  assert.equal(await choice('a').isChecked(),true);
  assert.equal(await choice('b').isChecked(),false);
  assert.equal(await choice('c').isChecked(),true);
  await page.locator('.nav-btn[data-tab="calendario"]').click();
  await page.locator('[data-action="cal-select"][data-date="'+ds+'"]').click();
  assert.equal(await picker.getAttribute('open'),null);
  await summary.click();
  assert.equal(await choice('a').isChecked(),true);
  await choice('b').check();
  assert.equal(await page.locator('[data-action="toggle-task"][data-id="task_b"][aria-pressed="true"]').count(),1);
  await page.locator('.nav-btn[data-tab="hoy"]').click();
  assert.equal(await picker.getAttribute('open'),null);
  assert.match(await summary.innerText(),/3\/3 seleccionados/);
  assert.equal(await page.locator('.project-choice input:checked').count(),3);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
}));

test('mobile emergency button runs cold shower, signed contract, psychological reflection, stays off after reload and allows reactivation',async()=>withPage(async page=>{
  await page.evaluate(async()=>{const now=Date.now();await appTest.seed({tracking:{status:'thinking',startTime:now-60000,sessionEndsAt:now+3600000},coins:{balance:6}});appTest.state.tracking.autoStartEnabled=true;appTest.setEmergencyColdShowerSec(1);await appTest.persist();});
  await page.locator('#emergencyButton').click();
  await page.waitForSelector('#emergencyStepTask:not([hidden])');
  assert.match(await page.locator('#emergencyStepper').innerText(),/Paso 1 de 3/i);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.waitForSelector('#emergencyStepContract:not([hidden])',{timeout:5000});
  assert.match(await page.locator('#emergencyStepper').innerText(),/Paso 2 de 3/i);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.locator('#emergencySignContract').click();
  await page.waitForFunction(()=>document.getElementById('emergencyError').textContent.includes('casilla'));
  await page.locator('#emergencyContractCheck').check();
  await page.locator('#emergencySignature').fill('Ana Bolivia');
  await page.locator('#emergencyReason').fill('Muy corto');
  await page.locator('#emergencySignContract').click();
  await page.waitForFunction(()=>document.getElementById('emergencyError').textContent.includes('5 palabras'));
  await page.locator('#emergencyReason').fill('Tengo una emergencia familiar que atender');
  await page.locator('#emergencySignContract').click();
  await page.waitForSelector('#emergencyStepReflection:not([hidden])');
  assert.match(await page.locator('#emergencyReflectionQuote').innerText(),/emergencia familiar/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);

  // Primero probar la salida psicológica: mantener el sistema activo
  await page.locator('#emergencyKeepActive').click();
  await page.waitForFunction(()=>!document.getElementById('emergencyModal').classList.contains('open'));
  assert.equal(await page.evaluate(()=>appTest.state.tracking.status),'thinking');
  assert.equal(await page.locator('#emergencyButton').getAttribute('aria-pressed'),'false');

  // Repetir y esta vez confirmar apagado real de emergencia
  await page.locator('#emergencyButton').click();
  await page.waitForSelector('#emergencyStepContract:not([hidden])',{timeout:5000});
  await page.locator('#emergencyContractCheck').check();
  await page.locator('#emergencySignature').fill('Ana Bolivia');
  await page.locator('#emergencyReason').fill('Tengo una emergencia familiar que atender');
  await page.locator('#emergencySignContract').click();
  await page.waitForSelector('#emergencyStepReflection:not([hidden])');
  await page.locator('#emergencyConfirm').click();
  await page.waitForFunction(()=>document.getElementById('emergencyButton').getAttribute('aria-pressed')==='true'&&!document.getElementById('emergencyModal').classList.contains('open'));
  assert.match(await page.locator('#emergencyStatus').innerText(),/bloqueado/);
  assert.equal(await page.evaluate(()=>appTest.state.tracking.status),'inactive');
  await page.reload();await page.waitForFunction(()=>window.appTest);await page.evaluate(()=>appTest.init());await page.waitForFunction(()=>appTest.ready);
  assert.equal(await page.locator('#emergencyButton').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('[data-action="toggle-auto-start"]').isDisabled(),true);
  await page.locator('#emergencyButton').click();
  assert.match(await page.locator('#emergencyLastEvidence').innerText(),/emergencia familiar/);
  assert.match(await page.locator('#emergencyLastEvidence').innerText(),/Ana Bolivia/);
  await page.locator('#emergencyConfirm').click();
  await page.waitForFunction(()=>document.getElementById('emergencyButton').getAttribute('aria-pressed')==='false');
  assert.equal(await page.evaluate(()=>appTest.state.tracking.autoStartEnabled),true);
  assert.equal(await page.evaluate(()=>appTest.state.tracking.status),'inactive');
  assert.ok(await page.locator('[data-action="toggle-master"]').isEnabled());
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
}));

test('mobile saved-task selector searches live, picks in one click, forgets without deleting history and keeps width',async()=>withPage(async page=>{
  await page.evaluate(async()=>{
    const ds=appTest.todayStr(),prev=appTest.addDays(ds,-1);
    await appTest.seed({
      oneoff:[
        {id:'prev_mat',text:'Matemáticas avanzadas',date:prev},
        {id:'prev_gym',text:'Entrenar pierna',date:prev}
      ],
      tracking:{status:'thinking',startTime:Date.now(),sessionEndsAt:Date.now()+3600000}
    });
  });
  await page.locator('[data-action="toggle-task-suggestions"]').click();
  assert.equal(await page.locator('[data-action="pick-saved-task"]').count(),2);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);

  await page.locator('form[data-action="add-task"] input[name="text"]').fill('mate');
  assert.equal(await page.locator('[data-action="pick-saved-task"]').count(),1);
  assert.match(await page.locator('[data-action="pick-saved-task"]').innerText(),/Matemáticas avanzadas/);
  await page.locator('[data-action="pick-saved-task"]').click();
  assert.match(await page.locator('.task-list').innerText(),/Matemáticas avanzadas/);

  await page.locator('[data-action="toggle-task-suggestions"]').click();
  await page.locator('[data-action="forget-saved-task"][data-text="Entrenar pierna"]').click();
  assert.equal(await page.locator('[data-action="pick-saved-task"][data-text="Entrenar pierna"]').count(),0);
  await page.evaluate(()=>appTest.persist());
  await page.reload();await page.waitForFunction(()=>window.appTest);await page.evaluate(()=>appTest.init());await page.waitForFunction(()=>appTest.ready);
  await page.locator('[data-action="toggle-task-suggestions"]').click();
  assert.equal(await page.locator('[data-action="pick-saved-task"][data-text="Entrenar pierna"]').count(),0);
  assert.equal(await page.locator('[data-action="pick-saved-task"][data-text="Matemáticas avanzadas"]').count(),1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
}));

test('mobile routines and habits support per-day custom tasks, inline edit, Hoy display, persistence and width',async()=>withPage(async page=>{
  await page.evaluate(async()=>{
    const ds=appTest.todayStr();
    await appTest.seed({
      habits:[{id:'hab_gym',text:'Entrenamiento',createdAt:ds}]
    });
  });
  await page.locator('[data-tab="habitos"]').click();
  const rForm=page.locator('form[data-action="add-routine"]');
  await rForm.locator('input[name="routineText"]').fill('Gimnasio');
  await rForm.locator('input[name="days"][value="1"]').locator('..').click();
  await rForm.locator('input[name="days"][value="2"]').locator('..').click();
  await rForm.locator('input[name="days"][value="3"]').locator('..').click();
  await rForm.locator('input[name="perDayMode"]').check();
  assert.equal(await rForm.locator('.routine-day-inputs').isVisible(),true);
  assert.equal(await rForm.locator('[data-day-row="1"]').isVisible(),true);
  assert.equal(await rForm.locator('[data-day-row="4"]').isVisible(),false);
  await rForm.locator('input[name="dayTask_1"]').fill('Pecho');
  await rForm.locator('input[name="daySubs_1"]').fill('Press banca, Aperturas');
  await rForm.locator('input[name="dayTask_2"]').fill('Pierna');
  await rForm.locator('input[name="daySubs_2"]').fill('Sentadillas');
  await rForm.locator('input[name="dayTask_3"]').fill('Espalda');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await rForm.locator('button[type="submit"]').click();

  const routineCard=page.locator('.routine-item').first();
  assert.match(await routineCard.innerText(),/L · Pecho \(2 sub\.\)/);
  assert.match(await routineCard.innerText(),/M · Pierna \(1 sub\.\)/);
  assert.match(await routineCard.innerText(),/X · Espalda/);

  await routineCard.locator('[data-action="edit-routine"]').click();
  const rEdit=page.locator('form[data-action="save-schedule-edit"][data-kind="routine"]');
  await rEdit.locator('input[name="dayTask_2"]').fill('Pierna y abdomen');
  await rEdit.locator('input[name="daySubs_2"]').fill('Sentadillas, Plancha');
  await rEdit.locator('input[name="days"][value="5"]').locator('..').click();
  assert.equal(await rEdit.locator('[data-day-row="5"]').isVisible(),true);
  await rEdit.locator('input[name="dayTask_5"]').fill('Cardio');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await rEdit.locator('button[type="submit"]').click();
  assert.match(await page.locator('.routine-item').first().innerText(),/M · Pierna y abdomen \(2 sub\.\)/);
  assert.match(await page.locator('.routine-item').first().innerText(),/V · Cardio/);

  await page.locator('[data-action="edit-habit"][data-id="hab_gym"]').click();
  const hEdit=page.locator('form[data-action="save-schedule-edit"][data-kind="habit"]');
  await hEdit.locator('input[name="perDayMode"]').check();
  const todayDow=await page.evaluate(()=>new Date(appTest.todayStr()+'T12:00:00').getDay());
  await hEdit.locator('input[name="dayTask_'+todayDow+'"]').fill('Full body hoy');
  await hEdit.locator('input[name="daySubs_'+todayDow+'"]').fill('Calentar 5 min, Dominadas');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await hEdit.locator('button[type="submit"]').click();

  await page.locator('[data-tab="hoy"]').click();
  assert.match(await page.locator('.task-list').innerText(),/Entrenamiento · Full body hoy/);
  assert.match(await page.locator('.task-list').innerText(),/Subtareas \(0\/2\)/);
  await page.locator('[data-action="toggle-subtasks-view"][data-id="hab_gym"]').click();
  assert.match(await page.locator('.task-list').innerText(),/Calentar 5 min/);
  assert.match(await page.locator('.task-list').innerText(),/Dominadas/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);

  await page.setViewportSize({width:320,height:780});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);

  await page.evaluate(()=>appTest.persist());
  await page.reload();await page.waitForFunction(()=>window.appTest);await page.evaluate(()=>appTest.init());await page.waitForFunction(()=>appTest.ready);
  assert.match(await page.locator('.task-list').innerText(),/Entrenamiento · Full body hoy/);
  assert.match(await page.locator('.task-list').innerText(),/Subtareas \(0\/2\)/);
  await page.locator('[data-tab="habitos"]').click();
  assert.match(await page.locator('.routine-item').first().innerText(),/V · Cardio/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
}));

test('Control por IA replaces Seguimiento, applies pasted JSON safely, triggers unclosable strict alarm banner and persists on mobile',async()=>withPage(async page=>{
  await page.evaluate(async()=>{
    const ds=appTest.todayStr();
    const at=(hh,mm)=>new Date(ds+'T'+String(hh).padStart(2,'0')+':'+String(mm).padStart(2,'0')+':00').getTime();
    window.aiClock=at(9,0);
    appTest.setNow(()=>window.aiClock);
    await appTest.seed({
      coins:{balance:50},
      projects:[{id:'p_secret',name:'PROYECTO_PRIVADO_UI',tasks:[{id:'pt1',text:'No exponer',done:false}]}],
      tracking:{status:'thinking',taskDs:ds,startTime:window.aiClock,sessionEndsAt:at(22,0)}
    });
    await appTest.dbSet(ds+'_ev_keep',JSON.stringify({note:'EVIDENCIA_INTACTA'}));
  });

  // Seguimiento UI is completely gone, Control por IA panel and direct APK download button are visible in Hoy.
  assert.equal(await page.locator('#followPlanModal').count(),0);
  assert.equal(await page.locator('.follow-picker').count(),0);
  assert.equal(await page.locator('#aiControlPanel').count(),1);
  assert.equal(await page.locator('.alarm-settings').evaluate(el=>el.open),false);
  assert.equal(await page.locator('a.alarm-apk-btn[href*="bitacora-alarmas-2.4.0.apk"]').isVisible(),true);

  // Open Control por IA and check prompt box includes agenda context while excluding project data.
  await page.locator('#aiControlPanel > summary').click();
  const promptText=await page.locator('#aiControlPromptBox').inputValue();
  assert.match(promptText,/bitacora_ai_plan_v1/);
  assert.match(promptText,/strictAlarm/);
  assert.match(promptText,/occupiedTimeSlotsNext15Days/);
  assert.match(promptText,/tasksFromLast15DaysAndFuture/);
  assert.doesNotMatch(promptText,/PROYECTO_PRIVADO_UI/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);

  // Paste realistic LLM response with prose + ```json``` fence including subtasks on task and habit.
  const ds=await page.evaluate(()=>appTest.todayStr());
  const llmReply=`Aquí está tu organización de hoy:\n\`\`\`json\n{\n  "schema": "bitacora_ai_plan_v1",\n  "mode": "merge",\n  "date": "${ds}",\n  "note": "Enfoque mañana",\n  "tasks": [{ "text": "Resolver guía IA", "date": "${ds}", "time": "10:15", "durationMin": 30, "strictAlarm": true, "subtasks": [{ "text": "Leer teoría", "durationMin": 10 }, "Hacer ejercicios"] }],\n  "habits": [{ "text": "Agua al despertar", "time": "07:00", "subtasks": ["Servir vaso", "Tomar antes del café"] }],\n  "routines": [{ "text": "Gym IA", "days": [1, 2, 3], "time": "18:00", "dayTasks": { "1": "Pecho", "2": "Pierna", "3": "Espalda" }, "subtasks": ["Calentar 5 min"] }]\n}\n\`\`\`\n¡Éxito!`;

  await page.locator('#aiControlPasteBox').fill(llmReply);
  await page.locator('[data-action="ai-preview-paste"]').click();
  const previewText=await page.locator('.ai-control-feedback.is-preview').innerText();
  assert.match(previewText,/Resolver guía IA/);
  assert.match(previewText,/2 subtarea/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);

  await page.locator('[data-action="ai-apply-paste"]').click();
  const taskListText=await page.locator('.task-list').innerText();
  assert.match(taskListText,/Subtareas \(0\/2\)/);
  assert.match(taskListText,/Leer teoría/);
  assert.match(taskListText,/Hacer ejercicios/);
  assert.match(taskListText,/Servir vaso/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);

  const afterApply=await page.evaluate(async(day)=>{
    const t=appTest.state.oneoff.find(o=>o.text==='Resolver guía IA');
    const h=appTest.state.habits.find(x=>x.text==='Agua al despertar');
    const r=appTest.state.routines.find(x=>x.text==='Gym IA');
    const firstSubId=t&&t.subtasks&&t.subtasks[0]?t.subtasks[0].id:null;
    return {
      hasTask:!!t,
      taskSubCount:t&&t.subtasks?t.subtasks.length:0,
      firstSubLimit:firstSubId&&appTest.state.timeLog[day]&&appTest.state.timeLog[day].subtaskLimits?appTest.state.timeLog[day].subtaskLimits[firstSubId]:null,
      strict:t?appTest.hasStrictAlarm(day,t.id):false,
      hasHabit:!!h,
      habitSubCount:h&&h.subtasks?h.subtasks.length:0,
      routineSubCount:r&&r.subtasks?r.subtasks.length:0,
      dayTask2:r&&r.dayTasks?r.dayTasks['2']:null,
      projectName:appTest.state.projects[0]?.name,
      coins:appTest.state.coins.balance,
      evidence:await appTest.dbGet(day+'_ev_keep')
    };
  },ds);
  assert.equal(afterApply.hasTask,true);
  assert.equal(afterApply.taskSubCount,2);
  assert.equal(afterApply.firstSubLimit,600);
  assert.equal(afterApply.strict,true);
  assert.equal(afterApply.hasHabit,true);
  assert.equal(afterApply.habitSubCount,2);
  assert.equal(afterApply.routineSubCount,1);
  assert.equal(afterApply.dayTask2,'Pierna');
  assert.equal(afterApply.projectName,'PROYECTO_PRIVADO_UI');
  assert.equal(afterApply.coins,50);
  assert.match(afterApply.evidence,/EVIDENCIA_INTACTA/);

  // Advance clock past 10:15 -> unclosable #strictAlarmBanner appears.
  await page.evaluate(()=>{
    const day=appTest.todayStr();
    window.aiClock=new Date(day+'T10:16:00').getTime();
    appTest.checkStrictAlarms();
  });
  assert.equal(await page.locator('#strictAlarmBanner').isVisible(),true);
  assert.match(await page.locator('#strictAlarmBanner').innerText(),/Resolver guía IA/);
  assert.equal(await page.locator('#strictAlarmBanner button').count(),1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);

  await page.setViewportSize({width:320,height:780});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);

  // Clicking Execute starts the task and hides the strict alarm banner.
  await page.locator('#strictAlarmBanner [data-action="strict-execute"]').click();
  assert.equal(await page.evaluate(()=>appTest.state.tracking.status),'task');
  assert.equal(await page.locator('#strictAlarmBanner').isHidden(),true);

  // Verify persistence across reload.
  await page.evaluate(()=>appTest.persist());
  await page.reload();
  await page.waitForFunction(()=>window.appTest);
  await page.evaluate(()=>appTest.init());
  await page.waitForFunction(()=>appTest.ready);
  assert.match(await page.locator('.task-list').innerText(),/Resolver guía IA/);
  assert.equal(await page.locator('#aiControlPanel').count(),1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
}));

test('Finanzas statement scanner UI: no notifications/Gmail, exact CSV upload, classify, analytics, reload, 320px/393px',async()=>withPage(async page=>{
  await page.evaluate(()=>appTest.seed({}));
  await page.locator('#finanzasBtn').click();
  await page.waitForSelector('#finanzasMount .fin-hero');
  const initialText = await page.locator('#finanzasMount').innerText();
  assert.doesNotMatch(initialText, /notificaci[oó]n|gmail|traer notif|cuarentena/i);
  assert.equal(await page.locator('#fin-hdr-upload').count(), 1);
  assert.equal(await page.locator('#finanzasMount a[download*="apk"]').count(), 0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);

  // Upload a synthetic bank CSV statement via the real file input
  const csvContent = [
    'Banco: Banco de Crédito BCP',
    'Nro. Cuenta: 201-00001234-3-00',
    'Moneda: Bolivianos',
    'Saldo Inicial: 100.00',
    'Fecha;Hora;Descripción;Débito;Crédito;Saldo',
    '01/10/2026;00:00:00;Interesganado;;0.50;100.50',
    '10/10/2026;12:30:00;Almuerzo Prueba;25.50;;75.00',
  ].join('\n');

  await page.setInputFiles('#fin-upload-input', {
    name: 'extracto_prueba.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csvContent, 'utf8'),
  });

  await page.waitForSelector('#fin-pv-confirm:not([disabled])');
  const previewText = await page.locator('#fin-modal-panel').innerText();
  assert.match(previewText, /Cuadra exacto/);
  assert.match(previewText, /201-00001234-3-00/);
  assert.match(previewText, /75[.,]00/);
  await page.locator('#fin-pv-confirm').click();

  await page.waitForSelector('.fin-inbox-card');
  const heroText = await page.locator('.fin-hero-patrimonio').innerText();
  assert.match(heroText, /Bs\s+75[.,]00/);
  assert.equal(await page.locator('.fin-inbox-card').count(), 2);

  // Classify Almuerzo Prueba via Inbox Zero drawer
  await page.locator('.fin-inbox-card', { hasText: 'Almuerzo Prueba' }).click();
  await page.waitForSelector('#fin-drw-cat');
  await page.locator('#fin-drw-cat').selectOption('exp_almuerzos');
  await page.locator('#fin-drw-save').click();
  await page.waitForFunction(()=>document.querySelector('#fin-drawer-backdrop').classList.contains('fin-hidden'));

  // Navigate Extractos, Cuentas, Árbol y Análisis (Treemap + Sankey + Todo banner), Movimientos, Ajustes
  await page.locator('[data-fin-sub="statements"]').click();
  assert.match(await page.locator('#fin-view-body').innerText(), /extracto_prueba\.csv/);
  assert.match(await page.locator('#fin-view-body').innerText(), /Cuadra exacto/);

  await page.locator('[data-fin-sub="accounts"]').click();
  assert.match(await page.locator('#fin-view-body').innerText(), /75[.,]00/);
  assert.doesNotMatch(await page.locator('#fin-view-body').innerText(), /Ver notif\./);

  await page.locator('[data-fin-sub="analytics"]').click();
  const showAllBtn = page.locator('#fin-analytics-show-all');
  if (await showAllBtn.count()) await showAllBtn.click();
  await page.waitForSelector('#fin-treemap-stage svg');
  await page.locator('[data-fin-atab="sankey"]').click();
  await page.waitForSelector('#fin-sankey-stage svg');

  await page.locator('[data-fin-sub="ledger"]').click();
  assert.match(await page.locator('#fin-view-body').innerText(), /Almuerzo Prueba/);

  await page.locator('[data-fin-sub="settings"]').click();
  const settingsText = await page.locator('#fin-view-body').innerText();
  assert.doesNotMatch(settingsText, /notificaci[oó]n|gmail|reglas por app|probador de notificaciones/i);

  // Mobile overflow check at 393px and 320px
  await page.locator('[data-fin-sub="inbox"]').click();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.setViewportSize({width:320,height:700});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);

  // Reload persistence check
  await page.reload();
  await page.waitForFunction(()=>window.appTest);
  await page.evaluate(()=>appTest.init());
  await page.waitForFunction(()=>appTest.ready);
  await page.locator('#finanzasBtn').click();
  await page.waitForSelector('.fin-hero-patrimonio');
  assert.match(await page.locator('.fin-hero-patrimonio').innerText(), /Bs\s+75[.,]00/);
}));

test('Finanzas 2-3 letter category codes: inline editor, auto-classify on upload, and mobile layout', async () => withPage(async (page) => {
  await page.evaluate(() => appTest.seed({}));

  await page.locator('#finanzasBtn').click();
  await page.waitForSelector('.fin-subnav');

  // Open Árbol y Análisis -> Editor and set root "A" on Alimentación and "SU" on Supermercado
  await page.locator('[data-fin-sub="analytics"]').click();
  await page.locator('[data-fin-atab="tree"]').click();
  await page.waitForSelector('[data-fin-code-input="exp_alimentacion"]');

  await page.locator('[data-fin-code-input="exp_alimentacion"]').fill('A');
  await page.locator('[data-fin-code-input="exp_alimentacion"]').dispatchEvent('change');
  await page.waitForSelector('[data-fin-code-input="exp_super"]');
  await page.locator('[data-fin-code-input="exp_super"]').fill('SU');
  await page.locator('[data-fin-code-input="exp_super"]').dispatchEvent('change');

  // Verify live full code pill ASU appears and no mobile overflow
  assert.match(await page.locator('#fin-view-body').innerText(), /\bASU\b/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);

  // Upload a CSV statement with ASU in one glosa and no code in another
  await page.locator('[data-fin-sub="inbox"]').click();
  const csv = [
    'Fecha,Glosa,Debito,Credito,Saldo',
    '10/11/2026,PAGO QR ASU Fidalga,120.00,,880.00',
    '11/11/2026,PAGO QR Farmacorp,30.00,,850.00',
  ].join('\n');
  await page.locator('#fin-upload-input').setInputFiles({
    name: 'claves_test.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv, 'utf8'),
  });
  await page.waitForSelector('#fin-pv-confirm:not([disabled])');
  assert.match(await page.locator('#fin-modal-panel').innerText(), /1 auto-clasif\. por clave/);
  await page.locator('#fin-pv-confirm').click();
  await page.waitForSelector('.fin-inbox-card');

  const inboxText = await page.locator('#fin-view-body').innerText();
  assert.match(inboxText, /⚡\s*ASU/);
  assert.match(inboxText, /Alimentación → Supermercado/);
  assert.match(inboxText, /Pendientes \(1\)/);
  assert.match(inboxText, /Clasificados \(1\)/);
}));


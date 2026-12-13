// Supabase authentication and cloud synchronization.
const SUPABASE_URL='https://blyyxmhehubufqzyqapq.supabase.co';
const SUPABASE_PUBLISHABLE_KEY='sb_publishable_DB6exzL5oiIQ3e30r6nqmw_FC14UaM4';
const SYNC_SESSION_KEY='kakeibo-sync-session-v1';
const SYNC_REFRESH_MARGIN_MS=60*1000;
const SYNC_REFRESH_RETRY_MS=30*1000;
let syncSession=null;
let syncUser=null;
let syncSaveTimer=null;
let syncRefreshTimer=null;
let syncRefreshPromise=null;
let syncSessionGeneration=0;
let syncBusy=false;
let syncPending=false;
let syncCloudVersion;
let suppressCloudSync=false;
// This generation tracks account boundaries, not ordinary token rotation.
function captureSyncIdentity(){return {generation:syncSessionGeneration,userId:syncUser?.id}}
function isCurrentSyncIdentity(identity){return !!identity.userId&&identity.generation===syncSessionGeneration&&identity.userId===syncUser?.id}
function adoptStoredSyncSession(stored){
  const previousUserId=syncUser?.id||syncSession?.user?.id;
  const sameUser=!!previousUserId&&previousUserId===stored.user?.id;
  if(!sameUser){
    syncSessionGeneration++;
    clearTimeout(syncSaveTimer);syncSaveTimer=null;syncPending=false;syncCloudVersion=undefined;
    finishSyncChoice(null);
    setSyncStatus('','同期の確認が必要','ユーザーが変更されました。「今すぐ同期」でデータを確認してください')
  }
  syncSession=stored;syncUser=stored.user||null;scheduleSyncRefresh();updateSyncUI()
}
function syncHeaders(includeAuth=true){
  const h={'apikey':SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json'};
  if(includeAuth&&syncSession?.access_token)h.Authorization='Bearer '+syncSession.access_token;
  return h
}
function setSyncStatus(kind,title,detail){
  const t=document.getElementById('syncStatusTitle'),d=document.getElementById('syncStatusDetail'),dot=document.getElementById('syncStatusDot');
  if(t)t.textContent=title;if(d)d.textContent=detail||'';if(dot)dot.className='sync-dot'+(kind?' '+kind:'')
}
function updateSyncUI(){
  const signedIn=!!syncUser,out=document.getElementById('syncSignedOut'),inside=document.getElementById('syncSignedIn'),email=document.getElementById('syncUserEmail');
  if(out)out.hidden=signedIn;if(inside)inside.hidden=!signedIn;if(email)email.textContent=signedIn?`ログイン中: ${syncUser.email||''}`:'';
  if(!signedIn){
    if(syncSession)setSyncStatus('busy','ログイン確認中','通信が戻ると自動的に確認します');
    else setSyncStatus('','未ログイン','この端末内だけに保存されています')
  }
}
function normalizeSyncSession(session){
  if(typeof session?.access_token!=='string'||!session.access_token||typeof session?.refresh_token!=='string'||!session.refresh_token)return null;
  const normalized={...session};
  if(!Number.isFinite(Number(normalized.expires_at))&&Number.isFinite(Number(normalized.expires_in)))normalized.expires_at=Math.floor(Date.now()/1000)+Number(normalized.expires_in);
  return normalized
}
function readStoredSyncSession(){
  try{return normalizeSyncSession(JSON.parse(localStorage.getItem(SYNC_SESSION_KEY)||'null'))}catch{return null}
}
function persistSyncSession(){
  try{
    if(syncSession)localStorage.setItem(SYNC_SESSION_KEY,JSON.stringify(syncSession));
    else localStorage.removeItem(SYNC_SESSION_KEY);
    return true
  }catch(e){console.error('ログイン情報を端末へ保存できませんでした',e);return false}
}
function clearSyncRefreshTimer(){clearTimeout(syncRefreshTimer);syncRefreshTimer=null}
function sessionExpiresSoon(session=syncSession,marginMs=SYNC_REFRESH_MARGIN_MS){
  const expiresAt=Number(session?.expires_at)*1000;
  return !Number.isFinite(expiresAt)||expiresAt-Date.now()<=marginMs
}
function scheduleSyncRefresh(delayMs){
  clearSyncRefreshTimer();
  if(!syncSession?.refresh_token)return;
  const expiresAt=Number(syncSession.expires_at)*1000;
  const delay=Number.isFinite(delayMs)?delayMs:Number.isFinite(expiresAt)?Math.max(0,expiresAt-Date.now()-SYNC_REFRESH_MARGIN_MS):SYNC_REFRESH_RETRY_MS;
  syncRefreshTimer=setTimeout(()=>refreshSyncSession(),delay)
}
function loadSyncSession(){
  const stored=readStoredSyncSession();
  if(!stored)return;
  syncSession=stored;
  if(stored.user)syncUser=stored.user;
  scheduleSyncRefresh()
}
function invalidateSyncSession(){
  syncSessionGeneration++;clearSyncRefreshTimer();clearTimeout(syncSaveTimer);syncSaveTimer=null;syncPending=false;syncCloudVersion=undefined;finishSyncChoice(null);syncSession=null;syncUser=null;persistSyncSession();updateSyncUI()
}
async function performSyncSessionRefresh(){
  if(!syncSession?.refresh_token)return false;
  const generation=syncSessionGeneration,refreshToken=syncSession.refresh_token;
  const stillCurrent=()=>generation===syncSessionGeneration&&syncSession?.refresh_token===refreshToken&&readStoredSyncSession()?.refresh_token===refreshToken;
  try{
    const r=await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`,{method:'POST',headers:syncHeaders(false),body:JSON.stringify({refresh_token:refreshToken})});
    if(!stillCurrent())return false;
    if(!r.ok){
      if([400,401,403].includes(r.status))invalidateSyncSession();
      else{scheduleSyncRefresh(SYNC_REFRESH_RETRY_MS);setSyncStatus('err','接続待ち','ログイン状態を保持したまま再接続します')}
      return false
    }
    const refreshed=normalizeSyncSession(await r.json());
    if(!stillCurrent())return false;
    if(!refreshed){invalidateSyncSession();return false}
    const refreshedUser=refreshed.user||syncUser||syncSession.user||null;
    syncSession=refreshedUser?{...refreshed,user:refreshedUser}:refreshed;
    if(refreshedUser)syncUser=refreshedUser;
    if(!persistSyncSession())setSyncStatus('err','保存エラー','端末のパスワード・ストレージ設定を確認してください');
    scheduleSyncRefresh();updateSyncUI();return true
  }catch(e){
    if(!stillCurrent())return false;
    console.error(e);scheduleSyncRefresh(SYNC_REFRESH_RETRY_MS);setSyncStatus('err','接続待ち','ログイン状態を保持したまま再接続します');return false
  }
}
async function refreshSyncSession(){
  if(!syncSession?.refresh_token)return false;
  if(syncRefreshPromise)return syncRefreshPromise;
  const refreshToken=syncSession.refresh_token;
  const generation=syncSessionGeneration;
  const refresh=async()=>{
    if(generation!==syncSessionGeneration||syncSession?.refresh_token!==refreshToken)return false;
    const stored=readStoredSyncSession();
    if(!stored)return false;
    if(stored&&stored.refresh_token!==refreshToken){
      adoptStoredSyncSession(stored);return true
    }
    return performSyncSessionRefresh()
  };
  syncRefreshPromise=(async()=>{
    if(navigator.locks?.request)return navigator.locks.request('kakeibo-session-refresh',refresh);
    return refresh()
  })();
  try{return await syncRefreshPromise}finally{syncRefreshPromise=null}
}
async function supabaseFetch(path,options={},retry=true){
  if(!syncSession?.access_token)throw new Error('not signed in');
  const generation=syncSessionGeneration;
  const accessToken=syncSession.access_token;
  const doFetch=()=>fetch(SUPABASE_URL+path,{...options,headers:{...syncHeaders(true),...(options.headers||{})}});
  let r=await doFetch();
  if(generation!==syncSessionGeneration)throw new Error('session changed');
  if(r.status===401&&retry){
    const canRetry=syncSession?.access_token!==accessToken||await refreshSyncSession();
    if(generation!==syncSessionGeneration)throw new Error('session changed');
    if(canRetry||syncSession?.access_token!==accessToken)r=await doFetch()
  }
  if(generation!==syncSessionGeneration)throw new Error('session changed');
  return r
}
async function fetchSyncUser(){
  if(!syncSession?.access_token)return null;
  const generation=syncSessionGeneration;
  const cachedUser=syncUser||syncSession.user||null;
  try{
    let r=await fetch(`${SUPABASE_URL}/auth/v1/user`,{headers:syncHeaders(true)});
    if(r.status===401&&await refreshSyncSession())r=await fetch(`${SUPABASE_URL}/auth/v1/user`,{headers:syncHeaders(true)});
    if(!r.ok)throw new Error('user fetch failed');
    const user=await r.json();
    if(generation!==syncSessionGeneration||!syncSession)return null;
    syncUser=user;syncSession={...syncSession,user:syncUser};persistSyncSession();return syncUser
  }catch(e){
    if(generation!==syncSessionGeneration)return null;
    console.error(e);
    if(syncSession){syncUser=cachedUser;setSyncStatus('err','接続待ち','ログイン状態を保持したまま再接続します')}
    else syncUser=null;
    return syncUser
  }
}
function hasMeaningfulLocalData(){
  if(Array.isArray(state?.transactions)&&state.transactions.length>0)return true;
  for(const type of TYPES){
    const currentCategories=catsFor(type.key);
    const defaultCategories=DEFAULT_CATS[type.key]||[];
    if(currentCategories.length!==defaultCategories.length||currentCategories.some((category,index)=>category!==defaultCategories[index]))return true
  }
  for(const month of Object.values(state?.budgets||{})){
    if(!month||typeof month!=='object')continue;
    for(const type of TYPES){
      const values=month[type.key]||{};
      for(const category of new Set([...catsFor(type.key),...Object.keys(values)])){
        if(!isLegacyBudgetValue(type.key,category,values[category]))return true
      }
    }
  }
  return false
}
function cloudVersion(row){const version=Number(row?.sync_version);return Number.isSafeInteger(version)&&version>=1?version:null}
function localSnapshotIsCurrent(){
  if(localStorage.getItem('kakeibo-v1')===savedStateSnapshot)return true;
  setSyncStatus('err','同期を保留しました','別のタブでデータが更新されました。このタブを再読み込みしてください');
  return false
}
// A browser ledger is deliberately not switched or relabelled on login/logout.
// Keep another account's records untouched; a separate browser profile has its own ledger.
function warnDifferentDeviceLedger(){
  setSyncStatus('err','同期を保留しました',deviceLedgerOwner===false
    ?'この端末の家計簿を確認できないため、同期を停止しました。バックアップや端末の状態を確認してください'
    :'別のアカウントの家計簿がこのブラウザにあります。元のアカウントを使うか、別のブラウザでログインしてください')
}
function canUseDeviceLedger(identity,requireOwned=false){
  if(!isCurrentSyncIdentity(identity)||!localSnapshotIsCurrent())return false;
  if(deviceLedgerOwner===identity.userId)return true;
  if(deviceLedgerOwner===null&&!requireOwned)return true;
  if(deviceLedgerOwner===null)setSyncStatus('err','同期を保留しました','この端末の家計簿を送るには、設定の「今すぐ同期」から確認してください');
  else warnDifferentDeviceLedger();
  return false
}
function bindDeviceLedger(identity){
  if(!canUseDeviceLedger(identity))return false;
  if(deviceLedgerOwner===identity.userId)return true;
  const saved=savedStateSnapshot===null?state:JSON.parse(savedStateSnapshot);
  if(!saved||typeof saved!=='object'||Array.isArray(saved))throw new Error('invalid local ledger');
  const serialized=serializeDeviceLedger(saved,identity.userId);
  localStorage.setItem('kakeibo-v1',serialized);
  savedStateSnapshot=serialized;deviceLedgerOwner=identity.userId;
  return true
}
async function syncWithoutCloudRow(identity){
  if(!canUseDeviceLedger(identity))return false;
  if(deviceLedgerOwner===null&&hasMeaningfulLocalData()){
    const target=syncUser.email||'現在ログインしているアカウント';
    if(!window.confirm('この端末にある家計簿を「'+target+'」のクラウドへ送ります。ご自身のデータとアカウントであることを確認してください。中止すると送信されません。')){
      setSyncStatus('','同期を中止しました','端末のデータは変更されていません');
      return false
    }
  }
  if(!bindDeviceLedger(identity))return false;
  syncCloudVersion=0;return uploadCloudState()
}
function rememberCloudRow(row){const version=cloudVersion(row);if(version!==null)syncCloudVersion=version;return version}
async function fetchCloudState(){
  const r=await supabaseFetch(`/rest/v1/kakeibo_user_state?select=state,updated_at,sync_version&user_id=eq.${encodeURIComponent(syncUser.id)}&limit=1`,{method:'GET',headers:{Accept:'application/json'}});
  if(!r.ok)throw new Error(`cloud read ${r.status}`);const rows=await r.json();return rows[0]||null
}
async function insertCloudState(snapshot){
  if(!canUseDeviceLedger(captureSyncIdentity(),true))throw new Error('device ledger is not bound');
  const r=await supabaseFetch('/rest/v1/kakeibo_user_state',{method:'POST',headers:{Prefer:'return=representation',Accept:'application/json'},body:JSON.stringify({user_id:syncUser.id,state:snapshot,sync_version:1})});
  if(r.status===409)return null;
  if(!r.ok)throw new Error(`cloud insert ${r.status}`);
  const rows=await r.json();return rows[0]||null
}
async function updateCloudState(snapshot,expectedVersion){
  if(!canUseDeviceLedger(captureSyncIdentity(),true))throw new Error('device ledger is not bound');
  const nextVersion=expectedVersion+1;
  const path=`/rest/v1/kakeibo_user_state?user_id=eq.${encodeURIComponent(syncUser.id)}&sync_version=eq.${expectedVersion}`;
  const r=await supabaseFetch(path,{method:'PATCH',headers:{Prefer:'return=representation',Accept:'application/json'},body:JSON.stringify({state:snapshot,sync_version:nextVersion})});
  if(!r.ok)throw new Error(`cloud update ${r.status}`);
  const rows=await r.json();return rows[0]||null
}
async function resolveCloudConflict(latest){
  const identity=captureSyncIdentity();
  const latestVersion=cloudVersion(latest);
  if(!latest||latestVersion===null)throw new Error('cloud conflict read failed');
  const choice=await chooseSyncSource('別の端末でクラウドデータが更新されています。残したいデータを選んでください。');
  if(!isCurrentSyncIdentity(identity))return false;
  syncPending=false;
  if(choice==='cloud'){
    if(!await applyCloudState(latest))return false;setSyncStatus('ok','同期済み','別の端末の最新データを読み込みました');return true
  }
  if(choice==='local'){
    if(!localSnapshotIsCurrent())return false;
    const saved=await updateCloudState(deepCopy(state),latestVersion);
    if(!isCurrentSyncIdentity(identity))return false;
    if(!saved){syncCloudVersion=undefined;setSyncStatus('err','同期の確認が必要','同期中に別の端末で再更新されました。「今すぐ同期」を押してください');return false}
    rememberCloudRow(saved);setSyncStatus('ok','同期済み',`最終同期 ${new Date().toLocaleString('ja-JP')}`);return true
  }
  syncCloudVersion=undefined;setSyncStatus('','同期を中止しました','端末とクラウドのデータは変更されていません');return false
}
async function uploadCloudState(){
  if(!canUseDeviceLedger(captureSyncIdentity(),true))return false;
  if(syncBusy){syncPending=true;return false}
  const identity=captureSyncIdentity();
  syncBusy=true;setSyncStatus('busy','同期中','クラウドへ保存しています…');
  try{
    if(syncCloudVersion===undefined){
      const latest=await fetchCloudState();
      if(!isCurrentSyncIdentity(identity)||!localSnapshotIsCurrent())return false;
      if(latest)return await resolveCloudConflict(latest);
      syncCloudVersion=0
    }
    if(!isCurrentSyncIdentity(identity)||!localSnapshotIsCurrent())return false;
    const snapshot=deepCopy(state);
    const saved=syncCloudVersion===0?await insertCloudState(snapshot):await updateCloudState(snapshot,syncCloudVersion);
    if(!isCurrentSyncIdentity(identity))return false;
    if(!saved){
      const latest=await fetchCloudState();
      if(!isCurrentSyncIdentity(identity))return false;
      return await resolveCloudConflict(latest)
    }
    rememberCloudRow(saved);setSyncStatus('ok','同期済み',`最終同期 ${new Date().toLocaleString('ja-JP')}`);return true
  }catch(e){if(!isCurrentSyncIdentity(identity))return false;console.error(e);setSyncStatus('err','同期エラー','通信状況を確認して「今すぐ同期」を押してください');return false}
  finally{
    syncBusy=false;
    if(syncPending){syncPending=false;scheduleCloudSync()}
  }
}
function scheduleCloudSync(){if(!syncUser||deviceLedgerOwner!==syncUser.id)return;clearTimeout(syncSaveTimer);syncSaveTimer=setTimeout(()=>uploadCloudState(),700)}
async function applyCloudState(row){
  const identity=captureSyncIdentity();
  if(!row?.state||!canUseDeviceLedger(identity))return false;suppressCloudSync=true;
  const previousState=state,previousVersion=syncCloudVersion;
  try{state=normalizeState(row.state);const serialized=serializeDeviceLedger(state,identity.userId);localStorage.setItem('kakeibo-v1',serialized);savedStateSnapshot=serialized;deviceLedgerOwner=identity.userId;rememberCloudRow(row);render();return true}
  catch(e){state=previousState;syncCloudVersion=previousVersion;throw e}
  finally{suppressCloudSync=false}
}
let syncChoiceResolve=null;
function finishSyncChoice(choice){
  const dialog=document.getElementById('syncChoiceDialog');
  const resolve=syncChoiceResolve;
  syncChoiceResolve=null;
  if(dialog?.open)dialog.close();
  if(resolve)resolve(choice)
}
function chooseSyncSource(message='この端末とクラウドの両方に家計簿データがあります。残したいデータを選んでください。'){
  const dialog=document.getElementById('syncChoiceDialog');
  const text=document.getElementById('syncChoiceMessage');
  if(!dialog)return Promise.resolve(null);
  if(text)text.textContent=message;
  if(syncChoiceResolve)finishSyncChoice(null);
  return new Promise(resolve=>{
    syncChoiceResolve=resolve;
    dialog.showModal();
    document.getElementById('syncUseCloudBtn')?.focus()
  })
}
async function initialCloudSync(){
  const identity=captureSyncIdentity();
  if(!canUseDeviceLedger(identity))return;
  setSyncStatus('busy','同期中','クラウドデータを確認しています…');
  try{
    const cloud=await fetchCloudState();
    if(!isCurrentSyncIdentity(identity))return;
    if(!cloud){await syncWithoutCloudRow(identity);return}
    if(cloudVersion(cloud)===null)throw new Error('cloud version missing');
    if(hasMeaningfulLocalData()){
      const choice=await chooseSyncSource('この端末とクラウドの両方に家計簿データがあります。残したいデータを選んでください。');
      if(!isCurrentSyncIdentity(identity))return;
      if(choice==='cloud'){
        if(await applyCloudState(cloud))setSyncStatus('ok','同期済み','クラウドのデータを読み込みました')
      }else if(choice==='local'){
        if(bindDeviceLedger(identity)){rememberCloudRow(cloud);await uploadCloudState()}
      }else{
        syncCloudVersion=undefined;setSyncStatus('','同期を中止しました','データは変更されていません')
      }
    }else{if(await applyCloudState(cloud))setSyncStatus('ok','同期済み','クラウドのデータを読み込みました')}
  }catch(e){if(!isCurrentSyncIdentity(identity))return;console.error(e);setSyncStatus('err','同期エラー','クラウドデータを取得できませんでした')}
}
async function signInCloud(){
  const email=syncEmail.value.trim(),password=syncPassword.value;if(!email||!password){alert('メールアドレスとパスワードを入力してください');return}
  syncCloudVersion=undefined;syncPending=false;
  const generation=++syncSessionGeneration;
  setSyncStatus('busy','ログイン中','認証しています…');
  try{
    const r=await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`,{method:'POST',headers:syncHeaders(false),body:JSON.stringify({email,password})});
    const data=await r.json();if(!r.ok)throw new Error(data?.msg||data?.error_description||'ログインできませんでした');
    if(generation!==syncSessionGeneration)return;
    if(data.user?.id&&deviceLedgerOwner!==null&&deviceLedgerOwner!==data.user.id){warnDifferentDeviceLedger();return}
    syncSession=normalizeSyncSession(data);syncUser=data.user||null;
    if(!persistSyncSession()){syncSession=null;syncUser=null;throw new Error('ログイン情報をこの端末に保存できませんでした')}
    scheduleSyncRefresh();const user=await fetchSyncUser();if(generation!==syncSessionGeneration)return;if(!user)throw new Error('ユーザー情報を取得できませんでした');
    updateSyncUI();await initialCloudSync()
  }catch(e){if(generation===syncSessionGeneration)setSyncStatus('err','ログイン失敗',e.message||'ログインできませんでした')}
}
async function signUpCloud(){
  const email=syncEmail.value.trim(),password=syncPassword.value;if(!email||!password){alert('メールアドレスとパスワードを入力してください');return}
  if(password.length<8){alert('パスワードは8文字以上にしてください');return}
  if(deviceLedgerOwner!==null){warnDifferentDeviceLedger();return}
  const generation=++syncSessionGeneration;
  setSyncStatus('busy','登録中','アカウントを作成しています…');
  try{
    const r=await fetch(`${SUPABASE_URL}/auth/v1/signup`,{method:'POST',headers:syncHeaders(false),body:JSON.stringify({email,password})});
    const data=await r.json();if(!r.ok)throw new Error(data?.msg||data?.error_description||'登録できませんでした');
    if(generation!==syncSessionGeneration)return;
    if(data.access_token){syncSession=normalizeSyncSession(data);syncUser=data.user||null;if(!persistSyncSession()){syncSession=null;syncUser=null;throw new Error('ログイン情報をこの端末に保存できませんでした')}scheduleSyncRefresh();await fetchSyncUser();if(generation!==syncSessionGeneration)return;updateSyncUI();await initialCloudSync()}
    else setSyncStatus('ok','確認メールを送信しました','メール内の確認リンクを開いたあと、この画面からログインしてください')
  }catch(e){if(generation===syncSessionGeneration)setSyncStatus('err','登録失敗',e.message||'登録できませんでした')}
}
async function signOutCloud(){
  const accessToken=syncSession?.access_token;
  clearTimeout(syncSaveTimer);syncSaveTimer=null;clearSyncRefreshTimer();syncPending=false;syncCloudVersion=undefined;
  invalidateSyncSession();
  try{if(accessToken)await fetch(`${SUPABASE_URL}/auth/v1/logout`,{method:'POST',headers:{...syncHeaders(false),Authorization:'Bearer '+accessToken}})}catch{}
}
async function manualCloudSync(){
  if(!syncUser){alert('先にログインしてください');return}
  const identity=captureSyncIdentity();
  if(!canUseDeviceLedger(identity))return;
  try{
    const cloud=await fetchCloudState();if(!isCurrentSyncIdentity(identity))return;if(!cloud){await syncWithoutCloudRow(identity);return}
    if(cloudVersion(cloud)===null)throw new Error('cloud version missing');
    const choice=await chooseSyncSource('どちらのデータを最新データとして使用するか選んでください。');
    if(!isCurrentSyncIdentity(identity))return;
    if(choice==='cloud'){
      if(await applyCloudState(cloud))setSyncStatus('ok','同期済み','クラウドのデータを読み込みました')
    }else if(choice==='local'){
      if(bindDeviceLedger(identity)){rememberCloudRow(cloud);await uploadCloudState()}
    }else{
      setSyncStatus('','同期を中止しました','データは変更されていません')
    }
  }catch(e){if(!isCurrentSyncIdentity(identity))return;console.error(e);setSyncStatus('err','同期エラー','同期できませんでした')}
}
async function initCloudSync(){
  // Bind every sync control before awaiting session restoration / initial sync.
  // Otherwise an existing session can open syncChoiceDialog while its buttons still have no handlers.
  const form=document.getElementById('syncSignedOut'),b=document.getElementById('syncSignUpBtn'),c=document.getElementById('syncSignOutBtn'),d=document.getElementById('syncNowBtn');
  if(form)form.addEventListener('submit',e=>{e.preventDefault();signInCloud()});if(b)b.onclick=signUpCloud;if(c)c.onclick=signOutCloud;if(d)d.onclick=manualCloudSync;
  const dialog=document.getElementById('syncChoiceDialog');
  const cloudBtn=document.getElementById('syncUseCloudBtn');
  const localBtn=document.getElementById('syncUseLocalBtn');
  if(cloudBtn)cloudBtn.onclick=()=>finishSyncChoice('cloud');
  if(localBtn)localBtn.onclick=()=>finishSyncChoice('local');
  if(dialog)dialog.addEventListener('cancel',e=>{e.preventDefault();finishSyncChoice(null)});

  window.addEventListener('online',()=>{if(syncSession&&sessionExpiresSoon())refreshSyncSession()});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&syncSession&&sessionExpiresSoon())refreshSyncSession()});
  window.addEventListener('storage',event=>{
    if(event.key!==SYNC_SESSION_KEY)return;
    if(!event.newValue){syncSessionGeneration++;clearSyncRefreshTimer();clearTimeout(syncSaveTimer);syncSaveTimer=null;syncPending=false;syncCloudVersion=undefined;finishSyncChoice(null);syncSession=null;syncUser=null;updateSyncUI();return}
    const stored=readStoredSyncSession();
    if(!stored)return;
    adoptStoredSyncSession(stored)
  });
  loadSyncSession();
  if(syncSession){
    const generation=syncSessionGeneration;
    await fetchSyncUser();
    if(generation!==syncSessionGeneration)return;
    updateSyncUI();if(syncUser)await initialCloudSync()
  }else updateSyncUI()
}

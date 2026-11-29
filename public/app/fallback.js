const status=document.getElementById('status');
const form=document.getElementById('form');
const token=document.getElementById('token');
const picker=new window.PlayerPicker(document.getElementById('fallback-picker'));
const countdown=document.getElementById('confirmation-countdown');
const timer=document.getElementById('confirmation-time');
document.getElementById('confirmation-time-label').textContent='Форма закроется через';
let expiresAt;
let interval;
let finished=false;

function finish(){
  finished=true;
  clearInterval(interval);
  form.hidden=true;
  timer.hidden=true;
  token.value='';
}

function updateCountdown(){
  if(finished)return false;
  if(expiresAt===undefined)return true;
  const seconds=Math.max(0,Math.ceil((expiresAt-Date.now())/1000));
  countdown.textContent=[Math.floor(seconds/60),seconds%60].map(value=>String(value).padStart(2,'0')).join(':');
  if(seconds>0)return true;
  finish();
  status.textContent='Время вышло. Открой форму заново из бота.';
  if(window.opener)window.close();
  return false;
}

async function call(path,data){
  const pending=fetch('/api/'+path,{method:data===undefined?'GET':'POST',headers:{'X-Browser-Request':'1',...(data===undefined?{}:{'Content-Type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)}),credentials:'same-origin',cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(55000)});
  if(data && typeof data==='object') data.token='';
  const response=await pending;
  const result=await response.json(); if(!response.ok) throw new Error(result.error); return result;
}
async function start(){
  let login=location.hash.slice(1); history.replaceState(null,'',location.pathname);
  try{
    if(login) {const pending=call('browser-login',login);login='';await pending;}
    const requestStartedAt=Date.now();
    const result=await call('players');
    if(!Number.isFinite(result.remainingMs))throw new Error('Открой форму заново из бота.');
    expiresAt=requestStartedAt+result.remainingMs;
    if(!updateCountdown())return;
    picker.setPlayers(result.players);
    status.textContent=result.players.length?'Выбери свой ник и вставь свежий токен из игры.':'Нет доступного клана. Подай заявку в группу и получи новую ссылку в боте.';
    form.hidden=!result.players.length;
    timer.hidden=form.hidden;
    if(form.hidden)finish();
  }catch(error){if(updateCountdown()){finish();status.textContent=error.message;}}
}
form.addEventListener('submit',async event=>{event.preventDefault();if(!updateCountdown()||!form.checkValidity())return;const button=form.querySelector('button.primary');button.disabled=true;
  try{const request=call('link',{tag:document.getElementById('tag').value,token:token.value.trim()});token.value='';await request;if(!updateCountdown())return;finish();status.textContent='✅ Аккаунт подтверждён. Вернись к боту для проверки заявки.';}
  catch(error){if(updateCountdown())status.textContent=error.message;}finally{token.value='';button.disabled=false;}});
window.addEventListener('pageshow',updateCountdown);
window.addEventListener('pagehide',()=>{token.value='';});
document.addEventListener('visibilitychange',()=>{if(document.hidden)token.value='';else updateCountdown();});
interval=setInterval(updateCountdown,1000);
void start();

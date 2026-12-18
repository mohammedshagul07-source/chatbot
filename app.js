const STORAGE_KEY = 'hushline-messages-v1';
const IDENTITY_KEY = 'hushline-identity-v1';
const SESSION_KEY = 'hushline-session-v1';
const ROOM_ID = new URLSearchParams(location.search).get('room') || 'our-little-corner';
const INVITE_TOKEN = new URLSearchParams(location.hash.slice(1)).get('invite') || '';
const DEMO_MODE = new URLSearchParams(location.search).get('demo') === '1';
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('hushline-room') : null;
const messagesEl = document.querySelector('#messages');
const input = document.querySelector('#messageInput');
const form = document.querySelector('#composer');
const count = document.querySelector('#messageCount');
const messageBadge = document.querySelector('#messageBadge');
const toast = document.querySelector('#toast');
const accessGate = document.querySelector('#accessGate');
const accessMessage = document.querySelector('#accessMessage');
const accessHint = document.querySelector('#accessHint');
const authForm = document.querySelector('#authForm');
const authRoleButtons = [...document.querySelectorAll('.auth-role')];
const defaultMessages = [
  { id: 1, sender: 'partner', text: 'Hey you ♡ I made us a little corner of the internet.', time: '9:41 PM' },
  { id: 2, sender: 'you', text: 'It feels like our own tiny universe already.', time: '9:42 PM', reaction: '♡' },
  { id: 3, sender: 'partner', text: 'That’s exactly what I wanted. No noise, just us.', time: '9:43 PM' }
];
let currentRole = localStorage.getItem(IDENTITY_KEY) || '';
let selectedRole = currentRole || 'you';
let sessionToken = sessionStorage.getItem(SESSION_KEY) || '';
let messages = loadMessages();
let realtime = false;
let eventSource = null;
let filterText = '';
let unreadCount = 0;
let presenceState = { you: { status: 'offline' }, partner: { status: 'offline' } };
let presenceTimer = null;
let lastPresencePulse = 0;

function loadMessages(){ try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || defaultMessages; } catch { return defaultMessages; } }
function save(){ localStorage.setItem(STORAGE_KEY, JSON.stringify(messages)); }
function authHeaders(extra={}){ return sessionToken ? {...extra, Authorization:`Bearer ${sessionToken}`} : extra; }
function statusLabel(status){ return status === 'active' ? 'Active now' : status === 'online' ? 'Online' : 'Offline'; }
function renderPresence(){ const myStatus=presenceState[currentRole]?.status||'offline'; const partnerRole=currentRole==='partner'?'you':'partner'; const partnerStatus=presenceState[partnerRole]?.status||'offline'; document.querySelector('#profileStatus').textContent=statusLabel(myStatus); document.querySelector('#connectionText').textContent=statusLabel(partnerStatus); document.querySelector('.status-dot').className=`status-dot ${partnerStatus}`; }
function applyPresence(next){ presenceState=next||presenceState; renderPresence(); }
async function pulsePresence(){ if(!realtime || !sessionToken) return; lastPresencePulse=Date.now(); await fetch(`/api/presence?room=${encodeURIComponent(ROOM_ID)}`,{method:'POST',headers:authHeaders()}).catch(()=>{}); }
function startPresence(){ clearInterval(presenceTimer); pulsePresence(); presenceTimer=setInterval(pulsePresence,30000); }
function stopPresence(){ clearInterval(presenceTimer); presenceTimer=null; }
function render(){
  const visibleMessages = filterText ? messages.filter(message => message.text.toLowerCase().includes(filterText.toLowerCase())) : messages;
  messagesEl.innerHTML = '<div class="day-label">TODAY · 17 DECEMBER</div>' + (visibleMessages.length ? visibleMessages.map(message => `
    <article class="message-row ${message.sender === currentRole ? 'mine' : ''}">
      ${message.sender !== currentRole ? `<div class="avatar ${message.sender === 'partner' ? 'partner' : 'you'} mini-avatar">${message.sender === 'partner' ? 'HER' : 'HE'}</div>` : ''}
      <div><div class="bubble">${escapeHtml(message.text)}</div><div class="meta">${message.time}${message.sender === currentRole ? ' · Delivered' : ''}</div></div>
      ${message.reaction ? `<span class="reaction">${message.reaction}</span>` : ''}
    </article>`).join('') : '<div class="search-empty">No matching messages.</div>');
  count.textContent = `${messages.length} message${messages.length === 1 ? '' : 's'}`;
  messageBadge.textContent = unreadCount ? unreadCount : '';
  messagesEl.scrollTop = messagesEl.scrollHeight;
}
function escapeHtml(value){ const div=document.createElement('div'); div.textContent=value; return div.innerHTML; }
function addMessage(message, incoming=false){ if(messages.some(existing => existing.id === message.id)) return; messages.push(message); save(); if(incoming && document.hidden) unreadCount += 1; render(); }
async function send(text, broadcast=true){
  const clean=text.trim();
  if(!clean || !currentRole) return;
  input.value=''; input.focus();
  if(realtime){
    try {
      const response=await fetch(`/api/messages?room=${encodeURIComponent(ROOM_ID)}`,{method:'POST',headers:authHeaders({'Content-Type':'application/json'}),body:JSON.stringify({text:clean})});
      if(response.status===401){ logout('Your session expired. Enter both passwords again.'); return; }
      if(!response.ok) throw new Error('send failed');
      const result=await response.json(); addMessage(result.message); return;
    } catch { showToast('Could not reach the room. Your message was not sent.'); return; }
  }
  const now=new Date();
  const message={id:`local-${Date.now()}`,sender:currentRole,text:clean,time:now.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})};
  addMessage(message); if(broadcast && channel) channel.postMessage({type:'message',message});
}
form.addEventListener('submit', event => { event.preventDefault(); send(input.value); });
document.querySelector('#emojiBtn').addEventListener('click', () => { input.value += ' ♡'; input.focus(); });
document.querySelector('#clearChat').addEventListener('click', () => { if(confirm('Clear this private room from this browser?')) { messages=[]; save(); render(); showToast('Room cleared on this device'); } });
document.querySelector('#copyInvite').addEventListener('click', async () => { if(!INVITE_TOKEN) return showToast('Open Hushline with a private invite first'); const link = `${location.origin}${location.pathname}#invite=${INVITE_TOKEN}`; try { await navigator.clipboard.writeText(link); showToast('Private invite link copied'); } catch { showToast(link); } });
document.querySelector('#searchMessages').addEventListener('click', () => { const bar=document.querySelector('#searchBar'); bar.hidden=false; document.querySelector('#searchInput').focus(); });
document.querySelector('#closeSearch').addEventListener('click', () => { filterText=''; document.querySelector('#searchInput').value=''; document.querySelector('#searchBar').hidden=true; render(); });
document.querySelector('#searchInput').addEventListener('input', event => { filterText=event.target.value.trim(); render(); });
document.querySelector('#downloadBackup').addEventListener('click', async () => { try { const response=await fetch(`/api/backup?room=${encodeURIComponent(ROOM_ID)}`,{headers:authHeaders()}); if(response.status===401){ logout('Your session expired. Enter both passwords again.'); return; } if(!response.ok) throw new Error('backup failed'); const blob=await response.blob(); const link=document.createElement('a'); link.href=URL.createObjectURL(blob); link.download=`hushline-${ROOM_ID}-backup.json`; document.body.appendChild(link); link.click(); link.remove(); setTimeout(()=>URL.revokeObjectURL(link.href),1000); showToast('Chat backup downloaded'); } catch { showToast('Could not download the chat backup'); } });
document.querySelector('#regenerateInvite').addEventListener('click', async () => { if(!INVITE_TOKEN || !confirm('Regenerate the invite? The old link will stop working.')) return; try { const response=await fetch('/api/invite/regenerate',{method:'POST',headers:authHeaders()}); if(!response.ok) throw new Error('regenerate failed'); const result=await response.json(); location.hash=`invite=${result.token}`; location.reload(); } catch { showToast('Could not regenerate the invite'); } });

function renderIdentity(){ const isHer=currentRole==='partner'; document.querySelector('#currentAvatar').className=`avatar ${isHer?'partner':'you'}`; document.querySelector('#currentAvatar').textContent=isHer?'HER':'HE'; document.querySelector('#profileName').textContent=isHer?'Her':'He'; document.querySelector('#partnerAvatar').className=`avatar ${isHer?'you':'partner'}`; document.querySelector('#partnerAvatar').textContent=isHer?'HE':'HER'; document.querySelector('#partnerName').innerHTML=`${isHer?'He':'Her'} <span class="verified">✦</span>`; }
function selectAuthRole(role){ selectedRole=role; authRoleButtons.forEach(button=>button.classList.toggle('selected',button.dataset.role===role)); }
document.querySelector('#authHe').dataset.role='you';
document.querySelector('#authHer').dataset.role='partner';
document.querySelector('#authHe').addEventListener('click',()=>selectAuthRole('you'));
document.querySelector('#authHer').addEventListener('click',()=>selectAuthRole('partner'));
selectAuthRole(selectedRole);
function showGate(message){ accessMessage.textContent=message; accessGate.classList.add('visible'); document.body.classList.remove('app-ready','identity-ready'); }
function logout(message='Enter the shared room password and your personal password.'){ stopPresence(); sessionToken=''; sessionStorage.removeItem(SESSION_KEY); currentRole=''; localStorage.removeItem(IDENTITY_KEY); realtime=false; if(eventSource){eventSource.close();eventSource=null;} showGate(message); }
async function authenticate(event){
  event.preventDefault();
  if(!INVITE_TOKEN){ showGate('This room opens only from a private invite link.'); return; }
  const submit=authForm.querySelector('.auth-submit');
  const roomPassword=document.querySelector('#roomPassword').value;
  const personalPassword=document.querySelector('#personalPassword').value;
  if(roomPassword.length<8 || personalPassword.length<8){ accessMessage.textContent='Both passwords must be at least 8 characters.'; return; }
  submit.disabled=true; accessMessage.textContent='Checking your passwords…';
  try {
    const response=await fetch(`/api/auth/access?room=${encodeURIComponent(ROOM_ID)}&invite=${encodeURIComponent(INVITE_TOKEN)}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({role:selectedRole,roomPassword,personalPassword})});
    const result=await response.json().catch(()=>({}));
    if(!response.ok) throw new Error(result.error||'Password rejected.');
    sessionToken=result.sessionToken; sessionStorage.setItem(SESSION_KEY,sessionToken); currentRole=result.role; localStorage.setItem(IDENTITY_KEY,currentRole); await openRoom();
  } catch(error){ accessMessage.textContent=error.message||'Could not enter the private room.'; }
  finally { submit.disabled=false; }
}
authForm.addEventListener('submit',authenticate);
if(channel) channel.onmessage = event => { if(event.data?.type === 'message') { addMessage(event.data.message,true); showToast('New message received'); } };
window.addEventListener('storage', event => { if(event.key === STORAGE_KEY) { messages=loadMessages(); render(); } });
document.addEventListener('visibilitychange', () => { if(!document.hidden){ unreadCount=0; render(); pulsePresence(); } });
['pointerdown','keydown','touchstart'].forEach(eventName => window.addEventListener(eventName, () => { if(Date.now()-lastPresencePulse>20000) pulsePresence(); }, {passive:true}));
document.querySelector('#switchIdentity').addEventListener('click',()=>{ logout('Choose He or Her, then enter both passwords.'); selectAuthRole(currentRole==='partner'?'you':'partner'); });
function showToast(text){ toast.textContent=text; toast.classList.add('show'); setTimeout(()=>toast.classList.remove('show'),2200); }
function finishAccess(){ accessGate.classList.remove('visible'); document.body.classList.add('app-ready','identity-ready'); renderIdentity(); }
async function openRoom(){
  try {
    const response = await fetch(`/api/room?room=${encodeURIComponent(ROOM_ID)}`,{headers:authHeaders()});
    if(response.status===401){ logout('Your session expired. Enter both passwords again.'); return false; }
    if(!response.ok) throw new Error('room unavailable');
    const data = await response.json(); messages = data.messages || []; realtime = true; applyPresence(data.presence); render(); finishAccess(); startPresence();
    if(typeof EventSource !== 'undefined') {
      eventSource = new EventSource(`/api/events?room=${encodeURIComponent(ROOM_ID)}&session=${encodeURIComponent(sessionToken)}`);
      eventSource.onopen = () => { pulsePresence(); };
      eventSource.addEventListener('presence', event => { try { applyPresence(JSON.parse(event.data)); } catch {} });
      eventSource.onmessage = event => { try { addMessage(JSON.parse(event.data),true); showToast('New message received'); } catch {} };
      eventSource.onerror = async () => { const check = await fetch(`/api/room?room=${encodeURIComponent(ROOM_ID)}`,{headers:authHeaders()}).catch(() => null); if(check?.status === 401){ logout('Your session expired. Enter both passwords again.'); } else { document.querySelector('#connectionText').textContent = 'Reconnecting · private room'; } };
    }
    return true;
  } catch { showGate('The private room server is not reachable. Please try again.'); return false; }
}
async function connectRealtime(){
  if(DEMO_MODE){ realtime=false; currentRole=currentRole||'you'; renderIdentity(); document.body.classList.add('app-ready','identity-ready'); render(); return; }
  if(!INVITE_TOKEN){ document.querySelector('#authForm').hidden=true; accessHint.textContent='Ask the room owner for the complete private link.'; showGate('This room opens only from a private invite link.'); return; }
  if(sessionToken){ await openRoom(); } else { showGate('Enter the shared room password and your personal password.'); }
}
render();
connectRealtime();


const STORAGE_KEY = 'hushline-messages-v1';
const IDENTITY_KEY = 'hushline-identity-v1';
const ROOM_ID = new URLSearchParams(location.search).get('room') || 'our-little-corner';
const INVITE_TOKEN = new URLSearchParams(location.hash.slice(1)).get('invite') || '';
const DEMO_MODE = new URLSearchParams(location.search).get('demo') === '1';
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('hushline-room') : null;
const messagesEl = document.querySelector('#messages');
const input = document.querySelector('#messageInput');
const form = document.querySelector('#composer');
const typing = document.querySelector('#typing');
const count = document.querySelector('#messageCount');
const toast = document.querySelector('#toast');
const defaultMessages = [
  { id: 1, sender: 'partner', text: 'Hey you ♡ I made us a little corner of the internet.', time: '9:41 PM' },
  { id: 2, sender: 'you', text: 'It feels like our own tiny universe already.', time: '9:42 PM', reaction: '♡' },
  { id: 3, sender: 'partner', text: 'That’s exactly what I wanted. No noise, just us.', time: '9:43 PM' }
];
let currentRole = localStorage.getItem(IDENTITY_KEY) || '';
let messages = loadMessages();
let realtime = false;
let eventSource = null;
let authorizedRoom = false;
function loadMessages(){ try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || defaultMessages; } catch { return defaultMessages; } }
function save(){ localStorage.setItem(STORAGE_KEY, JSON.stringify(messages)); }
function render(){
  messagesEl.innerHTML = '<div class="day-label">TODAY · 17 DECEMBER</div>' + messages.map(message => `
    <article class="message-row ${message.sender === currentRole ? 'mine' : ''}">
      ${message.sender !== currentRole ? `<div class="avatar ${message.sender === 'partner' ? 'partner' : 'you'} mini-avatar">${message.sender === 'partner' ? 'A' : 'Y'}</div>` : ''}
      <div><div class="bubble">${escapeHtml(message.text)}</div><div class="meta">${message.time}${message.sender === currentRole ? ' · Delivered' : ''}</div></div>
      ${message.reaction ? `<span class="reaction">${message.reaction}</span>` : ''}
    </article>`).join('');
  count.textContent = `${messages.length} message${messages.length === 1 ? '' : 's'}`;
  messagesEl.scrollTop = messagesEl.scrollHeight;
}
function escapeHtml(value){ const div=document.createElement('div'); div.textContent=value; return div.innerHTML; }
function addMessage(message){ if(messages.some(existing => existing.id === message.id)) return; messages.push(message); save(); render(); }
async function send(text, broadcast=true){ const clean=text.trim(); if(!clean || !currentRole) return; input.value=''; input.focus(); if(realtime){ try { const response=await fetch(`/api/messages?room=${encodeURIComponent(ROOM_ID)}&invite=${encodeURIComponent(INVITE_TOKEN)}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:clean,sender:currentRole})}); if(!response.ok) throw new Error('send failed'); const result=await response.json(); addMessage(result.message); return; } catch { showToast('Could not reach the room — saved on this device'); } } const now=new Date(); const message={id:`local-${Date.now()}`,sender:currentRole,text:clean,time:now.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}; addMessage(message); if(broadcast && channel) channel.postMessage({type:'message',message}); }
form.addEventListener('submit', event => { event.preventDefault(); send(input.value); });
document.querySelector('#emojiBtn').addEventListener('click', () => { input.value += ' ♡'; input.focus(); });
document.querySelector('#clearChat').addEventListener('click', () => { if(confirm('Clear this private room from this browser?')) { messages=[]; save(); render(); showToast('Room cleared on this device'); } });
document.querySelector('#copyInvite').addEventListener('click', async () => { if(!INVITE_TOKEN) return showToast('Open Hushline with a private invite first'); const link = `${location.origin}${location.pathname}#invite=${INVITE_TOKEN}`; try { await navigator.clipboard.writeText(link); showToast('Private invite link copied'); } catch { showToast(link); } });
document.querySelector('#regenerateInvite').addEventListener('click', async () => { if(!INVITE_TOKEN || !confirm('Regenerate the invite? The old link will stop working.')) return; try { const response=await fetch('/api/invite/regenerate',{method:'POST',headers:{'X-Invite-Token':INVITE_TOKEN}}); if(!response.ok) throw new Error('regenerate failed'); const result=await response.json(); location.hash=`invite=${result.token}`; location.reload(); } catch { showToast('Could not regenerate the invite'); } });
function renderIdentity(){ const isAmara=currentRole==='partner'; document.querySelector('#currentAvatar').className=`avatar ${isAmara?'partner':'you'}`; document.querySelector('#currentAvatar').textContent=isAmara?'A':'Y'; document.querySelector('#profileName').textContent=isAmara?'Amara':'You'; document.querySelector('#partnerAvatar').className=`avatar ${isAmara?'you':'partner'}`; document.querySelector('#partnerAvatar').textContent=isAmara?'Y':'A'; document.querySelector('#partnerName').innerHTML=`${isAmara?'You':'Amara'} <span class="verified">✦</span>`; }
function chooseIdentity(role){ currentRole=role; localStorage.setItem(IDENTITY_KEY,role); renderIdentity(); render(); document.querySelector('#identityGate').classList.remove('visible'); document.body.classList.add('identity-ready'); }
document.querySelector('#chooseYou').addEventListener('click',()=>chooseIdentity('you'));
document.querySelector('#chooseAmara').addEventListener('click',()=>chooseIdentity('partner'));
document.querySelector('#switchIdentity').addEventListener('click',()=>{ currentRole=''; localStorage.removeItem(IDENTITY_KEY); document.body.classList.remove('identity-ready'); document.querySelector('#identityGate').classList.add('visible'); });
if(channel) channel.onmessage = event => { if(event.data?.type === 'message') { addMessage(event.data.message); showToast('New message received'); } };
window.addEventListener('storage', event => { if(event.key === STORAGE_KEY) { messages=loadMessages(); render(); } });
function showToast(text){ toast.textContent=text; toast.classList.add('show'); setTimeout(()=>toast.classList.remove('show'),2200); }
async function connectRealtime(){
  const gate = document.querySelector('#accessGate');
  const identityGate = document.querySelector('#identityGate');
  const finishAccess = () => { gate.classList.remove('visible'); document.body.classList.add('app-ready'); if(currentRole){ renderIdentity(); identityGate.classList.remove('visible'); document.body.classList.add('identity-ready'); } else { identityGate.classList.add('visible'); } };
  if(DEMO_MODE){ authorizedRoom = true; document.querySelector('#connectionText').textContent = 'Demo mode · local only'; finishAccess(); return; }
  if(!INVITE_TOKEN){ gate.classList.add('visible'); document.querySelector('#accessMessage').textContent='This room opens only from a private invite link.'; return; }
  if(!/^https?:$/.test(location.protocol)){ gate.classList.add('visible'); document.querySelector('#accessMessage').textContent='Start Hushline with start.bat, then open the private invite link it creates.'; return; }
  try {
    const response = await fetch(`/api/room?room=${encodeURIComponent(ROOM_ID)}&invite=${encodeURIComponent(INVITE_TOKEN)}`);
    if(response.status === 401){ gate.classList.add('visible'); document.querySelector('#accessMessage').textContent='This invite is invalid or has been replaced.'; return; }
    if(!response.ok) throw new Error('room unavailable');
    const data = await response.json(); messages = data.messages || []; realtime = true; authorizedRoom = true; render(); finishAccess();
    if(typeof EventSource !== 'undefined') {
      eventSource = new EventSource(`/api/events?room=${encodeURIComponent(ROOM_ID)}&invite=${encodeURIComponent(INVITE_TOKEN)}`);
      eventSource.onopen = () => { document.querySelector('#connectionText').textContent = 'Connected · private room'; };
      eventSource.onmessage = event => { try { addMessage(JSON.parse(event.data)); showToast('New message received'); } catch {} };
      eventSource.onerror = async () => { const check = await fetch(`/api/room?room=${encodeURIComponent(ROOM_ID)}&invite=${encodeURIComponent(INVITE_TOKEN)}`).catch(() => null); if(check?.status === 401){ gate.classList.add('visible'); document.body.classList.remove('app-ready'); document.querySelector('#accessMessage').textContent='This invite is invalid or has been replaced.'; } else { document.querySelector('#connectionText').textContent = 'Reconnecting · private room'; } };
    }
  } catch { gate.classList.add('visible'); document.querySelector('#accessMessage').textContent='The private room server is not reachable. Start Hushline with start.bat and open the invite link again.'; }
}
render();
connectRealtime();


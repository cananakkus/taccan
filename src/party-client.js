export async function partySeat(game) {
  const params = new URLSearchParams(location.search), code = params.get('party'), match = params.get('match');
  if (!code || !match) return null;
  try {
    // index.html asked for the seat while this code downloaded; use that request once.
    const early = globalThis.__partyLaunch; globalThis.__partyLaunch = null;
    const response = await (early && early.match === match && early.game === game ? early.request : fetch(`/party-api/parties/${encodeURIComponent(code)}/launch?match=${encodeURIComponent(match)}&game=${game}`, {credentials:'same-origin',signal:AbortSignal.timeout(10000)}));
    const data = await response.json();
    if (!response.ok) throw Error(data.error || 'Your tournament seat is unavailable');
    return {...data, code, match};
  } catch (error) {
    document.body.replaceChildren();
    const panel=document.createElement('main'), title=document.createElement('h1'), text=document.createElement('p'), back=document.createElement('a'), retry=document.createElement('button');
    title.textContent='Could not join this match'; text.textContent=error.message; back.textContent='Return to your party'; back.href=`/party/${encodeURIComponent(code)}/`; back.target='_top';
    retry.textContent='Try again'; retry.onclick=()=>location.reload(); panel.append(title,text,retry,back); panel.style.cssText='padding:30px;font:18px system-ui;display:grid;gap:20px'; document.body.append(panel);
    throw error;
  }
}
export function partyIdentity(seat, identity) {
  if (!seat) return;
  fetch('/party-api/me',{credentials:'same-origin'}).then(r=>r.json()).then(me=>fetch(`/party-api/parties/${seat.code}/identity`,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-CSRF-Token':me.csrf},body:JSON.stringify(identity)})).catch(()=>{});
}

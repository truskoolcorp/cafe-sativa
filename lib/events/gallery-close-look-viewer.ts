import { readGalleryRuntimeConfig } from './gallery-close-look-runtime.ts'

type Env=Readonly<Record<string,string|undefined>>
// Only a publishable/legacy anon key may appear in the standalone browser
// document. Never serialize a runtime target or use a production fallback.
export function readGalleryAudiencePublicConfig(e:Env,origin:string){
  const t=readGalleryRuntimeConfig(e), key=e.CS_GALLERY_QA_ANON_KEY
  if(!t||e.CS_GALLERY_QA_ADMISSION_ENABLED!=='true'||e.CS_GALLERY_QA_VIEWER_ENABLED!=='true'||
    origin!==t.config.origin||!key||key===t.dbKey||key===t.lkKey||key===t.lkSecret||key===t.config.keyHex)return null
  let publicKey=/^sb_publishable_[A-Za-z0-9_-]{16,128}$/.test(key)
  if(!publicKey&&key.length<=2048&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key)){
    try{const claims=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString('utf8'))
      publicKey=claims.role==='anon'&&claims.ref===t.config.approvedDatabaseRef
    }catch{return null}
  }
  return publicKey?{origin,databaseUrl:t.config.databaseUrl,anonKey:key,livekitUrl:t.lkUrl,
    ...(e.CS_GALLERY_QA_INTERACTION_ENABLED==='true'&&e.CS_GALLERY_QA_LIFECYCLE_ENABLED==='true'?{interactionEnabled:true}:{})}:null
}
export const galleryViewerHeaders=(nonce:string,config:NonNullable<ReturnType<typeof readGalleryAudiencePublicConfig>>)=>({
  'Cache-Control':'private, no-store, max-age=0',
  'Content-Type':'text/html; charset=utf-8',
  'Content-Security-Policy':`default-src 'none'; script-src 'self' 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self' ${config.databaseUrl} ${config.livekitUrl} ${config.livekitUrl.replace('wss:','https:')}; img-src blob:; media-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'`,
  'Referrer-Policy':'no-referrer',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
  'X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow, noarchive',
  'Cross-Origin-Resource-Policy':'same-origin'
})

// Same-origin standalone document: no site layout, analytics, CDN, external
// scripts, persistent credentials or public navigation.
export function galleryAudienceDocument(nonce:string,config:NonNullable<ReturnType<typeof readGalleryAudiencePublicConfig>>,script:string){
  const json=JSON.stringify(config).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Café Sativa — Protected Gallery rehearsal</title>
  <style nonce="${nonce}">:root{color-scheme:dark;font-family:system-ui;background:#141110;color:#f5eee8}body{max-width:48rem;margin:1.5rem auto;padding:1rem}main{border:1px solid #76564a;border-radius:16px;padding:1rem}h1{font-family:Georgia;font-weight:400}label{display:block;margin:.9rem 0 .25rem}input,button,select{font:inherit;padding:.7rem;border-radius:8px;border:1px solid #976e5d}input:not([type=range]){width:100%;box-sizing:border-box}button{margin:.65rem .35rem .1rem 0;background:#a87562;color:#140c0a;cursor:pointer}button:disabled{opacity:.45;cursor:default}p{line-height:1.5}small{color:#c4ae9f}fieldset{border:0;padding:0;min-width:0}#status{min-height:3em}figure{margin:1rem 0}figure img{display:block;width:100%;max-height:65vh;object-fit:contain;background:#0f0c0b}figcaption{padding:.5rem 0;overflow-wrap:anywhere}#phase-prompt{color:#f5d2bc}#handoff-list p{overflow-wrap:anywhere} [hidden]{display:none!important}@media(max-width:480px){body{margin:.5rem auto;padding:.5rem}main{padding:.8rem}button{min-height:44px}figure img{max-height:55vh}}</style></head>
  <body><main><small>CAFÉ SATIVA / PROTECTED GALLERY</small><h1>Close Look rehearsal</h1>
  <p>Use only your separately authorized isolated rehearsal account. This is a private verification room, not a public event. Camera and microphone are not used.</p>
  <form id="login" autocomplete="off"><fieldset id="login-fields"><label for="email">Rehearsal account email</label><input id="email" type="email" autocomplete="off" required maxlength="254">
  <label for="password">Rehearsal password</label><input id="password" type="password" autocomplete="off" required maxlength="256"><button id="signin" type="submit">Sign in</button></fieldset></form>
  <p id="status" role="status" aria-live="polite">Sign in to establish your isolated session.</p>
  ${config.interactionEnabled?`<figure id="approved-artwork" hidden><img id="artwork-image" alt="" decoding="async"><figcaption><strong id="artwork-title"></strong> · <span id="artwork-credit"></span></figcaption></figure><p id="phase-prompt" role="status" aria-live="polite">Waiting for the verified host and approved artwork.</p>`:''}
  <button id="join" disabled>Join protected room</button><button id="enable-audio" disabled>Enable sound</button><button id="leave" disabled>Leave and sign out</button>
  <label for="volume">Host volume</label><input id="volume" type="range" min="0" max="1" step="0.05" value="0.8">
  <label><input id="mute" type="checkbox"> Mute host audio</label><div id="audio"></div>
  ${config.interactionEnabled?`<section aria-label="Protected activities"><h2>Gallery activities</h2>
  <p id="activity-status" role="status" aria-live="polite">Activities unlock only during verified room participation.</p>
  <button id="activity-refresh" disabled>Check available activities</button>
  <fieldset id="vote-fields" disabled hidden><legend id="vote-round">Vote</legend><label for="vote-choice">Choose one</label>
  <select id="vote-choice"><option value="saxophone">Saxophone</option><option value="sunset">Sunset</option><option value="something-else">Something else</option></select>
  <button id="vote-submit" type="button">Submit vote</button></fieldset>
  <fieldset id="question-fields" disabled hidden><legend>Ask the host</legend><label for="question-text">One question, up to 500 characters</label>
  <input id="question-text" type="text" maxlength="500" autocomplete="off"><button id="question-submit" type="button">Send question</button></fieldset>
  <section id="handoff-section" hidden><h3>Private moderator handoffs</h3><button id="handoff-read" disabled>Read assigned handoffs</button><div id="handoff-list"></div></section></section>`:''}
  <p><small>Attendance is verified independently by the protected server. If admission or verification fails, the room holds safely. No automatic second ticket is requested.</small></p></main>
  <script nonce="${nonce}" src="/internal/gallery/audience/sdk"></script><script nonce="${nonce}">const galleryConfig=${json};\n${script}</script></body></html>`
}

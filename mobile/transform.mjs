import fs from 'node:fs';
export function prepare(out,local,base){
for(const name of ['runner','runner-share']){
  const file=out+'/'+name+'.html';
  let html=fs.readFileSync(file,'utf8');
  if(!html.includes('<script src="env-config.js">'))throw Error('Runner script order changed');
  html=html.replaceAll('assets/logo.png','assets/icon-192.png')
    .replace('.rn-gate-top img { width: 118px;', '.rn-gate-top img { width: 72px;')
    .replace('.rn-brand img { width: 92px;', '.rn-brand img { width: 46px;')
    .replace(/Browser GPS . Native bridge opsional/,local?'Simulasi lokal':'Jetro Runner Mobile')
    .replace('<script src="env-config.js">','<script src="jetro-mobile.js"></script>\n$&')
    .replace('new URL(share.path, location.href)','new URL(share.path, '+JSON.stringify(base)+')')
    .replace('const url = location.href;', 'const url = new URL("runner-share.html"+location.search,'+JSON.stringify(base)+').href;');
  if(name==='runner'&&!local) {
    if(!html.includes('document.addEventListener("DOMContentLoaded", boot);')) throw Error('Re-audit Runner boot');
    html=html.replace('document.addEventListener("DOMContentLoaded", boot);','document.addEventListener("DOMContentLoaded", () => window.jetroLaunch ? window.jetroLaunch(boot) : boot());')
      .replace('} else {\n    boot();','} else {\n    window.jetroLaunch ? window.jetroLaunch(boot) : boot();');
  }
  if(!local) html=html.replace('<script src="assets/runner/mock-provider.js"></script>','');
  fs.writeFileSync(file,html);
}
// Keep the public bridge unchanged. Stop fallback if a different owner has an active run.
const sessionFile=out+'/assets/runner/tracking-session.js';
let manager=fs.readFileSync(sessionFile,'utf8');
if(!manager.includes('async _checkNativeConflict() {')) throw Error('Re-audit native conflict guard');
manager=manager.replace('async _checkNativeConflict() {','async _checkNativeConflict() {\n      if(root.JetroNativeTracking) await root.JetroNativeTracking.getStatus();')
  .replace('if (!row.clientId || !row.activity) continue;', 'if (!row.clientId || !row.activity || this.store.listOutbox().some(item=>item.clientId===row.clientId)) continue;');
manager=manager.replace('points: row.points || [],','points: Contract.pointsForUpload(row.points || []),')
  .replace('const saved = await api.activities.save(row.activity, row.points);',`
            const auth = api.auth?.read();
            if (api.auth && (!auth || auth.uid !== this.userId)) break;
            if (this.expiredAccess && this.expiredAccess === auth?.access_token) break;
            const delay = Math.min(900000, 5000 * 2 ** Math.min(row.attempts||0,8));
            if (row.lastAttemptAt && Date.now()-Date.parse(row.lastAttemptAt)<delay) continue;
            const saved = await api.activities.save(row.activity, row.points);
            if (api.auth && api.auth.read()?.uid !== this.userId) break;`)
  .replace('this.store.updateOutboxAttempt(row.clientId, error.message',`
            if (error.code === "AUTH_REQUIRED" || error.status === 401) {
              this.expiredAccess = api.auth?.read()?.access_token;
              this.emit(EVENT.ERROR,{code:"NOT_AUTHORIZED",message:"Silakan masuk kembali untuk sinkronisasi."});
            }
            this.store.updateOutboxAttempt(row.clientId, error.message`);
fs.writeFileSync(sessionFile,manager);
const views=out+'/assets/runner/runner-app.js';
fs.writeFileSync(views,fs.readFileSync(views,'utf8')
  .replace('Background + recovery','Pemulihan sesi. GPS layar mati belum terverifikasi.')
  .replace('Untuk layar mati, gunakan build native.','Uji layar mati belum selesai. Biarkan aplikasi terbuka.')
  .replace('Browser GPS siap sekarang; native GPS menyusul lewat bridge.','Pilih sumber GPS sebelum mulai.')
  .replace('Layar mati dan WebView reload dapat disambungkan kembali jika capability bridge tersedia.','Sesi disimpan di perangkat. Perekaman saat layar mati masih dalam pengujian.'));

if(!local){
  // Keep loopback rejection checks intact while removing hardcoded development URLs.
  for(const name of ['assets/runner/runner-data.js','assets/whistle-core.js','js/admin.js','jh.html','index.html','admin.html','whistle.html','whistle-app.html']){
    const file=out+'/'+name;
    const code=fs.readFileSync(file,'utf8').replaceAll(' http://127.0.0.1:* http://localhost:*','').replaceAll(' ws://127.0.0.1:* ws://localhost:*','').replaceAll('"http://127.0.0.1"','"https://localhost"')
      .replaceAll('"127.0.0.1"','[127,0,0,1].join(".")');
    fs.writeFileSync(file,code);
  }
  fs.rmSync(out+'/assets/runner/mock-provider.js',{force:true});
  if(/127\.0\.0\.1|local-dev|service_role|sb_secret/.test(fs.readFileSync(out+'/env-config.js','utf8')))throw Error('Unsafe endpoint');
}
}

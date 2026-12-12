"""Build a stored ZIP. Clients read only the exact byte ranges in the signed index."""
import json,sys,re,zipfile,hashlib,time
from pathlib import Path

def archive(root,out,source,revision):
    assert re.fullmatch('[0-9a-f]{40}',source) and re.fullmatch('[0-9a-f]{40}',revision)
    required={'runner.html','runner-share.html','env-config.js','jetro-mobile.js','index.html','assets/runner/native-provider.js'}
    assert not (root/'assets/runner/mock-provider.js').exists()
    html=(root/'runner.html').read_text(encoding='utf-8')
    assert html.index('jetro-mobile.js') < html.index('env-config.js')
    assert 'window.jetroLaunch' in html and 'https://jetro.site/' in html
    if 'runner-realtime.js' in html:
        assert 'wss://' in html and (root/'assets/runner/runner-realtime.js').is_file()
    assert 'window.JetroRunner =' in html
    assert 'if(root.JetroNativeTracking)' in (root/'assets/runner/tracking-session.js').read_text(encoding='utf-8')
    config=(root/'env-config.js').read_text(encoding='utf-8')
    assert '"production"' in config and 'sb_publishable_' in config
    out.mkdir(parents=True,exist_ok=True)
    zip_path=out/'bundle.zip'
    files=[]
    with zipfile.ZipFile(zip_path,'w',compression=zipfile.ZIP_STORED,allowZip64=False) as z:
        for p in sorted(root.rglob('*')):
            if p.is_symlink(): raise ValueError('No links')
            if not p.is_file(): continue
            path=p.relative_to(root).as_posix()
            if not re.fullmatch(r'[A-Za-z0-9_][A-Za-z0-9_.-]*(/[A-Za-z0-9_][A-Za-z0-9_.-]*)*',path): raise ValueError(path)
            data=p.read_bytes()
            if any(x in data for x in (b'sb_secret_',b'local-dev-anon-key',b'127.0.0.1',b'PRIVATE KEY-----')): raise ValueError(path)
            info=zipfile.ZipInfo(path)
            z.writestr(info,data)
            files.append([path,info.header_offset+30+len(path),len(data)])
            required.discard(path)
    assert not required and zip_path.stat().st_size<=32*1024*1024
    data=zip_path.read_bytes()
    with zipfile.ZipFile(zip_path) as z:
        for name,start,size in files: assert data[start:start+size]==z.read(name)
    return dict(channel='jetro-runner-v1',bridge=1,version=int(time.time()*1000),source=source,revision=revision,
                size=len(data),sha256=hashlib.sha256(data).hexdigest(),files=files)

if __name__=='__main__':
    root,out=map(Path,sys.argv[1:3])
    meta=archive(root,out,*sys.argv[3:5])
    (out/'unsigned.json').write_text(json.dumps(meta,separators=(',',':')),encoding='ascii')

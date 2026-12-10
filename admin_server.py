"""NGL 3.0 Admin. Local-only API; no API key is written to disk or GitHub."""
from pathlib import Path
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import urlparse,quote,urlencode
from urllib.request import Request,urlopen,HTTPRedirectHandler,build_opener
from PIL import Image,ImageOps
import os,json,sys,secrets,threading,time,webbrowser,io,base64,hashlib,re,math
from ngl_admin_tools import *
ROOT=Path(__file__).resolve().parent;PORT=int(os.environ.get('NGL_ADMIN_PORT','8772'));TOKEN=secrets.token_urlsafe(32);LOCK=threading.RLock()
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl): raise ValueError('Redirect not allowed for artwork requests')
OPENER=build_opener(NoRedirect())
def fetch(url,headers=None,max_bytes=16*1024*1024):
    with OPENER.open(Request(url,headers={'User-Agent':'NGL-Admin/3.0',**(headers or {})}),timeout=20) as r:
        data=r.read(max_bytes+1)
        if len(data)>max_bytes:raise ValueError('Download too large')
        return data,r.headers.get_content_type()
def sg_api(path,key):
    if not key or len(key)>300:raise ValueError('Enter your SteamGridDB API key first')
    url='https://www.steamgriddb.com/api/v2'+path
    data,_=fetch(url,{'Authorization':'Bearer '+key,'Accept':'application/json'},3*1024*1024)
    obj=json.loads(data)
    if not obj.get('success'):raise ValueError('SteamGridDB did not return a successful response')
    return obj.get('data',[])
def allowed_art(url):
    u=urlparse(url or '')
    return u.scheme=='https' and u.hostname is not None and (u.hostname=='cdn.steamgriddb.com' or re.fullmatch(r'cdn[0-9]+\.steamgriddb\.com',u.hostname)) and not u.username and not u.password and not u.port

def number(v,maximum=100000):
    if v is None or v=='' or v=='tbd':return None
    n=float(v)
    if not math.isfinite(n) or not 0<=n<=maximum:raise ValueError('Number outside allowed range')
    return int(n) if n.is_integer() else n

def image_bytes(payload,ext):
    if payload.get('coverUrl'):
        url=payload['coverUrl']
        if not allowed_art(url):raise ValueError('Choose a SteamGridDB CDN image or upload a local file')
        raw,ct=fetch(url)
        if not ct.startswith('image/'):raise ValueError('Cover source did not return an image')
    elif payload.get('coverData'):
        text=payload['coverData'];head,sep,data=text.partition(',')
        if not sep or not re.fullmatch(r'data:image/(jpeg|png|webp);base64',head):raise ValueError('Use JPEG, PNG or WebP cover art')
        raw=base64.b64decode(data,validate=True)
    else:return None
    if len(raw)>16*1024*1024:raise ValueError('Image exceeds 16 MB')
    with Image.open(io.BytesIO(raw)) as im:
        if im.width*im.height>50_000_000:raise ValueError('Image dimensions too large')
        im=ImageOps.fit(ImageOps.exif_transpose(im).convert('RGB'),(600,900),method=Image.Resampling.LANCZOS)
        b=io.BytesIO();fmt={'.png':'PNG','.jpg':'JPEG','.jpeg':'JPEG','.webp':'WEBP'}[ext];im.save(b,fmt,**({'quality':90} if fmt!='PNG' else {'optimize':True}));return b.getvalue()
def string(x,maxlen=1000):return str(x or '').strip()[:maxlen]
def tags_list(x):return list(dict.fromkeys(string(t,70) for t in (x.split(',') if isinstance(x,str) else x or []) if string(t,70)))[:30]
def master_fields(p,g):
    title=string(p.get('title'),180);platform=string(p.get('platformCode'),8)
    if platform=='Wii':platform='WII'
    if not title or platform not in PLATFORMS:raise ValueError('Title and supported platform required')
    status=p.get('status','unplayed');fmt=p.get('format','Physical')
    if status not in STATUS or fmt not in ('Physical','Digital','Unknown'):raise ValueError('Invalid status or format')
    patch={'title':title,'platformCode':platform,'platform':PLATFORMS[platform],'format':fmt,'status':status,'sourceStatus':STATUS[status],'metaScore':number(p.get('metaScore'),100),'score':number(p.get('score'),100),'mainExtra':number(p.get('mainExtra')),'completionist':number(p.get('completionist')),'timePlayed':number(p.get('timePlayed')),'notes':string(p.get('notes'),4000),'genres':tags_list(p.get('genres')),'mechanics':tags_list(p.get('mechanics'))}
    for key in ('metaSource','timeSource','coverSource'):
        if key in p:patch[key]=string(p[key],1000)
    if p.get('metaSource') or p.get('timeSource'):patch['metadataCheckedAt']=now()
    return patch

def transact(paths,action):
    with LOCK:
        paths=list(dict.fromkeys(paths));backup=backup_files(ROOT,paths,'admin-backup')
        try:return action(),str(backup)
        except Exception:
            for name in paths:
                target=ROOT/name;src=backup/name
                if src.is_file():atomic_bytes(target,src.read_bytes())
                elif target.is_file():target.unlink()
            raise

def save_game(p):
    with LOCK:
        games,tiers=read_library(ROOT);gid=string(p.get('id'),30);g=next((x for x in games if str(x['id'])==gid),None)
        if gid and g is None:raise ValueError('Game not found')
        new=g is None;g=g or {};patch=master_fields(p,g);norm=lambda t:re.sub('[^a-z0-9]','',t.casefold())
        if any(str(x['id'])!=gid and x.get('platform')==patch['platform'] and norm(x['title'])==norm(patch['title']) for x in games):raise ValueError('A game with this title and platform already exists')
        if new:gid=str(max([int(x['id']) for x in games],default=0)+1);base=re.sub(r'[<>:"/\\|?*]','',patch['title'])[:130].rstrip(' .');name=f"{int(gid):03d} - {base} [{patch['platformCode']}].webp"
        else:name=safe_cover(g['cover'])
        ext=Path(name).suffix.lower();raw=image_bytes(p,ext)
        if new and raw is None:raise ValueError('Select a cover before adding a new master game')
        if raw is None and not (ROOT/'covers'/name).is_file():raise ValueError('Existing cover is missing; select a replacement')
        paths=['data/games.json','data/tier-order.json','data/cover-index.json','data/ngl-release.json',f'thumbnails/{gid}.webp',f'covers/{name}']
        def action():
            if raw is not None:atomic_bytes(ROOT/'covers'/name,raw);patch['coverVersion']=hashlib.sha1(raw).hexdigest()[:12];patch['coverSource']=p.get('coverUrl') or 'Uploaded image'
            if new:
                g.update({'id':gid,'cover':name,'tier':'U','tierPosition':None,'addedAt':now()});games.append(g);tiers['U'].append(gid)
            g.update(patch);write_json(ROOT/'data/games.json',games)
            if new:write_json(ROOT/'data/tier-order.json',tiers)
            update_index(ROOT,games,{gid} if raw is not None else set())
            return gid
        gid,backup=transact(paths,action);return {'ok':True,'id':gid,'message':('Added ' if new else 'Updated ')+'#'+gid+': '+patch['title'],'backup':backup}

def bulk_update(p):
    with LOCK:
        games,_=read_library(ROOT);ids=set(map(str,p.get('ids',[])));selected=[g for g in games if str(g['id']) in ids];patch={}
        if not selected:raise ValueError('No games selected')
        if p.get('status'):
            if p['status'] not in STATUS:raise ValueError('Invalid status')
            patch.update(status=p['status'],sourceStatus=STATUS[p['status']])
        if p.get('format'):
            if p['format'] not in ('Physical','Digital','Unknown'):raise ValueError('Invalid format')
            patch['format']=p['format']
        for k in ('genres','mechanics'):
            if p.get(k):patch[k]=tags_list(p[k])
        if not patch:raise ValueError('Choose at least one field to update')
        def action():
            for g in selected:g.update(patch)
            write_json(ROOT/'data/games.json',games);update_index(ROOT,games,set());return len(selected)
        n,backup=transact(['data/games.json','data/cover-index.json','data/ngl-release.json'],action);return {'ok':True,'message':f'Updated {n} selected games','backup':backup}

class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*a,**k):super().__init__(*a,directory=str(ROOT),**k)
    def allowed_host(self):return self.headers.get('Host','') in {f'127.0.0.1:{PORT}',f'localhost:{PORT}'}
    def reply(self,obj,status=200):
        data=json.dumps(obj,ensure_ascii=False).encode('utf-8');self.send_response(status);self.send_header('Content-Type','application/json; charset=utf-8');self.send_header('Cache-Control','no-store');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
    def end_headers(self):self.send_header('X-Content-Type-Options','nosniff');self.send_header('Referrer-Policy','no-referrer');super().end_headers()
    def do_GET(self):
        if not self.allowed_host():return self.reply({'error':'Invalid host'},403)
        path=urlparse(self.path).path
        try:
            if path=='/api/session':return self.reply({'token':TOKEN})
            if path=='/api/games':
                games,_=read_library(ROOT);tags=read_json(ROOT/'data/game-tags.json');return self.reply({'games':games,'tags':tags})
            if path=='/api/validate':return self.reply(validate(ROOT))
            # Serve only the Admin UI and public artwork, never arbitrary filesystem paths.
            if path=='/':self.path='/admin.html'
            elif not (path in ('/admin.html','/admin-v3.js','/admin-v3.css','/styles.css','/ngl-v3.css') or path.startswith(('/covers/','/thumbnails/','/branding/','/icons/'))):return self.reply({'error':'Not found'},404)
            resolved=Path(self.translate_path(self.path)).resolve()
            if not resolved.is_relative_to(ROOT) or not resolved.is_file():return self.reply({'error':'Not found'},404)
            return super().do_GET()
        except Exception as e:return self.reply({'error':str(e)},400)
    def do_POST(self):
        if not self.allowed_host() or self.headers.get('X-NGL-Token')!=TOKEN or self.headers.get('Origin') not in (None,f'http://127.0.0.1:{PORT}',f'http://localhost:{PORT}'):return self.reply({'error':'Forbidden'},403)
        try:
            n=int(self.headers.get('Content-Length','0'))
            if not 0<n<=24*1024*1024:raise ValueError('Invalid request size')
            p=json.loads(self.rfile.read(n));path=urlparse(self.path).path
            if path=='/api/save':return self.reply(save_game(p))
            if path=='/api/bulk':return self.reply(bulk_update(p))
            if path=='/api/search-art':
                q=string(p.get('title'),180)
                if not q:raise ValueError('Enter a title')
                results=sg_api('/search/autocomplete/'+quote(q,safe=''),p.get('key',''))
                return self.reply({'games':[{'id':x['id'],'name':x['name']} for x in results[:15]]})
            if path=='/api/grids':
                gid=int(p['gameId']);items=sg_api('/grids/game/'+str(gid)+'?'+urlencode({'dimensions':'600x900','types':'static','nsfw':'false','humor':'false'}),p.get('key',''))
                if not items:items=sg_api('/grids/game/'+str(gid)+'?'+urlencode({'dimensions':'660x930,342x482','types':'static','nsfw':'false','humor':'false'}),p.get('key',''))
                return self.reply({'grids':[{'url':x['url'],'thumb':x.get('thumb') if allowed_art(x.get('thumb')) else x['url'],'width':x.get('width'),'height':x.get('height'),'score':x.get('score')} for x in items if allowed_art(x.get('url'))][:18]})
            if path=='/api/reindex':
                with LOCK:idx=build_index(ROOT,quiet=True)
                return self.reply({'ok':True,'message':f'Rebuilt {len(idx)} thumbnails'})
            return self.reply({'error':'Not found'},404)
        except Exception as e:return self.reply({'error':str(e)},400)
if __name__=='__main__':
    print(f'NGL Admin 3.0: http://127.0.0.1:{PORT}/admin.html\nLeave this window open. Ctrl+C to close.')
    server=ThreadingHTTPServer(('127.0.0.1',PORT),Handler)
    threading.Thread(target=lambda:(time.sleep(.6),webbrowser.open(f'http://127.0.0.1:{PORT}/admin.html')),daemon=True).start()
    try:server.serve_forever()
    except KeyboardInterrupt:pass

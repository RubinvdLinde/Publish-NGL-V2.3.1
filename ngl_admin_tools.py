"""Shared thumbnail, validation and local backup tools for NGL 3.0."""
from pathlib import Path
import hashlib, json, os, shutil, tempfile, datetime, re
from PIL import Image, ImageOps
TIERS=('S','A','B','C','D','E','U')
PLATFORMS={'NS':'Nintendo Switch','NS2':'Nintendo Switch 2','GC':'Nintendo GameCube','WII':'Nintendo Wii','WiiU':'Nintendo Wii U','SNES':'Super Nintendo','GB':'Game Boy'}
STATUS={'unplayed':'Not Played','playing':'Have Played','active':'Currently Playing','played':'Finished','dropped':'Stopped'}
def read_json(path): return json.loads(Path(path).read_text(encoding='utf-8-sig'))
def atomic_bytes(path,content):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
        tmp=Path(f.name);f.write(content)
    try: os.replace(tmp,path)
    finally: tmp.unlink(missing_ok=True)
def write_json(path,obj): atomic_bytes(path,(json.dumps(obj,ensure_ascii=False,indent=2)+'\n').encode('utf-8'))
def now(): return datetime.datetime.now(datetime.timezone.utc).isoformat()
def safe_cover(name):
    if not isinstance(name,str) or not name or Path(name).name!=name or '/' in name or '\\' in name or name in ('.','..'): raise ValueError('Invalid cover filename')
    return name
def read_library(root):
    g=read_json(root/'data/games.json'); t=read_json(root/'data/tier-order.json')
    if not isinstance(g,list) or not g: raise ValueError('Empty or invalid master library')
    ids=[str(x['id']) for x in g]
    if any(not re.fullmatch(r'[0-9]+',i) for i in ids) or len(set(ids))!=len(ids): raise ValueError('Invalid or duplicate master game IDs')
    if not isinstance(t,dict) or any(not isinstance(t.get(x),list) for x in TIERS): raise ValueError('Invalid tier file')
    return g,t
def hash_file(path):
    return hashlib.sha1(Path(path).read_bytes()).hexdigest()[:12]
def appdata():
    return Path(os.environ.get('LOCALAPPDATA') or Path.home()/'.local/share')/'NGL'
def backup_files(root,paths,kind):
    store=appdata();store.mkdir(parents=True,exist_ok=True)
    dst=Path(tempfile.mkdtemp(prefix=kind+'-',dir=store))
    for p in dict.fromkeys(str(x).replace('\\','/') for x in paths):
        src=root/p
        if src.is_file(): (dst/p).parent.mkdir(parents=True,exist_ok=True);shutil.copy2(src,dst/p)
    write_json(dst/'backup-info.json',{'root':str(root),'createdAt':now(),'files':list(dict.fromkeys(str(x).replace('\\','/') for x in paths))})
    return dst
def image_open(path):
    with Image.open(path) as im:
        if im.width*im.height>50_000_000: raise ValueError('Image too large')
        return ImageOps.exif_transpose(im).convert('RGB')
def make_thumb(g,root,output):
    f=root/'covers'/safe_cover(g.get('cover')); ident=str(g['id']); out=output/'thumbnails'/f'{ident}.webp'
    if not f.is_file(): raise ValueError('Missing cover: '+f.name)
    im=image_open(f);thumb=ImageOps.fit(im,(240,360),method=Image.Resampling.LANCZOS)
    out.parent.mkdir(parents=True,exist_ok=True)
    import io
    b=io.BytesIO();thumb.save(b,'WEBP',quality=80,method=4);atomic_bytes(out,b.getvalue())
    return {'cover':f.name,'version':str(g.get('coverVersion') or '1'),'hash':hash_file(f),'bytes':f.stat().st_size,'thumbnail':out.name,'thumbnailBytes':out.stat().st_size,'width':im.width,'height':im.height}
def build_index(root,output=None,quiet=False):
    output=output or root;games,_=read_library(root);idx={};errors=[]
    for n,g in enumerate(games,1):
        try: idx[str(g['id'])]=make_thumb(g,root,output)
        except Exception as e: errors.append(f"#{g['id']} {g['title']}: {e}")
        if not quiet and (n%25==0 or n==len(games)):print(f'Optimised thumbnails: {n}/{len(games)}',flush=True)
    if errors: raise ValueError('Cover validation failed:\n'+'\n'.join(errors))
    write_json(output/'data/cover-index.json',idx);write_json(output/'data/ngl-release.json',{'version':'3.0.2','libraryGeneratedAt':now(),'games':len(games),'libraryHash':hash_file(root/'data/games.json')})
    return idx
def update_index(root,games,changed_ids):
    try: idx=read_json(root/'data/cover-index.json')
    except Exception: idx={}
    for g in games:
        i=str(g['id'])
        if i in changed_ids or i not in idx or idx[i].get('cover')!=g.get('cover') or idx[i].get('version')!=str(g.get('coverVersion') or '1'):
            idx[i]=make_thumb(g,root,root)
    idx={str(g['id']):idx[str(g['id'])] for g in games if str(g['id']) in idx}
    write_json(root/'data/cover-index.json',idx);write_json(root/'data/ngl-release.json',{'version':'3.0.2','libraryGeneratedAt':now(),'games':len(games),'libraryHash':hash_file(root/'data/games.json')})
    return idx
def validate(root):
    games,tiers=read_library(root);ids={str(g['id']) for g in games};order=[str(i) for t in TIERS for i in tiers[t]];errors=[];warnings=[]
    if len(order)!=len(set(order)):errors.append('Duplicate game IDs in tier order')
    if set(order)-ids:errors.append('Unknown IDs in tier order: '+', '.join(sorted(set(order)-ids)))
    if ids-set(order):warnings.append('Games missing from master tier list: '+', '.join(sorted(ids-set(order))))
    pairs=set();covers=set()
    for g in games:
        i=str(g['id']);key=(re.sub(r'[^a-z0-9]','',g['title'].casefold()),g.get('platform'))
        if key in pairs:warnings.append(f"Potential duplicate: #{i} {g['title']}")
        pairs.add(key)
        try:
            name=safe_cover(g.get('cover'));p=root/'covers'/name
            if name in covers:warnings.append('Shared cover filename: '+name)
            covers.add(name)
            if not p.is_file():raise ValueError('Missing file')
            with Image.open(p) as im: im.verify()
        except Exception as e:errors.append(f"#{i} {g['title']}: {e}")
        for field,upper in [('metaScore',100),('score',100),('mainExtra',100000),('completionist',100000),('timePlayed',100000)]:
            v=g.get(field)
            if v is None or v=='' or v=='tbd':continue
            try:
                if not 0<=float(v)<=upper:raise ValueError()
            except Exception:warnings.append(f"#{i} invalid {field}: {v}")
    return {'games':len(games),'errors':errors,'warnings':warnings}

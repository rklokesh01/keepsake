// A stand-in for GitHub: serves the site, the parts of the API it uses, and a few pages to save from.
import http from 'http';import fs from 'fs';import path from 'path';
const root=process.env.REPO;const files=new Map();const SKIP=new Set(['.git','.nojekyll','media','tests','key.json']);
const walk=d=>{for(const f of fs.readdirSync(d)){if(SKIP.has(f))continue;const p=path.join(d,f);fs.statSync(p).isDirectory()?walk(p):files.set(path.relative(root,p),fs.readFileSync(p))}};walk(root);
// Always start from an empty library, whatever the real one holds.
files.set('data/library.json',Buffer.from('{"version":1,"profile":{"name":"","about":""},"channels":{},"blocks":{}}'));
let n=1,commits=[],staleNext=0;const oid=()=>'c'+n;
const mime={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',json:'application/json',webm:'video/webm',mp4:'video/mp4',webp:'image/webp',png:'image/png',gif:'image/gif',jpg:'image/jpeg'};
http.createServer((q,s)=>{const u=new URL(q.url,'http://x');const H={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'};
const j=(c,o)=>{s.writeHead(c,{...H,'Content-Type':'application/json'});s.end(JSON.stringify(o))};
if(q.method==='OPTIONS'){s.writeHead(204,H);return s.end()}
if(u.pathname==='/_state')return j(200,{commits,files:[...files.keys()].filter(f=>f.startsWith('media')),lib:JSON.parse(files.get('data/library.json'))});
if(u.pathname==='/_stale'){staleNext=2;return j(200,{})}
if(u.pathname.startsWith('/page')){s.writeHead(200,{'Content-Type':'text/html'});return s.end(fs.readFileSync('page.html'))}
if(u.pathname.startsWith('/pin/')){s.writeHead(200,{'Content-Type':'text/html'});const f=u.pathname.includes('huge')?'huge':'clip';return s.end(u.pathname.includes('still')?'<meta property="og:image" content="/img/cover.png">':`<meta property="og:image" content="/img/cover.png"><script data-test-id="video-snippet" type="application/ld+json">{"@type":"VideoObject","contentUrl":"http://files.test:8123/img/${f}.webm"}</script>`)}
if(u.pathname.startsWith('/img/')){s.writeHead(200,{'Content-Type':u.pathname.endsWith('webm')?'video/webm':u.pathname.endsWith('mp4')?'video/mp4':'image/png','Content-Length':fs.statSync('.'+decodeURIComponent(u.pathname)).size});return s.end(fs.readFileSync('.'+decodeURIComponent(u.pathname)))}
if(u.pathname.startsWith('/me/library/')){const f=u.pathname.slice(12)||'index.html';if(!files.has(f)){s.writeHead(404);return s.end()}s.writeHead(200,{'Content-Type':mime[f.split('.').pop()]});return s.end(files.get(f))}
if(u.pathname.endsWith('/contents/data/key.json')){if(!files.has('data/key.json'))return j(404,{});s.writeHead(200,H);return s.end(files.get('data/key.json'))}
if(q.headers.authorization!=='Bearer good')return j(401,{message:'Bad credentials'});
if(u.pathname==='/repos/me/library')return j(200,{default_branch:'main',name:'library',owner:{login:'me'}});
if(u.pathname.includes('/git/ref/heads/main'))return j(200,{object:{sha:oid()}});
let m=u.pathname.match(/\/contents\/(.+)/);if(m){if(!files.has(m[1]))return j(404,{message:'Not Found'});s.writeHead(200,H);return s.end(files.get(m[1]))}
if(u.pathname==='/graphql'){let b='';q.on('data',d=>b+=d);q.on('end',()=>{const i=JSON.parse(b).variables.input;if(staleNext>0){staleNext--;n++}
if(i.expectedHeadOid!==oid())return j(200,{data:{createCommitOnBranch:null},errors:[{type:'STALE_DATA',message:`Expected branch to point to "${oid()}" but it did not.`}]});
for(const d of i.fileChanges.deletions){if(!files.has(d.path))return j(200,{errors:[{message:'no path '+d.path}]});files.delete(d.path)}
for(const a of i.fileChanges.additions)files.set(a.path,Buffer.from(a.contents,'base64'));n++;commits.push(i.message.headline);j(200,{data:{createCommitOnBranch:{commit:{oid:oid()}}}})});return}
j(404,{message:'Not Found'})}).listen(8123);

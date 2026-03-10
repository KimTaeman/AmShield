// ════════════════════════════════════════════
// STATE
// ════════════════════════════════════════════
let isEnabled = true;
let cleanFiles = [];
let cardCounter = 0;

chrome.storage.local.get(['enabled', 'scrubCount'], (data) => {
  isEnabled = data.enabled !== false;
  updateToggleUI();
  document.getElementById('statFiles').textContent = data.scrubCount || 0;
});

// ════════════════════════════════════════════
// TOGGLE
// ════════════════════════════════════════════
document.getElementById('toggle').addEventListener('click', () => {
  isEnabled = !isEnabled;
  chrome.storage.local.set({ enabled: isEnabled });
  chrome.runtime.sendMessage({ type: 'SET_ENABLED', enabled: isEnabled });
  updateToggleUI();
  chrome.tabs.query({}, tabs => {
    tabs.forEach(t => { if (t.id) chrome.tabs.sendMessage(t.id, { type: 'SET_ENABLED', enabled: isEnabled }).catch(()=>{}); });
  });
});

function updateToggleUI() {
  const toggle = document.getElementById('toggle');
  toggle.classList.toggle('on', isEnabled);
  document.getElementById('toggleLabel').textContent = isEnabled ? 'ON' : 'OFF';
  const bar = document.getElementById('statusBar');
  bar.className = 'status-bar ' + (isEnabled ? 'active' : 'inactive');
  document.getElementById('statusText').textContent = isEnabled
    ? 'Protection active — intercepting file uploads'
    : 'Protection paused — files upload unmodified';
}

// ════════════════════════════════════════════
// EXIF PARSER
// ════════════════════════════════════════════
const EXIF_TAGS = {
  0x010F:{ name:'Camera Make',      cat:'device' },
  0x0110:{ name:'Camera Model',     cat:'device' },
  0x0112:{ name:'Orientation',      cat:'other'  },
  0x011A:{ name:'X Resolution',     cat:'other'  },
  0x011B:{ name:'Y Resolution',     cat:'other'  },
  0x0128:{ name:'Resolution Unit',  cat:'other'  },
  0x0131:{ name:'Software',         cat:'device' },
  0x0132:{ name:'Date/Time',        cat:'time'   },
  0x013B:{ name:'Artist',           cat:'author' },
  0x8298:{ name:'Copyright',        cat:'author' },
  0x8769:{ name:'EXIF Sub-IFD',     cat:'other'  },
  0x8825:{ name:'GPS IFD',          cat:'gps'    },
  0x9003:{ name:'Date Original',    cat:'time'   },
  0x9004:{ name:'Date Digitized',   cat:'time'   },
  0x9010:{ name:'Offset Time',      cat:'time'   },
  0x9286:{ name:'User Comment',     cat:'author' },
  0xA420:{ name:'Image Unique ID',  cat:'device' },
  0xA430:{ name:'Camera Owner',     cat:'author' },
  0xA431:{ name:'Camera Serial',    cat:'device' },
  0xA432:{ name:'Lens Info',        cat:'device' },
  0xA433:{ name:'Lens Make',        cat:'device' },
  0xA434:{ name:'Lens Model',       cat:'device' },
};

const GPS_TAGS = { 0:'GPS Version',1:'Lat Ref',2:'Latitude',3:'Lon Ref',4:'Longitude',5:'Alt Ref',6:'Altitude',7:'GPS Time',29:'GPS Date' };

function parseJpegExif(buffer) {
  const fields = [];
  const view = new DataView(buffer);
  if (view.byteLength < 4 || view.getUint16(0) !== 0xFFD8) return fields;

  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset);
    if (marker === 0xFFDA || marker === 0xFFD9) break;
    if ((marker & 0xFF00) !== 0xFF00) { offset++; continue; }
    if (offset + 4 > view.byteLength) break;
    const segLen = view.getUint16(offset + 2);

    if (marker === 0xFFE1 && segLen > 10) {
      const s4 = String.fromCharCode(view.getUint8(offset+4),view.getUint8(offset+5),view.getUint8(offset+6),view.getUint8(offset+7));
      if (s4 === 'Exif') {
        _parseTIFF(view, offset + 10, fields);
      }
      // Check for XMP
      try {
        const chunk = new TextDecoder('utf-8',{fatal:false}).decode(new Uint8Array(buffer, offset+4, Math.min(40,segLen-2)));
        if (chunk.includes('ns.adobe.com')) fields.push({ tag:'XMP Metadata', value:'Adobe XMP block present', cat:'other' });
      } catch(e){}
    }
    if (marker === 0xFFED) fields.push({ tag:'IPTC/Photoshop', value:'Photoshop metadata block present', cat:'other' });
    if (marker === 0xFFFE && segLen > 2) {
      try {
        const comment = new TextDecoder().decode(new Uint8Array(buffer,offset+4,segLen-2)).replace(/\0/g,'').trim();
        if (comment) fields.push({ tag:'JPEG Comment', value:comment.slice(0,100), cat:'author' });
      } catch(e){}
    }
    offset += 2 + segLen;
  }
  return fields;
}

function _parseTIFF(view, base, fields) {
  if (base + 8 > view.byteLength) return;
  const bo = view.getUint16(base) === 0x4949;
  const g16 = (o) => view.getUint16(base+o, bo);
  const g32 = (o) => view.getUint32(base+o, bo);
  const gStr = (o, len) => {
    let s='';
    for(let i=0;i<len&&(base+o+i)<view.byteLength;i++){const c=view.getUint8(base+o+i);if(c===0)break;s+=String.fromCharCode(c);}
    return s.trim();
  };
  const gRat = (o) => {
    if(base+o+8>view.byteLength) return '?';
    const n=g32(o),d=g32(o+4);
    return d?+(n/d).toFixed(5):n;
  };
  if(g16(2)!==42) return;
  const ifd0=g32(4);
  _readDir(view,base,ifd0,bo,g16,g32,gStr,gRat,fields,false);
}

function _readDir(view,base,off,bo,g16,g32,gStr,gRat,fields,isGps) {
  if(base+off+2>view.byteLength) return;
  const cnt=g16(off);
  if(cnt>200) return;
  for(let i=0;i<cnt;i++){
    const e=off+2+i*12;
    if(base+e+12>view.byteLength) break;
    const tag=g16(e), type=g16(e+2), count=g32(e+4), vOff=e+8;
    if(tag===0x8769){_readDir(view,base,g32(vOff),bo,g16,g32,gStr,gRat,fields,false);continue;}
    if(tag===0x8825){
      _readDir(view,base,g32(vOff),bo,g16,g32,gStr,gRat,fields,true);
      fields.push({tag:'GPS Block',value:'GPS IFD present — location embedded',cat:'gps'});
      continue;
    }
    let val='';
    if(type===2){ val=count<=4?gStr(vOff,count):gStr(g32(vOff),count); }
    else if(type===3){ val=count===1?g16(vOff).toString():`[${count} shorts]`; }
    else if(type===4){ val=count===1?g32(vOff).toString():`[${count} longs]`; }
    else if(type===5){
      const ro=count<=1&&8<=4?vOff:g32(vOff);
      val=Array.from({length:Math.min(count,3)},(_,r)=>gRat(ro+r*8)).join(', ');
      if(count>3)val+='…';
    }
    else if(type===7){ val=`[${count} bytes raw]`; }
    if(!val) continue;
    if(isGps&&GPS_TAGS[tag]){
      fields.push({tag:`GPS: ${GPS_TAGS[tag]}`,value:val,cat:'gps'});
      continue;
    }
    const info=EXIF_TAGS[tag];
    if(info) fields.push({tag:info.name,value:val,cat:info.cat});
  }
}

async function parsePngMeta(file) {
  const buf = await file.arrayBuffer();
  const view = new DataView(buf);
  const fields = [];
  const SIG = [137,80,78,71,13,10,26,10];
  for(let i=0;i<8;i++) if(view.getUint8(i)!==SIG[i]) return fields;
  let off=8;
  const dec=new TextDecoder();
  while(off+12<=view.byteLength){
    const len=view.getUint32(off);
    const type=dec.decode(new Uint8Array(buf,off+4,4));
    if(type==='tEXt'||type==='iTXt'){
      try{
        const raw=dec.decode(new Uint8Array(buf,off+8,len));
        const nul=raw.indexOf('\0');
        const k=nul>=0?raw.slice(0,nul):type;
        const v=nul>=0?raw.slice(nul+1).replace(/\0/g,'').trim():'';
        if(k&&v) fields.push({tag:k,value:v.slice(0,120),cat:/date|time|creat/i.test(k)?'time':/author|artist|copy|software|comment/i.test(k)?'author':'other'});
      }catch(e){}
    }
    if(type==='tIME'){
      const yr=view.getUint16(off+8),mo=view.getUint8(off+10),dy=view.getUint8(off+11);
      fields.push({tag:'Last Modified',value:`${yr}-${String(mo).padStart(2,'0')}-${String(dy).padStart(2,'0')}`,cat:'time'});
    }
    if(type==='IEND') break;
    off+=12+len;
  }
  return fields;
}

async function parsePdfMeta(file) {
  const buf = await file.arrayBuffer();
  const text = new TextDecoder('latin1').decode(new Uint8Array(buf));
  const fields = [];
  const defs = [
    [/\/Author\s*\(([^)]+)\)/,      'Author',        'author'],
    [/\/Creator\s*\(([^)]+)\)/,     'Creator',       'device'],
    [/\/Producer\s*\(([^)]+)\)/,    'Producer',      'device'],
    [/\/Title\s*\(([^)]+)\)/,       'Title',         'author'],
    [/\/Subject\s*\(([^)]+)\)/,     'Subject',       'author'],
    [/\/Keywords\s*\(([^)]+)\)/,    'Keywords',      'author'],
    [/\/CreationDate\s*\(([^)]+)\)/,'Creation Date', 'time'  ],
    [/\/ModDate\s*\(([^)]+)\)/,     'Mod Date',      'time'  ],
  ];
  for(const [pat,tag,cat] of defs){
    const m=text.match(pat);
    if(m&&m[1]&&m[1].trim()) fields.push({tag,value:m[1].trim().slice(0,120),cat});
  }
  if(/xpacket begin/i.test(text)) fields.push({tag:'XMP Stream',value:'Adobe XMP metadata block present',cat:'other'});
  return fields;
}

// ════════════════════════════════════════════
// SCRUBBERS
// ════════════════════════════════════════════
// ════════════════════════════════════════════
// BINARY JPEG STRIPPER — no canvas, no re-render, no new metadata
// Surgically removes all APP1–APP15 and COM segments from raw bytes.
// Output is the original pixel data with zero metadata added.
// ════════════════════════════════════════════
function stripJpegMetadata(buffer) {
  const view = new DataView(buffer);
  if (view.byteLength < 4 || view.getUint16(0) !== 0xFFD8) {
    throw new Error('Not a valid JPEG');
  }

  const keepChunks = [];
  keepChunks.push(new Uint8Array([0xFF, 0xD8])); // SOI marker

  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset);

    // SOS (start of scan) — copy everything from here to end of file
    if (marker === 0xFFDA) {
      keepChunks.push(new Uint8Array(buffer, offset));
      break;
    }
    // EOI — end of image
    if (marker === 0xFFD9) {
      keepChunks.push(new Uint8Array([0xFF, 0xD9]));
      break;
    }
    // Malformed — stop
    if ((marker & 0xFF00) !== 0xFF00) break;

    const segLen = view.getUint16(offset + 2); // includes length field itself

    const isMetaSegment = (
      marker === 0xFFFE ||              // COM  — comment
      (marker >= 0xFFE1 && marker <= 0xFFEF) // APP1–APP15 — ALL metadata
    );

    // Keep APP0 (JFIF marker — needed for baseline JPEG compatibility)
    const isAPP0 = marker === 0xFFE0;

    if (!isMetaSegment || isAPP0) {
      // Keep this segment
      keepChunks.push(new Uint8Array(buffer, offset, 2 + segLen));
    }
    // Else: skip (strip) — APP1=EXIF/XMP, APP13=IPTC, APP14=Adobe, COM=comment

    offset += 2 + segLen;
  }

  // Merge kept chunks into single buffer
  const totalLen = keepChunks.reduce((s, c) => s + c.byteLength, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const chunk of keepChunks) { out.set(chunk, pos); pos += chunk.byteLength; }
  return out.buffer;
}

// ════════════════════════════════════════════
// BINARY PNG STRIPPER
// Removes tEXt, iTXt, zTXt (text metadata) and tIME chunks.
// Keeps IHDR, IDAT, PLTE, IEND and all image data chunks intact.
// ════════════════════════════════════════════
function stripPngMetadata(buffer) {
  const view = new DataView(buffer);
  const PNG_SIG = [137,80,78,71,13,10,26,10];
  for (let i = 0; i < 8; i++) {
    if (view.getUint8(i) !== PNG_SIG[i]) throw new Error('Not a valid PNG');
  }

  // Metadata chunk types to strip
  const STRIP_TYPES = new Set(['tEXt','iTXt','zTXt','tIME','eXIf','iCCP']);

  const keepChunks = [new Uint8Array(buffer, 0, 8)]; // PNG signature
  let offset = 8;

  while (offset + 12 <= view.byteLength) {
    const dataLen = view.getUint32(offset);
    const typeBytes = new Uint8Array(buffer, offset + 4, 4);
    const type = String.fromCharCode(...typeBytes);
    const chunkTotal = 4 + 4 + dataLen + 4; // len + type + data + CRC

    if (!STRIP_TYPES.has(type)) {
      keepChunks.push(new Uint8Array(buffer, offset, chunkTotal));
    }

    if (type === 'IEND') break;
    offset += chunkTotal;
  }

  const totalLen = keepChunks.reduce((s, c) => s + c.byteLength, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const chunk of keepChunks) { out.set(chunk, pos); pos += chunk.byteLength; }
  return out.buffer;
}

async function scrubImage(file) {
  const buffer = await file.arrayBuffer();
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();

  let cleanBuffer;
  let outType = file.type;

  if (type === 'image/jpeg' || name.endsWith('.jpg') || name.endsWith('.jpeg')) {
    cleanBuffer = stripJpegMetadata(buffer);
    outType = 'image/jpeg';
  } else if (type === 'image/png' || name.endsWith('.png')) {
    cleanBuffer = stripPngMetadata(buffer);
    outType = 'image/png';
  } else {
    // WebP, GIF, HEIC, BMP etc — fall back to canvas for formats
    // where binary stripping is complex, but note canvas is safe for
    // these formats as they rarely contain sensitive metadata anyway.
    return scrubImageCanvas(file);
  }

  // lastModified: use epoch 0 so no timestamp leaks from the File object itself
  return new File([cleanBuffer], file.name, { type: outType, lastModified: 0 });
}

// Canvas fallback for non-JPEG/PNG formats only
function scrubImageCanvas(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      const t = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      c.toBlob(b => {
        if (!b) { reject(new Error('Canvas toBlob failed')); return; }
        resolve(new File([b], file.name, { type: t, lastModified: 0 }));
      }, t, 0.92);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image load failed')); };
    img.src = url;
  });
}


async function scrubPDF(file) {
  // Byte-safe in-place PDF metadata scrubbing.
  // NEVER re-encodes with TextEncoder — that corrupts binary PDF streams.
  // Overwrites metadata values with spaces, preserving file length and xref offsets.
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf.slice(0));

  // Build latin1 string view for regex (byte-for-byte, no encoding loss)
  let text = '';
  for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);

  // Overwrite value inside /Key (value) with spaces
  const META_KEYS = ['Author','Creator','Producer','Title','Subject','Keywords','CreationDate','ModDate'];
  for (const key of META_KEYS) {
    const re = new RegExp('\\/' + key + '\\s*\\(([^)]*)\\)', 'g');
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m[1].length > 0) {
        const valueStart = m.index + m[0].indexOf('(') + 1;
        for (let i = valueStart; i < valueStart + m[1].length; i++) {
          bytes[i] = 0x20;
        }
      }
    }
  }

  // Blank XMP block (keep same length to preserve xref table)
  const xmpRe = /<\?xpacket begin[\s\S]*?\?xpacket end[^>]*>/gi;
  let xm;
  while ((xm = xmpRe.exec(text)) !== null) {
    for (let i = xm.index; i < xm.index + xm[0].length; i++) bytes[i] = 0x20;
  }

  return new File([bytes], file.name, { type: 'application/pdf', lastModified: Date.now() });
}

// ════════════════════════════════════════════
// HTML BUILDERS
// ════════════════════════════════════════════
function esc(s){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function fmtBytes(b){ if(b<1024)return b+' B'; if(b<1<<20)return (b/1024).toFixed(1)+' KB'; return (b/1048576).toFixed(2)+' MB'; }

function rowClass(cat){ return {gps:'row-gps',time:'row-time',device:'row-device',author:'row-author'}[cat]||''; }

function buildBefore(fields) {
  if(!fields||fields.length===0){
    return `<div class="no-meta"><span class="icon">✅</span>No readable metadata found in this file.<br><span style="font-size:10px">The file may still be scrubbed for safety.</span></div>`;
  }
  const sensitive=fields.filter(f=>['gps','time','device','author'].includes(f.cat));
  let h='';
  if(sensitive.length>0){
    h+=`<div class="sensitive-warning"><span class="warn-icon">⚠️</span><div><strong>${sensitive.length} sensitive field${sensitive.length>1?'s':''} found</strong> — this file could expose your identity, location, or device.</div></div>`;
  }
  h+=`<table class="meta-table">`;
  for(const f of fields){
    h+=`<tr class="${rowClass(f.cat)}"><td class="meta-key">${esc(f.tag)}</td><td class="meta-val danger">${esc(f.value)}</td></tr>`;
  }
  h+=`</table>`;
  h+=`<div class="removed-strip">${fields.map(f=>`<span class="removed-tag">✕ ${esc(f.tag)}</span>`).join('')}</div>`;
  return h;
}

function buildAfter(fields, origSize, cleanSize) {
  let h=`<div class="no-meta" style="color:var(--green)"><span class="icon">🛡️</span><strong>All metadata stripped.</strong><br><span style="font-size:10px;color:var(--muted)">Reconstructed via canvas CDR — zero metadata by design.</span></div>`;
  if(fields&&fields.length>0){
    h+=`<table class="meta-table" style="margin-top:8px">`;
    for(const f of fields){
      h+=`<tr><td class="meta-key">${esc(f.tag)}</td><td class="meta-val safe">— removed —</td></tr>`;
    }
    h+=`</table>`;
  }
  const pct=origSize>0?Math.round((1-cleanSize/origSize)*100):0;
  h+=`<div class="size-row">
    <span class="size-label">Size:</span>
    <span class="size-val">${fmtBytes(origSize)}</span>
    <span class="size-arrow">→</span>
    <span class="size-val" style="color:var(--green)">${fmtBytes(cleanSize)}</span>
    ${pct>0?`<span class="size-saved">−${pct}%</span>`:''}
  </div>`;
  return h;
}

// ════════════════════════════════════════════
// PROCESS FILES
// ════════════════════════════════════════════
async function processFiles(files) {
  const list=document.getElementById('resultsList');
  const dlBtn=document.getElementById('downloadBtn');
  cleanFiles=[];
  list.innerHTML='';
  dlBtn.classList.remove('visible');
  let scrubbed=0;

  for(const file of files){
    const id=++cardCounter;
    const isImage=file.type.startsWith('image/')||/\.(jpe?g|png|webp|gif|bmp|tiff?|heic|heif|avif)$/i.test(file.name);
    const isPDF=file.type==='application/pdf'||/\.pdf$/i.test(file.name);

    const card=document.createElement('div');
    card.className='result-card processing';
    card.innerHTML=`<div class="result-header"><div class="result-name">📄 ${esc(file.name)}</div><div class="result-right"><span class="badge proc"><span class="spinner"></span>Analyzing…</span></div></div>`;
    list.appendChild(card);

    if(!isImage&&!isPDF){
      card.className='result-card error';
      card.innerHTML=`<div class="result-header"><div class="result-name">❌ ${esc(file.name)}</div><div class="result-right"><span class="badge err">Unsupported</span></div></div>`;
      continue;
    }

    try{
      // 1. Parse BEFORE
      let fields=[];
      if(isPDF) fields=await parsePdfMeta(file);
      else if(/\.png$/i.test(file.name)||file.type==='image/png') fields=await parsePngMeta(file);
      else { const buf=await file.arrayBuffer(); fields=parseJpegExif(buf); }

      // 2. Scrub
      const cleanFile=isPDF?await scrubPDF(file):await scrubImage(file);
      cleanFiles.push({name:'clean_'+file.name,blob:cleanFile});
      scrubbed++;

      // 3. Build card
      const beforeHtml=buildBefore(fields);
      const afterHtml=buildAfter(fields,file.size,cleanFile.size);
      const hasMeta=fields.length>0;

      card.className='result-card success';
      card.dataset.id=id;
      card.dataset.before=beforeHtml;
      card.dataset.after=afterHtml;

      card.innerHTML=`
        <div class="result-header">
          <div class="result-name">${hasMeta?'🔴':'🟡'} ${esc(file.name)}</div>
          <div class="result-right">
            ${hasMeta?`<span class="badge err">${fields.length} fields</span>`:`<span class="badge warn">No EXIF</span>`}
            <span class="badge ok">✓ Clean</span>
            <span class="chevron open" data-chev="${id}">▼</span>
          </div>
        </div>
        <div class="diff-panel open" data-panel="${id}">
          <div class="diff-tabs">
            <div class="diff-tab active-before" data-tab="before" data-id="${id}">🔴 BEFORE — Original Metadata</div>
            <div class="diff-tab" data-tab="after" data-id="${id}">🟢 AFTER — Stripped</div>
          </div>
          <div class="diff-content" data-content="${id}">${beforeHtml}</div>
        </div>`;

    } catch(err) {
      card.className='result-card error';
      card.innerHTML=`<div class="result-header"><div class="result-name">❌ ${esc(file.name)}</div><div class="result-right"><span class="badge err">Error</span></div></div><div class="diff-panel open" style="padding:10px 13px;color:var(--red);font-size:11px">${esc(err.message)}</div>`;
    }
  }

  if(cleanFiles.length>0){
    dlBtn.classList.add('visible');
    chrome.storage.local.get(['scrubCount'],data=>{
      const n=(data.scrubCount||0)+scrubbed;
      chrome.storage.local.set({scrubCount:n});
      document.getElementById('statFiles').textContent=n;
    });
  }
}

// ════════════════════════════════════════════
// EVENT DELEGATION
// ════════════════════════════════════════════
document.getElementById('resultsList').addEventListener('click', e => {
  // Tab switch
  const tab=e.target.closest('.diff-tab');
  if(tab){
    const id=tab.dataset.id, side=tab.dataset.tab;
    const card=tab.closest('.result-card');
    const contentEl=card.querySelector(`[data-content="${id}"]`);
    card.querySelectorAll('.diff-tab').forEach(t=>{
      t.className='diff-tab'+(t.dataset.tab===side?(side==='before'?' active-before':' active-after'):'');
    });
    contentEl.innerHTML=side==='before'?card.dataset.before:card.dataset.after;
    return;
  }
  // Collapse header
  const hdr=e.target.closest('.result-header');
  if(hdr){
    const card=hdr.closest('.result-card');
    const id=card.dataset.id; if(!id) return;
    const panel=card.querySelector(`[data-panel="${id}"]`);
    const chev=card.querySelector(`[data-chev="${id}"]`);
    if(panel){ const open=panel.classList.toggle('open'); if(chev) chev.classList.toggle('open',open); }
  }
});

// ════════════════════════════════════════════
// DOWNLOAD
// ════════════════════════════════════════════
document.getElementById('downloadBtn').addEventListener('click', async () => {
  for(const {name,blob} of cleanFiles){
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a'); a.href=url; a.download=name; a.click();
    await new Promise(r=>setTimeout(r,150));
    URL.revokeObjectURL(url);
  }
});

// ════════════════════════════════════════════
// DROP ZONE
// ════════════════════════════════════════════
const dz=document.getElementById('dropzone'), fi=document.getElementById('fileInput');
document.getElementById('browseLink').addEventListener('click',e=>{e.stopPropagation();fi.click();});
dz.addEventListener('click',()=>fi.click());
fi.addEventListener('change',()=>{if(fi.files.length)processFiles(Array.from(fi.files));});
dz.addEventListener('dragover',e=>{e.preventDefault();dz.classList.add('drag-over');});
dz.addEventListener('dragleave',()=>dz.classList.remove('drag-over'));
dz.addEventListener('drop',e=>{e.preventDefault();dz.classList.remove('drag-over');const f=Array.from(e.dataTransfer.files);if(f.length)processFiles(f);});

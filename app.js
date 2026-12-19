const STATIC_PHOTOS = [
  "photos/foto-01.jpg","photos/foto-02.jpg","photos/foto-03.jpg","photos/foto-04.jpg",
  "photos/foto-05.jpg","photos/foto-06.jpg","photos/foto-07.jpg","photos/foto-08.jpg",
  "photos/foto-09.jpg","photos/foto-10.jpg","photos/foto-11.jpg","photos/foto-12.jpg",
  "photos/foto-13.jpg","photos/foto-14.jpg","photos/foto-15.jpg","photos/foto-16.jpg",
  "photos/foto-17.jpg","photos/foto-18.jpg","photos/foto-19.jpg","photos/foto-20.jpg",
  "photos/foto-21.jpg","photos/foto-22.jpg","photos/foto-23.jpg","photos/foto-24.jpg",
  "photos/foto-25.jpg","photos/foto-26.jpg","photos/foto-27.jpg","photos/foto-28.jpg",
  "photos/foto-29.jpg","photos/foto-30.jpg","photos/foto-31.jpg","photos/foto-32.jpg",
  "photos/foto-33.jpg","photos/foto-34.jpg","photos/foto-35.jpg","photos/foto-36.jpg",
  "photos/foto-37.jpg","photos/foto-38.jpg","photos/foto-39.jpg","photos/foto-40.jpg",
  "photos/foto-41.jpg","photos/foto-42.jpg","photos/foto-43.jpg"
];

// Foto asli 43 + foto tambahan dari admin panel (dimuat dari /api).
let PHOTOS = STATIC_PHOTOS.map((src,i)=>({id:i+1, src, caption:""}));

// Marquee (duplicated for a seamless loop)
function renderMarquee(){
  const words = ["Bawokek Pres.CV","For Fun",PHOTOS.length+" Foto","Buat Hiburan"];
  const track = document.getElementById("marqueeTrack");
  track.replaceChildren();
  for(let r=0;r<4;r++) words.forEach(w=>{
    const s=document.createElement("span"); s.textContent=w;
    const star=document.createElement("span"); star.className="star"; star.textContent="★";
    track.append(s,star);
  });
}
renderMarquee();
function terbilang(n){
  const satuan=["","satu","dua","tiga","empat","lima","enam","tujuh","delapan","sembilan","sepuluh","sebelas"];
  if(n<12) return satuan[n];
  if(n<20) return terbilang(n-10)+" belas";
  if(n<100) return terbilang(Math.floor(n/10))+" puluh"+(n%10?" "+terbilang(n%10):"");
  if(n<200) return "seratus"+(n%100?" "+terbilang(n%100):"");
  if(n<1000) return terbilang(Math.floor(n/100))+" ratus"+(n%100?" "+terbilang(n%100):"");
  return String(n);
}
function updateCounts(){
  const total = PHOTOS.length;
  const set=(id,txt)=>{ const el=document.getElementById(id); if(el) el.textContent=txt; };
  set("countTop", total+" Foto");
  set("countChip", total+" Momen");
  set("countWords", terbilang(total));
  set("countFooter", "For Fun ★ "+total+" foto");
  set("lbTotal", total);
  renderMarquee();
}

const grid = document.getElementById("grid");
let order = PHOTOS.map((_,i)=>i);   // current display order (indexes into PHOTOS)
let current = 0;                    // position within `order` shown in lightbox

// State komentar/reaksi — WAJIB dideklarasikan sebelum render() pertama
// dipanggil, kalau tidak kena TDZ ReferenceError dan script berhenti.
const EMOJIS = ["❤️","😂","😮","😢","🔥","👍"];
const API = "https://bawok87-api.karepkuloh00.workers.dev/api";
const reactionsEl = document.getElementById("reactions");
const clistEl = document.getElementById("clist");
const cmsgEl = document.getElementById("cmsg");
const cnameEl = document.getElementById("cname");
const ctextEl = document.getElementById("ctext");
const csendEl = document.getElementById("csend");
let pollTimer = null;
let apiOk = true;
const statsCache = {};
// Saklar website dari admin panel: status dibaca dari /api (503 closed).
// Galeri tidak dirender sebelum status pertama terbaca (body.site-checking),
// jadi saat MATI foto tidak sempat tampil. API gangguan saat pertama muat =
// galeri statis tetap ditampilkan (default nyala), bukan halaman kosong.
let siteClosed = false;
let siteReady = false;
// Chip Tantangan TIDAK ada di HTML statis (biar scanner tidak membacanya
// saat tantangan mati): dibuat JS hanya bila /api bilang challengeOn.
function renderChallengeChip(on){
  const old = document.getElementById("challengeChip");
  if(old) old.remove();
  if(!on) return;
  const meta = document.getElementById("metaChips");
  if(!meta) return;
  const a = document.createElement("a");
  a.className = "chip chipLink";
  a.id = "challengeChip";
  a.href = "https://bawokekpres.netlify.app/tantangan.html";
  a.textContent = "★ Tantangan";
  meta.appendChild(a);
}
function showClosed(){
  siteClosed = true;
  siteReady = true;
  document.body.classList.remove("site-checking");
  document.body.classList.add("site-closed");
  document.getElementById("closedPage").hidden = false;
  renderChallengeChip(false);
  closeLightbox();
  grid.replaceChildren(); // foto benar-benar keluar dari halaman
}
function showOpen(){
  siteClosed = false;
  siteReady = true;
  document.body.classList.remove("site-checking","site-closed");
  document.getElementById("closedPage").hidden = true;
  updateCounts();
  render();
}

function pad(n){ return String(n).padStart(2,"0"); }

function render(){
  grid.replaceChildren();
  order.forEach((photoIdx, pos)=>{
    const n = PHOTOS[photoIdx].id;
    const card = document.createElement("button");
    card.type = "button";
    card.className = "card";
    card.setAttribute("aria-label","Buka foto nomor "+n);
    const num=document.createElement("span"); num.className="num"; num.textContent="No. "+pad(n);
    const img=document.createElement("img"); img.src=PHOTOS[photoIdx].src;
    img.alt="Foto nomor "+n+" — BAWOKEK PRES.CV"; img.loading="lazy"; img.decoding="async";
    img.draggable=false;
    const wm=document.createElement("span"); wm.className="watermark"; wm.textContent="BAWOKEK PRES.CV";
    const cap=document.createElement("span"); cap.className="cap";
    const capLabel=document.createElement("span"); capLabel.textContent="Foto "+pad(n);
    const stats=document.createElement("span"); stats.className="stats"; stats.id="stats-"+n;
    const arr=document.createElement("span"); arr.className="arr"; arr.textContent="↗";
    cap.append(capLabel,stats,arr);
    card.append(num,img,wm,cap);
    if(PHOTOS[photoIdx].caption){
      const capText=document.createElement("span");
      capText.className="cardCaption";
      capText.textContent=PHOTOS[photoIdx].caption;
      card.append(capText);
    }
    card.addEventListener("click",()=>openLightbox(pos));
    grid.appendChild(card);
  });
  Object.values(statsCache).forEach(d=>updateCardStats(d.photoId, d));
}

document.getElementById("shuffleBtn").addEventListener("click",()=>{
  if(siteClosed || !siteReady) return;
  for(let i=order.length-1;i>0;i--){
    const j = Math.floor(Math.random()*(i+1));
    [order[i],order[j]] = [order[j],order[i]];
  }
  render();
});
document.getElementById("resetBtn").addEventListener("click",()=>{
  if(siteClosed || !siteReady) return;
  order = PHOTOS.map((_,i)=>i);
  render();
});

// Lightbox
const lb = document.getElementById("lightbox");
const lbImg = document.getElementById("lbImg");
const lbNum = document.getElementById("lbNum");

function show(){
  const photoIdx = order[current];
  lbImg.src = PHOTOS[photoIdx].src;
  lbImg.alt = "Foto nomor "+PHOTOS[photoIdx].id+" — BAWOKEK PRES.CV";
  lbNum.textContent = "No. "+pad(PHOTOS[photoIdx].id);
  const lbCap=document.getElementById("lbCaption");
  if(lbCap) lbCap.textContent = PHOTOS[photoIdx].caption ? " — "+PHOTOS[photoIdx].caption : "";
  // preload neighbours
  [1,-1].forEach(d=>{
    const p = order[(current+d+order.length)%order.length];
    const pre = new Image(); pre.src = PHOTOS[p].src;
  });
  // panel komentar/reaksi foto ini (kosongkan dulu, lalu muat live)
  if(typeof renderPanel === "function"){
    renderPanel({photoId:PHOTOS[photoIdx].id, reactions:{}, reactionTotal:0, commentCount:0, comments:null});
    cmsgEl.textContent = ""; cmsgEl.className = "cmsg";
    refreshPanel();
  }
}
function openLightbox(pos){
  current = pos;
  show();
  lb.classList.add("open");
  refreshPanel(); // muat komentar langsung, jangan tunggu polling
  document.body.style.overflow = "hidden";
  document.getElementById("lbClose").focus();
  clearInterval(pollTimer);
  pollTimer = setInterval(refreshPanel, 8000); // live polling saat lightbox terbuka
}
function closeLightbox(){
  clearInterval(pollTimer); pollTimer = null;
  lb.classList.remove("open");
  document.body.style.overflow = "";
  lbImg.removeAttribute("src");
}
function step(d){
  current = (current + d + order.length) % order.length;
  show();
}
document.getElementById("lbClose").addEventListener("click",closeLightbox);
document.getElementById("lbPrev").addEventListener("click",e=>{e.stopPropagation();step(-1);});
document.getElementById("lbNext").addEventListener("click",e=>{e.stopPropagation();step(1);});
lb.addEventListener("click",e=>{ if(e.target===lb) closeLightbox(); });
document.addEventListener("keydown",e=>{
  if(!lb.classList.contains("open")) return;
  if(e.key==="Escape") closeLightbox();
  else if(e.key==="ArrowRight") step(1);
  else if(e.key==="ArrowLeft") step(-1);
});
// Swipe
let touchX = null;
lb.addEventListener("touchstart",e=>{ touchX = e.changedTouches[0].clientX; },{passive:true});
lb.addEventListener("touchend",e=>{
  if(touchX===null) return;
  const dx = e.changedTouches[0].clientX - touchX;
  if(Math.abs(dx) > 45) step(dx < 0 ? 1 : -1);
  touchX = null;
},{passive:true});

// Render pertama menunggu status saklar website dari refreshSummary()
// di bawah (showOpen/showClosed), supaya foto tidak berkedip saat MATI.

// ---- Penghalang foto dicomot (bukan anti-screenshot total) ----
// Klik kanan & drag pada foto dimatikan; foto blur saat jendela tidak aktif.
document.addEventListener("contextmenu",e=>{
  if(e.target.closest(".card, .lb figure")) e.preventDefault();
});
document.addEventListener("dragstart",e=>{
  if(e.target.tagName==="IMG") e.preventDefault();
});
function setShield(on){ document.body.classList.toggle("shielded", !!on); }
window.addEventListener("blur",()=>setShield(true));
window.addEventListener("focus",()=>setShield(false));
document.addEventListener("visibilitychange",()=>setShield(document.hidden));

// ---- Komentar & reaksi emoji live (Netlify Functions + Blobs via /api) ----
// Deklarasi state-nya ada di atas, sebelum render() pertama (anti-TDZ).

try { cnameEl.value = localStorage.getItem("bawokekpres-name") || ""; } catch(e){}
ctextEl.addEventListener("input",()=>{
  document.getElementById("ccount").textContent = ctextEl.value.length + "/500";
});

function currentPhotoId(){ return PHOTOS[order[current]].id; }
function myReactions(id){
  try { return JSON.parse(localStorage.getItem("bawokekpres-react-"+id) || "[]"); }
  catch(e){ return []; }
}
function markMine(id, emoji){
  try {
    const arr = myReactions(id);
    if(!arr.includes(emoji)) arr.push(emoji);
    localStorage.setItem("bawokekpres-react-"+id, JSON.stringify(arr));
  } catch(e){}
}

function renderPanel(data){
  const id = data.photoId;
  const mine = myReactions(id);
  reactionsEl.replaceChildren();
  EMOJIS.forEach(emoji=>{
    const b = document.createElement("button");
    b.type = "button";
    b.className = "react" + (mine.includes(emoji) ? " mine" : "");
    b.setAttribute("aria-label","Beri reaksi "+emoji);
    const e = document.createElement("span"); e.textContent = emoji;
    const c = document.createElement("span"); c.className = "cnt";
    c.textContent = (data.reactions && data.reactions[emoji]) || 0;
    b.append(e,c);
    b.addEventListener("click",()=>sendReaction(id, emoji, b));
    reactionsEl.appendChild(b);
  });
  const ct = document.getElementById("ccountTitle");
  if(ct) ct.textContent = data.comments ? "("+(data.commentCount||data.comments.length)+")" : "";
  clistEl.replaceChildren();
  if(data.comments === null){
    const li = document.createElement("li");
    li.className = "cempty";
    li.textContent = "Memuat komentar…";
    clistEl.appendChild(li);
  } else if(!data.comments.length){
    const li = document.createElement("li");
    li.className = "cempty";
    li.textContent = "Belum ada komentar. Jadi yang pertama ★";
    clistEl.appendChild(li);
  } else {
    data.comments.forEach(cm=>{
      const name = (cm.name || "Anonim").trim() || "Anonim";
      const li = document.createElement("li");
      const ava = document.createElement("span"); ava.className = "ava";
      ava.textContent = name.charAt(0);
      let h = 0; for(const ch of name) h = (h*31 + ch.charCodeAt(0)) >>> 0;
      ava.classList.add("ava-"+(h % 8));
      const body = document.createElement("div"); body.className = "cbody";
      const who = document.createElement("div"); who.className = "who";
      const nm = document.createElement("b"); nm.textContent = name;
      const tm = document.createElement("time"); tm.className = "ctime";
      const at = cm.at ? new Date(cm.at) : null;
      if(at && !Number.isNaN(at.getTime())){
        const bulan = ["Jan","Feb","Mar","Apr","Mei","Jun","Jul","Agu","Sep","Okt","Nov","Des"];
        const jam = String(at.getHours()).padStart(2,"0");
        const menit = String(at.getMinutes()).padStart(2,"0");
        tm.textContent = at.getDate()+" "+bulan[at.getMonth()]+" "+at.getFullYear()+
          " • "+jam+"."+menit;
        tm.dateTime = at.toISOString();
        tm.title = "Komentar pada "+tm.textContent;
      }
      who.append(nm,tm);
      const p = document.createElement("p"); p.textContent = cm.text;
      body.append(who,p);
      li.append(ava,body);
      clistEl.appendChild(li);
    });
  }
  updateCardStats(id, data);
}
function updateCardStats(id, data){
  statsCache[id] = data;
  const el = document.getElementById("stats-"+id);
  if(!el) return;
  const parts = [];
  if(data.reactionTotal) parts.push("❤️ "+data.reactionTotal);
  if(data.commentCount) parts.push("💬 "+data.commentCount);
  el.textContent = parts.join("  ");
}
function panelError(msg){
  cmsgEl.textContent = msg;
  cmsgEl.className = "cmsg err";
}
async function fetchPhoto(id){
  const r = await fetch(API+"?photoId="+id+"&t="+Date.now(),
    {cache:"no-store", headers:{"accept":"application/json"}});
  const data = await r.json().catch(()=>({}));
  if(data && data.closed){ showClosed(); throw new Error("closed"); }
  if(!r.ok) throw new Error("api "+r.status);
  return data;
}
async function refreshPanel(){
  if(siteClosed || !lb.classList.contains("open") || document.hidden) return;
  const id = currentPhotoId();
  try {
    const data = await fetchPhoto(id);
    if(id === currentPhotoId() && lb.classList.contains("open")){
      apiOk = true;
      renderPanel(data);
    }
  } catch(e){
    if(!siteClosed && apiOk){ apiOk = false; panelError("Komentar lagi tidak bisa dimuat. Coba lagi sebentar."); }
  }
}
async function sendReaction(id, emoji, btn){
  btn.disabled = true;
  btn.classList.add("pop");
  try {
    const r = await fetch(API, {method:"POST",
      headers:{"content-type":"application/json"},
      body:JSON.stringify({photoId:id, emoji})});
    const data = await r.json().catch(()=>({}));
    if(data && data.closed){ showClosed(); return; }
    if(!r.ok) throw new Error(data.error || "Gagal mengirim reaksi");
    markMine(id, emoji);
    if(id === currentPhotoId()) renderPanel(data);
    cmsgEl.textContent = ""; cmsgEl.className = "cmsg";
  } catch(e){
    panelError(e.message || "Gagal mengirim reaksi");
    btn.disabled = false;
  }
}
document.getElementById("cform").addEventListener("submit", async ev=>{
  ev.preventDefault();
  const id = currentPhotoId();
  const text = ctextEl.value.trim();
  if(!text) return;
  csendEl.disabled = true;
  try {
    const r = await fetch(API, {method:"POST",
      headers:{"content-type":"application/json"},
      body:JSON.stringify({photoId:id, name:cnameEl.value.trim(), text,
        website:document.getElementById("cwebsite").value})});
    const data = await r.json().catch(()=>({}));
    if(data && data.closed){ showClosed(); return; }
    if(!r.ok) throw new Error(data.error || "Gagal mengirim komentar");
    try { localStorage.setItem("bawokekpres-name", cnameEl.value.trim()); } catch(e){}
    ctextEl.value = "";
    document.getElementById("ccount").textContent = "0/500";
    cmsgEl.textContent = "Komentar terkirim ★"; cmsgEl.className = "cmsg";
    if(id === currentPhotoId()) renderPanel(data);
  } catch(e){
    panelError(e.message || "Gagal mengirim komentar");
  } finally {
    csendEl.disabled = false;
  }
});
// Jangan geser foto saat mengetik / swipe di panel
document.querySelector(".panel").addEventListener("touchstart",e=>e.stopPropagation(),{passive:true});
document.querySelector(".panel").addEventListener("touchend",e=>e.stopPropagation(),{passive:true});
document.addEventListener("keydown",e=>{
  if(/INPUT|TEXTAREA/.test(document.activeElement?.tagName || "")) e.stopImmediatePropagation();
}, true);

// Ringkasan semua foto buat badge di kartu — refresh berkala biar HP lain ikut update
function refreshSummary(){
  if(document.hidden) return;
  const ctrl = ("AbortController" in window) ? new AbortController() : null;
  const timer = ctrl ? setTimeout(()=>ctrl.abort(), 6000) : null;
  fetch(API+"?t="+Date.now(), {cache:"no-store", headers:{"accept":"application/json"},
      signal: ctrl ? ctrl.signal : undefined})
    .then(async r=>{
      const data = await r.json().catch(()=>({}));
      if(data && data.closed){ if(!siteClosed) showClosed(); return null; }
      if(!r.ok) throw new Error("api");
      return data;
    })
    .then(data=>{
      if(!data) return; // website MATI, halaman tutup sudah tampil
      renderChallengeChip(data.challengeOn === true);
      const extra = Array.isArray(data.extraPhotos) ? data.extraPhotos : [];
      const known = new Set(PHOTOS.map(ph=>ph.id));
      const fresh = extra.filter(ph=>ph && Number.isInteger(ph.id) && !known.has(ph.id));
      if(fresh.length){
        const wasShuffled = order.some((v,i)=>v!==i);
        PHOTOS = PHOTOS.concat(fresh.map(ph=>({id:ph.id, src:(typeof ph.src==="string" && ph.src.startsWith("/")) ? "https://bawok87-api.karepkuloh00.workers.dev"+ph.src : ph.src, caption:ph.caption||""})));
        if(!wasShuffled) order = PHOTOS.map((_,i)=>i);
        else fresh.forEach((_,k)=>order.push(PHOTOS.length-fresh.length+k));
        updateCounts();
        render();
      } else if(extra.length){
        let changed=false;
        extra.forEach(ph=>{ const cur=PHOTOS.find(x=>x.id===ph.id);
          if(cur && cur.caption!==(ph.caption||"")){ cur.caption=ph.caption||""; changed=true; } });
        if(changed) render();
      }
      Object.values(data.photos || {}).forEach(d=>updateCardStats(d.photoId, d));
      // Pertama kali terbaca NYALA, atau baru dinyalakan lagi dari panel:
      // tampilkan galeri (polling 15 detik di bawah tetap jalan saat MATI,
      // jadi halaman tutup terbuka sendiri begitu website dinyalakan).
      if(!siteReady || siteClosed) showOpen();
    })
    .catch(()=>{
      // API gangguan bukan berarti website mati: muatan pertama tetap
      // tampilkan galeri statis; kalau sudah tertutup, tetap tertutup.
      if(!siteReady && !siteClosed) showOpen();
    })
    .finally(()=>{ if(timer) clearTimeout(timer); });
}
refreshSummary();
// Jaga-jaga fetch pertama menggantung: jangan tinggalkan halaman kosong.
setTimeout(()=>{ if(!siteReady && !siteClosed) showOpen(); }, 8000);
setInterval(refreshSummary, 15000);
document.addEventListener("visibilitychange", ()=>{
  if(!document.hidden){ refreshSummary(); refreshPanel(); }
});
window.addEventListener("focus", ()=>{ refreshSummary(); refreshPanel(); });
window.addEventListener("pageshow", ()=>{ refreshSummary(); refreshPanel(); });

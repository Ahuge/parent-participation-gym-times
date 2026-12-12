/* Weekly gym sessions. Optional per-date fields, verified in NVRC PerfectMind
   Dec 6, 2026 – Jan 10, 2027 (checked Dec 6, 2026):
   skip: dates the session does NOT run; only: the ONLY dates it runs;
   endOverrides: a different end time on a given date. */
const SESSIONS = /*__SESSIONS__*/[];
/* Dates the live source calendars do NOT list, even though a standing weekly
   rule below would show a session — written daily by scripts/scrape.mjs
   (data/rule-exceptions.json). Keyed by program: pancakes, learningTogether,
   babyBasics, babyStorytime. */
const RULE_EXCEPTIONS = /*__RULE_EXCEPTIONS__*/{};
/* Date the data was last checked, injected by the build (data/events.json). */
const DATA_UPDATED = "__UPDATED__";
/*__CALENDAR__*/
/* Source pages behind each day-view item's title link. Gym sessions link to
   NVRC's own program page for that exact session where NVRC publishes one;
   the rest link to the North Shore toddler listings page, which lists every
   one of these sessions by centre, day and time. */
const GYM_URLS = /*__GYM_URLS__*/{};
const GYM_FALLBACK_URL="https://momiga.com/toddler-activities-north-vancouver/";
const SWIM_URL="https://swimscout.ca/bc/north-vancouver/pools/karen-magnussen-community-recreation-centre/";
const DAY_NAMES = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const DAY_SHORT = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
// Event fields come from scraped data and from imported pick files, so
// nothing dynamic goes into innerHTML or an href unescaped. FILTER_HINTS /
// SOURCE_HINTS above are author-written static HTML and stay as they are.
function escapeHtml(s){ return String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;"); }
function safeUrl(u){
  if(!u || typeof u!=="string") return "";
  try{ const p=new URL(u); return (p.protocol==="http:"||p.protocol==="https:") ? u : ""; }
  catch{ return ""; }
}

let activeFilter = "both"; // "jasper" | "gemma" | "both" (both = show everything for either child)
function kidMatch(kids){
  if(!kids) return true;
  if(activeFilter==="both") return true;
  return kids.includes(activeFilter);
}
function kidTagHTML(kids){
  if(kids && kids.length===1 && kids[0]==="jasper") return '<span class="kid-tag kid-jasper">Jasper</span>';
  if(kids && kids.length===1 && kids[0]==="gemma") return '<span class="kid-tag kid-gemma">Gemma</span>';
  return '<span class="kid-tag kid-both">Jasper + Gemma</span>';
}
/* The kids, for age labels shown on the page. Gemma's age is computed
   from her birth date; Jasper's birth date is not on record, so his label
   stays a stored string until it is. */
const CHILDREN = {
  jasper: { name: 'Jasper', ageLabel: '2½' },
  gemma: { name: 'Gemma', born: '2026-11-25' },
};
function ageLabel(key){
  const c = CHILDREN[key];
  if (c.born) {
    const b = parseDateStr(c.born), now = new Date();
    const months = Math.max(1, (now.getFullYear() - b.getFullYear()) * 12 + (now.getMonth() - b.getMonth()));
    return months === 1 ? '1 month' : `${months} months`;
  }
  return c.ageLabel;
}
const FILTER_HINTS = {
  both: '<strong>Both kids</strong> — showing everything, for either child. Activities that work for taking both together are tagged <span class="kid-tag kid-both">Jasper + Gemma</span>',
  jasper: `<strong>Jasper · ${ageLabel('jasper')}</strong> — showing what fits a toddler, including both-kids activities. Gemma-only baby sessions are hidden.`,
  gemma: `<strong>Gemma · ${ageLabel('gemma')}</strong> — showing baby activities (mostly 0–18 months / pre-walkers), plus both-kids activities where she can come along. Jasper-only toddler sessions are hidden.`
};
let activeSource = "all"; // "all" | "nvrc" | "sd44" | "thrive" | "parkgate" | "libraries" | "nsnh" | "capilano"
const SOURCE_LABELS = {nvrc:"NVRC", sd44:"StrongStart · SD44", thrive:"Thrive", parkgate:"Parkgate", libraries:"Libraries", nsnh:"NS Neighbourhood House", capilano:"Capilano Community Services"};
function sourceMatch(source){
  if(!source) return true;
  if(activeSource==="all") return true;
  const list = Array.isArray(source) ? source : String(source).split(/\s+/);
  if(list.includes("always")) return true;
  return list.includes(activeSource);
}
const SOURCE_HINTS = {
  all: '<strong>All sources</strong> — showing the calendar, holiday list and sign-ups from every provider. Pick a source to narrow everything on the page to just that provider. See <a href="#sources">About the sources</a> at the bottom for what each one is.',
  nvrc: '<strong>NVRC only</strong> — gym playtime, Karen Magnussen and Harry Jerome pool swims, NVRC holiday events and camps. StrongStart, Thrive, Parkgate and library items are hidden.',
  sd44: '<strong>StrongStart · SD44 only</strong> — the free school-based drop-in (in the calendar on school days) and its one-time registration in Sign-ups. Everything else is hidden.',
  thrive: '<strong>Thrive only</strong> — Pancakes &amp; Play, Learning Together Through Play, Baby Basics and the other Family Services programs, plus Thrive-run Mother Goose sign-ups.',
  parkgate: '<strong>Parkgate only</strong> — Parkgate Society programs: Mother Goose and Baby &amp; Me in the calendar and Sign-ups.',
  libraries: '<strong>Libraries only</strong> — NVDPL, City Library and West Van library times: Babytime, Baby Social, Baby Storytime, storytimes and library Mother Goose sign-ups.',
  nsnh: '<strong>North Shore Neighbourhood House only</strong> — Family Playgroup Drop In at John Braithwaite (Dec 8 &amp; 10), the Easter Bunny Breakfast (Mar 13, 2027), and Sunshine Song &amp; Play Time as a watched item in Sign-ups (fall series ended Nov 16, January not posted).',
  capilano: '<strong>Capilano Community Services only</strong> — by-donation drop-ins at Lions Gate (Dec 7–31, including the holiday week): Family Playgroup and Play &amp; Ask, plus Mother Goose as a watched item in Sign-ups (fall series ended Nov 13).'
};
function applyKidFilterToPage(){
  const seen=new Set();
  document.querySelectorAll("[data-kids],[data-source]").forEach(el=>{
    if(seen.has(el)) return; seen.add(el);
    const kv = el.getAttribute("data-kids");
    const sv = el.getAttribute("data-source");
    const kidOk = (!kv || kv==="always") ? true : kidMatch(kv.split(/\s+/));
    const srcOk = (!sv || sv==="always") ? true : sourceMatch(sv);
    el.classList.toggle("hidden", !(kidOk && srcOk));
  });
  const hint=document.getElementById("filterHint");
  if(hint) hint.innerHTML = FILTER_HINTS[activeFilter] || FILTER_HINTS.both;
  document.querySelectorAll("[data-kid-filter]").forEach(b=>{
    b.classList.toggle("active", b.getAttribute("data-kid-filter")===activeFilter);
    b.setAttribute("aria-pressed", b.getAttribute("data-kid-filter")===activeFilter ? "true" : "false");
  });
  const shint=document.getElementById("sourceHint");
  if(shint) shint.innerHTML = SOURCE_HINTS[activeSource] || SOURCE_HINTS.all;
  document.querySelectorAll("[data-source-filter]").forEach(b=>{
    b.classList.toggle("active", b.getAttribute("data-source-filter")===activeSource);
    b.setAttribute("aria-pressed", b.getAttribute("data-source-filter")===activeSource ? "true" : "false");
  });
  // Up Next card is an NVRC gym session — hide it when the source filter excludes NVRC
  const nc=document.getElementById("nextCard");
  if(nc) nc.classList.toggle("hidden", !(activeSource==="all"||activeSource==="nvrc"));
}

function fmtTime(t){
  const [h,m]=t.split(":").map(Number);
  const ampm = h>=12 ? "PM" : "AM";
  const hh = h%12===0?12:h%12;
  return m===0 ? `${hh} ${ampm}` : `${hh}:${String(m).padStart(2,"0")} ${ampm}`;
}
function fmtRange(s){ return `${fmtTime(s.start)} – ${fmtTime(s.end)}`; }
function parseDateWithTime(base, timeStr){
  const d=new Date(base); const [h,m]=timeStr.split(":").map(Number); d.setHours(h,m,0,0); return d;
}
function getUpcoming(limitDays=7, useFilter=true){
  const now=new Date();
  const results=[];
  for(let offset=0; offset<=limitDays+7; offset++){
    const date=new Date(now); date.setDate(now.getDate()+offset); date.setHours(0,0,0,0);
    const dow=date.getDay();
    const ds=dateStrOf(date);
    const todays=SESSIONS.filter(s=>s.day===dow && (!useFilter || kidMatch(s.kids))).sort((a,b)=>a.start.localeCompare(b.start));
    for(const s of todays){
      const effEnd=sessionEndOn(s,ds);
      if(!effEnd) continue;
      const startDt=parseDateWithTime(date,s.start);
      const endDt=parseDateWithTime(date,effEnd);
      if(offset===0 && endDt<=now) continue;
      results.push({...s, end:effEnd, date:new Date(date), startDt, endDt, isToday: offset===0, isTomorrow: offset===1, offset});
      if(results.length>=20) break;
    }
    // For 7-day view, collect up to end of limit window, but ensure at least next sessions
    if(offset>=limitDays && results.length>=4) {
      // still allow finishing that day, then break after loop iteration if beyond window and we have enough in window
      // We break when offset == limitDays and we already processed that day
      if(offset===limitDays) break;
    }
    if(offset>limitDays) break;
  }
  // Filter to within 7 days from now (inclusive of day 7 start) for the Up Next card, but keep at least 8
  const inWeek = results.filter(r=>r.offset<=7);
  return inWeek.length ? inWeek : results.slice(0,8);
}
function relativeLabel(item, now){
  if(item.isToday){
    if(item.startDt<=now && item.endDt>now) return "Happening now";
    return "Today";
  }
  if(item.isTomorrow) return "Tomorrow";
  return DAY_NAMES[item.date.getDay()];
}

function renderUpNext(){
  const now=new Date();
  const upcomingAll=getUpcoming(7,false);
  const upcomingFiltered=getUpcoming(7,true);

  // Next card follows the active child filter
  const next = upcomingFiltered[0] || upcomingAll[0];
  if(next){
    document.getElementById("nextCentre").textContent = next.centre;
    document.getElementById("nextTime").textContent = `${relativeLabel(next, now)} • ${DAY_NAMES[next.date.getDay()]} ${MONTHS[next.date.getMonth()]} ${next.date.getDate()} • ${fmtRange(next)}`;
    document.getElementById("nextWhen").textContent = next.isToday ? (next.startDt<=now ? "● NOW" : "TODAY") : next.isTomorrow ? "TOMORROW" : DAY_SHORT[next.date.getDay()].toUpperCase();
    // widget
    document.getElementById("wCentre").textContent = next.centre;
    document.getElementById("wTime").textContent = `${DAY_SHORT[next.date.getDay()]} ${fmtRange(next)}`;
    document.getElementById("wWhen").textContent = `${relativeLabel(next, now)} • ${MONTHS[next.date.getMonth()]} ${next.date.getDate()}`;
  }
  // Widget list next 3
  const wList=document.getElementById("wList");
  wList.innerHTML = upcomingAll.slice(1,3).map(s=>`<div><span>${DAY_SHORT[s.date.getDay()]} • ${escapeHtml(s.centre)}</span><span>${fmtTime(s.start)}</span></div>`).join("");

  // Chips (static in HTML) — wire clicks once
  document.querySelectorAll("[data-kid-filter]").forEach(b=>{
    if(!b.dataset.wired){ b.dataset.wired="1"; b.onclick=()=>{activeFilter=b.getAttribute("data-kid-filter"); render();}; }
    b.classList.toggle("active", b.getAttribute("data-kid-filter")===activeFilter);
    b.setAttribute("aria-pressed", b.getAttribute("data-kid-filter")===activeFilter ? "true" : "false");
  });
  document.querySelectorAll("[data-source-filter]").forEach(b=>{
    if(!b.dataset.wired){ b.dataset.wired="1"; b.onclick=()=>{activeSource=b.getAttribute("data-source-filter"); render();}; }
    b.classList.toggle("active", b.getAttribute("data-source-filter")===activeSource);
    b.setAttribute("aria-pressed", b.getAttribute("data-source-filter")===activeSource ? "true" : "false");
  });

}
/* ===== CALENDAR + PICKS (browser-local) ===== */
const MONTHS_FULL=["January","February","March","April","May","June","July","August","September","October","November","December"];
function parseDateStr(s){ const p=s.split("-").map(Number); return new Date(p[0],p[1]-1,p[2]); }
function slugify(t){ return t.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,48); }

/* Swims are listed when they at least partially overlap 8:00 AM–5:00 PM
   (Alex's rule, Dec 8, 2026) — so sessions running past 5 PM are in when
   part of them falls inside the window. Sessions starting at or after
   5 PM stay out. Karen Magnussen has a weekly pattern plus dated holiday
   swims; Harry Jerome dated sessions are reconciled daily from the NVRC calendar. */
const SWIM_SESSIONS = /*__SWIM_SESSIONS__*/[];
const SPECIAL_EVENTS = /*__SPECIAL_EVENTS__*/[];
/* Source page for each one-off event, keyed by title (both camp dates and both
   extended-playtime dates share a title and a page). */
const SPECIAL_URLS = /*__SPECIAL_URLS__*/{};
const STANDING_RULES = /*__STANDING_RULES__*/[];
const HIGHLIGHTS = /*__HIGHLIGHTS__*/{ holidays: [], signups: [], notice: null };

const EVENT_REGISTRY={};
function registerEvent(ev){
  const id=ev.id || (`${slugify(ev.kind||"event")}-${ev.dateStr}-${slugify(ev.title)}-${ev.start||""}`);
  const full={...ev, id, timeLabel: ev.timeLabel || (ev.start? fmtRange(ev):"")};
  EVENT_REGISTRY[id]=full;
  return full;
}
/*__RULES_EVAL__*/
/* Picks — saved in this browser only (localStorage, this device) */
const PICKS_KEY="ppgt-picks-v1";
let picks=[];
let planStatusPending = null, planStatusTimer = null;
function showPlanStatus(msg){
  const el=document.getElementById("planStatus"); if(!el) return;
  el.textContent = msg; el.classList.remove("hidden");
  clearTimeout(planStatusTimer);
  planStatusTimer = setTimeout(()=>{ el.classList.add("hidden"); el.textContent=""; }, 6000);
}
try{ const raw=localStorage.getItem(PICKS_KEY); if(raw) picks=JSON.parse(raw)||[]; }catch(_e){ picks=[]; planStatusPending="Couldn't read saved picks — starting with an empty plan."; }
function savePicks(){ try{ localStorage.setItem(PICKS_KEY, JSON.stringify(picks)); }catch(_e){ showPlanStatus("Couldn't save your picks — this browser is blocking storage, so they won't survive a reload."); } }
function isPicked(id){ return picks.some(p=>p.id===id); }
function togglePick(id){
  if(isPicked(id)){ picks=picks.filter(p=>p.id!==id); }
  else { const ev=EVENT_REGISTRY[id]; if(!ev) return; picks.push({id:ev.id, dateStr:ev.dateStr, title:ev.title, venue:ev.venue, timeLabel:ev.timeLabel, kids:ev.kids, kind:ev.kind, source:ev.source||"", url:ev.url||""}); }
  picks.sort((a,b)=> a.dateStr.localeCompare(b.dateStr) || (a.timeLabel||"").localeCompare(b.timeLabel||""));
  savePicks(); render();
}

/* Calendar state */
const _now0=new Date();
let calCursor={y:_now0.getFullYear(), m:_now0.getMonth()};
let selectedDateStr=dateStrOf(_now0);
// ?day=20261211 deep-links a day: validate it is a real calendar date,
// then open the calendar on that month with that day selected.
function dayParamToDateStr(raw){
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(raw || '');
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null;
  return dateStrOf(d);
}
function dayUrl(dateStr){
  const compact = dateStr.replaceAll('-', '');
  return `${location.origin}${location.pathname}?day=${compact}`;
}
function syncDayInUrl(){
  try {
    const url = new URL(location.href);
    url.searchParams.set('day', selectedDateStr.replaceAll('-', ''));
    history.replaceState(null, '', url);
  } catch (_e) {}
}
const _dayParam = dayParamToDateStr(new URLSearchParams(location.search).get('day'));
if (_dayParam) {
  selectedDateStr = _dayParam;
  const _d = parseDateStr(_dayParam);
  calCursor = { y: _d.getFullYear(), m: _d.getMonth() };
}
// The visible timeline window, for the once-a-minute "Now" line nudge.
let tlWindow=null;

// The data the shared calendar logic reads, assembled once per render
// from the page's injected data. scripts/calendar.mjs is the same code the
// tests exercise; the build inlines it above.
const PAGE_EVENTS_CTX = {
  sessions: SESSIONS, swimSessions: SWIM_SESSIONS, specialEvents: SPECIAL_EVENTS,
  specialUrls: SPECIAL_URLS, standingRules: STANDING_RULES, ruleExceptions: RULE_EXCEPTIONS,
  gymUrls: GYM_URLS, gymFallbackUrl: GYM_FALLBACK_URL, swimUrl: SWIM_URL,
  register: registerEvent, ruleApplies,
};
function renderCalendar(){
  const title=document.getElementById("calTitle"); if(!title) return;
  title.textContent=`${MONTHS_FULL[calCursor.m]} ${calCursor.y}`;
  const grid=document.getElementById("calGrid");
  const first=new Date(calCursor.y, calCursor.m, 1);
  const startDate=new Date(first); startDate.setDate(1-first.getDay());
  const todayStr=dateStrOf(new Date());
  let html="";
  for(let i=0;i<42;i++){
    const d=new Date(startDate); d.setDate(startDate.getDate()+i);
    const ds=dateStrOf(d), outside=d.getMonth()!==calCursor.m;
    const evs=getEventsForDate(d, PAGE_EVENTS_CTX).filter(e=>kidMatch(e.kids) && sourceMatch(e.source));
    const pickedCount=evs.filter(e=>isPicked(e.id)).length;
    html+=`<button type="button" class="cal-cell ${outside?'outside':''} ${ds===todayStr?'today':''} ${ds===selectedDateStr?'selected':''}" data-cal-date="${ds}" aria-label="${DAY_NAMES[d.getDay()]} ${MONTHS_FULL[d.getMonth()]} ${d.getDate()} — ${evs.length} activities">
      <span class="cal-num">${d.getDate()}</span>${pickedCount?`<span class="cal-picked">${pickedCount} picked</span>`:""}
      ${evs.slice(0,2).map((e,idx)=>`<span class="cal-ev ${idx===0?'first':''}"><b>${e.start?fmtTime(e.start):''}</b> ${escapeHtml(e.title.split(" — ")[0])}</span>`).join("")}
      ${evs.length>2?`<span class="cal-more">+${evs.length-2} more</span>`:""}
      ${evs.length===0?`<span class="cal-ev first">Nothing on</span>`:""}
    </button>`;
  }
  grid.innerHTML=html;
}
function timeToMin(t){ if(!t) return null; const p=t.split(":").map(Number); return p[0]*60+(p[1]||0); }
function tlKindClass(kind){
  const k=(kind||"").toLowerCase();
  if(k.indexOf("gym")>-1) return "tl-gym";
  if(k.indexOf("pool")>-1) return "tl-pool";
  if(k.indexOf("baby")>-1) return "tl-baby";
  if(k.indexOf("thrive")>-1) return "tl-thrive";
  if(k.indexOf("strongstart")>-1) return "tl-strong";
  if(k.indexOf("library")>-1||k.indexOf("holiday")>-1) return "tl-lib";
  return "tl-misc";
}
function renderDayDetail(){
  const el=document.getElementById("dayDetail"); if(!el) return;
  const d=parseDateStr(selectedDateStr);
  const evs=getEventsForDate(d, PAGE_EVENTS_CTX).filter(e=>kidMatch(e.kids) && sourceMatch(e.source));
  const label=`${DAY_NAMES[d.getDay()]}, ${MONTHS_FULL[d.getMonth()]} ${d.getDate()}`;
  if(!evs.length){
    tlWindow=null;
    el.innerHTML=`<div class="day-detail-head"><div class="day-title"><h3>${label}</h3><button type="button" class="day-link-btn" id="copyDayLink" aria-label="Copy link to ${label}">🔗</button></div><span class="badge">Nothing scheduled</span></div><div class="up-item"><div class="up-info"><strong>Nothing on this day for these filters</strong><span>No gym playtime, StrongStart, Thrive, baby session or special event matches the current filters. Try the next day, switch to Both kids, or set the source filter to All sources.</span></div></div>`;
    return;
  }
  // Build timed items (every calendar event carries a start/end)
  const HOUR_PX = (typeof window!=="undefined" && window.innerWidth < 560) ? 60 : 68;
  const items=evs.map(e=>{
    const sMin=timeToMin(e.start), eRaw=timeToMin(e.end);
    const eMin=(eRaw!=null && eRaw>sMin) ? eRaw : sMin+60;
    return {...e, sMin, eMin};
  });
  const minStart=Math.min.apply(null, items.map(i=>i.sMin));
  const maxEnd=Math.max.apply(null, items.map(i=>i.eMin));
  const startHour=Math.max(0, Math.min(8, Math.floor(minStart/60)));
  const endHour=Math.min(24, Math.max(17, Math.ceil(maxEnd/60)));
  const startMin=startHour*60, totalMin=(endHour-startHour)*60;
  tlWindow={startMin, totalMin, hourPx:HOUR_PX};
  const laid=layoutTimeline(items);

  // Hour grid lines + labels (plus a closing label at the end hour)
  let grid="";
  for(let h=startHour; h<endHour; h++){
    const top=(h-startHour)*HOUR_PX;
    grid+=`<div class="tl-hour" style="top:${top}px"><span class="tl-hour-label">${fmtTime(`${String(h).padStart(2,"0")}:00`)}</span></div>`;
    grid+=`<div class="tl-hour-half" style="top:${top+HOUR_PX/2}px"></div>`;
  }
  grid+=`<div class="tl-hour" style="top:${totalMin/60*HOUR_PX}px"><span class="tl-hour-label">${fmtTime(`${String(endHour).padStart(2,"0")}:00`)}</span></div>`;

  // "Now" line when the selected day is today
  const now=new Date();
  let nowLine="";
  if(selectedDateStr===dateStrOf(now)){
    const nowMin=now.getHours()*60+now.getMinutes();
    if(nowMin>=startMin && nowMin<=startMin+totalMin){
      nowLine=`<div class="tl-now" style="top:${(nowMin-startMin)/60*HOUR_PX}px"></div>`;
    }
  }

  const blocks=laid.map(e=>{
    const top=(e.sMin-startMin)/60*HOUR_PX;
    const dur=e.eMin-e.sMin;
    const height=Math.max(42, dur/60*HOUR_PX-4);
    const widthPct=100/e.cols, leftPct=e.col*widthPct;
    const picked=isPicked(e.id);
    const showVenue = dur>=75 && e.cols<=2;
    const safe = safeUrl(e.url);
    return `<article class="tl-ev ${tlKindClass(e.kind)} ${picked?'picked':''} ${dur<45?'short':''}" style="top:${top+2}px;height:${height}px;left:calc(${leftPct}% + 3px);width:calc(${widthPct}% - 6px)">
      <div class="tl-ev-main">
        <span class="tl-ev-time">${escapeHtml(e.timeLabel || fmtRange(e))}</span>
        ${safe?`<a class="tl-ev-title" href="${escapeHtml(safe)}" target="_blank" rel="noopener" title="Open the page about this activity">${escapeHtml(e.title)} ↗</a>`:`<span class="tl-ev-title">${escapeHtml(e.title)}</span>`}
        ${showVenue?`<span class="tl-ev-venue">${escapeHtml(e.kind)} • ${escapeHtml(e.venue)}</span>`:`<span class="tl-ev-venue">${escapeHtml(e.kind)}</span>`}
      </div>
      <button type="button" class="pick-btn ${picked?'picked':''}" data-pick-id="${escapeHtml(e.id)}" aria-pressed="${picked}" aria-label="${picked?'Remove':'Pick'} ${escapeHtml(e.title)}">${picked?'✓':'+ Pick'}</button>
    </article>`;
  }).join("");

  // Same items again as a plain chronological list under the timeline
  const listRows=evs.map(e=>{
    const picked=isPicked(e.id);
    const safe = safeUrl(e.url);
    return `<div class="ev-item ${picked?'picked':''}"><div class="up-info"><strong>${safe?`<a href="${escapeHtml(safe)}" target="_blank" rel="noopener">${escapeHtml(e.title)}</a>`:escapeHtml(e.title)} ${kidTagHTML(e.kids)}</strong><span>${escapeHtml(e.kind)}${e.source&&SOURCE_LABELS[e.source]?` • ${SOURCE_LABELS[e.source]}`:""} • ${escapeHtml(e.timeLabel||fmtRange(e))} • ${escapeHtml(e.venue)}</span></div><button type="button" class="pick-btn ${picked?'picked':''}" data-pick-id="${escapeHtml(e.id)}" aria-pressed="${picked}" aria-label="${picked?'Remove':'Pick'} ${escapeHtml(e.title)}">${picked?'✓ Picked':'+ Pick'}</button></div>`;
  }).join("");

  el.innerHTML=`<div class="day-detail-head"><div class="day-title"><h3>${label}</h3><button type="button" class="day-link-btn" id="copyDayLink" aria-label="Copy link to ${label}">🔗</button></div><span class="badge">${evs.length} thing${evs.length>1?"s":""} on</span></div>
    <p class="day-detail-note">Hour by hour, like a day view in Google Calendar — each block's height is how long it runs, and things that overlap sit side by side instead of hiding each other. Tap a block's <strong>title</strong> to open the page about that activity, and tap <strong>+ Pick</strong> to add it to Your plan.</p>
    <div class="tl-scroll"><div class="tl-body" style="height:${totalMin/60*HOUR_PX}px">${grid}${nowLine}${blocks}</div></div>
    <h4 class="tl-section-title">Same day, as a list</h4>
    <div>${listRows}</div>`;
}
function renderPlan(){
  const list=document.getElementById("planList"), count=document.getElementById("planCount"); if(!list||!count) return;
  count.textContent=`${picks.length} picked`;
  if(!picks.length){
    list.innerHTML=`<p class="plan-empty">Nothing picked yet. Open a day in the calendar above and tap <strong>+ Pick</strong> on its timeline, and everything you choose will show up here as your menu — in date order, grouped by day.</p>`;
    return;
  }
  const groups={};
  for (const p of picks) {
    if (!groups[p.dateStr]) groups[p.dateStr] = [];
    groups[p.dateStr].push(p);
  }
  list.innerHTML=Object.keys(groups).sort().map(ds=>{
    const d=parseDateStr(ds);
    return `<div class="plan-group"><h4>${DAY_NAMES[d.getDay()]} · ${MONTHS_FULL[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}</h4>`+
      groups[ds].map(p=>{ const safe=safeUrl(p.url); return `<div class="plan-item"><div class="up-info"><strong>${safe?`<a href="${escapeHtml(safe)}" target="_blank" rel="noopener">${escapeHtml(p.title)}</a>`:escapeHtml(p.title)} ${kidTagHTML(p.kids)}</strong><span>${p.kind?`${escapeHtml(p.kind)} • `:""}${escapeHtml(p.timeLabel||"")} • ${escapeHtml(p.venue)}</span></div><button type="button" class="remove-btn" data-remove-id="${escapeHtml(p.id)}" aria-label="Remove ${escapeHtml(p.title)}">✕</button></div>`; }).join("")+`</div>`;
  }).join("");
}
/* Calendar nav + plan actions + delegated pick/remove clicks (wired once) */
(function wireCalendarOnce(){
  const prev=document.getElementById("calPrev"), next=document.getElementById("calNext"), today=document.getElementById("calToday");
  if(prev) prev.onclick=()=>{ calCursor.m--; if(calCursor.m<0){calCursor.m=11;calCursor.y--;} renderCalendar(); };
  if(next) next.onclick=()=>{ calCursor.m++; if(calCursor.m>11){calCursor.m=0;calCursor.y++;} renderCalendar(); };
  if(today) today.onclick=()=>{ const n=new Date(); calCursor={y:n.getFullYear(),m:n.getMonth()}; selectedDateStr=dateStrOf(n); syncDayInUrl(); renderCalendar(); renderDayDetail(); };
  const clear=document.getElementById("planClear");
  if(clear) clear.onclick=()=>{ picks=[]; savePicks(); render(); };
  const dl=document.getElementById("planDownload");
  if(dl) dl.onclick=()=>{
    if(!picks.length) return;
    const lines=["Our plan — Parent Participation & family activities",""];
    let last="";
    picks.forEach(p=>{ const d=parseDateStr(p.dateStr); const h=`${DAY_NAMES[d.getDay()]}, ${MONTHS_FULL[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`; if(h!==last){ lines.push(h); last=h; } lines.push(`  • ${p.timeLabel||""} — ${p.title}`); lines.push(`    ${p.venue}`); if(p.url) lines.push(`    ${p.url}`); });
    const blob=new Blob([lines.join("\n")],{type:"text/plain"});
    const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download="our-plan.txt"; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  };
  const ex=document.getElementById("planExport");
  if(ex) ex.onclick=()=>{
    if(!picks.length) return;
    const blob=new Blob([JSON.stringify(picks,null,2)],{type:"application/json"});
    const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download="gym-times-picks.json"; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  };
  const im=document.getElementById("planImport"), imFile=document.getElementById("planImportFile");
  if(im && imFile){
    im.onclick=()=>imFile.click();
    imFile.onchange=()=>{
      const f=imFile.files?.[0]; if(!f) return;
      const r=new FileReader();
      r.onload=()=>{
        try{
          const data=JSON.parse(r.result);
          if(!Array.isArray(data)) throw new Error("not a list");
          let added=0;
          data.forEach(p=>{
            // Validate shape before trusting anything from the file: ids and
            // titles must be strings, dates must be real YYYY-MM-DD dates,
            // and urls must be http(s) — anything else is dropped.
            const okDate = typeof p.dateStr==="string" && /^\d{4}-\d{2}-\d{2}$/.test(p.dateStr) && !Number.isNaN(parseDateStr(p.dateStr));
            const url = safeUrl(p.url);
            if(p && typeof p.id==="string" && okDate && typeof p.title==="string" && !isPicked(p.id)){
              picks.push({id:p.id, dateStr:p.dateStr, title:p.title, venue:typeof p.venue==="string"?p.venue:"", timeLabel:typeof p.timeLabel==="string"?p.timeLabel:"", kids:Array.isArray(p.kids)?p.kids.filter(k=>k==="jasper"||k==="gemma"):[], kind:typeof p.kind==="string"?p.kind:"", source:typeof p.source==="string"?p.source:"", url});
              added++;
            }
          });
          picks.sort((a,b)=> a.dateStr.localeCompare(b.dateStr) || (a.timeLabel||"").localeCompare(b.timeLabel||""));
          savePicks(); render();
          if(added===0) showPlanStatus("No new picks in that file — they are already in your plan.");
          else showPlanStatus(`Imported ${added} pick${added===1?"":"s"}.`);
        }catch(_e){ showPlanStatus("Could not read that picks file. Export picks from the other page and try the .json it downloads."); }
        imFile.value="";
      };
      r.readAsText(f);
    };
  }
  // "Schedules last checked …" line under the calendar, from the build date.
  (function fillLastChecked(){
    const el=document.getElementById("lastChecked");
    if(!el || typeof DATA_UPDATED!=="string") return;
    const parts=DATA_UPDATED.split("-");
    if(parts.length!==3) return;
    el.textContent=`Schedules last checked ${MONTHS[Number(parts[1])-1]} ${Number(parts[2])}, ${parts[0]}.`;
  })();
  document.addEventListener("click",async e=>{
    const copyBtn=e.target.closest("#copyDayLink");
    if(copyBtn){
      const url=dayUrl(selectedDateStr);
      let ok=false;
      try { await navigator.clipboard.writeText(url); ok=true; }
      catch (_e) {
        try { const ta=document.createElement("textarea"); ta.value=url; document.body.appendChild(ta); ta.select(); ok=document.execCommand("copy"); ta.remove(); } catch (_e2) {}
      }
      copyBtn.textContent=ok?"✓ Copied":"🔗";
      copyBtn.setAttribute("aria-label", ok?`Copied link to ${selectedDateStr}`:"Copy failed — long-press the address bar to copy it");
      setTimeout(()=>{ copyBtn.textContent="🔗"; }, 2000);
      return;
    }
    const cell=e.target.closest("[data-cal-date]");
    if(cell){ selectedDateStr=cell.getAttribute("data-cal-date"); const d=parseDateStr(selectedDateStr); calCursor={y:d.getFullYear(),m:d.getMonth()}; syncDayInUrl(); renderCalendar(); renderDayDetail(); return; }
    const pick=e.target.closest("[data-pick-id]");
    if(pick){ togglePick(pick.getAttribute("data-pick-id")); return; }
    const rem=e.target.closest("[data-remove-id]");
    if(rem){ picks=picks.filter(p=>p.id!==rem.getAttribute("data-remove-id")); savePicks(); render(); }
  });
})();
/* Sources tabs (bottom section) */
(function wireSourceTabs(){
  const tabs=[...document.querySelectorAll("[data-src-tab]")];
  if(!tabs.length) return;
  const activate=(tab)=>{
    const key=tab.getAttribute("data-src-tab");
    tabs.forEach(x=>{ const on=x===tab; x.classList.toggle("active",on); x.setAttribute("aria-selected", on?"true":"false"); });
    document.querySelectorAll("[data-src-panel]").forEach(panel=>{
      panel.classList.toggle("hidden", panel.getAttribute("data-src-panel")!==key);
    });
  };
  tabs.forEach((tab, i)=>{
    tab.onclick=()=>activate(tab);
    // Arrow keys move between tabs and activate the new one.
    tab.onkeydown=(e)=>{
      if(e.key!=="ArrowRight" && e.key!=="ArrowLeft") return;
      e.preventDefault();
      const next = tabs[(i + (e.key==="ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
      next.focus();
      activate(next);
    };
  });
})();
/* One render path: filters, Up Next, calendar, day detail, plan. The
   event registry is rebuilt on every render, so it stays bounded to the
   events on screen instead of growing forever. */
function render(){
  for (const k of Object.keys(EVENT_REGISTRY)) delete EVENT_REGISTRY[k];
  applyKidFilterToPage();
  renderUpNext();
  renderCalendar();
  renderDayDetail();
  renderPlan();
  renderHolidays();
  renderSignups();
  document.querySelectorAll('[data-age]').forEach((el) => { el.textContent = ageLabel(el.getAttribute('data-age')); });
  if (planStatusPending) { showPlanStatus(planStatusPending); planStatusPending = null; }
}

/* Seasonal highlights and sign-up cards, from data/highlights.json.
   Blurbs are author-written HTML (bold, links) — that file is repo content,
   not user input, so it renders as-is. An item hides once today passes its
   expiresAfter date; the holidays section hides entirely when empty. */
function renderHolidays(){
  const section = document.getElementById('holidays');
  const list = document.getElementById('holidayList');
  if (!section || !list) return;
  const today = dateStrOf(new Date());
  const items = (HIGHLIGHTS.holidays || []).filter((h) =>
    (!h.expiresAfter || today <= h.expiresAfter) &&
    (h.always || (kidMatch(h.kids) && sourceMatch(h.source))));
  if (!items.length) { section.classList.add('hidden'); list.innerHTML = ''; return; }
  section.classList.remove('hidden');
  list.innerHTML = items.map((h) => {
    const d = parseDateStr(h.date);
    const box = h.dateBox || `<span>${DAY_NAMES[d.getDay()].slice(0, 3)}</span><b>${d.getDate()}</b><span>${MONTHS[d.getMonth()]}</span>`;
    const tag = h.tag ? `<span class="tag ${escapeHtml(h.tagClass || 'tag-free')}">${escapeHtml(h.tag)}</span>` : '';
    const kids = h.always ? '' : (h.kidLabel
      ? `<span class="kid-tag kid-${h.kids.length > 1 ? 'both' : (h.kids[0] || 'both')}">${escapeHtml(h.kidLabel)}</span>`
      : kidTagHTML(h.kids));
    return `<article class="hol-item ${h.always ? 'closed' : ''}"><div class="date-box">${box}</div><div class="up-info"><strong>${escapeHtml(h.title)} ${tag}${kids}</strong><span>${h.blurb}</span></div></article>`;
  }).join('');
}

function renderSignups(){
  const section = document.getElementById('signups');
  const grid = document.getElementById('signupGrid');
  const noticeEl = document.getElementById('signupNotice');
  if (!section || !grid) return;
  const today = dateStrOf(new Date());
  const notice = HIGHLIGHTS.notice;
  const noticeLive = notice && (!notice.expiresAfter || today <= notice.expiresAfter);
  if (noticeEl) {
    noticeEl.classList.toggle('hidden', !noticeLive);
    if (noticeLive) noticeEl.innerHTML = `<strong>⏰ ${escapeHtml(notice.title)}</strong><p>${notice.body}</p>`;
  }
  const items = (HIGHLIGHTS.signups || []).filter((s) =>
    (!s.expiresAfter || today <= s.expiresAfter) &&
    kidMatch(s.kids) && sourceMatch(s.source));
  grid.innerHTML = items.map((s) => {
    const label = s.sourceLabel || s.source.map((x) => SOURCE_LABELS[x]).filter(Boolean).join(' · ');
    return `<div class="prog"><h3>${escapeHtml(s.title)} ${kidTagHTML(s.kids)}${label ? `<span class="source-tag">${escapeHtml(label)}</span>` : ''}</h3><div class="when">${escapeHtml(s.when)}</div><p>${s.body}</p></div>`;
  }).join('');
  section.classList.toggle('hidden', !items.length && !noticeLive);
}

render();

// A ?day= deep link opens on that day's calendar and day detail, so jump
// straight to it instead of landing at the top of the page.
if (_dayParam) {
  const dayEl = document.getElementById('dayDetail');
  if (dayEl) dayEl.scrollIntoView({ block: 'start' });
}

// PWA: register the service worker so the page installs and works offline.
// Registration is relative, so it works under the GitHub Pages sub-path.
// It is skipped in widget mode and on non-HTTP origins (file:// previews).
if (!document.documentElement.hasAttribute('data-hatch-view') && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}

// Install prompt: browsers do not let a URL force the install dialog, so
// this captures Chrome's beforeinstallprompt and shows our own Install
// button instead. ?install=1 shows the banner with install instructions
// (iOS Safari has no install prompt, so it gets the Share steps). The
// banner stays hidden when already installed as a standalone app.
(function setupInstall() {
  const banner = document.getElementById('installBanner');
  const backdrop = document.getElementById('installBackdrop');
  const hint = document.getElementById('installHint');
  const installBtn = document.getElementById('installBtn');
  const dismissBtn = document.getElementById('installDismiss');
  if (!banner || !hint || !installBtn || !dismissBtn) return;
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (isStandalone) return;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const params = new URLSearchParams(location.search);
  const showBanner = () => banner.classList.remove('hidden');
  const hideBanner = () => {
    banner.classList.add('hidden');
    banner.classList.remove('install-popup');
    if (backdrop) backdrop.classList.add('hidden');
  };
  let deferredPrompt = null;
  if (isIOS) {
    hint.textContent = 'In Safari, tap Share, then “Add to Home Screen”.';
    installBtn.textContent = 'How to install';
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    if (!localStorage.getItem('ppgt-install-dismissed')) showBanner();
  });
  window.addEventListener('appinstalled', () => { deferredPrompt = null; hideBanner(); });
  installBtn.addEventListener('click', async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      deferredPrompt = null;
      if (outcome === 'accepted') hideBanner();
      return;
    }
    showBanner();
  });
  dismissBtn.addEventListener('click', () => {
    localStorage.setItem('ppgt-install-dismissed', '1');
    hideBanner();
  });
  if (backdrop) backdrop.addEventListener('click', hideBanner);
  if (params.get('install') === '1') {
    if (!isIOS) hint.textContent = 'Tap Install below, or use your browser menu: “Install app” / “Add to Home screen”.';
    banner.classList.add('install-popup');
    if (backdrop) backdrop.classList.remove('hidden');
    showBanner();
  }
})();

// Once a minute, only refresh what actually moves: the Up Next card and
// the timeline "Now" line. A full re-render would destroy the DOM the user
// is interacting with, so it happens only when the day or hour changes.
// Nothing runs while the tab is hidden.
let lastTickDay = dateStrOf(new Date()), lastTickHour = new Date().getHours();
setInterval(() => {
  if (document.hidden) return;
  const now = new Date();
  if (dateStrOf(now) !== lastTickDay || now.getHours() !== lastTickHour) {
    lastTickDay = dateStrOf(now); lastTickHour = now.getHours();
    render();
    return;
  }
  renderUpNext();
  moveNowLine(now);
}, 60000);

// Reposition the timeline "Now" line for the current time without
// rebuilding the day view. Falls back to a day re-render when the line
// needs to appear or disappear.
function moveNowLine(now){
  if (!tlWindow || selectedDateStr !== dateStrOf(now)) return;
  const nowMin = now.getHours()*60 + now.getMinutes();
  const line = document.querySelector('.tl-now');
  if (nowMin < tlWindow.startMin || nowMin > tlWindow.startMin + tlWindow.totalMin) {
    if (line) renderDayDetail();
    return;
  }
  if (!line) { renderDayDetail(); return; }
  line.style.top = `${(nowMin - tlWindow.startMin)/60*tlWindow.hourPx}px`;
}

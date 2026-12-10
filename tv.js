"use strict";
const SUPABASE_URL="https://gmkynbhxmeqsqjunhesl.supabase.co";
const SUPABASE_KEY="sb_publishable_b6n9mTCokg0hRA6ni54oGQ_D9PkHATz";
function headers(){const h={apikey:SUPABASE_KEY,Accept:"application/json"};if(!SUPABASE_KEY.startsWith("sb_"))h.Authorization=`Bearer ${SUPABASE_KEY}`;return h;}
function raceCategory(r){const status=String(r.status||"").toLowerCase(),pub=String(r.publication_status||"").toLowerCase();if(["completed","finished","official"].includes(status)||["completed","official"].includes(pub))return "completed";if(["live","running","paused"].includes(status)||pub==="live"||(r.untimed_finish&&Date.parse(r.scheduled_start)<=Date.now()))return "live";return "upcoming";}
function timerState(r){const s=String(r.timer_state||"").toLowerCase();if(s==="pause")return "paused";if(s==="resume"||s==="started")return "running";if(s==="ended")return "finished";return s||"not_running";}
function raceStatusText(r){const cat=raceCategory(r),s=timerState(r);if(cat==="live"&&s==="paused")return "Paused";if(cat==="live")return "In Progress";if(cat==="completed")return "Completed";return "Upcoming";}
const $=id=>document.getElementById(id);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const perTeamPage=3;
let eventId=new URLSearchParams(location.search).get("event")||"", races=[], records=new Map();
let raceId="",page=0,paused=false,nextTurn=0,revision=0,busy=false;
async function get(path){
  const response=await fetch(SUPABASE_URL+"/rest/v1/"+path,{headers:headers(),cache:"no-store",signal:AbortSignal.timeout(18000)});
  if(!response.ok)throw Error("Results feed "+response.status);
  return response.json();
}
function badge(r){
  const status=raceStatusText(r);
  return '<span class="status '+(status==="Paused"?"paused":raceCategory(r))+'">'+status+'</span>';
}
const bibOrder=new Intl.Collator("en",{numeric:true,sensitivity:"base"});
function comparePreviewBibs(a,b){
  const left=String(a.bib??"").trim(),right=String(b.bib??"").trim();
  if(!left || !right)return Number(!left)-Number(!right);
  return bibOrder.compare(left,right);
}
function placeRows(r,entries,results,provider){
  const upcoming=raceCategory(r)==="upcoming";
  const dns=results.filter(x=>x.result_state==="dns");
  if(upcoming){
    const dnsIds=new Set(dns.map(x=>-Number(x.match_id)-2000000));
    // Bridge also publishes checked-in, unfinished Manual/RunSignup entrants in its live non-finisher feed.
    const legacyChecked=new Set(provider==="milesplit"?[]:results.filter(x=>x.result_state==="dnf").map(x=>-Number(x.match_id)-1000000));
    return entries.filter(x=>!dnsIds.has(Number(x.registration_id))).map(x=>({...x,displayPlace:"—",value:x.checked_in||legacyChecked.has(Number(x.registration_id))?"Checked In":"Registered"}))
      .concat(dns.map(x=>({...x,displayPlace:"DNS",value:"DNS"}))).sort(comparePreviewBibs);
  }
  const finish=results.filter(x=>["matched","finished","live","official"].includes(x.result_state||"matched") && Number(x.place)>0)
    .sort((a,b)=>Number(a.place)-Number(b.place)).map(x=>({...x,displayPlace:x.place,value:x.finish_time||"—"}));
  for(const state of ["dnf","dns"]){
    for(const x of results.filter(x=>x.result_state===state)){
      const provisional=state==="dnf"&&raceCategory(r)==="live"&&provider!=="milesplit";
      finish.push({...x,displayPlace:provisional?"—":state.toUpperCase(),value:provisional?"Still running":state.toUpperCase(),provisional});
    }
  }
  return finish;
}
function showMeetLogo(value){
  const logo=$("meetLogo");
  if(!value){logo.hidden=true;logo.removeAttribute("src");return;}
  if(logo.getAttribute("src")===value)return;
  logo.hidden=true;
  logo.onload=()=>{logo.hidden=false;draw();};
  logo.onerror=()=>{logo.hidden=true;draw();};
  logo.src=value;
}
function changeEvent(id){
  showMeetLogo("");
  revision++;eventId=id;raceId="";page=0;races=[];records=new Map();busy=false;
  const url=new URL(location.href);if(id)url.searchParams.set("event",id);else url.searchParams.delete("event");history.replaceState(null,"",url);
  $("sync").textContent="Loading…";draw();refresh();
}
async function refresh(){
  if(busy)return;
  busy=true;const rev=revision;
  try{
    const events=await TeamScoring.allRows(get,"otd_public_events?is_public=eq.true&select=event_id,event_name,integration_provider,logo_url&order=updated_at.desc,event_id");
    if(rev!==revision)return;
    $("event").innerHTML='<option value="">Choose an event</option>'+events.map(e=>'<option value="'+esc(e.event_id)+'">'+esc(e.event_name)+'</option>').join("");
    $("event").value=eventId;
    const event=events.find(e=>e.event_id===eventId);
    showMeetLogo(event?.logo_url||"");
    if(!event){
      races=[];records.clear();draw();$("sync").textContent=eventId?"Event unavailable":"Select an event";return;
    }
    const filter="is_public=eq.true&event_id=eq."+encodeURIComponent(eventId);
    const [directory,results,entries]=await Promise.all([
      TeamScoring.allRows(get,"otd_public_races?"+filter+"&select=race_id,race_name,status,publication_status,timer_state,untimed_finish,scheduled_start,team_scoring_mode&order=display_order.asc,created_at.asc,race_id"),
      TeamScoring.allRows(get,"otd_public_results?"+filter+"&select=race_id,match_id,place,bib,first_name,last_name,gender,team_name,result_state,finish_time,elapsed_ms,open_team_eligible&order=race_id,match_id"),
      TeamScoring.allRows(get,"otd_public_entries?"+filter+"&select=race_id,registration_id,bib,first_name,last_name,team_name,checked_in&order=last_name,first_name,registration_id,race_id")
    ]);
    if(rev!==revision)return;
    function byRace(rows){
      const map=new Map();
      for(const row of rows){if(!map.has(row.race_id))map.set(row.race_id,[]);map.get(row.race_id).push(row);}
      return map;
    }
    const resultGroups=byRace(results),entryGroups=byRace(entries),next=new Map();
    for(const r of directory){
      const rr=resultGroups.get(r.race_id)||[];
      next.set(r.race_id,{rows:placeRows(r,entryGroups.get(r.race_id)||[],rr,event.integration_provider),teams:r.team_scoring_mode==="none"?[]:TeamScoring.standings(r,rr).teams,category:raceCategory(r)});
    }
    if(!next.has(raceId)||records.get(raceId)?.category!==next.get(raceId)?.category){page=0;nextTurn=0;}
    races=directory;records=next;
    if(!records.has(raceId))raceId=races[0]?.race_id||"";
    $("sync").textContent="Updated "+new Date().toLocaleTimeString([],{hour:"numeric",minute:"2-digit"});
    draw();
  }catch(error){if(rev===revision)$("sync").textContent="Connection interrupted · retrying";}
  finally{if(rev===revision)busy=false;}
}
function draw(animate=false){
  const r=races.find(x=>x.race_id===raceId);
  $("rail").innerHTML=races.map(x=>'<button class="race '+(x===r?"current":"")+'" data-race="'+esc(x.race_id)+'"><strong>'+esc(x.race_name)+'</strong>'+badge(x)+'</button>').join("");
  $("rail").querySelector(".current")?.scrollIntoView({block:"nearest"});
  const footer=document.querySelector("footer");
  if(!r){
    footer.hidden=true;$("title").textContent="Live results";$("sub").textContent=eventId?"Waiting for public races.":"Choose an event to start the display.";
    for(const id of ["columns","rows","page"])$(id).textContent="";return;
  }
  const data=records.get(raceId),up=data.category==="upcoming",compact=r.untimed_finish&&!up;
  $("title").textContent=r.race_name;
  $("sub").textContent=compact?r.race_name+" only recorded participant placement!":up?"Entries"+(r.scheduled_start?" · Scheduled "+new Date(r.scheduled_start).toLocaleString([], {month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}):""):"Individual results";
  const showTeams=!up && r.team_scoring_mode!=="none";
  footer.hidden=!showTeams;
  const labels=["Place","Bib","Athlete","Team",...(compact?[]:[up||data.rows.some(x=>["dnf","dns"].includes(x.result_state))?"Status"+(up?"":" / Time"):"Time"])];
  $("columns").className="columns"+(compact?" compact":"");
  $("columns").innerHTML=labels.map((x,i)=>'<span class="'+(i===3?"team":i===4?"last":"")+'">'+x+'</span>').join("");
  const rowHeight=Math.min(74,Math.max(36,window.innerHeight*.06));
  const capacity=Math.max(1,Math.floor($("viewport").clientHeight/rowHeight));
  const rowPages=Math.max(1,Math.ceil(data.rows.length/capacity));
  const teamPages=showTeams?Math.max(1,Math.ceil(data.teams.length/perTeamPage)):1;
  const pages=Math.max(rowPages,teamPages);
  page=Math.min(page,pages-1);
  $("page").textContent=pages>1?(page+1)+" / "+pages:"";
  const start=page%rowPages*capacity;
  const shown=data.rows.slice(start,start+capacity);
  const previousMarkup=$("rows").innerHTML;
  $("rows").innerHTML=shown.map(x=>{
    const name=[x.first_name,x.last_name].filter(Boolean).join(" ")||"—";
    const status=compact&&x.provisional?" · Still running":"";
    return '<div class="runner'+(compact?" compact":"")+'"><span>'+esc(x.displayPlace)+'</span><span>'+esc(x.bib||"—")+'</span><span class="athlete">'+esc(name+status)+'</span><span class="team">'+esc(x.team_name||"—")+'</span>'+(compact?"":'<span class="last">'+esc(x.value)+'</span>')+'</div>';
  }).join("")||'<p class="empty">'+(up?"No entries published yet.":"Waiting for finishers.")+'</p>';
  if(showTeams){
    $("teamTitle").textContent="Team scores · "+r.race_name;
    const offset=page%teamPages*perTeamPage;
    $("teams").innerHTML=data.teams.slice(offset,offset+perTeamPage).map(g=>'<div class="teamcell"><b>'+esc(g.rank??"—")+'</b> '+esc(g.team)+(g.gender?" ("+esc(g.gender)+")":"")+' · '+esc(g.score??"NES")+'</div>').join("")||"No team scores yet.";
  }
  if(animate && previousMarkup && !matchMedia("(prefers-reduced-motion: reduce)").matches){
    const viewport=$("viewport"), current=$("rows");
    viewport.querySelector(".departing")?.remove();
    const old=document.createElement("div");
    old.className="departing";old.setAttribute("aria-hidden","true");old.innerHTML=previousMarkup;
    viewport.appendChild(old);
    const height=viewport.clientHeight, options={duration:1100,easing:"ease-in-out"};
    current.animate([{transform:"translateY("+height+"px)"},{transform:"translateY(0)"}],options);
    old.animate([{transform:"translateY(0)"},{transform:"translateY(-"+height+"px)"}],options).onfinish=()=>old.remove();
  }
  if(!nextTurn)nextTurn=Date.now()+8000;
  $("page").dataset.count=String(pages);
}
$("rail").onclick=e=>{const b=e.target.closest("[data-race]");if(b){raceId=b.dataset.race;page=0;nextTurn=0;draw(true);}};
$("event").onchange=e=>changeEvent(e.target.value);
$("pause").onclick=()=>{paused=!paused;$("pause").textContent=paused?"Resume scroll":"Pause scroll";nextTurn=Date.now()+8000;};
$("full").onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch{$("sync").textContent="Use your browser’s fullscreen control";}};
document.addEventListener("fullscreenchange",()=>{$("full").textContent=document.fullscreenElement?"Exit full screen":"Full screen";draw();});
window.addEventListener("resize",()=>draw());
setInterval(()=>{if(!races.length||paused||Date.now()<nextTurn)return;
  if(++page>=Number($("page").dataset.count)){page=0;raceId=races[(races.findIndex(r=>r.race_id===raceId)+1)%races.length].race_id;}
  nextTurn=0;draw(true);
},400);
setInterval(refresh,30000);window.addEventListener("online",refresh);refresh();
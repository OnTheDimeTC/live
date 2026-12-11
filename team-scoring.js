/* Shared by OTD Live and Official Results. Publish identical copies to both sites. */
const TeamScoring = (() => {
  const methods = {
    standard: ["Standard Team Scoring — Five Finishers", "Teams need five eligible finishers in the same gender division. The first five finishers score. The lowest sum of places wins. Ties go to the better sixth finisher, then the seventh. An available finisher beats a missing one. Otherwise the teams share the place."],
    short: ["Short Team Scoring — Three Finishers", "Teams need three eligible finishers in the same gender division. The first three finishers score. Ties are decided by the fourth finisher, then the fifth. At either step, a team with a finisher at that position wins the tie over a team without one. If neither comparison breaks the tie, the teams share the place."],
    open: ["Open Team Scoring — Average Time vs. Division Median", "Teams need at least three eligible timed finishers, and any gender mix qualifies. Subtract each runner’s division median from their finish time, then average the differences for all eligible team finishers. The lowest average wins. Teams with equal displayed differences share a place."]
  };
  const nonTeams = new Set(["", "unattached", "unattached athlete", "no team", "none", "n/a", "na", "independent", "individual", "unaffiliated", "no affiliation", "-", "—"]);
  function division(value) {
    const v = String(value || "").trim().toLowerCase();
    if (["f","female","women","woman","girls","girl"].includes(v)) return "F";
    if (["m","male","men","man","boys","boy"].includes(v)) return "M";
    return v.toUpperCase();
  }
  function compare(a,b) { return a < b ? -1 : a > b ? 1 : 0; }
  function standings(race, rows) {
    if (race?.team_scoring_mode === "none") return {mode:"none",teams:[],excluded:{}};
    const mode = Object.hasOwn(methods, race?.team_scoring_mode) ? race.team_scoring_mode : "standard";
    const open = mode === "open", n = mode === "short" ? 3 : 5;
    const groups = new Map(), divisions = new Map(), seen = new Set(), excluded = {};
    function skip(reason) { excluded[reason] = (excluded[reason] || 0) + 1; }
    for (const r of rows) {
      const state = String(r.result_state || "matched").trim().toLowerCase();
      if (!["matched", "finished", "official", "live"].includes(state)) continue;
      if (mode !== "standard" && r.open_team_eligible === false) continue;
      const gender = division(r.gender), place = Number(r.place);
      if (open) {
        if (race.untimed_finish || r.untimed_finish) { skip("untimed"); continue; }
        if (["","-","—","UNKNOWN","N/A","UNSPECIFIED"].includes(gender)) { skip("missing division"); continue; }
        if (!Number.isSafeInteger(r.elapsed_ms) || r.elapsed_ms <= 0) { skip("invalid elapsed time"); continue; }
      } else if (!Number.isSafeInteger(place) || place <= 0) continue;
      const id = r.registration_id || r.bib || [r.first_name,r.last_name,place].join("|");
      const key = JSON.stringify([gender,String(id)]);
      if (seen.has(key)) continue;
      seen.add(key);
      const team = String(r.team_name || "").trim().replace(/\s+/g, " ");
      const runner = {r,gender,team,place};
      if (!divisions.has(gender)) divisions.set(gender, []);
      divisions.get(gender).push(runner);
      if (nonTeams.has(team.toLowerCase())) continue;
      const groupKey = JSON.stringify([open ? "" : gender, team.toLowerCase()]);
      if (!groups.has(groupKey)) groups.set(groupKey, {team,gender:open ? "" : gender,logo:r.team_logo_url,runners:[],rank:null,score:null});
      groups.get(groupKey).runners.push(runner);
    }
    const median2 = new Map();
    const mixed = [...divisions.keys()].filter(Boolean).length > 1;
    for (const [gender, runners] of divisions) {
      if (open) {
        runners.sort((a,b)=>a.r.elapsed_ms-b.r.elapsed_ms);
        const middle = BigInt(runners[Math.floor(runners.length/2)].r.elapsed_ms) +
                       BigInt(runners[Math.floor((runners.length-1)/2)].r.elapsed_ms);
        median2.set(gender,middle);
      } else if (mixed) {
        runners.sort((a,b)=>a.place-b.place);
        runners.forEach((runner,i)=>{runner.place=i+1;});
      }
    }
    const teams = [...groups.values()];
    for (const g of teams) {
      if (open) {
        let totalDifference2 = 0n;
        g.calculation = g.runners.map(({r,gender})=>{
          const name = [r.first_name,r.last_name,r.bib ? "#"+r.bib : ""].filter(Boolean).join(" ") || String(r.registration_id || "Runner");
          const delta2 = 2n*BigInt(r.elapsed_ms)-median2.get(gender);
          totalDifference2 += delta2;
          return name+" ("+gender+", "+difference(delta2,2n)+")";
        }).join(", ");
        if (g.runners.length >= 3) {
          g.displayDifferenceMs = displayDifferenceMs(totalDifference2,2n*BigInt(g.runners.length));
          g.score = difference(g.displayDifferenceMs,1n);
        }
      } else {
        const places = g.runners.map(x=>x.place).sort((a,b)=>a-b);
        const top = places.slice(0,n);
        g.ties = places.slice(n,n+2);
        if (top.length === n) g.score = top.reduce((a,b)=>a+b,0);
        g.calculation = top.join(" + ") + (g.ties.length ? " ("+g.ties.join(", ")+")" : "");
      }
    }
    function order(a,b) {
      if (a.score === null || b.score === null) return compare(a.score===null,b.score===null);
      if (open) return compare(a.displayDifferenceMs,b.displayDifferenceMs);
      return compare(a.score,b.score) || compare(a.ties[0]??Infinity,b.ties[0]??Infinity) || compare(a.ties[1]??Infinity,b.ties[1]??Infinity);
    }
    teams.sort((a,b)=>compare(a.gender,b.gender)||order(a,b)||a.team.localeCompare(b.team));
    let prev, position=0;
    for (const g of teams) {
      if (!prev || prev.gender!==g.gender) position=0;
      position++;
      if (g.score!==null) g.rank=prev && prev.gender===g.gender && order(prev,g)===0 ? prev.rank : position;
      prev=g;
    }
    const medians=Object.fromEntries([...median2.keys()].sort().map(g=>[g,duration(median2.get(g),2n)]));
    return {mode,teams,excluded,medians};
  }
  function displayDifferenceMs(num,den) {
    if(num===0n)return 0n;
    const magnitude=roundedCentis(num,den)*10n || 1n;
    return num<0n?-magnitude:magnitude;
  }
  function roundedCentis(num,den) {
    return ((num<0n?-num:num)+5n*den)/(10n*den);
  }
  function duration(num,den) {
    const centis=roundedCentis(num,den);
    return String(centis/6000n)+":"+String(centis/100n%60n).padStart(2,"0")+"."+String(centis%100n).padStart(2,"0");
  }
  function difference(num,den) {
    if(num===0n)return "At median";
    const time=duration(num,den);
    return (time==="0:00.00"?"<0:00.01":time)+(num<0n?" faster":" slower");
  }
  function medianLabel(medians) {
    const values=Object.entries(medians).map(([g,t])=>g+" "+t);
    return "Division medians: "+(values.join(" · ")||"No eligible times");
  }
  function html(race,rows,esc,filter="") {
    if (race?.team_scoring_mode === "none") return "";
    const {mode,teams,excluded,medians}=standings(race,rows);
    const [title,description]=methods[mode];
    const shown=teams.filter(g=>mode==="open" || !filter || division(filter)===g.gender);
    const body=shown.map(g=>{
      const logo=/^https:\/\//i.test(g.logo||"") ? '<img class="team-logo" width="24" alt="" src="'+esc(g.logo)+'"> ' : "";
      return '<tr><td>'+ (g.rank??"—")+'</td><td>'+logo+esc(g.team)+'</td><td>'+esc(g.gender||"—")+'</td><td>'+esc(g.calculation)+'</td><td>'+esc(String(g.score??"NES"))+'</td></tr>';
    }).join("");
    const empty=shown.some(g=>g.rank!==null)?"":"<p>No teams qualify.</p>";
    const notes=Object.entries(excluded).map(([why,n])=>n+" excluded ("+why+")").join(", ");
    return '<strong>'+title+'</strong><p>'+description+'</p>'+(mode==="open"?"<p><strong>"+esc(medianLabel(medians))+"</strong></p>":"")+empty+
      (body?'<div class="team-score-scroll table-wrap"><table class="team-score-table"><thead><tr><th>Rank</th><th>Team</th><th>Division</th><th>Scoring calculation</th><th>'+(mode==="open"?"Average vs. median":"Score")+'</th></tr></thead><tbody>'+body+'</tbody></table></div>':"")+
      (notes?"<p>"+notes+"</p>":"")+(shown.some(g=>g.rank===null)?"<p>NES = Not Enough Scorers.</p>":"");
  }
  async function allRows(get,url) {
    const rows=[];
    for (;;) {
      const page=await get(url+"&limit=500&offset="+rows.length);
      rows.push(...page);
      if (page.length<500) return rows;
    }
  }
  return {standings,html,allRows,medianLabel,methodTitle:mode=>(methods[mode]||methods.standard)[0],validTeam:value=>!nonTeams.has(String(value||"").trim().toLowerCase())};
})();

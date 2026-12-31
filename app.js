(() => {
  const cfg = window.SCA_CONFIG || {};
  const ready = cfg.SUPABASE_URL?.startsWith("https://") &&
    !cfg.SUPABASE_URL.includes("YOUR-PROJECT") &&
    cfg.SUPABASE_ANON_KEY && !cfg.SUPABASE_ANON_KEY.includes("YOUR_SUPABASE");
  const $ = id => document.getElementById(id);
  let sb = null, selectedRound = 1, currentUser = null;
  if (ready && window.supabase) sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

  $("menuBtn").addEventListener("click", () => $("nav").classList.toggle("open"));
  document.querySelectorAll("#nav a").forEach(a => a.addEventListener("click", ()=>$("nav").classList.remove("open")));

  function msg(id, text, error=false){ const el=$(id); if(el){el.textContent=text;el.style.color=error?"#a12828":"#17633d";} }
  function setSetupMessage(){
    if(!sb) msg("formMessage","Website setup is not complete yet. Please contact the organiser.",true);
  }
  function surnameKey(name){ const p=(name||"").trim().split(/\s+/); return (p[p.length-1]||"").toLocaleLowerCase()+" "+(p[0]||"").toLocaleLowerCase(); }
  function seedSort(a,b){
    const ar=Number(a.fide_rating)||0, br=Number(b.fide_rating)||0;
    if(ar && br) return br-ar || surnameKey(a.full_name).localeCompare(surnameKey(b.full_name));
    if(ar) return -1; if(br) return 1;
    const af=!!a.fide_id, bf=!!b.fide_id;
    if(af!==bf) return af?-1:1;
    return surnameKey(a.full_name).localeCompare(surnameKey(b.full_name));
  }
  async function refreshSeats(){
    if(!sb){$("seatCount").textContent="50 seats maximum";return;}
    const {count,error}=await sb.from("registrations").select("*",{count:"exact",head:true}).eq("payment_status","paid");
    if(error){$("seatCount").textContent="Maximum 50 players";return;}
    $("seatCount").textContent=`${Math.max(0,50-(count||0))} seats remaining · ${count||0}/50 confirmed`;
  }
  async function loadPlayers(){
    if(!sb){$("playersBody").innerHTML='<tr><td colspan="5">Player list will appear after the website is configured.</td></tr>';return;}
    const {data,error}=await sb.from("public_players").select("id,full_name,place,fide_id,fide_rating").order("created_at",{ascending:true});
    if(error){$("playersBody").innerHTML='<tr><td colspan="5">Could not load players.</td></tr>';return;}
    const rows=(data||[]).sort(seedSort), q=$("playerSearch").value.trim().toLowerCase();
    const filtered=rows.filter(p=>p.full_name.toLowerCase().includes(q));
    $("playerTotal").textContent=`${rows.length} / 50 confirmed`;
    $("playersBody").innerHTML=filtered.length?filtered.map((p,i)=>`<tr><td>${i+1}</td><td><b>${escapeHtml(p.full_name)}</b></td><td>${escapeHtml(p.fide_id||"—")}</td><td>${p.fide_rating||"Unrated"}</td><td>${escapeHtml(p.place)}</td></tr>`).join(""):'<tr><td colspan="5">No matching players.</td></tr>';
  }
  function escapeHtml(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
  async function loadRound(round){
    selectedRound=Number(round);
    document.querySelectorAll(".round-tab").forEach(b=>b.classList.toggle("active",Number(b.dataset.round)===selectedRound));
    if(!sb){$("pairingsBody").innerHTML='<tr><td colspan="6">Pairings will appear after publication.</td></tr>';return;}
    const {data,error}=await sb.from("pairings").select("*").eq("round_no",selectedRound).order("board_no");
    $("pairingsBody").innerHTML=error?'<tr><td colspan="6">Unable to load pairings.</td></tr>':(data||[]).length?(data||[]).map(p=>`<tr><td>${p.board_no}</td><td>${escapeHtml(p.white_name)}</td><td>${p.white_rating??"—"}</td><td>${escapeHtml(p.black_name)}</td><td>${p.black_rating??"—"}</td><td><b>${escapeHtml(p.result)}</b></td></tr>`).join(""):'<tr><td colspan="6">Pairings have not been published yet.</td></tr>';
    const {data:s}=await sb.from("standings").select("*").eq("round_no",selectedRound).order("rank_no");
    $("roundStandingsBody").innerHTML=(s||[]).length?s.map(x=>`<tr><td>${x.rank_no}</td><td>${escapeHtml(x.player_name)}</td><td>${x.points}</td><td>${escapeHtml(x.tiebreak||"—")}</td></tr>`).join(""):'<tr><td colspan="4">Standings have not been published yet.</td></tr>';
  }
  async function loadStandings(){
    if(!sb)return;
    const {data}=await sb.from("standings").select("*").eq("round_no",5).order("rank_no");
    $("standingsBody").innerHTML=(data||[]).length?data.map(x=>`<tr><td>${x.rank_no}</td><td>${escapeHtml(x.player_name)}</td><td>${x.points}</td><td>${escapeHtml(x.tiebreak||"—")}</td></tr>`).join(""):'<tr><td colspan="4">Standings have not been published yet.</td></tr>';
    if((data||[]).length)$("finalResults").textContent="Final standings are published. Please see the standings table above.";
  }
  document.querySelectorAll(".round-tab").forEach(b=>b.addEventListener("click",()=>loadRound(b.dataset.round)));
  $("playerSearch").addEventListener("input",loadPlayers);

  $("registrationForm").addEventListener("submit",async e=>{
    e.preventDefault(); if(!sb){setSetupMessage();return;}
    if(!cfg.RAZORPAY_KEY_ID||cfg.RAZORPAY_KEY_ID.includes("REPLACE")){msg("formMessage","Razorpay Key ID has not been configured.",true);return;}
    const f=new FormData(e.currentTarget), payload=Object.fromEntries(f.entries());
    payload.fide_rating=payload.fide_rating?Number(payload.fide_rating):null;
    $("payBtn").disabled=true; msg("formMessage","Creating secure payment order…");
    try{
      const {data:orderData,error}=await sb.functions.invoke("create-order",{body:payload});
      if(error||!orderData?.order_id)throw new Error(orderData?.error||error?.message||"Could not create payment order.");
      const options={key:cfg.RAZORPAY_KEY_ID,amount:orderData.amount,currency:"INR",name:"Sasaram Chess Academy",description:"1st SCA Open Chess Tournament 2027",order_id:orderData.order_id,
        prefill:{name:payload.full_name,email:payload.email,contact:payload.mobile},
        handler:async response=>{
          msg("formMessage","Payment received. Verifying securely…");
          const {data,error}=await sb.functions.invoke("verify-payment",{body:{registration_id:orderData.registration_id,...response}});
          if(error||!data?.verified)throw new Error(data?.error||error?.message||"Payment verification pending. Contact organiser with payment ID.");
          msg("formMessage","Registration confirmed! Your name will appear in the confirmed player list.");
          e.currentTarget.reset();await refreshSeats();await loadPlayers();
        },
        modal:{ondismiss:()=>msg("formMessage","Payment window closed. Your seat is not confirmed until payment is completed.",true)}
      };
      new Razorpay(options).open();
    }catch(err){msg("formMessage",err.message,true);}
    finally{$("payBtn").disabled=false;}
  });

  async function adminSession(){
    if(!sb)return;
    const {data}=await sb.auth.getSession();currentUser=data.session?.user||null;
    $("adminLogin").hidden=!!currentUser;$("adminPanel").hidden=!currentUser;
    if(currentUser){$("adminIdentity").textContent=currentUser.email;await loadPairingFiles();}
  }
  $("loginBtn").addEventListener("click",async()=>{
    if(!sb){msg("adminMessage","Supabase configuration is incomplete.",true);return;}
    const {data,error}=await sb.auth.signInWithPassword({email:$("adminEmail").value,password:$("adminPassword").value});
    if(error){msg("adminMessage",error.message,true);return;}
    currentUser=data.user;await adminSession();
  });
  $("logoutBtn").addEventListener("click",async()=>{await sb.auth.signOut();await adminSession();});
  async function adminAction(fn){if(!currentUser)throw new Error("Please log in as admin.");return fn();}
  $("savePairing").addEventListener("click",async()=>{
    try{await adminAction(async()=>{
      const row={round_no:Number($("adminRound").value),board_no:Number($("boardNo").value),white_name:$("whiteName").value.trim(),white_rating:Number($("whiteRating").value)||null,black_name:$("blackName").value.trim(),black_rating:Number($("blackRating").value)||null,result:$("boardResult").value};
      if(!row.white_name||!row.black_name||!row.board_no)throw new Error("Enter board number and both player names.");
      const {error}=await sb.from("pairings").upsert(row,{onConflict:"round_no,board_no"});if(error)throw error;
      msg("adminActionMessage","Board pairing saved.");await loadRound(row.round_no);
    });}catch(e){msg("adminActionMessage",e.message,true);}
  });
  async function uploadStorage(file,path){
    const {data,error}=await sb.storage.from("tournament-admin").upload(path,file,{upsert:true,contentType:file.type});
    if(error)throw error;return data.path;
  }
  $("uploadPairing").addEventListener("click",async()=>{
    try{await adminAction(async()=>{
      const file=$("pairingFile").files[0];if(!file)throw new Error("Choose a PDF or image first.");
      if(file.size>15*1024*1024)throw new Error("File must be 15 MB or smaller.");
      const path=await uploadStorage(file,`pairings/round-${$("adminRound").value}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g,"_")}`);
      const {error}=await sb.from("admin_uploads").insert({kind:"pairing",round_no:Number($("adminRound").value),file_path:path,file_name:file.name});
      if(error)throw error;msg("adminActionMessage","Pairing sheet uploaded. Enter/verify board data before publishing.");await loadPairingFiles();
    });}catch(e){msg("adminActionMessage",e.message,true);}
  });
  async function loadPairingFiles(){
    const {data}=await sb.from("admin_uploads").select("*").eq("kind","pairing").order("created_at",{ascending:false});
    $("pairingFiles").innerHTML=(data||[]).map(x=>`<div class="small">${escapeHtml(x.file_name)} · Round ${x.round_no}</div>`).join("");
  }
  $("uploadStandings").addEventListener("click",async()=>{
    try{await adminAction(async()=>{
      const file=$("standingsFile").files[0];if(!file)throw new Error("Choose a CSV file.");
      const text=await file.text(), lines=text.trim().split(/\r?\n/);if(lines.length<2)throw new Error("CSV has no data rows.");
      const headers=lines.shift().split(",").map(x=>x.trim().toLowerCase());
      const idx=k=>headers.indexOf(k);for(const k of ["rank","player_name","points"])if(idx(k)<0)throw new Error(`Missing CSV column: ${k}`);
      const rows=lines.map(line=>{const c=line.split(",");return{round_no:Number($("standingRound").value),rank_no:Number(c[idx("rank")]),player_name:c[idx("player_name")]?.trim(),points:Number(c[idx("points")]),tiebreak:idx("tiebreak")>=0?c[idx("tiebreak")]?.trim():""};}).filter(x=>x.player_name&&Number.isFinite(x.points)&&x.rank_no>0);
      if(!rows.length)throw new Error("No valid standings rows found.");
      const {error:delError}=await sb.from("standings").delete().eq("round_no",Number($("standingRound").value));if(delError)throw delError;
      const {error}=await sb.from("standings").insert(rows);if(error)throw error;
      msg("adminActionMessage",`Published ${rows.length} standings rows.`);await loadRound(selectedRound);await loadStandings();
    });}catch(e){msg("adminActionMessage",e.message,true);}
  });
  $("uploadCert").addEventListener("click",async()=>{
    try{await adminAction(async()=>{
      const file=$("certFile").files[0],name=$("certPlayer").value.trim();if(!file||!name)throw new Error("Enter player name and choose certificate PDF.");
      if(file.type!=="application/pdf")throw new Error("Certificate must be a PDF.");
      const path=await uploadStorage(file,`certificates/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g,"_")}`);
      const {error}=await sb.from("certificates").insert({player_name:name,file_path:path});
      if(error)throw error;msg("adminActionMessage","Certificate uploaded. Configure public certificate listing before sharing.");
    });}catch(e){msg("adminActionMessage",e.message,true);}
  });

  async function init(){
    if(!sb){$("seatCount").textContent="50 seats maximum";await loadPlayers();return;}
    await refreshSeats();await loadPlayers();await loadRound(1);await loadStandings();await adminSession();
    sb.channel("sca-public-updates").on("postgres_changes",{event:"*",schema:"public",table:"registrations"},refreshSeats).on("postgres_changes",{event:"*",schema:"public",table:"pairings"},()=>loadRound(selectedRound)).on("postgres_changes",{event:"*",schema:"public",table:"standings"},()=>{loadRound(selectedRound);loadStandings();}).subscribe();
  }
  init();
})();
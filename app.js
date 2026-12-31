(() => {
  "use strict";

  const cfg = window.SCA_CONFIG || {};
  const $ = id => document.getElementById(id);

  const ready =
    cfg.SUPABASE_URL?.startsWith("https://") &&
    cfg.SUPABASE_ANON_KEY &&
    !cfg.SUPABASE_URL.includes("YOUR-PROJECT") &&
    !cfg.SUPABASE_ANON_KEY.includes("YOUR_SUPABASE");

  const sb = ready && window.supabase
    ? window.supabase.createClient(
        cfg.SUPABASE_URL,
        cfg.SUPABASE_ANON_KEY
      )
    : null;

  let adminOK = false;
  let selectedRound = 1;
  let directory = {};
  let state = {
    players: {},
    rounds: {},
    standings: {},
    final: false,
    certificate: null
  };

  const esc = s => String(s ?? "").replace(
    /[&<>"']/g,
    c => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[c]
  );

  function msg(id, text, error = false) {
    const el = $(id);
    if (!el) return;
    el.textContent = text;
    el.style.color = error ? "#b91c1c" : "#15803d";
  }

  function status(text, error = false) {
    msg("adminActionMessage", text, error);
  }

  function fail(error) {
    status(error.message || String(error), true);
  }

  $("menuBtn").onclick = () => {
    $("nav").classList.toggle("open");
  };

  document.querySelectorAll("#nav a").forEach(a => {
    a.onclick = () => $("nav").classList.remove("open");
  });

  // DATABASE

  async function readState() {
    const { data, error } = await sb
      .from("sca_public_state")
      .select("data")
      .eq("id", 1)
      .single();

    if (error) throw error;

    state = {
      players: {},
      rounds: {},
      standings: {},
      final: false,
      certificate: null,
      ...data.data
    };
  }

  async function saveState(next) {
    if (!adminOK) {
      throw Error("Admin login required.");
    }

    const { error } = await sb
      .from("sca_public_state")
      .update({ data: next })
      .eq("id", 1);

    if (error) throw error;
    state = next;
    renderPublic();
  }

  function allPlayers() {
    const merged = { ...directory };

    Object.entries(state.players).forEach(([id, p]) => {
      merged[id] = { ...merged[id], ...p, id };
    });

    return Object.values(merged);
  }

  function players() {
    return allPlayers().filter(p => !p.hidden);
  }

  function getPlayer(id) {
    return allPlayers().find(p => p.id === id);
  }

  function playerLink(id) {
    const p = getPlayer(id);
    if (!p) return "BYE";

    return `<button type="button"
      class="player-link"
      data-profile="${esc(id)}">
      ${esc(p.full_name)}
    </button>`;
  }

  function resolveName(name) {
    const q = String(name).trim().toLowerCase();

    const matches = players().filter(p =>
      p.full_name.toLowerCase() === q ||
      p.id.toLowerCase() === q
    );

    if (matches.length !== 1) {
      throw Error("Player not found or duplicate: " + name);
    }

    return matches[0].id;
  }

  function seedSort(a, b) {
    const ar = Number(a.fide_rating) || 0;
    const br = Number(b.fide_rating) || 0;

    if (ar !== br) return br - ar;

    if (!!a.fide_id !== !!b.fide_id) {
      return a.fide_id ? -1 : 1;
    }

    const surname = s =>
      s.trim().split(/\s+/).pop().toLowerCase();

    return surname(a.full_name)
      .localeCompare(surname(b.full_name));
  }

  async function loadPlayers() {
    const { data, error } = await sb
      .from("public_players")
      .select("id,full_name,place,fide_id,fide_rating");

    if (error) throw error;

    directory = {};

    (data || []).forEach(p => {
      const id = String(p.id);
      directory[id] = { ...p, id };
    });

    renderPlayers();
  }

  function renderPlayers() {
    const list = players().sort(seedSort);
    const q = $("playerSearch").value.trim().toLowerCase();

    $("playerTotal").textContent =
      `${list.length} / 50 confirmed`;

    $("playersBody").innerHTML = list
      .map((p, i) => {
        if (!p.full_name.toLowerCase().includes(q)) {
          return "";
        }

        return `<tr>
          <td>${i + 1}</td>
          <td>${playerLink(p.id)}</td>
          <td>${esc(p.fide_id || "—")}</td>
          <td>${esc(p.fide_rating || "Unrated")}</td>
          <td>${esc(p.place)}</td>
        </tr>`;
      }).join("") ||
      '<tr><td colspan="5">No matching players.</td></tr>';
  }

  // PUBLIC PAIRINGS

  function renderRound(n) {
    selectedRound = Number(n);

    document.querySelectorAll(".round-tab")
      .forEach(b => {
        b.classList.toggle(
          "active",
          Number(b.dataset.round) === selectedRound
        );
      });

    const rows = state.rounds[selectedRound] || [];

    $("pairingsBody").innerHTML = rows.map(r => `
      <tr>
        <td>${r.board}</td>
        <td>${playerLink(r.white)}</td>
        <td>${esc(getPlayer(r.white)?.fide_rating || "—")}</td>
        <td>${r.black ? playerLink(r.black) : "BYE"}</td>
        <td>${esc(getPlayer(r.black)?.fide_rating || "—")}</td>
        <td>${esc(r.result || "Pending")}</td>
      </tr>
    `).join("") ||
    '<tr><td colspan="6">Pairings not published.</td></tr>';

    $("roundStandingsBody").innerHTML =
      standingRows(state.standings[selectedRound] || []);
  }

  function standingRows(rows) {
    return rows.map(r => `
      <tr>
        <td>${r.rank}</td>
        <td>${playerLink(r.id)}</td>
        <td>${esc(r.points)}</td>
        <td>${esc(r.tiebreak || "—")}</td>
      </tr>
    `).join("") ||
    '<tr><td colspan="4">Standings not published.</td></tr>';
  }

  function award(rank) {
    if (rank <= 5) return "Trophy";
    if (rank <= 15) return "Medal";
    return "Participation Medal";
  }

  function renderStandings() {
    const latest = Math.max(
      0,
      ...Object.keys(state.standings).map(Number)
    );

    $("standingsBody").innerHTML =
      standingRows(state.standings[latest] || []);

    if (!state.final) {
      $("finalResults").textContent =
        "Final results have not been published yet.";
      $("certificates").innerHTML = "";
      return;
    }

    const rows = state.standings[5] || [];

    $("finalResults").innerHTML = `
      <h3>Final Results</h3>
      <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Rank</th>
            <th>Player</th>
            <th>Points</th>
            <th>Award</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(r => `
            <tr>
              <td>${r.rank}</td>
              <td>${playerLink(r.id)}</td>
              <td>${esc(r.points)}</td>
              <td>${esc(r.award || award(r.rank))}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
      </div>`;

    $("certificates").innerHTML = state.certificate
      ? `<h3>Download E-Certificate</h3>
        ${rows.map(r => `
          <p>
            ${playerLink(r.id)}
            <button class="btn light"
              data-cert="${esc(r.id)}">
              Download
            </button>
          </p>
        `).join("")}`
      : "Certificates not published yet.";
  }

  function renderPublic() {
    renderPlayers();
    renderRound(selectedRound);
    renderStandings();
  }

  // PUBLIC PLAYER PROFILE

  function showProfile(id) {
    const p = getPlayer(id);
    if (!p) return;

    const latest = Math.max(
      0,
      ...Object.keys(state.standings).map(Number)
    );

    const standing = (state.standings[latest] || [])
      .find(r => r.id === id);

    const final = (state.standings[5] || [])
      .find(r => r.id === id);

    const rows = [1, 2, 3, 4, 5].map(n => {
      const r = (state.rounds[n] || [])
        .find(x => x.white === id || x.black === id);

      let opponent = "—";
      let colour = "—";

      if (r) {
        colour = r.white === id ? "White" : "Black";
        const other = r.white === id ? r.black : r.white;
        opponent = other ? playerLink(other) : "BYE";
      }

      return `<tr>
        <td>${n}</td>
        <td>${r?.board || "—"}</td>
        <td>${colour}</td>
        <td>${opponent}</td>
        <td>${esc(r?.result || "—")}</td>
      </tr>`;
    }).join("");

    $("playerProfileContent").innerHTML = `
      <h2>${esc(p.full_name)}</h2>
      <p>School / City: ${esc(p.place || "—")}</p>
      <p>FIDE ID: ${esc(p.fide_id || "—")}</p>
      <p>Rating: ${esc(p.fide_rating || "Unrated")}</p>
      <p>Birth year: ${esc(p.birth_year || "—")}</p>
      <p>Current rank: ${standing?.rank || "—"}</p>
      <p>Total points: ${standing?.points ?? "—"}</p>
      ${final ? `
        <p>Final rank: ${final.rank}</p>
        <p>Award: ${esc(final.award || award(final.rank))}</p>
      ` : ""}
      <h3>Round-wise performance</h3>
      <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Round</th>
            <th>Board</th>
            <th>Colour</th>
            <th>Opponent</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      </div>
      ${final && state.certificate ? `
        <button data-cert="${esc(id)}">
          Download Certificate
        </button>
      ` : ""}`;

    if (!$("playerProfile").open) {
      $("playerProfile").showModal();
    }
  }

  $("closePlayerProfile").onclick = () => {
    $("playerProfile").close();
  };

  document.addEventListener("click", e => {
    const b = e.target.closest("[data-profile],[data-cert]");
    if (!b) return;

    if (b.dataset.profile) {
      showProfile(b.dataset.profile);
    } else {
      downloadCertificate(b.dataset.cert);
    }
  });

  const style = document.createElement("style");
  style.textContent = `
    .player-link {
      background:none;
      border:0;
      color:#174c91;
      text-decoration:underline;
      cursor:pointer;
      font:inherit;
      padding:2px;
    }
    #playerProfile {
      width:min(92vw,850px);
      max-height:85vh;
      overflow:auto;
      border:1px solid #888;
      border-radius:12px;
      padding:20px;
    }
    #playerProfile::backdrop {
      background:#0008;
    }
    .control-row {
      padding:10px;
      border-bottom:1px solid #aaa;
    }
    .control-row button {
      margin:4px;
    }
  `;
  document.head.appendChild(style);

  // ADMIN AUTHENTICATION

  async function adminSession() {
    if (!sb) return;

    const { data } = await sb.auth.getSession();
    const user = data.session?.user;

    adminOK = false;

    if (user) {
      const result = await sb.rpc("sca_is_admin");
      adminOK = !result.error && result.data === true;
    }

    $("adminLogin").hidden = adminOK;
    $("adminPanel").hidden = !adminOK;

    if (adminOK) {
      $("adminIdentity").textContent = user.email;
      renderControl();
    } else if (user) {
      msg("adminMessage", "Account not authorised.", true);
    }
  }

  $("loginBtn").onclick = async () => {
    if (!sb) {
      return msg("adminMessage", "Configure Supabase first.", true);
    }

    const { error } = await sb.auth.signInWithPassword({
      email: $("adminEmail").value.trim(),
      password: $("adminPassword").value
    });

    if (error) {
      return msg("adminMessage", error.message, true);
    }

    await adminSession();
  };

  $("logoutBtn").onclick = async () => {
    await sb.auth.signOut();
    adminOK = false;
    await adminSession();
  };

  // PLAYER CONTROL

  function renderControl() {
    const q = $("adminPlayerSearch").value
      .trim().toLowerCase();

    $("adminPlayerList").innerHTML = allPlayers()
      .filter(p => p.full_name.toLowerCase().includes(q))
      .map(p => `
        <div class="control-row">
          <b>${esc(p.full_name)}</b>
          ${p.hidden ? "(Withdrawn)" : ""}
          <br>
          <button data-edit="${esc(p.id)}">Edit</button>
          <button data-withdraw="${esc(p.id)}">
            ${p.hidden ? "Restore" : "Withdraw"}
          </button>
        </div>
      `).join("");
  }

  $("adminPlayerSearch").oninput = renderControl;

  function openEditor(id = "") {
    const form = $("playerEditForm");
    form.reset();

    const p = id ? getPlayer(id) : {};
    form.elements.id.value = id;

    form.elements.full_name.value = p.full_name || "";
    form.elements.place.value = p.place || "";
    form.elements.fide_id.value = p.fide_id || "";
    form.elements.fide_rating.value = p.fide_rating || "";

    form.elements.dob.value = "";
    $("playerEditor").showModal();
  }

  $("adminAddPlayer").onclick = () => openEditor();

  $("cancelPlayerEdit").onclick = () => {
    $("playerEditor").close();
  };

  $("playerEditForm").onsubmit = async e => {
    e.preventDefault();

    try {
      const f = new FormData(e.target);
      const id = f.get("id") ||
        "manual-" + crypto.randomUUID();

      const dob = String(f.get("dob") || "");
      const next = structuredClone(state);

      // Only public information is stored here.
      // DOB, email and mobile must not enter public state.

      next.players[id] = {
        id,
        full_name: String(f.get("full_name")).trim(),
        place: String(f.get("place")).trim(),
        fide_id: String(f.get("fide_id")).trim(),
        fide_rating: Number(f.get("fide_rating")) || 0,
        birth_year: dob ? dob.slice(0, 4) :
          (getPlayer(id)?.birth_year || ""),
        hidden: false
      };

      await saveState(next);
      $("playerEditor").close();
      renderControl();
      status("Player saved.");
    } catch (e) {
      fail(e);
      console.error(e);
    }
  };

  document.addEventListener("click", async e => {
    const edit = e.target.closest("[data-edit]");
    const withdraw = e.target.closest("[data-withdraw]");

    if (edit && adminOK) {
      openEditor(edit.dataset.edit);
    }

    if (withdraw && adminOK) {
      try {
        const id = withdraw.dataset.withdraw;
        const p = getPlayer(id);

        if (!confirm("Change player participation status?")) {
          return;
        }

        const next = structuredClone(state);
        next.players[id] = {
          ...p,
          hidden: !p.hidden
        };

        await saveState(next);
        renderControl();
        status("Player status updated.");
      } catch (e) {
        fail(e);
      }
    }
  });

  // OCR: PHOTO / PDF TO TEXT

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  $("extractPairing").onclick = async () => {
    try {
      const file = $("pairingFile").files[0];
      if (!file) throw Error("Choose a photo or PDF.");

      status("Extracting text...");

      let text = "";

      if (file.type === "application/pdf") {
        const pdfjs = await import(
          "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs"
        );

        pdfjs.GlobalWorkerOptions.workerSrc =
          "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs";

        const pdf = await pdfjs.getDocument({
          data: await file.arrayBuffer()
        }).promise;

        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const content = await page.getTextContent();

          text += content.items.map(x =>
            x.str + (x.hasEOL ? "\n" : " ")
          ).join("") + "\n";
        }
      } else {
        if (!window.Tesseract) {
          await loadScript(
            "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js"
          );
        }

        const result = await Tesseract.recognize(
          file, "eng"
        );

        text = result.data.text;
      }

      $("pairingText").value = text;

      status(
        "Text extracted. Review and format before publishing."
      );
    } catch (e) {
      fail(e);
    }
  };

  // TEXT FORMAT:
  // Board | White player | Black player | Result

  $("publishPairingText").onclick = async () => {
    try {
      const n = Number($("adminRound").value);
      const lines = $("pairingText").value
        .trim().split(/\n/).filter(s => s.trim());

      const used = new Set();
      const boards = new Set();

      const rows = lines.map(line => {
        const a = line.split("|").map(s => s.trim());

        if (a.length < 3 || !/^\d+$/.test(a[0])) {
          throw Error("Invalid row: " + line);
        }

        const board = Number(a[0]);
        const white = resolveName(a[1]);

        const black = a[2].toUpperCase() === "BYE"
          ? "" : resolveName(a[2]);

        const result = a[3] || "Pending";

        if (
          board < 1 ||
          boards.has(board) ||
          used.has(white) ||
          white === black ||
          (black && used.has(black))
        ) {
          throw Error("Duplicate board or player.");
        }

        if (![
          "Pending", "1-0", "0-1",
          "½-½", "1/2-1/2", "0-0", "1"
        ].includes(result)) {
          throw Error("Invalid result: " + result);
        }

        boards.add(board);
        used.add(white);
        if (black) used.add(black);

        return { board, white, black, result };
      });

      if (!rows.length) throw Error("No pairing rows.");

      if (!confirm("Publish Round " + n + "?")) return;

      const next = structuredClone(state);
      next.rounds[n] = rows.sort(
        (a, b) => a.board - b.board
      );

      selectedRound = n;
      await saveState(next);
      status("Pairings published as text.");
    } catch (e) {
      fail(e);
    }
  };

  // MANUAL BOARD ENTRY

  $("savePairing").onclick = async () => {
    try {
      const n = Number($("adminRound").value);
      const board = Number($("boardNo").value);
      const white = resolveName($("whiteName").value);

      const blackName = $("blackName").value.trim();

      const black = blackName.toUpperCase() === "BYE"
        ? "" : resolveName(blackName);

      if (board < 1 || white === black) {
        throw Error("Invalid board or players.");
      }

      const next = structuredClone(state);

      const rows = (next.rounds[n] || [])
        .filter(r => r.board !== board);

      if (rows.some(r =>
        [r.white, r.black].includes(white) ||
        (black && [r.white, r.black].includes(black))
      )) {
        throw Error("Player already paired.");
      }

      rows.push({
        board,
        white,
        black,
        result: $("boardResult").value
      });

      next.rounds[n] = rows.sort(
        (a, b) => a.board - b.board
      );

      selectedRound = n;
      await saveState(next);
      status("Board saved.");
    } catch (e) {
      fail(e);
    }
  };

  // STANDINGS CSV IMPORT

  function parseCSV(text) {
    const rows = [];
    let row = [], cell = "", quoted = false;

    for (let i = 0; i < text.length; i++) {
      const c = text[i];

      if (c === '"') {
        if (quoted && text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = !quoted;
        }
      } else if (c === "," && !quoted) {
        row.push(cell.trim());
        cell = "";
      } else if (c === "\n" && !quoted) {
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = "";
      } else if (c !== "\r") {
        cell += c;
      }
    }

    row.push(cell.trim());
    if (row.some(Boolean)) rows.push(row);

    return rows;
  }

  $("uploadStandings").onclick = async () => {
    try {
      const file = $("standingsFile").files[0];
      if (!file) throw Error("Choose standings CSV.");

      const csv = parseCSV(await file.text());
      const header = csv.shift()
        .map(s => s.toLowerCase().replace(/^\uFEFF/, ""));

      for (const k of ["rank", "player_name", "points"]) {
        if (!header.includes(k)) {
          throw Error("Missing column: " + k);
        }
      }

      const used = new Set();
      const ranks = new Set();

      const rows = csv.map(a => {
   

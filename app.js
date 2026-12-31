(() => {
  const cfg = window.SCA_CONFIG || {};
  const ready = cfg.SUPABASE_URL?.startsWith("https://") &&
    !cfg.SUPABASE_URL.includes("YOUR-PROJECT") &&
    cfg.SUPABASE_ANON_KEY &&
    !cfg.SUPABASE_ANON_KEY.includes("YOUR_SUPABASE");

  const $ = id => document.getElementById(id);
  let sb = null, selectedRound = 1, currentUser = null;

  if (ready && window.supabase) {
    sb = window.supabase.createClient(
      cfg.SUPABASE_URL,
      cfg.SUPABASE_ANON_KEY
    );
  }

  $("menuBtn").addEventListener("click", () =>
    $("nav").classList.toggle("open")
  );

  document.querySelectorAll("#nav a").forEach(a =>
    a.addEventListener("click", () =>
      $("nav").classList.remove("open")
    )
  );

  function msg(id, text, error = false) {
    const el = $(id);
    if (el) {
      el.textContent = text;
      el.style.color = error ? "#a12828" : "#17633d";
    }
  }

  function setSetupMessage() {
    if (!sb) {
      msg("formMessage",
        "Website setup is not complete yet. Please contact the organiser.",
        true
      );
    }
  }

  function surnameKey(name) {
    const p = (name || "").trim().split(/\s+/);
    return (p[p.length - 1] || "").toLocaleLowerCase() +
      " " + (p[0] || "").toLocaleLowerCase();
  }

  function seedSort(a, b) {
    const ar = Number(a.fide_rating) || 0;
    const br = Number(b.fide_rating) || 0;

    if (ar && br) {
      return br - ar ||
        surnameKey(a.full_name).localeCompare(
          surnameKey(b.full_name)
        );
    }

    if (ar) return -1;
    if (br) return 1;

    const af = !!a.fide_id, bf = !!b.fide_id;
    if (af !== bf) return af ? -1 : 1;

    return surnameKey(a.full_name).localeCompare(
      surnameKey(b.full_name)
    );
  }

  async function refreshSeats() {
    if (!sb) {
      $("seatCount").textContent = "50 seats maximum";
      return;
    }

    const { count, error } = await sb
      .from("registrations")
      .select("*", { count: "exact", head: true })
      .eq("payment_status", "paid");

    if (error) {
      $("seatCount").textContent = "Maximum 50 players";
      return;
    }

    $("seatCount").textContent =
      `${Math.max(0, 50 - (count || 0))} seats remaining · ${count || 0}/50 confirmed`;
  }

  async function loadPlayers() {
    if (!sb) {
      $("playersBody").innerHTML =
        '<tr><td colspan="5">Player list will appear after the website is configured.</td></tr>';
      return;
    }

    const { data, error } = await sb
      .from("public_players")
      .select("id,full_name,place,fide_id,fide_rating")
      .order("created_at", { ascending: true });

    if (error) {
      $("playersBody").innerHTML =
        '<tr><td colspan="5">Could not load players.</td></tr>';
      return;
    }

    const rows = (data || []).sort(seedSort);
    const q = $("playerSearch").value.trim().toLowerCase();

    const filtered = rows.filter(p =>
      p.full_name.toLowerCase().includes(q)
    );

    $("playerTotal").textContent =
      `${rows.length} / 50 confirmed`;

    $("playersBody").innerHTML = filtered.length
      ? filtered.map((p, i) => `
        <tr>
          <td>${i + 1}</td>
          <td><b>${escapeHtml(p.full_name)}</b></td>
          <td>${escapeHtml(p.fide_id || "—")}</td>
          <td>${p.fide_rating || "Unrated"}</td>
          <td>${escapeHtml(p.place)}</td>
        </tr>
      `).join("")
      : '<tr><td colspan="5">No matching players.</td></tr>';
  }

  function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[c]);
  }

  async function loadRound(round) {
    selectedRound = Number(round);

    document.querySelectorAll(".round-tab").forEach(b =>
      b.classList.toggle(
        "active",
        Number(b.dataset.round) === selectedRound
      )
    );

    if (!sb) {
      $("pairingsBody").innerHTML =
        '<tr><td colspan="6">Pairings will appear after publication.</td></tr>';
      return;
    }

    const { data, error } = await sb
      .from("pairings")
      .select("*")
      .eq("round_no", selectedRound)
      .order("board_no");

    $("pairingsBody").innerHTML = error
      ? '<tr><td colspan="6">Unable to load pairings.</td></tr>'
      : (data || []).length
      ? data.map(p => `
        <tr>
          <td>${p.board_no}</td>
          <td>${escapeHtml(p.white_name)}</td>
          <td>${p.white_rating ?? "—"}</td>
          <td>${escapeHtml(p.black_name)}</td>
          <td>${p.black_rating ?? "—"}</td>
          <td><b>${escapeHtml(p.result)}</b></td>
        </tr>
      `).join("")
      : '<tr><td colspan="6">Pairings have not been published yet.</td></tr>';

    const { data: s } = await sb
      .from("standings")
      .select("*")
      .eq("round_no", selectedRound)
      .order("rank_no");

    $("roundStandingsBody").innerHTML = (s || []).length
      ? s.map(x => `
        <tr>
          <td>${x.rank_no}</td>
          <td>${escapeHtml(x.player_name)}</td>
          <td>${x.points}</td>
          <td>${escapeHtml(x.tiebreak || "—")}</td>
        </tr>
      `).join("")
      : '<tr><td colspan="4">Standings have not been published yet.</td></tr>';
  }

  async function loadStandings() {
    if (!sb) return;

    const { data } = await sb
      .from("standings")
      .select("*")
      .eq("round_no", 5)
      .order("rank_no");

    $("standingsBody").innerHTML = (data || []).length
      ? data.map(x => `
        <tr>
          <td>${x.rank_no}</td>
          <td>${escapeHtml(x.player_name)}</td>
          <td>${x.points}</td>
          <td>${escapeHtml(x.tiebreak || "—")}</td>
        </tr>
      `).join("")
      : '<tr><td colspan="4">Standings have not been published yet.</td></tr>';

    if ((data || []).length) {
      $("finalResults").textContent =
        "Final standings are published. Please see the standings table above.";
    }
  }

  document.querySelectorAll(".round-tab").forEach(b =>
    b.addEventListener("click", () => loadRound(b.dataset.round))
  );

  $("playerSearch").addEventListener("input", loadPlayers);

  const registrationForm = $("registrationForm");
  let paymentBusy = false;

  async function functionError(error, fallback) {
    try {
      const response = error?.context;

      if (response && typeof response.json === "function") {
        const body = await response.json();
        if (body?.error) return String(body.error);
      }
    } catch (_) {}

    return error?.message || fallback;
  }

  registrationForm.addEventListener("submit", async e => {
    e.preventDefault();

    if (paymentBusy) return;

    const form = e.currentTarget;

    if (!sb) {
      setSetupMessage();
      return;
    }

    if (!cfg.RAZORPAY_KEY_ID ||
        cfg.RAZORPAY_KEY_ID.includes("REPLACE")) {
      msg("formMessage",
        "Razorpay Key ID has not been configured.", true
      );
      return;
    }

    if (typeof window.Razorpay !== "function") {
      msg("formMessage",
        "Payment checkout could not load. Please check your connection and reload.",
        true
      );
      return;
    }

    const payload = Object.fromEntries(
      new FormData(form).entries()
    );

    payload.fide_rating = payload.fide_rating
      ? Number(payload.fide_rating)
      : null;

    const unlock = () => {
      paymentBusy = false;
      $("payBtn").disabled = false;
    };

    paymentBusy = true;
    $("payBtn").disabled = true;
    msg("formMessage", "Creating secure payment order…");

    try {
      const { data: orderData, error } =
        await sb.functions.invoke("create-order", {
          body: payload
        });

      if (error) {
        throw new Error(
          await functionError(error, "Could not create payment order.")
        );
      }

      if (!orderData?.order_id ||
          !orderData?.registration_id ||
          Number(orderData.amount) !== 50000) {
        throw new Error(
          orderData?.error ||
          "Invalid payment order. Contact the organiser."
        );
      }
      .catch(err => console.error(err)) 
  
      const options = {
        key: cfg.RAZORPAY_KEY_ID,
        amount: orderData.amount,
        currency: "INR",
        name: "Sasaram Chess Academy",
        description: "1st SCA Open Chess Tournament 2027",
        order_id: orderData.order_id,

        prefill: {
          name: payload.full_name,
          email: payload.email,
          contact: payload.mobile
        },

        handler: async response => {
          msg("formMessage",
            "Payment received. Verifying securely…"
          );

          try {
            const { data, error } =
              await sb.functions.invoke("verify-payment", {
                body: {
                  registration_id: orderData.registration_id,
                  ...response
                }
              });

            if (error) {
              throw new Error(
                await functionError(error, "Verification failed.")
              );
            }

            if (!data?.verified) {
              throw new Error(data?.error || "Verification pending.");
            }

            msg("formMessage",
              "Registration confirmed! Your name will appear in the confirmed player list."
            );

            form.reset();
            await refreshSeats();
            await loadPlayers();

          } catch (err) {
            msg("formMessage",
              "Payment verification pending: " + err.message +
              " Please contact the organiser with payment ID " +
              response.razorpay_payment_id +
              ". Do not pay again until checked.",
              true
            );
          } finally {
            unlock();
          }
        },

        modal: {
          ondismiss: () => {
            msg("formMessage",
              "Payment window closed. Registration is not confirmed.",
              true
            );
            unlock();
          }
        }
      };

      const checkout = new window.Razorpay(options);

      checkout.on("payment.failed", response => {
        msg("formMessage",
          "Payment failed: " +
          (response.error?.description || "Please try again."),
          true
        );
      });

      checkout.open();

    } catch (err) {
      msg("formMessage",
        err.message || "Could not open payment.", true
      );
      unlock();
    }
  });

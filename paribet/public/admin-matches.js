async function api(url, opts) {
  const res = await fetch(url, opts);
  const data = await res.json();
  if (!res.ok || data.ok === false) throw new Error(data.error || "Request failed");
  return data;
}

function rowHtml(m) {
  const score = String(m.score || "0-0").split("-");
  return `<tr data-id="${m.id}" data-score="${m.score || "0-0"}">
    <td>${m.home} vs ${m.away}<br><span class="hint">${m.kickoff || ""}</span></td>
    <td>${m.period || ""} ${m.clock || ""}</td>
    <td><input class="input" data-score-home value="${score[0] || 0}"> - <input class="input" data-score-away value="${score[1] || 0}"></td>
    <td><input class="input" data-odd1 value="${m.odds?.[1] ?? ""}"></td>
    <td><input class="input" data-oddx value="${m.odds?.x ?? ""}"></td>
    <td><input class="input" data-odd2 value="${m.odds?.[2] ?? ""}"></td>
    <td><input type="checkbox" data-active ${m.active === false ? "" : "checked"}></td>
    <td>
      <button class="ghost" type="button" data-save>Save</button>
      <button class="ghost" type="button" data-delete>Delete</button>
    </td>
  </tr>`;
}

async function load() {
  const data = await api("/api/admin/matches");
  document.getElementById("meta").textContent = `${data.data.length} custom matches · ${data.persist}`;
  document.getElementById("tableBody").innerHTML = data.data.map(rowHtml).join("") || `<tr><td colspan="8">No custom matches</td></tr>`;
}

document.getElementById("refresh").onclick = () => load().catch((err) => {
  document.getElementById("meta").textContent = err.message;
});

document.getElementById("createForm").onsubmit = async (event) => {
  event.preventDefault();
  const form = event.target;
  try {
    await api("/api/admin/matches", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        home: form.home.value,
        away: form.away.value,
        kickoff: form.kickoff.value,
        sport: "football",
        odds: { 1: Number(form.odd1.value), x: Number(form.oddx.value), 2: Number(form.odd2.value) },
        finalHome: Number(form.finalHome.value),
        finalAway: Number(form.finalAway.value),
        active: true
      })
    });
    form.reset();
    await load();
  } catch (err) {
    document.getElementById("meta").textContent = err.message;
  }
};

document.getElementById("tableBody").onclick = async (event) => {
  const button = event.target.closest("button");
  const row = event.target.closest("tr");
  if (!button || !row) return;
  const id = row.dataset.id;
  try {
    if (button.dataset.delete != null) {
      await api("/api/admin/matches/" + encodeURIComponent(id), { method: "DELETE" });
    } else if (button.dataset.save != null) {
      const scoreHome = Number(row.querySelector("[data-score-home]").value);
      const scoreAway = Number(row.querySelector("[data-score-away]").value);
      const nextScore = scoreHome + "-" + scoreAway;
      const payload = {
        odds: {
          1: Number(row.querySelector("[data-odd1]").value),
          x: Number(row.querySelector("[data-oddx]").value),
          2: Number(row.querySelector("[data-odd2]").value)
        },
        active: row.querySelector("[data-active]").checked
      };
      if (nextScore !== row.dataset.score) {
        payload.scoreHome = scoreHome;
        payload.scoreAway = scoreAway;
        payload.scoreLocked = true;
      }
      await api("/api/admin/matches/" + encodeURIComponent(id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
    }
    await load();
  } catch (err) {
    document.getElementById("meta").textContent = err.message;
  }
};

load().catch((err) => {
  document.getElementById("meta").textContent = err.message;
});

let cfg,
  dev = localStorage.devUser || "admin",
  S = { tab: "students" };
const $ = (s) => document.querySelector(s),
  app = $("#app");
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
// Calls the backend. Sends the login token (or the fake dev user) with every request.
async function api(path, body) {
  const h = { "content-type": "application/json" };
  if (cfg.dev) h["x-dev-user"] = dev;
  else h.authorization = "Bearer " + (await Clerk.session.getToken());
  const r = await fetch("/api" + path, {
    method: body ? "POST" : "GET",
    headers: h,
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json();
  if (!r.ok) throw new Error((j.error || "Error") + (j.detail ? ": " + j.detail : ""));
  return j;
}
// Back-arrow navigation for student and parent screens.
function render() {
  $("#bk").hidden = S.view === "home";
  return S.view === "profile" ? profileView() : S.view === "link" ? linkView() : dash();
}
function show(v) {
  S.view = v;
  history.pushState({ v }, "");
  render();
}
window.onpopstate = () => {
  if (S.role && S.role !== "admin" && S.kids) {
    S.view = "home";
    render();
  }
};
$("#bk").onclick = () => history.back();
// Page start: loads settings, then either shows the fake-user picker (local testing) or Clerk login.
async function init() {
  cfg = await (await fetch("/api/config")).json();
  if (cfg.dev) {
    $("#who").innerHTML = `<select id="du"><option value="admin">admin</option>
<option>student1</option>
<option>parent1</option>
<option>parent2</option>
</select>`;
    $("#du").value = dev;
    $("#du").onchange = (e) => {
      dev = localStorage.devUser = e.target.value;
      start();
    };
    return start();
  }
  if (!cfg.clerkKey)
    return (app.innerHTML = "<p class='err'>Set CLERK_PUBLISHABLE_KEY (see README).</p>");
  const dom = atob(cfg.clerkKey.split("_")[2]).slice(0, -1);
  const add = (src, attrs = {}) =>
    new Promise((ok, no) => {
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.crossOrigin = "anonymous";
      for (const k in attrs) s.setAttribute(k, attrs[k]);
      s.onload = ok;
      s.onerror = () =>
        no(new Error("Could not load " + src + ". Check your internet connection."));
      document.head.appendChild(s);
    });
  try {
    await add(`https://${dom}/npm/@clerk/ui@1/dist/ui.browser.js`);
    await add(`https://${dom}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`, {
      "data-clerk-publishable-key": cfg.clerkKey,
    });
    await Clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } });
    if (!Clerk.user) {
      app.innerHTML = "<div id='sign'></div>";
      Clerk.mountSignIn($("#sign"));
      return;
    }
    $("#who").innerHTML = "<span id='ub'></span><button class='o' id='lo'>Sign out</button>";
    Clerk.mountUserButton($("#ub"));
    $("#lo").onclick = () => Clerk.signOut().then(() => location.reload());
    start();
  } catch (e) {
    app.innerHTML = `<div class="c">
<h2 class="err">Could not start login</h2>
<p>${esc(e.message)}</p>
</div>`;
  }
}
// After login: asks the backend who you are (admin / student / parent) and opens the right screen.
async function start() {
  try {
    const me = await api("/me");
    S.role = me.role;
    document.body.className = me.role === "none" ? "parent" : me.role;
    $("#rl").textContent = {
      admin: "Admin",
      student: "Student",
      parent: "Parent",
      none: "Welcome",
    }[me.role];
    if (me.role === "admin") return await admin();
    S.view = "home";
    $("#bk").hidden = true;
    if (!me.children.length) return linkView();
    S.kids = me.children;
    S.kid = S.kid && S.kids.find((k) => k.id === S.kid) ? S.kid : S.kids[0].id;
    await dash();
  } catch (e) {
    app.innerHTML = `<div class="c">
<h2 class="err">Something went wrong</h2>
<p>${esc(e.message)}</p>${/no such (column|table)/i.test(e.message) ? "<p><b>Your local database is out of date.</b> Stop the server (Ctrl+C), run <code>npm run db:reset</code>, then <code>npm run dev</code>.</p>" : ""}</div>`;
  }
}
// First-time screen where a student or parent types the code given by ACC.
function linkView() {
  app.innerHTML = `<div class="c">
<h2>Welcome to ACC Digital</h2>
<p class="m">Enter the code ACC gave you. Students use the student code, parents use the parent code. Your view is set up automatically.</p>
  <div class="f">
<input id="lc" placeholder="Code, e.g. K7M2QX">
<button id="lb">Link</button></div>
<p id="le" class="err"></p>
</div>`;
  $("#lb").onclick = async () => {
    try {
      await api("/link", { code: $("#lc").value });
      start();
    } catch (e) {
      $("#le").textContent = e.message;
    }
  };
}
const PAL = [
  "#14b8a6",
  "#f59e0b",
  "#8b5cf6",
  "#ef4444",
  "#3b82f6",
  "#22c55e",
  "#ec4899",
  "#eab308",
];
// Builds the grouped bar chart: one section per exam, one coloured bar per subject.
function chart(marks) {
  if (!marks.length) return "<span class='m'>No tests yet</span>";
  const subs = [...new Set(marks.map((m) => m.subject))].sort(),
    col = (s) => PAL[subs.indexOf(s) % PAL.length],
    gr = new Map();
  marks.forEach((m) => {
    if (!gr.has(m.name)) gr.set(m.name, []);
    gr.get(m.name).push(m);
  });
  const legend = subs
    .map((s) => `<span class="lg"><i style="background:${col(s)}"></i>${esc(s)}</span>`)
    .join("");
  const groups = [...gr]
    .map(
      ([n, ms]) =>
        `<div class="grp">
<div class="gbars">${ms
          .slice()
          .sort((a, b) => a.subject.localeCompare(b.subject))
          .map((m) => {
            const p = Math.round((100 * m.score) / m.max);
            return `<div class="gb" tabindex="0" style="height:${Math.max(p, 3)}%;background:${col(m.subject)}" data-tip="${esc(m.subject)} - ${esc(n)}&#10;${m.score}/${m.max} (${p}%)&#10;Rank ${m.rank}/${m.total}"><i>${p}</i></div>`;
          })
          .join("")}</div>
<span class="gl">${esc(n)}</span></div>`,
    )
    .join("");
  return `<div class="leg">${legend}</div>
<div class="gc">${groups}</div>`;
}
const inr = (n) => "Rs " + Number(n).toLocaleString("en-IN");
const fdate = (s) =>
  new Date(s + "T00:00:00").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
// One fee card (total, paid, balance, payments). Used by both admin and parent screens.
function feeCard(f, pays, adm) {
  const bal = f.amount - f.paid,
    pc = Math.min(100, Math.round((100 * f.paid) / f.amount)),
    st = bal <= 0 ? ["Paid", "ok"] : f.paid ? ["Partly paid", "mid"] : ["Pending", "no"];
  return `<div class="fee">
<div class="fh">
<div><b>${esc(f.title)}</b>${adm ? `<div class="m">${esc(f.name)} (Class ${f.class})</div>` : ""}<div class="m">Due ${fdate(f.due)}</div>
</div>
<span class="st ${st[1]}">${st[0]}</span></div>
  <div class="fs">
<div><span class="m">Total</span><b>${inr(f.amount)}</b></div>
<div><span class="m">Paid</span><b>${inr(f.paid)}</b></div>
<div><span class="m">Balance</span><b class="${bal > 0 ? "due" : ""}">${inr(bal)}</b></div>
</div>
  <div class="pb"><i style="width:${pc}%"></i></div>
  ${pays.length ? `<div class="chips">${pays.map((p) => `<span class="chip">${inr(p.amount)} | ${fdate(p.paid_on)} | ${esc(p.mode || "Cash")} ${adm ? `<button class="s o" data-xp="${p.id}">Remove</button>` : `<button class="s o" data-r="${p.id}">Receipt</button>`}</span>`).join("")}</div>` : ""}
  ${adm ? `<div class="fa">${bal > 0 ? `<button class="s" data-p="${f.id}" data-b="${bal}">Record payment</button>` : ""}<button class="s o" data-df="${f.id}">Delete</button></div>` : ""}</div>`;
}
function inWords(n) {
  const a = [
      "",
      "One",
      "Two",
      "Three",
      "Four",
      "Five",
      "Six",
      "Seven",
      "Eight",
      "Nine",
      "Ten",
      "Eleven",
      "Twelve",
      "Thirteen",
      "Fourteen",
      "Fifteen",
      "Sixteen",
      "Seventeen",
      "Eighteen",
      "Nineteen",
    ],
    b = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (x) => (x < 20 ? a[x] : b[Math.floor(x / 10)] + (x % 10 ? " " + a[x % 10] : ""));
  const three = (x) =>
    (x >= 100 ? a[Math.floor(x / 100)] + " Hundred" + (x % 100 ? " " : "") : "") +
    (x % 100 ? two(x % 100) : "");
  if (!n) return "Zero";
  const out = [];
  for (const [v, nm] of [
    [10000000, "Crore"],
    [100000, "Lakh"],
    [1000, "Thousand"],
  ])
    if (n >= v) {
      out.push(three(Math.floor(n / v)) + " " + nm);
      n %= v;
    }
  if (n) out.push(three(n));
  return out.join(" ");
}
// Opens a printable fee receipt in a new tab.
function receipt(p, f, s, all) {
  const prev = all
      .filter((x) => x.fee_id === f.id && x.id < p.id)
      .reduce((a, x) => a + x.amount, 0),
    bal = f.amount - prev - p.amount;
  const no = `ACC/${p.paid_on.slice(0, 4)}/${String(p.id).padStart(4, "0")}`,
    w = window.open("", "_blank");
  w.document
    .write(`<title>Receipt ${no}</title><style>body{font:14px/1.5 Arial,sans-serif;color:#111;margin:0;background:#eee}
.pg{max-width:720px;margin:20px auto;background:#fff;padding:28px 34px;border:1px solid #ccc}
.top{display:flex;justify-content:space-between;gap:12px;border-bottom:2px solid #111;padding-bottom:10px}
h1{margin:0;font-size:22px}
.rt{text-align:right}
table{width:100%;border-collapse:collapse;margin-top:14px}
th,td{border:1px solid #999;padding:7px 10px;text-align:left}
th{background:#f2f2f2;width:34%}
.r{text-align:right}
.big td{font-weight:bold;background:#f2f2f2}
.wd{margin-top:12px}
.sig{margin-top:56px;display:flex;justify-content:space-between}
.sig div{border-top:1px solid #111;padding-top:4px;min-width:170px;text-align:center}
.note{margin-top:18px;font-size:12px;color:#555}
button{margin:14px 0;padding:9px 18px;font-size:15px}
@media print{body{background:#fff}
.pg{border:0;margin:0;max-width:none}
.np{display:none}
}
</style>
<div class="pg">
<div class="top">
<div>
<h1>Agrawal Coaching Classes</h1>
<div>Akola, Maharashtra</div>
</div>
<div class="rt"><b style="font-size:18px">FEE RECEIPT</b><br>Receipt No: <b>${no}</b><br>Date: ${fdate(p.paid_on)}</div>
</div>
<table>
<tr>
<th>Received from</th>
<td>${esc(s.name)}</td>
</tr>
<tr>
<th>Class / Roll no</th>
<td>Class ${s.class}${s.roll_no ? " / Roll " + s.roll_no : ""}</td>
</tr>${
    s.batch
      ? `<tr>
<th>Batch</th>
<td>${esc(s.batch)}</td>
</tr>`
      : ""
  }<tr>
<th>Fee for</th>
<td>${esc(f.title)} (due ${fdate(f.due)})</td>
</tr>
<tr>
<th>Payment mode</th>
<td>${esc(p.mode || "Cash")}</td>
</tr>
</table>
<table>
<tr>
<th>Total fee</th>
<td class="r">${inr(f.amount)}</td>
</tr>
<tr>
<th>Paid earlier</th>
<td class="r">${inr(prev)}</td>
</tr>
<tr class="big">
<th>Amount received now</th>
<td class="r">${inr(p.amount)}</td>
</tr>
<tr>
<th>Balance due</th>
<td class="r">${inr(bal)}</td>
</tr>
</table>
<div class="wd"><b>Amount in words:</b> Rupees ${inWords(p.amount)} Only</div>
<div class="sig">
<div>Parent / Student</div>
<div>Authorised signatory</div>
</div>
<div class="note">This is a computer-generated receipt. Please keep it for your records.</div>
</div>
<div class="np" style="text-align:center">
<button onclick="print()">Print / Save as PDF</button></div>`);
  w.document.close();
}
// Student/parent profile page: admission details (read-only) and school/phone (editable).
async function profileView() {
  const d = await api("/child/" + S.kid),
    s = d.student,
    ini = s.name
      .split(/\s+/)
      .map((x) => x[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
  app.innerHTML = `<div class="c">
<div style="display:flex;align-items:center;gap:14px">
<div class="av">${esc(ini)}</div>
<div>
<h2 style="margin:0">${esc(s.name)}</h2>
<div class="m">${S.role === "student" ? "Student" : "Parent"} account</div>
</div>
</div>
  <h2 style="margin-top:18px">Admission details</h2>
<div class="kv"><span class="m">Name</span><b>${esc(s.name)}</b><span class="m">Class</span><b>${s.class}</b><span class="m">Roll no</span><b>${s.roll_no ?? "-"}</b><span class="m">Batch</span><b>${esc(s.batch || "-")}</b></div>
<p class="m">These details are set by ACC. If anything is wrong, please ask the ACC office to correct it.</p>
</div>
  <div class="c">
<h2>Your details</h2>
<div class="f">
<input id="psc" placeholder="School name" value="${esc(s.school || "")}">
<input id="pph" type="tel" placeholder="Contact phone" value="${esc(s.phone || "")}"></div>
<button id="psv">Save</button> <span id="pmsg" class="m"></span></div>`;
  $("#psv").onclick = async () => {
    try {
      await api("/profile/" + s.id, { school: $("#psc").value, phone: $("#pph").value });
      $("#pmsg").textContent = "Saved.";
    } catch (e) {
      $("#pmsg").textContent = e.message;
    }
  };
}
// Student/parent dashboard: ranks, attendance, marks chart, fees and notices.
async function dash() {
  const isS = S.role === "student";
  const d = await api("/child/" + S.kid),
    s = d.student,
    ov = d.overall,
    pct = d.attendance.total ? Math.round((100 * d.attendance.present) / d.attendance.total) : null;
  const last = d.marks.at(-1),
    avg = d.marks.length
      ? Math.round(d.marks.reduce((a, m) => a + (100 * m.score) / m.max, 0) / d.marks.length)
      : null;
  app.innerHTML = `<div class="hero">
<div class="fh">
<div>
<div class="m">${isS ? "Hi," : "Viewing progress of"}</div>
<h1>${esc(s.name)}</h1><span class="pill">Class ${s.class}</span>${s.roll_no ? `<span class="pill">Roll ${s.roll_no}</span>` : ""}${s.batch ? `<span class="pill">${esc(s.batch)}</span>` : ""}</div>
<button class="o" id="pf">Profile</button></div>
</div>
  ${
    isS
      ? ""
      : `<div class="f">
<select id="ks">${S.kids.map((k) => `<option value="${k.id}" ${k.id === S.kid ? "selected" : ""}>${esc(k.name)} (Class ${k.class})</option>`).join("")}</select>
<button class="o" id="ad">Add another child</button></div>`
  }
  <div class="g">
<div class="c">
<div class="m">Average marks</div>
<div class="k">${avg ?? "-"}${avg != null ? "%" : ""}</div>
</div>
  <div class="c">
<div class="m">Latest rank</div>
<div class="k">${last ? last.rank + " / " + last.total : "-"}</div>
<div class="m">${last ? esc(last.name) + " (" + esc(last.subject) + ")" : "No tests yet"}</div>
</div>
  <div class="c">
<div class="m">Overall rank</div>
<div class="k">${ov ? ov.rank + " / " + ov.total : "-"}</div>
<div class="m">${ov ? "Average " + Math.round(ov.avg) + "% across all tests" : "No tests yet"}</div>
</div>
  <div class="c">
<div class="m">Attendance</div>
<div class="k">${pct ?? "-"}${pct != null ? "%" : ""}</div>
</div>
</div>
  <div class="c">
<h2>Progress across tests</h2>${chart(d.marks)}</div>
  <div class="c">
<h2>Test marks</h2>
<div class="t">
<table>
<tr>
<th>Test</th>
<th>Subject</th>
<th>Date</th>
<th>Marks</th>
<th>%</th>
<th>Rank</th>
</tr>${d.marks
    .slice()
    .reverse()
    .map(
      (m) =>
        `<tr>
<td>${esc(m.name)}</td>
<td>${esc(m.subject)}</td>
<td>${m.date}</td>
<td>${m.score}/${m.max}</td>
<td>${Math.round((100 * m.score) / m.max)}</td>
<td>${m.rank}/${m.total}</td>
</tr>`,
    )
    .join("")}</table>
</div>
</div>
  <div class="c">
<h2>Recent attendance</h2>${d.attendance.recent.map((a) => `<span class="dot ${a.present ? "" : "x"}" title="${a.date}"></span>`).join("") || "<span class='m'>No records yet</span>"}</div>
  ${
    isS
      ? ""
      : `<div class="c">
<h2>Fees</h2>
<div class="g fg">${
          d.fees
            .map((f) =>
              feeCard(
                f,
                d.payments.filter((p) => p.fee_id === f.id),
                false,
              ),
            )
            .join("") || "<span class='m'>No fee records</span>"
        }</div>
</div>`
  }
  <div class="c">
<h2>Notices</h2>${d.notices.map((n) => `<p><b>${esc(n.title)}</b> <span class="m">${n.created}</span><br>${esc(n.body)}</p>`).join("") || "<span class='m'>No notices</span>"}</div>`;
  $("#pf").onclick = () => show("profile");
  if (!isS) {
    $("#ks").onchange = (e) => {
      S.kid = +e.target.value;
      dash();
    };
    $("#ad").onclick = () => show("link");
    document.querySelectorAll("[data-r]").forEach(
      (b) =>
        (b.onclick = (e) => {
          e.preventDefault();
          const p = d.payments.find((x) => x.id == b.dataset.r);
          receipt(
            p,
            d.fees.find((x) => x.id === p.fee_id),
            d.student,
            d.payments,
          );
        }),
    );
  }
}
const TABS = ["students", "marks", "attendance", "fees", "notices"];
// Admin screen: students, marks, attendance, fees and notices tabs. Every button is wired at the bottom.
async function admin() {
  const st = await api("/admin/students"),
    tab = S.tab,
    ts = S.tab === "marks" ? await api("/admin/tests") : [],
    ns = S.tab === "notices" ? await api("/admin/notices") : [],
    today = new Date().toISOString().slice(0, 10);
  const CLASSES = [7, 8, 9, 10],
    cls = `<select id="cl"><option value="">Class</option>${CLASSES.map((c) => `<option>${c}</option>`).join("")}</select>`;
  const lab = (s) => `${s.name} (Class ${s.class}) #${s.roll_no}`,
    PICK = new Map(st.map((s) => [lab(s), s.id]));
  let FR;
  let v = "";
  if (tab === "students")
    v = `<div class="c">
<h2>Add student</h2>
<div class="f">
<input id="sn" placeholder="Student name">${cls}<input id="sr" type="number" min="1" placeholder="Roll no (auto)">
<input id="sbt" placeholder="Batch (optional)">
<button id="sa">Add</button></div>
<p id="sm" class="m"></p>
</div>
    <div class="c">
<h2>Students (${st.length})</h2>
<div class="f">
<input id="q" placeholder="Search by name">
<select id="fc"><option value="">All classes</option>
<option>7</option>
<option>8</option>
<option>9</option>
<option>10</option>
</select>
</div>
<div class="t">
<table id="stt">
<tr>
<th>Roll</th>
<th>Name</th>
<th>Class</th>
<th>Batch</th>
<th>Student code</th>
<th>Parent code</th>
<th>Linked</th>
<th></th>
</tr>${st
      .map(
        (s) => `<tr data-n="${esc(s.name.toLowerCase())}" data-c="${s.class}">
<td>${s.roll_no ?? ""}</td>
<td>${esc(s.name)}</td>
<td>${s.class}</td>
<td>${esc(s.batch || "")}</td>
<td><b>${s.code}</b></td>
<td><b>${s.pcode}</b></td>
<td>${s.sl ? "Student" : ""}${s.sl && s.pl ? " + " : ""}${s.pl ? s.pl + " parent" + (s.pl > 1 ? "s" : "") : ""}${!s.sl && !s.pl ? "No" : ""}</td>
<td>
<button class="o" data-e="${s.id}">Edit</button> <button class="o" data-nc="${s.id}">New code</button> <button class="o" data-d="${s.id}">Delete</button></td>
</tr>`,
      )
      .join("")}</table>
</div>
</div>
<dialog id="ed">
<h2>Edit student</h2>
<div class="f">
<input id="en" placeholder="Name">
<select id="ec">${CLASSES.map((c) => `<option>${c}</option>`).join("")}</select>
</div>
<div class="f">
<input id="er" type="number" min="1" placeholder="Roll no">
<input id="eb" placeholder="Batch"></div>
<div class="f">
<input id="es" placeholder="School">
<input id="ep" placeholder="Phone"></div>
<div class="f">
<button id="esv">Save</button>
<button class="o" id="ecn">Cancel</button></div>
</dialog>`;
  if (tab === "marks")
    v = `<div class="c">
<h2>Enter test marks</h2>
<div class="f">${cls}<input id="tn" placeholder="Test name">
<input id="ts" placeholder="Subject">
<input id="tm" type="number" placeholder="Max marks" value="50">
<input id="td" type="date" value="${today}"></div>
<div class="f">
<input type="file" id="fl" accept=".csv,.xlsx,.xls">
<button class="o" id="tpl">Download template</button></div>
<p id="fm" class="m">Type marks below, or upload a CSV/Excel file with two columns: Name, Marks. Pick the class first.</p>
<div id="sl"></div>
<button id="tb">Save marks</button>
<p id="tr" class="m"></p>
</div>
<div class="c">
<h2>Recent tests</h2>
<div class="t">
<table>${
      ts
        .map(
          (t) => `<tr>
<td>${esc(t.name)}</td>
<td>Class ${t.class}</td>
<td>${esc(t.subject)}</td>
<td>${t.date}</td>
<td>${t.n} marks</td>
<td>
<button class="o" data-dt="${t.id}">Delete</button></td>
</tr>`,
        )
        .join("") || "<tr><td class='m'>No tests yet</td></tr>"
    }</table>
</div>
</div>`;
  if (tab === "attendance")
    v = `<div class="c">
<h2>Attendance</h2>
<div class="f">${cls}<input id="ad" type="date" value="${today}"></div>
<p class="m">Tick students who are absent.</p>
<div id="sl"></div>
<button id="ab">Save attendance</button>
<p id="ar" class="m"></p>
</div>`;
  if (tab === "fees") {
    FR = await api("/admin/fees");
    v = `<div class="c">
<h2>Add fee</h2>
<div class="f">
<input id="fs" list="stl" placeholder="Search student...">
<datalist id="stl">${st.map((s) => `<option value="${esc(lab(s))}">`).join("")}</datalist>
<input id="ft" placeholder="Title, e.g. Term 1">
<input id="fa" type="number" placeholder="Amount">
<input id="fd" type="date" value="${today}">
<button id="fb">Add</button></div>
</div>
    <div class="c">
<h2>Fee records</h2>
<div class="f">
<input id="fq" placeholder="Search student name" value="${esc(S.fq || "")}">
<select id="fcl"><option value="">All classes</option>${CLASSES.map((c) => `<option ${String(S.fcl) === String(c) ? "selected" : ""}>${c}</option>`).join("")}</select>
<select id="fst">${["", "Pending", "Partly paid", "Paid"].map((x) => `<option value="${x}" ${S.fst === x ? "selected" : ""}>${x || "All status"}</option>`).join("")}</select>
</div>
<p class="m" id="fcount"></p>
<div class="g fg" id="flist"></div>
<div id="fmore" style="margin-top:12px"></div>
</div>`;
  }
  if (tab === "notices")
    v = `<div class="c">
<h2>Post notice</h2>
<div class="f">
<select id="nc"><option value="">All classes</option>${CLASSES.map((c) => `<option>${c}</option>`).join("")}<option value="one">One student only...</option>
</select>
<input id="ns" list="nsl" placeholder="Search student..." hidden>
<datalist id="nsl">${st.map((s) => `<option value="${esc(lab(s))}">`).join("")}</datalist>
<select id="na"><option value="all">Parents and students</option>
<option value="parent">Parents only</option>
<option value="student">Students only</option>
</select>
</div>
<div class="f">
<input id="nt" placeholder="Title"></div>
<div class="f">
<textarea id="nb" rows="3" placeholder="Message"></textarea>
</div>
<button id="nbtn">Post notice</button></div>
<div class="c">
<h2>Posted notices</h2>${
      ns
        .map(
          (n) => `<div style="border-top:1px solid var(--line);padding:10px 0">
<div class="fh"><b>${esc(n.title)}</b>
<button class="s o" data-dn="${n.id}">Delete</button></div>
<div class="chips" style="margin:6px 0"><span class="pill">To: ${n.student_id ? esc(n.sname || "Deleted student") + (n.sclass ? " (Class " + n.sclass + ")" : "") : n.class ? "Class " + n.class : "All classes"}</span><span class="pill">${n.aud === "parent" ? "Parents only" : n.aud === "student" ? "Students only" : "Parents and students"}</span><span class="m">${n.created}</span></div>${esc(n.body)}</div>`,
        )
        .join("") || "<span class='m'>No notices yet</span>"
    }</div>`;
  app.innerHTML =
    `<div class="g">
<div class="c">
<div class="m">Students</div>
<div class="k">${st.length}</div>
<div class="m">${[7, 8, 9, 10].map((c) => "Class " + c + ": " + st.filter((s) => s.class === c).length).join(" · ")}</div>
</div>
<div class="c">
<div class="m">Students not linked yet</div>
<div class="k">${st.filter((s) => !s.sl).length}</div>
</div>
<div class="c">
<div class="m">Parents linked</div>
<div class="k">${st.reduce((a, s) => a + s.pl, 0)}</div>
</div>
</div>
<div class="tabs">${TABS.map((t) => `<button class="${t === tab ? "on" : "o"}" data-t="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join("")}</div>` +
    v;
  document.querySelectorAll("[data-t]").forEach(
    (b) =>
      (b.onclick = () => {
        S.tab = b.dataset.t;
        admin();
      }),
  );
  const list = (mode) => {
    if (!$("#cl").value) {
      $("#sl").innerHTML = "<p class='m'>Choose a class to see its students.</p>";
      return;
    }
    const c = +$("#cl").value;
    $("#sl").innerHTML = `<div class="t">
<table>${
      st
        .filter((s) => s.class === c)
        .map(
          (s) =>
            `<tr>
<td>${s.roll_no ?? ""}. ${esc(s.name)}</td>
<td>${mode === "m" ? `<input data-s="${s.id}" data-n="${esc(s.name.toLowerCase())}" type="number" step="0.5" style="width:90px">` : `<input data-s="${s.id}" type="checkbox">`}</td>
</tr>`,
        )
        .join("") || "<tr><td class='m'>No students in this class</td></tr>"
    }</table>
</div>`;
  };
  const go = async (fn, msg) => {
    try {
      await fn();
      S.msg = msg;
      admin();
    } catch (e) {
      alert(e.message);
    }
  };
  if (tab === "marks" || tab === "attendance") {
    const m = tab === "marks" ? "m" : "a";
    list(m);
    $("#cl").onchange = () => list(m);
  }
  if (tab === "students")
    $("#sa").onclick = async () => {
      try {
        if (!$("#cl").value) return alert("Choose a class");
        const r = await api("/admin/students", {
          name: $("#sn").value,
          class: $("#cl").value,
          roll: $("#sr").value,
          batch: $("#sbt").value,
        });
        $("#sn").value = "";
        await admin();
        $("#sm").textContent =
          "Added (Roll " + r.roll + "). Student code: " + r.code + "  |  Parent code: " + r.pcode;
      } catch (e) {
        alert(e.message);
      }
    };
  const del = (sel, path, msg) =>
    document
      .querySelectorAll(sel)
      .forEach((b) => (b.onclick = () => confirm(msg) && go(() => api(path(b), {}))));
  if (tab === "students") {
    const flt = () => {
      const q = $("#q").value.toLowerCase(),
        c = $("#fc").value;
      document
        .querySelectorAll("#stt tr[data-n]")
        .forEach((r) => (r.hidden = !(r.dataset.n.includes(q) && (!c || r.dataset.c === c))));
    };
    $("#q").oninput = flt;
    $("#fc").onchange = flt;
    document.querySelectorAll("[data-e]").forEach(
      (b) =>
        (b.onclick = () => {
          const s = st.find((x) => x.id == b.dataset.e);
          $("#en").value = s.name;
          $("#ec").value = s.class;
          $("#er").value = s.roll_no;
          $("#eb").value = s.batch || "";
          $("#es").value = s.school || "";
          $("#ep").value = s.phone || "";
          $("#ed").showModal();
          $("#ecn").onclick = () => $("#ed").close();
          $("#esv").onclick = () => {
            $("#ed").close();
            go(() =>
              api(`/admin/students/${s.id}/update`, {
                name: $("#en").value,
                class: $("#ec").value,
                roll: $("#er").value,
                batch: $("#eb").value,
                school: $("#es").value,
                phone: $("#ep").value,
              }),
            );
          };
        }),
    );
    document.querySelectorAll("[data-nc]").forEach(
      (b) =>
        (b.onclick = () =>
          confirm("Generate a new code? Anyone already linked will be unlinked.") &&
          api(`/admin/students/${b.dataset.nc}/newcode`, {}).then((r) => {
            alert("New student code: " + r.code + "\nNew parent code: " + r.pcode);
            admin();
          })),
    );
    del(
      "[data-d]",
      (b) => `/admin/students/${b.dataset.d}/delete`,
      "Delete this student and all their marks, attendance and fees? This cannot be undone.",
    );
  }
  if (tab === "marks")
    del(
      "[data-dt]",
      (b) => `/admin/tests/${b.dataset.dt}/delete`,
      "Delete this test and all its marks?",
    );
  if (tab === "notices")
    del("[data-dn]", (b) => `/admin/notices/${b.dataset.dn}/delete`, "Delete this notice?");
  if (tab === "marks") {
    const loadX = () =>
      window.XLSX
        ? Promise.resolve()
        : new Promise((ok, no) => {
            const s = document.createElement("script");
            s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
            s.onload = ok;
            s.onerror = () =>
              no(new Error("Could not load the Excel reader (check internet). Use CSV instead."));
            document.head.appendChild(s);
          });
    $("#tpl").onclick = () => {
      if (!$("#cl").value) return alert("Choose a class first");
      const c = +$("#cl").value,
        csv =
          "Name,Marks\n" +
          st
            .filter((s) => s.class === c)
            .map((s) => `"${s.name}",`)
            .join("\n");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      a.download = `class-${c}-marks-template.csv`;
      a.click();
    };
    $("#fl").onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        let rows;
        if (/\.csv$/i.test(f.name))
          rows = (await f.text())
            .split(/\r?\n/)
            .filter(Boolean)
            .map((l) => l.split(",").map((x) => x.trim().replace(/^"|"$/g, "")));
        else {
          await loadX();
          const wb = XLSX.read(await f.arrayBuffer());
          rows = XLSX.utils
            .sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 })
            .map((r) => r.map((x) => String(x ?? "").trim()));
        }
        const inp = [...document.querySelectorAll("[data-s]")];
        let ok = 0;
        const miss = [];
        rows.forEach((r) => {
          const n = (r[0] || "").toLowerCase(),
            v = r[1];
          if (!n || v === "" || v == null || isNaN(+v)) return;
          const i = inp.find((x) => x.dataset.n === n);
          if (i) {
            i.value = v;
            ok++;
          } else miss.push(r[0]);
        });
        $("#fm").innerHTML =
          `Filled ${ok} marks from <b>${esc(f.name)}</b>. Check them, then press Save marks.` +
          (miss.length
            ? `<br><span class="err">Not found in this class: ${esc(miss.join(", "))}</span>`
            : "");
      } catch (er) {
        $("#fm").innerHTML = `<span class="err">${esc(er.message)}</span>`;
      }
    };
  }
  if (tab === "marks")
    $("#tb").onclick = async () => {
      if (!$("#cl").value) return alert("Choose a class");
      const scores = {};
      document.querySelectorAll("[data-s]").forEach((i) => (scores[i.dataset.s] = i.value));
      try {
        const r = await api("/admin/tests", {
          class: $("#cl").value,
          name: $("#tn").value,
          subject: $("#ts").value,
          max: $("#tm").value,
          date: $("#td").value,
          scores,
        });
        $("#tr").textContent = "Saved " + r.saved + " marks.";
      } catch (e) {
        alert(e.message);
      }
    };
  if (tab === "attendance")
    $("#ab").onclick = async () => {
      if (!$("#cl").value) return alert("Choose a class");
      const absent = [...document.querySelectorAll("[data-s]:checked")].map((i) => i.dataset.s);
      try {
        await api("/admin/attendance", { class: $("#cl").value, date: $("#ad").value, absent });
        $("#ar").textContent = "Saved.";
      } catch (e) {
        alert(e.message);
      }
    };
  if (tab === "fees") {
    const pm = new Map();
    FR.payments.forEach((p) => {
      if (!pm.has(p.fee_id)) pm.set(p.fee_id, []);
      pm.get(p.fee_id).push(p);
    });
    const stat = (f) => (f.amount - f.paid <= 0 ? "Paid" : f.paid ? "Partly paid" : "Pending");
    const draw = () => {
      const q = $("#fq").value.trim().toLowerCase(),
        c = $("#fcl").value,
        s = $("#fst").value,
        n = S.fshow || 24;
      S.fq = $("#fq").value;
      S.fcl = c;
      S.fst = s;
      const list = FR.fees.filter(
        (f) =>
          (!q || f.name.toLowerCase().includes(q)) &&
          (!c || String(f.class) === c) &&
          (!s || stat(f) === s),
      );
      $("#flist").innerHTML =
        list
          .slice(0, n)
          .map((f) => feeCard(f, pm.get(f.id) || [], true))
          .join("") || "<span class='m'>No matching fee records</span>";
      $("#fcount").textContent = `Showing ${Math.min(n, list.length)} of ${list.length} fees`;
      $("#fmore").innerHTML =
        list.length > n ? '<button class="o" id="fmb">Show more</button>' : "";
      if (list.length > n)
        $("#fmb").onclick = () => {
          S.fshow = n + 24;
          draw();
        };
    };
    ["fq", "fcl", "fst"].forEach(
      (i) =>
        ($("#" + i).oninput = () => {
          S.fshow = 24;
          draw();
        }),
    );
    $("#flist").onclick = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.p) {
        const a = prompt("Amount received now (balance is Rs " + b.dataset.b + ")", b.dataset.b);
        if (a === null) return;
        const md = prompt("Payment mode (Cash, UPI, Bank transfer, Cheque, Other)", "Cash");
        if (md === null) return;
        go(() =>
          api(`/admin/fees/${b.dataset.p}/pay`, {
            amount: a,
            mode: md,
            date: new Date().toLocaleDateString("en-CA"),
          }),
        );
      } else if (b.dataset.xp) {
        if (confirm("Remove this payment record?"))
          go(() => api(`/admin/payments/${b.dataset.xp}/delete`, {}));
      } else if (b.dataset.df) {
        if (confirm("Delete this fee record and its payments?"))
          go(() => api(`/admin/fees/${b.dataset.df}/delete`, {}));
      }
    };
    $("#fb").onclick = () => {
      const sid = PICK.get($("#fs").value);
      if (!sid) return alert("Pick a student from the list");
      go(() =>
        api("/admin/fees", {
          student_id: sid,
          title: $("#ft").value,
          amount: $("#fa").value,
          due: $("#fd").value,
        }),
      );
    };
    draw();
  }
  if (tab === "notices") {
    $("#nc").onchange = () => {
      $("#ns").hidden = $("#nc").value !== "one";
    };
    $("#nbtn").onclick = () => {
      const one = $("#nc").value === "one",
        sid = PICK.get($("#ns").value);
      if (one && !sid) return alert("Pick a student from the list");
      go(() =>
        api("/admin/notices", {
          class: one ? "" : $("#nc").value,
          student_id: one ? sid : null,
          aud: $("#na").value,
          title: $("#nt").value,
          body: $("#nb").value,
        }),
      );
    };
  }
}
init();

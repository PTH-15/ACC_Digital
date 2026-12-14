import { verifyToken } from "@clerk/backend";
const J = (d, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json" } });
// Checks who is calling. Local test: fake user header. Online: verifies the Clerk login token (JWT).
async function auth(req, env) {
  if (env.DEV_AUTH === "true") {
    const u = req.headers.get("x-dev-user");
    return u ? { id: u, admin: u === "admin" } : null;
  }
  const t = (req.headers.get("authorization") || "").replace("Bearer ", "");
  if (!t) return null;
  try {
    const p = await verifyToken(t, {
      secretKey: env.CLERK_SECRET_KEY,
      ...(env.ALLOWED_ORIGINS
        ? { authorizedParties: env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()) }
        : {}),
    });
    return {
      id: p.sub,
      admin: (env.ADMIN_USER_IDS || "")
        .split(",")
        .map((s) => s.trim())
        .includes(p.sub),
    };
  } catch {
    return null;
  }
}
let ready = false;
// Adds new database columns automatically when the app is upgraded, so old data is kept.
async function migrate(db) {
  if (ready) return;
  const need = {
      notices: [
        ["student_id", "INTEGER"],
        ["aud", "TEXT NOT NULL DEFAULT 'all'"],
      ],
      students: [
        ["roll_no", "INTEGER"],
        ["batch", "TEXT"],
        ["school", "TEXT"],
        ["phone", "TEXT"],
      ],
      payments: [["mode", "TEXT NOT NULL DEFAULT 'Cash'"]],
    },
    st = [];
  for (const [t, cols] of Object.entries(need)) {
    const names = (await db.prepare(`PRAGMA table_info(${t})`).all()).results.map((r) => r.name);
    cols.forEach(([c, ty]) => {
      if (!names.includes(c)) st.push(db.prepare(`ALTER TABLE ${t} ADD COLUMN ${c} ${ty}`));
    });
  }
  if (st.length) await db.batch(st);
  await db
    .prepare(
      "UPDATE students SET roll_no=(SELECT COUNT(*) FROM students s2 WHERE s2.class=students.class AND s2.id<=students.id) WHERE roll_no IS NULL",
    )
    .run();
  ready = true;
}
const MODES = ["Cash", "UPI", "Bank transfer", "Cheque", "Other"];
const code = () =>
  Array.from(
    crypto.getRandomValues(new Uint8Array(6)),
    (b) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32],
  ).join("");
const num = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
// Every request to /api/... comes here. Order: login check, then routes for student/parent, then admin-only routes.
export default {
  async fetch(req, env) {
    const url = new URL(req.url),
      p = url.pathname,
      m = req.method,
      db = env.DB;
    const q = (s, ...b) => db.prepare(s).bind(...b);
    if (p === "/api/config")
      return J({ clerkKey: env.CLERK_PUBLISHABLE_KEY || null, dev: env.DEV_AUTH === "true" });
    const u = await auth(req, env);
    if (!u) return J({ error: "Unauthorized" }, 401);
    await migrate(db);
    const body = m === "POST" ? await req.json().catch(() => ({})) : {};
    try {
      if (p === "/api/me") {
        if (u.admin) return J({ role: "admin" });
        const { results } = await q(
          "SELECT s.id,s.name,s.class,l.role FROM students s JOIN links l ON l.student_id=s.id WHERE l.user_id=?",
          u.id,
        ).all();
        return J({ role: results[0]?.role || "none", children: results });
      }
      if (p === "/api/link" && m === "POST") {
        const c = String(body.code || "")
          .trim()
          .toUpperCase();
        const s = await q("SELECT id,code FROM students WHERE code=? OR pcode=?", c, c).first();
        if (!s) return J({ error: "Invalid code" }, 404);
        const role = s.code === c ? "student" : "parent";
        const ex = await q("SELECT role FROM links WHERE user_id=?", u.id).first();
        if (ex && ex.role !== role)
          return J({ error: "This account is already a " + ex.role + " account" }, 400);
        if (role === "student" && ex)
          return J({ error: "A student account can link only one profile" }, 400);
        await q("INSERT OR IGNORE INTO links VALUES(?,?,?)", u.id, s.id, role).run();
        return J({ ok: true });
      }
      let mm;
      if ((mm = p.match(/^\/api\/child\/(\d+)$/))) {
        const id = +mm[1];
        const s = await q(
          "SELECT id,name,class,roll_no,batch,school,phone FROM students WHERE id=?",
          id,
        ).first();
        if (!s) return J({ error: "Not found" }, 404);
        const lk = u.admin
          ? { role: "admin" }
          : await q("SELECT role FROM links WHERE user_id=? AND student_id=?", u.id, id).first();
        if (!lk) return J({ error: "Forbidden" }, 403);
        const [marks, att, recent, fees, notices, pays] = await Promise.all([
          q(
            `SELECT t.id,t.name,t.subject,t.max,t.date,m.score,
             (SELECT COUNT(*)+1 FROM marks x WHERE x.test_id=t.id AND x.score>m.score) rank,
             (SELECT COUNT(*) FROM marks x WHERE x.test_id=t.id) total
             FROM marks m JOIN tests t ON t.id=m.test_id WHERE m.student_id=? ORDER BY t.date`,
            id,
          ).all(),
          q(
            "SELECT COALESCE(SUM(present),0) p,COUNT(*) n FROM attendance WHERE student_id=?",
            id,
          ).first(),
          q(
            "SELECT date,present FROM attendance WHERE student_id=? ORDER BY date DESC LIMIT 14",
            id,
          ).all(),
          q(
            "SELECT f.*,COALESCE((SELECT SUM(amount) FROM payments WHERE fee_id=f.id),0) paid FROM fees f WHERE student_id=? ORDER BY due",
            id,
          ).all(),
          q(
            "SELECT title,body,created FROM notices WHERE (?='admin' OR aud='all' OR aud=?) AND ((student_id IS NULL AND (class IS NULL OR class=?)) OR student_id=?) ORDER BY id DESC LIMIT 10",
            lk.role,
            lk.role,
            s.class,
            id,
          ).all(),
          q(
            "SELECT p.* FROM payments p JOIN fees f ON f.id=p.fee_id WHERE f.student_id=? ORDER BY p.id",
            id,
          ).all(),
        ]);
        const ov = await q(
          "WITH a AS (SELECT s.id, AVG(100.0*m.score/t.max) av FROM students s JOIN marks m ON m.student_id=s.id JOIN tests t ON t.id=m.test_id WHERE s.class=? GROUP BY s.id) SELECT (SELECT COUNT(*)+1 FROM a WHERE av > (SELECT av FROM a WHERE id=?)) rank,(SELECT COUNT(*) FROM a) total,(SELECT av FROM a WHERE id=?) avg",
          s.class,
          id,
          id,
        ).first();
        return J({
          student: s,
          overall: ov && ov.avg != null ? ov : null,
          marks: marks.results,
          attendance: { present: att.p, total: att.n, recent: recent.results },
          role: lk.role,
          fees: lk.role === "student" ? [] : fees.results,
          payments: lk.role === "student" ? [] : pays.results,
          notices: notices.results,
        });
      }
      if ((mm = p.match(/^\/api\/profile\/(\d+)$/)) && m === "POST") {
        const id = +mm[1];
        if (
          !u.admin &&
          !(await q("SELECT 1 x FROM links WHERE user_id=? AND student_id=?", u.id, id).first())
        )
          return J({ error: "Forbidden" }, 403);
        await q(
          "UPDATE students SET school=?,phone=? WHERE id=?",
          String(body.school || "")
            .trim()
            .slice(0, 100),
          String(body.phone || "")
            .trim()
            .slice(0, 20),
          id,
        ).run();
        return J({ ok: true });
      }
      if (!p.startsWith("/api/admin/")) return J({ error: "Not found" }, 404);
      if (!u.admin) return J({ error: "Forbidden" }, 403);
      if (p === "/api/admin/students" && m === "GET")
        return J(
          (
            await q(
              "SELECT id,name,class,roll_no,batch,school,phone,code,pcode,(SELECT COUNT(*) FROM links WHERE student_id=students.id AND role='student') sl,(SELECT COUNT(*) FROM links WHERE student_id=students.id AND role='parent') pl FROM students ORDER BY class,roll_no",
            ).all()
          ).results,
        );
      if (p === "/api/admin/students" && m === "POST") {
        const cl = num(body.class);
        if (![7, 8, 9, 10].includes(cl)) return J({ error: "Class must be 7, 8, 9 or 10" }, 400);
        if (!String(body.name || "").trim()) return J({ error: "Student name is required" }, 400);
        const roll = body.roll
          ? num(body.roll)
          : (await q("SELECT COALESCE(MAX(roll_no),0)+1 r FROM students WHERE class=?", cl).first())
              .r;
        if (!(roll >= 1)) return J({ error: "Roll no must be 1 or more" }, 400);
        if (await q("SELECT 1 x FROM students WHERE class=? AND roll_no=?", cl, roll).first())
          return J({ error: `Roll no ${roll} is already used in Class ${cl}` }, 400);
        const c = code(),
          pc = code();
        await q(
          "INSERT INTO students(name,class,roll_no,batch,school,phone,code,pcode) VALUES(?,?,?,?,?,?,?,?)",
          String(body.name).trim(),
          cl,
          roll,
          String(body.batch || "")
            .trim()
            .slice(0, 40),
          String(body.school || "")
            .trim()
            .slice(0, 100),
          String(body.phone || "")
            .trim()
            .slice(0, 20),
          c,
          pc,
        ).run();
        return J({ ok: true, code: c, pcode: pc, roll });
      }
      if (p === "/api/admin/tests" && m === "POST") {
        const r = await q(
          "INSERT INTO tests(class,name,subject,max,date) VALUES(?,?,?,?,?)",
          num(body.class),
          body.name,
          body.subject,
          num(body.max, 100),
          body.date,
        ).run();
        const tid = r.meta.last_row_id;
        const st = Object.entries(body.scores || {})
          .filter(([, v]) => v !== "" && v != null)
          .map(([sid, v]) => q("INSERT OR REPLACE INTO marks VALUES(?,?,?)", tid, +sid, num(v)));
        if (st.length) await db.batch(st);
        return J({ ok: true, saved: st.length });
      }
      if (p === "/api/admin/attendance" && m === "POST") {
        const { results } = await q("SELECT id FROM students WHERE class=?", num(body.class)).all();
        const ab = new Set((body.absent || []).map(Number));
        await db.batch(
          results.map((s) =>
            q(
              "INSERT OR REPLACE INTO attendance VALUES(?,?,?)",
              s.id,
              body.date,
              ab.has(s.id) ? 0 : 1,
            ),
          ),
        );
        return J({ ok: true });
      }
      if (p === "/api/admin/fees" && m === "POST") {
        await q(
          "INSERT INTO fees(student_id,title,amount,due) VALUES(?,?,?,?)",
          num(body.student_id),
          body.title,
          num(body.amount),
          body.due,
        ).run();
        return J({ ok: true });
      }
      if ((mm = p.match(/^\/api\/admin\/fees\/(\d+)\/pay$/)) && m === "POST") {
        const f = await q(
          "SELECT amount,COALESCE((SELECT SUM(amount) FROM payments WHERE fee_id=fees.id),0) paid FROM fees WHERE id=?",
          +mm[1],
        ).first();
        if (!f) return J({ error: "Not found" }, 404);
        const bal = f.amount - f.paid,
          amt = body.amount === undefined || body.amount === "" ? bal : num(body.amount);
        if (!(amt > 0) || amt > bal)
          return J({ error: "Enter an amount between 1 and the balance (Rs " + bal + ")" }, 400);
        const d = /^\d{4}-\d{2}-\d{2}$/.test(body.date || "")
          ? body.date
          : new Date().toISOString().slice(0, 10);
        const mode =
          MODES.find(
            (x) =>
              x.toLowerCase() ===
              String(body.mode || "")
                .trim()
                .toLowerCase(),
          ) || "Cash";
        const r = await q(
          "INSERT INTO payments(fee_id,amount,paid_on,mode) VALUES(?,?,?,?)",
          +mm[1],
          amt,
          d,
          mode,
        ).run();
        return J({ ok: true, receipt: r.meta.last_row_id });
      }
      if ((mm = p.match(/^\/api\/admin\/payments\/(\d+)\/delete$/)) && m === "POST") {
        await q("DELETE FROM payments WHERE id=?", +mm[1]).run();
        return J({ ok: true });
      }
      if (p === "/api/admin/fees" && m === "GET") {
        const fees = (
          await q(
            "SELECT f.*,s.name,s.class,COALESCE((SELECT SUM(amount) FROM payments WHERE fee_id=f.id),0) paid FROM fees f JOIN students s ON s.id=f.student_id ORDER BY (f.amount-COALESCE((SELECT SUM(amount) FROM payments WHERE fee_id=f.id),0))<=0,f.due",
          ).all()
        ).results;
        const payments = (await q("SELECT * FROM payments ORDER BY id").all()).results;
        return J({ fees, payments });
      }
      if (p === "/api/admin/notices" && m === "POST") {
        const sid = body.student_id ? num(body.student_id) : null,
          aud = ["all", "parent", "student"].includes(body.aud) ? body.aud : "all";
        if (sid && !(await q("SELECT 1 x FROM students WHERE id=?", sid).first()))
          return J({ error: "Student not found" }, 404);
        if (!body.title || !body.body) return J({ error: "Title and message are required" }, 400);
        await q(
          "INSERT INTO notices(class,student_id,aud,title,body) VALUES(?,?,?,?,?)",
          sid ? null : body.class ? num(body.class) : null,
          sid,
          aud,
          body.title,
          body.body,
        ).run();
        return J({ ok: true });
      }
      if (
        (mm = p.match(/^\/api\/admin\/students\/(\d+)\/(update|delete|newcode)$/)) &&
        m === "POST"
      ) {
        const id = +mm[1];
        if (mm[2] === "update") {
          const cl = num(body.class),
            roll = num(body.roll);
          if (![7, 8, 9, 10].includes(cl)) return J({ error: "Class must be 7, 8, 9 or 10" }, 400);
          if (!String(body.name || "").trim()) return J({ error: "Student name is required" }, 400);
          if (!(roll >= 1)) return J({ error: "Roll no must be 1 or more" }, 400);
          if (
            await q(
              "SELECT 1 x FROM students WHERE class=? AND roll_no=? AND id<>?",
              cl,
              roll,
              id,
            ).first()
          )
            return J({ error: `Roll no ${roll} is already used in Class ${cl}` }, 400);
          await q(
            "UPDATE students SET name=?,class=?,roll_no=?,batch=?,school=?,phone=? WHERE id=?",
            String(body.name).trim(),
            cl,
            roll,
            String(body.batch || "")
              .trim()
              .slice(0, 40),
            String(body.school || "")
              .trim()
              .slice(0, 100),
            String(body.phone || "")
              .trim()
              .slice(0, 20),
            id,
          ).run();
        } else if (mm[2] === "newcode") {
          const c = code(),
            pc = code();
          await db.batch([
            q("UPDATE students SET code=?,pcode=? WHERE id=?", c, pc, id),
            q("DELETE FROM links WHERE student_id=?", id),
          ]);
          return J({ ok: true, code: c, pcode: pc });
        } else
          await db.batch(
            [
              q(
                "DELETE FROM payments WHERE fee_id IN (SELECT id FROM fees WHERE student_id=?)",
                id,
              ),
            ].concat(
              ["marks", "attendance", "fees", "links"]
                .map((t) => q(`DELETE FROM ${t} WHERE student_id=?`, id))
                .concat(q("DELETE FROM students WHERE id=?", id)),
            ),
          );
        return J({ ok: true });
      }
      if (p === "/api/admin/tests" && m === "GET")
        return J(
          (
            await q(
              "SELECT t.*,(SELECT COUNT(*) FROM marks WHERE test_id=t.id) n FROM tests t ORDER BY date DESC,id DESC LIMIT 50",
            ).all()
          ).results,
        );
      if ((mm = p.match(/^\/api\/admin\/(tests|notices|fees)\/(\d+)\/delete$/)) && m === "POST") {
        const id = +mm[2];
        if (mm[1] === "tests")
          await db.batch([
            q("DELETE FROM marks WHERE test_id=?", id),
            q("DELETE FROM tests WHERE id=?", id),
          ]);
        else if (mm[1] === "fees")
          await db.batch([
            q("DELETE FROM payments WHERE fee_id=?", id),
            q("DELETE FROM fees WHERE id=?", id),
          ]);
        else await q(`DELETE FROM ${mm[1]} WHERE id=?`, id).run();
        return J({ ok: true });
      }
      if (p === "/api/admin/notices" && m === "GET")
        return J(
          (
            await q(
              "SELECT n.*,s.name sname,s.class sclass FROM notices n LEFT JOIN students s ON s.id=n.student_id ORDER BY n.id DESC LIMIT 50",
            ).all()
          ).results,
        );
      return J({ error: "Not found" }, 404);
    } catch (e) {
      return J({ error: "Server error", detail: String(e.message || e) }, 500);
    }
  },
};

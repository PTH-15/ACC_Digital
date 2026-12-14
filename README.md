# ACC Digital

    acc/
      frontend/
        index.html   the page skeleton (header and an empty area)
        style.css    all colours, layout and phone/desktop sizing
        app.js       all screens: login, admin, student, parent, receipt
      backend/
        src/worker.js   the server: login check, roles, all /api routes
        schema.sql      database tables
        wrangler.jsonc  settings (database id, Clerk public key, admin ids)
        .dev.vars       local secrets (never uploaded when you deploy)

## How login works
1. First time: sign up, then enter your code once. Students use the student code, parents the parent code.
2. Every later visit: just log in. The link is saved in the database.
Security: Clerk gives the browser a signed JWT token. The backend checks it on every request
(src/worker.js, function `auth`) and then checks the role (admin, student, parent) before returning data.

## Upgrading an existing database
New columns (roll no, batch, school, phone, payment mode, notice targets) are added automatically the first time the new server runs. Your data is kept.
Only if your database is older than Class 7 support: run `npm run db:migrate` ONCE, before starting the newest version.

## Run on your computer
    npm install
    npm run db:reset      (first time, or whenever tables change; wipes local test data)
    npm run dev
Open http://localhost:8787. The dropdown switches between fake users: admin, student1, parent1, parent2.

## Real login locally (optional)
In backend/.dev.vars delete the DEV_AUTH line and fill in the three Clerk values.

## Put it online (then you never need VS Code to keep it running)
1. clerk.com: create an application. Copy the publishable key (pk_...) and secret key (sk_...).
2. cloudflare.com: create a free account, then in the project folder run:
       cd backend
       npx wrangler login
       npx wrangler d1 create acc-db
   Paste the printed database_id into backend/wrangler.jsonc.
3. cd .. then run: npm run db:remote
4. In backend/wrangler.jsonc fill vars: CLERK_PUBLISHABLE_KEY, ALLOWED_ORIGINS (use your site URL after step 6).
5. cd backend and run: npx wrangler secret put CLERK_SECRET_KEY   (paste the sk_ key)
6. cd .. then run: npm run deploy. It prints your site URL (https://acc-digital.<name>.workers.dev).
7. Open the site, sign up with your own account, then copy your user id from the Clerk dashboard (Users)
   into ADMIN_USER_IDS in wrangler.jsonc, put the site URL into ALLOWED_ORIGINS, and run npm run deploy again.
8. In Clerk, add the site URL as an allowed origin if it asks.
To update the site later: edit files, then npm run deploy.

# Turning on online accounts

The code is ready but switched off. While `js/config.js` is blank, notes stay in the browser.

**Wait before switching this on for your real notes.** Once it's on, the app shows only online notes. Notes already in your browser aren't deleted, but they stay hidden until the import tool (Unit 0e) is built. Export a backup from the Campaigns page first.

1. Create a free project at supabase.com. Pick a US West region.
2. Open **SQL Editor**, paste in `supabase/migrations/0001_core_tables.sql`, and run it once.
3. In the **Authentication** settings:
   - Keep email confirmation **on**. Invites depend on it.
   - Set the minimum password length to 8.
   - Set the site URL to your site's address.
   - Add your `/pages/login.html` and `/pages/reset-password.html` addresses to the allowed redirect URLs.
4. Copy the project URL and the **anon / publishable** key into `js/config.js`. Never use the `service_role` or secret key.
5. Sign up with two test accounts and check that neither can see the other's campaigns.

To switch back, blank out both values in `js/config.js`.

`_headers` sets the security headers on Cloudflare Pages. Use `dnd-notetaker` as the output folder so Cloudflare finds it.

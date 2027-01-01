// Supabase settings. While these are blank, the app saves notes in this
// browser only (localStorage) and hides everything to do with accounts.
// To turn on online accounts, follow supabase/SETUP.md.
//
// Both values are safe to publish: the database's own rules (Row Level
// Security) protect the data. NEVER put a "secret" or "service_role" key here,
// because those skip the rules.
const SUPABASE_URL = "";
const SUPABASE_ANON_KEY = ""; // also called the "publishable" key

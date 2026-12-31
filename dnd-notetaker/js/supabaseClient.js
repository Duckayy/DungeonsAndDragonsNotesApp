// Connects to Supabase. Needs js/config.js first. The library is only
// downloaded when config.js is filled in, so offline-only use stays offline.

// Exact version plus a fingerprint ("integrity"): if the file on the CDN were
// ever changed, the browser would refuse to run it. Update both together.
const SUPABASE_SDK_URL = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/dist/umd/supabase.js";
const SUPABASE_SDK_INTEGRITY = "sha384-8iyj9fdzaHyaEbnrpV+/XO7DfQDpyCLUCXjvf8ZUSCdo2V6Tl2aFEkgp+PKsaN+p";

// True when the app should save notes online instead of in this browser.
function isCloudEnabled(){
    return SUPABASE_URL !== "" && SUPABASE_ANON_KEY !== "";
}

// Catches the most dangerous setup mistake: pasting the all-access key.
function isSecretKey(key){
    if (key.startsWith("sb_secret_")) return true;
    try {
        // Older keys are JWTs: three parts split by dots, the middle one is JSON.
        const payload = key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
        return JSON.parse(atob(payload)).role === "service_role";
    } catch (error) {
        return false; // not a JWT
    }
}

let supabaseClientPromise = null;

// Returns the one shared client. Saving the promise (not the finished client)
// means several callers at once still only cause one download.
function getSupabaseClient(){
    if (!supabaseClientPromise){
        supabaseClientPromise = createSupabaseClient();
        // If it failed (say, no internet), let the next call try again.
        supabaseClientPromise.catch(() => { supabaseClientPromise = null; });
    }
    return supabaseClientPromise;
}

async function createSupabaseClient(){
    if (isSecretKey(SUPABASE_ANON_KEY)){
        throw new Error("js/config.js contains a secret key. Replace it with the anon/publishable key.");
    }
    await loadSupabaseSdk();
    return window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
}

function loadSupabaseSdk(){
    return new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = SUPABASE_SDK_URL;
        script.integrity = SUPABASE_SDK_INTEGRITY;
        script.crossOrigin = "anonymous"; // required for the integrity check
        script.onload = resolve;
        script.onerror = () => reject(new Error("Couldn't reach the server. Check your connection."));
        document.head.appendChild(script);
    });
}

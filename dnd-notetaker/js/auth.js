// Accounts: sign up, log in, log out, reset password.
// Needs js/config.js and js/supabaseClient.js first.
//
// Supabase returns { data, error } instead of throwing. These functions throw,
// so a caller can't forget to check and carry on as if it worked.

// Full address of one of our pages, for the links in Supabase's emails.
function authPageUrl(page){
    return new URL(pagesPrefix() + page, window.location.href).href;
}

// Returns true if the user must confirm their email before logging in.
async function signUp(email, password){
    const client = await getSupabaseClient();
    const { data, error } = await client.auth.signUp({
        email, password,
        options: { emailRedirectTo: authPageUrl("login.html") }
    });
    if (error) throw new Error("Couldn't create the account. Use a password with at least 8 characters, or try again later.");
    return data.session === null;
}

async function logIn(email, password){
    const client = await getSupabaseClient();
    const { error } = await client.auth.signInWithPassword({ email, password });
    // One message for every cause, so nobody can test which emails have accounts.
    if (error) throw new Error("Couldn't log in. Check your email and password, and that you've confirmed your email.");
    await acceptPendingInvites();
}

// Joins any campaigns this email was invited to. The database does the
// matching. Failing here shouldn't stop someone from logging in.
async function acceptPendingInvites(){
    const client = await getSupabaseClient();
    const { error } = await client.rpc("accept_pending_invites");
    if (error) console.error("Couldn't accept invites:", error.message);
}

async function logOut(){
    const client = await getSupabaseClient();
    const { error } = await client.auth.signOut({ scope: "local" }); // this device only
    if (error) throw new Error("Couldn't log out. Try again.");
}

async function sendPasswordReset(email){
    const client = await getSupabaseClient();
    const { error } = await client.auth.resetPasswordForEmail(email, {
        redirectTo: authPageUrl("reset-password.html")
    });
    if (error) throw new Error("Couldn't send the email. Wait a minute and try again.");
}

async function updatePassword(password){
    const client = await getSupabaseClient();
    const { error } = await client.auth.updateUser({ password });
    if (error) throw new Error("Couldn't change the password. Use at least 8 characters that differ from the old one.");
}

// The logged-in user, or null. This reads the saved login, so it's only for
// deciding what to show. The database checks the real login on every request.
async function getCurrentUser(){
    if (!isCloudEnabled()) return null;
    const client = await getSupabaseClient();
    const { data } = await client.auth.getSession();
    return data.session ? data.session.user : null;
}

// Sends logged-out visitors to the login page.
async function requireLogin(){
    if (await getCurrentUser()) return;
    window.location.href = pagesPrefix() + "login.html";
    // The page is about to change. A promise that never finishes stops the
    // calling code here, instead of letting it fail without a user.
    await new Promise(() => {});
}

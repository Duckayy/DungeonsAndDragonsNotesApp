// Runs the forms on login.html, signup.html and reset-password.html.

function showAuthMessage(message){
    document.getElementById("auth-message").textContent = message;
}

// Shared form handling: stop the page reload, block double submits, and show
// errors. "action" does the real work with the typed email and password.
function handleAuthForm(form, action){
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const button = form.querySelector("button[type=submit]");
        button.disabled = true;
        showAuthMessage("");
        try {
            const fields = new FormData(form);
            await action((fields.get("email") || "").trim(), fields.get("password"));
        } catch (error) {
            showAuthMessage(error.message);
        } finally {
            button.disabled = false;
        }
    });
}

window.addEventListener("load", async function(){
    const forms = document.querySelectorAll(".auth-form");

    if (!isCloudEnabled()){
        forms.forEach(form => { form.hidden = true; });
        showAuthMessage("Online accounts aren't set up yet. Your notes are saved in this browser.");
        return;
    }

    const loginForm = document.getElementById("login-form");
    if (loginForm) handleAuthForm(loginForm, async (email, password) => {
        await logIn(email, password);
        window.location.href = "campaigns.html";
    });

    const signupForm = document.getElementById("signup-form");
    if (signupForm) handleAuthForm(signupForm, async (email, password) => {
        const needsConfirmation = await signUp(email, password);
        if (needsConfirmation){
            signupForm.hidden = true;
            showAuthMessage("Check your email for a link to finish creating your account.");
        } else {
            window.location.href = "campaigns.html";
        }
    });

    const requestForm = document.getElementById("reset-request-form");
    const passwordForm = document.getElementById("new-password-form");
    if (requestForm && passwordForm){
        handleAuthForm(requestForm, async (email) => {
            await sendPasswordReset(email);
            showAuthMessage("If that email has an account, a reset link is on its way.");
        });
        handleAuthForm(passwordForm, async (email, password) => {
            await updatePassword(password);
            window.location.href = "campaigns.html";
        });

        // The emailed link logs the user in, so being logged in here means
        // they're ready to choose a new password.
        try {
            const user = await getCurrentUser();
            requestForm.hidden = user !== null;
            passwordForm.hidden = user === null;
        } catch (error) {
            showAuthMessage(error.message);
        }
    }
});

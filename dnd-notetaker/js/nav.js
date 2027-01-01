// Adds "Log in", or the user's email and "Log out", to the nav bar.
// Does nothing while online accounts are turned off.
async function showAccountLinks(){
    const nav = document.querySelector("nav");
    if (!nav || !isCloudEnabled()) return;

    const area = document.createElement("span");
    area.className = "nav-account";
    nav.appendChild(area);

    const user = await getCurrentUser();
    if (!user){
        area.innerHTML = `<a href="${pagesPrefix()}login.html">Log in</a>`;
        return;
    }

    area.innerHTML = `<span>${escapeHtml(user.email)}</span> <button type="button" id="logout-btn">Log out</button>`;
    area.querySelector("#logout-btn").addEventListener("click", async () => {
        try {
            // Save anything still waiting in the side panel while we're logged in.
            if (typeof SessionPanel !== "undefined") await SessionPanel._flushAll();
            await logOut();
            window.location.href = pagesPrefix() + "login.html";
        } catch (error) {
            area.querySelector("span").textContent = "Couldn't save or log out. Try again.";
        }
    });
}

window.addEventListener("load", () => {
    showAccountLinks().catch(error => console.error("Couldn't check login:", error.message));
});

// Scopes the Dashboard/Sessions/World/Maps/Characters nav links to the current campaign
// (?campaign=<id>) and shows a breadcrumb with the campaign name, linking
// back to the campaign list. Does nothing if no campaign is in the URL.
window.addEventListener("load", async function(){
    const campaignId = getCampaignIdFromUrl();
    if (!campaignId) return;

    const scopedPages = ["dashboard.html", "sessions.html", "world.html", "maps.html", "characters.html"];
    document.querySelectorAll("nav a").forEach(link => {
        const href = link.getAttribute("href");
        if (!href || !scopedPages.some(page => href.endsWith(page))) return;

        const separator = href.includes("?") ? "&" : "?";
        link.setAttribute("href", href + separator + "campaign=" + campaignId);
    });

    const breadcrumb = document.getElementById("nav-breadcrumb");
    const campaign = await loadItem(campaignId);
    if (breadcrumb && campaign){
        breadcrumb.innerHTML = ` &raquo; <a href="${pagesPrefix()}campaigns.html">${escapeHtml(campaign.name)}</a>`;
    }
});

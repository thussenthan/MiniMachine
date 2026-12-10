// --- theme.js --- applies the Theme setting (system / light / dark).
// Loaded in <head> so the right colors are in place before first paint.
// "system" leaves data-theme unset and theme.css follows the OS setting.
(function () {
    const root = document.documentElement;
    function apply(theme) {
        if (theme === "light" || theme === "dark") root.dataset.theme = theme;
        else delete root.dataset.theme;
        try {
            localStorage.setItem("mm-theme", theme || "system");
        } catch (e) {
            /* storage unavailable */
        }
    }
    // localStorage is synchronous: no flash of the wrong theme on open.
    try {
        apply(localStorage.getItem("mm-theme"));
    } catch (e) {
        /* storage unavailable */
    }
    if (globalThis.chrome && chrome.storage) {
        chrome.storage.local.get("settings", (x) => apply(((x && x.settings) || {}).theme));
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === "local" && changes.settings) apply((changes.settings.newValue || {}).theme);
        });
    }
    globalThis.MMTheme = { apply };
})();

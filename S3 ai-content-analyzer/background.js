// Clicking the toolbar icon opens the side panel. All other work happens in the panel.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

// Keep the saved Gemini key out of reach of scripts that run on web pages.
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }).catch(console.error);

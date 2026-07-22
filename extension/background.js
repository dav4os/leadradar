// Открывать side panel по клику на иконку расширения
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

// Сообщения сканера (content script) доходят до side panel напрямую через
// chrome.runtime.sendMessage — ретрансляция не нужна (она дублировала события).

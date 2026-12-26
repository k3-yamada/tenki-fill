'use strict';
// openPanelOnActionClick: true だと activeTab 権限が付与されないため、
// onClicked から sidePanel.open を呼んで対象タブへのアクセス権を得る。
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: false })
  .catch(function (err) { console.error(err); });

chrome.action.onClicked.addListener(function (tab) {
  if (!tab || typeof tab.windowId !== 'number') return;
  chrome.sidePanel
    .open({ windowId: tab.windowId })
    .catch(function (err) { console.error(err); });
});

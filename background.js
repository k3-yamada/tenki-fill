'use strict';
// ツールバーのアイコンクリックでサイドパネルを開く
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch(function (err) { console.error(err); });

// Applies the saved backdrop before the app's first paint, so the default doesn't flash,
// and points the tab and home-screen icons at that backdrop's colours (iOS keeps whichever
// icon the page names when it is added to the home screen).
// (A file rather than an inline script: the Content-Security-Policy allows only 'self'.)
(function () {
  var mid = { sand: '#6a5a4a', clay: '#775649', sage: '#4a644e', ocean: '#476073', plum: '#745467', charcoal: '#32373e' };
  var bg = null;
  try {
    bg = localStorage.getItem('listd-background');
  } catch (e) {}
  if (!mid[bg] || !Object.prototype.hasOwnProperty.call(mid, bg)) bg = 'ocean';
  document.documentElement.setAttribute('data-background', bg);
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', mid[bg]);
  var touch = document.querySelector('link[rel="apple-touch-icon"]');
  if (touch) touch.setAttribute('href', '/icons/apple-touch-icon-' + bg + '.png');
  var tab = document.querySelector('link[rel="icon"]');
  if (tab) tab.setAttribute('href', '/icons/icon-' + bg + '.svg');
})();

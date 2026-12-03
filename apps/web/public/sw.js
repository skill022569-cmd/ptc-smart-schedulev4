// Lets the site be installed as an app (desktop / phone). It does not cache anything: every request goes
// to the network as usual, so the installed app always shows the current timetable.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});

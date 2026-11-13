/* Settings for this copy of the app. The setup script (setup/setup.sh or setup.ps1) fills in the reminder key;
   nothing else needs changing. Also read by .github/reminders/remind.mjs. */
window.LEDGER_CONFIG = {
  appName: 'Family Finances Tracker',
  brandHtml: 'Family <em>Finances</em> Tracker', // the title in the header; <em> is shown in the accent colour
  // Public half of the phone-reminder key pair. The private half is the VAPID_PRIVATE_KEY repo secret.
  // Blank = phone notifications are switched off (the calendar reminder still works).
  vapidPublicKey: 'BLjRAa5jJNdhKMmomyO8sVOrT9Iy9YjStw82_nPNpfeGYhrAD4zdTN35cIdiN8WcjrE_II0HlgX9iMhyt7ssKOE',
  // Leave blank on GitHub Pages: the app reads the owner and repo from its own address
  // (<owner>.github.io/<repo>/). Only fill these in if you host it somewhere else.
  owner: '',
  repo: '',
  // Optional: more than one household in the same copy (e.g. you and your parents). Each gets its own encrypted
  // file, its own PIN and a chooser at sign-in. The first one listed keeps ledger.json and the phone reminders;
  // the others use ledger-<id>.json. Leave this out for a single household.
  // households: [{ id: 'main', name: 'Alex & Sam' }, { id: 'parents', name: 'Pat & Chris' }],
};

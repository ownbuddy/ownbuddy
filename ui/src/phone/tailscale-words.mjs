// The words of the set-up pages that depend on Tailscale (specs/iphone.md, "Set up" and task 12, D and E).
// The three addresses are the only outside pages: plain links a person clicks, never loaded by Ownbuddy.
const DOWNLOAD = ['https://tailscale.com/download/mac', 'Get Tailscale for this Mac'];
const MACHINES = ['https://login.tailscale.com/admin/machines', 'Open Machines in Tailscale'];
const DNS = ['https://login.tailscale.com/admin/dns', 'Open DNS in Tailscale'];

// Funnel and other sharing are set up by command: no button is named that may not be there.
const TERMINAL = 'If you turned it on in Terminal, turn it off there the same way.';

// step: the second part of "Set up". failures[code]: [first words, the rest, link or nothing].
export const WORDS = {
  step: {
    title: 'Connect your Mac and iPhone',
    text: 'This uses Tailscale, a free program from another company. It makes a private, locked path between your own devices.',
    steps: [
      'Install Tailscale on this Mac from tailscale.com. Choose the Standalone version.',
      'Install Tailscale on your iPhone from the App Store.',
      'Sign in on both with the same account.',
      'In Tailscale on the web, turn on HTTPS certificates. This lets your iPhone check that it is really talking to your Mac.',
    ],
    note: 'The Tailscale company learns your sign-in email and the names of your devices.',
    warning: ['Your Mac\'s name becomes public.', 'It goes on a public list of certificates. If the name holds your own name, change it first. Ownbuddy shows you the name and asks before it goes on.'],
    links: [DOWNLOAD, DNS],
  },
  // The question before anything is public.
  name: {
    first: 'This name becomes public.',
    lead: 'Your iPhone will open this address:',
    after: 'It goes on a public list of certificates and cannot be taken off again. Your files do not.',
    change: 'If it holds your own name, change it first. In Tailscale on the web, open Machines, press the menu beside this Mac and choose Edit machine name. Then press Look again. A name like home-mac is a good one.',
    network: 'The last part is the name of your Tailscale network. It cannot be freely chosen.',
    link: MACHINES,
  },
  failures: {
    missing: ['Tailscale is not on this Mac yet.', 'Install it from tailscale.com, sign in, then press Check again.', DOWNLOAD],
    'signed-out': ['Tailscale is signed out.', 'Open Tailscale from the top of your screen and sign in. Then press Check again.'],
    off: ['Tailscale is switched off.', 'Open Tailscale and switch it on. Then press Check again.'],
    'no-certificate': ['One setting is missing.', 'In Tailscale on the web, open DNS. Turn on MagicDNS if it is off, then press Enable HTTPS. Then press Check again.', DNS],
    public: ['Funnel is on for something on this Mac.', `That is open to the whole internet, and Ownbuddy does not allow it. Turn Funnel off, then press Check again. ${TERMINAL}`],
    old: ['Tailscale is too old.', 'Update it on this Mac, then press Check again.'],
    other: ['Tailscale already shares something else from this Mac.', `Ownbuddy does not change that. Turn off the other sharing, then press Check again. ${TERMINAL}`],
    renamed: ['Your Mac has a new name in Tailscale.', 'Your iPhone still looks for the old one. Press Check again to use the new name. Then connect your phones again.'],
  },
  offNote: 'You can also switch off Tailscale if you use it for nothing else.',
};

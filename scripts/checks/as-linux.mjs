// Loaded first into the app's test processes of the GitHub-like run: GitHub runs Linux, the owner has a Mac.
// A page or a button that is only there on a Mac then fails here too, before the pull request is opened.
// Only what a test reads from process.platform changes; the programs it starts are still the Mac's.
Object.defineProperty(process, 'platform', { value: 'linux' });

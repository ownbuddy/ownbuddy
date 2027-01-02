// What a program started by the app needs on Linux only.
// Through these it finds the screen. Without them the window that fills a form, or waits for a sign in, cannot open.
const SCREEN = ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR'];

export const linuxEnv = (hostEnv) => Object.fromEntries(SCREEN.filter((k) => hostEnv[k]).map((k) => [k, hostEnv[k]]));

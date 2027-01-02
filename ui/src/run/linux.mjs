// What the form helper needs on Linux only: through these it finds the screen. Without them the window that fills a form,
// or waits for a sign in, cannot open. Given to that one script, never to an AI program.
const SCREEN = ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR'];

export const screenEnv = (key, hostEnv = process.env, platform = process.platform) => Object.fromEntries(
  platform === 'linux' && key === 'applyHelper' ? SCREEN.filter((k) => hostEnv[k]).map((k) => [k, hostEnv[k]]) : []);

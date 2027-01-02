// The connection the app is shipped with (specs/iphone.md, design of task 12, G): Tailscale, on the Mac only. Windows
// and Linux get none, so they have no card, no page and no door. Making it runs nothing.
// OWNBUDDY_PHONE=0 takes it away (tests start servers with it); nothing here can switch it on elsewhere.
import { createTailscale } from './tailscale.mjs';

export function shippedPhone(platform = process.platform, env = process.env) {
  return platform === 'darwin' && env.OWNBUDDY_PHONE !== '0' ? { connection: createTailscale() } : undefined;
}

// "Check now" of Check everything works. It only reads, so there is no confirm page. The check is started and not waited
// for: the page shows it running. A second press joins the one that runs.
const PAGE = '/settings/check';

export const actions = {
  'check-run': {
    direct: true,
    validate: () => ({ args: {} }),
    async runDirect(_args, ctx) {
      ctx.health?.check();
      return { redirect: `${PAGE}#result` };
    },
  },
};

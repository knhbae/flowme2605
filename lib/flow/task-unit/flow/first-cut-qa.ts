/**
 * 첫 판 QA (총괄 12/12): a build made with NEXT_PUBLIC_FLOWME_FIRST_CUT_QA=on turns every 첫 판 switch on at once
 * (FOLLOW_MY_DATE, FLOW_FOLLOW_COUNT, LINK_SAME_ADDRESS, FLOW_MAKER_HIDE, the 후기 write and public switches, PASTE_SPLIT_AI
 * with its fake when no server key is set), for the synthetic memory backend on a QA port. Next writes the value into the build, server and browser
 * alike. Unset, or any other value — every real build — and each switch is false, as before.
 *
 * Never in operation: the value is ignored on Vercel or a production stage. next.config.ts decides that where the build runs
 * (FLOWME_FIRST_CUT_QA_DENY, written into server and browser code alike); the server also checks its own environment.
 */
export type FirstCutQaEnv = {
  NEXT_PUBLIC_FLOWME_FIRST_CUT_QA?: string; FLOWME_FIRST_CUT_QA_DENY?: string;
  VERCEL?: string; VERCEL_ENV?: string; NEXT_PUBLIC_VERCEL_ENV?: string; FLOWME_ALPHA_STAGE?: string;
};
export function firstCutQaAllowed(env: FirstCutQaEnv): boolean {
  if (env.NEXT_PUBLIC_FLOWME_FIRST_CUT_QA !== 'on') return false;
  return !env.FLOWME_FIRST_CUT_QA_DENY && !env.VERCEL && !env.VERCEL_ENV && !env.NEXT_PUBLIC_VERCEL_ENV && env.FLOWME_ALPHA_STAGE !== 'production';
}
// Each name spelled out: Next only writes in process.env.NAME as written.
export const FIRST_CUT_QA: boolean = firstCutQaAllowed({
  NEXT_PUBLIC_FLOWME_FIRST_CUT_QA: process.env.NEXT_PUBLIC_FLOWME_FIRST_CUT_QA,
  FLOWME_FIRST_CUT_QA_DENY: process.env.FLOWME_FIRST_CUT_QA_DENY,
  VERCEL: process.env.VERCEL,
  VERCEL_ENV: process.env.VERCEL_ENV,
  NEXT_PUBLIC_VERCEL_ENV: process.env.NEXT_PUBLIC_VERCEL_ENV,
  FLOWME_ALPHA_STAGE: process.env.FLOWME_ALPHA_STAGE,
});

// Requires the changed-step public read function. A normal QA build still leaves it off.
export const CHANGED_STEP_QA = FIRST_CUT_QA && process.env.NEXT_PUBLIC_FLOWME_CHANGED_STEP_QA === 'on';

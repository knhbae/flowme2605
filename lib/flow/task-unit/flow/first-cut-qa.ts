/**
 * 첫 판 QA (총괄 12/12): a build made with NEXT_PUBLIC_FLOWME_FIRST_CUT_QA=on turns every 첫 판 switch on at once
 * (FOLLOW_MY_DATE, FLOW_FOLLOW_COUNT, LINK_SAME_ADDRESS, FLOW_MAKER_HIDE, the 후기 write and public switches, PASTE_SPLIT_AI
 * with its fake), for the synthetic memory backend on a QA port. Next writes the value into the build, server and browser
 * alike. Unset, or any other value — every real build — and each switch is false, as before. A deploy build never sets it.
 */
export const FIRST_CUT_QA: boolean = process.env.NEXT_PUBLIC_FLOWME_FIRST_CUT_QA === 'on';

// One entry per client. Add more clients by copying the "lxp" block.
//
// Account names must match QuickBooks exactly: either the account's own name
// ("Sezzle Clearing Account") or its full path
// ("Payment Processor Clearing Accounts:Sezzle Clearing Account") if the
// short name is used more than once.
//
// Rows are numbered 1, 2, 3... automatically in the order shown.
// Several accounts in one row: the date reported is the one ALL of them are done till.

export default {
  lxp: {
    name: 'LXP Enterprises, LLC',
    realmIdEnv: 'QB_REALM_ID_LXP',
    // Email settings below are defaults. Environment variables LXP_EMAIL_TO,
    // LXP_EMAIL_CC, LXP_EMAIL_SUBJECT, LXP_EMAIL_GREETING, LXP_EMAIL_INTRO,
    // LXP_EMAIL_CLOSING and LXP_EMAIL_SIGNATURE override them when set.
    envPrefix: 'LXP',
    accountingMethod: 'Accrual',
    lookbackDays: 90,
    reconLookbackDays: 240,
    schedule: { enabled: true },
    email: {
      to: ['admin@clubhousedrops.com'],
      cc: [],
      subject: 'LXP- Weekly Work status _{MM}.{DD}.{YYYY}',
      greeting: 'Hi Cody,',
      intro: 'Please review the tasks below:',
      closing: 'Thank you,',
      signature: 'GATP Solutions',
    },
    // DEFAULT rows only. Once someone changes them on the page ("What goes in
    // the email"), the saved choice in the database is used instead.
    // rule: "positive"   = last positive entry (clearing accounts; payouts ignored)
    //       "last"       = last entry of any kind
    //       "reconciled" = last reconciled transaction, reported as that month's end
    tasks: [
      { label: 'Sezzle Payment Clearing', rule: 'positive', accounts: ['Sezzle Clearing Account'] },
      { label: 'Bank Updation', rule: 'last', accounts: ['LXP First Citizen 8740'] },
      { label: 'Bank Reconciliation', rule: 'reconciled', accounts: ['LXP First Citizen 8579', 'LXP First Citizen 8740'] },
      { label: 'First Citizen Clearing', rule: 'positive', accounts: ['First Citizen Clearing Account'] },
      { label: 'Onyx Clearing Account', rule: 'positive', accounts: ['Onyx Clearing Account'] },
    ],
    balances: [
      { label: 'First Citizen Clearing', account: 'First Citizen Clearing Account' },
      { label: 'Sezzle', account: 'Sezzle Clearing Account' },
      { label: 'Onyx', account: 'Onyx Clearing Account' },
      { label: 'Undeposited fund', account: 'Undeposited Funds' },
    ],
  },
};

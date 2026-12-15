// One entry per client. Add more clients by copying the "lxp" block.
//
// Account names must match QuickBooks exactly: either the account's own name
// ("Sezzle Clearing Account") or its full path
// ("Payment Processor Clearing Accounts:Sezzle Clearing Account") if the
// short name is used more than once.
//
// Rows are numbered 1, 2, 3... in the order listed below.
//
// Task types:
//   lastTxnDate    -> date of the latest transaction posted to the account(s)
//                     up to today ("how far is it updated")
//                     positiveOnly: true -> only the latest POSITIVE amount counts
//                     (clearing accounts: ignore payouts to the bank)
//   lastReconciled -> latest reconciled transaction in the account(s);
//                     reconRule "monthEnd" reports the end of that month
//                     (statement end), "txnDate" reports the transaction date
// combine (for several accounts): "min" = the date all of them are done till
// (safe default), "max" = the most recent of them.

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
      signature: 'Pooja Kasera',
    },
    tasks: [
      {
        no: 1,
        label: 'Sezzle Payment Clearing',
        type: 'lastTxnDate',
        positiveOnly: true,
        accounts: ['Sezzle Clearing Account'],
      },
      {
        no: 2,
        label: 'Bank Updation',
        type: 'lastTxnDate',
        // Most activity runs through 8740, so its latest categorized
        // transaction is the "updated till" date (Banking -> Categorized tab).
        accounts: ['LXP First Citizen 8740'],
      },
      {
        no: 3,
        label: 'Bank Reconciliation',
        type: 'lastReconciled',
        reconRule: 'monthEnd',
        accounts: ['LXP First Citizen 8579', 'LXP First Citizen 8740'],
        combine: 'min',
      },
      {
        no: 4,
        label: 'First Citizen Clearing',
        type: 'lastTxnDate',
        positiveOnly: true,
        accounts: ['First Citizen Clearing Account'],
      },
    ],
    balances: [
      { label: 'First Citizen Clearing', account: 'First Citizen Clearing Account' },
      { label: 'Sezzle', account: 'Sezzle Clearing Account' },
      { label: 'Undeposited fund', account: 'Undeposited Funds' },
    ],
  },
};

// Fake QuickBooks responses shaped like the real API, using figures from the
// LXP screenshots (balance sheet + First Citizen clearing transaction report).
// Sezzle and bank-account transactions are made up for the test.

export const accounts = [
  { Id: '10', Name: 'LXP First Citizen 8579', FullyQualifiedName: 'Bank Accounts:LXP First Citizen 8579', CurrentBalance: 31582.59 },
  { Id: '11', Name: 'LXP First Citizen 8740', FullyQualifiedName: 'Bank Accounts:LXP First Citizen 8740', CurrentBalance: 27731.38 },
  { Id: '20', Name: 'First Citizen Clearing Account', FullyQualifiedName: 'Payment Processor Clearing Accounts:First Citizen Clearing Account', CurrentBalance: 0 },
  { Id: '21', Name: 'Sezzle Clearing Account', FullyQualifiedName: 'Payment Processor Clearing Accounts:Sezzle Clearing Account', CurrentBalance: 2220.16 },
  { Id: '22', Name: 'Onyx Clearing Account', FullyQualifiedName: 'Payment Processor Clearing Accounts:Onyx Clearing Account', CurrentBalance: -105632.37 },
  { Id: '30', Name: 'Undeposited Funds', FullyQualifiedName: 'Undeposited Funds', CurrentBalance: 45682.41 },
];

const acct = (id, name, amount) => ({ ColData: [{ value: name, id }, { value: amount }], type: 'Data' });

export const balanceSheet = {
  Header: { ReportName: 'BalanceSheet' },
  Columns: { Column: [{ ColTitle: '', ColType: 'Account' }, { ColTitle: 'Total', ColType: 'Money' }] },
  Rows: {
    Row: [
      {
        Header: { ColData: [{ value: 'ASSETS' }, { value: '' }] },
        Rows: {
          Row: [
            {
              Header: { ColData: [{ value: 'Bank Accounts' }, { value: '' }] },
              Rows: {
                Row: [
                  acct('10', 'LXP First Citizen 8579', '31582.59'),
                  acct('11', 'LXP First Citizen 8740', '27731.38'),
                  {
                    Header: { ColData: [{ value: 'Payment Processor Clearing Accounts', id: '19' }, { value: '' }] },
                    Rows: {
                      Row: [
                        acct('20', 'First Citizen Clearing Account', '0.00'),
                        acct('22', 'Onyx Clearing Account', '-105632.37'),
                        acct('21', 'Sezzle Clearing Account', '2220.16'),
                      ],
                    },
                    Summary: { ColData: [{ value: 'Total Payment Processor Clearing Accounts' }, { value: '-103412.21' }] },
                    type: 'Section',
                  },
                ],
              },
              Summary: { ColData: [{ value: 'Total Bank Accounts' }, { value: '-44097.83' }] },
              type: 'Section',
            },
            acct('30', 'Undeposited Funds', '45682.41'),
          ],
        },
        Summary: { ColData: [{ value: 'TOTAL ASSETS' }, { value: '1584.58' }] },
        type: 'Section',
      },
    ],
  },
};

const glColumns = {
  Column: ['tx_date', 'txn_type', 'doc_num', 'name', 'memo', 'subt_nat_amount', 'is_cleared'].map((k) => ({
    ColTitle: k,
    MetaData: [{ Name: 'ColKey', Value: k }],
  })),
};

const gl = (name, id, rows) => ({
  Header: { ReportName: 'GeneralLedger' },
  Columns: glColumns,
  Rows: {
    Row: [
      {
        Header: { ColData: [{ value: name, id }] },
        Rows: {
          Row: [
            { ColData: [{ value: 'Beginning Balance' }, {}, {}, {}, {}, { value: '' }, {}] },
            ...rows.map(([date, type, amount, cleared = '']) => ({
              ColData: [{ value: date }, { value: type }, { value: '' }, { value: '' }, { value: '' }, { value: String(amount) }, { value: cleared }],
            })),
          ],
        },
        Summary: { ColData: [{ value: `Total for ${name}` }] },
        type: 'Section',
      },
    ],
  },
});

// First Citizen clearing: rows as on the Transaction Report screenshot.
export const generalLedger = {
  20: gl('First Citizen Clearing Account', '20', [
    ['2026-11-30', 'Deposit', 8271.87],
    ['2026-12-01', 'Deposit', -8271.87],
    ['2026-12-02', 'Refund', -175.25],
    ['2026-12-03', 'Refund', -3082.04],
    ['2026-12-04', 'Refund', -110.03],
    ['2026-12-07', 'Refund', 275.77],
    ['2026-12-08', 'Refund', 123.56],
    ['2026-12-09', 'Refund', 360.93],
    ['2026-12-10', 'Expense', -199.3],
    ['2026-12-10', 'Deposit', 519.95],
  ]),
  // Sezzle: rows from the Sezzle clearing screenshot (12/07-12/11)
  21: gl('Sezzle Clearing Account', '21', [
    ['2026-12-07', 'Deposit', -570.94],
    ['2026-12-07', 'Deposit', 570.94],
    ['2026-12-08', 'Deposit', -3420.46],
    ['2026-12-08', 'Deposit', 3285.83],
    ['2026-12-09', 'Refund', -196.89],
    ['2026-12-09', 'Deposit', -11978.69],
    ['2026-12-09', 'Deposit', 849.09],
    ['2026-12-10', 'Deposit', -873.19],
    ['2026-12-10', 'Deposit', 345.42],
    ['2026-12-11', 'Deposit', -4270.8],
  ]),
  // Onyx: made-up rows; last positive entry 12/09, then a payout on 12/11
  22: gl('Onyx Clearing Account', '22', [
    ['2026-12-08', 'Deposit', 1520.4],
    ['2026-12-09', 'Deposit', 980.15],
    ['2026-12-11', 'Deposit', -2500.55],
  ]),
  10: gl('LXP First Citizen 8579', '10', [
    ['2026-10-29', 'Deposit', 500, 'R'],
    ['2026-11-20', 'Deposit', 100, 'C'],
    ['2026-12-08', 'Deposit', 50],
  ]),
  11: gl('LXP First Citizen 8740', '11', [
    ['2026-10-30', 'Expense', -40, 'R'],
    ['2026-12-10', 'Deposit', 519.95],
  ]),
};

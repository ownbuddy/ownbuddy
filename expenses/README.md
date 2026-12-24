# Expenses

Tell Claude what you spent, paste a receipt, or give a bank CSV export. The
`expenses` skill records it and answers "how much did I spend".

Everything under `data/` is personal and git-ignored.

## Files

- `{DATA}/expenses/transactions.csv`: every expense, one row each
- `{DATA}/expenses/receipts/`: receipt photos, PDFs or text
- `{DATA}/expenses/recurring.md`: rent, phone, subscriptions and other repeating bills
- `{DATA}/expenses/categories.yml`: your own categories, merchant rules and monthly budgets. The app writes it the first
  time you change a budget or a rule; until then the starter `expenses/categories.yml` in this folder is used.
- `{DATA}/expenses/settings.json`: `{ "home": "EUR" }`, the home currency for all totals, budgets and bars
- `{DATA}/expenses/owed.csv`: money owed between you and other people (see "owed.csv" below)
- `{DATA}/expenses/rates.csv`: cached ECB reference rates, `date,currency,per_eur` (units of the currency per 1 EUR)

## transactions.csv columns

`date,amount,currency,category,merchant,note,source,home_amount,home_currency,rate,rate_date`

- `amount` and `currency`: what was paid, as printed on the receipt (85.00 AED stays 85.00 AED)
- `home_amount`, `home_currency`, `rate`, `rate_date`: only for a row in another currency. `rate` means
  "1 currency = rate home currency". `rate_date` is the ECB day used (the last business day on or before the purchase
  day). An empty `rate_date` with a rate means the amount the bank charged was typed in. All four empty means the rate
  is still needed; such a row is left out of the totals until it has one.
- Amounts use a dot and at most two decimals (`12.50`, `-5`). Other columns found in the file are kept.
- `category` is a key from categories.yml (`eating_out`); empty means it waits in the review.

## Rates

The ECB euro foreign exchange reference rates are free to reuse with the ECB named as the source, and are for
information only. Only the currency codes and dates are sent to the ECB data API; never an amount or a name. The UAE
dirham (AED) and the other Gulf currencies fixed to the US dollar are converted through the dollar rate.

## recurring.md

`| Id | Name | Amount | Currency | Every | Next | Category |` with Every one of month, quarter, year, week. The older
table (Name, Amount, Currency, Day of month, Account, Notes) still reads and is rewritten in the new form on the first
change. Each bill's next date is also a line in Reminders, linked to `/expenses/bills/<id>`.

- `date`: YYYY-MM-DD
- `amount`: positive number for money spent, negative for a refund
- `source`: `manual`, `receipt`, or the bank export file name

## owed.csv

One row per event, never a balance: `date,person,amount,currency,direction,note,kind,how`.

- `person`: the id of the person in `{DATA}/people/people.md` (a new name is added there).
- `amount`: positive, two decimals; `currency`: three letters. Each currency stays separate.
- `direction`: `they_owe` (the person owes you more, or you paid them back) or `i_owe` (you owe more, or they paid you back).
- `kind`: `lend`, `borrow`, `split` (a share of a bill) or `payment`; `how`: for a payment, `bank`, `cash`, `paypal`, `upi` or `other`.

The balance with a person is the sum of `they_owe` minus the sum of `i_owe`, per currency. When you split a bill you
paid, only your own share goes to `transactions.csv` (source `split`); the others' shares go here.

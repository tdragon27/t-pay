# T Pay Group Pass and Sponsored Pass on Arc Testnet

Chain 5042002 only. Use separate test wallets and test USDC, including some for gas.
This prototype uses a trusted check-in server and has not been audited.

- [Sponsored Pass and refunds](https://explorer.testnet.arc.io/address/0x5934bb767fC6e0dc742e3Cb2F7D230c4f5595fFe)
- [Deployment receipt](https://explorer.testnet.arc.io/tx/0xe7fd023cf5160e2dc4fb9e2e7dd7a15ff1d42558a4b14baba6e0fdbdd82db53e)
- [Existing InvoiceManager](https://explorer.testnet.arc.io/address/0x4F558D1BE50c32e599527b18c459353707E04707)

## Run locally

Group Pass uses the existing Expo web bundle and a small Node server. Use Node 24
and the existing project dependencies. The server serves both the web app and
the API from the same origin. Its SQLite database defaults to
`.expo/group-pass.sqlite` and should be retained between runs.

```powershell
npm run group-pass:export
$env:TPAY_GROUP_HOST = '0.0.0.0'
$env:TPAY_GROUP_ORIGIN = 'http://192.168.1.6:8094' # replace with the PC LAN IP
npm run group-pass:serve
```

On the PC, open `http://localhost:8094/group-pass`. Use a browser wallet such as
MetaMask, or the active testnet wallet in T Pay. The QR on the organizer desk
uses the configured LAN address so phones on the same network can open it.
Use the phone's wallet browser to connect and pay on web. For native Expo, set
`EXPO_PUBLIC_GROUP_PASS_URL` to this same origin and restart Metro. Use the
in-app scanner to open the group link. Browser camera permission requires a
secure context such as localhost or HTTPS. The desk also accepts pasted codes.

The LAN server is for a trusted test network. For remote testers, use an HTTPS
reverse proxy or host with persistent SQLite storage and set
`TPAY_GROUP_ORIGIN` to that HTTPS origin. Use test assets and test wallets.

The deployment is already configured in `contracts/deployments/groupPassTestnet.json`.
Do not redeploy to start the app. The backend signs narrowly scoped attestations
with a separate, unfunded verifier key. It expects the matching file at
`%LOCALAPPDATA%\TPay-Testnet\group-verifier.key` on the configured PC (or
`~/TPay-Testnet/group-verifier.key` without LOCALAPPDATA). Never put the key in
Git, client configuration, an Expo bundle or shared logs. A fresh clone without the
matching key cannot authorize refunds, funding or purchases for this deployment.
Back up the private database and verifier separately. Admission history, invitation
terms and unpaid shop orders cannot be reconstructed from receipts alone.

## Optional quick wallet for this local demo

To enable the shortcut, set `$env:EXPO_PUBLIC_QUICK_TEST_WALLET = '1'` before
`npm run group-pass:export` with `EXPO_PUBLIC_ENV=testnet` and
`EXPO_PUBLIC_ARC_CHAIN_ID=5042002`. It is restricted to loopback web hosts.
With no active wallet, choose **Create New Wallet > Create test wallet**.
A new standard wallet opens without checking the backup. Reload the same tab
to reuse it. Do not rely on it after closing the tab or clearing site data.
Opening the normal creation flow or importing a wallet does not opt it in.
To turn the shortcut off, unset the flag and export again. Back up any needed
test wallet first. The browser wrapping key is not a defense against scripts
running on the same origin; do not use real assets or a shared browser profile.

## Test with two wallets

Use A as organizer, sponsor and shop; B as the guest. To test separate roles, use
**Copy link for sponsor & shop** and open it in the respective wallets. A guest
cannot pay a shop invoice with the shop's own wallet.

1. A: Home > Groups > **Create or manage passes**. Verify the wallet with a
   sign-in message. Use a public event name, total 2 USDC, 2 seats, 1h.
   **Review group** then **Confirm and create group**. The group desk opens.
2. A: **Set up sponsorship**. Check A's address in both Sponsor wallet and Shop
   wallet. Use maximum 2 USDC per ticket and 1h. **Create invitation** locks
   those details for this group. **Review deposit** then **Confirm deposit**:
   4 test USDC for two seats, separate from ticket proceeds. Verify **Funded**.
3. B: open the group checkout QR/link shared by A, not the sponsor invitation.
   Verify the guest wallet, select a seat, check recipient and amount, then
   **Confirm payment** for 1 USDC. Recover the ticket in **My passes** using
   the same wallet. A payment alone does not unlock the store benefit.
4. A: scan B's private check-in QR, or paste B's code and press **Verify code**.
   B: keep the pass open and press **Yes, check me in** within 60 seconds only
   if staff just scanned it. A: admit only on green **ADMIT**. Retry the saved
   code: red **ALREADY USED** with the original admission time. Reload and verify.
5. A: in **Sponsored Pass**, enter 3 in **Shop invoice (USDC)** and press
   **Create payment QR**. B: open that checkout link with the same guest wallet
   or scan via T Pay. **Review purchase** then **Confirm purchase**. Expected:
   2 from the fund, 1 from B plus gas, 3 to the shop. The shop should show
   **Paid**, remaining budget 2. A second purchase with this ticket is blocked.
6. Optional: B pays for the other seat but does not check in. A: **Guest list**
   > **Refund ticket** > **Review refund** > **Confirm refund**. Check that the
   original payer receives 1 USDC from A and the seat cannot be admitted.
7. After the offer expires, A: **Review withdrawal** > **Confirm withdrawal**.
   Only the sponsor may return unused funds to that same sponsor wallet.
   Expiry alone does not send funds.

## Settlement and recovery

- 2 to 50 seats; 1h, 24h or 72h sales window. Admission ends 24h after sales
  close. Ticket totals and sponsor budgets each have a 1,000 test USDC limit.
  The app divides 6-decimal integer units and distributes any remainder by seat.
- One Multicall3From transaction creates separate open invoices. Event titles
  are public. The creation transaction hash identifies the group. Seat selection
  does not reserve a seat. InvoiceManager sends each payment to the organizer.
  A confirmed refund does not reopen that invoice.
- Wallet sign-in is separate from transaction confirmation. The API checks
  successful Arc receipts, contract, invoice, merchant, payer and amount. If a
  response times out, verify the existing payment or recover the group by hash
  instead of signing again. Public group views never include private QR codes.
- A code alone does not authorize admission. Only the initiating desk can finish
  the scan after the authenticated payer accepts. A conditional SQLite update
  records one admission. If rejected or timed out, scan again. Refund review
  pauses admission until the authorization expires (about three minutes) and
  the server verifies on-chain status. Do not admit during a pending refund.
- One invitation per group, one shop, one purchase per checked-in ticket.
  Offer duration starts at invitation, capped by admission close. Unused credit
  on a smaller purchase stays in the fund; the ticket benefit is consumed.
  Even a fully covered purchase needs guest gas. The contract settles the
  sponsor portion and any guest top-up atomically and rejects used orders.
  Reopen a shop order to check settlement even if the guest closes the page.
- The verifier attests off-chain eligibility. This is not a decentralized
  ticket oracle. Keep this server and its original SQLite database available.
  Do not run independent copies of the database for the same event.

## Local verification

With app and contract dependencies installed, run the contracts first so the
app suite can execute its local EVM integration test rather than skip it.

```powershell
npm --prefix contracts test
npm run type-check
npm run lint
npm test
```

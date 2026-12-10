# Open Bounties

[Open the demo](https://dldw1314.github.io/open-bounties/) to post a public GitHub issue bounty, submit a merged pull request, and inspect the validation evidence on GenLayer StudioNet.

## What it verifies

The publisher sets the public repository, issue, target branch, merge deadline, CI check name and GitHub App, and a test-point reward. Once posted, the rules are fixed. Validators independently fetch the public GitHub evidence and agree on the fields needed for acceptance. A valid submission records test points for the GitHub PR author, and each bounty settles once.

The contract checks a standalone closing reference in the PR description, the actual merge time and target branch, and the completed CI result on the **merge commit**. Points have no cash value. The public test sign-in is UI-only. Posting an issue is open to visitors and does not imply endorsement by the repository owner.

## Try it

1. Select **Browse bounties**. Open a bounty marked **Open**. For the example bounty, select **Use example** and submit.
2. The page estimates fees before each write. It reads the application result after a consensus decision and keeps checking the transaction separately until StudioNet reports **Finalized**. A finalized transaction can contain a failed verification or execution. If the wait times out, use **Check finality** on the transaction or in the activity history.
3. Open [bounty #4](https://dldw1314.github.io/open-bounties/?task=4) for an already verified example with the GitHub evidence and the transaction hash.
4. Use **Post a bounty** to define your own test rules. **My submissions** and **My bounties** keep personal activity in the current browser and show clearly labeled examples.

### Connect a wallet

Sign in with the public `test / test` account and select **Connect wallet** in a browser with an injected Ethereum wallet. Approve the account connection and select **GenLayer StudioNet** (chain ID 61999) when prompted. The connected account signs test-network writes in the wallet. Browsing still works without a wallet, and visitors can use a temporary test account for writes. Rewards are associated with the GitHub PR author, regardless of which account submits the check.

## Source and local development

- [contracts/task_board.py](contracts/task_board.py) contains the GenVM v0.4 contract.
- [src/app.mjs](src/app.mjs), [src/wallet.mjs](src/wallet.mjs), [index.html](index.html), and [style.css](style.css) are the frontend source. The bundled [app.js](app.js) is served by GitHub Pages.
- [board.json](board.json) identifies the StudioNet deployment and example transactions.

Run `npm install`, then `npm run build` to rebuild the browser bundle. Serve this repository with `python -m http.server 8766 --bind 127.0.0.1` and visit `http://127.0.0.1:8766/`. The browser needs network access to StudioNet and GitHub.

## StudioNet verification

Contract address: `0x2eaf334Bf8662D5A64549d03fFf9FAAADd54Ba43`.

[Live test evidence](board-evidence.json) records deployment, two postings, a rejected CI check, a successful check, a duplicate rejection, and an end-to-end test in two browser tabs. The `finalityChecks` section records finalized StudioNet receipts for five representative transactions. Look up any recorded hash in [Studio Explorer](https://explorer-studio.genlayer.com/txs).

[board_smoke.py](board_smoke.py) reproduces the contract test using temporary StudioNet accounts. To run a fresh deployment, copy the repository to a scratch folder, move the included evidence file aside, install `pip install -r requirements-dev.txt`, then run `python board_smoke.py`. The script submits real test-network transactions and saves new evidence to that copy.

# OC Vote test vectors

Fixed inputs, fixed canonical byte strings, fixed ids. Any conforming OC Vote v0 implementation MUST produce byte-identical canonical bytes, byte-identical `poll_id` / `ballot_id` / `reveal_id`, and byte-identical tally output for every vector here. If you're implementing OC Vote in a new language, these are the ground truth.

## Structure

Each `.json` file is an independent vector:

```json
{
  "description": "what this vector exercises",
  "inputs": {
    "poll":    { ... },
    "ballots": [ ... ],
    "reveal":  { ... }     // secret-mode vectors only
  },
  "expected": {
    "poll_id":            "<64-char hex>",
    "poll_canonical":     "<exact canonical bytes, LF-terminated, as a string>",
    "ballot_ids":         ["<64-char hex>", ...],
    "ballot_canonicals":  ["<string>", ...],
    "anchor_digests":     ["<64-char hex>", ...],    // anchored vectors only: SHA-256 of each signed ballot
    "reveal_id":          "<64-char hex>",           // secret-mode only
    "reveal_canonical":   "<string>",                // secret-mode only
    "commits":            { "<voter>": "<hex>", ... },// secret-mode only
    "tally_with_utxos": {
      "utxo_snapshot":    { "<addr>": [{ "value": <sats>, "confirmed_height": <int> }] },
      "expected_result":  { "state": "tallied", "basis": "voter_clocks", "snapshot_block": <int>, "turnout": {...}, "tallies": {...}, "counted": [...] },
      "expected_error":   "E_BAD_SIG"                // v24 only, in place of expected_result: the tally refuses the poll
    }
  },
  "signature_check": {                                   // v19–v24, v26–v30 only
    "address_type": "p2pkh" | "p2sh_p2wpkh" | "p2wpkh" | "p2tr",
    "format":       "bip137" | "bip322-simple",
    "poll":   { "signed_message": "<poll_id>",   "expected": { "outcome": "ACCEPT" } | { "outcome": "REJECT", "error_code": "E_BAD_SIG" } },
    "ballot": { "signed_message": "<ballot_id>", "expected": { "outcome": "ACCEPT" } | { "outcome": "REJECT", "error_code": "E_BAD_SIG" } },
    "ballots": [ { "signed_message": "<ballot_id>", "expected": ... }, ... ]   // v26–v30, in place of "ballot": one per input copy
  },
  "key_holder_check": {                                  // v31–v40 only
    "creator": { "keys_vector": "ks06", "evidence": {}, "verdict": { "accept": true, "reason": "unbound" } },
    "ballots": [ { "keys_vector": "ks07", "keys_case": 0, "evidence": {}, "verdict": { "accept": false, "reason": "unread" } }, ... ],   // one per input ballot
    "expected_result": { ... },                          // the tally under these verdicts
    "expected_error":  "E_KEY_HOLDER_REFUSED",           // v33, in place of expected_result
    "note": "..."
  }
}
```

## Conformance

Given the `inputs`, a compliant implementation MUST:

1. Canonicalize each object (poll, ballot, reveal) per [`SPEC §7`](../SPEC.md#7-canonicalization). The bytes MUST equal the `*_canonical` strings.
2. Compute each `*_id` as `SHA256(canonical_bytes_with_sig.value_emptied)` per §7.1 / §7.2 / §6.3.
3. Run the tally function per [`SPEC §8`](../SPEC.md#8-tally-algorithm) against the provided `utxo_snapshot`. The output MUST equal `tally_with_utxos.expected_result` after canonical serialization. Where the vector gives `expected_error` instead (v24), the tally MUST refuse the poll with that code and give no result.
4. In anchored-poll vectors (v08–v11, v13–v15, v25–v32), `inputs.chain` gives the chain tip and `H_close` (`close_height`, `null` while it is `none`) and `inputs.anchors` maps a stamped digest to the lowest anchor height a tallier would have verified among the stamps whose `content.hash` is `"sha256:"` and that digest: the tally's `anchor_of` (SPEC §4.6, §8). `expected.anchor_digests` lists each input ballot's `anchor_digest` (§7.4), the SHA-256 of its canonical bytes with `sig.value` decoded and re-encoded as standard padded base64: every text of one signature has one digest (v28), and a malleated signature has its own (v29). A ballot's anchor height is the lowest `anchor_of` over its copies that pass §8 step 1; a key that is a `ballot_id` (v25) or the digest of a copy whose signature fails (v26) anchors nothing. The tally MUST apply SPEC §8 with them, and `expected.reveal_accepted`, where present, is whether the reveal is accepted at that tip. A vector without `inputs.chain` has a snapshot block with at least 6 confirmations.
5. In secret-mode vectors, additionally verify every `secret.commit` matches `SHA256("oc-vote/v0/commit\npoll_id: …\nvoter: …\noption: …\n")`, and that the reveal's `reveal_sk` is the X25519 secret key for the poll's `reveal_pk` (SPEC §10.3).
6. For a vector with `signature_check`, verify the poll's and the ballot's `sig.value` with the real BIP-322 verifier over its `signed_message`, the hex id (SPEC §3.3, §4.1, §10 item 1), and, where it gives `ballots`, each input copy's in order: `ACCEPT` means the signature verifies, `REJECT` means verification fails with `error_code`. Run the tally with that verifier, not a stub: a refused ballot is dropped, as `expected_result` shows, and a refused poll is refused whole (SPEC §10.1), as `expected_error` shows.
7. For a vector with `key_holder_check` (v31–v40), a tallier that checks key holders (SPEC §10 items 10–11) takes each signature's verdict from the block, `creator` for the poll and `ballots[i]` for `inputs.ballots[i]`, and its tally MUST equal `key_holder_check.expected_result` (or be refused with its `expected_error`). An anchored ballot's evidence is its anchor height from `inputs.anchors`. Judging needs the signer's key-holder records, so the vector supplies each verdict; `keys_vector` (with `keys_case`) names the vector in oc-packages `keys/test-vectors/keys-v1.json` whose records give it. `tally_with_utxos` stays what a tallier that does not check key holders gives.

If any of these diverge, the implementation is non-conformant. Typical bugs:

- Serializing booleans, nulls, or numbers non-canonically.
- Sorting object keys once but not recursively.
- Omitting the trailing LF.
- Escaping codepoints above U+001F when the spec requires them literal.
- Preserving `sig.value` (instead of emptying it) when computing `*_id`, or emptying it when computing `anchor_digest`.
- Hashing `sig.value` as published rather than in canonical text (v28), or folding a malleated signature into the one it came from (v29).
- Grouping copies by their signature bytes before verifying each one (v30), or letting the last copy's anchor replace an earlier one (v27).
- Taking an anchor from a copy whose signature failed, or keeping only one copy of a ballot's anchors.
- Skipping the `min_sats` / `min_days` threshold when computing voter weight.
- Applying the `sats_days` cap per-voter instead of per-UTXO.

## Signatures

- In v01–v18, `sig.value` is a placeholder for bookkeeping, not a signature. Those vectors test canonical bytes, ids and the tally; the canonicalization and id computation are independent of signature validity, and a tallier that runs them needs `verify_bip322` stubbed.
- v19–v24 and v26–v30 carry real signatures from disclosed burn keys (see "Signature vectors" below), and their tally runs with the real verifier. v25 and v31–v40 use placeholders like v01–v18. Two wallets signing the same id need not produce the same bytes: an ECDSA wallet may not use RFC 6979 nonces, and a BIP-340 (P2TR) signature takes fresh auxiliary randomness. The assertion is that a signature **verifies**, never that it equals a stored one.

## Current vectors

| File | Exercises |
|---|---|
| [`v01-minimal-public.json`](./v01-minimal-public.json) | Single voter, `sats` weight, minimal fields |
| [`v02-sats-weighted.json`](./v02-sats-weighted.json) | Three voters, `sats` weight, one below `min_sats` (zero contribution) |
| [`v03-sats-days-weighted.json`](./v03-sats-days-weighted.json) | `sats_days` weight with `cap_days: 180`; multi-UTXO voter; one UTXO beyond the cap |
| [`v04-vote-change.json`](./v04-vote-change.json) | Same voter casts two ballots; `tiebreak: latest` picks the later one |
| [`v05-secret-ballot.json`](./v05-secret-ballot.json) | Secret-mode ballot with `null` option pre-reveal + `commit`; reveal event; `awaiting_reveal` → `tallied` state transition |
| [`v06-tiebreak-first.json`](./v06-tiebreak-first.json) | `tiebreak: first`; one voter, three ballots, two at the same earliest `created_at`, so the lesser `ballot_id` decides. Relays keep all three (SPEC §4.5); only the §8 tiebreak picks |
| [`v07-ballot-times.json`](./v07-ballot-times.json) | `created_at` MUST be `iso8601_utc` (SPEC §4.3): one voter's ballot dated `late-15`, another voter's with no zone, a third's dated 31 April. All three are dropped, whatever the ballot order or the tallier's time zone |
| [`v08-anchor-too-late.json`](./v08-anchor-too-late.json) | Anchored poll (SPEC §4.6): a ballot dated at the deadline but anchored at `H_close + G + 1`, and one with no anchor, are dropped from the final tally (`E_NOT_ANCHORED`) |
| [`v09-anchor-at-close-plus-g.json`](./v09-anchor-at-close-plus-g.json) | Anchored poll: a ballot anchored at exactly `H_close + G` counts |
| [`v10-tiebreak-by-anchor.json`](./v10-tiebreak-by-anchor.json) | Anchored poll, `tiebreak: first`: the ballot anchored in the lower block beats one with an earlier `created_at` anchored later |
| [`v11-reveal-before-final.json`](./v11-reveal-before-final.json) | Secret anchored poll: a reveal with the right key, checked at tip `H_close + G + 5`, is not accepted (`reveal_accepted: false`); the poll stays `awaiting_reveal` |
| [`v12-clock-dated-poll.json`](./v12-clock-dated-poll.json) | Clock-dated poll (deadline before 2026-11-15T00:00:00Z): no anchors needed; the result says `basis: "voter_clocks"` |
| [`v13-provisional.json`](./v13-provisional.json) | Anchored poll at tip `H_close + G + 5`: the tally is `provisional`, still counts the unanchored ballot, and reports `unanchored: 1` |
| [`v14-open-anchored-poll.json`](./v14-open-anchored-poll.json) | Anchored poll still open: `H_close` is `none`, so the tally is `provisional` with `close_height: null`, and `unanchored` counts the ballot with no anchor yet |
| [`v15-deferred.json`](./v15-deferred.json) | `snapshot_block: "deadline"` at tip `H_close + 3`: the snapshot has 4 confirmations, so the result is `deferred` with `E_REORG`, and still carries `basis` and `close_height` |
| [`v16-counted-order.json`](./v16-counted-order.json) | `counted` (SPEC §8) lists each voter's standing `ballot_id` as lowercase hex in ascending order: not input order, not voter order. A superseded ballot is not listed; a withdrawal and a ballot that weighs zero are |
| [`v17-ballot-nested-32.json`](./v17-ballot-nested-32.json) | v04 with the later ballot nested 32 levels deep (SPEC §7), the most allowed: it counts |
| [`v18-ballot-nested-33.json`](./v18-ballot-nested-33.json) | v04 with the later ballot nested 33 levels deep: malformed (SPEC §7), not counted, and the voter's earlier ballot stands |
| [`v19-sig-p2pkh.json`](./v19-sig-p2pkh.json) | v01's poll and ballot with one P2PKH address as creator and voter, signed in legacy BIP-137 form: both MUST verify and the ballot counts |
| [`v20-sig-p2sh-p2wpkh.json`](./v20-sig-p2sh-p2wpkh.json) | The same, P2SH-P2WPKH, BIP-322 simple form |
| [`v21-sig-p2wpkh.json`](./v21-sig-p2wpkh.json) | The same, P2WPKH, BIP-322 simple form |
| [`v22-sig-p2tr.json`](./v22-sig-p2tr.json) | The same, P2TR key path, BIP-322 simple form |
| [`v23-sig-tampered.json`](./v23-sig-tampered.json) | v21 with one byte of the ballot's signature flipped: the poll verifies, the ballot MUST NOT (`E_BAD_SIG`) and is not counted |
| [`v24-sig-poll-tampered.json`](./v24-sig-poll-tampered.json) | v21 with one byte of the poll's signature flipped: the ballot verifies, the poll MUST NOT (`E_BAD_SIG`), and the tally refuses the poll (SPEC §10.1) |
| [`v25-anchor-over-id.json`](./v25-anchor-over-id.json) | Anchored poll (SPEC §4.6): one voter's only stamp is over their `ballot_id`, at a height in time, and anchors nothing (`E_NOT_ANCHORED`); the other's is over their ballot's `anchor_digest` and counts |
| [`v26-anchor-over-bad-copy.json`](./v26-anchor-over-bad-copy.json) | Anchored poll, real signatures (key #1): a copy of the ballot with one byte of its signature flipped is stamped in time, the ballot itself at `H_close + G + 1`. The bad copy fails (`E_BAD_SIG`), its stamp anchors nothing, and the ballot is dropped (`E_NOT_ANCHORED`) |
| [`v27-anchor-over-another-copy.json`](./v27-anchor-over-another-copy.json) | Anchored poll, real signatures (key #2): two copies of one ballot, each signed by the voter, the first stamped in time and the second late. Each is anchored by its own `anchor_digest`, the ballot takes the lower anchor, and it counts; a tallier that lets the last copy's anchor replace an earlier one drops it |
| [`v28-anchor-over-re-encoded-copies.json`](./v28-anchor-over-re-encoded-copies.json) | Anchored poll, real signature (key #1) in four base64 texts: `smp`-prefixed, URL-safe and unpadded, wrapped in whitespace, and with its unused trailing bits set. All four verify and decode to the same bytes, so they share one `anchor_digest`; its stamp is in time and the ballot counts (SPEC §7.4) |
| [`v29-anchor-over-malleated-copy.json`](./v29-anchor-over-malleated-copy.json) | Anchored poll, real legacy BIP-137 signature (key #3) and a malleated form of it: another header byte for the same recovery id, S replaced by n − S and the recovery parity flipped. Both verify and have their own `anchor_digest`s. The signature as signed is stamped late, the malleated form in time, and the ballot counts (SECURITY.md) |
| [`v30-anchor-over-prefixed-copy.json`](./v30-anchor-over-prefixed-copy.json) | Anchored poll, real legacy BIP-137 signature (key #3) published twice: with `smp` in front, which makes the verifier read it as a BIP-322 simple signature, so that copy fails (`E_BAD_SIG`), then bare, which verifies. Both decode to the same bytes and share one `anchor_digest`; its stamp is in time and the ballot counts. A tallier that groups copies by their bytes before verifying them, and keeps the first, drops the ballot (SPEC §4.6) |
| [`v31-key-holder-ballot-at-takeover.json`](./v31-key-holder-ballot-at-takeover.json) | Anchored poll: each ballot judged with its anchor height (SPEC §10 item 10). Bob's is anchored at the takeover's since block: dropped, and the tally counts carol's alone. |
| [`v32-key-holder-ballot-before-binding.json`](./v32-key-holder-ballot-before-binding.json) | The same poll, bob's ballot anchored below the custodial binding's own anchor: plain Bitcoin, counted. |
| [`v33-key-holder-poll-refused.json`](./v33-key-holder-poll-refused.json) | Clock-dated poll whose creator's key orangecheck holds: rejected (`E_KEY_HOLDER_REFUSED`). |
| [`v34-key-holder-poll-unread.json`](./v34-key-holder-poll-unread.json) | The same, the creator's key holder unread: `unread`, `poll: key_holder_unread`, no count. |
| [`v35-key-holder-pending-counterexample.json`](./v35-key-holder-pending-counterexample.json) | Read yes 10000 / no 9000, pending yes 5000 / no 2000: both extremes give yes, the no ballot alone gives no, so `unread` (§10 item 11). |
| [`v36-key-holder-pending-holds.json`](./v36-key-holder-pending-holds.json) | Read yes 12000 / no 9000, the same pending: yes holds for every subset, so the tally keeps its state with the pending voters under `unread` beside the settled figures. |
| [`v37-key-holder-pending-tie.json`](./v37-key-holder-pending-tie.json) | Read yes 11000 / no 9000, pending no 2000: a possible tie, so `unread`. |
| [`v38-key-holder-pending-displaces.json`](./v38-key-holder-pending-displaces.json) | A voter's later pending ballot under `latest` could displace its read one with another option, so that voter can give either: `unread`. |
| [`v39-key-holder-pending-first.json`](./v39-key-holder-pending-first.json) | The same ballots under `first`: the later pending ballot never displaces the read one, so the voter counts as before. |
| [`v40-key-holder-pending-same-option.json`](./v40-key-holder-pending-same-option.json) | Under `latest`, a voter's later pending ballot gives the same option as its read one: the voter counts by its read ballot. |

### Signature vectors (v19–v24, v26–v30)

These take v01's poll and ballot (the same question, options, deadline, snapshot and dates) and put one **disclosed burn key**'s address in both `creator` and `voter`. The private keys are published in `generate-signatures.mjs` and must never hold funds: anyone can spend what is sent to their addresses. They are the keys `oc-stamp-protocol`'s v10–v14 use; #1 and #2 are the ones `oc-attest-protocol`'s tv21 and tv22 use.

| Key | Private key (hex) | Address type | Address | Vectors |
|---|---|---|---|---|
| #1 | `01` repeated 32 times | P2WPKH | `bc1q0xcqpzrky6eff2g52qdye53xkk9jxkvrh6yhyw` | v21, v23, v24, v26, v28 |
| #2 | `02` repeated 32 times | P2TR, key path (BIP-86) | `bc1p5e6v9v2j5wp3y6c79gaqdqltq7jdv45fswnnm7exmmp2020mqepsmcx06p` | v22, v27 |
| #3 | `03` repeated 32 times | P2PKH | `16yH2E12NYA5pg1d4BB7wtXXnBTZ8Lws7L` | v19, v29, v30 |
| #4 | `04` repeated 32 times | P2SH-P2WPKH | `38Sqvnn4PbsHHfarwki7bm2vSeYvuZDgpz` | v20 |

The wallet signs the hex id (SPEC §3.3, §4.1), so `signature_check.poll.signed_message` equals `expected.poll_id` and `signature_check.ballot.signed_message` equals `expected.ballot_ids[0]`. In v19–v24 the poll is clock-dated (its deadline is before 2026-11-15T00:00:00Z), so no anchors are needed. v20 covers the nested SegWit form. v26–v29 move the poll to an anchored deadline (2026-12-01T00:00:00Z, created 2026-11-16) and the ballot to 2026-11-20 (v28 and v29 also change the question, so each has its own poll), and list one `signature_check.ballots` entry per input copy. Their copies are checked with the reference verifier, `@orangecheck/bip322` 1.2.0 or later.

## Ids at a glance

| Vector | poll_id | ballot_ids | reveal_id |
|---|---|---|---|
| v01 | `3054390f…26ee5` | `6b3b1587…c14cd` | — |
| v02 | `27373a17…57aa4` | `545838e3…18f3ea`, `b4c84b71…65f309`, `ed548b51…76edb9` | — |
| v03 | `571e3615…44ec9` | `b61e2b30…8f3aa` | — |
| v04 | `8e92e84a…a235d` | `ad5402c5…26ab6`, `d51c0445…65449f` | — |
| v05 | `fb739a6c…c48e3` | `b13ed82e…282cb` | `7af2a7b3…f66da` |
| v06 | `57f8363f…bd6d7` | `7b530d90…ab122`, `b69e5d6b…526c4`, `681e78f4…de5e6` | — |
| v07 | `9c35081c…b2831` | `fe3a8990…71f8f`, `af6856f4…a6342`, `ef5f4504…0147d`, `785c751e…fd01d`, `69279368…c087f` | — |
| v08 | `411a57b8…5ebed` | `0e8199aa…41c97`, `a09a4dc9…edfad`, `ead61dc0…f60e3` | — |
| v09 | `258aeb21…fe2e9` | `eaf805a4…c50f8`, `3dd6f2f4…19e94` | — |
| v10 | `8a938410…49dbb` | `06cc07f9…2b400`, `aa0b6a98…c8484` | — |
| v11 | `c8c8937d…3580a` | `00f615ab…b2efe` | `0833a42f…9a7d9` |
| v12 | `cccfb604…50998` | `0c38329c…f8be8`, `9542b7f8…bd250` | — |
| v13 | `1c18d880…bca60` | `924b6f91…e390f`, `2f305bc0…c998f` | — |
| v14 | `210e6ac1…d9de2` | `81ca4eb9…339a1`, `a85edb09…83681` | — |
| v15 | `df538742…0bf54` | `eabeb2d3…15338` | — |
| v16 | `5be35db7…15b46` | `97cfc4ae…e8008`, `9dff3555…3bfd4`, `03086c6c…d084e`, `097f3e0e…fae2b`, `f5e56afc…9022e` | — |
| v17 | `8e92e84a…a235d` | `ad5402c5…26ab6`, `7f1339db…7d407` | — |
| v18 | `8e92e84a…a235d` | `ad5402c5…26ab6`, `983a3ba9…4f54e` | — |
| v19 | `449ef050…d7ae9` | `46a31684…89549` | — |
| v20 | `cbcdd22a…9825f` | `09fce803…2522d` | — |
| v21 | `1daab4eb…24cf7` | `bfb711a9…7f131` | — |
| v22 | `33011387…fc758` | `be02accf…c136c` | — |
| v23 | `1daab4eb…24cf7` | `bfb711a9…7f131` | — |
| v24 | `1daab4eb…24cf7` | `bfb711a9…7f131` | — |
| v25 | `b2e13fba…6ad16` | `f339274d…81e4b`, `fd7c9290…85ef7` | — |
| v26 | `c9f9bf28…9ff14` | `88dbfd58…cbbed` (two copies) | — |
| v27 | `5c2fbf5a…03163` | `4d22deed…7070d` (two copies) | — |
| v28 | `4230c4d1…2c59f` | `24ce62a3…379e1` (four copies) | — |
| v29 | `74740b32…adeae` | `c941c902…2ace9` (two copies) | — |
| v30 | `30ee865a…18d94` | `d5ed1238…4ff17` (two copies) | — |
| v31 | `a0df28dd…f1a86` | `558c4448…3ce4f`, `0c0e99d3…617ea` | — |
| v32 | `a0df28dd…f1a86` | `558c4448…3ce4f`, `0c0e99d3…617ea` | — |
| v33 | `4e5d3634…4a8e0` | `19fbbcc4…4c2e0`, `f4e7525e…919b3` | — |
| v34 | `4e5d3634…4a8e0` | `19fbbcc4…4c2e0`, `f4e7525e…919b3` | — |
| v35 | `233a9fc0…6a76f` | `722e8caa…fb152`, `be7311f0…d47c9`, `620e8510…12467`, `a931be1e…5b21e` | — |
| v36 | `233a9fc0…6a76f` | `722e8caa…fb152`, `be7311f0…d47c9`, `620e8510…12467`, `a931be1e…5b21e` | — |
| v37 | `233a9fc0…6a76f` | `722e8caa…fb152`, `be7311f0…d47c9`, `a931be1e…5b21e` | — |
| v38 | `c6b9fca8…3dae3` | `5e61f456…739b6`, `ee4ccb41…eb196`, `215af156…c3e03`, `672a319c…5163b` | — |
| v39 | `3ac565a9…905cd` | `6776a2fa…895b2`, `36713748…171e1`, `97c4d885…bce40`, `b978733a…94a95` | — |
| v40 | `c6b9fca8…3dae3` | `5e61f456…739b6`, `ee4ccb41…eb196`, `215af156…c3e03`, `287e605d…965e8` | — |

(Ids in this table are truncated; the vector files have full 64-char hex.)

## Test harness

The `@orangecheck/vote-core` suite in `oc-packages/vote-core/` loads this directory and asserts byte-equality per vector. For each vector with `signature_check` it verifies the poll and the ballot through the real `@orangecheck/bip322` verifier and tallies with it, and it checks the set covers all four address types plus a refused ballot; a refused poll (v24) must refuse the tally. New implementations should add a similar test.

## How these vectors were generated

A one-shot Node script (RFC 8785 canonicalization + Node `crypto.createHash('sha256')`) produced the ids and canonical bytes. The script is not in this repo — it's used as a seeding tool. The reference TypeScript SDK in `oc-packages` is the canonical producer-verifier from here on.

`node test-vectors/generate-signatures.mjs` writes v19–v24 and v26–v30 again. It loads bip322-js 3, bitcoinjs-lib 6, ecpair 2 and @bitcoinerlab/secp256k1 from `oc-packages/wallet-adapter/node_modules` in a clone next to this repository, or from the directory in `OC_SIGNER_NODE_MODULES`, and `@orangecheck/bip322` 1.2.0 or later from the same directory or from `OC_VERIFIER_NODE_MODULES`. v19–v21, v23, v24, v26, v28 and v29 come out byte for byte the same; v22's and v27's P2TR signatures differ on each run and still verify, and v27's anchors move with them, since each is keyed by its copy's `anchor_digest`.
